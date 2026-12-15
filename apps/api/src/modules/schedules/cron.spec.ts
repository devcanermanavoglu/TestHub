import { isValidTimezone, nextRuns } from './cron';

describe('cron helpers', () => {
  it('computes next runs in Europe/Istanbul (UTC+3)', () => {
    const [n] = nextRuns('0 9 * * *', 'Europe/Istanbul', 1, new Date('2026-01-05T00:00:00Z'));
    expect(n!.toISOString()).toBe('2026-01-05T06:00:00.000Z');
  });
  it('supports every-30-minutes and weekdays', () => {
    const runs = nextRuns('*/30 * * * *', 'UTC', 3, new Date('2026-01-05T10:10:00Z'));
    expect(runs.map((d) => d.toISOString())).toEqual(['2026-01-05T10:30:00.000Z', '2026-01-05T11:00:00.000Z', '2026-01-05T11:30:00.000Z']);
    const [sat] = nextRuns('0 8 * * 1-5', 'UTC', 1, new Date('2026-01-10T00:00:00Z')); // Saturday
    expect(sat!.getUTCDay()).toBe(1);
  });
  it('rejects bad input', () => {
    expect(() => nextRuns('not a cron')).toThrow();
    expect(isValidTimezone('Mars/Olympus')).toBe(false);
  });
});
