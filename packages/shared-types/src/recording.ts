/**
 * Recorder model: structured steps captured in the remote browser, and the Playwright code generated from them.
 * The same model drives live code preview (web), saved files (API) and step playback (browser-sessions).
 */

export type LocatorKind = 'role' | 'label' | 'testid' | 'placeholder' | 'text' | 'css' | 'xpath';
export const LOCATOR_PRIORITY: LocatorKind[] = ['role', 'label', 'testid', 'placeholder', 'text', 'css', 'xpath'];

export interface RecLocator {
  kind: LocatorKind;
  /** ARIA role for kind=role */
  role?: string;
  /** accessible name (role) or the text/label/placeholder/test id/selector */
  value: string;
  exact?: boolean;
  /** matches on the page when it was recorded / last checked */
  count?: number;
  reliability?: 'high' | 'medium' | 'low';
}

export type RecAction =
  | 'goto'
  | 'click'
  | 'dblclick'
  | 'rightclick'
  | 'fill'
  | 'clear'
  | 'select'
  | 'check'
  | 'uncheck'
  | 'press'
  | 'hover'
  | 'scroll'
  | 'drag'
  | 'upload'
  | 'dialog'
  | 'newTab'
  | 'switchTab'
  | 'assert'
  | 'wait';

export const ASSERT_TYPES = {
  visible: 'Element is visible',
  hidden: 'Element is hidden',
  enabled: 'Element is enabled',
  disabled: 'Element is disabled',
  checked: 'Element is checked',
  text_equals: 'Text equals',
  text_contains: 'Text contains',
  value_equals: 'Input value equals',
  count: 'Element count',
  attribute_equals: 'Attribute equals',
  url_equals: 'URL equals',
  url_contains: 'URL contains',
  title_equals: 'Page title equals',
} as const;
export type AssertType = keyof typeof ASSERT_TYPES;
export const PAGE_ASSERTS = new Set<AssertType>(['url_equals', 'url_contains', 'title_equals']);

export interface RecStep {
  id: string;
  action: RecAction;
  locator?: RecLocator;
  alternatives?: RecLocator[];
  /** drag target */
  target?: RecLocator;
  /** iframe chain, outermost first (css selectors of the <iframe> elements) */
  frames?: string[];
  /** fill/select/press value; for secrets this is never stored */
  value?: string;
  values?: string[];
  /** use parameter `param` instead of the literal value */
  param?: string;
  /** value came from a password field: never persisted, always parameterized */
  secret?: boolean;
  url?: string;
  /** tab index: 0 = first page */
  tab?: number;
  dialog?: 'accept' | 'dismiss';
  promptText?: string;
  assertion?: { type: AssertType; expected?: string; attribute?: string };
  wait?: { kind: 'timeout' | 'url' | 'visible' | 'load'; ms?: number; url?: string };
  deltaY?: number;
  files?: string[];
  disabled?: boolean;
  /** pathname where the step was recorded (for Page Object grouping) */
  pagePath?: string;
  /** element description for the step list */
  label?: string;
}

export type ParamSource = 'env' | 'csv' | 'json' | 'manual' | 'faker';
export const FAKER_KINDS = {
  email: 'faker.internet.email()',
  fullName: 'faker.person.fullName()',
  firstName: 'faker.person.firstName()',
  lastName: 'faker.person.lastName()',
  phone: 'faker.phone.number()',
  uuid: 'faker.string.uuid()',
  city: 'faker.location.city()',
  company: 'faker.company.name()',
  password: "faker.internet.password({ length: 14 })",
  word: 'faker.lorem.word()',
} as const;
export interface RecParam {
  name: string;
  source: ParamSource;
  /** env: variable name; manual: value; faker: kind; csv/json: column */
  value?: string;
  /** data rows for csv/json sources (stored with the recording, written next to the test on save) */
  rows?: Record<string, string>[];
}

export type OutputFormat = 'spec' | 'pom' | 'steps';
export interface OutputOptions {
  /** pagePath → class name */
  classNames?: Record<string, string>;
  /** first step id of a group → method name */
  methodNames?: Record<string, string>;
  /** step id → locator property name */
  locatorNames?: Record<string, string>;
}

export interface RecordingMeta {
  name: string;
  startUrl: string;
  testFolder: string;
}

// ───────────── helpers ─────────────

