import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { maskSecrets, perfConfigSchema, perfFingerprint, perfLimitsSchema } from '@testhub/shared-types';
import { prisma } from '../context';
import { publish } from '../log-sink';
import { runSandbox } from '../runner-client';
import { createWorkspace } from '../workspace';
import { projectSandboxEnv } from './sandbox-env';
import type { RunContext, RunOutcome } from './types';

type Sample = {
  type: 'Point';
  metric: string;
  data: { time: string; value: number; tags?: Record<string, string> };
};
type Summary = {
  metrics: Record<string, { values?: Record<string, number>; thresholds?: Record<string, { ok: boolean }> }>;
};
class Metrics {
  durations = new Map<number, number>();
  requests = 0;
  failed = 0;
  sum = 0;
  min = Infinity;
  max = 0;
  vus = 0;
  iterations = 0;
  sent = 0;
  received = 0;
  passedChecks = 0;
  failedChecks = 0;
  statuses: Record<string, number> = {};
  add({ metric, data: { value, tags } }: Sample) {
    switch (metric) {
      case 'http_req_duration': {
        const key = Math.round(value);
        this.durations.set(key, (this.durations.get(key) ?? 0) + 1);
        this.requests++;
        this.sum += value;
        this.min = Math.min(this.min, value);
        this.max = Math.max(this.max, value);
        const code = /^\d{1,3}$/.test(tags?.status ?? '') ? tags!.status! : 'unknown';
        this.statuses[code] = (this.statuses[code] ?? 0) + 1;
        break;
      }
      case 'http_req_failed':
        this.failed += value;
        break;
      case 'vus':
        this.vus = Math.max(this.vus, value);
        break;
      case 'iterations':
        this.iterations += value;
        break;
      case 'data_sent':
        this.sent += value;
        break;
      case 'data_received':
        this.received += value;
        break;
      case 'checks':
        if (value) this.passedChecks++;
        else this.failedChecks++;
        break;
    }
  }
  values() {
    const durations = [...this.durations].sort(([a], [b]) => a - b);
    const percentile = (p: number) => {
      let remaining = Math.ceil(this.requests * p);
      for (const [value, count] of durations) if ((remaining -= count) <= 0) return value;
      return 0;
    };
    return {
      avg: this.requests ? this.sum / this.requests : 0,
      p50: percentile(0.5),
      p90: percentile(0.9),
      p95: percentile(0.95),
      p99: percentile(0.99),
      min: this.requests ? this.min : 0,
      max: this.max,
    };
  }
}

