import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnApplicationBootstrap } from '@nestjs/common';
import { Prisma, type Schedule } from '@testhub/database';
import { executionTargetSchema, runConfigSchema } from '@testhub/shared-types';
import { PrismaService } from '../../common/infra/prisma.service';
import { AccessService } from '../../common/infra/access.service';
import { AuditService } from '../audit-logs/audit.service';
import { QueuesService } from '../queues/queues.service';
import { ExecutionsService } from '../executions/executions.service';
import { DEFAULT_TZ, isValidTimezone, nextRuns } from './cron';
import type { AuthUser } from '../../common/types';
import type { SaveScheduleDto } from './schedules.dto';

@Injectable()
export class SchedulesService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SchedulesService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly queues: QueuesService,
    private readonly executions: ExecutionsService,
  ) {}

  /** Make BullMQ's job schedulers match the database (e.g. after a Redis flush). */
  async onApplicationBootstrap() {
    const active = await this.prisma.schedule.findMany({ where: { deletedAt: null, isActive: true } });
    for (const s of active) await this.sync(s).catch((e) => this.logger.warn(`schedule ${s.id}: ${(e as Error).message}`));
  }

  private async sync(s: Schedule) {
    if (s.isActive && !s.deletedAt) {
      await this.queues.schedules.upsertJobScheduler(s.id, { pattern: s.cron, tz: s.timezone }, { name: 'tick', data: { scheduleId: s.id } });
      await this.prisma.schedule.update({ where: { id: s.id }, data: { nextRunAt: nextRuns(s.cron, s.timezone)[0] } });
    } else {
      await this.queues.schedules.removeJobScheduler(s.id);
      await this.prisma.schedule.update({ where: { id: s.id }, data: { nextRunAt: null } });
    }
  }

  private async schedule(user: AuthUser, id: string, perm: 'executions:read' | 'schedules:manage') {
    const s = await this.prisma.schedule.findFirst({ where: { id, deletedAt: null } });
    if (!s) throw new NotFoundException('Schedule not found');
    await this.access.assertProject(user, s.projectId, perm);
    return s;
  }

  private async validate(user: AuthUser, projectId: string, dto: SaveScheduleDto) {
    const perms = await this.access.assertProject(user, projectId, 'schedules:manage');
    const tz = dto.timezone || DEFAULT_TZ;
    if (!isValidTimezone(tz)) throw new BadRequestException(`Unknown timezone ${tz}`);
    try {
      nextRuns(dto.cron, tz);
    } catch {
      throw new BadRequestException(`Invalid cron expression "${dto.cron}"`);
    }
    const target = executionTargetSchema.parse(dto.target);
    const config = runConfigSchema.partial().parse(dto.config ?? {});
    if (dto.environmentId) {
      const env = await this.prisma.environment.findFirst({ where: { id: dto.environmentId, projectId, deletedAt: null } });
      if (!env) throw new NotFoundException('Environment not found');
      if (env.isProtected && !perms.has('executions:run-protected')) throw new ForbiddenException(`${env.name} is protected`);
    }
    const kind = target.type === 'playwright' ? 'PLAYWRIGHT' : target.type === 'postman' ? 'POSTMAN' : 'SUITE';
    return { tz, target, config, kind } as const;
  }

  async list(user: AuthUser, projectId?: string) {
    const where: Prisma.ScheduleWhereInput = { deletedAt: null, ...(await this.access.projectFilter(user, projectId)) };
    const rows = await this.prisma.schedule.findMany({
      where,
      orderBy: { name: 'asc' },
      include: { project: { select: { id: true, name: true, color: true } }, createdBy: { select: { id: true, name: true } } },
    });
    const lastIds = rows.map((r) => r.lastExecutionId).filter(Boolean) as string[];
    const last = await this.prisma.execution.findMany({ where: { id: { in: lastIds } }, select: { id: true, status: true, runNumber: true } });
    return rows.map((r) => ({ ...r, lastExecution: last.find((l) => l.id === r.lastExecutionId) ?? null }));
  }

  async get(user: AuthUser, id: string) {
    const s = await this.schedule(user, id, 'executions:read');
    return { ...s, upcoming: s.isActive ? nextRuns(s.cron, s.timezone, 5) : [] };
  }

  async create(user: AuthUser, projectId: string, dto: SaveScheduleDto) {
    const v = await this.validate(user, projectId, dto);
    const s = await this.prisma.schedule.create({
      data: {
        projectId,
        name: dto.name,
        kind: v.kind,
        target: v.target as Prisma.InputJsonValue,
        environmentId: dto.environmentId ?? null,
        config: v.config as Prisma.InputJsonValue,
        cron: dto.cron,
        timezone: v.tz,
        isActive: dto.isActive ?? true,
        overlapPolicy: dto.overlapPolicy ?? 'SKIP',
        notifyOnFailure: dto.notifyOnFailure ?? true,
        notifyOnSuccess: dto.notifyOnSuccess ?? false,
        createdById: user.id,
      },
    });
    await this.sync(s);
    await this.audit.log(user, 'schedule.created', 'Schedule', s.id, { projectId, metadata: { name: s.name, cron: s.cron, tz: s.timezone } });
    return this.get(user, s.id);
  }

  async update(user: AuthUser, id: string, dto: Partial<SaveScheduleDto>) {
    const cur = await this.schedule(user, id, 'schedules:manage');
    const merged = { ...cur, ...dto, target: dto.target ?? (cur.target as Record<string, unknown>), config: dto.config ?? (cur.config as Record<string, unknown>) } as SaveScheduleDto;
    const v = await this.validate(user, cur.projectId, merged);
    const s = await this.prisma.schedule.update({
      where: { id },
      data: {
        name: merged.name,
        kind: v.kind,
        target: v.target as Prisma.InputJsonValue,
        environmentId: merged.environmentId ?? null,
        config: v.config as Prisma.InputJsonValue,
        cron: merged.cron,
        timezone: v.tz,
        isActive: merged.isActive,
        overlapPolicy: merged.overlapPolicy,
        notifyOnFailure: merged.notifyOnFailure,
        notifyOnSuccess: merged.notifyOnSuccess,
      },
    });
    await this.sync(s);
    await this.audit.log(user, 'schedule.updated', 'Schedule', id, { projectId: s.projectId, metadata: { ...dto } });
    return this.get(user, id);
  }

  async remove(user: AuthUser, id: string) {
    const s = await this.schedule(user, id, 'schedules:manage');
    const deleted = await this.prisma.schedule.update({ where: { id }, data: { deletedAt: new Date(), isActive: false } });
    await this.sync(deleted);
    await this.audit.log(user, 'schedule.deleted', 'Schedule', id, { projectId: s.projectId });
  }

  async runNow(user: AuthUser, id: string) {
    const s = await this.schedule(user, id, 'schedules:manage');
    return this.fire(s.id, user);
  }

  /** Called by the BullMQ scheduler (and "Run now"). Applies the overlap policy. */
  async fire(scheduleId: string, user: AuthUser | null = null) {
    const s = await this.prisma.schedule.findFirst({ where: { id: scheduleId, deletedAt: null } });
    if (!s || (!s.isActive && !user)) return null;
    const running = await this.prisma.execution.count({
      where: { scheduleId: s.id, parentId: null, status: { in: ['PENDING', 'QUEUED', 'PREPARING', 'RUNNING'] } },
    });
    const now = new Date();
    if (running && s.overlapPolicy === 'SKIP') {
      this.logger.log(`schedule ${s.name}: previous run still active — skipped`);
      await this.prisma.schedule.update({ where: { id: s.id }, data: { nextRunAt: s.isActive ? nextRuns(s.cron, s.timezone)[0] : null } });
      return null;
    }
    const ex = await this.executions.createInternal(
      {
        projectId: s.projectId,
        target: executionTargetSchema.parse(s.target),
        environmentId: s.environmentId ?? undefined,
        config: runConfigSchema.partial().parse(s.config ?? {}),
        name: undefined,
      },
      { type: 'SCHEDULE', scheduleId: s.id, userId: user?.id ?? s.createdById },
      null,
      undefined,
      // QUEUE policy: create it now, the execution-events service enqueues it when the previous run finishes.
      { enqueue: !(running && s.overlapPolicy === 'QUEUE') },
    );
    await this.prisma.schedule.update({
      where: { id: s.id },
      data: { lastRunAt: now, lastExecutionId: ex.id, nextRunAt: s.isActive ? nextRuns(s.cron, s.timezone)[0] : null },
    });
    return ex;
  }
}
