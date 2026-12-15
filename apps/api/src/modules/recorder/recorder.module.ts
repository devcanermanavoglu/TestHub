import { Module } from '@nestjs/common';
import { TestRepositoriesModule } from '../test-repositories/test-repositories.module';
import { RecorderController } from './recorder.controller';

@Module({ imports: [TestRepositoriesModule], controllers: [RecorderController] })
export class RecorderModule {}
