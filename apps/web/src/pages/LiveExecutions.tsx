import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Activity, Ban } from 'lucide-react';
import { Button, Card, Progress, toast } from '@testhub/ui';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { ago, duration } from '@/lib/format';
import type { ExecutionRow } from '@/lib/types';
import { ConfirmDialog, EmptyState, ErrorState, LoadingRows, PageHeader, ProjectDot } from '@/components/common';
import { KindBadge, StatusBadge } from '@/components/status';

export default function LiveExecutions() {
  const { can } = useAuth();
  // Socket activity events invalidate ['executions'] (AppLayout); the interval is only a safety net.
  const q = useQuery({ queryKey: ['executions', 'active'], queryFn: () => api.get<ExecutionRow[]>('/executions/active'), refetchInterval: 15_000 });
  const [cancelling, setCancelling] = useState<ExecutionRow | null>(null);
  const cancel = useMutation({
    mutationFn: (id: string) => api.post(`/executions/${id}/cancel`),
    onSuccess: () => toast.success('Cancellation requested'),
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Cancel failed'),
  });
  const running = q.data?.filter((e) => ['PREPARING', 'RUNNING'].includes(e.status)) ?? [];
  const waiting = q.data?.filter((e) => ['PENDING', 'QUEUED'].includes(e.status)) ?? [];

  const Row = ({ e }: { e: ExecutionRow }) => {
    const pct = e.total ? Math.round((e.completed / e.total) * 100) : 0;
    return (
      <Card className="space-y-2 p-3">
        <div className="flex items-center gap-2">
          <StatusBadge status={e.status} />
          <KindBadge kind={e.kind} />
          <Link to={`/executions/${e.id}`} className="min-w-0 flex-1 truncate font-medium hover:underline">
            <span className="font-mono text-muted-foreground">#{e.runNumber}</span> {e.name}
          </Link>
          <span className="hidden items-center sm:flex gap-1 text-xs text-muted-foreground">
            <ProjectDot color={e.project.color} /> {e.project.name}
          </span>
          {can('executions:run') && (
            <Button size="sm" variant="ghost" onClick={() => setCancelling(e)} aria-label={`Cancel #${e.runNumber}`}>
              <Ban />
            </Button>
          )}
        </div>
        {['PREPARING', 'RUNNING'].includes(e.status) && (
          <>
            <Progress value={pct} indicatorClassName={e.failed ? 'bg-destructive' : 'bg-running'} aria-label={`Progress ${pct}%`} />
            <div className="flex justify-between text-xs text-muted-foreground">
              <span className="truncate">{e.currentTest ?? (e.status === 'PREPARING' ? 'Preparing sandbox…' : '')}</span>
              <span className="shrink-0 tabular-nums">
                {e.completed}/{e.total || '?'} · ✓{e.passed} ✗{e.failed} · {duration(e.startedAt ? Date.now() - new Date(e.startedAt).getTime() : null)}
              </span>
            </div>
          </>
        )}
        {['PENDING', 'QUEUED'].includes(e.status) && (
          <p className="text-xs text-muted-foreground">
            {e.status === 'PENDING' ? 'Waiting for the previous scheduled run to finish' : 'Waiting for a free worker'} · queued {ago(e.createdAt)} by {e.triggeredBy?.name ?? 'schedule'}
          </p>
        )}
      </Card>
    );
  };

  return (
    <div>
      <PageHeader title="Live Executions" description="Updates in real time over WebSocket" />
      {q.isLoading ? (
        <LoadingRows />
      ) : q.error ? (
        <ErrorState error={q.error} retry={() => q.refetch()} />
      ) : !q.data?.length ? (
        <EmptyState icon={Activity} title="Nothing is running" description="Start a run from the Test Explorer, a suite, or Quick Run." />
      ) : (
        <div className="space-y-6 p-4 sm:p-6">
          <section className="space-y-2">
            <h2 className="text-sm font-medium">Running ({running.length})</h2>
            {running.map((e) => (
              <Row key={e.id} e={e} />
            ))}
          </section>
          {!!waiting.length && (
            <section className="space-y-2">
              <h2 className="text-sm font-medium">Queued ({waiting.length})</h2>
              {waiting.map((e) => (
                <Row key={e.id} e={e} />
              ))}
            </section>
          )}
        </div>
      )}
      <ConfirmDialog
        open={!!cancelling}
        onOpenChange={(o) => !o && setCancelling(null)}
        title={`Cancel #${cancelling?.runNumber}?`}
        destructive
        confirmLabel="Cancel execution"
        onConfirm={() => cancel.mutateAsync(cancelling!.id)}
      />
    </div>
  );
}