export async function runK6({ execution, vars, secrets, sink, cancelled }: RunContext): Promise<RunOutcome> {
  const {
    testId,
    version,
    limits: rawLimits,
  } = execution.plan as { testId: string; version: number; limits: unknown };
  const limits = perfLimitsSchema.parse(rawLimits);
  const row = await prisma.performanceTestVersion.findUniqueOrThrow({
    where: { testId_version: { testId, version } },
  });
  const config = perfConfigSchema.parse(row.config);
  const dir = await createWorkspace(execution.id);
  await writeFile(join(dir, '.testhub', 'variables.json'), JSON.stringify(vars));
  const script =
    row.script.replaceAll('__ENV[k]', 'ENVIRONMENT[k]') +
    '\nconst ENVIRONMENT = JSON.parse(open("/work/.testhub/variables.json"));';
  await writeFile(
    join(dir, 'test.js'),
    script +
      '\nexport function handleSummary(data) {return {"/tmp/testhub-summary.json":JSON.stringify(data)};}\n',
  );
  const begin = Date.now();
  const totals = new Metrics();
  const endpoints = new Map<string, Metrics>();
  const checks = new Map<string, { name: string; passes: number; fails: number }>();
  let bucket = new Metrics();
  let start = begin;
  let writes = Promise.resolve();
  let summary: Summary | undefined;
  const flush = () => {
    const batch = bucket;
    const ts = new Date(start);
    bucket = new Metrics();
    start = Date.now();
    writes = writes.then(async () => {
      await prisma.performanceMetricBucket.create({
        data: {
          executionId: execution.id,
          ts,
          bucketMs: 2000,
          vus: batch.vus,
          requests: batch.requests,
          failed: batch.failed,
          ...batch.values(),
          dataSent: BigInt(batch.sent),
          dataReceived: BigInt(batch.received),
          iterations: batch.iterations,
          checksPassed: batch.passedChecks,
          checksFailed: batch.failedChecks,
          statusCodes: batch.statuses,
        },
      });
    });
    void writes.catch(() => undefined);
  };
  await prisma.execution.update({ where: { id: execution.id }, data: { status: 'RUNNING' } });
  await publish({ type: 'status', executionId: execution.id, parentId: null, status: 'RUNNING' });
  const result = await runSandbox({
    runId: execution.id,
    image: 'k6',
    resources: { cpus: limits.cpus, memoryMb: limits.memoryMb },
    timeoutSec: limits.maxDurationSec + 3,
    command: [
      '/bin/sh',
      '-c',
      'k6 run --quiet --rps "$TH_RPS" --out json=/dev/stdout --console-output=/tmp/k6-console.log /work/test.js; status=$?; if [ -f /tmp/testhub-summary.json ]; then printf "\\nTH_SUMMARY "; cat /tmp/testhub-summary.json; printf "\\n"; fi; exit "$status"',
    ],
    // 2h: the longest grant the egress proxy accepts.
    env: { ...(await projectSandboxEnv({}, execution.projectId, 7_200_000, secrets)), TH_RPS: String(limits.maxRps), K6_NO_USAGE_REPORT: 'true' },
    onLine(line, stream) {
      if (line.startsWith('TH_SUMMARY ')) {
        summary = JSON.parse(line.slice(11)) as Summary;
        return;
      }
      if (!line.startsWith('{')) {
        if (stream === 'stderr' && line.trim()) sink.system(line, 'warn');
        return;
      }
      const event = JSON.parse(line) as Sample;
      if (event.type !== 'Point' || !Number.isFinite(event.data?.value)) return;
      if (Date.now() - start >= 2000) flush();
      bucket.add(event);
      totals.add(event);
      if (event.metric === 'http_req_duration' || event.metric === 'http_req_failed') {
        const tags = event.data.tags;
        const name = maskSecrets(tags?.name ?? 'HTTP request', secrets);
        const method = tags?.method ?? '';
        const key = method + ':' + name;
        if (!endpoints.has(key)) endpoints.set(key, new Metrics());
        endpoints.get(key)!.add(event);
      }
      if (event.metric === 'checks') {
        const name = maskSecrets(event.data.tags?.check ?? 'Check', secrets);
        const row = checks.get(name) ?? { name, passes: 0, fails: 0 };
        if (event.data.value) row.passes++;
        else row.fails++;
        checks.set(name, row);
      }
    },
  });
  if (bucket.requests || bucket.iterations || bucket.vus) flush();
  await writes;
  const durationMs = Date.now() - begin;
  const { p50: med, ...latency } = totals.values();
  const thresholds = Object.entries(summary?.metrics ?? {}).flatMap(([metric, data]) =>
    Object.entries(data.thresholds ?? {}).map(([expression, threshold]) => ({
      metric,
      expression,
      passed: threshold.ok,
    })),
  );
  const data = {
    executionId: execution.id,
    testId,
    testVersion: version,
    configFingerprint: perfFingerprint(config, row.script),
    durationMs,
    maxVus: totals.vus,
    totalRequests: totals.requests,
    failedRequests: totals.failed,
    rps: totals.requests / Math.max(durationMs / 1000, 0.001),
    med,
    ...latency,
    dataSent: BigInt(totals.sent),
    dataReceived: BigInt(totals.received),
    iterations: totals.iterations,
    metrics: Object.fromEntries(
      Object.entries(summary?.metrics ?? {})
        .filter(([name]) => !name.includes('{'))
        .map(([name, value]) => [name, value.values ?? {}]),
    ),
    thresholds,
    checks: [...checks.values()],
    endpoints: [...endpoints].map(([key, value]) => ({
      name: key.slice(key.indexOf(':') + 1),
      method: key.split(':')[0]!,
      requests: value.requests,
      failed: value.failed,
      ...value.values(),
    })),
    statusCodes: totals.statuses,
    errors: [],
    limitBreach: result.timedOut ? 'Runtime limit exceeded' : null,
  };
  await prisma.performanceSummary.upsert({
    where: { executionId: execution.id },
    create: data,
    update: data,
  });
  if (cancelled() || result.killed) return { status: 'CANCELLED', category: 'CANCELLED' };
  if (result.timedOut)
    return { status: 'TIMEOUT', category: 'TIMEOUT', message: 'Performance runtime limit exceeded' };
  if (result.code === 0 || result.code === 99) {
    const failed = result.code === 99;
    await prisma.executionItem.create({
      data: {
        executionId: execution.id,
        kind: 'K6',
        name: execution.name,
        order: 0,
        status: failed ? 'FAILED' : 'PASSED',
        durationMs,
      },
    });
    return failed
      ? { status: 'FAILED', category: 'ASSERTION', message: 'One or more k6 thresholds failed' }
      : { status: 'PASSED' };
  }
  return { status: 'ERROR', category: 'TEST_CODE', message: `k6 exited with code ${result.code}` };
}
