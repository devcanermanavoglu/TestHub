import { Module } from '@nestjs/common';
import { ExecutionsController } from './executions.controller';
import { ExecutionsService } from './executions.service';
import { ExecutionPlanner } from './execution-planner';
import { ExecutionEventsService } from './execution-events.service';
import { RealtimeModule } from './realtime.module';

@Module({
  imports: [RealtimeModule],
  controllers: [ExecutionsController],
  providers: [ExecutionsService, ExecutionPlanner, ExecutionEventsService],
  exports: [ExecutionsService],
})
export class ExecutionsModule {}
