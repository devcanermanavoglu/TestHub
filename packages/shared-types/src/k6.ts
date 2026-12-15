/** k6 performance test model (visual builder) and script generator. */
import { z } from 'zod';
import type { ApiRequest } from './openapi';
import type { PmItem } from './postman';

export const PERF_TEST_TYPES = ['SMOKE', 'LOAD', 'STRESS', 'SPIKE', 'SOAK', 'BREAKPOINT'] as const;
export type PerfTestType = (typeof PERF_TEST_TYPES)[number];

const kv = z.object({ key: z.string(), value: z.string() });
export const perfCheckSchema = z.object({
  type: z.enum(['status', 'status_in', 'body_contains', 'duration_lt']),
  expected: z.string().max(500),
});
export const perfStepSchema = z.object({
  id: z.string(),
  name: z.string().min(1).max(200),
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']),
  /** {{variables}} resolve from extracted values first, then environment variables */
  url: z.string().min(1).max(2000),
  headers: z.array(kv).max(50).default([]),
  body: z.string().max(100_000).optional(),
  checks: z.array(perfCheckSchema).max(20).default([]),
  thinkTimeSec: z.number().min(0).max(60).default(1),
  extract: z.array(z.object({ variable: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), path: z.string().max(300) })).max(20).default([]),
  /** 0-100: chance this step runs in an iteration */
  probability: z.number().min(0).max(100).default(100),
});
export const perfScenarioSchema = z.object({
  id: z.string(),
  name: z.string().min(1).max(100),
  /** share of iterations (all scenarios must add up to 100) */
  weight: z.number().min(0).max(100),
  steps: z.array(perfStepSchema).min(1).max(50),
});
export const perfStageSchema = z.object({ durationSec: z.number().int().min(1).max(86_400), target: z.number().int().min(0).max(100_000) });
export const PERF_METRICS = ['http_req_duration', 'http_req_waiting', 'http_req_failed', 'checks', 'http_reqs', 'iterations'] as const;
export const perfThresholdSchema = z.object({
  metric: z.enum(PERF_METRICS),
  stat: z.enum(['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)', 'rate', 'count']),
  op: z.enum(['<', '<=', '>', '>=']),
  value: z.number(),
  /** stop the test as soon as this threshold is crossed */
  abortOnFail: z.boolean().default(false),
});
export const perfConfigSchema = z
  .object({
    executor: z.enum(['ramping-vus', 'constant-vus', 'per-vu-iterations']).default('ramping-vus'),
    stages: z.array(perfStageSchema).max(30).default([]),
    vus: z.number().int().min(1).max(100_000).default(1),
    durationSec: z.number().int().min(1).max(86_400).default(30),
    iterations: z.number().int().min(1).max(1_000_000).default(1),
    requestTimeoutSec: z.number().int().min(1).max(300).default(30),
    gracefulStopSec: z.number().int().min(0).max(600).default(30),
    gracefulRampDownSec: z.number().int().min(0).max(600).default(10),
    /** hard cap for per-vu-iterations runs */
    maxDurationSec: z.number().int().min(1).max(86_400).default(600),
    scenarios: z.array(perfScenarioSchema).min(1).max(20),
    thresholds: z.array(perfThresholdSchema).max(30).default([]),
  })
  .superRefine((c, ctx) => {
    const total = c.scenarios.reduce((a, s) => a + s.weight, 0);
    if (Math.abs(total - 100) > 0.001) ctx.addIssue({ code: 'custom', path: ['scenarios'], message: `Scenario weights must add up to 100% (currently ${total}%)` });
    if (c.executor === 'ramping-vus' && !c.stages.length) ctx.addIssue({ code: 'custom', path: ['stages'], message: 'Add at least one stage' });
  });
export type PerfStep = z.infer<typeof perfStepSchema>;
export type PerfScenario = z.infer<typeof perfScenarioSchema>;
export type PerfStage = z.infer<typeof perfStageSchema>;
export type PerfThreshold = z.infer<typeof perfThresholdSchema>;
export type PerfConfig = z.infer<typeof perfConfigSchema>;

/** Admin limits; enforced by the API before queueing and by the k6 runner at run time. */
export const perfLimitsSchema = z.object({
  maxVus: z.number().int().min(1).max(100_000).default(50),
  maxDurationSec: z.number().int().min(10).max(86_400).default(900),
  maxRps: z.number().int().min(1).max(1_000_000).default(200),
  maxConcurrent: z.number().int().min(1).max(50).default(1),
  /** protected environments (Production) stay closed to load tests unless this is on */
  allowProtected: z.boolean().default(false),
  cpus: z.number().min(0.5).max(16).default(1),
  memoryMb: z.number().int().min(256).max(16_384).default(1024),
});
export type PerfLimits = z.infer<typeof perfLimitsSchema>;

