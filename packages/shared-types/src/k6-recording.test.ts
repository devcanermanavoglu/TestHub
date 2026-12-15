import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { checkLimits, generateK6Script, perfConfigSchema, perfShape, perfLimitsSchema, stepFromApiRequest, stepFromPostman, templateConfig } from './k6';
import { generateFiles, locatorExpr, q, type RecParam, type RecStep } from './recording';

const syntaxErrors = (code: string) =>
  (ts.transpileModule(code, { reportDiagnostics: true, compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).diagnostics ?? []).map((d) =>
    ts.flattenDiagnosticMessageText(d.messageText, '\n'),
  );

test('k6 builder: weights must add to 100, shape and limits', () => {
  const step = stepFromApiRequest('List users', { method: 'GET', url: '{{baseUrl}}/users', query: [], headers: [], auth: { type: 'bearer', token: '{{accessToken}}' }, body: { mode: 'none' } }).step;
  assert.equal(step.headers[0]!.value, 'Bearer {{accessToken}}');
  const c = templateConfig('LOAD', [step]);
  assert.deepEqual(perfShape(c), { maxVus: 10, durationSec: 120 });
  assert.deepEqual(checkLimits(c, perfLimitsSchema.parse({ maxVus: 5 })), ['Peak of 10 virtual users exceeds the limit of 5']);
  const bad = perfConfigSchema.safeParse({ ...c, scenarios: [{ ...c.scenarios[0]!, weight: 60 }] });
  assert.equal(bad.success, false);
  const script = generateK6Script(c, { name: 'x', type: 'LOAD' });
  assert.match(script, /"p\(95\)<500"/);
  // the generated script must be valid JavaScript (k6 runs ES modules)
  assert.deepEqual(syntaxErrors(script), []);
});

test('postman → k6 conversion reports what it cannot convert', () => {
  const { step, warnings } = stepFromPostman({
    name: 'Login',
    request: { method: 'POST', url: { raw: '{{baseUrl}}/auth/login' }, header: [], body: { mode: 'raw', raw: '{"a":1}' } },
    event: [{ listen: 'test', script: { exec: ['pm.test("x", () => {})'] } }],
  });
  assert.equal(step.url, '{{baseUrl}}/auth/login');
  assert.equal(step.body, '{"a":1}');
  assert.equal(warnings.length, 1);
});

const steps: RecStep[] = [
  { id: '1', action: 'goto', url: 'http://demo:4000/login', pagePath: '/login' },
  { id: '2', action: 'fill', locator: { kind: 'label', value: 'Email' }, value: "o'brien@example.com", param: 'email', pagePath: '/login' },
  { id: '3', action: 'fill', locator: { kind: 'label', value: 'Password' }, secret: true, pagePath: '/login' },
  { id: '4', action: 'click', locator: { kind: 'role', role: 'button', value: 'Sign in' }, pagePath: '/login' },
  { id: '5', action: 'dialog', dialog: 'accept', pagePath: '/' },
  { id: '6', action: 'assert', locator: { kind: 'role', role: 'heading', value: 'Welcome back' }, assertion: { type: 'visible' }, pagePath: '/' },
  { id: '7', action: 'assert', assertion: { type: 'url_contains', expected: '/dash' }, pagePath: '/' },
  { id: '8', action: 'click', locator: { kind: 'text', value: 'Disabled' }, disabled: true, pagePath: '/' },
];
const params: RecParam[] = [{ name: 'email', source: 'env', value: 'TEST_EMAIL' }];

test('single spec: relative URLs, env params, no secrets, escaping, dialogs', () => {
  const [spec] = generateFiles({ name: "Login 'flow'", startUrl: 'http://demo:4000/login', testFolder: 'tests/recorded' }, steps, params, 'spec');
  assert.equal(spec!.path, 'tests/recorded/login-flow.spec.ts');
  const c = spec!.content;
  assert.match(c, /await page\.goto\('\/login'\);/);
  assert.match(c, /getByLabel\('Email', \{ exact: true \}\)\.fill\(process\.env\.TEST_EMAIL!\)/);
  assert.match(c, /fill\(process\.env\.TEST_PASSWORD!\)/);
  assert.ok(!c.includes("o'brien"), 'literal value replaced by the parameter');
  assert.match(c, /page\.once\('dialog'[^\n]+\n\s+await page\.getByRole\('button'/);
  assert.ok(!c.includes('Disabled'));
  assert.match(c, /test\('Login \\'flow\\'', async/);
  assert.deepEqual(syntaxErrors(c), []);
});

test('page object model and reusable steps compile and keep parameters as arguments', () => {
  const pom = generateFiles({ name: 'Login', startUrl: 'http://demo:4000/login', testFolder: 'tests' }, steps, params, 'pom', { classNames: { '/login': 'SignInPage' } });
  assert.deepEqual(pom.map((f) => f.path).sort(), ['tests/login.spec.ts', 'tests/pages/HomePage.ts', 'tests/pages/SignInPage.ts']);
  const page = pom.find((f) => f.path.endsWith('SignInPage.ts'))!.content;
  assert.match(page, /readonly emailInput: Locator;/);
  assert.match(page, /async \w+\(email: string, password: string\)/);
  assert.match(pom[0]!.content, /signInPage\.\w+\(process\.env\.TEST_EMAIL!, process\.env\.TEST_PASSWORD!\)/);
  for (const f of pom) assert.deepEqual(syntaxErrors(f.content), [], f.path);
  const st = generateFiles({ name: 'Login', startUrl: 'http://demo:4000/login', testFolder: 'tests' }, steps, params, 'steps');
  for (const f of st) assert.deepEqual(syntaxErrors(f.content), [], f.path);
});

test('data-driven params generate a loop over rows', () => {
  const p: RecParam[] = [{ name: 'email', source: 'csv', value: 'mail', rows: [{ mail: 'a@x.io' }, { mail: 'b@x.io' }] }];
  const files = generateFiles({ name: 'Login', startUrl: 'http://demo:4000/', testFolder: 'tests' }, steps.slice(0, 2), p, 'spec');
  assert.match(files[0]!.content, /for \(const \[i, row\] of rows\.entries\(\)\)/);
  assert.match(files[0]!.content, /fill\(row\.email\)/);
  assert.deepEqual(JSON.parse(files[1]!.content), [{ email: 'a@x.io' }, { email: 'b@x.io' }]);
  assert.deepEqual(syntaxErrors(files[0]!.content), []);
});

test('string escaping is safe for quotes, backslashes and newlines', () => {
  assert.equal(q("a'b\\c\nd"), "'a\\'b\\\\c\\nd'");
  assert.equal(locatorExpr({ kind: 'role', role: 'button', value: "Don't" }), "page.getByRole('button', { name: 'Don\\'t', exact: true })");
});
