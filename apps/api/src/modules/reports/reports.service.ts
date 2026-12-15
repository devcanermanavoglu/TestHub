import { Inject, Injectable } from '@nestjs/common';
import type { StorageDriver } from '@testhub/shared-config';
import { PrismaService } from '../../common/infra/prisma.service';
import { STORAGE } from '../../common/constants';
import { ExecutionsService } from '../executions/executions.service';
import type { AuthUser } from '../../common/types';
import type { Report, ReportItem } from './report-formatters';

const MAX_EMBED = 1.5 * 1024 * 1024;

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly executions: ExecutionsService,
    @Inject(STORAGE) private readonly storage: StorageDriver,
  ) {}

  async build(user: AuthUser, id: string, opts: { embedScreenshots?: boolean; onlyFailed?: boolean } = {}): Promise<Report> {
    await this.executions.findAccessible(user, id);
    const ex = await this.prisma.execution.findUniqueOrThrow({
      where: { id },
      include: { project: { select: { name: true } }, triggeredBy: { select: { name: true } }, children: { select: { id: true, name: true }, orderBy: { createdAt: 'asc' } } },
    });
    const ids = ex.kind === 'SUITE' ? ex.children.map((c) => c.id) : [ex.id];
    const stepName = new Map(ex.children.map((c) => [c.id, c.name]));
    const rows = await this.prisma.executionItem.findMany({
      where: { executionId: { in: ids }, ...(opts.onlyFailed ? { status: { in: ['FAILED', 'TIMEOUT', 'ERROR'] } } : {}) },
      orderBy: [{ createdAt: 'asc' }, { order: 'asc' }],
      include: { assertions: true, artifacts: { where: { type: 'screenshot' } } },
    });
    let embedded = 0;
    const items: ReportItem[] = [];
    for (const r of rows) {
      const d = r.details as { request?: { method: string; url: string }; response?: { code: number; responseTime: number } };
      const screenshots: ReportItem['screenshots'] = [];
      for (const a of r.artifacts) {
        let dataUri: string | undefined;
        if (opts.embedScreenshots && a.size <= MAX_EMBED && embedded < 40) {
          dataUri = `data:${a.contentType};base64,${(await this.storage.get(a.storageKey)).toString('base64')}`;
          embedded++;
        }
        screenshots.push({ id: a.id, name: a.name, dataUri });
      }
      items.push({
        step: ex.kind === 'SUITE' ? (stepName.get(r.executionId) ?? null) : null,
        name: r.name,
        titlePath: r.titlePath,
        kind: r.kind,
        status: r.status,
        durationMs: r.durationMs,
        retries: r.retries,
        isFlaky: r.isFlaky,
        projectName: r.projectName,
        file: r.file,
        line: r.line,
        errorMessage: r.errorMessage,
        errorStack: r.errorStack,
        assertions: r.assertions.map((a) => ({ name: a.name, passed: a.passed, skipped: a.skipped, message: a.message })),
        screenshots,
        request: d.request ? { method: d.request.method, url: d.request.url, status: d.response?.code, responseTime: d.response?.responseTime } : null,
      });
    }
    const all = opts.onlyFailed ? await this.prisma.executionItem.findMany({ where: { executionId: { in: ids } }, select: { status: true, isFlaky: true } }) : rows;
    const count = (...st: string[]) => all.filter((i) => st.includes(i.status)).length;
    const total = all.length;
    const passed = count('PASSED');
    return {
      id: ex.id,
      runNumber: ex.runNumber,
      name: ex.name,
      project: ex.project.name,
      kind: ex.kind,
      status: ex.status,
      environment: ex.environmentName,
      browser: ex.browser,
      executedBy: ex.triggeredBy?.name ?? null,
      startedAt: ex.startedAt,
      finishedAt: ex.finishedAt,
      durationMs: ex.durationMs,
      failureCategory: ex.failureCategory,
      errorMessage: ex.errorMessage,
      summary: {
        total,
        passed,
        failed: count('FAILED', 'TIMEOUT', 'ERROR'),
        skipped: count('SKIPPED'),
        cancelled: count('CANCELLED'),
        flaky: all.filter((i) => i.isFlaky).length,
        successRate: total ? Math.round((passed / total) * 1000) / 10 : 0,
      },
      items,
    };
  }

  /** Test-by-test comparison of two executions (e.g. against the previous run). */
  async compare(user: AuthUser, aId: string, bId: string) {
    const [a, b] = await Promise.all([this.build(user, aId), this.build(user, bId)]);
    const key = (i: ReportItem) => `${i.step ?? ''}|${i.titlePath.join('›')}|${i.projectName ?? ''}`;
    const ma = new Map(a.items.map((i) => [key(i), i]));
    const mb = new Map(b.items.map((i) => [key(i), i]));
    const keys = [...new Set([...ma.keys(), ...mb.keys()])];
    const ok = (s?: string) => s === 'PASSED';
    const rows = keys.map((k) => {
      const x = ma.get(k);
      const y = mb.get(k);
      const change = !x ? 'added' : !y ? 'removed' : ok(x.status) && !ok(y.status) ? 'regressed' : !ok(x.status) && ok(y.status) ? 'fixed' : x.status === y.status ? 'unchanged' : 'changed';
      return { key: k, name: (y ?? x)!.titlePath.join(' › ') || (y ?? x)!.name, step: (y ?? x)!.step, browser: (y ?? x)!.projectName, a: x ? { status: x.status, durationMs: x.durationMs } : null, b: y ? { status: y.status, durationMs: y.durationMs } : null, change };
    });
    const strip = (r: Report) => ({ ...r, items: undefined });
    return { a: strip(a), b: strip(b), rows, counts: rows.reduce<Record<string, number>>((acc, r) => ({ ...acc, [r.change]: (acc[r.change] ?? 0) + 1 }), {}) };
  }

  async previousOf(user: AuthUser, id: string) {
    const ex = await this.executions.findAccessible(user, id);
    const prev = await this.prisma.execution.findFirst({
      where: {
        projectId: ex.projectId,
        parentId: null,
        id: { not: id },
        createdAt: { lt: ex.createdAt },
        status: { in: ['PASSED', 'FAILED', 'ERROR', 'TIMEOUT'] },
        ...(ex.suiteId ? { suiteId: ex.suiteId } : ex.repositoryId ? { repositoryId: ex.repositoryId, name: ex.name } : ex.collectionId ? { collectionId: ex.collectionId, name: ex.name } : { name: ex.name }),
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, runNumber: true },
    });
    return prev;
  }
}
