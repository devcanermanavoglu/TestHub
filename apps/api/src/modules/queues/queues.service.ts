import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { QUEUES, type DiscoveryJob, type ExecutionJob } from '@testhub/shared-types';
import { config } from '../../common/infra/config';

@Injectable()
export class QueuesService {
  constructor(
    @InjectQueue(QUEUES.performance) readonly performance: Queue<ExecutionJob>,
    @InjectQueue(QUEUES.executions) readonly executions: Queue<ExecutionJob>,
    @InjectQueue(QUEUES.discovery) readonly discovery: Queue<DiscoveryJob>,
    @InjectQueue(QUEUES.schedules) readonly schedules: Queue,
  ) {}

  /**
   * jobId = executionId: BullMQ ignores a second add with the same id, so an execution is never queued twice.
   * attempts only cover infrastructure failures (the worker re-throws only for those).
   */
  enqueueExecution(executionId: string, priority?: number, kind?: string) {
    return (kind === 'K6' ? this.performance : this.executions).add(
      'run',
      { executionId },
      {
        jobId: executionId,
        attempts: Number(process.env.INFRA_MAX_ATTEMPTS ?? 3),
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: { count: 2000 },
        removeOnFail: { count: 2000 },
        priority,
      },
    );
  }

  async removeQueued(executionId: string, kind?: string) {
    const job = await (kind === 'K6' ? this.performance : this.executions).getJob(executionId);
    if (!job) return false;
    const state = await job.getState();
    if (state === 'waiting' || state === 'delayed' || state === 'prioritized') {
      await job.remove();
      return true;
    }
    return false;
  }

  enqueueDiscovery(repositoryId: string, revision: number) {
    return this.discovery.add('discover', { repositoryId, revision }, { jobId: `discover-${repositoryId}-${revision}`, removeOnComplete: 200, removeOnFail: 200 });
  }

  async stats() {
    const types = ['waiting', 'active', 'completed', 'failed', 'delayed', 'prioritized', 'paused'] as const;
    const [executions, discovery, schedules, performance] = await Promise.all(
      [this.executions, this.discovery, this.schedules, this.performance].map((q) => q.getJobCounts(...types)),
    );
    const globalConcurrency = await this.executions.getGlobalConcurrency();
    return { executions, discovery, schedules, performance, globalConcurrency, infraMaxAttempts: config ? Number(process.env.INFRA_MAX_ATTEMPTS ?? 3) : 3 };
  }

  async recentJobs() {
    const states = ['active', 'waiting', 'prioritized', 'failed', 'delayed'] as const;
    const jobs = (await Promise.all([this.executions, this.performance].map((queue) => queue.getJobs([...states], 0, 100)))).flat().sort((a, b) => b.timestamp - a.timestamp).slice(0, 100);
    return Promise.all(
      jobs.map(async (j) => ({
        id: j.id,
        executionId: j.data.executionId,
        state: await j.getState(),
        attemptsMade: j.attemptsMade,
        failedReason: j.failedReason,
        timestamp: j.timestamp,
        processedOn: j.processedOn,
      })),
    );
  }
}
