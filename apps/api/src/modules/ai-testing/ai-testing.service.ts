import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type IORedis from 'ioredis';
import { faker } from '@faker-js/faker';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  generateTests,
  pathVar,
  type ApiTestCaseInput,
  type FakerLike,
  type OaEndpoint,
} from '@testhub/shared-types';
import { PrismaService } from '../../common/infra/prisma.service';
import { AccessService } from '../../common/infra/access.service';
import { config } from '../../common/infra/config';
import type { AuthUser } from '../../common/types';
import { REDIS } from '../../common/constants';
import { AuditService } from '../audit-logs/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { testCaseSchema } from '../openapi/openapi.service';
import { aiConfigured, chat } from './ai.client';
import { extractCases } from './ai-json';

/** Test types the user picks; each maps to a stored category and tells the model what to write. */
export const AI_TEST_TYPES = {
  smoke: {
    category: 'positive',
    guide:
      'One happy-path request per endpoint proving it is up and answers with the documented success status and content type. Use realistic valid data. At most 1 case.',
  },
  positive: {
    category: 'positive',
    guide:
      'Valid variations: only required fields, all optional fields, each valid enum value, valid alternative formats. Expect the documented success status.',
  },
  negative: {
    category: 'negative',
    guide:
      'Invalid input: missing required fields or parameters, wrong types, invalid enum values, malformed JSON-like values, unknown ids (404), malformed ids. One change from the valid request.',
  },
  boundary: {
    category: 'boundary',
    guide:
      'Edge values: min/max length, empty strings and arrays, 0, negative numbers, max int and just above, very long strings, unicode/emoji, whitespace-only. One change from the valid request.',
  },
  security: {
    category: 'negative',
    guide:
      'Security probes: SQL/NoSQL injection strings, script tags, path traversal (../), oversized payloads, unexpected extra fields (mass assignment), missing or invalid auth when the endpoint is secured. Expect a rejection, never a 5xx.',
  },
  business: {
    category: 'business',
    guide:
      'Business-rule violations: duplicates, invalid state transitions, conflicting values, references to records that do not exist.',
  },
  contract: {
    category: 'response',
    guide:
      'Response contract: a valid request whose response must match the documented schema. List the response fields that must exist in responseFields (JSON paths like $.id).',
  },
} as const;
export type AiTestType = keyof typeof AI_TEST_TYPES;
const TYPE_KEYS = Object.keys(AI_TEST_TYPES) as [AiTestType, ...AiTestType[]];

export const edgeCasesSchema = z.object({
  endpointKeys: z.array(z.string().max(600)).min(1).max(20),
  types: z.array(z.enum(TYPE_KEYS)).min(1).default(['negative', 'boundary']),
  perEndpoint: z.number().int().min(1).max(15).default(6),
});

/** What the model must answer with; anything else is dropped. */
const aiCase = z.object({
  name: z.string().min(1).max(200),
  type: z.enum(TYPE_KEYS).catch('negative'),
  why: z.string().max(1000).default(''),
  pathParams: z.record(z.union([z.string(), z.number(), z.boolean()])).default({}),
  query: z.record(z.union([z.string(), z.number(), z.boolean()])).default({}),
  omitQuery: z.array(z.string()).default([]),
  body: z.unknown().optional(),
  omitBody: z.boolean().default(false),
  expectedStatus: z.array(z.number().int().min(100).max(599)).min(1).max(6),
  responseFields: z.array(z.string().max(200)).max(10).default([]),
});

const SYSTEM = `You are a senior QA engineer designing API tests from an OpenAPI description.
Write only the test types you are asked for, following each type's instructions.
Never propose destructive mass operations.
Answer with ONLY a JSON object, no prose:
{"cases":[{"name":"short title","type":"<one of the requested types>","why":"one sentence: what it checks",
"pathParams":{"param":"value"},"query":{"key":"value"},"omitQuery":["param to remove"],
"body":<full JSON body to send, or omit to keep the valid body>,"omitBody":false,
"expectedStatus":[400,422],"responseFields":["$.id"]}]}
expectedStatus lists every status code a correct API may return for that input.`;

