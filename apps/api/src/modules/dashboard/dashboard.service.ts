import { Injectable } from '@nestjs/common';
import { Prisma } from '@testhub/database';
import { PrismaService } from '../../common/infra/prisma.service';
import { AccessService } from '../../common/infra/access.service';
import { config } from '../../common/infra/config';
import { scope, Range } from '../analytics/analytics.service';
import type { AuthUser } from '../../common/types';

const num = (v: unknown) => (v == null ? 0 : Number(v));

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
  ) {}

  private async countApiRequests(projectWhere: { projectId?: string | { in: string[] } }) {
    const cols = await this.prisma.postmanCollection.findMany({ where: { deletedAt: null, ...projectWhere }, select: { currentVersionId: true } });
    return this.prisma.postmanRequest.count({ where: { isFolder: false, versionId: { in: cols.map((c) => c.currentVersionId!).filter(Boolean) } } });
  }

  async summary(user: AuthUser, r: Range) {
    const projectWhere = await this.access.projectFilter(user, r.projectId);
    const ids = await this.access.accessibleProjectIds(user);
    const w = await scope(this.access, user, r);
    const last7 = await scope(this.access, user, { ...r, from: new Date(Date.now() - 7 * 86400_000), to: new Date() });
    const last30 = await scope(this.access, user, { ...r, from: new Date(Date.now() - 30 * 86400_000), to: new Date() });
    const q = <T>(sql: Prisma.Sql) => this.prisma.$queryRaw<T[]>(sql);

    const [projects, testCases, requests, items, active, avg, daily7, daily30, typeSplit, mostFailed, slowest, perProject] = await Promise.all([
      this.prisma.project.count({ where: { deletedAt: null, ...(r.projectId ? { id: r.projectId } : ids ? { id: { in: ids } } : {}) } }),
      this.prisma.testCase.count({ where: { deletedAt: null, repository: { deletedAt: null, ...projectWhere } } }),
      this.countApiRequests(projectWhere),
      q<{ passed: bigint; failed: bigint; skipped: bigint; total: bigint }>(Prisma.sql`
        SELECT count(*) FILTER (WHERE i.status = 'PASSED') AS passed, count(*) FILTER (WHERE i.status IN ('FAILED','TIMEOUT','ERROR')) AS failed,
          count(*) FILTER (WHERE i.status IN ('SKIPPED','CANCELLED')) AS skipped, count(*) AS total
        FROM "ExecutionItem" i JOIN "Execution" e ON e.id = i."executionId" WHERE ${w}`),
      this.prisma.execution.groupBy({
        by: ['status'],
        where: { ...projectWhere, parentId: null, status: { in: ['PENDING', 'QUEUED', 'PREPARING', 'RUNNING'] } },
        _count: true,
      }),
      q<{ avg: number }>(Prisma.sql`SELECT avg(e."durationMs")::float AS avg FROM "Execution" e WHERE ${w} AND e."parentId" IS NULL AND e."durationMs" IS NOT NULL`),
      q<{ day: Date; passed: bigint; total: bigint }>(Prisma.sql`
        SELECT d.day, count(e.id) FILTER (WHERE e.status = 'PASSED') AS passed, count(e.id) AS total
        FROM generate_series(date_trunc('day', now()) - interval '6 days', date_trunc('day', now()), interval '1 day') AS d(day)
        LEFT JOIN "Execution" e ON date_trunc('day', e."createdAt") = d.day AND e."parentId" IS NULL AND e.status IN ('PASSED','FAILED','ERROR','TIMEOUT') AND ${last7}
        GROUP BY d.day ORDER BY d.day`),
      q<{ day: Date; total: bigint; failed: bigint }>(Prisma.sql`
        SELECT d.day, count(e.id) AS total, count(e.id) FILTER (WHERE e.status IN ('FAILED','ERROR','TIMEOUT')) AS failed
        FROM generate_series(date_trunc('day', now()) - interval '29 days', date_trunc('day', now()), interval '1 day') AS d(day)
        LEFT JOIN "Execution" e ON date_trunc('day', e."createdAt") = d.day AND e."parentId" IS NULL AND ${last30}
        GROUP BY d.day ORDER BY d.day`),
      q<{ kind: string; n: bigint }>(Prisma.sql`
        SELECT i.kind::text AS kind, count(*) AS n FROM "ExecutionItem" i JOIN "Execution" e ON e.id = i."executionId" WHERE ${w} GROUP BY 1`),
      q<{ name: string; kind: string; failures: bigint; runs: bigint }>(Prisma.sql`
        SELECT max(i.name) AS name, max(i.kind::text) AS kind, count(*) FILTER (WHERE i.status IN ('FAILED','TIMEOUT','ERROR')) AS failures, count(*) AS runs
        FROM "ExecutionItem" i JOIN "Execution" e ON e.id = i."executionId" WHERE ${w}
        GROUP BY coalesce(i."testCaseId"::text, i."requestItemId", i.name)
        HAVING count(*) FILTER (WHERE i.status IN ('FAILED','TIMEOUT','ERROR')) > 0 ORDER BY 3 DESC LIMIT 5`),
      q<{ name: string; kind: string; avg: number }>(Prisma.sql`
        SELECT max(i.name) AS name, max(i.kind::text) AS kind, avg(i."durationMs")::float AS avg
        FROM "ExecutionItem" i JOIN "Execution" e ON e.id = i."executionId" WHERE ${w}
        GROUP BY coalesce(i."testCaseId"::text, i."requestItemId", i.name) ORDER BY 3 DESC LIMIT 5`),
      q<{ id: string; name: string; color: string; passed: bigint; total: bigint }>(Prisma.sql`
        SELECT p.id, p.name, p.color, count(e.id) FILTER (WHERE e.status = 'PASSED') AS passed, count(e.id) AS total
        FROM "Execution" e JOIN "Project" p ON p.id = e."projectId"
        WHERE ${w} AND e."parentId" IS NULL AND e.status IN ('PASSED','FAILED','ERROR','TIMEOUT') GROUP BY 1, 2, 3 ORDER BY 2`),
    ]);
    const it = items[0];
    const rate = (p: unknown, t: unknown) => (num(t) ? Math.round((num(p) / num(t)) * 1000) / 10 : null);
    const activeCount = (...s: string[]) => active.filter((a) => s.includes(a.status)).reduce((x, a) => x + a._count, 0);

    const [recent, running, queued, upcoming, activity, workers] = await Promise.all([
      this.prisma.execution.findMany({
        where: { ...projectWhere, parentId: null, status: { in: ['PASSED', 'FAILED', 'ERROR', 'TIMEOUT', 'CANCELLED', 'SKIPPED'] } },
        orderBy: { finishedAt: 'desc' },
        take: 8,
        select: { id: true, runNumber: true, name: true, kind: true, status: true, passed: true, failed: true, durationMs: true, finishedAt: true, environmentName: true, project: { select: { name: true, color: true } }, triggeredBy: { select: { name: true } } },
      }),
      this.prisma.execution.findMany({
        where: { ...projectWhere, parentId: null, status: { in: ['PREPARING', 'RUNNING'] } },
        orderBy: { startedAt: 'asc' },
        take: 10,
        select: { id: true, runNumber: true, name: true, kind: true, status: true, total: true, completed: true, passed: true, failed: true, startedAt: true, currentTest: true, project: { select: { name: true, color: true } } },
      }),
      this.prisma.execution.findMany({
        where: { ...projectWhere, parentId: null, status: { in: ['PENDING', 'QUEUED'] } },
        orderBy: { createdAt: 'asc' },
        take: 10,
        select: { id: true, runNumber: true, name: true, kind: true, status: true, createdAt: true, project: { select: { name: true, color: true } }, triggeredBy: { select: { name: true } } },
      }),
      this.prisma.schedule.findMany({
        where: { ...projectWhere, deletedAt: null, isActive: true, nextRunAt: { not: null } },
        orderBy: { nextRunAt: 'asc' },
        take: 6,
        select: { id: true, name: true, cron: true, timezone: true, nextRunAt: true, project: { select: { name: true, color: true } } },
      }),
      this.prisma.auditLog.findMany({
        where: ids ? { OR: [{ projectId: { in: ids } }, { userId: user.id }] } : {},
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: { id: true, action: true, entityType: true, metadata: true, createdAt: true, user: { select: { name: true } } },
      }),
      this.prisma.worker.findMany({ orderBy: { lastHeartbeatAt: 'desc' }, take: 10 }),
    ]);

    const cutoff = Date.now() - config.WORKER_OFFLINE_AFTER_SEC * 1000;
    return {
      stats: {
        projects,
        testCases: testCases + requests,
        uiTestCases: testCases,
        apiRequests: requests,
        passed: num(it?.passed),
        failed: num(it?.failed),
        skipped: num(it?.skipped),
        running: activeCount('PREPARING', 'RUNNING'),
        queued: activeCount('PENDING', 'QUEUED'),
        successRate: rate(it?.passed, it?.total),
        avgDurationMs: Math.round(num(avg[0]?.avg)),
      },
      charts: {
        successRate7d: daily7.map((d) => ({ day: d.day, rate: rate(d.passed, d.total), total: num(d.total) })),
        executions30d: daily30.map((d) => ({ day: d.day, total: num(d.total), failed: num(d.failed) })),
        statusDistribution: { passed: num(it?.passed), failed: num(it?.failed), skipped: num(it?.skipped) },
        typeDistribution: { ui: num(typeSplit.find((t) => t.kind === 'PLAYWRIGHT')?.n), api: num(typeSplit.find((t) => t.kind === 'POSTMAN')?.n) },
        mostFailed: mostFailed.map((m) => ({ ...m, failures: num(m.failures), runs: num(m.runs) })),
        slowest: slowest.map((s) => ({ ...s, avg: Math.round(s.avg) })),
        projects: perProject.map((p) => ({ id: p.id, name: p.name, color: p.color, rate: rate(p.passed, p.total), total: num(p.total) })),
      },
      widgets: {
        recent,
        running,
        queued,
        upcoming,
        activity,
        workers: workers.map((w) => ({ ...w, online: w.lastHeartbeatAt.getTime() > cutoff })),
      },
    };
  }
}
