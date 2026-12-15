import { writeFile, access } from 'node:fs/promises';
import { createHmac } from 'node:crypto';
import { join } from 'node:path';
import { maskDeep, maskSecrets, PlaywrightPlan, type ExecutionStatus } from '@testhub/shared-types';
import { Prisma } from '@testhub/database';
import { prisma } from '../context';
import { runSandbox, InfrastructureError } from '../runner-client';
import { createWorkspace, materializeRepository, readWorkspaceJson } from '../workspace';
import { EVENT_PREFIX } from '../progress';
import { saveArtifact } from './artifacts';
import { playwrightOptions, wrapperConfig } from './playwright-config';
import type { RunContext, RunOutcome } from './types';
import { sandboxEnv } from './sandbox-env';

interface PwError {
  message: string;
  stack?: string;
  snippet?: string;
  location?: { file: string; line: number; column: number };
}
interface PwStep {
  title: string;
  category: string;
  duration: number;
  error?: string;
  steps: PwStep[];
}
interface PwTest {
  id: string;
  file: string;
  line: number;
  column: number;
  titlePath: string[];
  projectName: string;
  tags: string[];
  outcome: 'expected' | 'unexpected' | 'flaky' | 'skipped';
  results: {
    retry: number;
    status: 'passed' | 'failed' | 'timedOut' | 'skipped' | 'interrupted';
    duration: number;
    startTime: string;
    errors: PwError[];
    attachments: { name: string; contentType: string; path: string }[];
    steps: PwStep[];
    stdout: string;
    stderr: string;
  }[];
}
interface PwResults {
  status: string;
  errors: PwError[];
  tests: PwTest[];
}

export const BROWSERS_FOR = (b: string) => (b === 'all' ? ['chromium', 'firefox', 'webkit'] : [b]);

const RESULT_STATUS: Record<string, ExecutionStatus> = {
  passed: 'PASSED',
  failed: 'FAILED',
  timedOut: 'TIMEOUT',
  skipped: 'SKIPPED',
  interrupted: 'CANCELLED',
};

function itemStatus(t: PwTest): ExecutionStatus {
  const last = t.results[t.results.length - 1];
  if (t.outcome === 'skipped') return 'SKIPPED';
  if (t.outcome === 'expected' || t.outcome === 'flaky') return 'PASSED';
  return RESULT_STATUS[last?.status ?? 'failed'] ?? 'FAILED';
}

/** expect() steps become assertion results. */
function assertions(steps: PwStep[]): { name: string; passed: boolean; message: string | null }[] {
  return steps.flatMap((s) => [
    ...(s.category === 'expect' ? [{ name: s.title, passed: !s.error, message: s.error ?? null }] : []),
    ...assertions(s.steps ?? []),
  ]);
}

/** Prepares a workspace for a repository revision, writes TestHub's wrapper config + options. */
export async function preparePlaywrightWorkspace(runId: string, repositoryId: string, revision: number, options: string) {
  const dir = await createWorkspace(runId);
  const files = await materializeRepository(repositoryId, revision, dir);
  const hasUserConfig = await access(join(dir, 'playwright.config.ts'))
    .then(() => true)
    .catch(() => access(join(dir, 'playwright.config.js')).then(() => true, () => false));
  await writeFile(join(dir, 'testhub.config.ts'), wrapperConfig(hasUserConfig));
  await writeFile(join(dir, '.testhub/options.json'), options);
  return { dir, files };
}

