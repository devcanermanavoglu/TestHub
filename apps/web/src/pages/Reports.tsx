import { useState } from 'react';
import { Link } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, FileBarChart, FileDown, GitCompare } from 'lucide-react';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from '@testhub/ui';
import { api, ApiError, download, qs } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { dateTime, duration } from '@/lib/format';
import { useProjects } from '@/lib/queries';
import type { ExecutionRow, Paginated } from '@/lib/types';
import { EmptyState, ErrorState, LoadingRows, PageHeader, ProjectDot } from '@/components/common';
import { KindBadge, StatusBadge } from '@/components/status';

const FORMATS: [string, string][] = [
  ['html', 'HTML'],
  ['pdf', 'PDF'],
  ['json', 'JSON'],
  ['csv', 'CSV'],
  ['junit', 'JUnit XML'],
];

export default function Reports() {
  const { can } = useAuth();
  const projects = useProjects();
  const [projectId, setProjectId] = useState('');
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['executions', 'reports', projectId, page],
    queryFn: () => api.get<Paginated<ExecutionRow>>(`/executions${qs({ projectId, page, pageSize: 25, status: 'PASSED,FAILED,ERROR,TIMEOUT,CANCELLED' })}`),
    placeholderData: keepPreviousData,
  });
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / 25)) : 1;
  const get = (id: string, f: string) => download(`/executions/${id}/report?format=${f}&download=true`).catch((e) => toast.error(e instanceof ApiError ? e.message : 'Download failed'));

  return (
    <div>
      <PageHeader
        title="Reports"
        description="Download reports for finished executions or compare two runs"
        actions={
          <Button variant="outline" asChild>
            <Link to="/reports/compare">
              <GitCompare /> Compare runs
            </Link>
          </Button>
        }
      >
        <Select value={projectId || 'all'} onValueChange={(v) => (setProjectId(v === 'all' ? '' : v), setPage(1))}>
          <SelectTrigger className="w-52" aria-label="Project filter">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All projects</SelectItem>
            {projects.data?.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </PageHeader>
      {q.isLoading ? (
        <LoadingRows />
      ) : q.error ? (
        <ErrorState error={q.error} retry={() => q.refetch()} />
      ) : !q.data?.items.length ? (
        <EmptyState icon={FileBarChart} title="No finished executions" />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>#</TableHead>
              <TableHead>Execution</TableHead>
              <TableHead>Project</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Pass / fail / skip</TableHead>
              <TableHead>Duration</TableHead>
              <TableHead>Finished</TableHead>
              <TableHead className="w-48" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {q.data.items.map((e) => (
              <TableRow key={e.id}>
                <TableCell className="font-mono text-xs text-muted-foreground">#{e.runNumber}</TableCell>
                <TableCell>
                  <Link to={`/executions/${e.id}`} className="flex items-center gap-2 hover:underline">
                    <KindBadge kind={e.kind} /> <span className="max-w-80 truncate">{e.name}</span>
                  </Link>
                </TableCell>
                <TableCell className="text-xs">
                  <span className="flex items-center gap-1.5">
                    <ProjectDot color={e.project.color} /> {e.project.name}
                  </span>
                </TableCell>
                <TableCell>
                  <StatusBadge status={e.status} category={e.failureCategory} />
                </TableCell>
                <TableCell className="text-xs tabular-nums">
                  {e.passed} / {e.failed} / {e.skipped}
                </TableCell>
                <TableCell className="text-xs">{duration(e.durationMs)}</TableCell>
                <TableCell className="text-xs text-muted-foreground">{dateTime(e.finishedAt)}</TableCell>
                <TableCell>
                  <div className="flex justify-end gap-1">
                    <Button size="sm" variant="ghost" asChild>
                      <Link to={`/reports/compare?b=${e.id}`}>
                        <GitCompare /> Compare
                      </Link>
                    </Button>
                    {can('reports:export') && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button size="sm" variant="outline">
                            <FileDown /> Export
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {FORMATS.map(([f, l]) => (
                            <DropdownMenuItem key={f} onSelect={() => get(e.id, f)}>
                              {l}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <div className="flex items-center justify-end gap-2 px-4 py-2 text-xs text-muted-foreground">
        Page {page} of {pages}
        <Button size="icon-sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} aria-label="Previous page">
          <ChevronLeft />
        </Button>
        <Button size="icon-sm" variant="outline" disabled={page >= pages} onClick={() => setPage((p) => p + 1)} aria-label="Next page">
          <ChevronRight />
        </Button>
      </div>
    </div>
  );
}
