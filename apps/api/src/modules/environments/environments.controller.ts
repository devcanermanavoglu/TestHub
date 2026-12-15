import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators';
import type { AuthUser } from '../../common/types';
import { EnvironmentsService } from './environments.service';
import { CreateEnvironmentDto, UpdateEnvironmentDto, UpsertVariableDto } from './environments.dto';

@ApiTags('environments')
@Controller({ version: '1' })
export class EnvironmentsController {
  constructor(private readonly envs: EnvironmentsService) {}

  @Get('projects/:projectId/environments')
  list(@CurrentUser() u: AuthUser, @Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.envs.list(u, projectId);
  }

  @Post('projects/:projectId/environments')
  create(@CurrentUser() u: AuthUser, @Param('projectId', ParseUUIDPipe) projectId: string, @Body() dto: CreateEnvironmentDto) {
    return this.envs.create(u, projectId, dto);
  }

  @Get('environments/:id')
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.envs.get(u, id);
  }

  @Patch('environments/:id')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateEnvironmentDto) {
    return this.envs.update(u, id, dto);
  }

  @Delete('environments/:id')
  async remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.envs.remove(u, id);
    return { ok: true };
  }

  @Put('environments/:id/variables')
  upsertVariable(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpsertVariableDto) {
    return this.envs.upsertVariable(u, id, dto);
  }

  @Delete('environments/:id/variables/:key')
  async deleteVariable(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('key') key: string) {
    await this.envs.deleteVariable(u, id, key);
    return { ok: true };
  }
}
