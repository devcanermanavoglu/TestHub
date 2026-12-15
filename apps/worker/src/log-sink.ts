import { CHANNELS, ExecutionEvent, LogLine, maskSecrets } from '@testhub/shared-types';
import { prisma, redis } from './context';

/**
 * Buffers log lines, persists them (so reconnecting clients can catch up) and only then publishes them.
 * Secret values are masked before anything leaves the worker.
 */
export class LogSink {
  private buf: LogLine[] = [];
  private timer: NodeJS.Timeout | null = null;
  private flushing: Promise<void> = Promise.resolve();

  private constructor(
    private readonly executionId: string,
    private seq: number,
    private readonly secrets: string[],
  ) {}

  static async open(executionId: string, secrets: string[]) {
    const last = await prisma.executionLog.findFirst({ where: { executionId }, orderBy: { seq: 'desc' }, select: { seq: true } });
    return new LogSink(executionId, last?.seq ?? 0, secrets);
  }

  write(message: string, stream: LogLine['stream'] = 'stdout', level?: LogLine['level']) {
    const msg = maskSecrets(message, this.secrets).slice(0, 8000);
    const lvl = level ?? (stream === 'stderr' ? 'error' : /\b(error|failed|✘|✗)\b/i.test(msg) ? 'error' : /\bwarn/i.test(msg) ? 'warn' : 'info');
    this.buf.push({ seq: ++this.seq, ts: new Date().toISOString(), level: lvl, stream, message: msg });
    if (this.buf.length >= 200) void this.flush();
    else this.timer ??= setTimeout(() => void this.flush(), 300);
  }

  system(message: string, level: LogLine['level'] = 'info') {
    this.write(message, 'system', level);
  }

  flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const lines = this.buf;
    this.buf = [];
    if (!lines.length) return this.flushing;
    this.flushing = this.flushing.then(async () => {
      await prisma.executionLog.createMany({
        data: lines.map((l) => ({ executionId: this.executionId, seq: l.seq, ts: new Date(l.ts), level: l.level, stream: l.stream, message: l.message })),
        skipDuplicates: true,
      });
      await publish({ type: 'logs', executionId: this.executionId, lines });
    });
    return this.flushing;
  }
}

export function publish(e: ExecutionEvent) {
  return redis.publish(CHANNELS.executionEvents, JSON.stringify(e));
}