export async function runPlaywright(ctx: RunContext): Promise<RunOutcome> {
  const { execution: ex, config: c, sink } = ctx;
  const plan = ex.plan as unknown as PlaywrightPlan;
  const runId = ex.id;
  const browsers = BROWSERS_FOR(c.browser);
  const env = sandboxEnv(ctx.vars);
  const baseURL = c.baseUrl || ctx.vars.BASE_URL || undefined;
  let proxy: Parameters<typeof playwrightOptions>[0]['proxy'] = env.HTTP_PROXY
    ? { server: env.HTTP_PROXY, bypass: env.NO_PROXY ?? '' }
    : undefined;
  const token = process.env.RECORDER_SERVICE_TOKEN;
  const sandboxProxy = process.env.SANDBOX_EGRESS_PROXY;
  if (token && sandboxProxy) {
    const scoped = new URL(sandboxProxy);
    if (scoped.hostname === 'egress-proxy' && scoped.port === '3128') {
      const project = await prisma.project.findUniqueOrThrow({ where: { id: ex.projectId }, select: { allowedHosts: true } });
      const hosts = project.allowedHosts.filter((host) => host.length <= 253).map((host) => host.toLowerCase());
      if (hosts.length) {
        const expires = Date.now() + c.executionTimeoutMs + 60_000;
        const payload = Buffer.from(JSON.stringify({ expires, hosts })).toString('base64url');
        const signature = createHmac('sha256', token).update(`playwright-egress:${payload}`).digest('hex');
        const password = `${payload}.${signature}`;
        ctx.secrets.push(password);
        scoped.port = '3129';
        proxy = { server: scoped.origin, bypass: env.NO_PROXY ?? '', username: 'testhub-playwright', password };
      }
    }
  }

  sink.system(`Preparing workspace — repository revision ${plan.repoRevision}`);
  const { files } = await preparePlaywrightWorkspace(
    runId,
    plan.repositoryId,
    plan.repoRevision,
    playwrightOptions({
      browsers,
      retries: c.retries,
      workers: c.mode === 'sequential' ? 1 : c.workers,
      fullyParallel: c.mode === 'parallel',
      timeout: c.timeoutMs,
      globalTimeout: c.executionTimeoutMs,
      headless: c.headless,
      screenshot: c.screenshot,
      video: c.video,
      trace: c.trace,
      baseURL,
      proxy,
    }),
  );
  sink.system(`Materialized ${files.length} files. Browsers: ${browsers.join(', ')} · ${c.headless ? 'headless' : 'headed (Xvfb)'} · workers ${c.mode === 'sequential' ? 1 : c.workers} · retries ${c.retries}`);

  const pwArgs = ['node', '/opt/runner/node_modules/@playwright/test/cli.js', 'test', '-c', 'testhub.config.ts', ...plan.locations];
  if (plan.grep) pwArgs.push('--grep', plan.grep);
  const command = c.headless ? pwArgs : ['/bin/sh', '/opt/runner/with-xvfb.sh', ...pwArgs];
  sink.system(`$ playwright ${pwArgs.slice(2).join(' ')}`);

  await prisma.execution.update({ where: { id: ex.id }, data: { status: 'RUNNING' } });
  const exit = await runSandbox({
    runId,
    image: 'playwright',
    command,
    env,
    timeoutSec: Math.ceil(c.executionTimeoutMs / 1000) + 60,
    onLine: (line, stream) => {
      if (line.startsWith(EVENT_PREFIX)) {
        try {
          ctx.progress.onEvent(JSON.parse(line.slice(EVENT_PREFIX.length)));
        } catch {
          /* malformed event from untrusted code: ignore */
        }
        return;
      }
      sink.write(line, stream);
    },
  });
  await ctx.progress.flush();

  const results = await readWorkspaceJson<PwResults>(runId, '.testhub/results.json');
  if (ctx.cancelled() || exit.killed) {
    if (results) await persistResults(ctx, results, files);
    return { status: 'CANCELLED', category: 'CANCELLED', message: 'Cancelled by user' };
  }
  if (exit.timedOut) {
    if (results) await persistResults(ctx, results, files);
    return { status: 'TIMEOUT', category: 'TIMEOUT', message: `Execution exceeded ${c.executionTimeoutMs / 1000}s` };
  }
  if (!results) {
    if (exit.code === 137) throw new InfrastructureError('Sandbox was killed (out of memory?) before writing results');
    throw new InfrastructureError(`Runner exited with code ${exit.code} without producing results`);
  }
  await persistResults(ctx, results, files);

  if (results.errors.length && results.tests.length === 0) {
    return { status: 'ERROR', category: 'TEST_CODE', message: maskSecrets(results.errors.map((e) => e.message).join('\n').slice(0, 4000), ctx.secrets) };
  }
  const failed = results.tests.some((t) => t.outcome === 'unexpected');
  if (failed || results.status === 'failed') return { status: 'FAILED', category: 'ASSERTION' };
  if (results.status === 'timedout') return { status: 'TIMEOUT', category: 'TIMEOUT', message: 'Global timeout reached' };
  if (results.tests.length > 0 && results.tests.every((t) => t.outcome === 'skipped')) return { status: 'SKIPPED' };
  if (results.tests.length === 0) return { status: 'ERROR', category: 'TEST_CODE', message: 'No tests matched the selection' };
  return { status: 'PASSED' };
}

