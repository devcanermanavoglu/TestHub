import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileCollection, compileTestScript, generateTests, generateValue, requestFromEndpoint, type OaEndpoint } from './openapi';
import { diffSpecs, extractEndpoints, specInfo } from './openapi-spec';

const v3 = {
  openapi: '3.0.3',
  info: { title: 'Demo', version: '1.2' },
  servers: [{ url: 'http://demo:4000/api' }],
  components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } },
  security: [{ bearer: [] }],
  paths: {
    '/users': {
      post: {
        tags: ['Users'],
        summary: 'Create user',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['name', 'email'],
                properties: {
                  name: { type: 'string', minLength: 2, maxLength: 50 },
                  email: { type: 'string', format: 'email' },
                  age: { type: 'integer', minimum: 18, maximum: 99 },
                  role: { type: 'string', enum: ['admin', 'user'] },
                },
              },
            },
          },
        },
        responses: { '201': { description: 'ok', content: { 'application/json': { schema: { type: 'object', required: ['id'], properties: { id: { type: 'integer' } } } } } } },
      },
    },
    '/users/{id}': { get: { tags: ['Users'], parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }], responses: { '200': { description: 'ok' } } } },
  },
};

const v2 = {
  swagger: '2.0',
  info: { title: 'Old', version: '1' },
  host: 'api.example.com',
  basePath: '/v1',
  schemes: ['https'],
  paths: {
    '/login': {
      post: {
        parameters: [{ in: 'body', name: 'body', required: true, schema: { type: 'object', properties: { user: { type: 'string' } } } }],
        responses: { '200': { description: 'ok', schema: { type: 'object', properties: { token: { type: 'string' } } } } },
      },
    },
  },
};

test('specInfo and extractEndpoints handle OpenAPI 3 and Swagger 2', () => {
  assert.equal(specInfo(v3).baseUrl, 'http://demo:4000/api');
  assert.equal(specInfo(v2).baseUrl, 'https://api.example.com/v1');
  const e3 = extractEndpoints(v3);
  assert.deepEqual(e3.map((e) => e.key), ['POST /users', 'GET /users/{id}']);
  assert.equal(e3[0]!.security[0]!.scheme, 'bearer');
  const e2 = extractEndpoints(v2);
  assert.ok(e2[0]!.requestBody?.content['application/json']?.schema);
  assert.ok(e2[0]!.responses['200']?.content?.['application/json']?.schema);
});

test('generateValue priority: example > default > enum > format > constraints', () => {
  assert.equal(generateValue({ type: 'string', example: 'ex', default: 'd' }), 'ex');
  assert.equal(generateValue({ type: 'string', default: 'd', enum: ['a'] }), 'd');
  assert.equal(generateValue({ type: 'string', enum: ['a', 'b'] }), 'a');
  assert.match(String(generateValue({ type: 'string', format: 'email' })), /@example\.com$/);
  assert.match(String(generateValue({ type: 'string', format: 'uuid' })), /^[0-9a-f-]{36}$/);
  const n = generateValue({ type: 'integer', minimum: 5, maximum: 7 }) as number;
  assert.ok(n >= 5 && n <= 7);
  assert.equal(String(generateValue({ type: 'string', minLength: 30 })).length >= 30, true);
  assert.match(String(generateValue({ type: 'string', pattern: '^[A-Z]{3}-\\d{4}$' })), /^[A-Z]{3}-\d{4}$/);
});

test('generateTests produces positive/negative/boundary cases with editable expectations', () => {
  const [create] = extractEndpoints(v3) as OaEndpoint[];
  const cases = generateTests(create!, { select: { positive: ['valid'], negative: ['missingRequired', 'invalidEmail', 'invalidEnum'], boundary: ['minValue', 'aboveMax', 'maxLength'] } });
  const names = cases.map((c) => c.name);
  assert.ok(names.some((n) => n.endsWith('valid request')));
  assert.ok(names.some((n) => n.endsWith('missing email')));
  assert.ok(names.some((n) => n.endsWith('invalid email in email')));
  assert.ok(names.some((n) => n.includes('age above maximum')));
  const missing = cases.find((c) => c.name.endsWith('missing name'))!;
  assert.equal(JSON.parse(missing.request.body.raw!).name, undefined);
  assert.equal(create!.method, 'POST');
  assert.equal(requestFromEndpoint(extractEndpoints(v3)[1]!).url, '{{baseUrl}}/users/{{userId}}');
});

