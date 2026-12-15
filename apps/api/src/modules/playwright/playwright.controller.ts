import { Body, Controller, Param, ParseUUIDPipe, Post, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import { IsBooleanString, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { memoryStorage } from 'multer';
import { CurrentUser } from '../../common/decorators';
import type { AuthUser } from '../../common/types';
import { config } from '../../common/infra/config';
import { PlaywrightService } from './playwright.service';

class ImportDto {
  @IsOptional() @IsUUID() repositoryId?: string;
  @IsOptional() @IsString() @MaxLength(60) repositoryName?: string;
  @IsOptional() @IsString() @MaxLength(300) folder?: string;
  @IsOptional() @IsBooleanString() replace?: string;
}

@ApiTags('playwright')
@Controller({ path: 'projects/:projectId/playwright', version: '1' })
export class PlaywrightController {
  constructor(private readonly playwright: PlaywrightService) {}

  @Post('import')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FilesInterceptor('files', 50, { storage: memoryStorage(), limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024, files: 50 } }))
  import(
    @CurrentUser() u: AuthUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @UploadedFiles() files: Express.Multer.File[],
    @Body() dto: ImportDto,
  ) {
    return this.playwright.import(u, projectId, files, { ...dto, replace: dto.replace === 'true' });
  }
}