/** Single-quoted TS string literal; safe for any input. */
export function q(s: string): string {
  return `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')}'`;
}
export const ident = (s: string, fallback = 'item') => {
  const words = String(s).replace(/[^A-Za-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return fallback;
  const id = words.map((w, i) => (i === 0 ? w[0]!.toLowerCase() + w.slice(1) : w[0]!.toUpperCase() + w.slice(1).toLowerCase())).join('');
  return /^[0-9]/.test(id) ? `_${id}` : id.slice(0, 40);
};
const pascal = (s: string) => {
  const i = ident(s, 'page');
  return i[0]!.toUpperCase() + i.slice(1);
};
export const fileSafe = (s: string) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'recording';

export function locatorExpr(l: RecLocator, root = 'page'): string {
  const exact = l.exact === false ? '' : ', { exact: true }';
  switch (l.kind) {
    case 'role':
      return `${root}.getByRole(${q(l.role ?? 'button')}${l.value ? `, { name: ${q(l.value)}${l.exact === false ? '' : ', exact: true'} }` : ''})`;
    case 'label':
      return `${root}.getByLabel(${q(l.value)}${exact})`;
    case 'testid':
      return `${root}.getByTestId(${q(l.value)})`;
    case 'placeholder':
      return `${root}.getByPlaceholder(${q(l.value)}${exact})`;
    case 'text':
      return `${root}.getByText(${q(l.value)}${exact})`;
    case 'css':
      return `${root}.locator(${q(l.value)})`;
    case 'xpath':
      return `${root}.locator(${q(l.value.startsWith('xpath=') ? l.value : `xpath=${l.value}`)})`;
  }
}

/** Reliability heuristic shown next to every locator candidate. */
export function reliabilityOf(l: RecLocator): 'high' | 'medium' | 'low' {
  if (l.count !== undefined && l.count !== 1) return 'low';
  if (l.kind === 'role' || l.kind === 'label' || l.kind === 'testid') return 'high';
  if (l.kind === 'placeholder' || (l.kind === 'text' && l.value.length <= 40)) return 'medium';
  return 'low';
}

/** Expression that yields a step's value (literal, env var, faker data, data row or manual constant). */
export function valueExpr(step: RecStep, params: RecParam[]): string {
  const p = step.param ? params.find((x) => x.name === step.param) : undefined;
  if (p) return paramExpr(p);
  if (step.secret) return `process.env.${envName(step.param ?? 'password')}!`;
  return q(step.value ?? '');
}
export const envName = (name: string) => (/^TEST_/.test(name) ? name : `TEST_${name.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase().replace(/[^A-Z0-9_]/g, '_')}`);
function paramExpr(p: RecParam): string {
  switch (p.source) {
    case 'env':
      return `process.env.${p.value && /^[A-Za-z_][A-Za-z0-9_]*$/.test(p.value) ? p.value : envName(p.name)}!`;
    case 'faker':
    case 'manual':
      return `data.${ident(p.name)}`;
    case 'csv':
    case 'json':
      return `row.${ident(p.name)}`;
  }
}

const relUrl = (url: string, origin: string | null) => {
  try {
    const u = new URL(url);
    return origin && u.origin === origin ? u.pathname + u.search + u.hash : url;
  } catch {
    return url;
  }
};
const originOf = (url: string) => {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
};

/** Playwright statements for one step. `loc(step)` renders the element (lets the POM generator swap in page-object fields). */
export function stepLines(
  s: RecStep,
  ctx: { params: RecParam[]; origin: string | null; pageVar: (tab: number) => string; loc: (s: RecStep, l: RecLocator) => string },
): string[] {
  const page = ctx.pageVar(s.tab ?? 0);
  const el = s.locator ? ctx.loc(s, s.locator) : '';
  const v = () => valueExpr(s, ctx.params);
  switch (s.action) {
    case 'goto':
      return [`await ${page}.goto(${q(relUrl(s.url ?? '/', ctx.origin))});`];
    case 'click':
      return [`await ${el}.click();`];
    case 'dblclick':
      return [`await ${el}.dblclick();`];
    case 'rightclick':
      return [`await ${el}.click({ button: 'right' });`];
    case 'fill':
      return [`await ${el}.fill(${v()});`];
    case 'clear':
      return [`await ${el}.clear();`];
    case 'select':
      return [`await ${el}.selectOption(${s.values && s.values.length > 1 ? `[${s.values.map(q).join(', ')}]` : v()});`];
    case 'check':
      return [`await ${el}.check();`];
    case 'uncheck':
      return [`await ${el}.uncheck();`];
    case 'press':
      return [s.locator ? `await ${el}.press(${q(s.value ?? 'Enter')});` : `await ${page}.keyboard.press(${q(s.value ?? 'Enter')});`];
    case 'hover':
      return [`await ${el}.hover();`];
    case 'scroll':
      return [`await ${page}.mouse.wheel(0, ${Number(s.deltaY ?? 0)});`];
    case 'drag':
      return [`await ${el}.dragTo(${s.target ? ctx.loc(s, s.target) : el});`];
    case 'upload':
      return [
        `// Add the uploaded file(s) to the repository next to this test: ${(s.files ?? []).join(', ')}`,
        `await ${el}.setInputFiles([${(s.files ?? []).map((f) => `path.join(__dirname, 'files', ${q(f)})`).join(', ')}]);`,
      ];
    case 'wait':
      if (s.wait?.kind === 'url') return [`await ${page}.waitForURL(${q(relUrl(s.wait.url ?? '/', ctx.origin))});`];
      if (s.wait?.kind === 'visible' && s.locator) return [`await ${el}.waitFor();`];
      if (s.wait?.kind === 'load') return [`await ${page}.waitForLoadState();`];
      return [`await ${page}.waitForTimeout(${Number(s.wait?.ms ?? 1000)});`];
    case 'assert': {
      const a = s.assertion;
      if (!a) return [];
      const exp = a.expected ?? '';
      switch (a.type) {
        case 'url_equals':
          return [`await expect(${page}).toHaveURL(${q(relUrl(exp, ctx.origin))});`];
        case 'url_contains':
          return [`await expect(${page}).toHaveURL(new RegExp(${q(exp.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))}));`];
        case 'title_equals':
          return [`await expect(${page}).toHaveTitle(${q(exp)});`];
        case 'visible':
          return [`await expect(${el}).toBeVisible();`];
        case 'hidden':
          return [`await expect(${el}).toBeHidden();`];
        case 'enabled':
          return [`await expect(${el}).toBeEnabled();`];
        case 'disabled':
          return [`await expect(${el}).toBeDisabled();`];
        case 'checked':
          return [`await expect(${el}).toBeChecked();`];
        case 'text_equals':
          return [`await expect(${el}).toHaveText(${s.param ? v() : q(exp)});`];
        case 'text_contains':
          return [`await expect(${el}).toContainText(${s.param ? v() : q(exp)});`];
        case 'value_equals':
          return [`await expect(${el}).toHaveValue(${s.param ? v() : q(exp)});`];
        case 'count':
          return [`await expect(${el}).toHaveCount(${Number(exp) || 0});`];
        case 'attribute_equals':
          return [`await expect(${el}).toHaveAttribute(${q(a.attribute ?? '')}, ${q(exp)});`];
      }
      return [];
    }
    case 'dialog':
    case 'newTab':
    case 'switchTab':
      return []; // rendered around the triggering step, see bodyLines
  }
}

/** Renders the active steps of a test body, handling popups (new tabs) and dialogs around their triggering step. */
function bodyLines(steps: RecStep[], params: RecParam[], origin: string | null, loc: (s: RecStep, l: RecLocator) => string): string[] {
  const active = steps.filter((s) => !s.disabled);
  const pageVar = (tab: number) => (tab === 0 ? 'page' : `page${tab}`);
  const out: string[] = [];
  const frameRoot = (s: RecStep) => (s.frames ?? []).reduce((acc, f) => `${acc}.frameLocator(${q(f)})`, pageVar(s.tab ?? 0));
  const locWithFrames = (s: RecStep, l: RecLocator) => (s.frames?.length ? locatorExpr(l, frameRoot(s)) : loc(s, l));
  for (let i = 0; i < active.length; i++) {
    const s = active[i]!;
    const next = active[i + 1];
    if (s.action === 'dialog' || s.action === 'switchTab') continue;
    if (s.action === 'newTab') {
      // a tab opened without a recorded trigger (e.g. window.open on load)
      out.push(`const ${pageVar(s.tab ?? 1)} = await page.context().waitForEvent('page');`);
      continue;
    }
    if (next?.action === 'dialog') {
      out.push(`${pageVar(s.tab ?? 0)}.once('dialog', (dialog) => dialog.${next.dialog === 'dismiss' ? 'dismiss()' : `accept(${next.promptText ? q(next.promptText) : ''})`});`);
    }
    const popup = next?.action === 'newTab' ? next : undefined;
    if (popup) out.push(`const ${pageVar(popup.tab ?? 1)}Promise = ${pageVar(s.tab ?? 0)}.waitForEvent('popup');`);
    out.push(...stepLines(s, { params, origin, pageVar, loc: locWithFrames }));
    if (popup) {
      out.push(`const ${pageVar(popup.tab ?? 1)} = await ${pageVar(popup.tab ?? 1)}Promise;`);
      i++;
    }
  }
  return out;
}

function dataPrelude(params: RecParam[]): { imports: string[]; top: string[]; inTest: string[]; rowsFile: string | null } {
  const imports: string[] = [];
  const top: string[] = [];
  const inTest: string[] = [];
  const fakers = params.filter((p) => p.source === 'faker' || p.source === 'manual');
  if (params.some((p) => p.source === 'faker')) imports.push("import { faker } from '@faker-js/faker';");
  if (fakers.length) {
    inTest.push('const data = {');
    for (const p of fakers) inTest.push(`  ${ident(p.name)}: ${p.source === 'faker' ? FAKER_KINDS[(p.value ?? 'word') as keyof typeof FAKER_KINDS] ?? 'faker.lorem.word()' : q(p.value ?? '')},`);
    inTest.push('};');
  }
  const rowsFile = params.some((p) => p.source === 'csv' || p.source === 'json') ? 'rows' : null;
  return { imports, top, inTest, rowsFile };
}

export interface GeneratedFile {
  path: string;
  content: string;
}

/** Data rows shared by all csv/json params, keyed by parameter name. */
export function dataRows(params: RecParam[]): Record<string, string>[] {
  const src = params.filter((p) => p.source === 'csv' || p.source === 'json');
  const n = Math.max(0, ...src.map((p) => p.rows?.length ?? 0));
  return Array.from({ length: n }, (_, i) => Object.fromEntries(src.map((p) => [ident(p.name), p.rows?.[i]?.[p.value ?? p.name] ?? ''])));
}

/** Generates the file set for a recording. The first file is the spec. */
export function generateFiles(meta: RecordingMeta, steps: RecStep[], params: RecParam[], format: OutputFormat, opts: OutputOptions = {}): GeneratedFile[] {
  const origin = originOf(meta.startUrl);
  const folder = meta.testFolder.replace(/^\/+|\/+$/g, '') || 'tests';
  const base = fileSafe(meta.name);
  const specPath = `${folder}/${base}.spec.ts`;
  const d = dataPrelude(params);
  const rows = dataRows(params);
  const needsPath = steps.some((s) => !s.disabled && s.action === 'upload') || rows.length > 0;
  const headerImports = ["import { test, expect } from '@playwright/test';", ...(needsPath ? ["import path from 'node:path';"] : []), ...d.imports];
  if (rows.length) headerImports.push("import fs from 'node:fs';");

  const wrapTest = (bodyArr: string[], extraImports: string[] = []) => {
    const lines = [...headerImports, ...extraImports, ''];
    const indent = (arr: string[], n: number) => arr.map((l) => (l ? ' '.repeat(n) + l : l));
    if (rows.length) {
      lines.push(`const rows: Record<string, string>[] = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', ${q(`${base}.json`)}), 'utf8'));`, '');
      lines.push('for (const [i, row] of rows.entries()) {');
      lines.push(`  test(\`${meta.name.replace(/[`\\$]/g, '\\$&')} #\${i + 1}\`, async ({ page }) => {`);
      lines.push(...indent([...d.inTest, ...bodyArr], 4));
      lines.push('  });', '}');
    } else {
      lines.push(`test(${q(meta.name)}, async ({ page }) => {`);
      lines.push(...indent([...d.inTest, ...bodyArr], 2));
      lines.push('});');
    }
    return lines.join('\n') + '\n';
  };

  const dataFiles: GeneratedFile[] = rows.length ? [{ path: `${folder}/data/${base}.json`, content: JSON.stringify(rows, null, 2) + '\n' }] : [];

  if (format === 'spec') return [{ path: specPath, content: wrapTest(bodyLines(steps, params, origin, (_s, l) => locatorExpr(l))) }, ...dataFiles];

  // Group consecutive steps recorded on the same page.
  const active = steps.filter((s) => !s.disabled);
  const groups: { pagePath: string; steps: RecStep[] }[] = [];
  for (const s of active) {
    const p = s.pagePath ?? '/';
    const last = groups[groups.length - 1];
    if (last && last.pagePath === p && !(s.action === 'goto' && last.steps.length)) last.steps.push(s);
    else groups.push({ pagePath: p, steps: [s] });
  }
  const className = (p: string) => opts.classNames?.[p] || `${pascal(p === '/' ? 'home' : p.split('/').filter(Boolean).slice(-1)[0]!)}Page`;
  const methodName = (g: { steps: RecStep[] }, i: number) => opts.methodNames?.[g.steps[0]!.id] || defaultMethodName(g.steps, i);
  // parameters a group needs become method arguments
  const groupArgs = (g: { steps: RecStep[] }) => [...new Set(g.steps.filter((s) => s.param || s.secret).map((s) => ident(s.param ?? 'password')))];
  const argsLoc = (s: RecStep) => (s.param || s.secret ? ident(s.param ?? 'password') : null);

  if (format === 'steps') {
    const stepFile = `${folder}/steps/${base}.steps.ts`;
    const fns = groups.map((g, i) => {
      const args = groupArgs(g);
      const lines = bodyLines(g.steps, params, origin, (_s, l) => locatorExpr(l)).map((l) => replaceArgs(l, g.steps, params, argsLoc));
      return [`export async function ${methodName(g, i)}(page: Page${args.map((a) => `, ${a}: string`).join('')}) {`, ...lines.map((l) => `  ${l}`), '}'].join('\n');
    });
    const steplib = ["import { expect, type Page } from '@playwright/test';", ...(needsPath ? ["import path from 'node:path';"] : []), '', fns.join('\n\n'), ''].join('\n');
    const calls = groups.map((g, i) => `await ${methodName(g, i)}(page${groupArgs(g).map((a) => `, ${argExpr(a, g.steps, params)}`).join('')});`);
    const imp = `import { ${groups.map((g, i) => methodName(g, i)).join(', ')} } from './steps/${base}.steps';`;
    return [{ path: specPath, content: wrapTest(calls, [imp]) }, { path: stepFile, content: steplib }, ...dataFiles];
  }

  // Page Object Model
  const classes = new Map<string, { name: string; fields: Map<string, string>; methods: string[] }>();
  const fieldFor = new Map<string, string>();
  groups.forEach((g, i) => {
    const name = className(g.pagePath);
    const c = classes.get(name) ?? { name, fields: new Map<string, string>(), methods: [] as string[] };
    classes.set(name, c);
    for (const s of g.steps) {
      for (const l of [s.locator, s.target]) {
        if (!l || s.frames?.length) continue;
        const expr = locatorExpr(l, 'this.page');
        const existing = [...c.fields].find(([, e]) => e === expr)?.[0];
        const fname = existing ?? uniqueField(opts.locatorNames?.[s.id] || defaultFieldName(s, l), c.fields);
        c.fields.set(fname, expr);
        fieldFor.set(`${s.id}:${l === s.target ? 't' : 'l'}`, `this.${fname}`);
      }
    }
    const args = groupArgs(g);
    const lines = bodyLines(g.steps, params, origin, (s, l) => fieldFor.get(`${s.id}:${l === s.target ? 't' : 'l'}`) ?? locatorExpr(l, 'this.page'))
      .map((l) => replaceArgs(l, g.steps, params, argsLoc))
      // shortcut: page objects drive the first tab only; multi-tab flows should use the single-spec format.
      .map((l) => l.replace(/(?<![.\w])page(?=\.)/g, 'this.page'));
    c.methods.push([`  async ${methodName(g, i)}(${args.map((a) => `${a}: string`).join(', ')}) {`, ...lines.map((l) => `    ${l}`), '  }'].join('\n'));
  });
  const files: GeneratedFile[] = [];
  for (const c of classes.values()) {
    const fields = [...c.fields].map(([n]) => `  readonly ${n}: Locator;`).join('\n');
    const init = [...c.fields].map(([n, e]) => `    this.${n} = ${e};`).join('\n');
    files.push({
      path: `${folder}/pages/${c.name}.ts`,
      content: `import { expect, type Locator, type Page } from '@playwright/test';\n${needsPath ? "import path from 'node:path';\n" : ''}\nexport class ${c.name} {\n  readonly page: Page;\n${fields}\n\n  constructor(page: Page) {\n    this.page = page;\n${init}\n  }\n\n${c.methods.join('\n\n')}\n}\n`,
    });
  }
  const inst = [...classes.values()].map((c) => `const ${c.name[0]!.toLowerCase() + c.name.slice(1)} = new ${c.name}(page);`);
  const calls = groups.map((g, i) => {
    const c = className(g.pagePath);
    return `await ${c[0]!.toLowerCase() + c.slice(1)}.${methodName(g, i)}(${groupArgs(g).map((a) => argExpr(a, g.steps, params)).join(', ')});`;
  });
  const imports = [...classes.values()].map((c) => `import { ${c.name} } from './pages/${c.name}';`);
  return [{ path: specPath, content: wrapTest([...inst, ...calls], imports) }, ...files, ...dataFiles];
}