test('compiled test script runs assertions, OR groups and extractions', () => {
  const vars: Record<string, string> = {};
  const results: { name: string; ok: boolean }[] = [];
  const body = { data: { id: 7, token: 'abc', tags: ['a'] } };
  const pm = {
    response: {
      code: 201,
      responseTime: 50,
      json: () => body,
      text: () => JSON.stringify(body),
      headers: { get: (k: string) => (k.toLowerCase() === 'content-type' ? 'application/json' : undefined), has: (k: string) => k.toLowerCase() === 'content-type' },
      to: { have: { jsonSchema: () => undefined } },
    },
    variables: { set: (k: string, v: string) => (vars[k] = v) },
    expect: (v: boolean) => ({ to: { be: { get true() { if (v !== true) throw new Error('expected true'); return true; } } } }),
    test: (name: string, fn: () => void) => {
      try {
        fn();
        results.push({ name, ok: true });
      } catch {
        results.push({ name, ok: false });
      }
    },
  };
  const script = compileTestScript({
    assertions: {
      logic: 'AND',
      rules: [
        { id: '1', type: 'status_equals', expected: '201' },
        { id: '2', type: 'jsonpath_type', path: '$.data.id', expected: 'number' },
        { id: '3', type: 'array_length', path: '$.data.tags', expected: '1' },
        { logic: 'OR', rules: [{ id: '4', type: 'status_equals', expected: '500' }, { id: '5', type: 'response_time_lt', expected: '100' }] },
        { id: '6', type: 'jsonpath_equals', path: '$.data.id', expected: '8' },
      ],
    },
    extractions: [{ variable: 'accessToken', from: 'body', path: '$.data.token' }],
  });
  new Function('pm', script)(pm);
  assert.deepEqual(results.map((r) => r.ok), [true, true, true, true, false]);
  assert.equal(vars.accessToken, 'abc');
});

test('compileCollection keeps case ids as item ids and maps auth/body', () => {
  const [create] = extractEndpoints(v3);
  const c = compileCollection('x', 'http://demo:4000/api', [{ id: 'case-1', name: 'n', category: 'manual', request: requestFromEndpoint(create!), assertions: { logic: 'AND', rules: [] }, extractions: [] }]);
  assert.equal(c.item[0]!.id, 'case-1');
  const req = c.item[0]!.request as { auth: { type: string }; body: { mode: string } };
  assert.equal(req.auth.type, 'bearer');
  assert.equal(req.body.mode, 'raw');
  assert.deepEqual(c.variable, [{ key: 'baseUrl', value: 'http://demo:4000/api' }]);
});

test('diffSpecs reports added/removed/breaking changes', () => {
  const before = extractEndpoints(v3);
  const changed = structuredClone(v3) as typeof v3 & { paths: Record<string, unknown> };
  const schema = changed.paths['/users'].post.requestBody.content['application/json'].schema as { required: string[]; properties: Record<string, unknown> };
  schema.required.push('age');
  schema.properties.age = { type: 'string' };
  delete (changed.paths as Record<string, unknown>)['/users/{id}'];
  (changed.paths as Record<string, unknown>)['/products'] = { get: { responses: { '200': { description: 'ok' } } } };
  const d = diffSpecs(before, extractEndpoints(changed));
  assert.deepEqual(d.added, ['GET /products']);
  assert.deepEqual(d.removed, ['GET /users/{id}']);
  const m = d.modified.find((x) => x.key === 'POST /users')!;
  assert.deepEqual(m.newRequired, ['age']);
  assert.deepEqual(m.typeChanges, [{ field: 'age', from: 'integer', to: 'string' }]);
  assert.ok(d.breaking.includes('POST /users'));
});
