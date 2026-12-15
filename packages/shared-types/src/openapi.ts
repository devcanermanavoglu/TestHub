/**
 * OpenAPI → API test model. Pure functions shared by the API (import, generation, compile) and the web app (preview, editors).
 * Test cases compile to a Postman v2.1 collection so they run on the existing Newman executor.
 */
import type { PmCollection, PmItem } from './postman';

export interface JsonSchema {
  type?: string | string[];
  format?: string;
  enum?: unknown[];
  const?: unknown;
  example?: unknown;
  examples?: unknown;
  default?: unknown;
  nullable?: boolean;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  additionalProperties?: boolean | JsonSchema;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number | boolean;
  exclusiveMaximum?: number | boolean;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  pattern?: string;
  allOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  anyOf?: JsonSchema[];
  readOnly?: boolean;
  writeOnly?: boolean;
  deprecated?: boolean;
  description?: string;
  $ref?: string;
}

export interface OaParam {
  name: string;
  in: 'query' | 'path' | 'header' | 'cookie';
  required?: boolean;
  schema?: JsonSchema;
  example?: unknown;
  description?: string;
}
export interface OaMedia {
  schema?: JsonSchema;
  example?: unknown;
}
export interface OaSecurity {
  name: string;
  type: string;
  scheme?: string;
  in?: string;
  paramName?: string;
}
export interface OaEndpoint {
  key: string;
  operationId?: string | null;
  method: string;
  path: string;
  summary?: string | null;
  description?: string | null;
  tags: string[];
  deprecated: boolean;
  parameters: OaParam[];
  requestBody?: { required?: boolean; content: Record<string, OaMedia> } | null;
  responses: Record<string, { description?: string; content?: Record<string, OaMedia> }>;
  security: OaSecurity[];
  order: number;
}

export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'] as const;
export const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
export const isMutating = (method: string) => MUTATING_METHODS.has(method.toUpperCase());

// ───────────── request / assertion model ─────────────

export interface ApiKV {
  key: string;
  value: string;
  enabled?: boolean;
  description?: string;
}
export interface ApiAuth {
  type: 'none' | 'bearer' | 'basic' | 'apikey';
  token?: string;
  username?: string;
  password?: string;
  key?: string;
  value?: string;
  in?: 'header' | 'query';
}
/** Binary bodies are not offered: sandboxed runs have no way to receive the file. */
export type BodyMode = 'none' | 'json' | 'form-data' | 'urlencoded' | 'raw' | 'xml';
export interface ApiBody {
  mode: BodyMode;
  raw?: string;
  fields?: ApiKV[];
}
export interface ApiRequest {
  method: string;
  /** May contain {{variables}}, e.g. "{{baseUrl}}/users/{{userId}}" */
  url: string;
  query: ApiKV[];
  headers: ApiKV[];
  auth: ApiAuth;
  body: ApiBody;
}

export const ASSERTION_TYPES = {
  status_equals: { label: 'Status code equals', needs: ['expected'] },
  status_in: { label: 'Status code in', needs: ['expected'] },
  response_time_lt: { label: 'Response time less than (ms)', needs: ['expected'] },
  body_contains: { label: 'Response body contains', needs: ['expected'] },
  content_type: { label: 'Content-Type contains', needs: ['expected'] },
  jsonpath_exists: { label: 'JSON path exists', needs: ['path'] },
  jsonpath_equals: { label: 'JSON path equals', needs: ['path', 'expected'] },
  jsonpath_type: { label: 'JSON path type', needs: ['path', 'expected'] },
  array_length: { label: 'Array length equals', needs: ['path', 'expected'] },
  header_exists: { label: 'Header exists', needs: ['header'] },
  header_equals: { label: 'Header equals', needs: ['header', 'expected'] },
  schema: { label: 'Matches JSON schema', needs: ['schema'] },
  not_null: { label: 'Is not null', needs: ['path'] },
  is_empty: { label: 'Is empty', needs: ['path'] },
  gt: { label: 'Greater than', needs: ['path', 'expected'] },
  lt: { label: 'Less than', needs: ['path', 'expected'] },
} as const;
export type AssertionType = keyof typeof ASSERTION_TYPES;

export interface AssertionRule {
  id: string;
  type: AssertionType;
  /** JSONPath-like: $.data.items[0].id */
  path?: string;
  header?: string;
  expected?: string;
  schema?: JsonSchema;
}
export interface AssertionGroup {
  logic: 'AND' | 'OR';
  rules: (AssertionRule | AssertionGroup)[];
}
export const isGroup = (r: AssertionRule | AssertionGroup): r is AssertionGroup => 'logic' in r;

export interface Extraction {
  variable: string;
  from: 'body' | 'header' | 'status';
  /** JSONPath for body, header name for header */
  path: string;
  secret?: boolean;
}

export type TestCategory = 'positive' | 'negative' | 'boundary' | 'response' | 'business' | 'manual';
export interface ApiTestCaseInput {
  id?: string;
  name: string;
  category: TestCategory;
  description?: string;
  endpointKey?: string | null;
  request: ApiRequest;
  assertions: AssertionGroup;
  extractions: Extraction[];
  preRequestScript?: string | null;
  testScript?: string | null;
  enabled?: boolean;
  order?: number;
}

