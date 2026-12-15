import { Body, Controller, Delete, Get, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Put, Query, Res, StreamableFile } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import type { Response } from 'express';
import { CurrentUser } from '../../common/decorators';
import type { AuthUser } from '../../common/types';
import { TestRepositoriesService } from './test-repositories.service';

class CreateRepoDto {
  @IsString() @MinLength(1) @MaxLength(60) name: string;
}
class PathDto {
  @IsString() @MinLength(1) @MaxLength(500) path: string;
}
class CreateFileDto extends PathDto {
  @IsOptional() @IsString() content?: string;
}
class ContentDto {
  @IsString() content: string;
  @IsOptional() @IsString() @MaxLength(300) message?: string;
}
class MoveDto {
  /** '' = repository root */
  @IsString() @MaxLength(500) targetFolder: string;
}
class CopyDto {
  @IsOptional() @IsString() @MaxLength(500) targetPath?: string;
}
class MetaDto {
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) tags?: string[];
}
class TestSearchQuery {
  @IsOptional() @IsString() search?: string;
  @IsOptional() @IsString() tag?: string;
  @IsOptional() @IsString() status?: string;
}

const attach = (res: Response, name: string) => res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(name)}"`);

@ApiTags('tests')
@Controller({ version: '1' })
export class TestRepositoriesController {
  constructor(private readonly repos: TestRepositoriesService) {}

  @Get('projects/:projectId/repositories')
  list(@CurrentUser() u: AuthUser, @Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.repos.list(u, projectId);
  }

  @Post('projects/:projectId/repositories')
  create(@CurrentUser() u: AuthUser, @Param('projectId', ParseUUIDPipe) projectId: string, @Body() dto: CreateRepoDto) {
    return this.repos.create(u, projectId, dto.name);
  }

  @Get('projects/:projectId/tests')
  tests(@CurrentUser() u: AuthUser, @Param('projectId', ParseUUIDPipe) projectId: string, @Query() q: TestSearchQuery) {
    return this.repos.searchTests(u, projectId, q);
  }

  @Get('test-cases/:id/history')
  history(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.repos.testHistory(u, id);
  }

  @Get('repositories/:id/tree')
  tree(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.repos.tree(u, id);
  }

  @Delete('repositories/:id')
  async removeRepo(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.repos.remove(u, id);
    return { ok: true };
  }

  @Post('repositories/:id/discover')
  discover(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.repos.rediscover(u, id);
  }

  @Get('repositories/:id/download')
  async downloadRepo(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response) {
    const { name, stream } = await this.repos.downloadRepository(u, id);
    attach(res, name);
    res.setHeader('Content-Type', 'application/zip');
    return new StreamableFile(stream as unknown as import('stream').Readable);
  }

  @Post('repositories/:id/folders')
  async mkdir(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PathDto) {
    await this.repos.mkdir(u, id, dto.path);
    return { ok: true };
  }

  @Post('repositories/:id/files')
  createFile(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateFileDto) {
    return this.repos.createFile(u, id, dto.path, dto.content ?? '');
  }

  @Get('files/:id')
  getFile(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('version') version?: string) {
    return this.repos.getFile(u, id, version ? Number(version) : undefined);
  }

  @Get('files/:id/versions')
  versions(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.repos.versions(u, id);
  }

  @Post('files/:id/versions/:version/restore')
  restore(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('version', ParseIntPipe) version: number) {
    return this.repos.restore(u, id, version);
  }

  @Put('files/:id/content')
  updateContent(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ContentDto) {
    return this.repos.updateContent(u, id, dto.content, dto.message);
  }

  @Patch('files/:id')
  updateMeta(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MetaDto) {
    return this.repos.updateMeta(u, id, dto);
  }

  @Post('files/:id/move')
  async move(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MoveDto) {
    await this.repos.move(u, id, dto.targetFolder);
    return { ok: true };
  }

  @Post('files/:id/rename')
  async rename(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PathDto) {
    await this.repos.rename(u, id, dto.path);
    return { ok: true };
  }

  @Post('files/:id/copy')
  copy(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CopyDto) {
    return this.repos.copy(u, id, dto.targetPath);
  }

  @Delete('files/:id')
  async remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.repos.remove_(u, id);
    return { ok: true };
  }

  @Get('files/:id/download')
  async download(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response) {
    const { name, data } = await this.repos.download(u, id);
    attach(res, name);
    res.setHeader('Content-Type', 'application/octet-stream');
    return new StreamableFile(data);
  }
}
