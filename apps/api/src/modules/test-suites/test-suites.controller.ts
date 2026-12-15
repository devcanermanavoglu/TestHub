import { Body, Controller, Delete, Get, Param, ParseIntPipe, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';
import { CurrentUser } from '../../common/decorators';
import type { AuthUser } from '../../common/types';
import { TestSuitesService } from './test-suites.service';
import { SaveSuiteDto } from './test-suites.dto';

class CreateSuiteDto extends SaveSuiteDto {
  @IsUUID() projectId: string;
}

@ApiTags('suites')
@Controller({ version: '1' })
export class TestSuitesController {
  constructor(private readonly suites: TestSuitesService) {}

  @Get('projects/:projectId/suites')
  list(@CurrentUser() u: AuthUser, @Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.suites.list(u, projectId);
  }

  @Post('suites')
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateSuiteDto) {
    return this.suites.save(u, dto.projectId, dto);
  }

  @Get('suites/:id')
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.suites.get(u, id);
  }

  @Put('suites/:id')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveSuiteDto) {
    return this.suites.update(u, id, dto);
  }

  @Post('suites/:id/copy')
  copy(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.suites.copy(u, id);
  }

  @Get('suites/:id/versions/:version')
  version(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('version', ParseIntPipe) version: number) {
    return this.suites.version(u, id, version);
  }

  @Delete('suites/:id')
  async remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.suites.remove(u, id);
    return { ok: true };
  }
}