// ───────────── synthetic data ─────────────

/** The subset of @faker-js/faker we use; injected so shared-types stays dependency-free. */
export interface FakerLike {
  string: { uuid(): string; alphanumeric(n: number): string };
  internet: { email(o?: { provider?: string }): string; url(): string; ipv4(): string; username(): string };
  person: { fullName(): string; firstName(): string; lastName(): string };
  number: { int(o: { min: number; max: number }): number; float(o: { min: number; max: number; fractionDigits?: number }): number };
  datatype: { boolean(): boolean };
  date: { recent(): Date; past(): Date };
  lorem: { words(n?: number): string; sentence(): string };
  phone: { number(): string };
  location: { city(): string; streetAddress(): string; countryCode(): string };
  company: { name(): string };
}

/** Deterministic stand-in used when no faker instance is given (tests, server-side previews). */
export const simpleFaker = (seed = 1): FakerLike => {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
  const int = (min: number, max: number) => Math.floor(rnd() * (max - min + 1)) + min;
  const word = () => ['alpha', 'bravo', 'delta', 'echo', 'nova', 'orbit', 'pixel', 'quartz'][int(0, 7)]!;
  return {
    string: {
      uuid: () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => (c === 'x' ? int(0, 15) : (int(0, 15) & 0x3) | 0x8).toString(16)),
      alphanumeric: (n) => Array.from({ length: n }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[int(0, 35)]).join(''),
    },
    internet: { email: () => `test.user${int(1, 999)}@example.com`, url: () => `https://example.com/${word()}`, ipv4: () => `10.0.${int(0, 255)}.${int(1, 254)}`, username: () => `user${int(1, 9999)}` },
    person: { fullName: () => 'Test User', firstName: () => 'Test', lastName: () => 'User' },
    number: { int: (o) => int(o.min, o.max), float: (o) => Math.round((o.min + rnd() * (o.max - o.min)) * 100) / 100 },
    datatype: { boolean: () => rnd() > 0.5 },
    date: { recent: () => new Date(Date.UTC(2026, 0, int(1, 28))), past: () => new Date(Date.UTC(2025, int(0, 11), int(1, 28))) },
    lorem: { words: (n = 2) => Array.from({ length: n }, word).join(' '), sentence: () => `${word()} ${word()} ${word()}.` },
    phone: { number: () => `+1-555-01${int(10, 99)}` },
    location: { city: () => 'Springfield', streetAddress: () => `${int(1, 999)} Main St`, countryCode: () => 'US' },
    company: { name: () => 'Example Corp' },
  };
};

export function mergeAllOf(s: JsonSchema): JsonSchema {
  if (!s.allOf?.length) return s;
  const out: JsonSchema = { ...s, allOf: undefined, properties: { ...(s.properties ?? {}) }, required: [...(s.required ?? [])] };
  for (const part of s.allOf.map(mergeAllOf)) {
    Object.assign(out.properties!, part.properties ?? {});
    out.required!.push(...(part.required ?? []));
    out.type ??= part.type;
  }
  return out;
}

export const schemaType = (s: JsonSchema): string => {
  const t = Array.isArray(s.type) ? s.type.find((x) => x !== 'null') : s.type;
  if (t) return t;
  if (s.properties || s.allOf) return 'object';
  if (s.items) return 'array';
  if (s.enum?.length) return typeof s.enum[0];
  return 'string';
};

const firstExample = (s: JsonSchema): unknown => {
  if (s.example !== undefined) return s.example;
  if (Array.isArray(s.examples) && s.examples.length) return s.examples[0];
  return undefined;
};

/** Heuristic faker pick by property name when the schema says nothing more than "string". */
function byName(name: string, f: FakerLike): string | undefined {
  const n = name.toLowerCase();
  if (n.includes('email')) return f.internet.email({ provider: 'example.com' });
  if (n === 'name' || n.includes('fullname') || n.includes('full_name')) return f.person.fullName();
  if (n.includes('firstname') || n.includes('first_name')) return f.person.firstName();
  if (n.includes('lastname') || n.includes('last_name') || n === 'surname') return f.person.lastName();
  if (n.includes('phone')) return f.phone.number();
  if (n.includes('city')) return f.location.city();
  if (n.includes('address') || n.includes('street')) return f.location.streetAddress();
  if (n.includes('country')) return f.location.countryCode();
  if (n.includes('company')) return f.company.name();
  if (n.includes('username') || n === 'login') return f.internet.username();
  if (n.includes('url') || n.includes('website')) return f.internet.url();
  if (n.includes('password')) return `Pw-${f.string.alphanumeric(10)}!`;
  if (n.includes('description') || n.includes('comment')) return f.lorem.sentence();
  return undefined;
}

export interface GenerateOptions {
  faker?: FakerLike;
  /** only required properties of objects */
  requiredOnly?: boolean;
  depth?: number;
}

