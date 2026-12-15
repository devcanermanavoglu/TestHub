/** Sandbox egress proxy. Recorder requests can carry a short-lived grant for one project target. */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { createServer, request as httpRequest } from 'node:http';
import { BlockList, connect, isIP } from 'node:net';

const PORT = Number(process.env.PORT ?? 3128);
const ALLOW = (process.env.EGRESS_ALLOWLIST ?? '')
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);
const RECORDER_TOKEN = process.env.RECORDER_SERVICE_TOKEN;
const RECORDER_HEADER = 'x-testhub-recorder-egress';
const PLAYWRIGHT_PORT = 3129;
const PROXY_CHALLENGE = 'Basic realm="TestHub Playwright"';
const BLOCKED_PORTS = new Set([22, 25, 2375, 2376, 5432, 6379]);

const nonPublic = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
] as const)
  nonPublic.addSubnet(address, prefix);
for (const [address, prefix] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
] as const) {
  nonPublic.addSubnet(address, prefix, 'ipv6');
}
const globalIPv6 = new BlockList();
globalIPv6.addSubnet('2000::', 3, 'ipv6');

export function hostAllowed(host: string, allow = ALLOW): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  if (isIP(h) && !allow.includes(h)) return false;
  return allow.some((a) => (a.startsWith('*.') ? h.endsWith(a.slice(1)) || h === a.slice(2) : h === a));
}

function recorderAuthorized(hostname: string, port: number, grant: string | string[] | undefined) {
  if (!RECORDER_TOKEN || typeof grant !== 'string') return false;
  const parts = /^(\d{13})\.([0-9a-f]{64})$/.exec(grant);
  if (!parts) return false;
  const expires = Number(parts[1]);
  const now = Date.now();
  if (expires <= now || expires > now + 30000) return false;
  const expected = createHmac('sha256', RECORDER_TOKEN)
    .update(`recorder-egress:${hostname.toLowerCase()}:${port}:${expires}`)
    .digest();
  return timingSafeEqual(expected, Buffer.from(parts[2]!, 'hex'));
}

function playwrightHosts(authorization: string | undefined): string[] | null {
  if (!RECORDER_TOKEN || !authorization?.startsWith('Basic ')) return null;
  const credential = Buffer.from(authorization.slice(6), 'base64').toString('utf8');
  const parts = /^testhub-playwright:([\w-]+)\.([0-9a-f]{64})$/.exec(credential);
  const [, payload, signature] = parts ?? [];
  if (!payload || !signature) return null;
  const expected = createHmac('sha256', RECORDER_TOKEN).update(`playwright-egress:${payload}`).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) return null;
  try {
    const { expires, hosts } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    const now = Date.now();
    return Number.isSafeInteger(expires) &&
      expires > now &&
      expires <= now + 7_260_000 &&
      Array.isArray(hosts) &&
      hosts.length <= 100 &&
      hosts.every((host) => typeof host === 'string')
      ? hosts
      : null;
  } catch {
    return null;
  }
}

async function destination(
  target: URL,
  port: number,
  grant: string | string[] | undefined,
  hosts?: string[],
) {
  if (
    target.username ||
    target.password ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    BLOCKED_PORTS.has(port)
  )
    return null;
  const hostname = target.hostname.replace(/^\[|\]$/g, '');
  if (hostAllowed(hostname)) return hostname;
  if (hosts ? !hostAllowed(hostname, hosts) : !recorderAuthorized(hostname, port, grant)) return null;

  // Select and connect to a public DNS result so it cannot change between validation and use.
  const addresses = await lookup(hostname, { all: true });
  return (
    addresses.find(({ address, family }) =>
      family === 4
        ? !nonPublic.check(address, 'ipv4')
        : globalIPv6.check(address, 'ipv6') && !nonPublic.check(address, 'ipv6'),
    )?.address ?? null
  );
}

const deny = 'HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n';
const unavailable = 'HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n';

if (require.main === module) {
  const server = proxyServer(false);
  server.listen(PORT, () =>
    console.log(JSON.stringify({ msg: 'egress proxy listening', port: PORT, allow: ALLOW })),
  );
  proxyServer(true).listen(PLAYWRIGHT_PORT);
}

function proxyServer(playwright: boolean) {
  const server = createServer({ maxHeaderSize: 64 * 1024 }, async (req, res) => {
    const hosts = playwright ? playwrightHosts(req.headers['proxy-authorization']) : null;
    if (playwright && !hosts) return res.writeHead(407, { 'proxy-authenticate': PROXY_CHALLENGE }).end();
    if (!URL.canParse(req.url ?? '')) return res.writeHead(400).end('bad request');
    const target = new URL(req.url!);
    if (target.protocol !== 'http:') return res.writeHead(400).end('bad request');
    const port = Number(target.port || 80);
    const headers = { ...req.headers };
    const grant = headers[RECORDER_HEADER];
    delete headers[RECORDER_HEADER];
    delete headers['proxy-authorization'];
    if (grant || playwright) headers.host = target.host;
    let host: string | null;
    try {
      host = await destination(target, port, grant, hosts ?? undefined);
    } catch {
      return res.writeHead(502).end();
    }
    if (!host)
      return res.writeHead(403).end(`TestHub egress blocked: ${target.hostname} is not allowlisted\n`);
    const upstream = httpRequest(
      { host, port, path: target.pathname + target.search, method: req.method, headers },
      (up) => {
        res.writeHead(up.statusCode ?? 502, up.headers);
        up.pipe(res);
      },
    );
    upstream.on('error', () => (res.headersSent ? res.destroy() : res.writeHead(502).end()));
    req.pipe(upstream);
  });

  server.on('connect', async (req, socket, head) => {
    const hosts = playwright ? playwrightHosts(req.headers['proxy-authorization']) : null;
    if (playwright && !hosts) {
      return socket.end(
        `HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: ${PROXY_CHALLENGE}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
      );
    }
    const authority = 'https://' + req.url;
    if (!URL.canParse(authority)) return socket.end(deny);
    const target = new URL(authority);
    if (target.pathname !== '/' || target.search || target.hash) return socket.end(deny);
    const port = Number(target.port || 443);
    let host: string | null;
    try {
      host = await destination(target, port, req.headers[RECORDER_HEADER], hosts ?? undefined);
    } catch {
      return socket.end(unavailable);
    }
    if (!host) return socket.end(deny);
    if (socket.destroyed) return;
    let tunnelEstablished = false;
    const up = connect(port, host, () => {
      tunnelEstablished = true;
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      up.write(head);
      up.pipe(socket);
      socket.pipe(up);
    });
    up.on('error', () => (tunnelEstablished ? socket.destroy() : socket.end(unavailable)));
    socket.on('error', () => up.destroy());
    socket.on('close', () => up.destroy());
  });

  return server;
}
