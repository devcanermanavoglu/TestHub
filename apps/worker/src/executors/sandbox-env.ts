import { createHmac } from 'node:crypto';
import { prisma } from '../context';

/**
 * Environment handed to user code. Only the selected test environment's variables plus runtime plumbing —
 * never the platform's own secrets (DB, Redis, JWT, encryption key).
 */
export function sandboxEnv(vars: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(vars)) {
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) && !k.startsWith('TESTHUB_') && !v.includes('\n')) out[k] = v;
  }
  out.CI = '1';
  out.FORCE_COLOR = '0';
  out.NODE_OPTIONS = '--max-old-space-size=1536';
  const proxy = process.env.SANDBOX_EGRESS_PROXY;
  if (proxy) {
    out.HTTP_PROXY = out.HTTPS_PROXY = out.http_proxy = out.https_proxy = proxy;
    out.NO_PROXY = out.no_proxy = process.env.SANDBOX_NO_PROXY ?? 'localhost,127.0.0.1';
  }
  return out;
}

/**
 * Proxy credentials scoped to the project's allowed hosts (Project settings → Allowed hosts), signed for the
 * egress proxy's 3129 listener and valid for `ttlMs`. Null when the project lists no hosts or the proxy is not
 * the bundled one; the run then falls back to the global EGRESS_ALLOWLIST on 3128.
 */
export async function projectEgress(projectId: string, ttlMs: number, secrets: string[]) {
  const token = process.env.RECORDER_SERVICE_TOKEN;
  const sandboxProxy = process.env.SANDBOX_EGRESS_PROXY;
  if (!token || !sandboxProxy) return null;
  const scoped = new URL(sandboxProxy);
  if (scoped.hostname !== 'egress-proxy' || scoped.port !== '3128') return null;
  const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { allowedHosts: true } });
  const hosts = project.allowedHosts.filter((host) => host.length <= 253).map((host) => host.toLowerCase());
  if (!hosts.length) return null;
  const expires = Date.now() + ttlMs;
  const payload = Buffer.from(JSON.stringify({ expires, hosts })).toString('base64url');
  const signature = createHmac('sha256', token).update(`playwright-egress:${payload}`).digest('hex');
  const password = `${payload}.${signature}`;
  secrets.push(password);
  scoped.port = '3129';
  return { server: scoped.origin, username: 'testhub-playwright', password };
}

/** sandboxEnv whose HTTP(S)_PROXY carries the project's allowed-host credentials (for tools that read proxy env vars). */
export async function projectSandboxEnv(vars: Record<string, string>, projectId: string, ttlMs: number, secrets: string[]) {
  const env = sandboxEnv(vars);
  const egress = await projectEgress(projectId, ttlMs, secrets);
  if (egress) {
    const u = new URL(egress.server);
    u.username = egress.username;
    u.password = egress.password;
    env.HTTP_PROXY = env.HTTPS_PROXY = env.http_proxy = env.https_proxy = u.href.replace(/\/$/, '');
  }
  return env;
}