export const thresholdExpr = (t: PerfThreshold) => `${t.stat}${t.op}${t.value}`;

/** Peak VUs and planned duration of a builder config. */
export function perfShape(c: PerfConfig): { maxVus: number; durationSec: number } {
  if (c.executor === 'ramping-vus') return { maxVus: Math.max(0, ...c.stages.map((s) => s.target)), durationSec: c.stages.reduce((a, s) => a + s.durationSec, 0) };
  if (c.executor === 'constant-vus') return { maxVus: c.vus, durationSec: c.durationSec };
  return { maxVus: c.vus, durationSec: c.maxDurationSec };
}

export function checkLimits(c: PerfConfig, l: PerfLimits): string[] {
  const { maxVus, durationSec } = perfShape(c);
  const errors: string[] = [];
  if (maxVus > l.maxVus) errors.push(`Peak of ${maxVus} virtual users exceeds the limit of ${l.maxVus}`);
  if (durationSec > l.maxDurationSec) errors.push(`Duration of ${durationSec}s exceeds the limit of ${l.maxDurationSec}s`);
  return errors;
}

/** Hosts targeted by the builder steps (for the project allowlist check). Variable-only hosts return null. */
export function perfTargetHosts(c: PerfConfig, resolve: (v: string) => string | undefined): (string | null)[] {
  return c.scenarios.flatMap((s) =>
    s.steps.map((st) => {
      const url = st.url.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (m, k: string) => resolve(k) ?? m);
      try {
        return new URL(url).hostname;
      } catch {
        return null;
      }
    }),
  );
}

const js = (v: unknown) => JSON.stringify(v, null, 2);

/** Readable k6 script from the builder config. Data stays in JSON (no string interpolation into code). */
export function generateK6Script(c: PerfConfig, meta: { name: string; type: PerfTestType }): string {
  const scenario: Record<string, unknown> =
    c.executor === 'ramping-vus'
      ? { executor: 'ramping-vus', startVUs: 0, stages: c.stages.map((s) => ({ duration: `${s.durationSec}s`, target: s.target })), gracefulRampDown: `${c.gracefulRampDownSec}s`, gracefulStop: `${c.gracefulStopSec}s` }
      : c.executor === 'constant-vus'
        ? { executor: 'constant-vus', vus: c.vus, duration: `${c.durationSec}s`, gracefulStop: `${c.gracefulStopSec}s` }
        : { executor: 'per-vu-iterations', vus: c.vus, iterations: c.iterations, maxDuration: `${c.maxDurationSec}s`, gracefulStop: `${c.gracefulStopSec}s` };
  const thresholds: Record<string, unknown[]> = {};
  for (const t of c.thresholds) (thresholds[t.metric] ??= []).push(t.abortOnFail ? { threshold: thresholdExpr(t), abortOnFail: true, delayAbortEval: '10s' } : thresholdExpr(t));
  const scenarios = c.scenarios.map((s) => ({ name: s.name, weight: s.weight, steps: s.steps.map(({ id: _id, ...st }) => st) }));
  return `// ${meta.name.replace(/[\r\n\u2028\u2029]/g, ' ')} — ${meta.type} test. Generated by TestHub from the visual builder; edit the builder to change it.
import http from 'k6/http';
import { check, group, sleep } from 'k6';

export const options = {
  scenarios: {
    main: ${js(scenario).replace(/\n/g, '\n    ')},
  },
  thresholds: ${js(thresholds).replace(/\n/g, '\n  ')},
};

const SCENARIOS = ${js(scenarios)};
const REQUEST_TIMEOUT = '${c.requestTimeoutSec}s';

// {{name}} → value extracted earlier in this iteration, else the environment variable.
function tpl(value, vars) {
  return String(value).replace(/\\{\\{\\s*([\\w.-]+)\\s*\\}\\}/g, (m, k) => (vars[k] !== undefined ? vars[k] : __ENV[k] !== undefined ? __ENV[k] : m));
}

function jsonPath(obj, path) {
  const parts = String(path).replace(/^\\$\\.?/, '').match(/[^.[\\]'"]+|\\[\\d+\\]/g) || [];
  let cur = obj;
  for (const p of parts) {
    if (cur === undefined || cur === null) return undefined;
    cur = /^\\[\\d+\\]$/.test(p) ? cur[Number(p.slice(1, -1))] : cur[p];
  }
  return cur;
}

function pickScenario() {
  let r = Math.random() * 100;
  for (const s of SCENARIOS) {
    if ((r -= s.weight) < 0) return s;
  }
  return SCENARIOS[SCENARIOS.length - 1];
}

const CHECKS = {
  status: (e) => (r) => r.status === Number(e),
  status_in: (e) => (r) => e.split(',').map(Number).includes(r.status),
  body_contains: (e) => (r) => String(r.body || '').includes(e),
  duration_lt: (e) => (r) => r.timings.duration < Number(e),
};

export default function () {
  const vars = {};
  const scenario = pickScenario();
  group(scenario.name, () => {
    for (const step of scenario.steps) {
      if (step.probability < 100 && Math.random() * 100 >= step.probability) continue;
      const headers = {};
      for (const h of step.headers) headers[h.key] = tpl(h.value, vars);
      const res = http.request(step.method, tpl(step.url, vars), step.body ? tpl(step.body, vars) : null, {
        headers,
        redirects: 0,
        timeout: REQUEST_TIMEOUT,
        tags: { name: step.name },
      });
      const checks = {};
      for (const c of step.checks) checks[\`\${step.name}: \${c.type} \${c.expected}\`] = CHECKS[c.type](c.expected);
      if (step.checks.length) check(res, checks);
      for (const x of step.extract) {
        try {
          const v = jsonPath(res.json(), x.path);
          if (v !== undefined && v !== null) vars[x.variable] = typeof v === 'object' ? JSON.stringify(v) : String(v);
        } catch (e) {
          // not JSON — nothing to extract
        }
      }
      if (step.thinkTimeSec > 0) sleep(step.thinkTimeSec);
    }
  });
}
`;
}

