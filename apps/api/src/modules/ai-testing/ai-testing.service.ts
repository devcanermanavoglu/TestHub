import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { faker } from '@faker-js/faker';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { generateTests, pathVar, type ApiTestCaseInput, type FakerLike, type OaEndpoint } from '@testhub/shared-types';
import { PrismaService } from '../../common/infra/prisma.service';
import { AccessService } from '../../common/infra/access.service';
import { config } from '../../common/infra/config';
import type { AuthUser } from '../../common/types';
import { AuditService } from '../audit-logs/audit.service';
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
"pathParams":{"param":"value"},"query":{"key":"value"},"body":<full JSON body to send, or omit to keep the valid body>,
"omitBody":false,"expectedStatus":[400,422]}]}
expectedStatus lists every status code a correct API may return for that input.`;

@Injectable()
export class AiTestingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  status() {
    return { configured: aiConfigured(), model: config.AI_MODEL, fallbackModel: config.AI_FALLBACK_API_KEY ? config.AI_FALLBACK_MODEL : null };
  }

  /** Asks the model for edge cases per endpoint and returns them as draft test cases (nothing is saved). */
  async edgeCases(user: AuthUser, sourceId: string, dto: z.infer<typeof edgeCasesSchema>) {
    const s = await this.prisma.openApiSource.findFirst({ where: { id: sourceId, deletedAt: null } });
    if (!s) throw new NotFoundException('API source not found');
    // tests:write: generating costs AI credits, so viewers cannot trigger it.
    await this.access.assertProject(user, s.projectId, 'tests:write');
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
    `A valid request body (start from this): ${template.request.body.raw ?? 'none'}`,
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
