import { Queue } from 'bullmq';
import { CHANNELS, QUEUES, type DiscoveryJob } from '@testhub/shared-types';
import { log, prisma, redis } from './context';
import { runSandbox } from './runner-client';
import { cleanupWorkspace, readWorkspaceJson } from './workspace';
import { preparePlaywrightWorkspace } from './executors/playwright';
import { playwrightOptions } from './executors/playwright-config';
import { sandboxEnv } from './executors/sandbox-env';
import { EVENT_PREFIX } from './progress';

interface ListedTest {
  file: string;
  line: number;
  column: number;
  titlePath: string[];
  tags: string[];
}

/**
 * Test discovery uses Playwright's own `--list`, executed inside the sandbox (configs and test files are untrusted code).
 */
export async function discover(job: DiscoveryJob) {
  const { repositoryId, revision } = job;
  const runId = `disc-${repositoryId.slice(0, 8)}-${revision}-${Date.now().toString(36)}`;
  await prisma.testRepository.update({ where: { id: repositoryId }, data: { discoveryStatus: 'RUNNING', discoveryError: null } });
  await notify(repositoryId, 'RUNNING');
  const output: string[] = [];
  try {
    await preparePlaywrightWorkspace(
      runId,
      repositoryId,
      revision,
      playwrightOptions({
        browsers: ['chromium'],
        retries: 0,
        workers: 1,
        fullyParallel: false,
        timeout: 30_000,
        globalTimeout: 120_000,
        headless: true,
        screenshot: 'off',
        video: 'off',
        trace: 'off',
      }),
    );
    const exit = await runSandbox({
      runId,
      image: 'playwright',
      command: ['node', '/opt/runner/node_modules/@playwright/test/cli.js', 'test', '-c', 'testhub.config.ts', '--list'],
      env: { ...sandboxEnv({}), TESTHUB_MODE: 'list' },
      timeoutSec: 180,
      onLine: (l) => {
        if (!l.startsWith(EVENT_PREFIX) && output.length < 200) output.push(l);
      },
    });
    const res = await readWorkspaceJson<{ tests: ListedTest[]; errors?: { message: string }[] }>(runId, '.testhub/results.json');
    if (!res || res.errors?.length) {
      const msg = res?.errors?.map((e) => e.message).join('\n') || output.join('\n') || `playwright --list exited with ${exit.code}`;
      throw new Error(msg.slice(0, 8000));
    }
    await persist(repositoryId, revision, res.tests);
    await prisma.testRepository.update({
      where: { id: repositoryId },
      data: { discoveryStatus: 'DONE', discoveryRevision: revision, discoveryError: null },
    });
    await notify(repositoryId, 'DONE', res.tests.length);
    log.info({ repositoryId, revision, tests: res.tests.length }, 'discovery done');
  } catch (e) {
    const message = (e as Error).message;
    await prisma.testRepository.update({ where: { id: repositoryId }, data: { discoveryStatus: 'FAILED', discoveryError: message } });
    await notify(repositoryId, 'FAILED', 0, message);
    log.warn({ repositoryId, message }, 'discovery failed');
  } finally {
    await cleanupWorkspace(runId);
  }
}

async function persist(repositoryId: string, revision: number, tests: ListedTest[]) {
  const files = await prisma.testFile.findMany({ where: { repositoryId, deletedAt: null, isDirectory: false }, select: { id: true, path: true } });
  const fileByPath = new Map(files.map((f) => [f.path, f.id]));
  const seen = new Set<string>();
  const testFiles = new Set<string>();
  await prisma.$transaction(
    async (tx) => {
      for (const t of tests) {
        const fileId = fileByPath.get(t.file);
        if (!fileId) continue;
        testFiles.add(fileId);
        const fullTitle = t.titlePath.join(' › ');
        const tc = await tx.testCase.upsert({
          where: { fileId_fullTitle: { fileId, fullTitle } },
          create: { repositoryId, fileId, fullTitle, title: t.titlePath[t.titlePath.length - 1] ?? fullTitle, titlePath: t.titlePath, line: t.line, column: t.column, tags: t.tags },
          update: { line: t.line, column: t.column, titlePath: t.titlePath, tags: t.tags, deletedAt: null },
        });
        seen.add(tc.id);
        await tx.testCaseVersion.upsert({
          where: { testCaseId_repoRevision: { testCaseId: tc.id, repoRevision: revision } },
          create: { testCaseId: tc.id, repoRevision: revision, line: t.line, path: t.file },
          update: { line: t.line, path: t.file },
        });
      }
      await tx.testCase.updateMany({ where: { repositoryId, deletedAt: null, id: { notIn: [...seen] } }, data: { deletedAt: new Date() } });
      await tx.testFile.updateMany({ where: { repositoryId, deletedAt: null }, data: { isTest: false } });
      await tx.testFile.updateMany({ where: { id: { in: [...testFiles] } }, data: { isTest: true } });
    },
    { timeout: 60_000 },
  );
}

function notify(repositoryId: string, status: string, tests = 0, error?: string) {
  return redis.publish(CHANNELS.discoveryEvents, JSON.stringify({ repositoryId, status, tests, error }));
}

/** Enqueue discovery for repositories left PENDING (e.g. seeded data or a crash during discovery). */
export async function reconcileDiscovery() {
  const queue = new Queue<DiscoveryJob>(QUEUES.discovery, { connection: redis });
  const repos = await prisma.testRepository.findMany({ where: { deletedAt: null, discoveryStatus: { in: ['PENDING', 'RUNNING'] } } });
  for (const r of repos) {
    await queue.add('discover', { repositoryId: r.id, revision: r.revision }, { jobId: `discover-${r.id}-${r.revision}`, removeOnComplete: 100, removeOnFail: 100 });
  }
  if (repos.length) log.info({ count: repos.length }, 'reconciled pending discoveries');

}
