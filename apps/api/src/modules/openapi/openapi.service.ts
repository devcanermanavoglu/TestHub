import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { faker } from '@faker-js/faker';
import { z } from 'zod';
import { Prisma } from '@testhub/database';
import { blobKey, sha256, type StorageDriver } from '@testhub/shared-config';
import {
  compileCollection,
  diffSpecs,
  generateTests,
  isMutating,
  type ApiTestCaseInput,
  type CompiledCase,
  type FakerLike,
  type OaEndpoint,
  type SpecDiff,
  type TestCategory,
} from '@testhub/shared-types';
import { PrismaService } from '../../common/infra/prisma.service';
import { AccessService } from '../../common/infra/access.service';
import { STORAGE } from '../../common/constants';
import type { AuthUser } from '../../common/types';
import { AuditService } from '../audit-logs/audit.service';
import { PostmanService } from '../postman/postman.service';
import { ExecutionsService } from '../executions/executions.service';
import { loadSpec, type LoadedSpec } from './spec-loader';

const kv = z.object({ key: z.string().max(500), value: z.string().max(20_000), enabled: z.boolean().optional(), description: z.string().max(500).optional() });
const rule: z.ZodType = z.lazy(() =>
  z.union([
    z.object({ logic: z.enum(['AND', 'OR']), rules: z.array(rule).max(50) }),
    z.object({
      id: z.string().max(50),
      type: z.string().max(40),
      path: z.string().max(500).optional(),
      header: z.string().max(200).optional(),
      expected: z.string().max(5000).optional(),
      schema: z.record(z.unknown()).optional(),
    }),
  ]),
);
export const testCaseSchema = z.object({
  name: z.string().min(1).max(300),
  category: z.enum(['positive', 'negative', 'boundary', 'response', 'business', 'manual']).default('manual'),
  description: z.string().max(5000).nullish(),
  endpointKey: z.string().max(600).nullish(),
  enabled: z.boolean().optional(),
  request: z.object({
    method: z.string().min(3).max(10).transform((m) => m.toUpperCase()),
    url: z.string().min(1).max(4000),
    query: z.array(kv).max(100).default([]),
    headers: z.array(kv).max(100).default([]),
    auth: z.object({
      type: z.enum(['none', 'bearer', 'basic', 'apikey']),
      token: z.string().max(5000).optional(),
      username: z.string().max(500).optional(),
      password: z.string().max(500).optional(),
      key: z.string().max(200).optional(),
      value: z.string().max(5000).optional(),
      in: z.enum(['header', 'query']).optional(),
    }),
    body: z.object({ mode: z.enum(['none', 'json', 'form-data', 'urlencoded', 'raw', 'xml']), raw: z.string().max(1_000_000).optional(), fields: z.array(kv).max(200).optional() }),
  }),
  assertions: z.object({ logic: z.enum(['AND', 'OR']), rules: z.array(rule).max(50) }).default({ logic: 'AND', rules: [] }),
  extractions: z
    .array(z.object({ variable: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), from: z.enum(['body', 'header', 'status']), path: z.string().max(500), secret: z.boolean().optional() }))
    .max(30)
    .default([]),
  preRequestScript: z.string().max(100_000).nullish(),
  testScript: z.string().max(100_000).nullish(),
});
export type TestCaseDto = z.infer<typeof testCaseSchema>;

export const specInputSchema = z.object({
  projectId: z.string().uuid(),
  url: z.string().url().max(2000).optional(),
  content: z.string().max(20 * 1024 * 1024).optional(),
});
export const importSchema = specInputSchema.extend({
  name: z.string().min(1).max(200).optional(),
  /** endpoint keys to import; empty = all */
  selected: z.array(z.string().max(600)).max(5000).default([]),
  excludeDeprecated: z.boolean().default(false),
  environmentId: z.string().uuid().optional(),
});
export const generateSchema = z.object({
  endpointKeys: z.array(z.string().max(600)).min(1).max(500),
  select: z.record(z.array(z.string().max(40)).max(20)),
  responseTimeMs: z.number().int().min(1).max(600_000).default(1000),
});
export const runSchema = z.object({
  caseIds: z.array(z.string().uuid()).max(2000).default([]),
  environmentId: z.string().uuid().optional(),
  /** must be true when the selection contains POST/PUT/PATCH/DELETE requests */
  allowMutating: z.boolean().default(false),
  confirmProtected: z.boolean().optional(),
  iterations: z.number().int().min(1).max(100).optional(),
  requestTimeoutMs: z.number().int().min(100).max(300_000).optional(),
});

