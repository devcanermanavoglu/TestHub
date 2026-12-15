import {
  BadGatewayException,
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import { Prisma } from '@testhub/database';
import { ASSERT_TYPES, FAKER_KINDS, generateFiles, hostAllowed, type RecStep } from '@testhub/shared-types';
import { createHmac } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import type { Response as ExpressResponse } from 'express';
import { z } from 'zod';
import { CurrentUser } from '../../common/decorators';
import { AccessService } from '../../common/infra/access.service';
import { config } from '../../common/infra/config';
import { PrismaService } from '../../common/infra/prisma.service';
import { ZodPipe } from '../../common/pipes/zod.pipe';
import type { AuthUser } from '../../common/types';
import { normalizePath, RepositoryWriter } from '../test-repositories/repository-writer.service';

const sessionMs = 20 * 60 * 1000;
const viewport = z.object({
  width: z.number().int().min(320).max(1920),
  height: z.number().int().min(240).max(1200),
});
const create = z.object({
  name: z.string().trim().min(1).max(200),
  startUrl: z.string().url().max(2000),
  viewport: viewport.default({ width: 1280, height: 720 }),
  locale: z.string().max(30).default('en-US'),
  testFolder: z.string().min(1).max(200).default('tests/recorded'),
});
const locator = z.object({
  kind: z.enum(['role', 'label', 'testid', 'placeholder', 'text', 'css', 'xpath']),
  role: z.string().max(40).optional(),
  value: z.string().max(500),
  exact: z.boolean().optional(),
  count: z.number().int().nonnegative().optional(),
  reliability: z.enum(['high', 'medium', 'low']).optional(),
});
const text = z.string().max(4000);
const steps = z
  .array(
    z
      .object({
        id: z.string().max(100),
        action: z.enum([
          'goto',
          'click',
          'dblclick',
          'rightclick',
          'fill',
          'clear',
          'select',
          'check',
          'uncheck',
          'press',
          'hover',
          'scroll',
          'drag',
          'upload',
          'dialog',
          'newTab',
          'switchTab',
          'assert',
          'wait',
        ]),
        locator: locator.optional(),
        alternatives: z.array(locator).max(8).optional(),
        target: locator.optional(),
        frames: z.array(text).max(8).optional(),
        value: text.optional(),
        values: z.array(text).max(50).optional(),
        param: z.string().max(100).optional(),
        secret: z.boolean().optional(),
        url: z.string().max(2000).optional(),
        tab: z.number().int().min(0).max(20).optional(),
        dialog: z.enum(['accept', 'dismiss']).optional(),
        promptText: text.optional(),
        assertion: z
          .object({
            type: z.custom<keyof typeof ASSERT_TYPES>(
              (v) => typeof v === 'string' && Object.hasOwn(ASSERT_TYPES, v),
            ),
            expected: text.optional(),
            attribute: z.string().max(100).optional(),
          })
          .optional(),
        wait: z
          .object({
            kind: z.enum(['timeout', 'url', 'visible', 'load']),
            ms: z.number().int().nonnegative().max(30000).optional(),
            url: text.optional(),
          })
          .optional(),
        deltaY: z.number().int().optional(),
        files: z.array(text).max(10).optional(),
        disabled: z.boolean().optional(),
        pagePath: text.optional(),
        label: z.string().max(200).optional(),
      })
      .transform((step) => (step.secret ? { ...step, value: undefined, values: undefined } : step)),
  )
  .max(1000);
const editable = z.object({
  steps,
  parameters: z
    .array(
      z
        .object({
          name: z
            .string()
            .regex(/^[A-Za-z_][A-Za-z0-9_]*$/)
            .max(100),
          source: z.enum(['env', 'manual', 'faker', 'csv', 'json']),
          value: text.optional(),
          rows: z
            .array(z.record(z.string().max(100), text))
            .max(1000)
            .optional(),
        })
        .refine(
          (param) =>
            param.source !== 'faker' ||
            (typeof param.value === 'string' && Object.hasOwn(FAKER_KINDS, param.value)),
          'Choose a supported Faker value',
        ),
    )
    .max(100),
  outputFormat: z.enum(['spec', 'pom', 'steps']),
  outputOptions: z
    .object({
      classNames: z.record(text).optional(),
      methodNames: z.record(text).optional(),
      locatorNames: z.record(text).optional(),
    })
    .default({}),
});
const save = editable.extend({ repositoryId: z.string().uuid() });
const coordinates = z.object({ x: z.number().min(0).max(1920), y: z.number().min(0).max(1200) });
const inputEvent = z.discriminatedUnion('type', [
  coordinates.extend({ type: z.literal('click') }),
  z.object({ type: z.literal('wheel'), deltaY: z.number().min(-2000).max(2000) }),
  z.object({
    type: z.literal('motion'),
    point: coordinates.optional(),
    deltaY: z.number().min(-2000).max(2000).optional(),
  }),
  z.object({ type: z.literal('key'), key: z.string().min(1).max(30) }),
  z.object({ type: z.literal('text'), text }),
  z.object({ type: z.literal('goto'), url: z.string().url().max(2000) }),
]);

@Controller({ version: '1' })
export class RecorderController {
  constructor(
    private readonly db: PrismaService,
    private readonly access: AccessService,
    private readonly writer: RepositoryWriter,
  ) {}

  private async recording(
    user: AuthUser,
    id: string,
    permission: 'tests:read' | 'tests:write' = 'tests:write',
  ) {
    const result = await this.db.recording.findFirst({
      where: { id, deletedAt: null },
      include: { project: { select: { allowedHosts: true } } },
    });
    if (!result) throw new NotFoundException('Recording not found');
    await this.access.assertProject(user, result.projectId, permission);
    return result;
  }

  private checkUrl(value: string, hosts: string[]) {
    const target = new URL(value);
    if (
      !['http:', 'https:'].includes(target.protocol) ||
      target.username ||
      target.password ||
      !hostAllowed(target.hostname, hosts)
    )
      throw new BadRequestException('The URL must use HTTP(S) and a hostname in the project allowlist');
  }

  private async remoteResponse(
    id: string,
    startedAt: Date,
    method: string,
    path: string,
    signal: AbortSignal,
    body?: object,
  ) {
    const expires = startedAt.getTime() + sessionMs;
    const sign = createHmac('sha256', config.RECORDER_TOKEN_SECRET)
      .update(id + '.' + expires)
      .digest('hex');
    try {
      return await fetch(new URL('/sessions/' + id + path, config.RECORDER_SERVICE_URL), {
        method,
        body: body && JSON.stringify(body),
        signal,
        headers: {
          'content-type': 'application/json',
          'x-recorder-service-token': config.RECORDER_SERVICE_TOKEN,
          'x-recorder-attach': expires + '.' + sign,
        },
      });
    } catch {
      throw new BadGatewayException('Recorder browser service unavailable');
    }
  }

  private async remote(id: string, startedAt: Date, method: string, path = '', body?: object) {
    const response = await this.remoteResponse(
      id,
      startedAt,
      method,
      path,
      AbortSignal.timeout(path === '/play' ? 55000 : 20000),
      body,
    );
    const result = (await response.json()) as { message?: string };
    if (response.status === 404) throw new NotFoundException('Browser session ended');
    if (!response.ok) throw new BadRequestException(result.message ?? 'Recorder service failed');
    return result;
  }

  private async session(user: AuthUser, id: string) {
    const row = await this.db.recordingSession.findFirst({
      where: { id, userId: user.id, status: 'ACTIVE', startedAt: { gt: new Date(Date.now() - sessionMs) } },
      include: { recording: { include: { project: { select: { allowedHosts: true } } } } },
    });
    if (!row) throw new NotFoundException('Browser session ended');
    await this.access.assertProject(user, row.recording.projectId, 'tests:write');
    return row;
  }

  @Get('projects/:projectId/recordings')
  async list(@CurrentUser() user: AuthUser, @Param('projectId', ParseUUIDPipe) projectId: string) {
    await this.access.assertProject(user, projectId, 'tests:read');
    return this.db.recording.findMany({
      where: { projectId, deletedAt: null },
      orderBy: { updatedAt: 'desc' },
      select: { id: true, name: true, status: true, startUrl: true, updatedAt: true },
    });
  }

  @Get('recordings/:id')
  async get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const recording = await this.recording(user, id, 'tests:read');
    const session = await this.db.recordingSession.findFirst({
      where: {
        recordingId: id,
        userId: user.id,
        status: 'ACTIVE',
        startedAt: { gt: new Date(Date.now() - sessionMs) },
      },
      select: { id: true, startedAt: true },
    });
    return {
      ...recording,
      activeSession: session && {
        id: session.id,
        expiresAt: new Date(session.startedAt.getTime() + sessionMs),
      },
    };
  }

  @Post('projects/:projectId/recordings')
  async create(
    @CurrentUser() user: AuthUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body(new ZodPipe(create)) dto: z.infer<typeof create>,
  ) {
    await this.access.assertProject(user, projectId, 'tests:write');
    const project = await this.db.project.findUniqueOrThrow({ where: { id: projectId } });
    this.checkUrl(dto.startUrl, project.allowedHosts);
    return this.db.recording.create({
      data: { ...dto, projectId, createdById: user.id, testFolder: normalizePath(dto.testFolder) },
    });
  }

  @Put('recordings/:id')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(editable)) dto: z.infer<typeof editable>,
  ) {
    await this.recording(user, id);
    return this.db.recording.update({
      where: { id },
      data: { ...dto, steps: dto.steps as unknown as Prisma.InputJsonValue },
    });
  }

  @Post('recordings/:id/save')
  async save(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(save)) dto: z.infer<typeof save>,
  ) {
    const rec = await this.recording(user, id);
    const repo = await this.db.testRepository.findFirst({
      where: { id: dto.repositoryId, projectId: rec.projectId, deletedAt: null },
    });
    if (!repo) throw new NotFoundException('Repository not found in this project');
    const { repositoryId, ...values } = dto;
    const files = generateFiles(
      rec,
      dto.steps as RecStep[],
      dto.parameters,
      dto.outputFormat,
      dto.outputOptions,
    );
    const main = files[0]!;
    if (rec.repositoryId !== repo.id || rec.savedPath !== main.path) {
      const existing = await this.db.testFile.findFirst({
        where: { repositoryId, deletedAt: null, path: { in: files.map((file) => file.path) } },
        select: { path: true },
      });
      if (existing) throw new ConflictException(`Repository already contains ${existing.path}`);
    }
    await this.writer.commit(
      repositoryId,
      user.id,
      files.map((file) => ({ type: 'put', path: file.path, content: Buffer.from(file.content) })),
      'Saved from Recorder',
    );
    return this.db.$transaction(async (tx) => {
      const row = await tx.recording.update({
        where: { id },
        data: {
          ...values,
          steps: dto.steps as unknown as Prisma.InputJsonValue,
          version: { increment: 1 },
          status: 'SAVED',
          repositoryId,
          savedPath: main.path,
        },
      });
      await tx.recordingVersion.create({
        data: {
          recordingId: id,
          version: row.version,
          steps: row.steps as Prisma.InputJsonValue,
          parameters: row.parameters as Prisma.InputJsonValue,
          code: main.content,
          createdById: user.id,
        },
      });
      return row;
    });
  }

  @Post('recordings/:id/sessions')
  async start(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const rec = await this.recording(user, id);
    this.checkUrl(rec.startUrl, rec.project.allowedHosts);
    let session;
    try {
      session = await this.db.$transaction(
        async (tx) => {
          const old = new Date(Date.now() - sessionMs);
          const active = await tx.recordingSession.count({
            where: { userId: user.id, status: 'ACTIVE', startedAt: { gt: old } },
          });
          if (active) throw new ConflictException('Close the current browser session first');
          await tx.recordingSession.updateMany({
            where: { userId: user.id, status: 'ACTIVE', startedAt: { lte: old } },
            data: { status: 'EXPIRED', endedAt: new Date() },
          });
          return tx.recordingSession.create({ data: { recordingId: id, userId: user.id } });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034')
        throw new ConflictException('A browser session just started');
      throw error;
    }
    try {
      await this.remote(session.id, session.startedAt, 'POST', '', {
        startUrl: rec.startUrl,
        viewport: rec.viewport,
        locale: rec.locale,
        hosts: rec.project.allowedHosts.map((host) => host.toLowerCase()),
      });
    } catch (error) {
      await this.db.recordingSession.update({
        where: { id: session.id },
        data: { status: 'FAILED', endedAt: new Date() },
      });
      throw error;
    }
    return { id: session.id, expiresAt: new Date(session.startedAt.getTime() + sessionMs) };
  }

  @Get('recorder/sessions/:id')
  async state(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('preview') preview?: string,
  ) {
    const row = await this.session(user, id);
    try {
      return await this.remote(id, row.startedAt, 'GET', preview === '0' ? '/state' : '');
    } catch (error) {
      if (error instanceof NotFoundException)
        await this.db.recordingSession.update({
          where: { id },
          data: { status: 'ENDED', endedAt: new Date() },
        });
      throw error;
    }
  }

  @Get('recorder/sessions/:id/frames')
  async frames(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: ExpressResponse,
  ) {
    const row = await this.session(user, id);
    const upstream = new AbortController();
    const disconnect = () => upstream.abort();
    res.once('close', disconnect);
    const timeout = setTimeout(disconnect, 10000);
    try {
      const response = await this.remoteResponse(id, row.startedAt, 'GET', '/frames', upstream.signal);
      clearTimeout(timeout);
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        if (response.status === 404) return res.status(204).end();
        throw new BadGatewayException('Recorder frame stream unavailable');
      }
      res.set({
        'content-type': 'text/event-stream',
        'cache-control': 'no-store',
        'x-accel-buffering': 'no',
      });
      res.flushHeaders();
      await pipeline(Readable.fromWeb(response.body as unknown as NodeReadableStream<Uint8Array>), res);
    } catch (error) {
      if (!res.destroyed) throw error;
    } finally {
      clearTimeout(timeout);
      res.off('close', disconnect);
      upstream.abort();
    }
  }

  @Post('recorder/sessions/:id/input')
  async input(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(inputEvent)) dto: z.infer<typeof inputEvent>,
  ) {
    const row = await this.session(user, id);
    if (dto.type === 'goto') this.checkUrl(dto.url, row.recording.project.allowedHosts);
    return this.remote(id, row.startedAt, 'POST', '/input', dto);
  }

  @Post('recorder/sessions/:id/pick')
  async pick(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(coordinates)) point: z.infer<typeof coordinates>,
  ) {
    return this.remote(id, (await this.session(user, id)).startedAt, 'POST', '/pick', point);
  }

  @Post('recorder/sessions/:id/play')
  async play(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(z.object({ steps: steps.max(30) }))) dto: { steps: RecStep[] },
  ) {
    return this.remote(id, (await this.session(user, id)).startedAt, 'POST', '/play', dto);
  }

  @Delete('recorder/sessions/:id')
  async stop(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const row = await this.session(user, id);
    await this.remote(id, row.startedAt, 'DELETE').catch((error: unknown) => {
      if (!(error instanceof NotFoundException)) throw error;
    });
    await this.db.recordingSession.update({ where: { id }, data: { status: 'ENDED', endedAt: new Date() } });
    return { ended: true };
  }
}
