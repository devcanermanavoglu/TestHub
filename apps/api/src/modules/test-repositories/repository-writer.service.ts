import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { blobKey, sha256, type StorageDriver } from '@testhub/shared-config';
import { PrismaService } from '../../common/infra/prisma.service';
import { STORAGE } from '../../common/constants';
import { QueuesService } from '../queues/queues.service';

export type RepoChange =
  | { type: 'put'; path: string; content: Buffer }
  | { type: 'delete'; fileId: string }
  | { type: 'move'; fileId: string; newPath: string }
  | { type: 'mkdir'; path: string };

export const normalizePath = (p: string) => {
  const parts = p.replace(/\\/g, '/').split('/').filter((s) => s && s !== '.');
  if (parts.some((s) => s === '..') || parts.length === 0) throw new ConflictException(`Invalid path: ${p}`);
  return parts.join('/');
};

const RESERVED = (p: string) => p === 'testhub.config.ts' || p.startsWith('.testhub/') || p.startsWith('node_modules/') || p === 'node_modules';

/**
 * The only writer of repository content. Every change set bumps the repository revision and creates
 * immutable TestFileVersion rows, so any past execution can be reproduced from (repository, revision).
 */
@Injectable()
export class RepositoryWriter {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queues: QueuesService,
    @Inject(STORAGE) private readonly storage: StorageDriver,
  ) {}

  async commit(repositoryId: string, userId: string, changes: RepoChange[], message?: string) {
    // Blobs are content-addressed: write them first (idempotent), then record metadata transactionally.
    const blobs = new Map<string, { hash: string; size: number }>();
    for (const c of changes) {
      if (c.type !== 'put') continue;
      const hash = sha256(c.content);
      await this.storage.put(blobKey(hash), c.content);
      blobs.set(c.path, { hash, size: c.content.length });
    }

    const result = await this.prisma.$transaction(
      async (tx) => {
        const repo = await tx.testRepository.update({ where: { id: repositoryId }, data: { revision: { increment: 1 } } });
        const rev = repo.revision;
        let changed = 0;
        const touched: string[] = [];
        const live = await tx.testFile.findMany({ where: { repositoryId, deletedAt: null } });
        const byPath = new Map(live.map((f) => [f.path, f]));

        const newVersion = async (fileId: string, current: number, path: string, hash: string, size: number) => {
          await tx.testFileVersion.create({
            data: { fileId, version: current + 1, repoRevision: rev, path, sha256: hash, size, storageKey: blobKey(hash), message, createdById: userId },
          });
          await tx.testFile.update({ where: { id: fileId }, data: { currentVersion: current + 1, path } });
        };

        for (const c of changes) {
          if (c.type === 'put') {
            const path = normalizePath(c.path);
            if (RESERVED(path)) continue;
            const blob = blobs.get(c.path)!;
            const existing = byPath.get(path);
            if (existing?.isDirectory) throw new ConflictException(`${path} is a folder`);
            if (existing) {
              const last = await tx.testFileVersion.findFirst({ where: { fileId: existing.id }, orderBy: { version: 'desc' } });
              if (last?.sha256 === blob.hash) continue;
              await newVersion(existing.id, existing.currentVersion, path, blob.hash, blob.size);
              touched.push(existing.id);
            } else {
              const f = await tx.testFile.create({ data: { repositoryId, path, ownerId: userId } });
              await newVersion(f.id, 0, path, blob.hash, blob.size);
              byPath.set(path, { ...f, currentVersion: 1 });
              touched.push(f.id);
            }
            changed++;
          } else if (c.type === 'mkdir') {
            const path = normalizePath(c.path);
            if (byPath.has(path)) continue;
            const f = await tx.testFile.create({ data: { repositoryId, path, isDirectory: true, ownerId: userId } });
            byPath.set(path, f);
            changed++;
          } else if (c.type === 'delete') {
            const f = live.find((x) => x.id === c.fileId);
            if (!f) throw new NotFoundException('File not found');
            const ids = f.isDirectory ? live.filter((x) => x.path === f.path || x.path.startsWith(f.path + '/')).map((x) => x.id) : [f.id];
            await tx.testFile.updateMany({ where: { id: { in: ids } }, data: { deletedAt: new Date(), deletedAtRevision: rev } });
            await tx.testCase.updateMany({ where: { fileId: { in: ids }, deletedAt: null }, data: { deletedAt: new Date() } });
            changed += ids.length;
          } else if (c.type === 'move') {
            const f = live.find((x) => x.id === c.fileId);
            if (!f) throw new NotFoundException('File not found');
            const target = normalizePath(c.newPath);
            if (RESERVED(target)) throw new ConflictException('Reserved path');
            const moving = f.isDirectory ? live.filter((x) => x.path === f.path || x.path.startsWith(f.path + '/')) : [f];
            for (const m of moving) {
              const np = target + m.path.slice(f.path.length);
              const clash = byPath.get(np);
              if (clash && clash.id !== m.id) throw new ConflictException(`${np} already exists`);
              if (m.isDirectory) {
                await tx.testFile.update({ where: { id: m.id }, data: { path: np } });
              } else {
                const last = await tx.testFileVersion.findFirstOrThrow({ where: { fileId: m.id }, orderBy: { version: 'desc' } });
                await newVersion(m.id, m.currentVersion, np, last.sha256, last.size);
                touched.push(m.id);
              }
              changed++;
            }
          }
        }
        if (!changed) throw new NoChanges();
        const hasConfig = [...byPath.keys()].some((p) => /^playwright\.config\.[cm]?[jt]s$/.test(p));
        await tx.testRepository.update({ where: { id: repositoryId }, data: { discoveryStatus: 'PENDING', hasConfig } });
        return { revision: rev, changed, touched };
      },
      { timeout: 60_000 },
    ).catch((e) => {
      if (e instanceof NoChanges) return null;
      throw e;
    });

    if (result) await this.queues.enqueueDiscovery(repositoryId, result.revision);
    return result;
  }
}

class NoChanges extends Error {}