async function persistResults(ctx: RunContext, results: PwResults, files: { fileId: string; versionId: string; path: string }[]) {
  const ex = ctx.execution;
  const s = ctx.secrets;
  const versionByPath = new Map(files.map((f) => [f.path, f]));
  const cases = await prisma.testCase.findMany({
    where: { repositoryId: ex.repositoryId ?? undefined, deletedAt: null },
    select: { id: true, fullTitle: true, file: { select: { path: true } } },
  });
  const caseByKey = new Map(cases.map((tc) => [`${tc.file.path}::${tc.fullTitle}`, tc.id]));

  let order = 0;
  for (const t of results.tests) {
    const status = itemStatus(t);
    const last = t.results[t.results.length - 1];
    const firstErr = t.results.flatMap((r) => r.errors)[0];
    const fullTitle = t.titlePath.join(' › ');
    const testCaseId = caseByKey.get(`${t.file}::${fullTitle}`) ?? null;
    const item = await prisma.executionItem.create({
      data: {
        executionId: ex.id,
        kind: 'PLAYWRIGHT',
        order: order++,
        name: t.titlePath[t.titlePath.length - 1] ?? fullTitle,
        titlePath: t.titlePath,
        testCaseId,
        fileVersionId: versionByPath.get(t.file)?.versionId ?? null,
        file: t.file,
        line: t.line,
        projectName: t.projectName,
        status,
        durationMs: t.results.reduce((a, r) => a + r.duration, 0),
        retries: Math.max(0, t.results.length - 1),
        isFlaky: t.outcome === 'flaky',
        errorMessage: firstErr ? maskSecrets(firstErr.message, s).slice(0, 10000) : null,
        errorStack: firstErr?.stack ? maskSecrets(firstErr.stack, s).slice(0, 20000) : null,
        errorLocation: firstErr?.location ? { ...firstErr.location, snippet: firstErr.snippet ?? null } : Prisma.DbNull,
        details: { tags: t.tags, stdout: maskSecrets(last?.stdout ?? '', s), stderr: maskSecrets(last?.stderr ?? '', s) },
        attempts: {
          create: t.results.map((r) => ({
            attempt: r.retry,
            status: RESULT_STATUS[r.status] ?? 'FAILED',
            durationMs: r.duration,
            errorMessage: r.errors[0] ? maskSecrets(r.errors[0].message, s).slice(0, 10000) : null,
            errorStack: r.errors[0]?.stack ? maskSecrets(r.errors[0].stack, s).slice(0, 20000) : null,
            steps: maskDeep(r.steps, s) as unknown as Prisma.InputJsonValue,
            stdout: maskSecrets(r.stdout, s),
            stderr: maskSecrets(r.stderr, s),
            startedAt: r.startTime ? new Date(r.startTime) : null,
          })),
        },
        assertions: {
          create: (last ? assertions(last.steps) : []).map((a) => ({ ...a, name: a.name.slice(0, 1000), message: a.message ? maskSecrets(a.message, s) : null })),
        },
      },
    });
    for (const r of t.results) {
      for (const a of r.attachments) {
        await saveArtifact({ runId: ex.id, executionId: ex.id, itemId: item.id, attempt: r.retry, relPath: a.path, name: a.name, contentType: a.contentType });
      }
    }
    if (testCaseId) {
      await prisma.testCase.update({ where: { id: testCaseId }, data: { lastStatus: status, lastRunAt: new Date() } });
    }
  }
}
