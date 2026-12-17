import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type IORedis from 'ioredis';
import { Prisma, type Execution } from '@testhub/database';
import {
  CHANNELS,
  isTerminal,
  runConfigSchema,
  WS,
  type CreateExecutionInput,
  type ExecutionStatus,
  type PlaywrightPlan,
  type PlaywrightTarget,
  type PostmanPlan,
  type PostmanTarget,
  type RunConfig,
  type SuitePlan,
} from '@testhub/shared-types';
import { PrismaService } from '../../common/infra/prisma.service';
import { AccessService } from '../../common/infra/access.service';
import { REDIS } from '../../common/constants';
import { AuditService } from '../audit-logs/audit.service';
import { QueuesService } from '../queues/queues.service';
import { paginate } from '../../common/utils/pagination';
import { ExecutionPlanner, fileFilter, location, ResolvedLeaf } from './execution-planner';
import { RealtimeEmitter } from './realtime.emitter';
import type { AuthUser } from '../../common/types';
import type { ExecutionQuery } from './executions.dto';

type Trigger = { type: 'MANUAL' | 'SCHEDULE' | 'RERUN'; scheduleId?: string; rerunOfId?: string; userId: string | null };
type Child = { leaf: ResolvedLeaf; dependsOnIndex?: number; suiteItemId?: string; label?: string };

const json = (v: unknown) => v as Prisma.InputJsonValue;

