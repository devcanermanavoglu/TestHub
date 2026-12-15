/** Normalizes a (dereferenced) Swagger 2.0 / OpenAPI 3.0 / 3.1 document into endpoints, and diffs two endpoint sets. */
import { HTTP_METHODS, mergeAllOf, schemaType, type JsonSchema, type OaEndpoint, type OaMedia, type OaParam, type OaSecurity } from './openapi';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Doc = Record<string, any>;

export class OpenApiFormatError extends Error {}

export interface SpecInfo {
  title: string;
  apiVersion: string;
  description: string | null;
  specVersion: string;
  baseUrl: string | null;
  authTypes: string[];
  schemaCount: number;
  tags: string[];
}

export function specVersionOf(doc: Doc): string {
  if (typeof doc?.swagger === 'string' && doc.swagger.startsWith('2.')) return doc.swagger;
  if (typeof doc?.openapi === 'string' && /^3\.[01]\./.test(doc.openapi)) return doc.openapi;
  throw new OpenApiFormatError('Not a Swagger 2.0 or OpenAPI 3.0/3.1 document (missing "swagger" / "openapi" version)');
}

const isV2 = (doc: Doc) => specVersionOf(doc).startsWith('2.');

export function specInfo(doc: Doc): SpecInfo {
  const v = specVersionOf(doc);
  let baseUrl: string | null = null;
  if (isV2(doc)) {
    if (doc.host) baseUrl = `${(doc.schemes?.[0] ?? 'https') as string}://${doc.host as string}${(doc.basePath ?? '') as string}`.replace(/\/$/, '');
  } else {
    const s = doc.servers?.[0];
    if (s?.url) baseUrl = String(s.url).replace(/\{([^}]+)\}/g, (_: string, k: string) => String(s.variables?.[k]?.default ?? k)).replace(/\/$/, '');
  }
  return {
    title: String(doc.info?.title ?? 'Untitled API'),
    apiVersion: String(doc.info?.version ?? ''),
    description: doc.info?.description ? String(doc.info.description) : null,
    specVersion: v,
    baseUrl,
    authTypes: securitySchemes(doc).map((s) => (s.type === 'http' ? `http ${s.scheme ?? ''}`.trim() : s.type)).filter((x, i, a) => a.indexOf(x) === i),
    schemaCount: Object.keys((isV2(doc) ? doc.definitions : doc.components?.schemas) ?? {}).length,
    tags: (doc.tags ?? []).map((t: any) => String(t.name)),
  };
}

function securitySchemes(doc: Doc): OaSecurity[] {
  const defs: Record<string, any> = (isV2(doc) ? doc.securityDefinitions : doc.components?.securitySchemes) ?? {};
  return Object.entries(defs).map(([name, d]) => {
    if (isV2(doc) && d.type === 'basic') return { name, type: 'http', scheme: 'basic' };
    return { name, type: String(d.type), scheme: d.scheme, in: d.in, paramName: d.name };
  });
}

/** Swagger 2 parameter/schema → OpenAPI 3 shape. */
function v2Schema(p: any): JsonSchema {
  const { name: _n, in: _i, required: _r, description: _d, ...rest } = p ?? {};
  return rest as JsonSchema;
}

export function extractEndpoints(doc: Doc): OaEndpoint[] {
  const v2 = isV2(doc);
  const schemes = new Map(securitySchemes(doc).map((s) => [s.name, s]));
  const globalSec: any[] = doc.security ?? [];
  const out: OaEndpoint[] = [];
  let order = 0;
  for (const [path, item] of Object.entries<any>(doc.paths ?? {})) {
    if (!item || typeof item !== 'object') continue;
    const shared: any[] = item.parameters ?? [];
    for (const m of HTTP_METHODS) {
      const op = item[m.toLowerCase()];
      if (!op) continue;
      const rawParams = [...shared.filter((sp) => !(op.parameters ?? []).some((p: any) => p.name === sp.name && p.in === sp.in)), ...(op.parameters ?? [])];
      const parameters: OaParam[] = [];
      let requestBody: OaEndpoint['requestBody'] = null;
      const formFields: Record<string, JsonSchema> = {};
      const formRequired: string[] = [];
      for (const p of rawParams) {
        if (!p || typeof p !== 'object') continue;
        if (v2 && p.in === 'body') {
          const consumes: string[] = op.consumes ?? doc.consumes ?? ['application/json'];
          requestBody = { required: !!p.required, content: Object.fromEntries(consumes.map((c) => [c, { schema: p.schema, example: p['x-example'] }])) };
        } else if (v2 && p.in === 'formData') {
          formFields[p.name] = v2Schema(p);
          if (p.required) formRequired.push(p.name);
        } else if (['query', 'path', 'header', 'cookie'].includes(p.in)) {
          parameters.push({
            name: String(p.name),
            in: p.in,
            required: !!p.required || p.in === 'path',
            schema: v2 ? v2Schema(p) : p.schema,
            example: p.example ?? p['x-example'] ?? (p.examples ? (Object.values(p.examples)[0] as any)?.value : undefined),
            description: p.description,
          });
        }
      }
      if (Object.keys(formFields).length) {
        const ct = (op.consumes ?? doc.consumes ?? []).find((c: string) => c.includes('form')) ?? 'application/x-www-form-urlencoded';
        requestBody = { required: formRequired.length > 0, content: { [ct]: { schema: { type: 'object', properties: formFields, required: formRequired } } } };
      }
      if (!v2 && op.requestBody) {
        const content: Record<string, OaMedia> = {};
        for (const [ct, media] of Object.entries<any>(op.requestBody.content ?? {})) {
          content[ct] = { schema: media.schema, example: media.example ?? (media.examples ? (Object.values(media.examples)[0] as any)?.value : undefined) };
        }
        requestBody = { required: !!op.requestBody.required, content };
      }
      const responses: OaEndpoint['responses'] = {};
      for (const [code, r] of Object.entries<any>(op.responses ?? {})) {
        if (v2) {
          const produces: string[] = op.produces ?? doc.produces ?? ['application/json'];
          responses[code] = { description: r?.description, content: r?.schema ? Object.fromEntries(produces.map((c) => [c, { schema: r.schema }])) : undefined };
        } else {
          responses[code] = {
            description: r?.description,
            content: r?.content ? Object.fromEntries(Object.entries<any>(r.content).map(([ct, md]) => [ct, { schema: md.schema, example: md.example }])) : undefined,
          };
        }
      }
      const security = ((op.security ?? globalSec) as any[])
        .flatMap((req) => Object.keys(req ?? {}))
        .map((name) => schemes.get(name))
        .filter((x): x is OaSecurity => !!x);
      out.push({
        key: `${m} ${path}`,
        operationId: op.operationId ?? null,
        method: m,
        path,
        summary: op.summary ?? null,
        description: op.description ?? null,
        tags: op.tags?.length ? op.tags.map(String) : [path.split('/').filter(Boolean)[0] ?? 'default'],
        deprecated: !!op.deprecated,
        parameters,
        requestBody,
        responses,
        security,
        order: order++,
      });
    }
  }
  return out;
}

