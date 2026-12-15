import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import yazl from 'yazl';
import type { StorageDriver } from '@testhub/shared-config';
import { PrismaService } from '../../common/infra/prisma.service';
import { AccessService } from '../../common/infra/access.service';
import { STORAGE } from '../../common/constants';
import { AuditService } from '../audit-logs/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { QueuesService } from '../queues/queues.service';
import { RepositoryWriter, normalizePath } from './repository-writer.service';
import type { AuthUser } from '../../common/types';

const MAX_EDIT_BYTES = 2 * 1024 * 1024;

@Injectable()
export class TestRepositoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly writer: RepositoryWriter,
    private readonly notifications: NotificationsService,
    private readonly queues: QueuesService,
    @Inject(STORAGE) private readonly storage: StorageDriver,
  ) {}

  async repo(user: AuthUser, id: string, perm: 'tests:read' | 'tests:write') {
    const repo = await this.prisma.testRepository.findFirst({ where: { id, deletedAt: null } });
    if (!repo) throw new NotFoundException('Repository not found');
    await this.access.assertProject(user, repo.projectId, perm);
    return repo;
  }

  async file(user: AuthUser, id: string, perm: 'tests:read' | 'tests:write') {
    const file = await this.prisma.testFile.findFirst({ where: { id, deletedAt: null }, include: { repository: true } });
    if (!file) throw new NotFoundException('File not found');
    await this.access.assertProject(user, file.repository.projectId, perm);
    return file;
  }

  async list(user: AuthUser, projectId: string) {
    await this.access.assertProject(user, projectId, 'tests:read');
    return this.prisma.testRepository.findMany({
      where: { projectId, deletedAt: null },
      orderBy: { createdAt: 'asc' },
      include: { _count: { select: { testCases: { where: { deletedAt: null } }, files: { where: { deletedAt: null, isDirectory: false } } } } },
    });
  }

  async create(user: AuthUser, projectId: string, name: string) {
    await this.access.assertProject(user, projectId, 'tests:write');
    const repo = await this.prisma.testRepository.create({ data: { projectId, name } });
    await this.audit.log(user, 'repository.created', 'TestRepository', repo.id, { projectId, metadata: { name } });
    return repo;
  }

  async remove(user: AuthUser, id: string) {
    const repo = await this.repo(user, id, 'tests:write');
    await this.prisma.testRepository.update({ where: { id }, data: { deletedAt: new Date(), name: `${repo.name}__deleted_${Date.now()}` } });
    await this.audit.log(user, 'repository.deleted', 'TestRepository', id, { projectId: repo.projectId });
  }

  /** Flat file list + discovered test cases; the client builds the tree. */
  async tree(user: AuthUser, id: string) {
    const repo = await this.repo(user, id, 'tests:read');
    const [files, testCases] = await Promise.all([
      this.prisma.testFile.findMany({
        where: { repositoryId: id, deletedAt: null },
        orderBy: { path: 'asc' },
        select: {
          id: true,
          path: true,
          isDirectory: true,
          isTest: true,
          description: true,
          currentVersion: true,
          updatedAt: true,
          owner: { select: { id: true, name: true } },
          tags: { select: { id: true, name: true, color: true } },
        },
      }),
      this.prisma.testCase.findMany({
        where: { repositoryId: id, deletedAt: null },
        orderBy: [{ fileId: 'asc' }, { line: 'asc' }],
        select: { id: true, fileId: true, title: true, titlePath: true, fullTitle: true, line: true, tags: true, lastStatus: true, lastRunAt: true },
      }),
    ]);
    return { repository: repo, files, testCases };
  }

  async getFile(user: AuthUser, id: string, version?: number) {
    const file = await this.file(user, id, 'tests:read');
    if (file.isDirectory) return { ...file, content: null };
    const v = await this.prisma.testFileVersion.findFirst({
      where: { fileId: id, ...(version ? { version } : {}) },
      orderBy: { version: 'desc' },
      include: { createdBy: { select: { id: true, name: true } } },
    });
    if (!v) throw new NotFoundException('Version not found');
    const buf = await this.storage.get(v.storageKey);
    const binary = buf.subarray(0, 8000).includes(0);
    const [owner, tags, testCases] = await Promise.all([
      file.ownerId ? this.prisma.user.findUnique({ where: { id: file.ownerId }, select: { id: true, name: true } }) : null,
      this.prisma.tag.findMany({ where: { files: { some: { id } } } }),
      this.prisma.testCase.findMany({ where: { fileId: id, deletedAt: null }, orderBy: { line: 'asc' } }),
    ]);
    return {
      id: file.id,
      repositoryId: file.repositoryId,
      projectId: file.repository.projectId,
      path: file.path,
      description: file.description,
      isTest: file.isTest,
      owner,
      tags,
      testCases,
      currentVersion: file.currentVersion,
      version: { id: v.id, version: v.version, repoRevision: v.repoRevision, sha256: v.sha256, size: v.size, message: v.message, createdAt: v.createdAt, createdBy: v.createdBy, path: v.path },
      binary,
      content: binary ? null : buf.toString('utf8'),
    };
  }

  async versions(user: AuthUser, id: string) {
    await this.file(user, id, 'tests:read');
    return this.prisma.testFileVersion.findMany({
      where: { fileId: id },
      orderBy: { version: 'desc' },
      select: { id: true, version: true, repoRevision: true, path: true, size: true, sha256: true, message: true, createdAt: true, createdBy: { select: { id: true, name: true } } },
    });
  }

  async updateContent(user: AuthUser, id: string, content: string, message?: string) {
    const file = await this.file(user, id, 'tests:write');
    if (file.isDirectory) throw new BadRequestException('Cannot edit a folder');
    if (Buffer.byteLength(content) > MAX_EDIT_BYTES) throw new BadRequestException('File too large to edit in the browser');
    const r = await this.writer.commit(file.repositoryId, user.id, [{ type: 'put', path: file.path, content: Buffer.from(content) }], message ?? 'Edited in TestHub');
    await this.audit.log(user, 'test_file.updated', 'TestFile', id, { projectId: file.repository.projectId, metadata: { path: file.path, revision: r?.revision } });
    if (r && file.ownerId && file.ownerId !== user.id) {
      await this.notifications.notify([file.ownerId], {
        type: 'testFileUpdated',
        title: 'Test file updated',
        message: `${user.name} updated ${file.path}`,
        link: `/tests?repo=${file.repositoryId}&file=${file.id}`,
      });
    }
    return { revision: r?.revision ?? null, changed: !!r };
  }

  async restore(user: AuthUser, id: string, version: number) {
    const file = await this.file(user, id, 'tests:write');
    const v = await this.prisma.testFileVersion.findUnique({ where: { fileId_version: { fileId: id, version } } });
    if (!v) throw new NotFoundException('Version not found');
    const r = await this.writer.commit(file.repositoryId, user.id, [{ type: 'put', path: file.path, content: await this.storage.get(v.storageKey) }], `Restored version ${version}`);
    await this.audit.log(user, 'test_file.restored', 'TestFile', id, { projectId: file.repository.projectId, metadata: { version } });
    return { revision: r?.revision ?? null };
  }

  async mkdir(user: AuthUser, repositoryId: string, path: string) {
    const repo = await this.repo(user, repositoryId, 'tests:write');
    await this.writer.commit(repositoryId, user.id, [{ type: 'mkdir', path }], `Create folder ${path}`);
    await this.audit.log(user, 'test_folder.created', 'TestRepository', repositoryId, { projectId: repo.projectId, metadata: { path } });
  }

  async createFile(user: AuthUser, repositoryId: string, path: string, content: string) {
    const repo = await this.repo(user, repositoryId, 'tests:write');
    const p = normalizePath(path);
    if (await this.prisma.testFile.findFirst({ where: { repositoryId, path: p, deletedAt: null } })) throw new BadRequestException('File exists');
    await this.writer.commit(repositoryId, user.id, [{ type: 'put', path: p, content: Buffer.from(content) }], `Create ${p}`);
    await this.audit.log(user, 'test_file.created', 'TestRepository', repositoryId, { projectId: repo.projectId, metadata: { path: p } });
    return this.prisma.testFile.findFirstOrThrow({ where: { repositoryId, path: p, deletedAt: null } });
  }

  async move(user: AuthUser, id: string, targetFolder: string) {
    const file = await this.file(user, id, 'tests:write');
    const name = file.path.split('/').pop()!;
    const newPath = targetFolder ? `${normalizePath(targetFolder)}/${name}` : name;
    if (newPath === file.path) return;
    if (file.isDirectory && (newPath + '/').startsWith(file.path + '/')) throw new BadRequestException('Cannot move a folder into itself');
    await this.writer.commit(file.repositoryId, user.id, [{ type: 'move', fileId: id, newPath }], `Move ${file.path} → ${newPath}`);
    await this.audit.log(user, 'test_file.moved', 'TestFile', id, { projectId: file.repository.projectId, metadata: { from: file.path, to: newPath } });
  }

  async rename(user: AuthUser, id: string, newPath: string) {
    const file = await this.file(user, id, 'tests:write');
    await this.writer.commit(file.repositoryId, user.id, [{ type: 'move', fileId: id, newPath }], `Rename ${file.path} → ${newPath}`);
    await this.audit.log(user, 'test_file.renamed', 'TestFile', id, { projectId: file.repository.projectId, metadata: { from: file.path, to: newPath } });
  }

  async copy(user: AuthUser, id: string, targetPath?: string) {
    const file = await this.file(user, id, 'tests:write');
    if (file.isDirectory) throw new BadRequestException('Copy a file, not a folder');
    const v = await this.prisma.testFileVersion.findFirstOrThrow({ where: { fileId: id }, orderBy: { version: 'desc' } });
    let path = targetPath ? normalizePath(targetPath) : file.path.replace(/(\.(spec|test))?(\.[cm]?[jt]sx?)$/, '.copy$1$3');
    if (path === file.path) path = `${file.path}.copy`;
    await this.writer.commit(file.repositoryId, user.id, [{ type: 'put', path, content: await this.storage.get(v.storageKey) }], `Copy of ${file.path}`);
    await this.audit.log(user, 'test_file.copied', 'TestFile', id, { projectId: file.repository.projectId, metadata: { from: file.path, to: path } });
    return this.prisma.testFile.findFirstOrThrow({ where: { repositoryId: file.repositoryId, path, deletedAt: null } });
  }

  async remove_(user: AuthUser, id: string) {
    const file = await this.file(user, id, 'tests:write');
    await this.writer.commit(file.repositoryId, user.id, [{ type: 'delete', fileId: id }], `Delete ${file.path}`);
    await this.audit.log(user, 'test_file.deleted', 'TestFile', id, { projectId: file.repository.projectId, metadata: { path: file.path } });
  }

  async updateMeta(user: AuthUser, id: string, dto: { description?: string; tags?: string[] }) {
    const file = await this.file(user, id, 'tests:write');
    const projectId = file.repository.projectId;
    let tagIds: { id: string }[] | undefined;
    if (dto.tags) {
      const tags = await Promise.all(
        dto.tags.map((name) =>
          this.prisma.tag.upsert({ where: { projectId_name: { projectId, name } }, create: { projectId, name }, update: {}, select: { id: true } }),
        ),
      );
      tagIds = tags;
    }
    const updated = await this.prisma.testFile.update({
      where: { id },
      data: { description: dto.description, ...(tagIds ? { tags: { set: tagIds } } : {}) },
      include: { tags: true },
    });
    await this.audit.log(user, 'test_file.meta_updated', 'TestFile', id, { projectId, metadata: dto });
    return updated;
  }

  async download(user: AuthUser, id: string) {
    const file = await this.getFile(user, id);
    if (!('version' in file) || !file.version) throw new BadRequestException('Folders cannot be downloaded individually');
    const v = await this.prisma.testFileVersion.findUniqueOrThrow({ where: { id: file.version.id } });
    return { name: file.path.split('/').pop()!, data: await this.storage.get(v.storageKey) };
  }

  async downloadRepository(user: AuthUser, id: string): Promise<{ name: string; stream: NodeJS.ReadableStream }> {
    const repo = await this.repo(user, id, 'tests:read');
    const files = await this.prisma.testFile.findMany({
      where: { repositoryId: id, deletedAt: null, isDirectory: false },
      select: { versions: { orderBy: { version: 'desc' }, take: 1 } },
    });
    const zip = new yazl.ZipFile();
    for (const f of files) {
      const v = f.versions[0];
      if (v) zip.addBuffer(await this.storage.get(v.storageKey), v.path);
    }
    zip.end();
    return { name: `${repo.name}-r${repo.revision}.zip`, stream: zip.outputStream };
  }

  async rediscover(user: AuthUser, id: string) {
    const repo = await this.repo(user, id, 'tests:write');
    await this.prisma.testRepository.update({ where: { id }, data: { discoveryStatus: 'PENDING' } });
    await this.queues.discovery.add('discover', { repositoryId: id, revision: repo.revision }, { removeOnComplete: 100, removeOnFail: 100 });
    return { ok: true };
  }

  async searchTests(user: AuthUser, projectId: string, q: { search?: string; tag?: string; status?: string }) {
    await this.access.assertProject(user, projectId, 'tests:read');
    return this.prisma.testCase.findMany({
      where: {
        deletedAt: null,
        repository: { projectId, deletedAt: null },
        ...(q.search ? { OR: [{ fullTitle: { contains: q.search, mode: 'insensitive' } }, { file: { path: { contains: q.search, mode: 'insensitive' } } }] } : {}),
        ...(q.tag ? { OR: [{ tags: { has: q.tag } }, { file: { tags: { some: { name: q.tag } } } }] } : {}),
        ...(q.status ? { lastStatus: q.status as never } : {}),
      },
      take: 500,
      orderBy: [{ file: { path: 'asc' } }, { line: 'asc' }],
      select: { id: true, title: true, fullTitle: true, line: true, tags: true, lastStatus: true, lastRunAt: true, repositoryId: true, file: { select: { id: true, path: true } } },
    });
  }

  /** Recent results of one test case across executions. */
  async testHistory(user: AuthUser, testCaseId: string) {
    const tc = await this.prisma.testCase.findUnique({ where: { id: testCaseId }, include: { repository: true } });
    if (!tc) throw new NotFoundException('Test not found');
    await this.access.assertProject(user, tc.repository.projectId, 'tests:read');
    return this.prisma.executionItem.findMany({
      where: { testCaseId },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: {
        id: true,
        status: true,
        durationMs: true,
        retries: true,
        isFlaky: true,
        projectName: true,
        errorMessage: true,
        createdAt: true,
        fileVersionId: true,
        execution: { select: { id: true, runNumber: true, environmentName: true, triggeredBy: { select: { name: true } } } },
      },
    });
  }
}
