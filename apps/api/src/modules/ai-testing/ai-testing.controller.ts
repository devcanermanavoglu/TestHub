import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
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
    return this.svc.edgeCases(u, id, dto);
  }
}
