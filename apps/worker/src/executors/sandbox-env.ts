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