/** Priority: example → default → enum → format → constraints → faker. */
export function generateValue(schema: JsonSchema | undefined, name = '', o: GenerateOptions = {}): unknown {
  const f = o.faker ?? simpleFaker();
  const depth = o.depth ?? 0;
  if (!schema || schema.$ref || depth > 6) return schema?.$ref ? {} : null;
  const s = mergeAllOf(schema);
  const ex = firstExample(s);
  if (ex !== undefined) return ex;
  if (s.default !== undefined) return s.default;
  if (s.const !== undefined) return s.const;
  if (s.enum?.length) return s.enum.find((e) => e !== null) ?? s.enum[0];
  if (s.oneOf?.length || s.anyOf?.length) return generateValue((s.oneOf ?? s.anyOf)![0], name, { ...o, depth: depth + 1 });
  const t = schemaType(s);
  switch (t) {
    case 'object': {
      const out: Record<string, unknown> = {};
      const req = new Set(s.required ?? []);
      for (const [k, p] of Object.entries(s.properties ?? {})) {
        if (p.readOnly) continue;
        if (o.requiredOnly && !req.has(k)) continue;
        out[k] = generateValue(p, k, { ...o, depth: depth + 1 });
      }
      return out;
    }
    case 'array': {
      const n = Math.max(s.minItems ?? 1, 1);
      return Array.from({ length: Math.min(n, 3) }, () => generateValue(s.items, name, { ...o, depth: depth + 1 }));
    }
    case 'integer':
    case 'number': {
      const min = typeof s.minimum === 'number' ? s.minimum + (s.exclusiveMinimum === true ? 1 : 0) : typeof s.exclusiveMinimum === 'number' ? s.exclusiveMinimum + 1 : 1;
      const max = typeof s.maximum === 'number' ? s.maximum - (s.exclusiveMaximum === true ? 1 : 0) : typeof s.exclusiveMaximum === 'number' ? s.exclusiveMaximum - 1 : Math.max(min + 99, 100);
      if (/age/i.test(name) && s.minimum === undefined && s.maximum === undefined) return f.number.int({ min: 18, max: 65 });
      return t === 'integer' ? f.number.int({ min, max }) : f.number.float({ min, max, fractionDigits: 2 });
    }
    case 'boolean':
      return /active|enabled/i.test(name) ? true : f.datatype.boolean();
    default:
      return generateString(s, name, f);
  }
}

function generateString(s: JsonSchema, name: string, f: FakerLike): string {
  let v: string;
  switch (s.format) {
    case 'uuid':
      return f.string.uuid();
    case 'email':
      return f.internet.email({ provider: 'example.com' });
    case 'date':
      return f.date.recent().toISOString().slice(0, 10);
    case 'date-time':
      return f.date.recent().toISOString();
    case 'uri':
    case 'url':
      return f.internet.url();
    case 'ipv4':
      return f.internet.ipv4();
    case 'password':
      v = `Pw-${f.string.alphanumeric(10)}!`;
      break;
    default:
      v = byName(name, f) ?? (s.pattern ? fromPattern(s.pattern, f) : f.lorem.words(2));
  }
  const min = s.minLength ?? 0;
  const max = s.maxLength ?? Infinity;
  if (v.length < min) v = v + f.string.alphanumeric(min - v.length);
  if (v.length > max) v = v.slice(0, max);
  return v;
}