let seq = 0;
export const perfId = () => `s${Date.now().toString(36)}${(seq++).toString(36)}`;

export const defaultThresholds = (): PerfThreshold[] => [
  { metric: 'http_req_duration', stat: 'p(95)', op: '<', value: 500, abortOnFail: false },
  { metric: 'http_req_duration', stat: 'p(99)', op: '<', value: 1000, abortOnFail: false },
  { metric: 'http_req_failed', stat: 'rate', op: '<', value: 0.01, abortOnFail: false },
  { metric: 'checks', stat: 'rate', op: '>', value: 0.99, abortOnFail: false },
];

/** Safe starting points; loads are low so they run against the local demo API. */
export const PERF_TEMPLATES: Record<PerfTestType, { label: string; description: string; stages: PerfStage[]; abort?: boolean }> = {
  SMOKE: { label: 'Smoke', description: 'Minimal load (1-2 users) to verify the script and the system work under load at all.', stages: [{ durationSec: 30, target: 2 }] },
  LOAD: {
    label: 'Load',
    description: 'Expected normal traffic: ramp up, hold, ramp down. Compare against your SLOs.',
    stages: [
      { durationSec: 30, target: 5 },
      { durationSec: 60, target: 10 },
      { durationSec: 30, target: 0 },
    ],
  },
  STRESS: {
    label: 'Stress',
    description: 'Above-normal load in steps to see where latency and errors start to degrade. Use a test environment.',
    stages: [
      { durationSec: 30, target: 10 },
      { durationSec: 60, target: 20 },
      { durationSec: 60, target: 30 },
      { durationSec: 30, target: 0 },
    ],
  },
  SPIKE: {
    label: 'Spike',
    description: 'A sudden burst of users and back, to check recovery.',
    stages: [
      { durationSec: 10, target: 2 },
      { durationSec: 10, target: 25 },
      { durationSec: 30, target: 25 },
      { durationSec: 10, target: 2 },
      { durationSec: 10, target: 0 },
    ],
  },
  SOAK: {
    label: 'Soak',
    description: 'Moderate load held for a long time to surface leaks and slow degradation.',
    stages: [
      { durationSec: 60, target: 5 },
      { durationSec: 600, target: 5 },
      { durationSec: 60, target: 0 },
    ],
  },
  BREAKPOINT: {
    label: 'Breakpoint',
    description: 'Keeps increasing load until a threshold aborts the run. Only on isolated, explicitly authorized environments; admin limits still apply.',
    stages: [
      { durationSec: 60, target: 10 },
      { durationSec: 60, target: 20 },
      { durationSec: 60, target: 40 },
      { durationSec: 60, target: 50 },
    ],
    abort: true,
  },
};

export function templateConfig(type: PerfTestType, steps: PerfStep[]): PerfConfig {
  const t = PERF_TEMPLATES[type];
  return perfConfigSchema.parse({
    executor: 'ramping-vus',
    stages: t.stages,
    scenarios: [{ id: perfId(), name: 'Main flow', weight: 100, steps }],
    thresholds: defaultThresholds().map((x) => ({ ...x, abortOnFail: !!t.abort && x.metric !== 'checks' })),
  });
}

// ───────────── conversions ─────────────

export interface Converted {
  step: PerfStep;
  warnings: string[];
}

