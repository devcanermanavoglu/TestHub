import { BadRequestException } from '@nestjs/common';
import SwaggerParserModule from '@apidevtools/swagger-parser';
import { parse as parseYaml } from 'yaml';
import {
  extractEndpoints,
  OpenApiFormatError,
  specInfo,
  specVersionOf,
  type OaEndpoint,
  type SpecInfo,
} from '@testhub/shared-types';
import { fetchAllowed } from '../../common/infra/outbound';

const SwaggerParser = ((SwaggerParserModule as unknown as { default?: typeof SwaggerParserModule }).default ??
  SwaggerParserModule) as typeof SwaggerParserModule;

export interface LoadedSpec {
  doc: Record<string, unknown>;
  info: SpecInfo;
  endpoints: OaEndpoint[];
  resolvedUrl: string | null;
}

export function parseSpecText(text: string): Record<string, unknown> {
  const t = text.trim();
  if (!t) throw new BadRequestException('The document is empty');
  try {
    const v = t.startsWith('{') ? JSON.parse(t) : parseYaml(t, { maxAliasCount: 100 });
    if (!v || typeof v !== 'object') throw new Error('not an object');
    return v as Record<string, unknown>;
  } catch (e) {
    throw new BadRequestException(`Not valid JSON or YAML: ${(e as Error).message}`);
  }
}

/** Replaces object cycles left by full dereferencing with {$ref: "#circular"} so the result serializes. */
export function decycle<T>(value: T, maxDepth = 40, maxNodes = Infinity): T {
  let nodes = 0;
  const walk = (v: unknown, stack: Set<object>, depth: number): unknown => {
    if (++nodes > maxNodes) throw new RangeError('node budget exceeded');
    if (!v || typeof v !== 'object') return v;
    // Arrays (anyOf, enum, required…) keep their type; the placeholder goes on the objects inside them.
    if (Array.isArray(v) && depth > maxDepth) return v.map((x) => walk(x, stack, depth + 1));
    if (stack.has(v) || depth > maxDepth) return { $ref: '#circular' };
    stack.add(v);
    const out = Array.isArray(v)
      ? v.map((x) => walk(x, stack, depth + 1))
      : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, stack, depth + 1)]));
    stack.delete(v);
    return out;
  };
  return walk(value, new Set(), 0) as T;
}

/**
 * Shared schemas are copied at every use, so heavily cross-linked specs (e.g. Stripe) grow
 * exponentially with depth. Expand as deep as fits the node budget; deeper parts become {$ref: "#circular"}.
 */
export function decycleWithinBudget<T>(value: T, maxNodes = 4_000_000): T {
  for (const depth of [40, 24, 20, 18, 16, 14, 12]) {
    try {
      return decycle(value, depth, maxNodes);
    } catch (e) {
      if (!(e instanceof RangeError)) throw e;
    }
  }
  throw new BadRequestException('The OpenAPI document is too large or too deeply cross-referenced to import');
}

/** Common locations of the OpenAPI document behind a Swagger UI / docs URL. */
function candidateUrls(pageUrl: string, html: string): string[] {
  const out: string[] = [];
  const base = new URL(pageUrl);
  for (const m of html.matchAll(
    /(?:url|configUrl)\s*[:=]\s*["'`]([^"'`]+\.(?:json|ya?ml)[^"'`]*|[^"'`]*(?:api-docs|openapi|swagger)[^"'`]*)["'`]/gi,
  ))
    out.push(m[1]!);
  for (const m of html.matchAll(/src=["']([^"']*swagger-initializer\.js)["']/gi)) out.push(m[1]!);
  const dir = base.pathname.replace(/[^/]*$/, '');
  for (const p of [
    'openapi.json',
    'swagger.json',
    'openapi.yaml',
    'api-json',
    'v3/api-docs',
    'api-docs',
    'swagger/v1/swagger.json',
    'docs-json',
  ]) {
    out.push(dir + p, '/' + p);
  }
  return [...new Set(out.map((u) => new URL(u, base).href))].filter((u) => new URL(u).host === base.host);
}

const looksLikeSpec = (v: unknown) => !!v && typeof v === 'object' && ('openapi' in v || 'swagger' in v);

async function fromUrl(url: string, allow: string[]): Promise<{ doc: Record<string, unknown>; url: string }> {
  const first = await fetchAllowed(url, allow);
  const isHtml = first.contentType.includes('html') || /^\s*</.test(first.body);
  if (!isHtml) return { doc: parseSpecText(first.body), url: first.url };
  // Swagger UI page: look for the document it loads.
  const tried: string[] = [];
  for (const cand of candidateUrls(first.url, first.body).slice(0, 14)) {
    tried.push(cand);
    try {
      const r = await fetchAllowed(cand, allow);
      if (cand.endsWith('swagger-initializer.js')) {
        const inner = candidateUrls(r.url, r.body)
          .filter((u) => !tried.includes(u))
          .slice(0, 4);
        for (const u of inner) {
          const rr = await fetchAllowed(u, allow).catch(() => null);
          const d = rr && !/^\s*</.test(rr.body) ? safeParse(rr.body) : null;
          if (looksLikeSpec(d)) return { doc: d!, url: rr!.url };
        }
        continue;
      }
      if (/^\s*</.test(r.body)) continue;
      const d = safeParse(r.body);
      if (looksLikeSpec(d)) return { doc: d!, url: r.url };
    } catch {
      /* try next */
    }
  }
  throw new BadRequestException(
    'This looks like a documentation page and no OpenAPI document was found behind it. Enter the URL of the JSON/YAML document directly.',
  );
}
const safeParse = (t: string) => {
  try {
    return parseSpecText(t);
  } catch {
    return null;
  }
};

export async function loadSpec(
  input: { url?: string; content?: string },
  allow: string[],
): Promise<LoadedSpec> {
  let doc: Record<string, unknown>;
  let resolvedUrl: string | null = null;
  if (input.url) {
    const r = await fromUrl(input.url, allow);
    doc = r.doc;
    resolvedUrl = r.url;
  } else if (input.content) doc = parseSpecText(input.content);
  else throw new BadRequestException('Provide a URL, a file or the document text');
  try {
    specVersionOf(doc);
  } catch (e) {
    if (e instanceof OpenApiFormatError) throw new BadRequestException(e.message);
    throw e;
  }
  let linked: Record<string, unknown>;
  try {
    // external: false — never follow $refs to other files/URLs (no server-side requests from document content).
    linked = (await SwaggerParser.dereference(structuredClone(doc) as never, {
      resolve: { external: false },
      dereference: { circular: true },
    })) as Record<string, unknown>;
  } catch (e) {
    throw new BadRequestException(`Invalid OpenAPI document: ${(e as Error).message}`);
  }
  const deref = decycleWithinBudget(linked);
  const info = specInfo(deref);
  if (!info.baseUrl && resolvedUrl) info.baseUrl = new URL(resolvedUrl).origin;
  else if (info.baseUrl?.startsWith('/') && resolvedUrl)
    info.baseUrl = new URL(info.baseUrl, resolvedUrl).href.replace(/\/$/, '');
  return { doc: deref, info, endpoints: extractEndpoints(deref), resolvedUrl };
}
