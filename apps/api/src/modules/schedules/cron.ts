import { CronExpressionParser } from 'cron-parser';

export const DEFAULT_TZ = 'Europe/Istanbul';

export function isValidTimezone(tz: string) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Next fire times for a cron expression; throws on invalid input. */
export function nextRuns(cron: string, tz = DEFAULT_TZ, count = 1, from = new Date()): Date[] {
  const it = CronExpressionParser.parse(cron, { tz, currentDate: from });
  return Array.from({ length: count }, () => it.next().toDate());
}
