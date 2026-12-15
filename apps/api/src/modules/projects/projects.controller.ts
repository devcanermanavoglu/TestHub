import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser, RequirePermissions } from '../../common/decorators';
import type { AuthUser } from '../../common/types';
import { ProjectsService } from './projects.service';
import { AddMemberDto, CreateProjectDto, CreateTagDto, UpdateMemberDto, UpdateProjectDto } from './projects.dto';

@ApiTags('projects')
@Controller({ path: 'projects', version: '1' })
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get()
  list(@CurrentUser() u: AuthUser) {
    return this.projects.list(u);
  }

  @Post()
  @RequirePermissions('projects:create')
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateProjectDto) {
    return this.projects.create(u, dto);
  }

  @Get(':id')
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.projects.get(u, id);
  }

  @Patch(':id')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateProjectDto) {
    return this.projects.update(u, id, dto);
  }

  @Delete(':id')
  async remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.projects.remove(u, id);
    return { ok: true };
  }

  @Get(':id/members')
  members(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.projects.members(u, id);
  }

  @Post(':id/members')
  addMember(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AddMemberDto) {
    return this.projects.addMember(u, id, dto);
  }

  @Patch(':id/members/:userId')
  updateMember(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('userId', ParseUUIDPipe) userId: string, @Body() dto: UpdateMemberDto) {
    return this.projects.updateMember(u, id, userId, dto);
  }

  @Delete(':id/members/:userId')
  async removeMember(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('userId', ParseUUIDPipe) userId: string) {
    await this.projects.removeMember(u, id, userId);
    return { ok: true };
  }

  @Get(':id/tags')
  tags(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.projects.tags(u, id);
  }

  @Post(':id/tags')
  createTag(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateTagDto) {
    return this.projects.createTag(u, id, dto);
  }
}
