import { builtinModules } from 'node:module';

/** Packages pre-installed in the Playwright runner image (see infrastructure/runners/playwright/package.json). */
export const RUNNER_ALLOWLIST = new Set(['@playwright/test', 'playwright', 'playwright-core', '@faker-js/faker', 'dotenv']);
/** Type-only / tooling packages that are harmless when absent at runtime. */
const IGNORABLE = new Set(['typescript', '@types/node', 'ts-node', 'eslint', 'prettier']);

const builtins = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`)]);
const IMPORT_RE = /(?:import\s[^'"]*?from\s*|import\s*\(\s*|require\s*\(\s*|^\s*import\s*)['"]([^'"\n]+)['"]/gm;

const pkgName = (spec: string) => (spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]!);

/**
 * Warns about dependencies the sandbox cannot provide. Uploaded package.json is never installed (its scripts never run).
 * Import scanning here is only for user-facing warnings; test discovery itself uses Playwright's --list in the sandbox.
 */
export function analyzeDependencies(files: Map<string, Buffer>): string[] {
  const warnings = new Set<string>();
  const pkg = files.get('package.json');
  if (pkg) {
    try {
      const json = JSON.parse(pkg.toString('utf8')) as Record<string, Record<string, string> | undefined>;
      for (const dep of Object.keys({ ...json.dependencies, ...json.devDependencies })) {
        if (!RUNNER_ALLOWLIST.has(dep) && !IGNORABLE.has(dep) && !dep.startsWith('@types/')) {
          warnings.add(`package.json dependency "${dep}" is not available in the runner (allowlist: ${[...RUNNER_ALLOWLIST].join(', ')})`);
        }
      }
      if (json.scripts && Object.keys(json.scripts).length) {
        warnings.add('package.json scripts are ignored — TestHub never runs install or lifecycle scripts');
      }
    } catch {
      warnings.add('package.json is not valid JSON');
    }
  }
  for (const [path, buf] of files) {
    if (!/\.[cm]?[jt]sx?$/.test(path)) continue;
    for (const m of buf.toString('utf8').matchAll(IMPORT_RE)) {
      const spec = m[1]!;
      if (spec.startsWith('.') || spec.startsWith('/') || builtins.has(spec) || builtins.has(spec.split('/')[0]!)) continue;
      const name = pkgName(spec);
      if (!RUNNER_ALLOWLIST.has(name) && !IGNORABLE.has(name)) warnings.add(`${path} imports "${name}", which is not in the runner allowlist`);
    }
  }
  return [...warnings];
}
