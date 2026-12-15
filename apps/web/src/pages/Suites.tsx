import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Layers, Play, Plus, Trash2 } from 'lucide-react';
import { Badge, Button, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, toast } from '@testhub/ui';
import { api, ApiError } from '@/lib/api';
import { useProjectCan } from '@/lib/auth';
import { ago } from '@/lib/format';
import { useCurrentProject, useProject } from '@/lib/queries';
import type { Suite } from '@/lib/types';
import { ConfirmDialog, EmptyState, ErrorState, LoadingRows, PageHeader } from '@/components/common';
import { RunDialog } from '@/components/run/RunDialog';
import { StatusBadge } from '@/components/status';

export default function Suites() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { project } = useCurrentProject();
  const projectQ = useProject(project?.id);
  const can = useProjectCan(projectQ.data?.myPermissions);
  const q = useQuery({ queryKey: ['suites', project?.id], queryFn: () => api.get<Suite[]>(`/projects/${project!.id}/suites`), enabled: !!project });
  const [run, setRun] = useState<Suite | null>(null);
  const [deleting, setDeleting] = useState<Suite | null>(null);
  const err = (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Request failed');
  const copy = useMutation({
    mutationFn: (id: string) => api.post<Suite>(`/suites/${id}/copy`),
    onSuccess: (s) => {
      qc.invalidateQueries({ queryKey: ['suites', project?.id] });
      navigate(`/suites/${s.id}`);
    },
    onError: err,
  });
  const del = useMutation({
    mutationFn: (id: string) => api.delete(`/suites/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['suites', project?.id] }),
    onError: err,
  });

  if (!project) return <EmptyState icon={Layers} title="No project selected" />;
  return (
    <div>
      <PageHeader
        title="Test Suites"
        description="Combine UI and API tests into ordered, dependent steps"
        actions={
          can('suites:manage') && (
            <Button asChild>
              <Link to="/suites/new">
                <Plus /> New suite
              </Link>
            </Button>
          )
        }
      />
      {q.isLoading ? (
        <LoadingRows />
      ) : q.error ? (
        <ErrorState error={q.error} retry={() => q.refetch()} />
      ) : !q.data?.length ? (
        <EmptyState icon={Layers} title="No suites yet" description="Create a suite such as Smoke or Regression." />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Steps</TableHead>
              <TableHead>Mode</TableHead>
              <TableHead>Tags</TableHead>
              <TableHead>Last run</TableHead>
              <TableHead>Version</TableHead>
              <TableHead className="w-32" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {q.data.map((s) => (
              <TableRow key={s.id}>
                <TableCell>
                  <Link to={`/suites/${s.id}`} className="font-medium hover:underline">
                    {s.name}
                  </Link>
                  {s.description && <p className="max-w-md truncate text-xs text-muted-foreground">{s.description}</p>}
                </TableCell>
                <TableCell className="tabular-nums">{s._count?.items ?? 0}</TableCell>
                <TableCell className="text-xs">
                  {s.mode === 'PARALLEL' ? 'Parallel' : 'Sequential'}
                  {s.stopOnFailure && ' · stop on failure'}
                  {s.retryFailed > 0 && ` · ${s.retryFailed} retr${s.retryFailed === 1 ? 'y' : 'ies'}`}
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    {s.tags.map((t) => (
                      <Badge key={t.id} variant="secondary">
                        {t.name}
                      </Badge>
                    ))}
                  </div>
                </TableCell>
                <TableCell>
                  {s.lastExecution ? (
                    <Link to={`/executions/${s.lastExecution.id}`} className="flex items-center gap-2 text-xs">
                      <StatusBadge status={s.lastExecution.status} /> {ago(s.lastExecution.createdAt)}
                    </Link>
                  ) : (
                    <span className="text-xs text-muted-foreground">never</span>
                  )}
                </TableCell>
                <TableCell className="text-xs text-muted-foreground">v{s.version}</TableCell>
                <TableCell>
                  <div className="flex justify-end gap-0.5">
                    {can('executions:run') && (
                      <Button size="icon-sm" variant="ghost" aria-label={`Run ${s.name}`} onClick={() => setRun(s)}>
                        <Play />
                      </Button>
                    )}
                    {can('suites:manage') && (
                      <>
                        <Button size="icon-sm" variant="ghost" aria-label={`Duplicate ${s.name}`} onClick={() => copy.mutate(s.id)}>
                          <Copy />
                        </Button>
                        <Button size="icon-sm" variant="ghost" aria-label={`Delete ${s.name}`} onClick={() => setDeleting(s)}>
                          <Trash2 />
                        </Button>
                      </>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {run && <RunDialog open onOpenChange={(o) => !o && setRun(null)} projectId={project.id} target={{ type: 'suite', suiteId: run.id }} title={`Suite: ${run.name}`} defaultEnvironmentId={run.environmentId} />}
      <ConfirmDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)} title={`Delete suite ${deleting?.name}?`} description="Past executions are kept." destructive confirmLabel="Delete" onConfirm={() => del.mutateAsync(deleting!.id)} />
    </div>
  );
}