/** Tiny pattern helper: handles the common ^[A-Z]{3}-\d{4}$ style; otherwise an alphanumeric string. */
function fromPattern(p: string, f: FakerLike): string {
  const body = p.replace(/^\^/, '').replace(/\$$/, '');
  const tokens = body.match(/(\[[^\]]+\]|\\d|\\w|[^[\\{}]|\{\d+(,\d+)?\})/g);
  if (!tokens) return f.string.alphanumeric(8);
  let out = '';
  let last = '';
  const pick = (tok: string) => {
    if (tok === '\\d') return String(f.number.int({ min: 0, max: 9 }));
    if (tok === '\\w') return f.string.alphanumeric(1);
    if (tok.startsWith('[')) {
      const m = tok.match(/([A-Za-z0-9])-([A-Za-z0-9])/);
      if (m) return String.fromCharCode(f.number.int({ min: m[1]!.charCodeAt(0), max: m[2]!.charCodeAt(0) }));
      return tok[1] ?? 'a';
    }
    return tok;
  };
  for (const t of tokens) {
    const rep = t.match(/^\{(\d+)/);
    if (rep) {
      for (let i = 1; i < Number(rep[1]); i++) out += pick(last);
    } else {
      out += pick(t);
      last = t;
    }
  }
  return out;
}

// ───────────── building requests and tests from an endpoint ─────────────

export const jsonMedia = (content?: Record<string, OaMedia>) => {
  if (!content) return undefined;
  const k = Object.keys(content).find((x) => x.includes('json')) ?? Object.keys(content)[0];
  return k ? { type: k, ...content[k]! } : undefined;
};

export const successStatus = (e: OaEndpoint): number => {
  const ok = Object.keys(e.responses).filter((s) => /^2\d\d$/.test(s)).sort();
  return ok.length ? Number(ok[0]) : e.method === 'POST' ? 201 : 200;
};

/** Variable name for a path parameter: {id} on /users/{id} → userId. */
export function pathVar(path: string, param: string) {
  if (param !== 'id') return param;
  const seg = path.split('/').filter((s) => s && !s.startsWith('{')).pop() ?? 'item';
  const singular = seg.replace(/ies$/, 'y').replace(/s$/, '');
  return `${singular.replace(/[^a-zA-Z0-9]/g, '')}Id`;
}

export function requestFromEndpoint(e: OaEndpoint, o: GenerateOptions & { body?: unknown } = {}): ApiRequest {
  const url = '{{baseUrl}}' + e.path.replace(/\{([^}]+)\}/g, (_, p: string) => `{{${pathVar(e.path, p)}}}`);
  const query: ApiKV[] = e.parameters
    .filter((p) => p.in === 'query')
    .map((p) => ({ key: p.name, value: String(p.example ?? generateValue(p.schema, p.name, o) ?? ''), enabled: !!p.required }));
  const headers: ApiKV[] = e.parameters
    .filter((p) => p.in === 'header' && !/^(authorization|content-type|accept)$/i.test(p.name))
    .map((p) => ({ key: p.name, value: String(p.example ?? generateValue(p.schema, p.name, o) ?? ''), enabled: !!p.required }));
  const media = jsonMedia(e.requestBody?.content);
  let body: ApiBody = { mode: 'none' };
  if (media) {
    const value = o.body !== undefined ? o.body : media.example ?? generateValue(media.schema, '', o);
    if (media.type.includes('json')) body = { mode: 'json', raw: JSON.stringify(value, null, 2) };
    else if (media.type.includes('x-www-form-urlencoded') || media.type.includes('form-data')) {
      const fields = Object.entries((value as Record<string, unknown>) ?? {}).map(([key, v]) => ({ key, value: String(v), enabled: true }));
      body = { mode: media.type.includes('form-data') ? 'form-data' : 'urlencoded', fields };
    } else if (media.type.includes('xml')) body = { mode: 'xml', raw: typeof value === 'string' ? value : '' };
    else body = { mode: 'raw', raw: typeof value === 'string' ? value : JSON.stringify(value) };
    if (body.mode === 'json') headers.push({ key: 'Content-Type', value: 'application/json', enabled: true });
  }
  const sec = e.security[0];
  let auth: ApiAuth = { type: 'none' };
  if (sec?.type === 'http' && sec.scheme?.toLowerCase() === 'bearer') auth = { type: 'bearer', token: '{{accessToken}}' };
  else if (sec?.type === 'oauth2' || sec?.type === 'openIdConnect') auth = { type: 'bearer', token: '{{accessToken}}' };
  else if (sec?.type === 'http' && sec.scheme?.toLowerCase() === 'basic') auth = { type: 'basic', username: '{{username}}', password: '{{password}}' };
  else if (sec?.type === 'apiKey') auth = { type: 'apikey', key: sec.paramName ?? 'X-API-Key', value: '{{apiKey}}', in: sec.in === 'query' ? 'query' : 'header' };
  return { method: e.method, url, query, headers, auth, body };
}

let idSeq = 0;
export const ruleId = () => `r${Date.now().toString(36)}${(idSeq++).toString(36)}`;
const rule = (type: AssertionType, x: Partial<AssertionRule> = {}): AssertionRule => ({ id: ruleId(), type, ...x });

export const TEST_CATEGORIES: Record<Exclude<TestCategory, 'manual'>, { label: string; kinds: Record<string, string> }> = {
  positive: {
    label: 'Positive',
    kinds: { valid: 'Valid request', requiredOnly: 'Required fields only', allFields: 'All fields', enums: 'Valid enum values', types: 'Valid data types' },
  },
  negative: {
    label: 'Negative validation',
    kinds: {
      missingRequired: 'Missing required field',
      emptyString: 'Empty string',
      nullValue: 'Null value',
      invalidType: 'Invalid data type',
      invalidEmail: 'Invalid email format',
      invalidUuid: 'Invalid UUID format',
      invalidEnum: 'Invalid enum value',
      invalidDate: 'Invalid date format',
    },
  },
  boundary: {
    label: 'Boundary values',
    kinds: { minValue: 'Minimum value', maxValue: 'Maximum value', belowMin: 'Below minimum', aboveMax: 'Above maximum', minLength: 'Minimum length', maxLength: 'Maximum length', emptyArray: 'Empty array' },
  },
  response: {
    label: 'Response validation',
    kinds: { status: 'Expected status code', schema: 'Response schema', requiredFields: 'Required response fields', contentType: 'Content-Type', responseTime: 'Response time threshold' },
  },
  business: {
    label: 'Business rules (your assumptions)',
    kinds: { duplicate: 'Duplicate record', invalidTransition: 'Invalid state transition', missingRelation: 'Required relationship', notFound: 'Existing record validation' },
  },
};

export interface GenerateTestsOptions extends GenerateOptions {
  /** category → kinds to generate */
  select: Partial<Record<Exclude<TestCategory, 'manual'>, string[]>>;
  responseTimeMs?: number;
  /** cap on cases generated per kind (e.g. one per required field) */
  maxPerKind?: number;
}

