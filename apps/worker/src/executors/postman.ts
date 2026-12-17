import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isSensitiveKey, maskDeep, maskSecrets, pruneCollection, PmCollection, PostmanPlan } from '@testhub/shared-types';
import { Prisma } from '@testhub/database';
import { cipher, prisma, storage } from '../context';
import { InfrastructureError, runSandbox } from '../runner-client';
import { createWorkspace, readWorkspaceJson } from '../workspace';
import { EVENT_PREFIX } from '../progress';
import { projectSandboxEnv } from './sandbox-env';
import type { RunContext, RunOutcome } from './types';

interface NmItem {
  itemId: string;
  name: string;
  iteration: number;
  status: 'passed' | 'failed';
  duration: number;
  request: { method: string; url: string; headers: { key: string; value: string }[]; body: string } | null;
  response: { code: number; status: string; responseTime: number; size: number; headers: { key: string; value: string }[]; body: string } | null;
  assertions: { name: string; passed: boolean; skipped: boolean; message: string | null }[];
  errors: { type: string; message: string }[];
  console: string[];
}
interface NmResults {
  status: string;
  error: string | null;
  items: NmItem[];
  envChanges?: { key: string; value: string }[];
}

export async function runPostman(ctx: RunContext): Promise<RunOutcome> {
  const { execution: ex, config: c, sink } = ctx;
  const plan = ex.plan as unknown as PostmanPlan;
  const version = await prisma.postmanCollectionVersion.findUniqueOrThrow({ where: { id: plan.collectionVersionId } });
  const full = JSON.parse((await storage.get(version.storageKey)).toString('utf8')) as PmCollection;
  const collection = pruneCollection(full, plan.itemIds);

  const dir = await createWorkspace(ex.id);
  sink.system(`Collection "${full.info.name}" v${version.version}${plan.itemIds.length ? ` · ${plan.itemIds.length} selected item(s)` : ' · full collection'}`);
  for (const w of plan.dependencyWarnings) sink.system(`Dependency: ${w}`, 'warn');

  let dataFile: string | undefined;
  if (c.dataFileId) {
    const df = await prisma.postmanDataFile.findFirst({ where: { id: c.dataFileId, collectionId: plan.collectionId } });
    if (df) {
      dataFile = `.testhub/data.${df.format}`;
      await writeFile(join(dir, dataFile), await storage.get(df.storageKey));
      sink.system(`Iteration data: ${df.name}`);
    }
  }
  await writeFile(join(dir, '.testhub/collection.json'), JSON.stringify(collection));
  await writeFile(
    join(dir, '.testhub/environment.json'),
    JSON.stringify({ name: ex.environmentName ?? 'TestHub', values: Object.entries(ctx.vars).map(([key, value]) => ({ key, value, enabled: true })) }),
  );
  await writeFile(
    join(dir, '.testhub/options.json'),
    JSON.stringify({ iterations: c.iterations, dataFile, requestTimeoutMs: c.requestTimeoutMs, executionTimeoutMs: c.executionTimeoutMs, bail: c.bail }),
  );

  await prisma.execution.update({ where: { id: ex.id }, data: { status: 'RUNNING' } });
  const exit = await runSandbox({
    runId: ex.id,
    image: 'newman',
    command: ['node', '/opt/runner/run-newman.cjs'],
    // Variables travel in environment.json, not the process env.
    env: await projectSandboxEnv({}, ex.projectId, c.executionTimeoutMs + 60_000, ctx.secrets),
    timeoutSec: Math.ceil(c.executionTimeoutMs / 1000) + 30,
    onLine: (line, stream) => {
      if (line.startsWith(EVENT_PREFIX)) {
        try {
          ctx.progress.onEvent(JSON.parse(line.slice(EVENT_PREFIX.length)));
        } catch {
          /* ignore malformed */
        }
        return;
      }
      sink.write(line, stream);
    },
  });
  await ctx.progress.flush();
  const results = await readWorkspaceJson<NmResults>(ex.id, '.testhub/results.json');
  if (results) await persist(ctx, results);
  if (results?.envChanges?.length && c.persistEnvironment && ex.environmentId) await saveEnvChanges(ctx, ex.environmentId, results.envChanges);

  if (ctx.cancelled() || exit.killed) return { status: 'CANCELLED', category: 'CANCELLED', message: 'Cancelled by user' };
  if (exit.timedOut) return { status: 'TIMEOUT', category: 'TIMEOUT', message: `Execution exceeded ${c.executionTimeoutMs / 1000}s` };
  if (!results) throw new InfrastructureError(`Newman exited with code ${exit.code} without producing results`);
  if (results.error && results.items.length === 0) return { status: 'ERROR', category: 'TEST_CODE', message: maskSecrets(results.error, ctx.secrets) };
  if (results.items.some((i) => i.status === 'failed')) return { status: 'FAILED', category: 'ASSERTION' };
  if (results.items.length === 0) return { status: 'ERROR', category: 'TEST_CODE', message: 'No requests were executed' };
  return { status: 'PASSED' };
}

