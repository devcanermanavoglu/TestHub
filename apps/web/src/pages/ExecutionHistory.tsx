import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { flexRender, getCoreRowModel, useReactTable, type ColumnDef, type SortingState } from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, History, Search, X } from 'lucide-react';
import { Button, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@testhub/ui';
import { api, qs } from '@/lib/api';
import { dateTime, duration } from '@/lib/format';
import { useDirectory, useEnvironments, useProjects } from '@/lib/queries';
import type { ExecutionRow, Paginated } from '@/lib/types';
import { EmptyState, ErrorState, LoadingRows, PageHeader, ProjectDot } from '@/components/common';
import { KindBadge, StatusBadge } from '@/components/status';

const STATUSES = ['QUEUED', 'RUNNING', 'PASSED', 'FAILED', 'ERROR', 'TIMEOUT', 'CANCELLED', 'SKIPPED'];

function FilterSelect({ value, onChange, label, all, options }: { value: string; onChange: (v: string) => void; label: string; all: string; options: [string, string][] }) {
  return (
    <Select value={value || 'all'} onValueChange={(v) => onChange(v === 'all' ? '' : v)}>
      <SelectTrigger className="h-8 w-40" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">{all}</SelectItem>
        {options.map(([v, l]) => (
          <SelectItem key={v} value={v}>
            {l}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export default function ExecutionHistory() {
  // All table state lives in the URL so filtered views can be shared and survive reloads.
  const [p, setP] = useSearchParams();
  const get = (k: string) => p.get(k) ?? '';
  const set = (patch: Record<string, string | number | null>) =>
    setP(
      (prev) => {
        const n = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(patch)) if (v === null || v === '') n.delete(k);
        else n.set(k, String(v));
        if (!('page' in patch)) n.delete('page');
        return n;
      },
      { replace: true },
    );
  const page = Number(get('page')) || 1;
  const pageSize = Number(get('pageSize')) || 25;
  const sorting: SortingState = [{ id: get('sortBy') || 'createdAt', desc: (get('sortDir') || 'desc') === 'desc' }];
  const projects = useProjects();
  const envs = useEnvironments(get('projectId') || null);
  const users = useDirectory();

  const query = {
    page,
    pageSize,
    sortBy: sorting[0]!.id,
    sortDir: sorting[0]!.desc ? 'desc' : 'asc',
    search: get('search'),
    projectId: get('projectId'),
    environmentId: get('environmentId'),
    status: get('status'),
    kind: get('kind'),
    browser: get('browser'),
    triggeredById: get('triggeredById'),
    from: get('from') ? new Date(get('from')).toISOString() : '',
    to: get('to') ? new Date(`${get('to')}T23:59:59`).toISOString() : '',
  };
  const q = useQuery({
    queryKey: ['executions', 'history', query],
    queryFn: () => api.get<Paginated<ExecutionRow>>(`/executions${qs(query)}`),
    placeholderData: keepPreviousData,
  });

  const columns = useMemo<ColumnDef<ExecutionRow>[]>(
    () => [
      { id: 'runNumber', header: '#', cell: ({ row }) => <span className="font-mono text-xs text-muted-foreground">#{row.original.runNumber}</span> },
      { id: 'status', header: 'Status', cell: ({ row }) => <StatusBadge status={row.original.status} category={row.original.failureCategory} /> },
      {
        id: 'name',
        header: 'Name',
        cell: ({ row }) => (
          <Link to={`/executions/${row.original.id}`} className="flex items-center gap-2 hover:underline">
            <KindBadge kind={row.original.kind} />
            <span className="max-w-[26rem] truncate">{row.original.name}</span>
          </Link>
        ),
      },
      {
        id: 'project',
        header: 'Project',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="flex items-center gap-1.5 text-xs">
            <ProjectDot color={row.original.project.color} /> {row.original.project.name}
          </span>
        ),
      },
      { id: 'environment', header: 'Env', enableSorting: false, cell: ({ row }) => <span className="text-xs">{row.original.environmentName ?? '—'}</span> },
      { id: 'browser', header: 'Browser', enableSorting: false, cell: ({ row }) => <span className="text-xs">{row.original.browser ?? '—'}</span> },
      {
        id: 'passed',
        header: 'Results',
        cell: ({ row: { original: r } }) => (
          <span className="text-xs tabular-nums">
            <span className="text-success">{r.passed}</span> / <span className="text-destructive">{r.failed}</span> / <span className="text-muted-foreground">{r.skipped}</span>
            {r.flaky > 0 && <span className="text-warning"> · {r.flaky} flaky</span>}
          </span>
        ),
      },
      { id: 'durationMs', header: 'Duration', cell: ({ row }) => <span className="text-xs tabular-nums">{duration(row.original.durationMs)}</span> },
      {
        id: 'triggeredBy',
        header: 'Trigger',
        enableSorting: false,
        cell: ({ row: { original: r } }) => <span className="text-xs text-muted-foreground">{r.triggerType === 'SCHEDULE' ? `⏱ ${r.schedule?.name ?? 'schedule'}` : (r.triggeredBy?.name ?? r.triggerType.toLowerCase())}</span>,
      },
      { id: 'createdAt', header: 'Created', cell: ({ row }) => <span className="whitespace-nowrap text-xs text-muted-foreground">{dateTime(row.original.createdAt)}</span> },
    ],
    [],
  );

  const table = useReactTable({
    data: q.data?.items ?? [],
    columns,
    manualPagination: true,
    manualSorting: true,
    pageCount: q.data ? Math.max(1, Math.ceil(q.data.total / pageSize)) : -1,
    state: { sorting, pagination: { pageIndex: page - 1, pageSize } },
    getCoreRowModel: getCoreRowModel(),
  });
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / pageSize)) : 1;
  const filtered = ['search', 'projectId', 'environmentId', 'status', 'kind', 'browser', 'triggeredById', 'from', 'to'].some((k) => get(k));

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Execution History" description={q.data ? `${q.data.total.toLocaleString()} executions` : undefined}>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-56">
            <Search className="absolute left-2 top-2 size-4 text-muted-foreground" />
            <Input className="pl-8" placeholder="Name or #run…" defaultValue={get('search')} onKeyDown={(e) => e.key === 'Enter' && set({ search: e.currentTarget.value })} onBlur={(e) => e.target.value !== get('search') && set({ search: e.target.value })} aria-label="Search executions" />
          </div>
          <FilterSelect label="Project" all="All projects" value={get('projectId')} onChange={(v) => set({ projectId: v, environmentId: null })} options={(projects.data ?? []).map((x) => [x.id, x.name])} />
          {get('projectId') && <FilterSelect label="Environment" all="All environments" value={get('environmentId')} onChange={(v) => set({ environmentId: v })} options={(envs.data ?? []).map((x) => [x.id, x.name])} />}
          <FilterSelect label="Status" all="Any status" value={get('status')} onChange={(v) => set({ status: v })} options={STATUSES.map((s) => [s, s.charAt(0) + s.slice(1).toLowerCase()])} />
          <FilterSelect label="Type" all="Any type" value={get('kind')} onChange={(v) => set({ kind: v })} options={[['PLAYWRIGHT', 'UI (Playwright)'], ['POSTMAN', 'API (Postman)'], ['SUITE', 'Suite'], ['K6', 'Performance (k6)']]} />
          <FilterSelect label="Browser" all="Any browser" value={get('browser')} onChange={(v) => set({ browser: v })} options={[['chromium', 'Chromium'], ['firefox', 'Firefox'], ['webkit', 'WebKit'], ['all', 'All']]} />
          <FilterSelect label="Triggered by" all="Anyone" value={get('triggeredById')} onChange={(v) => set({ triggeredById: v })} options={(users.data ?? []).map((u) => [u.id, u.name])} />
          <Input type="date" className="h-8 w-36" value={get('from')} onChange={(e) => set({ from: e.target.value })} aria-label="From date" />
          <Input type="date" className="h-8 w-36" value={get('to')} onChange={(e) => set({ to: e.target.value })} aria-label="To date" />
          {filtered && (
            <Button variant="ghost" size="sm" onClick={() => setP({}, { replace: true })}>
              <X /> Clear
            </Button>
          )}
        </div>
      </PageHeader>
      {q.isLoading ? (
        <LoadingRows rows={12} />
      ) : q.error ? (
        <ErrorState error={q.error} retry={() => q.refetch()} />
      ) : !q.data?.items.length ? (
        <EmptyState icon={History} title={filtered ? 'No executions match the filters' : 'No executions yet'} />
      ) : (
        <div className="min-h-0 flex-1 overflow-auto">
          <Table aria-busy={q.isFetching}>
            <TableHeader>
              {table.getHeaderGroups().map((hg) => (
                <TableRow key={hg.id}>
                  {hg.headers.map((h) => {
                    const sortable = h.column.columnDef.enableSorting !== false;
                    const active = sorting[0]!.id === h.id;
                    return (
                      <TableHead key={h.id} aria-sort={active ? (sorting[0]!.desc ? 'descending' : 'ascending') : undefined}>
                        {sortable ? (
                          <button className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => set({ sortBy: h.id, sortDir: active && sorting[0]!.desc ? 'asc' : 'desc' })}>
                            {flexRender(h.column.columnDef.header, h.getContext())}
                            {active && (sorting[0]!.desc ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" />)}
                          </button>
                        ) : (
                          flexRender(h.column.columnDef.header, h.getContext())
                        )}
                      </TableHead>
                    );
                  })}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody className={q.isFetching ? 'opacity-70' : ''}>
              {table.getRowModel().rows.map((r) => (
                <TableRow key={r.id}>
                  {r.getVisibleCells().map((c) => (
                    <TableCell key={c.id}>{flexRender(c.column.columnDef.cell, c.getContext())}</TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <div className="flex items-center justify-between border-t border-border px-4 py-2 text-xs text-muted-foreground">
        <div className="flex items-center gap-2">
          Rows per page
          <Select value={String(pageSize)} onValueChange={(v) => set({ pageSize: v })}>
            <SelectTrigger className="h-7 w-20" aria-label="Rows per page">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[25, 50, 100].map((n) => (
                <SelectItem key={n} value={String(n)}>
                  {n}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-center gap-2">
          Page {page} of {pages}
          <Button size="icon-sm" variant="outline" disabled={page <= 1} onClick={() => set({ page: page - 1 })} aria-label="Previous page">
            <ChevronLeft />
          </Button>
          <Button size="icon-sm" variant="outline" disabled={page >= pages} onClick={() => set({ page: page + 1 })} aria-label="Next page">
            <ChevronRight />
          </Button>
        </div>
      </div>
    </div>
  );
}
