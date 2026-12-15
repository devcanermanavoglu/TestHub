import type { Execution } from '@testhub/database';
import { runConfigSchema, type ExecutionStatus, type SuitePlan } from '@testhub/shared-types';
import { env, log, prisma, workerId } from './context';
import { LogSink, publish } from './log-sink';
import { Progress } from './progress';
import { InfrastructureError } from './runner-client';
import { loadEnvironment } from './secrets';
import { cleanupWorkspace } from './workspace';
import { registerRun } from './cancel';
import { runPlaywright } from './executors/playwright';
import { runK6 } from './executors/k6';
import { runPostman } from './executors/postman';
import type { RunContext, RunOutcome } from './executors/types';

const STALE_WORKER_MS = 60_000;

/**
 * Atomically moves an execution QUEUED→PREPARING for this worker.
 * Returns null when another worker owns it or it already finished (duplicate delivery → no duplicate results).
 */
async function claim(id: string): Promise<Execution | null> {
  const won = await prisma.execution.updateMany({
    where: { id, status: { in: ['QUEUED', 'PENDING'] }, cancelRequested: false },
    data: { status: 'PREPARING', workerId, startedAt: new Date() },
  });
  if (won.count === 1) return prisma.execution.findUniqueOrThrow({ where: { id } });

  const ex = await prisma.execution.findUnique({ where: { id } });
  if (!ex) return null;
  if (ex.cancelRequested && (ex.status === 'QUEUED' || ex.status === 'PENDING')) {
    await finalizeStatus(ex, { status: 'CANCELLED', category: 'CANCELLED', message: 'Cancelled before start' });
    return null;
  }
  if (ex.status !== 'PREPARING' && ex.status !== 'RUNNING') return null;
  // Redelivered after a crash: only take over if the previous owner is gone.
  const owner = ex.workerId ? await prisma.worker.findUnique({ where: { id: ex.workerId } }) : null;
  const ownerAlive = owner && owner.id !== workerId && Date.now() - owner.lastHeartbeatAt.getTime() < STALE_WORKER_MS;
  if (ownerAlive) return null;
  const taken = await prisma.execution.updateMany({
    where: { id, status: ex.status, workerId: ex.workerId },
    data: { status: 'PREPARING', workerId, startedAt: new Date() },
  });
  if (taken.count !== 1) return null;
  await resetPartialResults(id);
  return prisma.execution.findUniqueOrThrow({ where: { id } });
}

async function resetPartialResults(id: string) {
  await prisma.$transaction([
    prisma.performanceMetricBucket.deleteMany({ where: { executionId: id } }),
    prisma.performanceSummary.deleteMany({ where: { executionId: id } }),
    prisma.executionItem.deleteMany({ where: { executionId: id } }),
    prisma.artifact.deleteMany({ where: { executionId: id } }),
    prisma.execution.update({ where: { id }, data: { total: 0, completed: 0, passed: 0, failed: 0, skipped: 0, flaky: 0, currentTest: null } }),
  ]);
}

async function finalizeStatus(ex: Execution, o: RunOutcome) {
  const finishedAt = new Date();
  let counts: { total?: number; completed?: number; passed?: number; failed?: number; skipped?: number; flaky?: number } = {};
  if (ex.kind !== 'SUITE') {
    const items = await prisma.executionItem.groupBy({ by: ['status'], where: { executionId: ex.id }, _count: true });
    const n = (s: ExecutionStatus) => items.find((i) => i.status === s)?._count ?? 0;
    const flaky = await prisma.executionItem.count({ where: { executionId: ex.id, isFlaky: true } });
    const total = items.reduce((a, i) => a + i._count, 0);
    counts = { total, completed: total, passed: n('PASSED'), failed: n('FAILED') + n('TIMEOUT') + n('ERROR'), skipped: n('SKIPPED') + n('CANCELLED'), flaky };
  }
  const updated = await prisma.execution.update({
    where: { id: ex.id },
    data: {
      ...counts,
      status: o.status,
      failureCategory: o.category ?? null,
      errorMessage: o.message?.slice(0, 8000) ?? null,
      currentTest: null,
      finishedAt,
      durationMs: ex.startedAt ? finishedAt.getTime() - ex.startedAt.getTime() : 0,
    },
  });
  await publish({ type: 'status', executionId: ex.id, parentId: ex.parentId, status: o.status, finished: true });
  return updated;
}

