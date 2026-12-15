import { Module } from '@nestjs/common';
import { PostmanController } from './postman.controller';
import { PostmanService } from './postman.service';
import { EnvironmentsModule } from '../environments/environments.module';

@Module({ imports: [EnvironmentsModule], controllers: [PostmanController], providers: [PostmanService], exports: [PostmanService] })
export class PostmanModule {}