function responseRules(e: OaEndpoint, kinds: Set<string>, responseTimeMs: number): AssertionRule[] {
  const ok = successStatus(e);
  const media = jsonMedia(e.responses[String(ok)]?.content);
  const out: AssertionRule[] = [];
  if (kinds.has('status')) out.push(rule('status_equals', { expected: String(ok) }));
  if (kinds.has('contentType') && media) out.push(rule('content_type', { expected: media.type.split(';')[0] }));
  if (kinds.has('responseTime')) out.push(rule('response_time_lt', { expected: String(responseTimeMs) }));
  if (kinds.has('schema') && media?.schema && !media.schema.$ref) out.push(rule('schema', { schema: stripForValidation(media.schema) }));
  if (kinds.has('requiredFields') && media?.schema) {
    const s = mergeAllOf(media.schema);
    for (const r of (s.required ?? []).slice(0, 10)) out.push(rule('jsonpath_exists', { path: `$.${r}` }));
  }
  return out;
}

/** Remove unresolved $refs (circular) so the schema can be validated as-is. */
export function stripForValidation(s: JsonSchema, depth = 0): JsonSchema {
  if (depth > 8 || s.$ref) return {};
  const m = mergeAllOf(s);
  const out: JsonSchema = { ...m };
  delete out.example;
  delete out.examples;
  if (m.nullable) out.type = [schemaType(m), 'null'];
  delete out.nullable;
  if (m.properties) out.properties = Object.fromEntries(Object.entries(m.properties).map(([k, v]) => [k, stripForValidation(v, depth + 1)]));
  if (m.items) out.items = stripForValidation(m.items, depth + 1);
  for (const k of ['oneOf', 'anyOf'] as const) if (m[k]) out[k] = m[k]!.map((x) => stripForValidation(x, depth + 1));
  return out;
}

const statusIn = (codes: string) => rule('status_in', { expected: codes });

/**
 * Generates test case drafts for one endpoint. Expected results for negative/business cases are
 * conventional defaults (400/422, 409, 404) — the user is expected to review and edit them.
 */
