import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Res, StreamableFile } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Readable } from 'node:stream';
import { createExecutionSchema, type CreateExecutionInput } from '@testhub/shared-types';
import { CurrentUser } from '../../common/decorators';
import { ZodPipe } from '../../common/pipes/zod.pipe';
import type { AuthUser } from '../../common/types';
import { ExecutionsService } from './executions.service';
import { ExecutionQuery } from './executions.dto';

@ApiTags('executions')
@Controller({ path: 'executions', version: '1' })
export class ExecutionsController {
  constructor(private readonly executions: ExecutionsService) {}

  /**
   * Queues an execution. The HTTP request only validates, resolves a pinned plan and enqueues a BullMQ job;
   * the worker runs it asynchronously.
   */
  @Post()
  @ApiBody({
    schema: {
      example: {
        projectId: 'uuid',
        target: { type: 'playwright', repositoryId: 'uuid', testCaseIds: ['uuid'] },
        environmentId: 'uuid',
        config: { browser: 'chromium', headless: true, workers: 2, retries: 0 },
      },
    },
  })
  create(@CurrentUser() u: AuthUser, @Body(new ZodPipe(createExecutionSchema)) body: CreateExecutionInput) {
    return this.executions.create(u, body);
  }

  @Get()
  list(@CurrentUser() u: AuthUser, @Query() q: ExecutionQuery) {
    return this.executions.list(u, q);
  }

  @Get('active')
  active(@CurrentUser() u: AuthUser, @Query('projectId') projectId?: string) {
    return this.executions.active(u, projectId || undefined);
  }

  @Get(':id')
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.executions.get(u, id);
  }

  @Get(':id/items')
  items(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('status') status?: string) {
    return this.executions.items(u, id, status);
  }

  @Get(':id/logs')
  logs(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('afterSeq') afterSeq?: string, @Query('limit') limit?: string) {
    return this.executions.logs(u, id, Number(afterSeq) || 0, Number(limit) || 2000);
  }

  @Get(':id/logs/download')
  async downloadLogs(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response) {
    const ex = await this.executions.findAccessible(u, id);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="execution-${ex.runNumber}.log"`);
    return new StreamableFile(Readable.from(this.executions.logText(u, id)));
  }

  @Get(':id/source')
  source(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.executions.source(u, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.executions.cancel(u, id);
  }

  @Post(':id/rerun')
  rerun(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.executions.rerun(u, id, false);
  }

  @Post(':id/rerun-failed')
  rerunFailed(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.executions.rerun(u, id, true);
  }
}
