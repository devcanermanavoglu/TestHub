import { Injectable } from '@nestjs/common';
import { Prisma } from '@testhub/database';
import { PrismaService } from '../../common/infra/prisma.service';
import { AccessService } from '../../common/infra/access.service';
import type { AuthUser } from '../../common/types';

export interface Range {
  projectId?: string;
  from: Date;
  to: Date;
}

const num = (v: unknown) => (v == null ? 0 : Number(v));

/** Builds a SQL predicate on Execution alias "e" limited to accessible projects and the date range. */
export async function scope(access: AccessService, user: AuthUser, r: Range) {
  const ids = await access.accessibleProjectIds(user);
  if (r.projectId && ids && !ids.includes(r.projectId)) return Prisma.sql`FALSE`;
  const project = r.projectId
    ? Prisma.sql`e."projectId" = ${r.projectId}::uuid`
    : ids
      ? ids.length
        ? Prisma.sql`e."projectId" IN (${Prisma.join(ids.map((i) => Prisma.sql`${i}::uuid`))})`
        : Prisma.sql`FALSE`
      : Prisma.sql`TRUE`;
  return Prisma.sql`${project} AND e."createdAt" >= ${r.from} AND e."createdAt" <= ${r.to}`;
}

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
  ) {}

  async overview(user: AuthUser, r: Range) {
    const w = await scope(this.access, user, r);
    const q = <T>(sql: Prisma.Sql) => this.prisma.$queryRaw<T[]>(sql);

    const [trend, durations, flaky, flakyHistory, mostFailed, slowest, browsers, envs, projects, apiTrend, totals] = await Promise.all([
      // Item-level pass / fail rate per day (leaf executions only).
      q<{ day: Date; passed: bigint; failed: bigint; skipped: bigint; total: bigint }>(Prisma.sql`
        SELECT date_trunc('day', i."createdAt") AS day,
          count(*) FILTER (WHERE i.status = 'PASSED') AS passed,
          count(*) FILTER (WHERE i.status IN ('FAILED','TIMEOUT','ERROR')) AS failed,
          count(*) FILTER (WHERE i.status IN ('SKIPPED','CANCELLED')) AS skipped,
          count(*) AS total
        FROM "ExecutionItem" i JOIN "Execution" e ON e.id = i."executionId"
        WHERE ${w} GROUP BY 1 ORDER BY 1`),
      q<{ day: Date; avg: number; runs: bigint }>(Prisma.sql`
        SELECT date_trunc('day', e."createdAt") AS day, avg(e."durationMs")::float AS avg, count(*) AS runs
        FROM "Execution" e WHERE ${w} AND e."parentId" IS NULL AND e."durationMs" IS NOT NULL GROUP BY 1 ORDER BY 1`),
      // Flaky within a run: failed first, passed on retry of the same code version.
      q<{ name: string; file: string | null; flaky: bigint; runs: bigint; testCaseId: string | null }>(Prisma.sql`
        SELECT max(i.name) AS name, max(i.file) AS file, i."testCaseId", count(*) FILTER (WHERE i."isFlaky") AS flaky, count(*) AS runs
        FROM "ExecutionItem" i JOIN "Execution" e ON e.id = i."executionId"
        WHERE ${w} AND i.kind = 'PLAYWRIGHT'
        GROUP BY i."testCaseId", coalesce(i."testCaseId"::text, i.file || i.name)
        HAVING count(*) FILTER (WHERE i."isFlaky") > 0 ORDER BY 4 DESC LIMIT 20`),
      // Flaky across runs: the SAME file version both passed and failed in different executions.
      q<{ name: string; file: string | null; passes: bigint; failures: bigint; versions: bigint }>(Prisma.sql`
        SELECT max(i.name) AS name, max(i.file) AS file,
          count(*) FILTER (WHERE i.status = 'PASSED') AS passes,
          count(*) FILTER (WHERE i.status IN ('FAILED','TIMEOUT')) AS failures,
          count(DISTINCT i."fileVersionId") AS versions
        FROM "ExecutionItem" i JOIN "Execution" e ON e.id = i."executionId"
        WHERE ${w} AND i."testCaseId" IS NOT NULL AND i."fileVersionId" IS NOT NULL
        GROUP BY i."testCaseId", i."fileVersionId", i."projectName"
        HAVING count(*) FILTER (WHERE i.status = 'PASSED') > 0 AND count(*) FILTER (WHERE i.status IN ('FAILED','TIMEOUT')) > 0
        ORDER BY 4 DESC LIMIT 20`),
      q<{ name: string; kind: string; failures: bigint; runs: bigint }>(Prisma.sql`
        SELECT max(i.name) AS name, max(i.kind::text) AS kind, count(*) FILTER (WHERE i.status IN ('FAILED','TIMEOUT','ERROR')) AS failures, count(*) AS runs
        FROM "ExecutionItem" i JOIN "Execution" e ON e.id = i."executionId"
        WHERE ${w} GROUP BY coalesce(i."testCaseId"::text, i."requestItemId", i.name)
        HAVING count(*) FILTER (WHERE i.status IN ('FAILED','TIMEOUT','ERROR')) > 0 ORDER BY 3 DESC LIMIT 10`),
      q<{ name: string; kind: string; avg: number; max: number; runs: bigint }>(Prisma.sql`
        SELECT max(i.name) AS name, max(i.kind::text) AS kind, avg(i."durationMs")::float AS avg, max(i."durationMs")::float AS max, count(*) AS runs
        FROM "ExecutionItem" i JOIN "Execution" e ON e.id = i."executionId"
        WHERE ${w} GROUP BY coalesce(i."testCaseId"::text, i."requestItemId", i.name) ORDER BY 3 DESC LIMIT 10`),
      q<{ browser: string; passed: bigint; total: bigint }>(Prisma.sql`
        SELECT coalesce(i."projectName", 'n/a') AS browser, count(*) FILTER (WHERE i.status = 'PASSED') AS passed, count(*) AS total
        FROM "ExecutionItem" i JOIN "Execution" e ON e.id = i."executionId"
        WHERE ${w} AND i.kind = 'PLAYWRIGHT' GROUP BY 1 ORDER BY 1`),
      q<{ env: string; passed: bigint; total: bigint }>(Prisma.sql`
        SELECT coalesce(e."environmentName", 'none') AS env, count(*) FILTER (WHERE e.status = 'PASSED') AS passed, count(*) AS total
        FROM "Execution" e WHERE ${w} AND e."parentId" IS NULL AND e.status IN ('PASSED','FAILED','ERROR','TIMEOUT') GROUP BY 1 ORDER BY 1`),
      q<{ project: string; color: string; passed: bigint; total: bigint }>(Prisma.sql`
        SELECT p.name AS project, p.color, count(*) FILTER (WHERE e.status = 'PASSED') AS passed, count(*) AS total
        FROM "Execution" e JOIN "Project" p ON p.id = e."projectId"
        WHERE ${w} AND e."parentId" IS NULL AND e.status IN ('PASSED','FAILED','ERROR','TIMEOUT') GROUP BY 1, 2 ORDER BY 1`),
      q<{ day: Date; avg: number; p95: number; requests: bigint }>(Prisma.sql`
        SELECT date_trunc('day', i."createdAt") AS day, avg(i."durationMs")::float AS avg,
          percentile_cont(0.95) WITHIN GROUP (ORDER BY i."durationMs")::float AS p95, count(*) AS requests
        FROM "ExecutionItem" i JOIN "Execution" e ON e.id = i."executionId"
        WHERE ${w} AND i.kind = 'POSTMAN' GROUP BY 1 ORDER BY 1`),
      q<{ executions: bigint; items: bigint; passed: bigint; avgDuration: number }>(Prisma.sql`
        SELECT count(DISTINCT e.id) FILTER (WHERE e."parentId" IS NULL) AS executions, count(i.id) AS items,
          count(i.id) FILTER (WHERE i.status = 'PASSED') AS passed,
          avg(e."durationMs") FILTER (WHERE e."parentId" IS NULL)::float AS "avgDuration"
        FROM "Execution" e LEFT JOIN "ExecutionItem" i ON i."executionId" = e.id WHERE ${w}`),
    ]);
    const rate = (p: unknown, t: unknown) => (num(t) ? Math.round((num(p) / num(t)) * 1000) / 10 : null);
    const t = totals[0];
    return {
      totals: { executions: num(t?.executions), tests: num(t?.items), passRate: rate(t?.passed, t?.items), avgDurationMs: Math.round(num(t?.avgDuration)) },
      trend: trend.map((d) => ({ day: d.day, passRate: rate(d.passed, d.total), failureRate: rate(d.failed, d.total), passed: num(d.passed), failed: num(d.failed), skipped: num(d.skipped) })),
      durations: durations.map((d) => ({ day: d.day, avgMs: Math.round(d.avg), runs: num(d.runs) })),
      flaky: flaky.map((f) => ({ ...f, flaky: num(f.flaky), runs: num(f.runs) })),
      flakyAcrossRuns: flakyHistory.map((f) => ({ ...f, passes: num(f.passes), failures: num(f.failures), versions: num(f.versions) })),
      mostFailed: mostFailed.map((m) => ({ ...m, failures: num(m.failures), runs: num(m.runs) })),
      slowest: slowest.map((s) => ({ ...s, avg: Math.round(s.avg), max: Math.round(s.max), runs: num(s.runs) })),
      browsers: browsers.map((b) => ({ browser: b.browser, passRate: rate(b.passed, b.total), total: num(b.total) })),
      environments: envs.map((b) => ({ environment: b.env, passRate: rate(b.passed, b.total), total: num(b.total) })),
      projects: projects.map((b) => ({ project: b.project, color: b.color, passRate: rate(b.passed, b.total), total: num(b.total) })),
      apiResponseTimes: apiTrend.map((a) => ({ day: a.day, avgMs: Math.round(a.avg), p95Ms: Math.round(a.p95), requests: num(a.requests) })),
    };
  }
}