type Note = {
  endpoint: string;
  error?: string;
  proposed: number;
  kept: number;
  model?: string;
  failed?: string[];
};
export type AiJob = {
  id: string;
  sourceId: string;
  userId: string;
  status: 'running' | 'done';
  createdAt: string;
  finishedAt?: string;
  endpointKeys: string[];
  types: AiTestType[];
  sourceName: string;
  projectId: string;
  /** Per endpoint key; missing = still thinking. */
  notes: Record<string, Note>;
  drafts: ApiTestCaseInput[];
};
const TTL = 7 * 24 * 3600;
const jobKey = (id: string) => `ai:job:${id}`;
const listKey = (userId: string) => `ai:jobs:${userId}`;

@Injectable()
export class AiTestingService {
  private readonly logger = new Logger(AiTestingService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    @Inject(REDIS) private readonly redis: IORedis,
  ) {}

  /**
   * Starts generation in the background and returns the job at once; drafts are kept 7 days for review.
   * shortcut: runs in the API process, so an API restart drops a running job; move to the worker queue if that bites.
   */
  async start(user: AuthUser, sourceId: string, dto: z.infer<typeof edgeCasesSchema>) {
    const s = await this.loadSource(user, sourceId);
    const job: AiJob = {
      id: randomUUID(),
      sourceId,
      userId: user.id,
      status: 'running',
      createdAt: new Date().toISOString(),
      endpointKeys: dto.endpointKeys,
      types: dto.types,
      sourceName: s.name,
      projectId: s.projectId,
      notes: {},
      drafts: [],
    };
    await this.save(job);
    await this.redis
      .multi()
      .lpush(listKey(user.id), job.id)
      .ltrim(listKey(user.id), 0, 49)
      .expire(listKey(user.id), TTL)
      .exec();
    void this.run(user, job, dto).catch((e) =>
      this.logger.error(`AI job ${job.id} failed: ${(e as Error).message}`),
    );
    return job;
  }

  /** The user's own runs in a project (newest first). */
  async jobs(user: AuthUser, projectId: string) {
    const ids = await this.redis.lrange(listKey(user.id), 0, 49);
    const jobs = await Promise.all(ids.map((id) => this.load(id)));
    return jobs
      .filter((j): j is AiJob => !!j && j.projectId === projectId)
      .map(({ drafts, notes, ...j }) => ({ ...j, drafts: drafts.length, done: Object.keys(notes).length }));
  }

  async job(user: AuthUser, id: string) {
    const j = await this.load(id);
    if (!j || j.userId !== user.id) throw new NotFoundException('AI job not found');
    return j;
  }

  async removeJob(user: AuthUser, id: string) {
    const j = await this.job(user, id);
    await this.redis.multi().del(jobKey(id)).lrem(listKey(user.id), 0, id).exec();
    return { ok: true };
  }

  private async load(id: string) {
    const raw = await this.redis.get(jobKey(id));
    const job = raw ? (JSON.parse(raw) as AiJob) : null;
    // A job still "running" after 20 min was cut off by an API restart: show it as finished.
    if (job?.status === 'running' && Date.now() - Date.parse(job.createdAt) > 20 * 60_000) {
      job.status = 'done';
      for (const k of job.endpointKeys)
        job.notes[k] ??= {
          endpoint: k,
          error: 'Interrupted (server restarted), generate again',
          proposed: 0,
          kept: 0,
        };
    }
    return job;
  }

  private save(job: AiJob) {
    return this.redis.set(jobKey(job.id), JSON.stringify(job), 'EX', TTL);
  }

  private async loadSource(user: AuthUser, sourceId: string) {
    const s = await this.prisma.openApiSource.findFirst({ where: { id: sourceId, deletedAt: null } });
    if (!s) throw new NotFoundException('API source not found');
    // tests:write: generating costs AI credits, so viewers cannot trigger it.
    await this.access.assertProject(user, s.projectId, 'tests:write');
    return s;
  }

