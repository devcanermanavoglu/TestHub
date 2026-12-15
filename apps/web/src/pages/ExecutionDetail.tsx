import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { AlertTriangle, Ban, ChevronDown, FileDown, GitCompare, RotateCcw, RotateCw } from 'lucide-react';
import {
  Badge,
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Progress,
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  toast,
} from '@testhub/ui';
import { TERMINAL_STATUSES } from '@testhub/shared-types';
import { api, ApiError, download } from '@/lib/api';
import { useProjectCan } from '@/lib/auth';
import { dateTime, duration } from '@/lib/format';
import { useProject } from '@/lib/queries';
import type { ExecutionDetail as Ex, ExecutionItem, ExecutionRow } from '@/lib/types';
import { useExecutionLive } from '@/lib/useExecutionLive';
import { ConfirmDialog, EmptyState, ErrorState, LoadingRows, ProjectDot, Stat } from '@/components/common';
import { ItemDetail } from '@/components/execution/ItemDetail';
import { LogTerminal } from '@/components/execution/LogTerminal';
import { KindBadge, StatusBadge, StatusIcon } from '@/components/status';

const errToast = (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Request failed');
const FAILING = ['FAILED', 'ERROR', 'TIMEOUT'];

function Results({ ex }: { ex: Ex }) {
  const [filter, setFilter] = useState<'all' | 'failed' | 'passed' | 'skipped' | 'flaky'>('all');
  const [selected, setSelected] = useState<string | null>(null);
  const items = useQuery({ queryKey: ['execution-items', ex.id], queryFn: () => api.get<ExecutionItem[]>(`/executions/${ex.id}/items`) });
  if (items.isLoading) return <LoadingRows />;
  if (items.error) return <ErrorState error={items.error} retry={() => items.refetch()} />;
  const all = items.data ?? [];
  const shown = all.filter((i) =>
    filter === 'all' ? true : filter === 'failed' ? FAILING.includes(i.status) : filter === 'passed' ? i.status === 'PASSED' : filter === 'skipped' ? i.status === 'SKIPPED' : i.isFlaky,
  );
  const current = all.find((i) => i.id === selected) ?? shown.find((i) => FAILING.includes(i.status)) ?? shown[0];
  if (!all.length) return <EmptyState title={TERMINAL_STATUSES.includes(ex.status) ? 'No test results' : 'Waiting for results…'} description={ex.errorMessage ?? undefined} />;
  const counts = { all: all.length, failed: all.filter((i) => FAILING.includes(i.status)).length, passed: all.filter((i) => i.status === 'PASSED').length, skipped: all.filter((i) => i.status === 'SKIPPED').length, flaky: all.filter((i) => i.isFlaky).length };
  return (
    <ResizablePanelGroup direction="horizontal" autoSaveId="exec-results" className="min-h-[480px] rounded-md border border-border">
      <ResizablePanel defaultSize={38} minSize={25}>
        <div className="flex h-full flex-col">
          <div className="flex flex-wrap gap-1 border-b border-border p-2" role="tablist" aria-label="Result filter">
            {(Object.keys(counts) as (keyof typeof counts)[]).map((k) => (
              <button
                key={k}
                role="tab"
                aria-selected={filter === k}
                onClick={() => setFilter(k)}
                className={cn('rounded-md px-2 py-0.5 text-xs capitalize hover:bg-accent', filter === k && 'bg-accent font-medium')}
              >
                {k} <span className="tabular-nums text-muted-foreground">{counts[k]}</span>
              </button>
            ))}
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto">
            {shown.map((i) => (
              <li key={i.id}>
                <button onClick={() => setSelected(i.id)} className={cn('flex w-full items-center gap-2 border-b border-border px-3 py-1.5 text-left text-sm hover:bg-muted/40', current?.id === i.id && 'bg-accent')}>
                  <StatusIcon status={i.status} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{i.name}</span>
                    <span className="block truncate text-[11px] text-muted-foreground">
                      {i.kind === 'PLAYWRIGHT' ? `${i.file ?? ''}${i.line ? `:${i.line}` : ''}` : i.titlePath.slice(0, -1).join(' / ')}
                      {i.projectName ? ` · ${i.projectName}` : ''}
                    </span>
                  </span>
                  {i.isFlaky && <Badge variant="warning">flaky</Badge>}
                  <span className="text-xs tabular-nums text-muted-foreground">{duration(i.durationMs)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </ResizablePanel>
      <ResizableHandle />
      <ResizablePanel defaultSize={62} minSize={30}>
        <div className="h-full overflow-y-auto">{current ? <ItemDetail item={current} /> : <p className="p-4 text-sm text-muted-foreground">No result selected.</p>}</div>
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}

export default function ExecutionDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['execution', id], queryFn: () => api.get<Ex>(`/executions/${id}`), enabled: !!id });
  const ex = q.data;
  const project = useProject(ex?.projectId);
  const can = useProjectCan(project.data?.myPermissions);
  const live = useExecutionLive(id);
  const [cancelling, setCancelling] = useState(false);
  const terminal = ex ? TERMINAL_STATUSES.includes(ex.status) : false;
  const source = useQuery({ queryKey: ['execution-source', id], queryFn: () => api.get<Record<string, unknown>>(`/executions/${id}/source`), enabled: !!ex });

  const cancel = useMutation({ mutationFn: () => api.post(`/executions/${id}/cancel`), onSuccess: () => toast.success('Cancellation requested'), onError: errToast });
  const rerun = useMutation({
    mutationFn: (failedOnly: boolean) => api.post<ExecutionRow>(`/executions/${id}/${failedOnly ? 'rerun-failed' : 'rerun'}`),
    onSuccess: (r) => {
      toast.success(`Execution #${r.runNumber} queued`);
      navigate(`/executions/${r.id}`);
    },
    onError: errToast,
  });

  if (q.isLoading) return <LoadingRows rows={10} />;
  if (q.error || !ex) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  const pct = ex.total ? Math.round((ex.completed / ex.total) * 100) : terminal ? 100 : 0;
  const elapsed = ex.durationMs ?? (ex.startedAt ? Date.now() - new Date(ex.startedAt).getTime() : null);
  const fmt = (f: string, onlyFailed = false) => download(`/executions/${ex.id}/report?format=${f}&download=true${onlyFailed ? '&onlyFailed=true' : ''}`).catch(errToast);
  const failedCount = ex.failed;

  return (
    <div className="space-y-4 p-4 sm:p-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <ProjectDot color={ex.project.color} /> {ex.project.name}
            {ex.parent && (
              <>
                · part of{' '}
                <Link to={`/executions/${ex.parent.id}`} className="text-primary hover:underline">
                  #{ex.parent.runNumber} {ex.parent.name}
                </Link>
              </>
            )}
            {ex.rerunOfId && (
              <>
                · rerun of{' '}
                <Link to={`/executions/${ex.rerunOfId}`} className="text-primary hover:underline">
                  previous run
                </Link>
              </>
            )}
          </div>
          <h1 className="flex items-center gap-2 text-lg font-semibold">
            <span className="font-mono text-muted-foreground">#{ex.runNumber}</span>
            <span className="truncate">{ex.name}</span>
            <KindBadge kind={ex.kind} />
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <StatusBadge status={ex.status} category={ex.failureCategory} />
            {ex.environmentName && <Badge variant="outline">{ex.environmentName}</Badge>}
            {ex.browser && <Badge variant="outline">{ex.browser}</Badge>}
            <span>
              {ex.triggerType.toLowerCase()} by {ex.triggeredBy?.name ?? ex.schedule?.name ?? 'system'}
            </span>
            <span>· created {dateTime(ex.createdAt)}</span>
            {ex.infraAttempts > 1 && <span>· infra attempts {ex.infraAttempts}</span>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!terminal && can('executions:run') && (
            <Button variant="destructive" size="sm" onClick={() => setCancelling(true)} disabled={ex.cancelRequested} loading={cancel.isPending}>
              <Ban /> {ex.cancelRequested ? 'Cancelling…' : 'Cancel'}
            </Button>
          )}
          {terminal && ex.kind !== 'K6' && can('executions:run') && (
            <>
              <Button variant="outline" size="sm" onClick={() => rerun.mutate(false)} loading={rerun.isPending && rerun.variables === false}>
                <RotateCw /> Rerun
              </Button>
              {failedCount > 0 && (
                <Button variant="outline" size="sm" onClick={() => rerun.mutate(true)} loading={rerun.isPending && rerun.variables === true}>
                  <RotateCcw /> Rerun failed ({failedCount})
                </Button>
              )}
            </>
          )}
          {ex.kind === 'K6' && ex.plan?.testId && (
            <Button variant="outline" size="sm" asChild><Link to={`/performance/${ex.plan.testId}?run=${ex.id}`}>Performance report</Link></Button>
          )}
          {terminal && ex.kind !== 'K6' && (
            <Button variant="outline" size="sm" asChild>
              <Link to={`/reports/compare?b=${ex.id}`}>
                <GitCompare /> Compare
              </Link>
            </Button>
          )}
          {terminal && can('reports:export') && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm">
                  <FileDown /> Report <ChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>Download report</DropdownMenuLabel>
                <DropdownMenuItem onSelect={() => fmt('html')}>HTML (with screenshots)</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => fmt('pdf')}>PDF</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => fmt('json')}>JSON</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => fmt('csv')}>CSV</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => fmt('junit')}>JUnit XML</DropdownMenuItem>
                {failedCount > 0 && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => fmt('html', true)}>Failed tests only (HTML)</DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      {/* Progress */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span className="truncate">{!terminal && ex.currentTest ? `Running: ${ex.currentTest}` : ex.status === 'QUEUED' ? 'Waiting for a free worker…' : ex.status === 'PREPARING' ? 'Preparing sandbox…' : ''}</span>
          <span className="tabular-nums">
            {ex.completed}/{ex.total || '?'} · {pct}%
          </span>
        </div>
        <Progress value={pct} indicatorClassName={ex.failed ? 'bg-destructive' : terminal ? 'bg-success' : 'bg-running'} aria-label="Execution progress" />
      </div>
      <div className="grid grid-cols-3 gap-3 md:grid-cols-6">
        <Stat label="Total" value={ex.total} />
        <Stat label="Passed" value={ex.passed} tone="success" />
        <Stat label="Failed" value={ex.failed} tone="destructive" />
        <Stat label="Skipped" value={ex.skipped} />
        <Stat label="Flaky" value={ex.flaky} tone="warning" />
        <Stat label="Duration" value={duration(elapsed)} />
      </div>

      {ex.errorMessage && (
        <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <div>
            <div className="font-medium">{ex.failureCategory === 'INFRASTRUCTURE' ? 'Infrastructure error' : ex.failureCategory === 'TEST_CODE' ? 'Test code error' : ex.status === 'TIMEOUT' ? 'Timed out' : 'Error'}</div>
            <pre className="whitespace-pre-wrap font-mono text-xs">{ex.errorMessage}</pre>
          </div>
        </div>
      )}
      {!!ex.plan.dependencyWarnings?.length && (
        <div className="rounded-md border border-warning/40 bg-warning/10 p-3 text-xs text-warning">
          {ex.plan.dependencyWarnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
        </div>
      )}

      {/* Suite steps */}
      {ex.children.length > 0 && (
        <div className="rounded-md border border-border">
          <div className="border-b border-border px-3 py-2 text-sm font-medium">Steps</div>
          <ul className="divide-y divide-border">
            {ex.children.map((c, i) => (
              <li key={c.id}>
                <Link to={`/executions/${c.id}`} className="flex items-center gap-3 px-3 py-2 text-sm hover:bg-muted/40">
                  <span className="w-5 text-right text-xs text-muted-foreground">{i + 1}</span>
                  <StatusBadge status={c.status} category={c.failureCategory} className="w-24 justify-center" />
                  <KindBadge kind={c.kind} />
                  <span className="flex-1 truncate">{c.name}</span>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {c.passed}✓ {c.failed}✗ {c.skipped}–
                  </span>
                  <span className="w-16 text-right text-xs text-muted-foreground">{duration(c.durationMs)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      <Tabs defaultValue={terminal ? 'results' : 'logs'}>
        <TabsList>
          <TabsTrigger value="results">Results</TabsTrigger>
          <TabsTrigger value="logs">Live log</TabsTrigger>
          <TabsTrigger value="config">Configuration</TabsTrigger>
        </TabsList>
        <TabsContent value="results" className="pt-3">
          <Results ex={ex} />
        </TabsContent>
        <TabsContent value="logs" className="h-[560px] pt-3">
          <LogTerminal lines={live.lines} connected={live.connected} live={!terminal} truncated={live.truncated} onDownload={() => void download(`/executions/${ex.id}/logs/download`).catch(errToast)} />
        </TabsContent>
        <TabsContent value="config" className="grid gap-4 pt-3 md:grid-cols-2">
          <div>
            <h3 className="mb-1 text-sm font-medium">Run configuration</h3>
            <pre className="overflow-auto rounded-md border border-border bg-muted/30 p-3 font-mono text-xs">{JSON.stringify(ex.config, null, 2)}</pre>
          </div>
          <div>
            <h3 className="mb-1 text-sm font-medium">Executed source (immutable snapshot)</h3>
            <pre className="max-h-96 overflow-auto rounded-md border border-border bg-muted/30 p-3 font-mono text-xs">{source.data ? JSON.stringify(source.data, null, 2) : '…'}</pre>
            <p className="mt-1 text-xs text-muted-foreground">
              Queued {dateTime(ex.queuedAt)} · started {dateTime(ex.startedAt)} · finished {dateTime(ex.finishedAt)} · worker {ex.workerId ?? '—'}
            </p>
          </div>
        </TabsContent>
      </Tabs>

      <ConfirmDialog open={cancelling} onOpenChange={setCancelling} title="Cancel this execution?" description="Running containers are stopped; results collected so far are kept." destructive confirmLabel="Cancel execution" onConfirm={() => cancel.mutateAsync()} />
    </div>
  );
}