async function dispatch(ctx: RunContext): Promise<RunOutcome> {
  switch (ctx.execution.kind) {
    case 'PLAYWRIGHT':
      return runPlaywright(ctx);
    case 'POSTMAN':
      return runPostman(ctx);
    case 'SUITE':
      return runSuite(ctx);
    case 'K6':
      return runK6(ctx);
  }
}

/**
 * Runs one execution end-to-end. `attempt`/`maxAttempts` describe infrastructure retries only:
 * when the sandbox/infrastructure fails and attempts remain, the execution is reset to QUEUED and an
 * InfrastructureError is re-thrown so BullMQ retries it with backoff. Assertion failures never retry here.
 */
export async function processExecution(id: string, attempt: number, maxAttempts: number): Promise<ExecutionStatus | null> {
  const ex = await claim(id);
  if (!ex) {
    log.info({ id }, 'execution not claimable (duplicate or finished) — skipping');
    return null;
  }
  const run = registerRun(ex.id);
  const { vars, secrets } = await loadEnvironment(ex.environmentId);
  const sink = await LogSink.open(ex.id, secrets);
  const config = runConfigSchema.parse(ex.config ?? {});
  await prisma.execution.update({ where: { id: ex.id }, data: { infraAttempts: attempt } });
  await publish({ type: 'status', executionId: ex.id, parentId: ex.parentId, status: 'PREPARING' });
  sink.system(`Execution #${ex.runNumber} picked up by worker ${workerId}${attempt > 1 ? ` (infrastructure attempt ${attempt}/${maxAttempts})` : ''}`);
  if (ex.environmentName) sink.system(`Environment: ${ex.environmentName} (${Object.keys(vars).length} variables, ${secrets.length} secret)`);

  const ctx: RunContext = { execution: ex, config, sink, progress: new Progress(ex.id), vars, secrets, cancelled: run.cancelled, addChild: run.addChild };
  let outcome: RunOutcome;
  try {
    outcome = await dispatch(ctx);
  } catch (e) {
    const err = e as Error;
    // Anything thrown (sandbox, controller, DB, worker bug) is infrastructure — test failures are returned, not thrown.
    sink.system(`Infrastructure error: ${err.message}`, 'error');
    log.error({ err, id: ex.id }, 'execution failed');
    if (run.cancelled()) {
      outcome = { status: 'CANCELLED', category: 'CANCELLED', message: 'Cancelled by user' };
    } else if (attempt < maxAttempts) {
      sink.system(`Retrying on infrastructure (${attempt}/${maxAttempts})…`, 'warn');
      await sink.flush();
      await resetPartialResults(ex.id);
      await prisma.execution.update({ where: { id: ex.id }, data: { status: 'QUEUED', workerId: null } });
      await publish({ type: 'status', executionId: ex.id, parentId: ex.parentId, status: 'QUEUED' });
      run.done();
      await cleanupWorkspace(ex.id);
      throw e;
    } else {
      outcome = { status: 'ERROR', category: 'INFRASTRUCTURE', message: err.message };
    }
  } finally {
    await cleanupWorkspace(ex.id);
  }
  run.done();
  sink.system(`Finished: ${outcome.status}${outcome.message ? ` — ${outcome.message.split('\n')[0]}` : ''}`, outcome.status === 'PASSED' ? 'info' : 'error');
  await sink.flush();
  const final = await prisma.execution.findUniqueOrThrow({ where: { id: ex.id } });
  await finalizeStatus(final, outcome);
  return outcome.status;
}

