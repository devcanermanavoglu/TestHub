import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma } from '@testhub/database';
import { PrismaService } from '../../common/infra/prisma.service';
import { config } from '../../common/infra/config';
import { NotificationsService } from '../notifications/notifications.service';
import { QueuesService } from '../queues/queues.service';
import { AuditService } from '../audit-logs/audit.service';
import type { AuthUser } from '../../common/types';

export const SETTINGS_DEFAULTS = {
  'worker.concurrency': 2,
  'queue.globalConcurrency': 4,
  'retention.logDays': 30,
  'retention.artifactDays': 90,
  'execution.defaultTimeoutMs': 1_800_000,
} as const;
export type SettingKey = keyof typeof SETTINGS_DEFAULTS;

@Injectable()
export class WorkersService {
  private readonly logger = new Logger(WorkersService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly queues: QueuesService,
    private readonly audit: AuditService,
  ) {}

  /** Live workers only (recent heartbeat); stopped ones stay in the table for execution history but are not listed. */
  async list() {
    const cutoff = new Date(Date.now() - config.WORKER_OFFLINE_AFTER_SEC * 1000);
    const workers = await this.prisma.worker.findMany({ where: { lastHeartbeatAt: { gt: cutoff } }, orderBy: { startedAt: 'asc' } });
    const running = await this.prisma.execution.findMany({
      where: { workerId: { in: workers.map((w) => w.id) }, status: { in: ['PREPARING', 'RUNNING'] } },
      select: { id: true, runNumber: true, name: true, status: true, startedAt: true, workerId: true, project: { select: { name: true } } },
      orderBy: { startedAt: 'asc' },
    });
    return workers.map((w) => {
      const jobs = running.filter((r) => r.workerId === w.id);
      return { ...w, online: true, activeExecutions: jobs.length, jobs };
    });
  }

  async settings() {
    const rows = await this.prisma.systemSetting.findMany();
    return { ...SETTINGS_DEFAULTS, ...Object.fromEntries(rows.map((r) => [r.key, r.value])) } as Record<SettingKey, number>;
  }

  async updateSettings(user: AuthUser, values: Partial<Record<SettingKey, number>>) {
    for (const [key, value] of Object.entries(values)) {
      if (!(key in SETTINGS_DEFAULTS) || typeof value !== 'number' || !Number.isFinite(value) || value < 1) continue;
      await this.prisma.systemSetting.upsert({ where: { key }, create: { key, value: value as Prisma.InputJsonValue }, update: { value: value as Prisma.InputJsonValue } });
    }
    const s = await this.settings();
    // Global cap across all workers (BullMQ queue-level concurrency); workers pick up their local limit on the next heartbeat.
    await this.queues.executions.setGlobalConcurrency(s['queue.globalConcurrency']);
    await this.audit.log(user, 'settings.updated', 'SystemSetting', null, { metadata: values });
    return s;
  }

  async onModuleInit() {
    const s = await this.settings();
    await this.queues.executions.setGlobalConcurrency(s['queue.globalConcurrency']).catch(() => undefined);
  }

  /** Notify admins once when a worker stops sending heartbeats. */
  @Cron(CronExpression.EVERY_30_SECONDS)
  async detectOffline() {
    const cutoff = new Date(Date.now() - config.WORKER_OFFLINE_AFTER_SEC * 1000);
    const stale = await this.prisma.worker.findMany({ where: { lastHeartbeatAt: { lt: cutoff, gt: new Date(1000) }, offlineNotified: false } });
    if (!stale.length) return;
    const admins = await this.prisma.user.findMany({ where: { isActive: true, role: { key: 'ADMIN' } }, select: { id: true } });
    for (const w of stale) {
      const claimed = await this.prisma.worker.updateMany({ where: { id: w.id, offlineNotified: false }, data: { offlineNotified: true } });
      if (!claimed.count) continue;
      await this.notifications.notify(
        admins.map((a) => a.id),
        { type: 'workerOffline', title: 'Worker offline', message: `${w.id} has not sent a heartbeat since ${w.lastHeartbeatAt.toISOString()}`, link: '/admin/workers' },
      );
    }
  }

  /** Retention: logs and expired sessions. */
  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async retention() {
    const s = await this.settings();
    const logDays = s['retention.logDays'] ?? config.LOG_RETENTION_DAYS;
    const logs = await this.prisma.$executeRaw`DELETE FROM "ExecutionLog" WHERE ts < now() - make_interval(days => ${logDays}::int)`;
    const sessions = await this.prisma.session.deleteMany({ where: { OR: [{ expiresAt: { lt: new Date() } }, { revokedAt: { lt: new Date(Date.now() - 30 * 86400_000) } }] } });
    const workers = await this.prisma.worker.deleteMany({ where: { lastHeartbeatAt: { lt: new Date(Date.now() - 7 * 86400_000) } } });
    this.logger.log(`retention: ${logs} log lines, ${sessions.count} sessions, ${workers.count} stale workers removed`);
  }
}
