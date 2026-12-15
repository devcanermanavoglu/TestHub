import { prisma } from './context';
import { publish } from './log-sink';

/** Live counters for one execution: throttled DB writes + pub/sub events. */
export class Progress {
  total = 0;
  completed = 0;
  passed = 0;
  failed = 0;
  skipped = 0;
  current: string | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly executionId: string) {}

  /** Handles a "::testhub::" event emitted by the runner reporter. */
  onEvent(e: { type: string; total?: number; title?: string; outcome?: string; status?: string; willRetry?: boolean }) {
    if (e.type === 'begin') this.total = e.total ?? 0;
    else if (e.type === 'testBegin') this.current = e.title ?? null;
    else if (e.type === 'testEnd' && !e.willRetry) {
      this.completed++;
      if (e.status === 'skipped' || e.outcome === 'skipped') this.skipped++;
      else if (e.outcome === 'expected' || e.outcome === 'flaky') this.passed++;
      else this.failed++;
      void publish({ type: 'item', executionId: this.executionId, item: { name: e.title ?? '', status: e.outcome ?? e.status ?? '', durationMs: 0 } });
    } else return;
    this.schedule();
  }

  private schedule() {
    this.timer ??= setTimeout(() => void this.flush(), 400);
  }

  async flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await prisma.execution.update({
      where: { id: this.executionId },
      data: { total: this.total, completed: this.completed, passed: this.passed, failed: this.failed, skipped: this.skipped, currentTest: this.current },
    });
    await publish({
      type: 'progress',
      executionId: this.executionId,
      total: this.total,
      completed: this.completed,
      passed: this.passed,
      failed: this.failed,
      skipped: this.skipped,
      currentTest: this.current,
    });
  }
}

export const EVENT_PREFIX = '::testhub::';
