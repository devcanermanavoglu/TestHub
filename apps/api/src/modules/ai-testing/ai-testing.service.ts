import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type IORedis from 'ioredis';
import { faker } from '@faker-js/faker';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { generateTests, pathVar, type ApiTestCaseInput, type FakerLike, type OaEndpoint } from '@testhub/shared-types';
import { PrismaService } from '../../common/infra/prisma.service';
import { AccessService } from '../../common/infra/access.service';
import { config } from '../../common/infra/config';
import type { AuthUser } from '../../common/types';
import { REDIS } from '../../common/constants';
import { AuditService } from '../audit-logs/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { testCaseSchema } from '../openapi/openapi.service';
import { aiConfigured, chat, parseJsonObject } from './ai.client';

export const edgeCasesSchema = z.object({
  endpointKeys: z.array(z.string().max(600)).min(1).max(10),
  perEndpoint: z.number().int().min(1).max(15).default(6),
});

/** What the model must answer with; anything else is dropped. */
const aiCase = z.object({
  name: z.string().min(1).max(200),
  category: z.enum(['negative', 'boundary', 'business']).catch('negative'),
  why: z.string().max(1000).default(''),
  pathParams: z.record(z.union([z.string(), z.number(), z.boolean()])).default({}),
  query: z.record(z.union([z.string(), z.number(), z.boolean()])).default({}),
  omitQuery: z.array(z.string()).default([]),
  body: z.unknown().optional(),
  omitBody: z.boolean().default(false),
  expectedStatus: z.array(z.number().int().min(100).max(599)).min(1).max(6),
});

const SYSTEM = `You are a senior QA engineer designing API edge-case tests.
For the endpoint you get, propose tests a careful tester would add beyond the happy path:
boundary values (min/max length, 0, negative, very large numbers, max int), wrong types, missing or extra fields,
empty arrays/strings, unicode and special characters, injection-looking strings, invalid enum values,
non-existent ids, malformed ids, and business-rule violations.
Never propose destructive mass operations. Keep each test to ONE change from the valid request.
Answer with ONLY a JSON object, no prose:
{"cases":[{"name":"short title","category":"negative|boundary|business","why":"one sentence: what it checks",
"pathParams":{"param":"value"},"query":{"key":"value"},"omitQuery":["param to remove"],"body":<full JSON body to send, or omit to keep the valid body>,
"omitBody":false,"expectedStatus":[400,422]}]}
expectedStatus lists every status code a correct API may return for that input.`;

