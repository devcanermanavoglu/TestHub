import { cpus, freemem, hostname, totalmem } from 'node:os';
import { Worker, Job } from 'bullmq';
import { QUEUES, type DiscoveryJob, type ExecutionJob } from '@testhub/shared-types';
import { env, log, prisma, redis, workerId } from './context';
import { processExecution } from './execution-runner';
import { discover, reconcileDiscovery } from './discovery';
import { activeCount, listenForCancels } from './cancel';
import { InfrastructureError } from './runner-client';
import { workspaceRoot } from './workspace';
import { mkdir } from 'node:fs/promises';

async function currentConcurrency() {
  const s = await prisma.systemSetting.findUnique({ where: { key: 'worker.concurrency' } });
  const n = Number(s?.value);
  return Number.isInteger(n) && n > 0 ? n : env.WORKER_CONCURRENCY;
}

let lastCpu = cpus().map((c) => c.times);
function cpuUsage() {
  const now = cpus().map((c) => c.times);
  let idle = 0;
  let total = 0;
  now.forEach((t, i) => {
    const p = lastCpu[i] ?? t;
    const d = (k: keyof typeof t) => t[k] - p[k];
    idle += d('idle');
    total += d('user') + d('nice') + d('sys') + d('irq') + d('idle');
  });
  lastCpu = now;
  return total ? Math.round(((total - idle) / total) * 1000) / 10 : 0;
}

async function main() {
  await mkdir(workspaceRoot(), { recursive: true });
  const concurrency = await currentConcurrency();

  const executions = new Worker<ExecutionJob>(
    QUEUES.executions,
    async (job: Job<ExecutionJob>) => {
      const attempt = job.attemptsMade + 1;
      const max = job.opts.attempts ?? env.INFRA_MAX_ATTEMPTS;
      const status = await processExecution(job.data.executionId, attempt, max);
      return { status };
    },
    { connection: redis, concurrency, lockDuration: 60_000, stalledInterval: 30_000, maxStalledCount: 2 },
  );
  executions.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message, infra: err instanceof InfrastructureError }, 'execution job failed (will retry if attempts remain)'),
  );

  const performance = new Worker<ExecutionJob>(QUEUES.performance, (job) => processExecution(job.data.executionId, job.attemptsMade + 1, job.opts.attempts ?? env.INFRA_MAX_ATTEMPTS), { connection: redis });
  performance.on('failed', (job, error) => log.warn({ jobId: job?.id, err: error.message }, 'performance job failed'));

  const discovery = new Worker<DiscoveryJob>(QUEUES.discovery, (job) => discover(job.data), { connection: redis, concurrency: 2 });

  await listenForCancels();
  await reconcileDiscovery();

  const heartbeat = async () => {
    const w = executions.concurrency;
    await prisma.worker.upsert({
      where: { id: workerId },
      create: { id: workerId, hostname: hostname(), concurrency: w, version: process.env.npm_package_version ?? '0.1.0' },
      update: {
        concurrency: w,
        runningJobs: activeCount(),
        cpuUsage: cpuUsage(),
        memoryUsage: Math.round(((totalmem() - freemem()) / totalmem()) * 1000) / 10,
        memoryTotal: totalmem(),
        lastHeartbeatAt: new Date(),
        offlineNotified: false,
      },
    });
    const wanted = await currentConcurrency();
    if (wanted !== executions.concurrency) {
      log.info({ from: executions.concurrency, to: wanted }, 'concurrency changed');
      executions.concurrency = wanted;
    }
  };
  await heartbeat();
  const hb = setInterval(() => void heartbeat().catch((e) => log.error(e, 'heartbeat failed')), 10_000);
  log.info({ workerId, concurrency }, 'worker started');

  const shutdown = async (sig: string) => {
    log.info({ sig }, 'shutting down');
    clearInterval(hb);
    await Promise.allSettled([executions.close(), discovery.close(), performance.close()]);
    await prisma.worker.update({ where: { id: workerId }, data: { lastHeartbeatAt: new Date(0) } }).catch(() => undefined);
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

}

main().catch((e) => {
  log.fatal(e, 'worker crashed');
  process.exit(1);
});
