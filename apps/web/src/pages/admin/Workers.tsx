import { useQuery } from '@tanstack/react-query';
import { Server } from 'lucide-react';
import { Badge, Progress, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@testhub/ui';
import { api } from '@/lib/api';
import { ago, bytes } from '@/lib/format';
import type { Worker } from '@/lib/types';
import { EmptyState, ErrorState, LoadingRows, PageHeader } from '@/components/common';

export default function Workers() {
  const q = useQuery({ queryKey: ['workers'], queryFn: () => api.get<Worker[]>('/workers'), refetchInterval: 5000 });
  return (
    <div>
      <PageHeader title="Workers" description="Worker processes report a heartbeat every few seconds; a worker without a recent heartbeat is shown as offline." />
      {q.isLoading ? (
        <LoadingRows />
      ) : q.error ? (
        <ErrorState error={q.error} retry={() => q.refetch()} />
      ) : !q.data?.length ? (
        <EmptyState icon={Server} title="No workers registered" description="Start the worker service (docker compose up worker)." />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Status</TableHead>
              <TableHead>Hostname</TableHead>
              <TableHead>Jobs</TableHead>
              <TableHead className="w-40">CPU</TableHead>
              <TableHead className="w-48">Memory</TableHead>
              <TableHead>Version</TableHead>
              <TableHead>Started</TableHead>
              <TableHead>Last heartbeat</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {q.data.map((w) => (
              <TableRow key={w.id} className={w.online ? '' : 'opacity-60'}>
                <TableCell>{w.online ? <Badge variant="success">online</Badge> : <Badge variant="outline">offline</Badge>}</TableCell>
                <TableCell className="font-mono text-xs">{w.hostname}</TableCell>
                <TableCell className="tabular-nums">
                  {w.runningJobs}/{w.concurrency}
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <Progress value={w.cpuUsage} aria-label="CPU usage" indicatorClassName={w.cpuUsage > 85 ? 'bg-destructive' : 'bg-primary'} />
                    <span className="w-10 text-right text-xs tabular-nums">{Math.round(w.cpuUsage)}%</span>
                  </div>
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <Progress value={w.memoryTotal ? (w.memoryUsage / w.memoryTotal) * 100 : 0} aria-label="Memory usage" />
                    <span className="whitespace-nowrap text-xs tabular-nums">
                      {bytes(w.memoryUsage)} / {bytes(w.memoryTotal)}
                    </span>
                  </div>
                </TableCell>
                <TableCell className="text-xs">{w.version ?? '—'}</TableCell>
                <TableCell className="text-xs text-muted-foreground">{ago(w.startedAt)}</TableCell>
                <TableCell className="text-xs text-muted-foreground">{ago(w.lastHeartbeatAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
