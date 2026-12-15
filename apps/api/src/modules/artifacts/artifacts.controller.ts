import { Controller, Get, Inject, NotFoundException, Param, ParseUUIDPipe, Query, Res, StreamableFile } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import type { StorageDriver } from '@testhub/shared-config';
import { CurrentUser } from '../../common/decorators';
import { PrismaService } from '../../common/infra/prisma.service';
import { AccessService } from '../../common/infra/access.service';
import { STORAGE } from '../../common/constants';
import type { AuthUser } from '../../common/types';

/** Artifact bytes live in the storage driver (Docker volume / S3), never in PostgreSQL. */
@ApiTags('artifacts')
@Controller({ version: '1' })
export class ArtifactsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    @Inject(STORAGE) private readonly storage: StorageDriver,
  ) {}

  @Get('executions/:id/artifacts')
  async list(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const ex = await this.prisma.execution.findUnique({ where: { id }, select: { projectId: true } });
    if (!ex) throw new NotFoundException();
    await this.access.assertProject(u, ex.projectId, 'executions:read');
    return this.prisma.artifact.findMany({
      where: { OR: [{ executionId: id }, { execution: { parentId: id } }] },
      orderBy: { createdAt: 'asc' },
      select: { id: true, type: true, name: true, contentType: true, size: true, attempt: true, itemId: true, executionId: true, createdAt: true, item: { select: { name: true, titlePath: true } } },
    });
  }

  @Get('artifacts/:id')
  async get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response, @Query('download') download?: string) {
    const a = await this.prisma.artifact.findUnique({ where: { id }, include: { execution: { select: { projectId: true } } } });
    if (!a) throw new NotFoundException();
    await this.access.assertProject(u, a.execution.projectId, 'executions:read');
    // Only render known-safe types inline; everything else downloads (no HTML/SVG from tests executes in our origin).
    const inlineSafe = /^(image\/(png|jpeg|gif|webp)|video\/webm|text\/plain)$/.test(a.contentType) && download !== 'true';
    res.setHeader('Content-Type', inlineSafe ? a.contentType : a.contentType === 'application/zip' ? 'application/zip' : 'application/octet-stream');
    res.setHeader('Content-Length', String(a.size));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `${inlineSafe ? 'inline' : 'attachment'}; filename="${encodeURIComponent(a.name)}"`);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    return new StreamableFile(await this.storage.stream(a.storageKey));
  }
}
