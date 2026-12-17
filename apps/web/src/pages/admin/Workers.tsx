import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Server } from 'lucide-react';
import { Badge, Progress, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@testhub/ui';
import { api } from '@/lib/api';
import { ago, bytes } from '@/lib/format';
import type { Worker } from '@/lib/types';
import { EmptyState, ErrorState, LoadingRows, PageHeader } from '@/components/common';

export default function Workers() {
  const q = useQuery({
    queryKey: ['workers'],
    queryFn: () => api.get<Worker[]>('/workers'),
    refetchInterval: 5000,
  });
  return (
    <div>
      <PageHeader
        title="Workers"
        description="Live worker processes and the runs they are executing. A worker that stops sending heartbeats disappears from this list."
      />
      {q.isLoading ? (
        <LoadingRows />
      ) : q.error ? (
        <ErrorState error={q.error} retry={() => q.refetch()} />
      ) : !q.data?.length ? (
        <EmptyState
          icon={Server}
          title="No live workers"
          description="Runs stay queued until a worker is running. Start one with pnpm dev or docker compose up worker."
        />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Hostname</TableHead>
              <TableHead>Running</TableHead>
              <TableHead className="w-40">CPU</TableHead>
              <TableHead className="w-48">Memory</TableHead>
              <TableHead>Version</TableHead>
              <TableHead>Started</TableHead>
              <TableHead>Last heartbeat</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {q.data.map((w) => (
              <TableRow key={w.id}>
                <TableCell className="font-mono text-xs">
                  <span className="mr-2 inline-block size-2 rounded-full bg-success" aria-label="online" />
                  {w.hostname}
                </TableCell>
                <TableCell>
                  <div className="text-xs tabular-nums text-muted-foreground">
                    {w.runningJobs}/{w.concurrency} slots {w.runningJobs ? 'busy' : '· idle'}
                  </div>
                  {w.jobs?.map((j) => (
                    <Link
                      key={j.id}
                      to={`/executions/${j.id}`}
                      className="block truncate text-xs hover:underline"
                    >
                      <Badge variant="outline" className="mr-1">
                        {j.status.toLowerCase()}
                      </Badge>
                      #{j.runNumber} {j.name}{' '}
                      <span className="text-muted-foreground">
                        · {j.project.name} · {ago(j.startedAt)}
                      </span>
                    </Link>
                  ))}
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <Progress
                      value={w.cpuUsage}
                      aria-label="CPU usage"
                      indicatorClassName={w.cpuUsage > 85 ? 'bg-destructive' : 'bg-primary'}
                    />
                    <span className="w-10 text-right text-xs tabular-nums">{Math.round(w.cpuUsage)}%</span>
                  </div>
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-2">
                    {/* memoryUsage is a percentage of the host's memory */}
                    <Progress value={w.memoryUsage} aria-label="Memory usage" />
                    <span className="whitespace-nowrap text-xs tabular-nums">
                      {bytes((w.memoryUsage / 100) * w.memoryTotal)} / {bytes(w.memoryTotal)}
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
