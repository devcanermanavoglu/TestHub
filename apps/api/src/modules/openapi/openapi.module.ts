import { Module } from '@nestjs/common';
import { OpenApiController } from './openapi.controller';
import { OpenApiService } from './openapi.service';
import { PostmanModule } from '../postman/postman.module';
import { ExecutionsModule } from '../executions/executions.module';

@Module({ imports: [PostmanModule, ExecutionsModule], controllers: [OpenApiController], providers: [OpenApiService] })
export class OpenApiModule {}