  private async run(user: AuthUser, job: AiJob, dto: z.infer<typeof edgeCasesSchema>) {
    const queue = [...job.endpointKeys];
    // Two endpoints at a time (each runs one call per test type in parallel); saves are serialised by the single JS thread.
    const worker = async () => {
      for (let key = queue.shift(); key; key = queue.shift()) {
        const r = await this.edgeCases(user, job.sourceId, { ...dto, endpointKeys: [key] }).catch(
          (e: Error) => ({
            drafts: [],
            notes: [{ endpoint: key!, error: e.message, proposed: 0, kept: 0 }],
          }),
        );
        job.drafts.push(...r.drafts);
        job.notes[key] = r.notes[0] ?? { endpoint: key, proposed: 0, kept: 0 };
        await this.save(job);
      }
    };
    await Promise.all([worker(), worker()]);
    job.status = 'done';
    job.finishedAt = new Date().toISOString();
    await this.save(job);
    const failed = Object.values(job.notes).filter((n) => n.error).length;
    await this.notifications.notify([job.userId], {
      type: 'aiGenerated',
      title: failed && !job.drafts.length ? 'AI test generation failed' : 'AI tests ready',
      message: `${job.drafts.length} draft test(s) for ${job.endpointKeys.length} endpoint(s)${failed ? `, ${failed} failed` : ''}. Review and save them.`,
      link: `/ai-tests?job=${job.id}`,
    });
  }

  status() {
    return {
      configured: aiConfigured(),
      model: config.AI_MODEL,
      fallbackModel: config.AI_FALLBACK_API_KEY ? config.AI_FALLBACK_MODEL : null,
    };
  }

  /** Asks the model for edge cases per endpoint and returns them as draft test cases (nothing is saved). */
  private async edgeCases(user: AuthUser, sourceId: string, dto: z.infer<typeof edgeCasesSchema>) {
    const s = await this.loadSource(user, sourceId);
    const endpoints = (await this.prisma.apiEndpoint.findMany({
      where: { versionId: s.currentVersionId ?? '', key: { in: dto.endpointKeys } },
      orderBy: { order: 'asc' },
    })) as unknown as OaEndpoint[];
    if (!endpoints.length) throw new BadRequestException('No such endpoints in this source');

    const drafts: ApiTestCaseInput[] = [];
    const notes: Note[] = [];
    const usage: Record<string, number> = {};
    const models = new Set<string>();
    for (const e of endpoints) {
      const label = `${e.method} ${e.path}`;
      const template = generateTests(e, {
        select: { positive: ['valid'] },
        faker: faker as unknown as FakerLike,
      })[0];
      if (!template) {
        notes.push({
          endpoint: label,
          error: 'Could not build a valid request to start from',
          proposed: 0,
          kept: 0,
        });
        continue;
      }
      // One small call per test type (in parallel): short answers are fast and rarely cut off.
      const share = Math.max(1, Math.ceil(dto.perEndpoint / dto.types.length));
      const results = await Promise.allSettled(
        dto.types.map(async (type) => {
          const n = type === 'smoke' ? 1 : share;
          const reply = await chat([
            { role: 'system', content: SYSTEM },
            { role: 'user', content: prompt(e, template, n, [type]) },
          ]);
          return { reply, raw: extractCases(reply.content).slice(0, n), type };
        }),
      );
      let kept = 0;
      let proposed = 0;
      const errors: string[] = [];
      const failed: string[] = [];
      results.forEach(
        (r, i) => r.status === 'rejected' && failed.push(`${dto.types[i]}: ${(r.reason as Error).message}`),
      );
      const used = new Set<string>();
      for (const r of results) {
        if (r.status === 'rejected') {
          errors.push((r.reason as Error).message);
          continue;
        }
        const { reply, raw, type } = r.value;
        for (const [k, v] of Object.entries(reply.usage))
          if (typeof v === 'number') usage[k] = (usage[k] ?? 0) + v;
        models.add(reply.model);
        used.add(reply.model);
        proposed += raw.length;
        for (const c of raw) {
          const parsed = aiCase.safeParse({ ...(c as object), type });
          if (!parsed.success) continue;
          const draft = toDraft(e, template, parsed.data, reply.model);
          if (testCaseSchema.safeParse(draft).success) {
            drafts.push(draft);
            kept++;
          }
        }
      }
      notes.push({
        endpoint: label,
        proposed,
        kept,
        model: [...used].join(', ') || undefined,
        failed: failed.length ? failed : undefined,
        // Partial failures are shown only when nothing came back at all.
        error: kept
          ? undefined
          : (errors[0] ??
            (proposed ? 'The AI answer did not match the expected format' : 'The AI returned no tests')),
      });
    }
    await this.audit.log(user, 'ai.edge_cases_generated', 'OpenApiSource', sourceId, {
      projectId: s.projectId,
      metadata: { models: [...models], endpoints: endpoints.length, drafts: drafts.length, usage },
    });
    return { models: [...models], drafts, notes, usage };
  }
}

