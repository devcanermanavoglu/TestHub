import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsIn, IsOptional, IsString, IsUUID, MaxLength, ValidateNested } from 'class-validator';
import { memoryStorage } from 'multer';
import type { Response } from 'express';
import { CurrentUser } from '../../common/decorators';
import type { AuthUser } from '../../common/types';
import { config } from '../../common/infra/config';
import { PostmanService } from './postman.service';

const upload = FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024 } });

class ImportCollectionDto {
  @IsOptional() @IsUUID() collectionId?: string;
}
class ImportEnvDto {
  @IsOptional() @IsUUID() environmentId?: string;
}
class HeaderDto {
  @IsString() @MaxLength(500) key: string;
  @IsString() @MaxLength(20000) value: string;
  @IsOptional() @IsBoolean() disabled?: boolean;
}
class UpdateItemDto {
  @IsIn(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) method: string;
  @IsString() @MaxLength(8000) url: string;
  @IsArray() @ValidateNested({ each: true }) @Type(() => HeaderDto) headers: HeaderDto[];
  @IsString() @MaxLength(2_000_000) body: string;
  @IsString() @MaxLength(500_000) prerequest: string;
  @IsString() @MaxLength(500_000) test: string;
}
class ReorderDto {
  @IsOptional() @IsString() parentItemId?: string | null;
  @IsArray() @IsString({ each: true }) itemIds: string[];
}
class DepsDto {
  @IsArray() @IsString({ each: true }) itemIds: string[];
}

@ApiTags('postman')
@Controller({ version: '1' })
export class PostmanController {
  constructor(private readonly postman: PostmanService) {}

  @Post('projects/:projectId/postman/import')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(upload)
  import(@CurrentUser() u: AuthUser, @Param('projectId', ParseUUIDPipe) projectId: string, @UploadedFile() file: Express.Multer.File, @Body() dto: ImportCollectionDto) {
    return this.postman.importCollection(u, projectId, file, dto.collectionId);
  }

  @Post('projects/:projectId/postman/environments/import')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(upload)
  importEnv(@CurrentUser() u: AuthUser, @Param('projectId', ParseUUIDPipe) projectId: string, @UploadedFile() file: Express.Multer.File, @Body() dto: ImportEnvDto) {
    return this.postman.importEnvironment(u, projectId, file, dto.environmentId);
  }

  @Get('projects/:projectId/postman/collections')
  list(@CurrentUser() u: AuthUser, @Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.postman.list(u, projectId);
  }

  @Get('collections/:id')
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.postman.get(u, id);
  }

  @Get('collections/:id/items/:itemId')
  item(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('itemId') itemId: string) {
    return this.postman.item(u, id, itemId);
  }

  @Put('collections/:id/items/:itemId')
  updateItem(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('itemId') itemId: string, @Body() dto: UpdateItemDto) {
    return this.postman.updateItem(u, id, itemId, dto);
  }

  @Post('collections/:id/reorder')
  reorder(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReorderDto) {
    return this.postman.reorder(u, id, dto.parentItemId ?? null, dto.itemIds);
  }

  @Get('collections/:id/versions')
  versions(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.postman.versions(u, id);
  }

  @Get('collections/:id/download')
  async download(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('version') version: string | undefined, @Res({ passthrough: true }) res: Response) {
    const { name, data } = await this.postman.download(u, id, version ? Number(version) : undefined);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(name)}"`);
    res.setHeader('Content-Type', 'application/json');
    return new StreamableFile(data);
  }

  @Delete('collections/:id')
  async remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.postman.remove(u, id);
    return { ok: true };
  }

  @Post('collections/:id/dependencies')
  deps(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DepsDto) {
    return this.postman.dependencies(u, id, dto.itemIds);
  }

  @Post('collections/:id/data-files')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(upload)
  addDataFile(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Express.Multer.File) {
    return this.postman.addDataFile(u, id, file);
  }

  @Delete('collections/:id/data-files/:dataFileId')
  async removeDataFile(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('dataFileId', ParseUUIDPipe) dataFileId: string) {
    await this.postman.removeDataFile(u, id, dataFileId);
    return { ok: true };
  }
}