/** Saves variables set by scripts back to the environment; existing secrets stay secret, new sensitive-looking keys become secret. */
async function saveEnvChanges(ctx: RunContext, environmentId: string, changes: { key: string; value: string }[]) {
  const valid = changes.filter((x) => /^[A-Za-z_][A-Za-z0-9_.-]{0,127}$/.test(x.key) && x.value.length <= 20000);
  const existing = new Map((await prisma.environmentVariable.findMany({ where: { environmentId, key: { in: valid.map((x) => x.key) } } })).map((v) => [v.key, v]));
  for (const { key, value } of valid) {
    const isSecret = existing.get(key)?.isSecret ?? isSensitiveKey(key);
    const data = { value: isSecret ? null : value, encryptedValue: isSecret ? cipher.encrypt(value) : null, isSecret, updatedById: ctx.execution.triggeredById };
    await prisma.environmentVariable.upsert({
      where: { environmentId_key: { environmentId, key } },
      create: { environmentId, key, createdById: ctx.execution.triggeredById, ...data },
      update: data,
    });
  }
  ctx.sink.system(`Saved ${valid.length} variable(s) to environment: ${valid.map((x) => x.key).join(', ')}`);
}

async function persist(ctx: RunContext, r: NmResults) {
  const s = ctx.secrets;
  const iterations = new Set(r.items.map((i) => i.iteration)).size;
  const reqs = await prisma.postmanRequest.findMany({
    where: { versionId: (ctx.execution.plan as unknown as PostmanPlan).collectionVersionId },
    select: { itemId: true, folderPath: true },
  });
  const folderOf = new Map(reqs.map((x) => [x.itemId, x.folderPath]));
  let order = 0;
  for (const it of r.items) {
    const errorMessage =
      it.errors.map((e) => `${e.type}: ${e.message}`).join('\n') ||
      it.assertions.filter((a) => !a.passed && !a.skipped).map((a) => `${a.name}: ${a.message}`).join('\n') ||
      null;
    await prisma.executionItem.create({
      data: {
        executionId: ctx.execution.id,
        kind: 'POSTMAN',
        order: order++,
        name: iterations > 1 ? `${it.name} (iteration ${it.iteration + 1})` : it.name,
        titlePath: [...(folderOf.get(it.itemId) ?? []), it.name],
        requestItemId: it.itemId,
        status: it.status === 'passed' ? 'PASSED' : 'FAILED',
        durationMs: it.response?.responseTime ?? it.duration,
        errorMessage: errorMessage ? maskSecrets(errorMessage, s).slice(0, 10000) : null,
        details: maskDeep({ request: it.request, response: it.response, console: it.console, errors: it.errors, iteration: it.iteration }, s) as unknown as Prisma.InputJsonValue,
        assertions: {
          create: it.assertions.map((a) => ({ iteration: it.iteration, name: a.name.slice(0, 1000), passed: a.passed, skipped: a.skipped, message: a.message ? maskSecrets(a.message, s) : null })),
        },
      },
    });
  }
}
