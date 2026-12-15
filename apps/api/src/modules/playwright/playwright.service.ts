import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/infra/prisma.service';
import { AccessService } from '../../common/infra/access.service';
import { AuditService } from '../audit-logs/audit.service';
import { RepositoryWriter, normalizePath } from '../test-repositories/repository-writer.service';
import { extractZip, stripCommonRoot, ZipRejected } from './zip';
import { analyzeDependencies } from './dependencies';
import type { AuthUser } from '../../common/types';

export const SINGLE_FILE_RE = /\.(spec|test)\.[cm]?[jt]s$/;
const SUPPORT_FILE_RE = /\.([cm]?[jt]sx?|json|csv|txt|md)$/;

@Injectable()
export class PlaywrightService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly writer: RepositoryWriter,
  ) {}

  private async targetRepo(projectId: string, repositoryId?: string, newName?: string) {
    if (repositoryId) {
      const r = await this.prisma.testRepository.findFirst({ where: { id: repositoryId, projectId, deletedAt: null } });
      if (!r) throw new NotFoundException('Repository not found');
      return r;
    }
    const name = newName?.trim() || 'default';
    return this.prisma.testRepository.upsert({
      where: { projectId_name: { projectId, name } },
      create: { projectId, name },
      update: {},
    });
  }

  /**
   * Imports single spec files (into `folder`) or a whole Playwright project ZIP (structure preserved).
   * Content is only stored here; discovery runs asynchronously in the sandbox via the worker.
   */
  async import(
    user: AuthUser,
    projectId: string,
    uploads: Express.Multer.File[],
    opts: { repositoryId?: string; repositoryName?: string; folder?: string; replace?: boolean },
  ) {
    await this.access.assertProject(user, projectId, 'tests:write');
    if (!uploads?.length) throw new BadRequestException('No files uploaded');
    const files = new Map<string, Buffer>();
    const skipped: string[] = [];
    let kind: 'zip' | 'files' = 'files';

    for (const f of uploads) {
      const name = f.originalname.split(/[\\/]/).pop()!;
      if (/\.zip$/i.test(name)) {
        kind = 'zip';
        try {
          const res = await extractZip(f.buffer);
          skipped.push(...res.skipped);
          for (const [p, b] of stripCommonRoot(res.files)) files.set(p, b);
        } catch (e) {
          if (e instanceof ZipRejected) throw new BadRequestException(e.message);
          throw e;
        }
      } else if (SINGLE_FILE_RE.test(name) || SUPPORT_FILE_RE.test(name)) {
        const folder = opts.folder ? normalizePath(opts.folder) + '/' : '';
        files.set(`${folder}${name}`, f.buffer);
      } else {
        throw new BadRequestException(`Unsupported file type: ${name}. Upload .spec.ts/.spec.js/.test.ts/.test.js or a .zip project`);
      }
    }
    if (kind === 'zip' && ![...files.keys()].some((p) => SINGLE_FILE_RE.test(p))) {
      throw new BadRequestException('The ZIP does not contain any *.spec.* or *.test.* files');
    }

    const repo = await this.targetRepo(projectId, opts.repositoryId, opts.repositoryName);
    const changes = [...files].map(([path, content]) => ({ type: 'put' as const, path, content }));
    if (opts.replace) {
      // Full re-import: delete files not present in the new upload.
      const live = await this.prisma.testFile.findMany({ where: { repositoryId: repo.id, deletedAt: null, isDirectory: false } });
      for (const f of live) if (!files.has(f.path)) changes.push({ type: 'delete', fileId: f.id } as never);
    }
    const result = await this.writer.commit(repo.id, user.id, changes, kind === 'zip' ? 'ZIP import' : `Upload ${[...files.keys()].join(', ')}`);

    const allWarnings = analyzeDependencies(files);
    await this.prisma.testRepository.update({ where: { id: repo.id }, data: { dependencyWarnings: allWarnings } });
    await this.audit.log(user, 'playwright.imported', 'TestRepository', repo.id, {
      projectId,
      metadata: { kind, files: files.size, revision: result?.revision },
    });
    return {
      repositoryId: repo.id,
      revision: result?.revision ?? repo.revision,
      changed: result?.changed ?? 0,
      files: [...files.keys()].sort(),
      testFiles: [...files.keys()].filter((p) => SINGLE_FILE_RE.test(p)).sort(),
      skipped,
      warnings: allWarnings,
      discovery: result ? 'PENDING' : repo.discoveryStatus,
    };
  }
}
