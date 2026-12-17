import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import { CurrentUser } from '../../common/decorators';
import { ZodPipe } from '../../common/pipes/zod.pipe';
import type { AuthUser } from '../../common/types';
import { AiTestingService, edgeCasesSchema } from './ai-testing.service';

@ApiTags('ai-testing')
@Controller({ version: '1' })
export class AiTestingController {
  constructor(private readonly svc: AiTestingService) {}

  @Get('ai/status')
  status() {
    return this.svc.status();
  }

  @Post('openapi/:id/ai/edge-cases')
  edgeCases(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(edgeCasesSchema)) dto: z.infer<typeof edgeCasesSchema>) {
    return this.svc.start(u, id, dto);
  }

  @Get('openapi/:id/ai/jobs')
  jobs(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.jobs(u, id);
  }

  @Get('ai/jobs/:jobId')
  job(@CurrentUser() u: AuthUser, @Param('jobId', ParseUUIDPipe) jobId: string) {
    return this.svc.job(u, jobId);
  }

  @Delete('ai/jobs/:jobId')
  remove(@CurrentUser() u: AuthUser, @Param('jobId', ParseUUIDPipe) jobId: string) {
    return this.svc.removeJob(u, jobId);
  }
}
