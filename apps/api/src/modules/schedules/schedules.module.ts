import { Module } from '@nestjs/common';
import { SchedulesController } from './schedules.controller';
import { SchedulesService } from './schedules.service';
import { SchedulesProcessor } from './schedules.processor';
import { ExecutionsModule } from '../executions/executions.module';

@Module({ imports: [ExecutionsModule], controllers: [SchedulesController], providers: [SchedulesService, SchedulesProcessor] })
export class SchedulesModule {}
