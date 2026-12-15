import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators';
import type { AuthUser } from '../../common/types';
import { SchedulesService } from './schedules.service';
import { CreateScheduleDto, UpdateScheduleDto } from './schedules.dto';
import { DEFAULT_TZ, nextRuns } from './cron';

@ApiTags('schedules')
@Controller({ path: 'schedules', version: '1' })
export class SchedulesController {
  constructor(private readonly schedules: SchedulesService) {}

  @Get()
  list(@CurrentUser() u: AuthUser, @Query('projectId') projectId?: string) {
    return this.schedules.list(u, projectId || undefined);
  }

  /** Preview the next fire times of a cron expression. */
  @Get('preview')
  preview(@Query('cron') cron: string, @Query('timezone') tz?: string) {
    try {
      return { valid: true, next: nextRuns(cron, tz || DEFAULT_TZ, 5) };
    } catch (e) {
      return { valid: false, error: (e as Error).message, next: [] };
    }
  }

  @Post()
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateScheduleDto) {
    return this.schedules.create(u, dto.projectId, dto);
  }

  @Get(':id')
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.schedules.get(u, id);
  }

  @Patch(':id')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateScheduleDto) {
    return this.schedules.update(u, id, dto);
  }

  @Delete(':id')
  async remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.schedules.remove(u, id);
    return { ok: true };
  }

  @Post(':id/run')
  run(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.schedules.runNow(u, id);
  }
}
