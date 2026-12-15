/**
 * Runner controller: the only TestHub component with access to the Docker socket.
 * The worker asks it (over an authenticated internal HTTP API) to start a sandbox container for a run;
 * stdout/stderr are streamed back as NDJSON. User code never runs in this process.
 */
import { spawn, ChildProcess } from 'node:child_process';
import { createServer, IncomingMessage, ServerResponse } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { dockerRunArgs, RUN_ID_RE } from './sandbox';

const env = process.env;
const PORT = Number(env.PORT ?? 4100);
const TOKEN = env.RUNNER_CONTROLLER_TOKEN ?? '';
if (TOKEN.length < 16) throw new Error('RUNNER_CONTROLLER_TOKEN must be at least 16 chars');

const IMAGES: Record<string, string> = {
  playwright: env.PLAYWRIGHT_RUNNER_IMAGE ?? 'testhub/runner-playwright:latest',
  k6: env.K6_RUNNER_IMAGE ?? 'testhub/runner-k6:latest',
  newman: env.NEWMAN_RUNNER_IMAGE ?? 'testhub/runner-newman:latest',
};
const NETWORK = env.SANDBOX_NETWORK ?? 'testhub_sandbox';
const WORKSPACE =
  (env.WORKSPACE_MODE ?? 'volume') === 'bind'
    ? { mode: 'bind' as const, hostDir: env.WORKSPACE_HOST_DIR ?? '' }
    : { mode: 'volume' as const, volume: env.WORKSPACE_VOLUME ?? 'testhub_workspaces' };
const LIMITS = {
  memoryMb: Number(env.SANDBOX_MEMORY_MB ?? 2048),
  cpus: Number(env.SANDBOX_CPUS ?? 2),
  pids: Number(env.SANDBOX_PIDS ?? 1024),
};
const MAX_TIMEOUT_SEC = Number(env.SANDBOX_MAX_TIMEOUT_SEC ?? 7200);
const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

const running = new Map<string, { proc: ChildProcess; killed: boolean }>();

function authorized(req: IncomingMessage) {
  const got = Buffer.from(String(req.headers['x-runner-token'] ?? ''));
  const want = Buffer.from(TOKEN);
  return got.length === want.length && timingSafeEqual(got, want);
}

async function readJson(req: IncomingMessage, limit = 2 * 1024 * 1024): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new Error('payload too large');
    chunks.push(c as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function docker(args: string[]) {
  return new Promise<number>((resolve) => {
    const p = spawn('docker', args, { stdio: 'ignore' });
    p.on('close', (c) => resolve(c ?? 1));
    p.on('error', () => resolve(1));
  });
}

interface RunRequest {
  runId: string;
  image: string;
  command: string[];
  env: Record<string, string>;
  timeoutSec: number;
  resources?: { cpus: number; memoryMb: number };
}

function validate(body: unknown): RunRequest {
  const b = body as RunRequest;
  if (!b || !RUN_ID_RE.test(b.runId)) throw new Error('invalid runId');
  if (!IMAGES[b.image]) throw new Error('image not allowed');
  if (!Array.isArray(b.command) || !b.command.every((c) => typeof c === 'string')) throw new Error('invalid command');
  for (const [k, v] of Object.entries(b.env ?? {})) {
    if (!ENV_KEY_RE.test(k) || typeof v !== 'string' || v.includes('\n')) throw new Error(`invalid env ${k}`);
  }
  if (b.image === 'k6' && (!b.resources || !Number.isFinite(b.resources.cpus) || b.resources.cpus < 0.5 || b.resources.cpus > 16 || !Number.isInteger(b.resources.memoryMb) || b.resources.memoryMb < 256 || b.resources.memoryMb > 16384)) {
    throw new Error('invalid k6 resource limits');
  }
  return { ...b, env: b.env ?? {}, timeoutSec: Math.min(Math.max(10, Number(b.timeoutSec) || 1800), b.image === 'k6' ? 86403 : MAX_TIMEOUT_SEC) };
}

async function handleRun(req: IncomingMessage, res: ServerResponse) {
  let run: RunRequest;
  try {
    run = validate(await readJson(req));
  } catch (e) {
    res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: (e as Error).message }));
    return;
  }
  if (running.has(run.runId)) {
    res.writeHead(409).end(JSON.stringify({ error: 'already running' }));
    return;
  }
  // Secrets go through a 0600 env file (not argv) that is removed as soon as the container has started.
  const dir = await mkdtemp(join(tmpdir(), 'th-env-'));
  const envFile = join(dir, 'env');
  await writeFile(envFile, Object.entries(run.env).map(([k, v]) => `${k}=${v}`).join('\n'), { mode: 0o600 });

  const args = dockerRunArgs({
    runId: run.runId,
    image: IMAGES[run.image]!,
    command: run.command,
    envFile,
    limits: run.image === 'k6' ? { ...LIMITS, ...run.resources } : LIMITS,
    network: NETWORK,
    workspace: WORKSPACE,
    shmMb: run.image === 'playwright' ? 1024 : 64,
  });
  res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' });
  const send = (o: object) => res.write(JSON.stringify(o) + '\n');

  const proc = spawn('docker', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  const entry = { proc, killed: false };
  running.set(run.runId, entry);
  setTimeout(() => rm(dir, { recursive: true, force: true }), 5000);

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    void docker(['kill', `testhub-run-${run.runId}`]);
  }, run.timeoutSec * 1000);

  proc.stdout.on('data', (d: Buffer) => send({ t: 'out', d: d.toString('utf8') }));
  proc.stderr.on('data', (d: Buffer) => send({ t: 'err', d: d.toString('utf8') }));
  // If the worker goes away, the run must not continue unobserved.
  res.on('close', () => {
    if (running.has(run.runId)) void docker(['kill', `testhub-run-${run.runId}`]);
  });
  proc.on('error', (e) => send({ t: 'err', d: `controller: ${e.message}\n` }));
  proc.on('close', (code) => {
    clearTimeout(timer);
    running.delete(run.runId);
    send({ t: 'exit', code: code ?? -1, timedOut, killed: entry.killed });
    res.end();
  });
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, running: running.size }));
      return;
    }
    if (!authorized(req)) {
      res.writeHead(401).end();
      return;
    }
    if (req.method === 'POST' && url.pathname === '/runs') return await handleRun(req, res);
    const m = url.pathname.match(/^\/runs\/([a-z0-9-]+)$/);
    if (req.method === 'DELETE' && m) {
      const entry = running.get(m[1]!);
      if (entry) entry.killed = true;
      const code = await docker(['kill', `testhub-run-${m[1]}`]);
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ killed: code === 0 }));
      return;
    }
    res.writeHead(404).end();
  } catch (e) {
    if (!res.headersSent) res.writeHead(500).end(JSON.stringify({ error: (e as Error).message }));
  }
});

// Remove sandboxes orphaned by a controller crash.
void (async () => {
  const p = spawn('docker', ['ps', '-aq', '--filter', 'label=testhub.sandbox=1', '--filter', 'network=' + NETWORK]);
  let ids = '';
  p.stdout.on('data', (d) => (ids += d));
  p.on('close', () => {
    const list = ids.split('\n').filter(Boolean);
    if (list.length) void docker(['rm', '-f', ...list]);
  });
})();

server.listen(PORT, () => console.log(JSON.stringify({ msg: 'runner-controller listening', port: PORT, network: NETWORK, workspace: WORKSPACE.mode })));
