import { Module } from '@nestjs/common';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';
import { ExecutionsModule } from '../executions/executions.module';

@Module({ imports: [ExecutionsModule], controllers: [ReportsController], providers: [ReportsService] })
export class ReportsModule {}
