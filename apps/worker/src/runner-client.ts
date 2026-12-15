import { env } from './context';

export interface RunResult {
  code: number;
  timedOut: boolean;
  killed: boolean;
}

export class InfrastructureError extends Error {}

/**
 * Starts a sandbox through the runner controller and streams its output line by line.
 * Throws InfrastructureError when the controller or container fails before producing an exit code.
 */
export async function runSandbox(opts: {
  runId: string;
  image: 'playwright' | 'newman' | 'k6';
  command: string[];
  env: Record<string, string>;
  timeoutSec: number;
  resources?: { cpus: number; memoryMb: number };
  onLine: (line: string, stream: 'stdout' | 'stderr') => void;
}): Promise<RunResult> {
  let res: Response;
  try {
    res = await fetch(`${env.RUNNER_CONTROLLER_URL}/runs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-runner-token': env.RUNNER_CONTROLLER_TOKEN },
      body: JSON.stringify({ runId: opts.runId, image: opts.image, command: opts.command, env: opts.env, timeoutSec: opts.timeoutSec, resources: opts.resources }),
    });
  } catch (e) {
    throw new InfrastructureError(`Runner controller unreachable: ${(e as Error).message}`);
  }
  if (!res.ok || !res.body) throw new InfrastructureError(`Runner controller rejected run: HTTP ${res.status} ${await res.text()}`);

  const partial = { stdout: '', stderr: '' };
  const emitText = (stream: 'stdout' | 'stderr', text: string) => {
    const buf = partial[stream] + text;
    const lines = buf.split('\n');
    partial[stream] = lines.pop() ?? '';
    for (const l of lines) opts.onLine(l.replace(/\r$/, ''), stream);
  };

  let exit: RunResult | null = null;
  const decoder = new TextDecoder();
  let pending = '';
  try {
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      pending += decoder.decode(chunk, { stream: true });
      const msgs = pending.split('\n');
      pending = msgs.pop() ?? '';
      for (const m of msgs) {
        if (!m) continue;
        const msg = JSON.parse(m) as { t: 'out' | 'err' | 'exit'; d?: string; code?: number; timedOut?: boolean; killed?: boolean };
        if (msg.t === 'out') emitText('stdout', msg.d ?? '');
        else if (msg.t === 'err') emitText('stderr', msg.d ?? '');
        else exit = { code: msg.code ?? -1, timedOut: !!msg.timedOut, killed: !!msg.killed };
      }
    }
  } catch (e) {
    throw new InfrastructureError(`Lost connection to runner controller: ${(e as Error).message}`);
  }
  for (const s of ['stdout', 'stderr'] as const) if (partial[s]) opts.onLine(partial[s], s);
  if (!exit) throw new InfrastructureError('Runner controller closed the stream without an exit code');
  // docker run exits 125-127 when the container could not be created/started.
  if (exit.code >= 125 && exit.code <= 127 && !exit.killed && !exit.timedOut) {
    throw new InfrastructureError(`Sandbox failed to start (docker exit ${exit.code})`);
  }
  return exit;
}

export async function killSandbox(runId: string) {
  await fetch(`${env.RUNNER_CONTROLLER_URL}/runs/${runId}`, {
    method: 'DELETE',
    headers: { 'x-runner-token': env.RUNNER_CONTROLLER_TOKEN },
  }).catch(() => undefined);
}
