import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { CurrentUser } from '../../common/decorators';
import { ZodPipe } from '../../common/pipes/zod.pipe';
import type { AuthUser } from '../../common/types';
import { generateSchema, importSchema, OpenApiService, runSchema, specInputSchema, testCaseSchema, type TestCaseDto } from './openapi.service';

const syncSchema = z.object({ url: z.string().url().max(2000).optional(), content: z.string().max(20 * 1024 * 1024).optional() });
const updateSchema = z.object({ name: z.string().min(1).max(200).optional(), baseUrl: z.string().max(2000).nullable().optional() });
const casesSchema = z.object({ cases: z.array(testCaseSchema).min(1).max(1000) });
const reorderSchema = z.object({ ids: z.array(z.string().uuid()).max(5000) });

@ApiTags('openapi')
@Controller({ version: '1' })
export class OpenApiController {
  constructor(private readonly svc: OpenApiService) {}

  @Post('openapi/preview')
  preview(@CurrentUser() u: AuthUser, @Body(new ZodPipe(specInputSchema)) dto: z.infer<typeof specInputSchema>) {
    return this.svc.preview(u, dto);
  }

  @Post('openapi/import')
  import(@CurrentUser() u: AuthUser, @Body(new ZodPipe(importSchema)) dto: z.infer<typeof importSchema>) {
    return this.svc.importSpec(u, dto);
  }

  @Get('projects/:projectId/openapi')
  list(@CurrentUser() u: AuthUser, @Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.svc.list(u, projectId);
  }

  @Get('openapi/:id')
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.get(u, id);
  }

  @Put('openapi/:id')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateSchema)) dto: z.infer<typeof updateSchema>) {
    return this.svc.update(u, id, dto);
  }

  @Delete('openapi/:id')
  remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.remove(u, id);
  }

  @Get('openapi/:id/endpoints/:endpointId')
  endpoint(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('endpointId', ParseUUIDPipe) endpointId: string) {
    return this.svc.endpointSchema(u, id, endpointId);
  }

  @Post('openapi/:id/test-cases')
  createCases(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(casesSchema)) dto: { cases: TestCaseDto[] }) {
    return this.svc.createCases(u, id, dto.cases);
  }

  @Put('openapi/test-cases/:caseId')
  updateCase(@CurrentUser() u: AuthUser, @Param('caseId', ParseUUIDPipe) caseId: string, @Body(new ZodPipe(testCaseSchema)) dto: TestCaseDto) {
    return this.svc.updateCase(u, caseId, dto);
  }

  @Delete('openapi/test-cases/:caseId')
  removeCase(@CurrentUser() u: AuthUser, @Param('caseId', ParseUUIDPipe) caseId: string) {
    return this.svc.removeCase(u, caseId);
  }

  @Post('openapi/:id/test-cases/reorder')
  reorder(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reorderSchema)) dto: { ids: string[] }) {
    return this.svc.reorder(u, id, dto.ids);
  }

  @Post('openapi/:id/generate')
  generate(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(generateSchema)) dto: z.infer<typeof generateSchema>) {
    return this.svc.generate(u, id, dto);
  }

  @Post('openapi/:id/run')
  run(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(runSchema)) dto: z.infer<typeof runSchema>) {
    return this.svc.run(u, id, dto);
  }

  @Get('openapi/:id/export')
  async export(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('format') format: string, @Res() res: Response) {
    const f = format === 'json' || format === 'openapi' ? format : 'postman';
    const out = await this.svc.exportAs(u, id, f);
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(out.filename)}`);
    res.send(out.body);
  }

  @Post('openapi/:id/sync')
  sync(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(syncSchema)) dto: z.infer<typeof syncSchema>) {
    return this.svc.sync(u, id, dto);
  }

  @Get('openapi/:id/syncs')
  syncs(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.syncHistory(u, id);
  }

  @Post('openapi/syncs/:syncId/apply')
  apply(@CurrentUser() u: AuthUser, @Param('syncId', ParseUUIDPipe) syncId: string) {
    return this.svc.decideSync(u, syncId, true);
  }

  @Post('openapi/syncs/:syncId/reject')
  reject(@CurrentUser() u: AuthUser, @Param('syncId', ParseUUIDPipe) syncId: string) {
    return this.svc.decideSync(u, syncId, false);
  }
}