export function stepFromApiRequest(name: string, r: ApiRequest, expectedStatus?: number): Converted {
  const warnings: string[] = [];
  const headers = r.headers.filter((h) => h.key && h.enabled !== false).map((h) => ({ key: h.key, value: h.value }));
  if (r.auth.type === 'bearer') headers.push({ key: 'Authorization', value: `Bearer ${r.auth.token ?? ''}` });
  else if (r.auth.type === 'apikey' && r.auth.in !== 'query') headers.push({ key: r.auth.key ?? 'X-API-Key', value: r.auth.value ?? '' });
  else if (r.auth.type === 'basic') warnings.push(`${name}: basic auth is not converted — add an Authorization header with base64 credentials`);
  const q = r.query.filter((x) => x.key && x.enabled !== false);
  let url = r.url + (q.length ? (r.url.includes('?') ? '&' : '?') + q.map((x) => `${encodeURIComponent(x.key)}=${x.value}`).join('&') : '');
  if (r.auth.type === 'apikey' && r.auth.in === 'query') url += `${url.includes('?') ? '&' : '?'}${r.auth.key}=${r.auth.value}`;
  let body: string | undefined;
  if (r.body.mode === 'json' || r.body.mode === 'raw' || r.body.mode === 'xml') body = r.body.raw;
  else if (r.body.mode === 'urlencoded') {
    body = (r.body.fields ?? []).filter((f) => f.enabled !== false).map((f) => `${encodeURIComponent(f.key)}=${encodeURIComponent(f.value)}`).join('&');
    if (!headers.some((h) => /content-type/i.test(h.key))) headers.push({ key: 'Content-Type', value: 'application/x-www-form-urlencoded' });
  } else if (r.body.mode === 'form-data') warnings.push(`${name}: multipart form-data bodies are not converted`);
  return {
    step: perfStepSchema.parse({
      id: perfId(),
      name,
      method: r.method.toUpperCase(),
      url,
      headers,
      body,
      checks: [{ type: 'status', expected: String(expectedStatus ?? (r.method === 'POST' ? 201 : 200)) }],
      thinkTimeSec: 1,
    }),
    warnings,
  };
}

export function stepFromPostman(item: PmItem, folderEvents = false): Converted {
  const warnings: string[] = [];
  const r = typeof item.request === 'string' ? { method: 'GET', url: item.request } : item.request ?? {};
  const url = typeof r.url === 'string' ? r.url : r.url?.raw ?? '';
  if (item.event?.some((e) => e.listen === 'prerequest' && scriptText(e))) warnings.push(`${item.name}: pre-request script is not converted (k6 does not run Postman scripts)`);
  if (item.event?.some((e) => e.listen === 'test' && scriptText(e))) warnings.push(`${item.name}: Postman test script is not converted — add checks in the builder`);
  if (folderEvents) warnings.push(`${item.name}: collection/folder-level scripts are not converted`);
  const auth = r.auth as { type?: string; bearer?: { key: string; value: string }[] } | undefined;
  const headers = (r.header ?? []).filter((h) => !(h as { disabled?: boolean }).disabled).map((h) => ({ key: h.key, value: h.value }));
  if (auth?.type === 'bearer') headers.push({ key: 'Authorization', value: `Bearer ${auth.bearer?.find((b) => b.key === 'token')?.value ?? ''}` });
  else if (auth?.type && auth.type !== 'noauth' && auth.type !== 'inherit') warnings.push(`${item.name}: ${auth.type} auth is not converted`);
  let body: string | undefined;
  if (r.body?.mode === 'raw') body = r.body.raw;
  else if (r.body?.mode) warnings.push(`${item.name}: ${r.body.mode} body is not converted`);
  const method = String(r.method ?? 'GET').toUpperCase();
  return {
    step: perfStepSchema.parse({
      id: perfId(),
      name: item.name,
      method: (['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const).includes(method as 'GET') ? method : 'GET',
      url,
      headers,
      body,
      checks: [],
      thinkTimeSec: 1,
    }),
    warnings,
  };
}
const scriptText = (e: { script?: { exec?: string[] | string } }) => {
  const x = e.script?.exec;
  return (Array.isArray(x) ? x.join('\n') : x ?? '').trim();
};

/** Stable description of the load shape and targets; equal fingerprints → comparable runs. */
export function perfFingerprint(c: PerfConfig | null, script: string): string {
  if (!c) return `script:${script.length}:${script.slice(0, 2000)}`;
  return JSON.stringify({ e: c.executor, s: c.stages, v: c.vus, d: c.durationSec, i: c.iterations, sc: c.scenarios.map((s) => [s.weight, s.steps.map((x) => [x.method, x.url, x.probability, x.thinkTimeSec])]) });
}