export function generateTests(e: OaEndpoint, o: GenerateTestsOptions): ApiTestCaseInput[] {
  const out: ApiTestCaseInput[] = [];
  const max = o.maxPerKind ?? 5;
  const rt = o.responseTimeMs ?? 1000;
  const media = jsonMedia(e.requestBody?.content);
  const bodySchema = media?.schema ? mergeAllOf(media.schema) : undefined;
  const props = Object.entries(bodySchema?.properties ?? {}).filter(([, p]) => !p.readOnly);
  const required = new Set(bodySchema?.required ?? []);
  const valid = () => (media ? (media.example as Record<string, unknown>) ?? (generateValue(media.schema, '', o) as Record<string, unknown>) : undefined);
  const base = e.summary || e.operationId || `${e.method} ${e.path}`;
  const ok = successStatus(e);
  const okRule = () => rule('status_equals', { expected: String(ok) });
  const invalid = () => statusIn('400,422');
  const add = (category: TestCategory, kind: string, name: string, body: unknown, rules: AssertionRule[], description?: string) =>
    out.push({
      name: `${base} – ${name}`,
      category,
      description: description ?? `${TEST_CATEGORIES[category as Exclude<TestCategory, 'manual'>]?.kinds[kind] ?? kind}`,
      endpointKey: e.key,
      request: requestFromEndpoint(e, { ...o, body }),
      assertions: { logic: 'AND', rules },
      extractions: [],
    });
  const withField = (field: string, value: unknown) => ({ ...(valid() ?? {}), [field]: value });
  const without = (field: string) => {
    const v = { ...(valid() ?? {}) };
    delete v[field];
    return v;
  };
  const sel = (c: keyof GenerateTestsOptions['select']) => new Set(o.select[c] ?? []);

  const pos = sel('positive');
  if (pos.has('valid')) add('positive', 'valid', 'valid request', valid(), [okRule(), ...responseRules(e, new Set(['contentType']), rt)]);
  if (bodySchema) {
    if (pos.has('requiredOnly')) add('positive', 'requiredOnly', 'required fields only', generateValue(media!.schema, '', { ...o, requiredOnly: true }), [okRule()]);
    if (pos.has('allFields')) add('positive', 'allFields', 'all fields', generateValue(media!.schema, '', o), [okRule()]);
    if (pos.has('enums'))
      for (const [k, p] of props.filter(([, p]) => p.enum?.length).slice(0, max))
        for (const v of p.enum!.slice(0, 3)) add('positive', 'enums', `${k} = ${String(v)}`, withField(k, v), [okRule()]);
  }
  if (pos.has('types')) {
    // Checks the documented response field types.
    const rs = jsonMedia(e.responses[String(ok)]?.content)?.schema;
    const rprops = Object.entries((rs && !rs.$ref ? mergeAllOf(rs) : {}).properties ?? {}).slice(0, 8);
    const typeRules = rprops.map(([k, p]) => rule('jsonpath_type', { path: `$.${k}`, expected: schemaType(p) === 'integer' ? 'number' : schemaType(p) }));
    if (typeRules.length) add('positive', 'types', 'response data types', valid(), [okRule(), ...typeRules]);
  }

  const neg = sel('negative');
  if (bodySchema) {
    const fieldsWhere = (pred: (p: JsonSchema, name: string) => boolean) => props.filter(([n, p]) => pred(mergeAllOf(p), n)).slice(0, max);
    if (neg.has('missingRequired')) for (const k of [...required].slice(0, max)) add('negative', 'missingRequired', `missing ${k}`, without(k), [invalid()]);
    if (neg.has('emptyString')) for (const [k] of fieldsWhere((p, n) => schemaType(p) === 'string' && (required.has(n) || (p.minLength ?? 0) > 0))) add('negative', 'emptyString', `empty ${k}`, withField(k, ''), [invalid()]);
    if (neg.has('nullValue')) for (const [k] of fieldsWhere((p, n) => !p.nullable && required.has(n))) add('negative', 'nullValue', `null ${k}`, withField(k, null), [invalid()]);
    if (neg.has('invalidType'))
      for (const [k, p] of fieldsWhere(() => true)) add('negative', 'invalidType', `wrong type for ${k}`, withField(k, schemaType(p) === 'string' ? 12345 : 'not-a-' + schemaType(p)), [invalid()]);
    if (neg.has('invalidEmail')) for (const [k] of fieldsWhere((p, n) => p.format === 'email' || /email/i.test(n))) add('negative', 'invalidEmail', `invalid email in ${k}`, withField(k, 'not-an-email'), [invalid()]);
    if (neg.has('invalidUuid')) for (const [k] of fieldsWhere((p) => p.format === 'uuid')) add('negative', 'invalidUuid', `invalid uuid in ${k}`, withField(k, 'not-a-uuid'), [invalid()]);
    if (neg.has('invalidEnum')) for (const [k] of fieldsWhere((p) => !!p.enum?.length)) add('negative', 'invalidEnum', `invalid enum for ${k}`, withField(k, '__invalid__'), [invalid()]);
    if (neg.has('invalidDate')) for (const [k] of fieldsWhere((p) => p.format === 'date' || p.format === 'date-time')) add('negative', 'invalidDate', `invalid date in ${k}`, withField(k, '2026-13-45'), [invalid()]);
  }
  if (neg.has('invalidUuid'))
    for (const p of e.parameters.filter((p) => p.in === 'path' && p.schema?.format === 'uuid').slice(0, max)) {
      const c: ApiTestCaseInput = {
        name: `${base} – invalid uuid in path ${p.name}`,
        category: 'negative',
        description: TEST_CATEGORIES.negative.kinds.invalidUuid,
        endpointKey: e.key,
        request: requestFromEndpoint(e, o),
        assertions: { logic: 'AND', rules: [statusIn('400,404,422')] },
        extractions: [],
      };
      c.request.url = c.request.url.replace(`{{${pathVar(e.path, p.name)}}}`, 'not-a-uuid');
      out.push(c);
    }

  const bnd = sel('boundary');
  if (bodySchema) {
    for (const [k, p0] of props.slice(0, 20)) {
      const p = mergeAllOf(p0);
      const t = schemaType(p);
      if ((t === 'integer' || t === 'number') && typeof p.minimum === 'number') {
        if (bnd.has('minValue')) add('boundary', 'minValue', `${k} = minimum (${p.minimum})`, withField(k, p.minimum), [okRule()]);
        if (bnd.has('belowMin')) add('boundary', 'belowMin', `${k} below minimum`, withField(k, p.minimum - (t === 'integer' ? 1 : 0.01)), [invalid()]);
      }
      if ((t === 'integer' || t === 'number') && typeof p.maximum === 'number') {
        if (bnd.has('maxValue')) add('boundary', 'maxValue', `${k} = maximum (${p.maximum})`, withField(k, p.maximum), [okRule()]);
        if (bnd.has('aboveMax')) add('boundary', 'aboveMax', `${k} above maximum`, withField(k, p.maximum + (t === 'integer' ? 1 : 0.01)), [invalid()]);
      }
      if (t === 'string' && typeof p.minLength === 'number' && bnd.has('minLength')) {
        add('boundary', 'minLength', `${k} at minLength (${p.minLength})`, withField(k, 'a'.repeat(p.minLength)), [okRule()]);
        if (p.minLength > 0) add('boundary', 'minLength', `${k} below minLength`, withField(k, 'a'.repeat(p.minLength - 1)), [invalid()]);
      }
      if (t === 'string' && typeof p.maxLength === 'number' && bnd.has('maxLength')) {
        add('boundary', 'maxLength', `${k} at maxLength (${p.maxLength})`, withField(k, 'a'.repeat(p.maxLength)), [okRule()]);
        add('boundary', 'maxLength', `${k} above maxLength`, withField(k, 'a'.repeat(p.maxLength + 1)), [invalid()]);
      }
      if (t === 'array' && bnd.has('emptyArray')) add('boundary', 'emptyArray', `${k} empty array`, withField(k, []), (p.minItems ?? 0) > 0 ? [invalid()] : [okRule()]);
    }
  }

  const rsp = sel('response');
  if (rsp.size) {
    const rules = responseRules(e, rsp, rt);
    if (rules.length) add('response', 'response', 'response validation', valid(), rules, `Response checks: ${[...rsp].map((k) => TEST_CATEGORIES.response.kinds[k]).join(', ')}`);
  }

  const biz = sel('business');
  const note = 'Assumption — not stated in the OpenAPI document. Review the expected result before relying on it.';
  if (biz.has('duplicate') && e.method === 'POST') add('business', 'duplicate', 'duplicate record', valid(), [rule('status_equals', { expected: '409' })], `${note} Run after the valid-request case creates the record.`);
  if (biz.has('invalidTransition') && (e.method === 'PATCH' || e.method === 'PUT')) add('business', 'invalidTransition', 'invalid state transition', valid(), [statusIn('400,409,422')], note);
  if (biz.has('missingRelation') && bodySchema) {
    const rel = props.find(([k]) => /Id$/.test(k) && k !== 'id');
    if (rel) add('business', 'missingRelation', `unknown ${rel[0]}`, withField(rel[0], '00000000-0000-4000-8000-000000000000'), [statusIn('400,404,422')], note);
  }
  if (biz.has('notFound') && e.path.includes('{')) {
    const c: ApiTestCaseInput = {
      name: `${base} – non-existing record`,
      category: 'business',
      description: note,
      endpointKey: e.key,
      request: requestFromEndpoint(e, o),
      assertions: { logic: 'AND', rules: [rule('status_equals', { expected: '404' })] },
      extractions: [],
    };
    c.request.url = c.request.url.replace(/\{\{[^}]+\}\}(?!.*\{\{)/, '999999999');
    out.push(c);
  }
  return out;
}

// ───────────── compile to Postman v2.1 ─────────────

const js = (v: unknown) => JSON.stringify(v);

/** JSONPath subset evaluator embedded in the Newman scripts ($.a.b[0].c, $['a b'], $.items.length). */
export const JSONPATH_HELPER = `function __thPath(obj, path) {
  var parts = String(path).replace(/^\\$\\.?/, '').match(/[^.[\\]'"]+|\\[\\d+\\]/g) || [];
  var cur = obj;
  for (var i = 0; i < parts.length; i++) {
    if (cur === undefined || cur === null) return undefined;
    var p = parts[i];
    cur = /^\\[\\d+\\]$/.test(p) ? cur[Number(p.slice(1, -1))] : (p === 'length' && Array.isArray(cur) ? cur.length : cur[p]);
  }
  return cur;
}
function __thBody() { try { return pm.response.json(); } catch (e) { return undefined; } }
function __thNum(v) { return Number(v); }`;

function ruleExpr(r: AssertionRule): { label: string; expr: string } {
  const label = ASSERTION_TYPES[r.type].label;
  const at = `__thPath(__thBody(), ${js(r.path ?? '$')})`;
  switch (r.type) {
    case 'status_equals':
      return { label: `Status code is ${r.expected}`, expr: `pm.response.code === ${Number(r.expected)}` };
    case 'status_in': {
      const codes = String(r.expected ?? '').split(/[,\s]+/).filter(Boolean).map(Number);
      return { label: `Status code in [${codes.join(', ')}]`, expr: `${js(codes)}.indexOf(pm.response.code) !== -1` };
    }
    case 'response_time_lt':
      return { label: `Response time < ${r.expected} ms`, expr: `pm.response.responseTime < ${Number(r.expected)}` };
    case 'body_contains':
      return { label: `Body contains ${js(r.expected)}`, expr: `pm.response.text().indexOf(${js(r.expected ?? '')}) !== -1` };
    case 'content_type':
      return { label: `Content-Type contains ${r.expected}`, expr: `String(pm.response.headers.get('Content-Type') || '').indexOf(${js(r.expected ?? '')}) !== -1` };
    case 'jsonpath_exists':
      return { label: `${r.path} exists`, expr: `${at} !== undefined` };
    case 'jsonpath_equals':
      return { label: `${r.path} equals ${r.expected}`, expr: `JSON.stringify(${at}) === JSON.stringify(${literal(r.expected)}) || String(${at}) === ${js(r.expected ?? '')}` };
    case 'jsonpath_type':
      return {
        label: `${r.path} is ${r.expected}`,
        expr: r.expected === 'array' ? `Array.isArray(${at})` : r.expected === 'null' ? `${at} === null` : `typeof ${at} === ${js(r.expected === 'integer' ? 'number' : r.expected)}${r.expected === 'object' ? ` && ${at} !== null && !Array.isArray(${at})` : ''}`,
      };
    case 'array_length':
      return { label: `${r.path} has ${r.expected} items`, expr: `Array.isArray(${at}) && ${at}.length === ${Number(r.expected)}` };
    case 'header_exists':
      return { label: `Header ${r.header} exists`, expr: `pm.response.headers.has(${js(r.header ?? '')})` };
    case 'header_equals':
      return { label: `Header ${r.header} equals ${r.expected}`, expr: `pm.response.headers.get(${js(r.header ?? '')}) === ${js(r.expected ?? '')}` };
    case 'schema':
      return { label: 'Response matches schema', expr: `(function(){ try { pm.response.to.have.jsonSchema(${js(r.schema ?? {})}); return true; } catch (e) { return false; } })()` };
    case 'not_null':
      return { label: `${r.path} is not null`, expr: `${at} !== null && ${at} !== undefined` };
    case 'is_empty':
      return { label: `${r.path} is empty`, expr: `(function(v){ return v === '' || v === null || v === undefined || (Array.isArray(v) && v.length === 0) || (typeof v === 'object' && Object.keys(v).length === 0); })(${at})` };
    case 'gt':
      return { label: `${r.path} > ${r.expected}`, expr: `__thNum(${at}) > ${Number(r.expected)}` };
    case 'lt':
      return { label: `${r.path} < ${r.expected}`, expr: `__thNum(${at}) < ${Number(r.expected)}` };
  }
  return { label, expr: 'false' };
}

/** "true" / "12" / '"x"' / '{"a":1}' → JS literal; anything else → string literal. */
function literal(v: string | undefined) {
  if (v === undefined) return 'undefined';
  try {
    return js(JSON.parse(v));
  } catch {
    return js(v);
  }
}

function groupExpr(g: AssertionGroup): { label: string; expr: string } {
  const parts = g.rules.map((r) => (isGroup(r) ? groupExpr(r) : ruleExpr(r)));
  if (!parts.length) return { label: '', expr: 'true' };
  return { label: parts.map((p) => p.label).join(` ${g.logic} `), expr: parts.map((p) => `(${p.expr})`).join(g.logic === 'AND' ? ' && ' : ' || ') };
}

/** Test script for one case: assertions (top-level AND rules become separate pm.test entries), then extractions, then the user's script. */
export function compileTestScript(c: Pick<ApiTestCaseInput, 'assertions' | 'extractions' | 'testScript'>): string {
  const lines = [JSONPATH_HELPER];
  const g = c.assertions;
  const blocks = g.logic === 'AND' ? g.rules.map((r) => (isGroup(r) ? groupExpr(r) : ruleExpr(r))) : [groupExpr(g)];
  for (const b of blocks) if (b.label) lines.push(`pm.test(${js(b.label)}, function () { pm.expect(${b.expr}, ${js(b.label)}).to.be.true; });`);
  for (const x of c.extractions) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(x.variable)) continue;
    const src = x.from === 'status' ? 'pm.response.code' : x.from === 'header' ? `pm.response.headers.get(${js(x.path)})` : `__thPath(__thBody(), ${js(x.path)})`;
    lines.push(`(function(){ var v = ${src}; if (v !== undefined && v !== null) pm.variables.set(${js(x.variable)}, typeof v === 'object' ? JSON.stringify(v) : String(v)); })();`);
  }
  if (c.testScript?.trim()) lines.push(c.testScript);
  return lines.join('\n');
}

