import { Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { QUEUES, type ScheduleJob } from '@testhub/shared-types';
import { SchedulesService } from './schedules.service';

/** Consumes ticks from BullMQ job schedulers and turns them into executions (tests themselves run in the worker). */
@Processor(QUEUES.schedules)
export class SchedulesProcessor extends WorkerHost {
  private readonly logger = new Logger(SchedulesProcessor.name);
  constructor(private readonly schedules: SchedulesService) {
    super();
  }

  async process(job: Job<ScheduleJob>) {
    try {
      const ex = await this.schedules.fire(job.data.scheduleId);
      return { executionId: ex?.id ?? null };
    } catch (e) {
      this.logger.error(`schedule ${job.data.scheduleId} failed to start: ${(e as Error).message}`);
      throw e;
    }
  }
}
