import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { dependencyWarnings, type PlaywrightPlan, type PlaywrightTarget, type PostmanPlan, type PostmanTarget } from '@testhub/shared-types';
import { PrismaService } from '../../common/infra/prisma.service';

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Playwright CLI filters are regexes matched against absolute paths; the sandbox workspace is /work. */
export const fileFilter = (path: string) => `^/work/${escapeRe(path)}$`;
export const folderFilter = (path: string) => `^/work/${escapeRe(path.replace(/\/+$/, ''))}/`;
export const location = (path: string, line: number) => `${fileFilter(path)}:${line}`;

export interface ResolvedLeaf {
  kind: 'PLAYWRIGHT' | 'POSTMAN';
  name: string;
  plan: PlaywrightPlan | PostmanPlan;
  repositoryId?: string;
  repoRevision?: number;
  collectionId?: string;
  collectionVersionId?: string;
  tags: string[];
}

/** Turns "what to run" into an immutable plan pinned to the exact repository revision / collection version. */
@Injectable()
export class ExecutionPlanner {
  constructor(private readonly prisma: PrismaService) {}

  resolve(projectId: string, t: PlaywrightTarget | PostmanTarget): Promise<ResolvedLeaf> {
    return t.type === 'playwright' ? this.playwright(projectId, t) : this.postman(projectId, t);
  }

  private async playwright(projectId: string, t: PlaywrightTarget): Promise<ResolvedLeaf> {
    const repo = await this.prisma.testRepository.findFirst({ where: { id: t.repositoryId, projectId, deletedAt: null } });
    if (!repo) throw new NotFoundException('Repository not found');
    if (repo.revision === 0) throw new BadRequestException('Repository is empty — upload tests first');
    const needsDiscovery = !!(t.testCaseIds?.length || t.tag);
    if (needsDiscovery && (repo.discoveryStatus !== 'DONE' || repo.discoveryRevision !== repo.revision)) {
      throw new ConflictException('Test discovery for the latest changes is still running — try again in a few seconds');
    }
    let locations: string[] = [];
    let testCases: PlaywrightPlan['testCases'] = [];
    let name = `${repo.name}: all tests`;
    let tags: string[] = [];

    if (t.testCaseIds?.length) {
      const cases = await this.prisma.testCase.findMany({
        where: { id: { in: t.testCaseIds }, repositoryId: repo.id, deletedAt: null },
        include: { file: { select: { path: true } } },
      });
      if (cases.length !== new Set(t.testCaseIds).size) throw new BadRequestException('Some selected tests no longer exist');
      locations = cases.map((c) => location(c.file.path, c.line));
      testCases = cases.map((c) => ({ id: c.id, location: `${c.file.path}:${c.line}` }));
      name = cases.length === 1 ? cases[0]!.fullTitle : `${cases.length} selected tests`;
      tags = [...new Set(cases.flatMap((c) => c.tags))];
    } else if (t.fileIds?.length) {
      const files = await this.prisma.testFile.findMany({ where: { id: { in: t.fileIds }, repositoryId: repo.id, deletedAt: null } });
      if (!files.length) throw new BadRequestException('Selected files not found');
      locations = files.map((f) => (f.isDirectory ? folderFilter(f.path) : fileFilter(f.path)));
      name = files.length === 1 ? files[0]!.path : `${files.length} files`;
    } else if (t.folder) {
      locations = [folderFilter(t.folder)];
      name = `${t.folder}/`;
    } else if (t.tag) {
      const cases = await this.prisma.testCase.findMany({
        where: { repositoryId: repo.id, deletedAt: null, OR: [{ tags: { has: t.tag } }, { file: { tags: { some: { name: t.tag } } } }] },
        include: { file: { select: { path: true } } },
      });
      if (!cases.length) throw new BadRequestException(`No tests tagged ${t.tag}`);
      locations = cases.map((c) => location(c.file.path, c.line));
      testCases = cases.map((c) => ({ id: c.id, location: `${c.file.path}:${c.line}` }));
      name = `Tag ${t.tag}`;
      tags = [t.tag];
    }
    return {
      kind: 'PLAYWRIGHT',
      name,
      repositoryId: repo.id,
      repoRevision: repo.revision,
      tags,
      plan: { type: 'playwright', repositoryId: repo.id, repoRevision: repo.revision, locations, testCases },
    };
  }

  private async postman(projectId: string, t: PostmanTarget): Promise<ResolvedLeaf> {
    const c = await this.prisma.postmanCollection.findFirst({ where: { id: t.collectionId, projectId, deletedAt: null } });
    if (!c?.currentVersionId) throw new NotFoundException('Collection not found');
    const flat = await this.prisma.postmanRequest.findMany({ where: { versionId: c.currentVersionId }, orderBy: { order: 'asc' } });
    const itemIds = [...new Set(t.itemIds ?? [])];
    const unknown = itemIds.filter((id) => !flat.some((f) => f.itemId === id));
    if (unknown.length) throw new BadRequestException('Some selected requests no longer exist in the current collection version');
    const selected = flat.filter((f) => itemIds.includes(f.itemId));
    const name =
      selected.length === 1 ? `${c.name} › ${selected[0]!.isFolder ? selected[0]!.name + '/' : selected[0]!.name}` : selected.length ? `${c.name} (${selected.length} items)` : c.name;
    return {
      kind: 'POSTMAN',
      name,
      collectionId: c.id,
      collectionVersionId: c.currentVersionId,
      tags: [],
      plan: { type: 'postman', collectionId: c.id, collectionVersionId: c.currentVersionId, itemIds, dependencyWarnings: dependencyWarnings(flat, itemIds) },
    };
  }
}