@Injectable()
export class ExecutionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly queues: QueuesService,
    private readonly planner: ExecutionPlanner,
    private readonly realtime: RealtimeEmitter,
    @Inject(REDIS) private readonly redis: IORedis,
  ) {}

  async findAccessible(user: AuthUser, id: string, perm: 'executions:read' | 'executions:run' = 'executions:read') {
    const ex = await this.prisma.execution.findUnique({ where: { id } });
    if (!ex) throw new NotFoundException('Execution not found');
    await this.access.assertProject(user, ex.projectId, perm);
    return ex;
  }

  /** Validates protected-environment rules and returns the environment snapshot (name) for the execution row. */
  private async environment(user: AuthUser | null, projectId: string, environmentId: string | undefined | null, confirmed: boolean | undefined, perms?: Set<string>) {
    if (!environmentId) return null;
    const env = await this.prisma.environment.findFirst({ where: { id: environmentId, projectId, deletedAt: null } });
    if (!env) throw new NotFoundException('Environment not found');
    if (env.isProtected && user) {
      if (!perms?.has('executions:run-protected')) throw new ForbiddenException(`${env.name} is protected; you are not allowed to run against it`);
      if (!confirmed) throw new BadRequestException(`${env.name} is protected; explicit confirmation is required`);
    }
    return env;
  }

  async create(user: AuthUser, input: CreateExecutionInput) {
    const perms = await this.access.assertProject(user, input.projectId, 'executions:run');
    return this.createInternal(input, { type: 'MANUAL', userId: user.id }, user, perms);
  }

  /** Shared by manual runs, reruns and the scheduler. `user` is null for schedule triggers (no interactive confirmation). */
  async createInternal(input: CreateExecutionInput, trigger: Trigger, user: AuthUser | null, perms?: Set<string>, opts: { enqueue?: boolean } = {}) {
    const { projectId, target } = input;
    let environmentId = input.environmentId;
    if (!environmentId && target.type === 'suite') {
      // A suite may pin its own default environment.
      environmentId = (await this.prisma.testSuite.findFirst({ where: { id: target.suiteId, projectId } }))?.environmentId ?? undefined;
    }
    const env = await this.environment(user, projectId, environmentId, input.confirmProtected, perms);
    const config = runConfigSchema.parse(input.config ?? {});
    if (config.persistEnvironment && !(env && trigger.type === 'MANUAL' && perms?.has('environments:manage'))) config.persistEnvironment = false;
    const base = {
      projectId,
      triggerType: trigger.type,
      triggeredById: trigger.userId,
      scheduleId: trigger.scheduleId,
      rerunOfId: trigger.rerunOfId,
      environmentId: env?.id ?? null,
      environmentName: env?.name ?? null,
    };

    let execution: Execution;
    if (target.type === 'playwright' || target.type === 'postman') {
      const leaf = await this.planner.resolve(projectId, target);
      execution = await this.prisma.execution.create({ data: { ...base, ...this.leafData(leaf, config), name: input.name ?? leaf.name } });
    } else {
      const children: Child[] = [];
      let name = input.name ?? '';
      let mode: SuitePlan['mode'] = 'PARALLEL';
      let stopOnFailure = false;
      let retryFailed = 0;
      let suiteId: string | undefined;
      let suiteVersion: number | undefined;
      let tags: string[] = [];
      if (target.type === 'suite') {
        const suite = await this.prisma.testSuite.findFirst({
          where: { id: target.suiteId, projectId, deletedAt: null },
          include: { items: { orderBy: { order: 'asc' } }, tags: true },
        });
        if (!suite) throw new NotFoundException('Suite not found');
        if (!suite.items.length) throw new BadRequestException('Suite has no steps');
        const index = new Map(suite.items.map((it, i) => [it.id, i]));
        for (const it of suite.items) {
          const leaf = await this.planner.resolve(projectId, it.target as unknown as PlaywrightTarget | PostmanTarget);
          children.push({ leaf, label: it.label, suiteItemId: it.id, dependsOnIndex: it.dependsOnId ? index.get(it.dependsOnId) : undefined });
        }
        name ||= suite.name;
        mode = suite.mode;
        stopOnFailure = suite.stopOnFailure;
        retryFailed = suite.retryFailed;
        suiteId = suite.id;
        suiteVersion = suite.version;
        tags = suite.tags.map((t) => t.name);
      } else if (target.type === 'project') {
        const [repos, cols, project] = await Promise.all([
          target.only === 'postman' ? [] : this.prisma.testRepository.findMany({ where: { projectId, deletedAt: null, revision: { gt: 0 } } }),
          target.only === 'playwright' ? [] : this.prisma.postmanCollection.findMany({ where: { projectId, deletedAt: null } }),
          this.prisma.project.findUniqueOrThrow({ where: { id: projectId } }),
        ]);
        for (const r of repos) children.push({ leaf: await this.planner.resolve(projectId, { type: 'playwright', repositoryId: r.id }) });
        for (const c of cols) children.push({ leaf: await this.planner.resolve(projectId, { type: 'postman', collectionId: c.id }) });
        if (!children.length) throw new BadRequestException('Nothing to run in this project');
        name ||= `${project.name}: all ${target.only === 'playwright' ? 'UI tests' : target.only === 'postman' ? 'API tests' : 'automations'}`;
      } else {
        for (const t of target.targets) children.push({ leaf: await this.planner.resolve(projectId, t) });
        name ||= `${children.length} automations`;
      }
      execution = await this.createParent({ ...base, suiteId, suiteVersion }, name, config, children, { mode, stopOnFailure, retryFailed, suiteId }, tags);
    }

    if (opts.enqueue !== false) await this.enqueue(execution);
    if (user) {
      await this.audit.log(user, 'execution.started', 'Execution', execution.id, {
        projectId,
        metadata: { runNumber: execution.runNumber, name: execution.name, environment: env?.name, trigger: trigger.type },
      });
    }
    return execution;
  }

  private leafData(leaf: ResolvedLeaf, config: RunConfig) {
    return {
      kind: leaf.kind,
      browser: leaf.kind === 'PLAYWRIGHT' ? config.browser : null,
      config: json(config),
      plan: json(leaf.plan),
      repositoryId: leaf.repositoryId,
      repoRevision: leaf.repoRevision,
      collectionId: leaf.collectionId,
      collectionVersionId: leaf.collectionVersionId,
      tags: leaf.tags.slice(0, 20),
    };
  }

  private async createParent(
    base: Prisma.ExecutionUncheckedCreateInput | Record<string, unknown>,
    name: string,
    config: RunConfig,
    children: Child[],
    s: { mode: SuitePlan['mode']; stopOnFailure: boolean; retryFailed: number; suiteId?: string },
    tags: string[],
  ) {
    return this.prisma.$transaction(async (tx) => {
      const parent = await tx.execution.create({
        data: { ...(base as Prisma.ExecutionUncheckedCreateInput), kind: 'SUITE', name, config: json(config), tags, total: children.length, browser: config.browser },
      });
      const ids: string[] = [];
      for (const c of children) {
        const child = await tx.execution.create({
          data: {
            ...(base as Prisma.ExecutionUncheckedCreateInput),
            suiteId: undefined,
            suiteVersion: undefined,
            ...this.leafData(c.leaf, config),
            name: c.label ?? c.leaf.name,
            parentId: parent.id,
            triggerType: 'SUITE',
            suiteItemId: c.suiteItemId,
            status: 'PENDING',
          },
        });
        ids.push(child.id);
      }
      const plan: SuitePlan = {
        type: 'suite',
        suiteId: s.suiteId,
        mode: s.mode,
        stopOnFailure: s.stopOnFailure,
        retryFailed: s.retryFailed,
        children: children.map((c, i) => ({ executionId: ids[i]!, dependsOn: c.dependsOnIndex !== undefined ? ids[c.dependsOnIndex] : undefined })),
      };
      return tx.execution.update({ where: { id: parent.id }, data: { plan: json(plan) } });
    });
  }

  async enqueue(ex: Execution) {
    const updated = await this.prisma.execution.update({ where: { id: ex.id }, data: { status: 'QUEUED', queuedAt: new Date() } });
    await this.queues.enqueueExecution(ex.id);
    this.realtime.toProject(ex.projectId, WS.activity, { executionId: ex.id, status: 'QUEUED' });
    return updated;
  }

  async list(user: AuthUser, q: ExecutionQuery) {
    const where: Prisma.ExecutionWhereInput = {
      ...(await this.access.projectFilter(user, q.projectId)),
      parentId: q.parentId ? q.parentId : null,
      ...(q.environmentId ? { environmentId: q.environmentId } : {}),
      ...(q.browser ? { browser: q.browser } : {}),
      ...(q.triggeredById ? { triggeredById: q.triggeredById } : {}),
      ...(q.status ? { status: { in: q.status.split(',') as ExecutionStatus[] } } : {}),
      ...(q.kind ? { kind: { in: q.kind.split(',') as Execution['kind'][] } } : {}),
      ...(q.scheduleId ? { scheduleId: q.scheduleId } : {}),
      ...(q.tag ? { tags: { has: q.tag } } : {}),
      ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: new Date(q.to) } : {}) } } : {}),
      ...(q.search
        ? { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, ...(/^#?\d+$/.test(q.search) ? [{ runNumber: Number(q.search.replace('#', '')) }] : [])] }
        : {}),
    };
    const sortable = ['createdAt', 'runNumber', 'durationMs', 'status', 'name', 'failed', 'passed', 'startedAt'];
    const [items, total] = await Promise.all([
      this.prisma.execution.findMany({
        where,
        orderBy: { [sortable.includes(q.sortBy ?? '') ? q.sortBy! : 'createdAt']: q.sortDir },
        ...paginate(q),
        select: {
          id: true,
          runNumber: true,
          name: true,
          kind: true,
          status: true,
          environmentName: true,
          browser: true,
          total: true,
          completed: true,
          passed: true,
          failed: true,
          skipped: true,
          flaky: true,
          durationMs: true,
          failureCategory: true,
          triggerType: true,
          tags: true,
          createdAt: true,
          startedAt: true,
          finishedAt: true,
          currentTest: true,
          project: { select: { id: true, name: true, color: true, icon: true } },
          triggeredBy: { select: { id: true, name: true } },
          schedule: { select: { id: true, name: true } },
        },
      }),
      this.prisma.execution.count({ where }),
    ]);
    return { items, total, page: q.page, pageSize: q.pageSize };
  }

  async get(user: AuthUser, id: string) {
    await this.findAccessible(user, id);
    const ex = await this.prisma.execution.findUniqueOrThrow({
      where: { id },
      include: {
        project: { select: { id: true, name: true, color: true, icon: true } },
        triggeredBy: { select: { id: true, name: true } },
        schedule: { select: { id: true, name: true } },
        parent: { select: { id: true, runNumber: true, name: true } },
        children: {
          orderBy: { createdAt: 'asc' },
          select: { id: true, runNumber: true, name: true, kind: true, status: true, total: true, completed: true, passed: true, failed: true, skipped: true, durationMs: true, errorMessage: true, failureCategory: true },
        },
      },
    });
    const lastSeq = await this.prisma.executionLog.findFirst({ where: { executionId: id }, orderBy: { seq: 'desc' }, select: { seq: true } });
    return { ...ex, lastLogSeq: lastSeq?.seq ?? 0 };
  }

  async items(user: AuthUser, id: string, status?: string) {
    await this.findAccessible(user, id);
    return this.prisma.executionItem.findMany({
      where: { executionId: id, ...(status === 'failed' ? { status: { in: ['FAILED', 'TIMEOUT', 'ERROR'] } } : status ? { status: status as ExecutionStatus } : {}) },
      orderBy: { order: 'asc' },
      include: {
        attempts: { orderBy: { attempt: 'asc' } },
        assertions: true,
        artifacts: { select: { id: true, type: true, name: true, contentType: true, size: true, attempt: true } },
      },
    });
  }

  async logs(user: AuthUser, id: string, afterSeq = 0, limit = 2000) {
    await this.findAccessible(user, id);
    return this.prisma.executionLog.findMany({
      where: { executionId: id, seq: { gt: afterSeq } },
      orderBy: { seq: 'asc' },
      take: Math.min(limit, 5000),
      select: { seq: true, ts: true, level: true, stream: true, message: true },
    });
  }

  async *logText(user: AuthUser, id: string) {
    await this.findAccessible(user, id);
    let after = 0;
    for (;;) {
      const batch = await this.prisma.executionLog.findMany({ where: { executionId: id, seq: { gt: after } }, orderBy: { seq: 'asc' }, take: 5000 });
      if (!batch.length) return;
      yield batch.map((l) => `${l.ts.toISOString()} [${l.level.toUpperCase()}] ${l.message}`).join('\n') + '\n';
      after = batch[batch.length - 1]!.seq;
    }
  }

  /** Which code ran: file versions at the pinned repository revision, or the pinned collection version. */
  async source(user: AuthUser, id: string) {
    const ex = await this.findAccessible(user, id);
    if (ex.kind === 'PLAYWRIGHT' && ex.repositoryId && ex.repoRevision != null) {
      const files = await this.prisma.testFile.findMany({
        where: { repositoryId: ex.repositoryId, isDirectory: false, OR: [{ deletedAtRevision: null }, { deletedAtRevision: { gt: ex.repoRevision } }] },
        select: { id: true, versions: { where: { repoRevision: { lte: ex.repoRevision } }, orderBy: { version: 'desc' }, take: 1 } },
      });
      return {
        kind: 'PLAYWRIGHT',
        repositoryId: ex.repositoryId,
        revision: ex.repoRevision,
        files: files.filter((f) => f.versions[0]).map((f) => ({ fileId: f.id, path: f.versions[0]!.path, version: f.versions[0]!.version, sha256: f.versions[0]!.sha256 })),
      };
    }
    if (ex.kind === 'POSTMAN' && ex.collectionVersionId) {
      const v = await this.prisma.postmanCollectionVersion.findUnique({ where: { id: ex.collectionVersionId }, include: { collection: { select: { name: true } } } });
      return { kind: 'POSTMAN', collectionId: ex.collectionId, collectionName: v?.collection.name, version: v?.version, sha256: v?.sha256 };
    }
    return { kind: ex.kind };
  }

  async cancel(user: AuthUser, id: string) {
    const ex = await this.findAccessible(user, id, 'executions:run');
    if (isTerminal(ex.status)) throw new ConflictException(`Execution already ${ex.status.toLowerCase()}`);
    await this.prisma.execution.update({ where: { id }, data: { cancelRequested: true } });
    await this.prisma.execution.updateMany({ where: { parentId: id, status: { in: ['PENDING', 'QUEUED'] } }, data: { cancelRequested: true } });
    const removed = ex.status === 'PENDING' || ex.status === 'QUEUED' ? await this.queues.removeQueued(id, ex.kind) : false;
    if (removed || ex.status === 'PENDING') {
      // Never started: finish it here.
      const now = new Date();
      await this.prisma.execution.updateMany({
        where: { OR: [{ id }, { parentId: id }], status: { in: ['PENDING', 'QUEUED'] } },
        data: { status: 'CANCELLED', failureCategory: 'CANCELLED', errorMessage: `Cancelled by ${user.name} before start`, finishedAt: now },
      });
      await this.redis.publish(CHANNELS.executionEvents, JSON.stringify({ type: 'status', executionId: id, parentId: ex.parentId, status: 'CANCELLED', finished: true }));
    } else {
      // Running (or picked up right now): the worker that owns it stops the sandbox and finalises.
      await this.redis.publish(CHANNELS.cancel, JSON.stringify({ executionId: id }));
    }
    await this.audit.log(user, 'execution.cancelled', 'Execution', id, { projectId: ex.projectId, metadata: { runNumber: ex.runNumber } });
    return { ok: true, status: removed ? 'CANCELLED' : 'CANCELLING' };
  }

  /** Reruns with the same pinned code version and configuration. `onlyFailed` narrows to failed tests/requests/steps. */
  async rerun(user: AuthUser, id: string, onlyFailed: boolean) {
    const ex = await this.findAccessible(user, id, 'executions:run');
    if (ex.kind === 'K6') throw new BadRequestException('Start a new performance run from the performance test to validate its current limits');
    const perms = await this.access.projectPermissions(user, ex.projectId);
    if (!isTerminal(ex.status)) throw new ConflictException('Execution is still running');
    await this.environment(user, ex.projectId, ex.environmentId, true, perms);
    const created = await this.cloneExecution(ex, onlyFailed, { type: 'RERUN', rerunOfId: ex.id, userId: user.id });
    await this.enqueue(created);
    await this.audit.log(user, onlyFailed ? 'execution.rerun_failed' : 'execution.rerun', 'Execution', created.id, {
      projectId: ex.projectId,
      metadata: { of: ex.runNumber },
    });
    return created;
  }

  private async cloneExecution(ex: Execution, onlyFailed: boolean, trigger: Trigger, parentId?: string): Promise<Execution> {
    const base = {
      projectId: ex.projectId,
      kind: ex.kind,
      triggerType: parentId ? ('SUITE' as const) : trigger.type,
      triggeredById: trigger.userId,
      rerunOfId: ex.id,
      environmentId: ex.environmentId,
      environmentName: ex.environmentName,
      browser: ex.browser,
      config: json(ex.config),
      repositoryId: ex.repositoryId,
      repoRevision: ex.repoRevision,
      collectionId: ex.collectionId,
      collectionVersionId: ex.collectionVersionId,
      suiteId: ex.suiteId,
      suiteVersion: ex.suiteVersion,
      suiteItemId: ex.suiteItemId,
      tags: ex.tags,
      parentId,
      status: (parentId ? 'PENDING' : 'PENDING') as ExecutionStatus,
    };
    const failedStatuses: ExecutionStatus[] = ['FAILED', 'TIMEOUT', 'ERROR', 'CANCELLED'];

    if (ex.kind === 'SUITE') {
      const plan = ex.plan as unknown as SuitePlan;
      const children = await this.prisma.execution.findMany({ where: { parentId: ex.id }, orderBy: { createdAt: 'asc' } });
      const picked = onlyFailed ? children.filter((c) => failedStatuses.includes(c.status) || c.status === 'SKIPPED') : children;
      if (!picked.length) throw new BadRequestException('No failed steps to rerun');
      const parent = await this.prisma.execution.create({
        data: { ...base, name: `${ex.name}${onlyFailed ? ' (failed steps)' : ''}`, total: picked.length, plan: {} },
      });
      const map = new Map<string, string>();
      for (const c of picked) {
        const failedOnly = onlyFailed && failedStatuses.includes(c.status) && c.status !== 'CANCELLED';
        const clone = await this.cloneExecution(c, failedOnly && (await this.hasFailedItems(c.id)), trigger, parent.id);
        map.set(c.id, clone.id);
      }
      const newPlan: SuitePlan = {
        ...plan,
        children: plan.children
          .filter((c) => map.has(c.executionId))
          .map((c) => ({ executionId: map.get(c.executionId)!, dependsOn: c.dependsOn && map.has(c.dependsOn) ? map.get(c.dependsOn) : undefined })),
      };
      return this.prisma.execution.update({ where: { id: parent.id }, data: { plan: json(newPlan) } });
    }

    let plan = ex.plan as unknown as PlaywrightPlan | PostmanPlan;
    let name = ex.name;
    if (onlyFailed) {
      const failed = await this.prisma.executionItem.findMany({ where: { executionId: ex.id, status: { in: failedStatuses } } });
      if (!failed.length) throw new BadRequestException('No failed tests to rerun');
      if (plan.type === 'playwright') {
        const locs = [...new Set(failed.filter((f) => f.file && f.line).map((f) => location(f.file!, f.line!)))];
        plan = { ...plan, locations: locs.length ? locs : [...new Set(failed.filter((f) => f.file).map((f) => fileFilter(f.file!)))], grep: undefined, testCases: [] };
      } else {
        plan = { ...plan, itemIds: [...new Set(failed.map((f) => f.requestItemId!).filter(Boolean))], dependencyWarnings: [] };
      }
      name = `${ex.name} (failed only)`;
    }
    return this.prisma.execution.create({ data: { ...base, name, plan: json(plan) } });
  }

  private async hasFailedItems(id: string) {
    return (await this.prisma.executionItem.count({ where: { executionId: id, status: { in: ['FAILED', 'TIMEOUT', 'ERROR'] } } })) > 0;
  }

  async active(user: AuthUser, projectId?: string) {
    const where: Prisma.ExecutionWhereInput = {
      ...(await this.access.projectFilter(user, projectId)),
      parentId: null,
      status: { in: ['PENDING', 'QUEUED', 'PREPARING', 'RUNNING'] },
    };
    return this.prisma.execution.findMany({
      where,
      orderBy: { createdAt: 'asc' },
      include: { project: { select: { id: true, name: true, color: true } }, triggeredBy: { select: { id: true, name: true } } },
    });
  }
}