export interface CompiledCase extends ApiTestCaseInput {
  id: string;
}

/** Builds the runnable collection. Item ids are the test case ids, so executions can select cases directly. */
export function compileCollection(name: string, baseUrl: string | null | undefined, cases: CompiledCase[], description?: string): PmCollection {
  const item: PmItem[] = cases.map((c) => {
    const r = c.request;
    const header = r.headers.filter((h) => h.key && h.enabled !== false).map((h) => ({ key: h.key, value: h.value }));
    const query = r.query.filter((q) => q.key && q.enabled !== false);
    const raw = r.url + (query.length ? (r.url.includes('?') ? '&' : '?') + query.map((q) => `${q.key}=${q.value}`).join('&') : '');
    let auth: Record<string, unknown> | undefined;
    if (r.auth.type === 'bearer') auth = { type: 'bearer', bearer: [{ key: 'token', value: r.auth.token ?? '', type: 'string' }] };
    else if (r.auth.type === 'basic')
      auth = { type: 'basic', basic: [{ key: 'username', value: r.auth.username ?? '' }, { key: 'password', value: r.auth.password ?? '' }] };
    else if (r.auth.type === 'apikey')
      auth = { type: 'apikey', apikey: [{ key: 'key', value: r.auth.key ?? '' }, { key: 'value', value: r.auth.value ?? '' }, { key: 'in', value: r.auth.in ?? 'header' }] };
    else auth = { type: 'noauth' };
    let body: Record<string, unknown> | undefined;
    const b = r.body;
    if (b.mode === 'json') body = { mode: 'raw', raw: b.raw ?? '', options: { raw: { language: 'json' } } };
    else if (b.mode === 'xml') body = { mode: 'raw', raw: b.raw ?? '', options: { raw: { language: 'xml' } } };
    else if (b.mode === 'raw') body = { mode: 'raw', raw: b.raw ?? '' };
    else if (b.mode === 'urlencoded') body = { mode: 'urlencoded', urlencoded: (b.fields ?? []).filter((f) => f.enabled !== false).map((f) => ({ key: f.key, value: f.value })) };
    else if (b.mode === 'form-data') body = { mode: 'formdata', formdata: (b.fields ?? []).filter((f) => f.enabled !== false).map((f) => ({ key: f.key, value: f.value, type: 'text' })) };
    const event = [{ listen: 'test', script: { exec: compileTestScript(c).split('\n') } }];
    if (c.preRequestScript?.trim()) event.unshift({ listen: 'prerequest', script: { exec: c.preRequestScript.split('\n') } });
    return { id: c.id, name: c.name, request: { method: r.method, url: raw, header, auth, ...(body ? { body } : {}), description: c.description ?? undefined }, event };
  });
  return {
    info: { name, description, schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
    item,
    variable: baseUrl ? [{ key: 'baseUrl', value: baseUrl }] : [],
  };
}
