import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ListOrdered } from 'lucide-react';
import { Badge, Card, CardHeader, CardTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@testhub/ui';
import { api } from '@/lib/api';
import { ago } from '@/lib/format';
import type { ExecutionRow } from '@/lib/types';
import { EmptyState, ErrorState, LoadingRows, PageHeader, ProjectDot, Stat } from '@/components/common';
import { StatusBadge } from '@/components/status';

type Counts = Record<'waiting' | 'active' | 'completed' | 'failed' | 'delayed' | 'prioritized' | 'paused', number>;
interface Stats {
  executions: Counts;
  performance: Counts;
  discovery: Counts;
  schedules: Counts;
  globalConcurrency: number | null;
  infraMaxAttempts: number;
}
interface Job {
  id: string;
  executionId: string;
  state: string;
  attemptsMade: number;
  failedReason?: string;
  timestamp: number;
  processedOn?: number;
}

export default function QueueMonitor() {
  const stats = useQuery({ queryKey: ['queue', 'stats'], queryFn: () => api.get<Stats>('/queues/stats'), refetchInterval: 5000 });
  const jobs = useQuery({ queryKey: ['queue', 'jobs'], queryFn: () => api.get<Job[]>('/queues/jobs'), refetchInterval: 5000 });
  const active = useQuery({ queryKey: ['executions', 'active'], queryFn: () => api.get<ExecutionRow[]>('/executions/active'), refetchInterval: 10_000 });
  const byId = new Map(active.data?.map((e) => [e.id, e]));

  if (stats.isLoading) return <LoadingRows />;
  if (stats.error) return <ErrorState error={stats.error} retry={() => stats.refetch()} />;
  const s = stats.data!;
  const ex = s.executions;
  return (
    <div>
      <PageHeader title="Queue Monitor" description={`BullMQ · global concurrency ${s.globalConcurrency ?? 'unlimited'} · infrastructure retries up to ${s.infraMaxAttempts} attempts`} />
      <div className="space-y-4 p-6">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
          <Stat label="Waiting" value={ex.waiting + ex.prioritized} />
          <Stat label="Active" value={ex.active} tone="running" />
          <Stat label="Delayed (retry backoff)" value={ex.delayed} tone="warning" />
          <Stat label="Failed jobs" value={ex.failed} tone="destructive" />
          <Stat label="Completed (kept)" value={ex.completed} />
          <Stat label="k6 waiting / active" value={`${s.performance.waiting} / ${s.performance.active}`} />
          <Stat label="Discovery waiting / active" value={`${s.discovery.waiting} / ${s.discovery.active}`} />
        </div>
        <Card>
          <CardHeader>
            <CardTitle>Execution jobs</CardTitle>
          </CardHeader>
          {jobs.isLoading ? (
            <LoadingRows rows={4} />
          ) : !jobs.data?.length ? (
            <EmptyState icon={ListOrdered} title="Queue is empty" />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Job state</TableHead>
                  <TableHead>Execution</TableHead>
                  <TableHead>Project</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Attempts</TableHead>
                  <TableHead>Queued</TableHead>
                  <TableHead>Reason</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {jobs.data.map((j) => {
                  const e = byId.get(j.executionId);
                  return (
                    <TableRow key={j.id}>
                      <TableCell>
                        <Badge variant={j.state === 'active' ? 'running' : j.state === 'failed' ? 'destructive' : j.state === 'delayed' ? 'warning' : 'secondary'}>{j.state}</Badge>
                      </TableCell>
                      <TableCell>
                        <Link to={`/executions/${j.executionId}`} className="hover:underline">
                          {e ? (
                            <>
                              <span className="font-mono text-xs text-muted-foreground">#{e.runNumber}</span> {e.name}
                            </>
                          ) : (
                            <span className="font-mono text-xs">{j.executionId.slice(0, 8)}</span>
                          )}
                        </Link>
                      </TableCell>
                      <TableCell className="text-xs">
                        {e && (
                          <span className="flex items-center gap-1.5">
                            <ProjectDot color={e.project.color} /> {e.project.name}
                          </span>
                        )}
                      </TableCell>
                      <TableCell>{e && <StatusBadge status={e.status} />}</TableCell>
                      <TableCell className="tabular-nums">{j.attemptsMade}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">{ago(new Date(j.timestamp))}</TableCell>
                      <TableCell className="max-w-72 truncate text-xs text-destructive" title={j.failedReason}>
                        {j.failedReason}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </Card>
      </div>
    </div>
  );
}