type Note = { endpoint: string; error?: string; proposed: number; kept: number; model?: string };
export type AiJob = {
  id: string;
  sourceId: string;
  userId: string;
  status: 'running' | 'done';
  createdAt: string;
  finishedAt?: string;
  endpointKeys: string[];
  /** Per endpoint key; missing = still thinking. */
  notes: Record<string, Note>;
  drafts: ApiTestCaseInput[];
};
const TTL = 7 * 24 * 3600;
const jobKey = (id: string) => `ai:job:${id}`;
const listKey = (sourceId: string, userId: string) => `ai:jobs:${sourceId}:${userId}`;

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
    await this.loadSource(user, sourceId);
    const job: AiJob = {
      id: randomUUID(),
      sourceId,
      userId: user.id,
      status: 'running',
      createdAt: new Date().toISOString(),
      endpointKeys: dto.endpointKeys,
      notes: {},
      drafts: [],
    };
    await this.save(job);
    await this.redis.multi().lpush(listKey(sourceId, user.id), job.id).ltrim(listKey(sourceId, user.id), 0, 19).expire(listKey(sourceId, user.id), TTL).exec();
    void this.run(user, job, dto.perEndpoint).catch((e) => this.logger.error(`AI job ${job.id} failed: ${(e as Error).message}`));
    return job;
  }

  async jobs(user: AuthUser, sourceId: string) {
    await this.loadSource(user, sourceId);
    const ids = await this.redis.lrange(listKey(sourceId, user.id), 0, 19);
    const jobs = await Promise.all(ids.map((id) => this.load(id)));
    return jobs
      .filter((j): j is AiJob => !!j)
      .map(({ drafts, notes, ...j }) => ({ ...j, drafts: drafts.length, done: Object.keys(notes).length }));
  }

  async job(user: AuthUser, id: string) {
    const j = await this.load(id);
    if (!j || j.userId !== user.id) throw new NotFoundException('AI job not found');
    return j;
  }

  async removeJob(user: AuthUser, id: string) {
    const j = await this.job(user, id);
    await this.redis.multi().del(jobKey(id)).lrem(listKey(j.sourceId, user.id), 0, id).exec();
    return { ok: true };
  }

  private async load(id: string) {
    const raw = await this.redis.get(jobKey(id));
    const job = raw ? (JSON.parse(raw) as AiJob) : null;
    // A job still "running" after 20 min was cut off by an API restart: show it as finished.
    if (job?.status === 'running' && Date.now() - Date.parse(job.createdAt) > 20 * 60_000) {
      job.status = 'done';
      for (const k of job.endpointKeys) job.notes[k] ??= { endpoint: k, error: 'Interrupted (server restarted), generate again', proposed: 0, kept: 0 };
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

  private async run(user: AuthUser, job: AiJob, perEndpoint: number) {
    const queue = [...job.endpointKeys];
    // Four endpoints at a time; saves are serialised by the single JS thread.
    const worker = async () => {
      for (let key = queue.shift(); key; key = queue.shift()) {
        const r = await this.edgeCases(user, job.sourceId, { endpointKeys: [key], perEndpoint }).catch((e: Error) => ({
          drafts: [],
          notes: [{ endpoint: key!, error: e.message, proposed: 0, kept: 0 }],
        }));
        job.drafts.push(...r.drafts);
        job.notes[key] = r.notes[0] ?? { endpoint: key, proposed: 0, kept: 0 };
        await this.save(job);
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    job.status = 'done';
    job.finishedAt = new Date().toISOString();
    await this.save(job);
    const failed = Object.values(job.notes).filter((n) => n.error).length;
    await this.notifications.notify([job.userId], {
      type: 'aiGenerated',
      title: failed && !job.drafts.length ? 'AI edge cases failed' : 'AI edge cases ready',
      message: `${job.drafts.length} draft test(s) for ${job.endpointKeys.length} endpoint(s)${failed ? `, ${failed} failed` : ''}. Review and save them.`,
      link: `/openapi/${job.sourceId}?aiJob=${job.id}`,
    });
  }

  status() {
    return { configured: aiConfigured(), model: config.AI_MODEL, fallbackModel: config.AI_FALLBACK_API_KEY ? config.AI_FALLBACK_MODEL : null };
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
    const notes: { endpoint: string; error?: string; proposed: number; kept: number; model?: string }[] = [];
    const usage: Record<string, number> = {};
    const models = new Set<string>();
    for (const e of endpoints) {
      const label = `${e.method} ${e.path}`;
      const template = generateTests(e, { select: { positive: ['valid'] }, faker: faker as unknown as FakerLike })[0];
      if (!template) {
        notes.push({ endpoint: label, error: 'Could not build a valid request to start from', proposed: 0, kept: 0 });
        continue;
      }
      try {
        const reply = await chat([
          { role: 'system', content: SYSTEM },
          { role: 'user', content: prompt(e, template, dto.perEndpoint) },
        ]);
        for (const [k, v] of Object.entries(reply.usage)) if (typeof v === 'number') usage[k] = (usage[k] ?? 0) + v;
        const raw = (parseJsonObject(reply.content) as { cases?: unknown[] }).cases ?? [];
        models.add(reply.model);
        let kept = 0;
        for (const c of raw.slice(0, dto.perEndpoint)) {
          const parsed = aiCase.safeParse(c);
          if (!parsed.success) continue;
          const draft = toDraft(e, template, parsed.data, reply.model);
          if (testCaseSchema.safeParse(draft).success) {
            drafts.push(draft);
            kept++;
          }
        }
        notes.push({ endpoint: label, proposed: raw.length, kept, model: reply.model });
      } catch (err) {
        notes.push({ endpoint: label, error: (err as Error).message, proposed: 0, kept: 0 });
      }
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

function prompt(e: OaEndpoint, template: ApiTestCaseInput, n: number) {
  return [
    `Endpoint: ${e.method} ${e.path}${e.summary ? ` — ${e.summary}` : ''}`,
    e.description ? `Description: ${e.description.slice(0, 1000)}` : '',
    `Parameters: ${cap(e.parameters.map((p) => ({ name: p.name, in: p.in, required: p.required, schema: p.schema })), 4000)}`,
    `Request body schema: ${cap(e.requestBody?.content, 6000)}`,
    `Documented responses: ${cap(Object.fromEntries(Object.entries(e.responses).map(([k, r]) => [k, r.description ?? ''])), 1500)}`,
    `A valid request (start from this): ${template.request.method} ${template.request.url}${template.request.query.length ? `?${template.request.query.map((q) => `${q.key}=${q.value}`).join('&')}` : ''}`,
    `Its body: ${template.request.body.raw ?? 'none'}`,
    'To test a missing query parameter, list it in omitQuery.',
    `Give at most ${n} cases.`,
  ]
    .filter(Boolean)
    .join('\n');
}

/** The valid request with the model's single change applied, asserting the status codes it expects. */
function toDraft(e: OaEndpoint, template: ApiTestCaseInput, c: z.infer<typeof aiCase>, model: string): ApiTestCaseInput {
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
  else if (c.body !== undefined) req.body = { mode: 'json', raw: typeof c.body === 'string' ? c.body : JSON.stringify(c.body, null, 2) };
  return {
    name: `${e.summary || `${e.method} ${e.path}`} – AI: ${c.name}`,
    category: c.category,
    description: `AI (${model}): ${c.why}`.slice(0, 5000),
    endpointKey: e.key,
    request: req,
    assertions: { logic: 'AND', rules: [{ id: randomUUID().slice(0, 8), type: 'status_in', expected: c.expectedStatus.join(',') }] },
    extractions: [],
  } as ApiTestCaseInput;
}
