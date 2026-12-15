import { Report, toCsv, toHtml, toJUnit } from './report-formatters';

const report: Report = {
  id: 'x',
  runNumber: 7,
  name: 'Smoke <suite>',
  project: 'CRM',
  kind: 'PLAYWRIGHT',
  status: 'FAILED',
  environment: 'Staging',
  browser: 'chromium',
  executedBy: 'Ada',
  startedAt: new Date('2026-01-01T00:00:00Z'),
  finishedAt: new Date('2026-01-01T00:01:00Z'),
  durationMs: 60000,
  failureCategory: 'ASSERTION',
  errorMessage: null,
  summary: { total: 2, passed: 1, failed: 1, skipped: 0, cancelled: 0, flaky: 0, successRate: 50 },
  items: [
    { step: null, name: 'ok', titlePath: ['Login', 'ok'], kind: 'PLAYWRIGHT', status: 'PASSED', durationMs: 10, retries: 0, isFlaky: false, projectName: 'chromium', file: 'a.spec.ts', line: 3, errorMessage: null, errorStack: null, assertions: [], screenshots: [] },
    { step: null, name: '=cmd()', titlePath: ['Login', '=cmd()'], kind: 'PLAYWRIGHT', status: 'FAILED', durationMs: 20, retries: 1, isFlaky: false, projectName: 'chromium', file: 'a.spec.ts', line: 9, errorMessage: 'expected <b>', errorStack: 'stack', assertions: [{ name: 'toBe', passed: false, skipped: false, message: 'nope' }], screenshots: [] },
  ],
};

describe('report formatters', () => {
  it('JUnit has failures and escapes XML', () => {
    const x = toJUnit(report);
    expect(x).toContain('failures="1"');
    expect(x).toContain('<failure message="expected &lt;b&gt;"');
    expect(x).toContain('name="Smoke &lt;suite&gt;"');
  });
  it('CSV neutralises formula injection', () => {
    const c = toCsv(report);
    expect(c.split('\n')[2]).toContain("'=cmd()");
  });
  it('HTML escapes user content', () => {
    const h = toHtml(report);
    expect(h).toContain('Smoke &lt;suite&gt;');
    expect(h).not.toContain('<b>expected');
  });
});
