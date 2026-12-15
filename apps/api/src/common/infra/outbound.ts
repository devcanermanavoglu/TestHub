import { BadRequestException } from '@nestjs/common';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { fetch, ProxyAgent, type Dispatcher } from 'undici';
import { hostAllowed } from '@testhub/shared-types';
import { config } from './config';

const proxy: Dispatcher | undefined = config.OUTBOUND_PROXY ? new ProxyAgent(config.OUTBOUND_PROXY) : undefined;

const PRIVATE = [/^127\./, /^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^169\.254\./, /^0\./, /^::1$/, /^fc/i, /^fd/i, /^fe80/i];

/**
 * Fetches a user-supplied URL for the server (OpenAPI import). Only hosts on the project's allowlist,
 * at most 3 redirects (each re-checked), 10 MB, 15 s. In Docker everything goes through the egress
 * allowlist proxy; without a proxy, private addresses are refused unless explicitly allowlisted.
 */
export async function fetchAllowed(url: string, allow: readonly string[], opts: { maxBytes?: number; accept?: string } = {}) {
  const maxBytes = opts.maxBytes ?? 10 * 1024 * 1024;
  let current = url;
  for (let hop = 0; hop < 4; hop++) {
    let u: URL;
    try {
      u = new URL(current);
    } catch {
      throw new BadRequestException(`Invalid URL: ${current}`);
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new BadRequestException('Only http(s) URLs are supported');
    if (u.username || u.password) throw new BadRequestException('URLs with credentials are not supported');
    if (!hostAllowed(u.hostname, allow)) {
      throw new BadRequestException(`${u.hostname} is not in this project's allowed target hosts (Project settings → Allowed hosts)`);
    }
    if (!proxy) {
      const addrs = isIP(u.hostname) ? [u.hostname] : (await lookup(u.hostname, { all: true }).catch(() => [])).map((a) => a.address);
      if (addrs.some((a) => PRIVATE.some((r) => r.test(a))) && !allow.includes(u.hostname)) throw new BadRequestException(`${u.hostname} resolves to a private address`);
    }
    const res = await fetch(u, {
      redirect: 'manual',
      dispatcher: proxy,
      signal: AbortSignal.timeout(15_000),
      headers: { accept: opts.accept ?? 'application/json, application/yaml, text/yaml, text/html;q=0.5, */*;q=0.1', 'user-agent': 'TestHub-OpenAPI-Import' },
    }).catch((e: Error) => {
      throw new BadRequestException(`Could not fetch ${u.href}: ${e.message}`);
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      current = new URL(res.headers.get('location')!, u).href;
      continue;
    }
    if (res.status === 403 && (await res.clone().text()).includes('TestHub egress blocked')) {
      throw new BadRequestException(`${u.hostname} is blocked by the egress allowlist (EGRESS_ALLOWLIST)`);
    }
    if (!res.ok) throw new BadRequestException(`${u.href} answered HTTP ${res.status}`);
    const reader = res.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new BadRequestException(`Response is larger than ${Math.round(maxBytes / 1024 / 1024)} MB`);
      }
      chunks.push(value);
    }
    return { url: u.href, contentType: res.headers.get('content-type') ?? '', body: Buffer.concat(chunks).toString('utf8') };
  }
  throw new BadRequestException('Too many redirects');
}