const cap = (v: unknown, n: number) => {
  const t = JSON.stringify(v ?? null);
  return t.length > n ? t.slice(0, n) + '…' : t;
};

function prompt(e: OaEndpoint, template: ApiTestCaseInput, n: number, types: AiTestType[]) {
  return [
    `Write these test types:\n${types.map((t) => `- ${t}: ${AI_TEST_TYPES[t].guide}`).join('\n')}`,
    `Endpoint: ${e.method} ${e.path}${e.summary ? ` — ${e.summary}` : ''}`,
    e.description ? `Description: ${e.description.slice(0, 1000)}` : '',
    `Parameters: ${cap(
      e.parameters.map((p) => ({ name: p.name, in: p.in, required: p.required, schema: p.schema })),
      4000,
    )}`,
    `Request body schema: ${cap(e.requestBody?.content, 6000)}`,
    `Documented responses: ${cap(Object.fromEntries(Object.entries(e.responses).map(([k, r]) => [k, r.description ?? ''])), 1500)}`,
    `A valid request (start from this): ${template.request.method} ${template.request.url}${template.request.query.length ? `?${template.request.query.map((q) => `${q.key}=${q.value}`).join('&')}` : ''}`,
    `Its body: ${template.request.body.raw ?? 'none'}`,
    'To test a missing query parameter, list it in omitQuery.',
    `Give at most ${n} cases in total, spread over the requested types.`,
  ]
    .filter(Boolean)
    .join('\n');
}

/** The valid request with the model's single change applied, asserting the status codes it expects. */
function toDraft(
  e: OaEndpoint,
  template: ApiTestCaseInput,
  c: z.infer<typeof aiCase>,
  model: string,
): ApiTestCaseInput {
  const req = structuredClone(template.request);
  for (const [name, value] of Object.entries(c.pathParams)) {
    req.url = req.url.split(`{{${pathVar(e.path, name)}}}`).join(encodeURIComponent(String(value)));
  }
  for (const [key, value] of Object.entries(c.query)) {
    const q = req.query.find((x) => x.key === key);
    if (q) q.value = String(value);
    else req.query.push({ key, value: String(value) });
  }
  req.query = req.query.filter((q) => !c.omitQuery.includes(q.key));
  if (c.omitBody) req.body = { mode: 'none' };
  else if (c.body !== undefined)
    req.body = { mode: 'json', raw: typeof c.body === 'string' ? c.body : JSON.stringify(c.body, null, 2) };
  return {
    name: `${e.summary || `${e.method} ${e.path}`} – AI ${c.type}: ${c.name}`,
    category: AI_TEST_TYPES[c.type].category,
    description: `AI (${model}): ${c.why}`.slice(0, 5000),
    endpointKey: e.key,
    request: req,
    assertions: {
      logic: 'AND',
      rules: [
        { id: randomUUID().slice(0, 8), type: 'status_in', expected: c.expectedStatus.join(',') },
        ...c.responseFields
          .filter((p) => p.startsWith('$'))
          .map((path) => ({ id: randomUUID().slice(0, 8), type: 'jsonpath_exists', path })),
        ...(c.type === 'smoke'
          ? [{ id: randomUUID().slice(0, 8), type: 'response_time_lt', expected: '2000' }]
          : []),
      ],
    },
    extractions: [],
  } as ApiTestCaseInput;
}