function replaceArgs(line: string, steps: RecStep[], params: RecParam[], argOf: (s: RecStep) => string | null): string {
  let out = line;
  for (const s of steps) {
    const a = argOf(s);
    if (!a) continue;
    const expr = valueExpr(s, params);
    out = out.split(expr).join(a);
  }
  return out;
}
function argExpr(arg: string, steps: RecStep[], params: RecParam[]): string {
  const s = steps.find((x) => ident(x.param ?? 'password') === arg && (x.param || x.secret));
  return s ? valueExpr(s, params) : "''";
}
function uniqueField(name: string, fields: Map<string, string>): string {
  let n = name;
  let i = 2;
  while (fields.has(n)) n = `${name}${i++}`;
  return n;
}
function defaultFieldName(s: RecStep, l: RecLocator): string {
  const suffix = l.kind === 'role' ? pascal(l.role ?? 'element') : s.action === 'fill' ? 'Input' : 'Element';
  return ident(`${l.value.slice(0, 30)} ${suffix}`, 'element');
}
function defaultMethodName(steps: RecStep[], i: number): string {
  const fill = steps.filter((s) => s.action === 'fill').length;
  const click = steps.find((s) => s.action === 'click' && s.locator?.kind === 'role');
  if (steps[0]?.action === 'goto' && steps.length === 1) return i === 0 ? 'open' : `open${i}`;
  if (click && fill) return ident(`submit ${click.locator!.value}`, `step${i + 1}`);
  if (click) return ident(`click ${click.locator!.value}`, `step${i + 1}`);
  if (steps.every((s) => s.action === 'assert')) return `verify${i + 1}`;
  return `step${i + 1}`;
}