const ENDPOINT_SELECT = { id: true, key: true, operationId: true, method: true, path: true, summary: true, description: true, tags: true, deprecated: true, parameters: true, requestBody: true, responses: true, security: true, order: true } as const;

@Injectable()
export class OpenApiService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly postman: PostmanService,
    private readonly executions: ExecutionsService,
    @Inject(STORAGE) private readonly storage: StorageDriver,
  ) {}

  private async allowlist(projectId: string) {
    const p = await this.prisma.project.findFirst({ where: { id: projectId, deletedAt: null }, select: { allowedHosts: true } });
    if (!p) throw new NotFoundException('Project not found');
    return p.allowedHosts;
  }

  private async source(user: AuthUser, id: string, perm: 'tests:read' | 'tests:write') {
    const s = await this.prisma.openApiSource.findFirst({ where: { id, deletedAt: null } });
    if (!s) throw new NotFoundException('API source not found');
    await this.access.assertProject(user, s.projectId, perm);
    return s;
  }

  private async load(user: AuthUser, input: z.infer<typeof specInputSchema>): Promise<LoadedSpec> {
    await this.access.assertProject(user, input.projectId, 'tests:write');
    return loadSpec(input, input.url ? await this.allowlist(input.projectId) : []);
  }

  async preview(user: AuthUser, input: z.infer<typeof specInputSchema>) {
    const s = await this.load(user, input);
    const methods: Record<string, number> = {};
    for (const e of s.endpoints) methods[e.method] = (methods[e.method] ?? 0) + 1;
    return {
      info: s.info,
      resolvedUrl: s.resolvedUrl,
      totals: { endpoints: s.endpoints.length, schemas: s.info.schemaCount, tags: new Set(s.endpoints.flatMap((e) => e.tags)).size, deprecated: s.endpoints.filter((e) => e.deprecated).length },
      methods,
      endpoints: s.endpoints.map((e) => ({ key: e.key, method: e.method, path: e.path, summary: e.summary, operationId: e.operationId, tags: e.tags, deprecated: e.deprecated })),
    };
  }

  private async storeSpec(user: AuthUser, s: LoadedSpec) {
    const content = Buffer.from(JSON.stringify(s.doc));
    const hash = sha256(content);
    await this.storage.put(blobKey(hash), content);
    return { storageKey: blobKey(hash), sha256: hash };
  }

  private endpointRows(endpoints: OaEndpoint[]) {
    return endpoints.map((e) => ({
      key: e.key,
      operationId: e.operationId ?? null,
      method: e.method,
      path: e.path,
      summary: e.summary ?? null,
      description: e.description ?? null,
      tags: e.tags,
      deprecated: e.deprecated,
      parameters: e.parameters as unknown as Prisma.InputJsonValue,
      requestBody: (e.requestBody ?? Prisma.DbNull) as unknown as Prisma.InputJsonValue,
      responses: e.responses as unknown as Prisma.InputJsonValue,
      security: e.security as unknown as Prisma.InputJsonValue,
      order: e.order,
    }));
  }

  async importSpec(user: AuthUser, dto: z.infer<typeof importSchema>) {
    const s = await this.load(user, dto);
    let endpoints = s.endpoints;
    if (dto.selected.length) {
      const sel = new Set(dto.selected);
      endpoints = endpoints.filter((e) => sel.has(e.key));
    }
    if (dto.excludeDeprecated) endpoints = endpoints.filter((e) => !e.deprecated);
    if (!endpoints.length) throw new BadRequestException('No endpoints selected');
    const blob = await this.storeSpec(user, s);
    const name = dto.name?.trim() || s.info.title;
    const result = await this.prisma.$transaction(async (tx) => {
      const src = await tx.openApiSource.create({
        data: { projectId: dto.projectId, name, sourceType: dto.url ? 'URL' : 'FILE', url: s.resolvedUrl ?? dto.url ?? null, baseUrl: s.info.baseUrl, createdById: user.id },
      });
      const v = await tx.openApiVersion.create({
        data: {
          sourceId: src.id,
          version: 1,
          title: s.info.title,
          apiVersion: s.info.apiVersion,
          specVersion: s.info.specVersion,
          ...blob,
          endpointCount: endpoints.length,
          schemaCount: s.info.schemaCount,
          createdById: user.id,
        },
      });
      await tx.apiEndpoint.createMany({ data: this.endpointRows(endpoints).map((e) => ({ ...e, sourceId: src.id, versionId: v.id })) });
      await tx.openApiSource.update({ where: { id: src.id }, data: { currentVersionId: v.id } });
      return src;
    });
    if (dto.environmentId && s.info.baseUrl) await this.ensureBaseUrl(user, dto.projectId, dto.environmentId, s.info.baseUrl);
    await this.audit.log(user, 'openapi.imported', 'OpenApiSource', result.id, { projectId: dto.projectId, metadata: { name, endpoints: endpoints.length, url: dto.url } });
    return { id: result.id, name, endpoints: endpoints.length };
  }

  /** Adds a non-secret baseUrl variable to the chosen environment when it has none. */
  private async ensureBaseUrl(user: AuthUser, projectId: string, environmentId: string, baseUrl: string) {
    const allowed = await this.access.assertProject(user, projectId, 'environments:manage').then(() => true, () => false);
    if (!allowed) return;
    const env = await this.prisma.environment.findFirst({ where: { id: environmentId, projectId, deletedAt: null }, include: { variables: { where: { key: 'baseUrl' } } } });
    if (env && !env.variables.length) {
      await this.prisma.environmentVariable.create({ data: { environmentId, key: 'baseUrl', value: baseUrl, description: 'Added by OpenAPI import', createdById: user.id, updatedById: user.id } });
    }
  }

  async list(user: AuthUser, projectId: string) {
    await this.access.assertProject(user, projectId, 'tests:read');
    const rows = await this.prisma.openApiSource.findMany({
      where: { projectId, deletedAt: null },
      orderBy: { createdAt: 'desc' },
      include: { _count: { select: { testCases: true } }, versions: { orderBy: { version: 'desc' }, take: 1, select: { version: true, title: true, apiVersion: true, specVersion: true, endpointCount: true, createdAt: true } } },
    });
    return rows.map(({ versions, _count, ...r }) => ({ ...r, current: versions[0] ?? null, testCaseCount: _count.testCases }));
  }

  async get(user: AuthUser, id: string) {
    const s = await this.source(user, id, 'tests:read');
    const [version, endpoints, testCases, pendingSync] = await Promise.all([
      s.currentVersionId ? this.prisma.openApiVersion.findUnique({ where: { id: s.currentVersionId } }) : null,
      s.currentVersionId ? this.prisma.apiEndpoint.findMany({ where: { versionId: s.currentVersionId }, orderBy: { order: 'asc' }, select: ENDPOINT_SELECT }) : [],
      this.prisma.apiTestCase.findMany({ where: { sourceId: id }, orderBy: { order: 'asc' } }),
      this.prisma.openApiSyncHistory.findFirst({ where: { sourceId: id, status: 'PENDING' }, orderBy: { createdAt: 'desc' }, select: { id: true } }),
    ]);
    const keys = new Set(endpoints.map((e) => e.key));
    return {
      ...s,
      version,
      endpoints,
      testCases: testCases.map((c) => ({ ...c, mutating: isMutating((c.request as { method: string }).method), orphaned: !!c.endpointKey && !keys.has(c.endpointKey) })),
      pendingSyncId: pendingSync?.id ?? null,
    };
  }

  async update(user: AuthUser, id: string, dto: { name?: string; baseUrl?: string | null }) {
    await this.source(user, id, 'tests:write');
    return this.prisma.openApiSource.update({ where: { id }, data: { name: dto.name, baseUrl: dto.baseUrl } });
  }

  async remove(user: AuthUser, id: string) {
    const s = await this.source(user, id, 'tests:write');
    await this.prisma.openApiSource.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit.log(user, 'openapi.deleted', 'OpenApiSource', id, { projectId: s.projectId, metadata: { name: s.name } });
  }

  // ───────── test cases ─────────

  private async nextOrder(sourceId: string) {
    const last = await this.prisma.apiTestCase.findFirst({ where: { sourceId }, orderBy: { order: 'desc' }, select: { order: true } });
    return (last?.order ?? -1) + 1;
  }

  private caseData(dto: TestCaseDto) {
    return {
      name: dto.name,
      category: dto.category,
      description: dto.description ?? null,
      endpointKey: dto.endpointKey ?? null,
      enabled: dto.enabled ?? true,
      request: dto.request as unknown as Prisma.InputJsonValue,
      assertions: dto.assertions as unknown as Prisma.InputJsonValue,
      extractions: dto.extractions as unknown as Prisma.InputJsonValue,
      preRequestScript: dto.preRequestScript ?? null,
      testScript: dto.testScript ?? null,
    };
  }

  async createCases(user: AuthUser, id: string, cases: TestCaseDto[]) {
    await this.source(user, id, 'tests:write');
    let order = await this.nextOrder(id);
    const created = [];
    for (const c of cases) created.push(await this.prisma.apiTestCase.create({ data: { ...this.caseData(c), sourceId: id, order: order++, createdById: user.id } }));
    return created;
  }

  private async caseOf(user: AuthUser, caseId: string, perm: 'tests:read' | 'tests:write') {
    const c = await this.prisma.apiTestCase.findUnique({ where: { id: caseId } });
    if (!c) throw new NotFoundException('Test case not found');
    await this.source(user, c.sourceId, perm);
    return c;
  }

  async updateCase(user: AuthUser, caseId: string, dto: TestCaseDto) {
    await this.caseOf(user, caseId, 'tests:write');
    return this.prisma.apiTestCase.update({ where: { id: caseId }, data: this.caseData(dto) });
  }

  async removeCase(user: AuthUser, caseId: string) {
    await this.caseOf(user, caseId, 'tests:write');
    await this.prisma.apiTestCase.delete({ where: { id: caseId } });
  }

  async reorder(user: AuthUser, id: string, ids: string[]) {
    await this.source(user, id, 'tests:write');
    await this.prisma.$transaction(ids.map((cid, i) => this.prisma.apiTestCase.updateMany({ where: { id: cid, sourceId: id }, data: { order: i } })));
  }

  /** Drafts only — nothing is saved or run until the user confirms. */
  async generate(user: AuthUser, id: string, dto: z.infer<typeof generateSchema>) {
    const s = await this.source(user, id, 'tests:read');
    const endpoints = await this.prisma.apiEndpoint.findMany({ where: { versionId: s.currentVersionId ?? '', key: { in: dto.endpointKeys } }, orderBy: { order: 'asc' } });
    const out: ApiTestCaseInput[] = [];
    for (const e of endpoints) {
      out.push(...generateTests(e as unknown as OaEndpoint, { select: dto.select as Partial<Record<Exclude<TestCategory, 'manual'>, string[]>>, responseTimeMs: dto.responseTimeMs, faker: faker as unknown as FakerLike }));
    }
    return out.slice(0, 1000);
  }

  // ───────── run / export ─────────

  /** Compiles every test case into the source's Postman collection (new version only when the content changed). */
  async compile(user: AuthUser, id: string) {
    const s = await this.source(user, id, 'tests:read');
    const cases = await this.prisma.apiTestCase.findMany({ where: { sourceId: id, enabled: true }, orderBy: { order: 'asc' } });
    const col = compileCollection(`${s.name} · API tests`, s.baseUrl, cases.map((c) => c as unknown as CompiledCase), `Generated by TestHub from OpenAPI source "${s.name}". Edit the test cases in the API Explorer.`);
    return { source: s, collection: col, cases };
  }

  async run(user: AuthUser, id: string, dto: z.infer<typeof runSchema>) {
    const { source: s, collection, cases } = await this.compile(user, id);
    const selected = dto.caseIds.length ? cases.filter((c) => dto.caseIds.includes(c.id)) : cases;
    if (!selected.length) throw new BadRequestException('No enabled test cases selected');
    const mutating = selected.filter((c) => isMutating((c.request as { method: string }).method));
    if (mutating.length && !dto.allowMutating) {
      throw new BadRequestException(`${mutating.length} selected request(s) change data (POST/PUT/PATCH/DELETE). Confirm to include them.`);
    }
    await this.access.assertProject(user, s.projectId, 'executions:run');
    const stored = await this.postman.storeCollection(user, s.projectId, collection, s.collectionId ?? undefined, { skipIfUnchanged: true });
    if (stored.collectionId !== s.collectionId) await this.prisma.openApiSource.update({ where: { id }, data: { collectionId: stored.collectionId } });
    return this.executions.create(user, {
      projectId: s.projectId,
      target: { type: 'postman', collectionId: stored.collectionId, itemIds: selected.length === cases.length ? [] : selected.map((c) => c.id) },
      environmentId: dto.environmentId,
      confirmProtected: dto.confirmProtected,
      config: { ...(dto.iterations ? { iterations: dto.iterations } : {}), ...(dto.requestTimeoutMs ? { requestTimeoutMs: dto.requestTimeoutMs } : {}) },
      name: selected.length === 1 ? `${s.name}: ${selected[0]!.name}` : `${s.name}: ${selected.length} API tests`,
    });
  }

  async exportAs(user: AuthUser, id: string, format: 'postman' | 'json' | 'openapi') {
    if (format === 'postman') {
      const { source, collection } = await this.compile(user, id);
      return { filename: `${source.name}.postman_collection.json`, body: JSON.stringify(collection, null, 2) };
    }
    const s = await this.source(user, id, 'tests:read');
    if (format === 'openapi') {
      const v = s.currentVersionId ? await this.prisma.openApiVersion.findUnique({ where: { id: s.currentVersionId } }) : null;
      if (!v) throw new NotFoundException('No spec version');
      return { filename: `${s.name}.openapi.json`, body: (await this.storage.get(v.storageKey)).toString('utf8') };
    }
    const full = await this.get(user, id);
    return {
      filename: `${s.name}.testhub-api-tests.json`,
      body: JSON.stringify({ source: { name: s.name, baseUrl: s.baseUrl, url: s.url }, endpoints: full.endpoints, testCases: full.testCases.map(({ id: _i, sourceId: _s, createdById: _c, ...c }) => c) }, null, 2),
    };
  }

  // ───────── synchronization ─────────

  async sync(user: AuthUser, id: string, input: { url?: string; content?: string }) {
    const s = await this.source(user, id, 'tests:write');
    const url = input.url ?? (input.content ? undefined : s.url ?? undefined);
    if (!url && !input.content) throw new BadRequestException('This source was not imported from a URL — upload the new document');
    const loaded = await loadSpec({ url, content: input.content }, url ? await this.allowlist(s.projectId) : []);
    const current = await this.prisma.apiEndpoint.findMany({ where: { versionId: s.currentVersionId ?? '' }, orderBy: { order: 'asc' } });
    // Compare only endpoints this source tracks, plus everything new in the document.
    const tracked = new Set(current.map((e) => e.key));
    const before = current as unknown as OaEndpoint[];
    const after = loaded.endpoints.filter((e) => tracked.has(e.key) || !before.some((b) => b.key === e.key));
    const diff = diffSpecs(before, after);
    const blob = await this.storeSpec(user, loaded);
    const fromVersion = (await this.prisma.openApiVersion.findUnique({ where: { id: s.currentVersionId ?? '' } }))?.version ?? 0;
    await this.prisma.openApiSyncHistory.updateMany({ where: { sourceId: id, status: 'PENDING' }, data: { status: 'REJECTED', decidedAt: new Date() } });
    const h = await this.prisma.openApiSyncHistory.create({
      data: { sourceId: id, fromVersion, status: 'PENDING', candidateStorageKey: blob.storageKey, diff: diff as unknown as Prisma.InputJsonValue, createdById: user.id },
    });
    const affected = await this.prisma.apiTestCase.findMany({ where: { sourceId: id, endpointKey: { in: [...diff.removed, ...diff.modified.map((m) => m.key)] } }, select: { id: true, name: true, endpointKey: true } });
    return { id: h.id, diff, affectedTestCases: affected, unchanged: !diff.added.length && !diff.removed.length && !diff.modified.length };
  }

  async decideSync(user: AuthUser, syncId: string, apply: boolean) {
    const h = await this.prisma.openApiSyncHistory.findUnique({ where: { id: syncId } });
    if (!h || h.status !== 'PENDING') throw new NotFoundException('No pending synchronization');
    const s = await this.source(user, h.sourceId, 'tests:write');
    if (!apply) {
      await this.prisma.openApiSyncHistory.update({ where: { id: syncId }, data: { status: 'REJECTED', decidedAt: new Date() } });
      return { status: 'REJECTED' };
    }
    const loaded = await loadSpec({ content: (await this.storage.get(h.candidateStorageKey)).toString('utf8') }, []);
    const diff = h.diff as unknown as SpecDiff;
    const current = await this.prisma.apiEndpoint.findMany({ where: { versionId: s.currentVersionId ?? '' }, select: { key: true } });
    const keep = new Set([...current.map((e) => e.key), ...diff.added]);
    const endpoints = loaded.endpoints.filter((e) => keep.has(e.key));
    const blob = { storageKey: h.candidateStorageKey, sha256: h.candidateStorageKey.split('/').pop() ?? '' };
    const version = await this.prisma.$transaction(async (tx) => {
      const last = await tx.openApiVersion.findFirst({ where: { sourceId: s.id }, orderBy: { version: 'desc' } });
      const v = await tx.openApiVersion.create({
        data: {
          sourceId: s.id,
          version: (last?.version ?? 0) + 1,
          title: loaded.info.title,
          apiVersion: loaded.info.apiVersion,
          specVersion: loaded.info.specVersion,
          ...blob,
          endpointCount: endpoints.length,
          schemaCount: loaded.info.schemaCount,
          createdById: user.id,
        },
      });
      await tx.apiEndpoint.createMany({ data: this.endpointRows(endpoints).map((e) => ({ ...e, sourceId: s.id, versionId: v.id })) });
      await tx.openApiSource.update({ where: { id: s.id }, data: { currentVersionId: v.id } });
      await tx.openApiSyncHistory.update({ where: { id: syncId }, data: { status: 'APPLIED', toVersion: v.version, decidedAt: new Date() } });
      return v.version;
    });
    // Test cases are never rewritten by a sync; cases of removed endpoints show as "orphaned".
    await this.audit.log(user, 'openapi.synced', 'OpenApiSource', s.id, { projectId: s.projectId, metadata: { version, added: diff.added.length, removed: diff.removed.length, modified: diff.modified.length } });
    return { status: 'APPLIED', version };
  }

  async syncHistory(user: AuthUser, id: string) {
    await this.source(user, id, 'tests:read');
    return this.prisma.openApiSyncHistory.findMany({ where: { sourceId: id }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, fromVersion: true, toVersion: true, status: true, diff: true, createdAt: true, decidedAt: true } });
  }

  async endpointSchema(user: AuthUser, id: string, endpointId: string) {
    await this.source(user, id, 'tests:read');
    const e = await this.prisma.apiEndpoint.findFirst({ where: { id: endpointId, sourceId: id }, select: ENDPOINT_SELECT });
    if (!e) throw new NotFoundException('Endpoint not found');
    return e;
  }
}
