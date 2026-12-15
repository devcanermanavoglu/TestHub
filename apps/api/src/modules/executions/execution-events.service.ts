import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type IORedis from 'ioredis';
import { CHANNELS, WS, type ExecutionEvent } from '@testhub/shared-types';
import { PrismaService } from '../../common/infra/prisma.service';
import { REDIS, REDIS_SUB } from '../../common/constants';
import { NotificationsService } from '../notifications/notifications.service';
import { QueuesService } from '../queues/queues.service';
import { RealtimeEmitter } from './realtime.emitter';

/**
 * Relays worker events (Redis pub/sub) to Socket.IO rooms, and reacts to finished executions:
 * notifications and the "queue" overlap policy of schedules.
 */
@Injectable()
export class ExecutionEventsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ExecutionEventsService.name);
  private readonly projectOf = new Map<string, string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeEmitter,
    private readonly notifications: NotificationsService,
    private readonly queues: QueuesService,
    @Inject(REDIS) private readonly redis: IORedis,
    @Inject(REDIS_SUB) private readonly sub: IORedis,
  ) {}

  async onModuleInit() {
    await this.sub.subscribe(CHANNELS.executionEvents, CHANNELS.discoveryEvents);
    this.sub.on('message', (channel, raw) => {
      void this.handle(channel, raw).catch((e) => this.logger.error(e));
    });
  }

  async onModuleDestroy() {
    await this.sub.quit().catch(() => undefined);
  }

  private async project(executionId: string) {
    let p = this.projectOf.get(executionId);
    if (!p) {
      const ex = await this.prisma.execution.findUnique({ where: { id: executionId }, select: { projectId: true } });
      if (!ex) return null;
      p = ex.projectId;
      if (this.projectOf.size > 5000) this.projectOf.clear();
      this.projectOf.set(executionId, p);
    }
    return p;
  }

  private async handle(channel: string, raw: string) {
    if (channel === CHANNELS.discoveryEvents) {
      const d = JSON.parse(raw) as { repositoryId: string };
      const repo = await this.prisma.testRepository.findUnique({ where: { id: d.repositoryId }, select: { projectId: true } });
      if (repo) this.realtime.toProject(repo.projectId, WS.discovery, d);
      return;
    }
    const e = JSON.parse(raw) as ExecutionEvent;
    switch (e.type) {
      case 'logs':
        this.realtime.toExecution(e.executionId, WS.logs, e);
        break;
      case 'item':
        this.realtime.toExecution(e.executionId, WS.item, e);
        break;
      case 'progress': {
        this.realtime.toExecution(e.executionId, WS.progress, e);
        const pid = await this.project(e.executionId);
        if (pid) this.realtime.toProject(pid, WS.activity, e);
        break;
      }
      case 'status': {
        this.realtime.toExecution(e.executionId, WS.status, e);
        if (e.parentId) this.realtime.toExecution(e.parentId, WS.status, e);
        const pid = await this.project(e.executionId);
        if (pid) this.realtime.toProject(pid, WS.activity, e);
        if (e.finished && !e.parentId) await this.onFinished(e.executionId);
        break;
      }
    }
  }

  private async onFinished(executionId: string) {
    // Several API replicas receive the same event; only one may act on it.
    const first = await this.redis.set(`testhub:finished:${executionId}`, '1', 'EX', 3600, 'NX');
    if (!first) return;
    const ex = await this.prisma.execution.findUnique({
      where: { id: executionId },
      include: { schedule: true, project: { select: { name: true } } },
    });
    if (!ex) return;
    const link = `/executions/${ex.id}`;
    const summary = `#${ex.runNumber} ${ex.name} — ${ex.passed} passed, ${ex.failed} failed${ex.environmentName ? ` · ${ex.environmentName}` : ''}`;
    const failed = ex.status === 'FAILED' || ex.status === 'ERROR';

    if (ex.triggeredById) {
      if (ex.status === 'TIMEOUT') await this.notifications.notify([ex.triggeredById], { type: 'executionTimeout', title: 'Execution timed out', message: summary, link });
      else if (failed) await this.notifications.notify([ex.triggeredById], { type: 'executionFailed', title: 'Execution failed', message: summary, link });
      else if (ex.status === 'PASSED') await this.notifications.notify([ex.triggeredById], { type: 'executionCompleted', title: 'Execution passed', message: summary, link });
    }
    if (ex.schedule) {
      const recipients = ex.schedule.createdById ? [ex.schedule.createdById] : [];
      if ((failed || ex.status === 'TIMEOUT') && ex.schedule.notifyOnFailure) {
        await this.notifications.notify(recipients, { type: 'scheduleFailed', title: `Scheduled run failed: ${ex.schedule.name}`, message: summary, link });
      } else if (ex.status === 'PASSED' && ex.schedule.notifyOnSuccess) {
        await this.notifications.notify(recipients, { type: 'executionCompleted', title: `Scheduled run passed: ${ex.schedule.name}`, message: summary, link });
      }
      // Overlap policy QUEUE: start the next waiting run of this schedule.
      const next = await this.prisma.execution.findFirst({
        where: { scheduleId: ex.scheduleId, parentId: null, status: 'PENDING', cancelRequested: false },
        orderBy: { createdAt: 'asc' },
      });
      if (next) {
        await this.prisma.execution.update({ where: { id: next.id }, data: { status: 'QUEUED', queuedAt: new Date() } });
        await this.queues.enqueueExecution(next.id);
      }
    }
  }
}