// ───────────── sync diff ─────────────

export interface EndpointChange {
  key: string;
  changes: string[];
  newRequired: string[];
  removedFields: string[];
  typeChanges: { field: string; from: string; to: string }[];
  responseChanged: boolean;
  deprecated: boolean;
  breaking: boolean;
}
export interface SpecDiff {
  added: string[];
  removed: string[];
  modified: EndpointChange[];
  deprecated: string[];
  breaking: string[];
}

type Fields = Map<string, { type: string; required: boolean }>;
function fieldsOf(s: JsonSchema | undefined, prefix = '', out: Fields = new Map(), depth = 0): Fields {
  if (!s || s.$ref || depth > 5) return out;
  const m = mergeAllOf(s);
  const req = new Set(m.required ?? []);
  for (const [k, p] of Object.entries(m.properties ?? {})) {
    const name = prefix ? `${prefix}.${k}` : k;
    out.set(name, { type: schemaType(p), required: req.has(k) });
    fieldsOf(p, name, out, depth + 1);
  }
  if (m.items) fieldsOf(m.items, `${prefix}[]`, out, depth + 1);
  return out;
}
const bodySchema = (e: OaEndpoint) => {
  const c = e.requestBody?.content ?? {};
  const k = Object.keys(c).find((x) => x.includes('json')) ?? Object.keys(c)[0];
  return k ? c[k]?.schema : undefined;
};
const paramFields = (e: OaEndpoint): Fields =>
  new Map(e.parameters.map((p) => [`${p.in}:${p.name}`, { type: schemaType(p.schema ?? {}), required: !!p.required }]));
const stable = (v: unknown) => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));

export function diffSpecs(before: OaEndpoint[], after: OaEndpoint[]): SpecDiff {
  const a = new Map(before.map((e) => [e.key, e]));
  const b = new Map(after.map((e) => [e.key, e]));
  const added = [...b.keys()].filter((k) => !a.has(k));
  const removed = [...a.keys()].filter((k) => !b.has(k));
  const modified: EndpointChange[] = [];
  for (const [key, nb] of b) {
    const ob = a.get(key);
    if (!ob) continue;
    const of = new Map([...fieldsOf(bodySchema(ob)), ...paramFields(ob)]);
    const nf = new Map([...fieldsOf(bodySchema(nb)), ...paramFields(nb)]);
    const newRequired = [...nf].filter(([k, v]) => v.required && !of.get(k)?.required).map(([k]) => k);
    const removedFields = [...of.keys()].filter((k) => !nf.has(k));
    const typeChanges = [...nf].filter(([k, v]) => of.has(k) && of.get(k)!.type !== v.type).map(([k, v]) => ({ field: k, from: of.get(k)!.type, to: v.type }));
    const responseChanged = stable(ob.responses) !== stable(nb.responses);
    const deprecated = nb.deprecated && !ob.deprecated;
    const changes: string[] = [];
    if (newRequired.length) changes.push(`new required: ${newRequired.join(', ')}`);
    if (removedFields.length) changes.push(`removed: ${removedFields.join(', ')}`);
    for (const t of typeChanges) changes.push(`${t.field}: ${t.from} → ${t.to}`);
    if (responseChanged) changes.push('response schema changed');
    if (deprecated) changes.push('deprecated');
    const otherChange = !changes.length && stable({ ...ob, order: 0 }) !== stable({ ...nb, order: 0 });
    if (otherChange) changes.push('description / metadata changed');
    if (!changes.length) continue;
    const breaking = newRequired.length > 0 || removedFields.length > 0 || typeChanges.length > 0;
    modified.push({ key, changes, newRequired, removedFields, typeChanges, responseChanged, deprecated, breaking });
  }
  return {
    added,
    removed,
    modified,
    deprecated: modified.filter((m) => m.deprecated).map((m) => m.key),
    breaking: [...removed, ...modified.filter((m) => m.breaking).map((m) => m.key)],
  };
}
