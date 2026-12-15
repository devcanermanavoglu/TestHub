import { Body, Controller, Get, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { CurrentUser, RequirePermissions } from '../../common/decorators';
import type { AuthUser } from '../../common/types';
import { WorkersService } from './workers.service';

class SettingsDto {
  @IsOptional() @IsInt() @Min(1) @Max(32) 'worker.concurrency'?: number;
  @IsOptional() @IsInt() @Min(1) @Max(256) 'queue.globalConcurrency'?: number;
  @IsOptional() @IsInt() @Min(1) @Max(3650) 'retention.logDays'?: number;
  @IsOptional() @IsInt() @Min(1) @Max(3650) 'retention.artifactDays'?: number;
  @IsOptional() @IsInt() @Min(10000) @Max(7200000) 'execution.defaultTimeoutMs'?: number;
}

@ApiTags('workers')
@Controller({ version: '1' })
export class WorkersController {
  constructor(private readonly workers: WorkersService) {}

  @Get('workers')
  @RequirePermissions('workers:read')
  list() {
    return this.workers.list();
  }

  @Get('settings')
  settings() {
    return this.workers.settings();
  }

  @Put('settings')
  @RequirePermissions('settings:manage')
  update(@CurrentUser() u: AuthUser, @Body() dto: SettingsDto) {
    return this.workers.updateSettings(u, dto);
  }
}
