import { fileFilter, folderFilter, location } from './execution-planner';

describe('playwright CLI filters', () => {
  it('anchors and escapes file paths', () => {
    expect(fileFilter('tests/auth/login.spec.ts')).toBe('^/work/tests/auth/login\\.spec\\.ts$');
    expect(new RegExp(fileFilter('tests/a.spec.ts')).test('/work/tests/a.spec.ts')).toBe(true);
    expect(new RegExp(fileFilter('tests/a.spec.ts')).test('/work/other/tests/a.spec.ts')).toBe(false);
    expect(new RegExp(fileFilter('tests/a.spec.ts')).test('/work/tests/aXspec.ts')).toBe(false);
  });
  it('builds file:line locations and folder prefixes', () => {
    expect(location('t/x (1).spec.ts', 12)).toBe('^/work/t/x \\(1\\)\\.spec\\.ts$:12');
    expect(new RegExp(folderFilter('tests/auth/')).test('/work/tests/auth/login.spec.ts')).toBe(true);
    expect(new RegExp(folderFilter('tests/auth')).test('/work/tests/authz/x.spec.ts')).toBe(false);
  });
});
