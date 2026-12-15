import { Ban, CheckCircle2, Circle, CircleDashed, Clock, Hourglass, Loader2, MinusCircle, TimerOff, TriangleAlert, XCircle } from 'lucide-react';
import { cn, Tooltip } from '@testhub/ui';
import { HTTP_METHOD_COLORS, type ExecutionStatus } from '@testhub/shared-types';

/** Status is never conveyed by colour alone: every status has an icon and a label. */
export const STATUS: Record<string, { label: string; icon: typeof Circle; cls: string; spin?: boolean }> = {
  PENDING: { label: 'Pending', icon: CircleDashed, cls: 'text-muted-foreground' },
  QUEUED: { label: 'Queued', icon: Hourglass, cls: 'text-muted-foreground' },
  PREPARING: { label: 'Preparing', icon: Loader2, cls: 'text-running', spin: true },
  RUNNING: { label: 'Running', icon: Loader2, cls: 'text-running', spin: true },
  PASSED: { label: 'Passed', icon: CheckCircle2, cls: 'text-success' },
  FAILED: { label: 'Failed', icon: XCircle, cls: 'text-destructive' },
  SKIPPED: { label: 'Skipped', icon: MinusCircle, cls: 'text-muted-foreground' },
  CANCELLED: { label: 'Cancelled', icon: Ban, cls: 'text-muted-foreground' },
  TIMEOUT: { label: 'Timeout', icon: TimerOff, cls: 'text-warning' },
  ERROR: { label: 'Error', icon: TriangleAlert, cls: 'text-destructive' },
};

export function StatusIcon({ status, className, title }: { status?: string | null; className?: string; title?: boolean }) {
  const s = STATUS[status ?? ''] ?? { label: 'Not run', icon: Circle, cls: 'text-muted-foreground/50' };
  const Icon = s.icon;
  const icon = <Icon className={cn('size-3.5 shrink-0', s.cls, s.spin && 'animate-spin', className)} aria-label={s.label} role="img" />;
  return title ? <Tooltip content={s.label}>{icon}</Tooltip> : icon;
}

const BG: Record<string, string> = {
  PASSED: 'bg-success/12 border-success/30',
  FAILED: 'bg-destructive/12 border-destructive/30',
  ERROR: 'bg-destructive/12 border-destructive/30',
  TIMEOUT: 'bg-warning/12 border-warning/30',
  RUNNING: 'bg-running/12 border-running/30',
  PREPARING: 'bg-running/12 border-running/30',
};

export function StatusBadge({ status, category, className }: { status: ExecutionStatus | string; category?: string | null; className?: string }) {
  const s = STATUS[status] ?? STATUS.PENDING!;
  const label = category === 'INFRASTRUCTURE' && status === 'ERROR' ? 'Infra error' : category === 'TEST_CODE' && status === 'ERROR' ? 'Test error' : s.label;
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-md border border-border px-1.5 py-0.5 text-[11px] font-medium', BG[status], s.cls, className)}>
      <StatusIcon status={status} className="size-3" />
      {label}
    </span>
  );
}

export function MethodBadge({ method, className }: { method: string | null; className?: string }) {
  if (!method) return null;
  const color = HTTP_METHOD_COLORS[method] ?? '#A1A1AA';
  return (
    <span className={cn('inline-block w-12 shrink-0 font-mono text-[10px] font-semibold tracking-tight', className)} style={{ color }}>
      {method === 'DELETE' ? 'DEL' : method}
    </span>
  );
}

export function KindBadge({ kind }: { kind: string }) {
  const label = kind === 'PLAYWRIGHT' ? 'UI' : kind === 'POSTMAN' ? 'API' : kind === 'K6' ? 'k6' : 'Suite';
  return <span className="rounded border border-border px-1 py-px text-[10px] font-medium text-muted-foreground">{label}</span>;
}

export function Clock3({ className }: { className?: string }) {
  return <Clock className={className} />;
}