/** One-line description of a step for the step list. */
export function describeStep(s: RecStep): string {
  const what = s.label || (s.locator ? (s.locator.kind === 'role' ? `${s.locator.role} "${s.locator.value}"` : `"${s.locator.value}"`) : '');
  switch (s.action) {
    case 'goto':
      return `Navigate to ${s.url}`;
    case 'fill':
      return `Fill ${what}${s.secret ? ' (secret)' : s.param ? ` with {{${s.param}}}` : ''}`;
    case 'press':
      return `Press ${s.value}${what ? ` in ${what}` : ''}`;
    case 'select':
      return `Select "${s.value}" in ${what}`;
    case 'assert':
      return `Assert ${s.assertion ? ASSERT_TYPES[s.assertion.type] : ''}${s.assertion?.expected ? ` "${s.assertion.expected}"` : ''}${what ? ` · ${what}` : ''}`;
    case 'wait':
      return `Wait for ${s.wait?.kind === 'timeout' ? `${s.wait.ms} ms` : s.wait?.kind === 'url' ? s.wait.url : s.wait?.kind ?? ''}`;
    case 'dialog':
      return `${s.dialog === 'dismiss' ? 'Dismiss' : 'Accept'} dialog`;
    case 'newTab':
      return `New tab #${s.tab}`;
    case 'switchTab':
      return `Switch to tab #${s.tab}`;
    case 'scroll':
      return `Scroll ${s.deltaY}px`;
    case 'drag':
      return `Drag ${what} to "${s.target?.value ?? ''}"`;
    case 'upload':
      return `Upload ${(s.files ?? []).join(', ')} to ${what}`;
    default:
      return `${s.action[0]!.toUpperCase()}${s.action.slice(1)} ${what}`;
  }
}
