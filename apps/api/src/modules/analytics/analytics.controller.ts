import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsDateString, IsOptional, IsUUID } from 'class-validator';
import { CurrentUser } from '../../common/decorators';
import type { AuthUser } from '../../common/types';
import { AnalyticsService } from './analytics.service';

export class RangeQuery {
  @IsOptional() @IsUUID() projectId?: string;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
}

export const toRange = (q: RangeQuery, defaultDays = 30) => ({
  projectId: q.projectId,
  from: q.from ? new Date(q.from) : new Date(Date.now() - defaultDays * 86400_000),
  to: q.to ? new Date(q.to) : new Date(),
});

@ApiTags('analytics')
@Controller({ path: 'analytics', version: '1' })
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get()
  overview(@CurrentUser() u: AuthUser, @Query() q: RangeQuery) {
    return this.analytics.overview(u, toRange(q));
  }
}