/** Runs suite/project children inline inside the parent's job, respecting order, dependencies and stop-on-failure. */
async function runSuite(ctx: RunContext): Promise<RunOutcome> {
  const parent = ctx.execution;
  const plan = parent.plan as unknown as SuitePlan;
  const { sink } = ctx;
  await prisma.execution.update({ where: { id: parent.id }, data: { status: 'RUNNING', total: plan.children.length } });
  await publish({ type: 'status', executionId: parent.id, parentId: null, status: 'RUNNING' });
  sink.system(`Suite: ${plan.children.length} step(s), ${plan.mode.toLowerCase()}${plan.stopOnFailure ? ', stop on failure' : ''}${plan.retryFailed ? `, retry failed ×${plan.retryFailed}` : ''}`);

  const status = new Map<string, ExecutionStatus>();
  const maxParallel = plan.mode === 'PARALLEL' ? Number(process.env.SUITE_MAX_PARALLEL ?? 3) : 1;
  let stop = false;
  const pending = [...plan.children];
  const running = new Map<string, Promise<void>>();

  const skip = async (id: string, why: string) => {
    status.set(id, 'SKIPPED');
    await prisma.execution.update({ where: { id }, data: { status: 'SKIPPED', errorMessage: why, finishedAt: new Date() } });
    await publish({ type: 'status', executionId: id, parentId: parent.id, status: 'SKIPPED', finished: true });
    sink.system(`↷ skipped child — ${why}`, 'warn');
  };

  const runChild = async (childId: string) => {
    const child = await prisma.execution.findUniqueOrThrow({ where: { id: childId } });
    sink.system(`▶ ${child.name}`);
    let result: ExecutionStatus | null = null;
    for (let retry = 0; retry <= plan.retryFailed; retry++) {
      if (retry > 0) {
        sink.system(`↻ retrying failed step "${child.name}" (${retry}/${plan.retryFailed})`, 'warn');
        await resetPartialResults(childId);
        await prisma.execution.update({ where: { id: childId }, data: { status: 'QUEUED', finishedAt: null, failureCategory: null, errorMessage: null } });
      }
      for (let infra = 1; ; infra++) {
        try {
          result = await processExecution(childId, infra, env.INFRA_MAX_ATTEMPTS);
          break;
        } catch (e) {
          if (!(e instanceof InfrastructureError) || infra >= env.INFRA_MAX_ATTEMPTS) throw e;
        }
      }
      if (result !== 'FAILED' || ctx.cancelled()) break;
    }
    status.set(childId, result ?? 'ERROR');
    sink.system(`${result === 'PASSED' ? '✓' : '✗'} ${child.name}: ${result}`, result === 'PASSED' ? 'info' : 'error');
    if (result !== 'PASSED' && result !== 'SKIPPED' && plan.stopOnFailure) stop = true;
    await refreshParentCounts(parent.id);
  };

  while (pending.length || running.size) {
    if (ctx.cancelled()) {
      for (const c of pending.splice(0)) await skip(c.executionId, 'suite cancelled');
      await Promise.allSettled(running.values());
      break;
    }
    // Start every child whose dependency is satisfied, up to the parallel limit.
    for (let i = 0; i < pending.length && running.size < maxParallel; ) {
      const c = pending[i]!;
      const dep = c.dependsOn;
      if (stop) {
        pending.splice(i, 1);
        await skip(c.executionId, 'a previous step failed (stop on failure)');
        continue;
      }
      if (dep && !status.has(dep)) {
        i++;
        continue;
      }
      if (dep && status.get(dep) !== 'PASSED') {
        pending.splice(i, 1);
        await skip(c.executionId, 'dependency did not pass');
        continue;
      }
      pending.splice(i, 1);
      ctx.addChild(c.executionId);
      const p = runChild(c.executionId).finally(() => running.delete(c.executionId));
      running.set(c.executionId, p);
      if (plan.mode === 'SEQUENTIAL') break;
    }
    if (running.size) await Promise.race(running.values());
    else if (pending.length && !stop) {
      // Remaining children depend on something that will never run.
      for (const c of pending.splice(0)) await skip(c.executionId, 'unresolvable dependency');
    }
  }

  await refreshParentCounts(parent.id);
  const results = [...status.values()];
  if (ctx.cancelled()) return { status: 'CANCELLED', category: 'CANCELLED', message: 'Cancelled by user' };
  if (results.some((s) => s === 'FAILED')) return { status: 'FAILED', category: 'ASSERTION' };
  if (results.some((s) => s === 'ERROR' || s === 'TIMEOUT')) return { status: 'ERROR', category: 'TEST_CODE', message: 'One or more steps errored' };
  if (results.length && results.every((s) => s === 'SKIPPED')) return { status: 'SKIPPED' };
  return { status: 'PASSED' };
}

async function refreshParentCounts(parentId: string) {
  const agg = await prisma.execution.aggregate({
    where: { parentId },
    _sum: { passed: true, failed: true, skipped: true, flaky: true, total: true },
  });
  const done = await prisma.execution.count({ where: { parentId, status: { in: ['PASSED', 'FAILED', 'SKIPPED', 'CANCELLED', 'TIMEOUT', 'ERROR'] } } });
  const s = agg._sum;
  await prisma.execution.update({
    where: { id: parentId },
    data: { passed: s.passed ?? 0, failed: s.failed ?? 0, skipped: s.skipped ?? 0, flaky: s.flaky ?? 0, completed: done },
  });
  await publish({ type: 'progress', executionId: parentId, total: await prisma.execution.count({ where: { parentId } }), completed: done, passed: s.passed ?? 0, failed: s.failed ?? 0, skipped: s.skipped ?? 0 });
}

