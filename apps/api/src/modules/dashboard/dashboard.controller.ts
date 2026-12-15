import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators';
import type { AuthUser } from '../../common/types';
import { DashboardService } from './dashboard.service';
import { RangeQuery, toRange } from '../analytics/analytics.controller';

@ApiTags('dashboard')
@Controller({ path: 'dashboard', version: '1' })
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('summary')
  summary(@CurrentUser() u: AuthUser, @Query() q: RangeQuery) {
    return this.dashboard.summary(u, toRange(q, 30));
  }
}
