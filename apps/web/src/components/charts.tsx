import type { ReactNode } from 'react';
import { Card, CardContent, CardHeader, CardTitle, cn } from '@testhub/ui';

/** Chart palette read from CSS variables so charts follow the theme. */
export const C = {
  primary: 'var(--primary)',
  success: 'var(--success)',
  destructive: 'var(--destructive)',
  warning: 'var(--warning)',
  running: 'var(--running)',
  muted: 'var(--muted-foreground)',
  grid: 'var(--border)',
};

export const axis = { stroke: 'var(--muted-foreground)', fontSize: 11, tickLine: false, axisLine: false } as const;

export const tooltipStyle = {
  contentStyle: { background: 'var(--popover)', border: '1px solid var(--border)', borderRadius: 6, fontSize: 12, color: 'var(--popover-foreground)' },
  labelStyle: { color: 'var(--muted-foreground)' },
  itemStyle: { color: 'var(--popover-foreground)' },
  cursor: { fill: 'var(--muted)', opacity: 0.4 },
};

export function ChartCard({ title, children, className, action, empty }: { title: string; children: ReactNode; className?: string; action?: ReactNode; empty?: boolean }) {
  return (
    <Card className={cn('flex flex-col', className)}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {action}
      </CardHeader>
      <CardContent className="h-56 shrink-0 p-3">{empty ? <div className="flex h-full items-center justify-center text-sm text-muted-foreground">No data in this range</div> : children}</CardContent>
    </Card>
  );
}

export const dayLabel = (d: string | Date) => new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
