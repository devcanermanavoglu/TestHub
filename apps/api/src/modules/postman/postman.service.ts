import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { blobKey, sha256, type StorageDriver } from '@testhub/shared-config';
import {
  assertCollection,
  dependencyWarnings,
  ensureItemIds,
  flattenCollection,
  maskDeep,
  parsePostmanEnvironment,
  PmCollection,
  PmItem,
  PostmanFormatError,
  unmaskDeep,
} from '@testhub/shared-types';
import { PrismaService } from '../../common/infra/prisma.service';
import { AccessService } from '../../common/infra/access.service';
import { STORAGE } from '../../common/constants';
import { AuditService } from '../audit-logs/audit.service';
import { EnvironmentsService } from '../environments/environments.service';
import type { AuthUser } from '../../common/types';

const parseJson = (f: Express.Multer.File) => {
  try {
    return JSON.parse(f.buffer.toString('utf8')) as unknown;
  } catch {
    throw new BadRequestException(`${f.originalname} is not valid JSON`);
  }
};

@Injectable()
export class PostmanService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly envs: EnvironmentsService,
    @Inject(STORAGE) private readonly storage: StorageDriver,
  ) {}

  private async collection(user: AuthUser, id: string, perm: 'tests:read' | 'tests:write') {
    const c = await this.prisma.postmanCollection.findFirst({ where: { id, deletedAt: null } });
    if (!c) throw new NotFoundException('Collection not found');
    await this.access.assertProject(user, c.projectId, perm);
    return c;
  }

  /** Imports a collection (new, or a new immutable version of an existing one). */
  async importCollection(user: AuthUser, projectId: string, file: Express.Multer.File, collectionId?: string) {
    await this.access.assertProject(user, projectId, 'tests:write');
    if (!file) throw new BadRequestException('No file uploaded');
    let col: PmCollection;
    try {
      col = ensureItemIds(assertCollection(parseJson(file)));
    } catch (e) {
      if (e instanceof PostmanFormatError) throw new BadRequestException(e.message);
      throw e;
    }
    const result = await this.storeCollection(user, projectId, col, collectionId);
    await this.audit.log(user, 'postman.collection_imported', 'PostmanCollection', result.collectionId, { projectId, metadata: { name: col.info.name, version: result.version } });
    return result;
  }

  /**
   * Stores a parsed collection as a new immutable version (creating the collection when needed).
   * With `skipIfUnchanged`, returns the current version when the content hash is identical (used by OpenAPI test sync).
   */
  async storeCollection(user: AuthUser, projectId: string, col: PmCollection, collectionId?: string, opts: { skipIfUnchanged?: boolean } = {}) {
    const content = Buffer.from(JSON.stringify(col));
    const hash = sha256(content);
    await this.storage.put(blobKey(hash), content);
    const flat = flattenCollection(col);
    if (opts.skipIfUnchanged && collectionId) {
      const cur = await this.prisma.postmanCollection.findFirst({ where: { id: collectionId, deletedAt: null } });
      const v = cur?.currentVersionId ? await this.prisma.postmanCollectionVersion.findUnique({ where: { id: cur.currentVersionId } }) : null;
      if (v && v.sha256 === hash) return { collectionId, version: v.version, versionId: v.id, name: col.info.name, requests: flat.filter((f) => !f.isFolder).length, folders: flat.filter((f) => f.isFolder).length };
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const c = collectionId
        ? await tx.postmanCollection.findFirstOrThrow({ where: { id: collectionId, projectId, deletedAt: null } })
        : await tx.postmanCollection.create({ data: { projectId, name: col.info.name, description: col.info.description, createdById: user.id } });
      const last = await tx.postmanCollectionVersion.findFirst({ where: { collectionId: c.id }, orderBy: { version: 'desc' } });
      const v = await tx.postmanCollectionVersion.create({
        data: { collectionId: c.id, version: (last?.version ?? 0) + 1, storageKey: blobKey(hash), sha256: hash, size: content.length, createdById: user.id },
      });
      await tx.postmanRequest.createMany({ data: flat.map((f) => ({ ...f, collectionId: c.id, versionId: v.id })) });
      await tx.postmanCollection.update({ where: { id: c.id }, data: { currentVersionId: v.id, name: col.info.name } });
      return { collectionId: c.id, version: v.version, versionId: v.id };
    });
    return { ...result, name: col.info.name, requests: flat.filter((f) => !f.isFolder).length, folders: flat.filter((f) => f.isFolder).length };
  }

  /** Postman environment export → TestHub environment (new or merged into an existing one). */
  async importEnvironment(user: AuthUser, projectId: string, file: Express.Multer.File, environmentId?: string) {
    await this.access.assertProject(user, projectId, 'environments:manage');
    let parsed: ReturnType<typeof parsePostmanEnvironment>;
    try {
      parsed = parsePostmanEnvironment(parseJson(file));
    } catch (e) {
      if (e instanceof PostmanFormatError) throw new BadRequestException(e.message);
      throw e;
    }
    let envId = environmentId;
    if (!envId) {
      const existing = await this.prisma.environment.findFirst({ where: { projectId, name: parsed.name, deletedAt: null } });
      envId = existing?.id ?? (await this.envs.create(user, projectId, { name: parsed.name })).id;
    }
    await this.envs.importValues(user, envId, parsed.values);
    return { environmentId: envId, variables: parsed.values.length };
  }

  async list(user: AuthUser, projectId: string) {
    await this.access.assertProject(user, projectId, 'tests:read');
    const cols = await this.prisma.postmanCollection.findMany({ where: { projectId, deletedAt: null }, orderBy: { name: 'asc' } });
    const counts = await this.prisma.postmanRequest.groupBy({
      by: ['versionId'],
      where: { versionId: { in: cols.map((c) => c.currentVersionId!).filter(Boolean) }, isFolder: false },
      _count: true,
    });
    const versions = await this.prisma.postmanCollectionVersion.findMany({ where: { id: { in: cols.map((c) => c.currentVersionId!).filter(Boolean) } } });
    return cols.map((c) => ({
      ...c,
      requestCount: counts.find((x) => x.versionId === c.currentVersionId)?._count ?? 0,
      version: versions.find((v) => v.id === c.currentVersionId)?.version ?? 0,
    }));
  }

  async get(user: AuthUser, id: string) {
    const c = await this.collection(user, id, 'tests:read');
    const [items, dataFiles, version] = await Promise.all([
      this.prisma.postmanRequest.findMany({ where: { versionId: c.currentVersionId ?? undefined }, orderBy: { order: 'asc' } }),
      this.prisma.postmanDataFile.findMany({ where: { collectionId: id }, orderBy: { createdAt: 'desc' } }),
      c.currentVersionId ? this.prisma.postmanCollectionVersion.findUnique({ where: { id: c.currentVersionId } }) : null,
    ]);
    // Latest result per request for status icons.
    const last = await this.prisma.$queryRaw<{ requestItemId: string; status: string }[]>`
      SELECT DISTINCT ON (i."requestItemId") i."requestItemId", i.status FROM "ExecutionItem" i
      JOIN "Execution" e ON e.id = i."executionId"
      WHERE e."collectionId" = ${id}::uuid AND i."requestItemId" IS NOT NULL
      ORDER BY i."requestItemId", i."createdAt" DESC`;
    const statusOf = new Map(last.map((l) => [l.requestItemId, l.status]));
    return { ...c, version, dataFiles, items: items.map((i) => ({ ...i, lastStatus: statusOf.get(i.itemId) ?? null })) };
  }

  /** Full request definition (url, headers, body, scripts) for the request detail panel; sensitive headers masked. */
  async item(user: AuthUser, id: string, itemId: string) {
    const c = await this.collection(user, id, 'tests:read');
    const v = await this.prisma.postmanCollectionVersion.findUniqueOrThrow({ where: { id: c.currentVersionId! } });
    const col = JSON.parse((await this.storage.get(v.storageKey)).toString('utf8')) as PmCollection;
    const find = (items: PmItem[]): PmItem | null => {
      for (const it of items) {
        if (it.id === itemId) return it;
        const f = it.item ? find(it.item) : null;
        if (f) return f;
      }
      return null;
    };
    const it = find(col.item);
    if (!it) throw new NotFoundException('Item not found');
    const { item: _children, ...rest } = it;
    return maskDeep({ ...rest, collectionVariables: col.variable ?? [] });
  }

  /** Saves an edited request (url, headers, body, scripts) as a new collection version; masked secrets keep their stored value. */
  async updateItem(user: AuthUser, id: string, itemId: string, edit: { method: string; url: string; headers: { key: string; value: string; disabled?: boolean }[]; body: string; prerequest: string; test: string }) {
    const c = await this.collection(user, id, 'tests:write');
    const v = await this.prisma.postmanCollectionVersion.findUniqueOrThrow({ where: { id: c.currentVersionId! } });
    const col = JSON.parse((await this.storage.get(v.storageKey)).toString('utf8')) as PmCollection;
    const find = (items: PmItem[]): PmItem | null => {
      for (const it of items) {
        if (it.id === itemId) return it;
        const f = it.item ? find(it.item) : null;
        if (f) return f;
      }
      return null;
    };
    const it = find(col.item);
    if (!it || it.item) throw new NotFoundException('Request not found');
    const prev = (typeof it.request === 'object' ? it.request : { url: it.request }) as Record<string, any>;
    const prevBody = prev.body?.raw ?? '';
    const e = unmaskDeep(edit, { headers: prev.header ?? [], body: prevBody });
    const body = e.body.trim()
      ? { ...(prev.body?.mode === 'raw' ? prev.body : {}), mode: 'raw', raw: e.body, options: prev.body?.options ?? (/^\s*[[{]/.test(e.body) ? { raw: { language: 'json' } } : undefined) }
      : undefined;
    it.request = { ...prev, method: e.method.toUpperCase(), url: e.url, header: e.headers.filter((h) => h.key.trim()), body } as PmItem['request'];
    const script = (listen: string, src: string) => {
      const rest = (it.event ?? []).filter((x) => x.listen !== listen);
      it.event = src.trim() ? [...rest, { listen, script: { type: 'text/javascript', exec: src.split('\n') } }] : rest;
    };
    script('prerequest', e.prerequest);
    script('test', e.test);
    const result = await this.storeCollection(user, c.projectId, col, id, { skipIfUnchanged: true });
    await this.audit.log(user, 'postman.request_edited', 'PostmanCollection', id, { projectId: c.projectId, metadata: { itemId, version: result.version } });
    return result;
  }

  /** Reorders the children of one folder (or the collection root) and saves a new version. */
  async reorder(user: AuthUser, id: string, parentItemId: string | null, itemIds: string[]) {
    const c = await this.collection(user, id, 'tests:write');
    const v = await this.prisma.postmanCollectionVersion.findUniqueOrThrow({ where: { id: c.currentVersionId! } });
    const col = JSON.parse((await this.storage.get(v.storageKey)).toString('utf8')) as PmCollection;
    const find = (items: PmItem[]): PmItem | null => {
      for (const it of items) {
        if (it.id === parentItemId) return it;
        const f = it.item ? find(it.item) : null;
        if (f) return f;
      }
      return null;
    };
    const parent = parentItemId ? find(col.item) : null;
    const list = parentItemId ? parent?.item : col.item;
    if (!list) throw new NotFoundException('Folder not found');
    const byId = new Map(list.map((x) => [x.id, x]));
    if (itemIds.length !== list.length || new Set(itemIds).size !== list.length || itemIds.some((x) => !byId.has(x))) {
      throw new BadRequestException('itemIds must list every item of that folder exactly once');
    }
    const ordered = itemIds.map((x) => byId.get(x)!);
    if (parent) parent.item = ordered;
    else col.item = ordered;
    const result = await this.storeCollection(user, c.projectId, col, id, { skipIfUnchanged: true });
    await this.audit.log(user, 'postman.collection_reordered', 'PostmanCollection', id, { projectId: c.projectId, metadata: { parentItemId, version: result.version } });
    return result;
  }

  async versions(user: AuthUser, id: string) {
    await this.collection(user, id, 'tests:read');
    return this.prisma.postmanCollectionVersion.findMany({
      where: { collectionId: id },
      orderBy: { version: 'desc' },
      select: { id: true, version: true, size: true, sha256: true, createdAt: true, createdById: true },
    });
  }

  async download(user: AuthUser, id: string, version?: number) {
    const c = await this.collection(user, id, 'tests:read');
    const v = version
      ? await this.prisma.postmanCollectionVersion.findUniqueOrThrow({ where: { collectionId_version: { collectionId: id, version } } })
      : await this.prisma.postmanCollectionVersion.findUniqueOrThrow({ where: { id: c.currentVersionId! } });
    return { name: `${c.name}.v${v.version}.postman_collection.json`, data: await this.storage.get(v.storageKey) };
  }

  async remove(user: AuthUser, id: string) {
    const c = await this.collection(user, id, 'tests:write');
    await this.prisma.postmanCollection.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit.log(user, 'postman.collection_deleted', 'PostmanCollection', id, { projectId: c.projectId });
  }

  async dependencies(user: AuthUser, id: string, itemIds: string[]) {
    const c = await this.collection(user, id, 'tests:read');
    const flat = await this.prisma.postmanRequest.findMany({ where: { versionId: c.currentVersionId! } });
    return { warnings: dependencyWarnings(flat, itemIds) };
  }

  async addDataFile(user: AuthUser, id: string, file: Express.Multer.File) {
    const c = await this.collection(user, id, 'tests:write');
    const format = /\.csv$/i.test(file.originalname) ? 'csv' : /\.json$/i.test(file.originalname) ? 'json' : null;
    if (!format) throw new BadRequestException('Data files must be .csv or .json');
    if (format === 'json') {
      const parsed = parseJson(file);
      if (!Array.isArray(parsed)) throw new BadRequestException('JSON data file must be an array of objects');
    }
    const hash = sha256(file.buffer);
    await this.storage.put(blobKey(hash), file.buffer);
    const df = await this.prisma.postmanDataFile.create({
      data: { collectionId: id, name: file.originalname, format, storageKey: blobKey(hash), size: file.size },
    });
    await this.audit.log(user, 'postman.data_file_added', 'PostmanCollection', id, { projectId: c.projectId, metadata: { name: file.originalname } });
    return df;
  }

  async removeDataFile(user: AuthUser, id: string, dataFileId: string) {
    await this.collection(user, id, 'tests:write');
    await this.prisma.postmanDataFile.deleteMany({ where: { id: dataFileId, collectionId: id } });
  }
}
