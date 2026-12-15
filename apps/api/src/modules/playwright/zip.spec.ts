import yazl from 'yazl';
import { extractZip, stripCommonRoot, ZipRejected } from './zip';
import { analyzeDependencies } from './dependencies';

function makeZip(entries: { name: string; data: Buffer; mode?: number; compress?: boolean }[]): Promise<Buffer> {
  return new Promise((resolve) => {
    const z = new yazl.ZipFile();
    for (const e of entries) z.addBuffer(e.data, e.name, { mode: e.mode, compress: e.compress ?? true });
    z.end();
    const chunks: Buffer[] = [];
    z.outputStream.on('data', (c: Buffer) => chunks.push(c));
    z.outputStream.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

describe('extractZip', () => {
  it('extracts files, strips the common root and skips node_modules', async () => {
    const zip = await makeZip([
      { name: 'proj/tests/a.spec.ts', data: Buffer.from('x') },
      { name: 'proj/playwright.config.ts', data: Buffer.from('y') },
      { name: 'proj/node_modules/x/index.js', data: Buffer.from('z') },
    ]);
    const { files } = await extractZip(zip);
    const stripped = stripCommonRoot(files);
    expect([...stripped.keys()].sort()).toEqual(['playwright.config.ts', 'tests/a.spec.ts']);
  });

  it('skips symlinks', async () => {
    const zip = await makeZip([
      { name: 'a.spec.ts', data: Buffer.from('x') },
      { name: 'evil', data: Buffer.from('/etc/passwd'), mode: 0o120777 },
    ]);
    const { files, skipped } = await extractZip(zip);
    expect(files.has('evil')).toBe(false);
    expect(skipped[0]).toContain('symlink');
  });

  it('rejects highly compressed bombs', async () => {
    const zip = await makeZip([{ name: 'bomb.txt', data: Buffer.alloc(5 * 1024 * 1024, 0) }]);
    await expect(extractZip(zip)).rejects.toBeInstanceOf(ZipRejected);
  });

  it('rejects too many entries / oversize totals', async () => {
    const zip = await makeZip(Array.from({ length: 5 }, (_, i) => ({ name: `f${i}.ts`, data: Buffer.from('x') })));
    await expect(extractZip(zip, { maxEntries: 3, maxFileBytes: 1e6, maxTotalBytes: 1e6, maxRatio: 200 })).rejects.toThrow(/entries/);
  });

  it('rejects path traversal', async () => {
    // yazl refuses to write "..", so patch the name bytes in the archive.
    const zip = await makeZip([{ name: 'aa/evil.ts', data: Buffer.from('x'), compress: false }]);
    const patched = Buffer.from(zip.toString('latin1').split('aa/evil.ts').join('../evil.ts'), 'latin1');
    await expect(extractZip(patched)).rejects.toBeInstanceOf(ZipRejected);
  });
});

describe('analyzeDependencies', () => {
  it('flags non-allowlisted deps and imports', () => {
    const files = new Map([
      ['package.json', Buffer.from(JSON.stringify({ devDependencies: { '@playwright/test': '1', axios: '1' }, scripts: { postinstall: 'curl evil' } }))],
      ['tests/a.spec.ts', Buffer.from("import { test } from '@playwright/test';\nimport fs from 'node:fs';\nimport _ from 'lodash/fp';\nimport { x } from '../pages/x';")],
    ]);
    const w = analyzeDependencies(files);
    expect(w.some((x) => x.includes('"axios"'))).toBe(true);
    expect(w.some((x) => x.includes('"lodash"'))).toBe(true);
    expect(w.some((x) => x.includes('scripts are ignored'))).toBe(true);
    expect(w.some((x) => x.includes('"@playwright/test"'))).toBe(false);
  });
});
