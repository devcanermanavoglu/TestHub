import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, GitCompare } from 'lucide-react';
import { Badge, cn, Input, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@testhub/ui';
import { api, ApiError } from '@/lib/api';
import { duration } from '@/lib/format';
import type { ExecutionRow, Paginated } from '@/lib/types';
import { EmptyState, ErrorState, LoadingRows, PageHeader, Stat } from '@/components/common';
import { StatusBadge } from '@/components/status';

interface Summary {
  id: string;
  runNumber: number;
  name: string;
  status: string;
  environment: string | null;
  browser: string | null;
  durationMs: number | null;
  summary: { total: number; passed: number; failed: number; skipped: number; flaky: number; successRate: number };
}
interface Row {
  key: string;
  name: string;
  step: string | null;
  browser: string | null;
  a: { status: string; durationMs: number } | null;
  b: { status: string; durationMs: number } | null;
  change: 'added' | 'removed' | 'regressed' | 'fixed' | 'unchanged' | 'changed';
}
interface CompareResult {
  a: Summary;
  b: Summary;
  rows: Row[];
  counts: Record<string, number>;
  previous?: { id: string };
}

const CHANGE: Record<Row['change'], { label: string; variant: 'destructive' | 'success' | 'secondary' | 'outline' | 'warning' }> = {
  regressed: { label: 'Regressed', variant: 'destructive' },
  fixed: { label: 'Fixed', variant: 'success' },
  changed: { label: 'Changed', variant: 'warning' },
  added: { label: 'New', variant: 'secondary' },
  removed: { label: 'Removed', variant: 'outline' },
  unchanged: { label: 'Unchanged', variant: 'outline' },
};
const ORDER: Row['change'][] = ['regressed', 'fixed', 'changed', 'added', 'removed', 'unchanged'];

/** Resolves "#123" or a UUID to an execution id. */
async function resolve(ref: string): Promise<string> {
  const v = ref.trim();
  if (/^[0-9a-f-]{36}$/i.test(v)) return v;
  const n = v.replace('#', '');
  if (!/^\d+$/.test(n)) throw new Error('Enter a run number like #42');
  const r = await api.get<Paginated<ExecutionRow>>(`/executions?search=${n}&pageSize=5`);
  const hit = r.items.find((e) => e.runNumber === Number(n));
  if (!hit) throw new Error(`Run #${n} not found`);
  return hit.id;
}

function SideCard({ title, s }: { title: string; s: Summary }) {
  return (
    <div className="flex-1 space-y-2 rounded-lg border border-border p-3">
      <div className="text-xs text-muted-foreground">{title}</div>
      <Link to={`/executions/${s.id}`} className="block truncate font-medium hover:underline">
        <span className="font-mono text-muted-foreground">#{s.runNumber}</span> {s.name}
      </Link>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <StatusBadge status={s.status} />
        {s.environment && <Badge variant="outline">{s.environment}</Badge>}
        {s.browser && <Badge variant="outline">{s.browser}</Badge>}
        <span className="text-muted-foreground">{duration(s.durationMs)}</span>
      </div>
      <div className="text-xs tabular-nums text-muted-foreground">
        {s.summary.passed} passed · {s.summary.failed} failed · {s.summary.skipped} skipped · {s.summary.successRate}%
      </div>
    </div>
  );
}

export default function Compare() {
  const [params, setParams] = useSearchParams();
  const a = params.get('a');
  const b = params.get('b');
  const [refA, setRefA] = useState('');
  const [refB, setRefB] = useState('');
  const [inputErr, setInputErr] = useState<string | null>(null);
  const [show, setShow] = useState<Set<Row['change']>>(new Set(['regressed', 'fixed', 'changed', 'added', 'removed']));

  // Only "b" given: compare against the previous comparable run.
  const q = useQuery({
    queryKey: ['compare', a, b],
    queryFn: () => (a ? api.get<CompareResult>(`/reports/compare?a=${a}&b=${b}`) : api.get<CompareResult>(`/executions/${b}/compare-previous`)),
    enabled: !!b,
    retry: false,
  });
  useEffect(() => {
    if (q.data) {
      setRefA(`#${q.data.a.runNumber}`);
      setRefB(`#${q.data.b.runNumber}`);
    }
  }, [q.data]);

  const submit = async () => {
    setInputErr(null);
    try {
      const [ia, ib] = await Promise.all([resolve(refA), resolve(refB)]);
      setParams({ a: ia, b: ib });
    } catch (e) {
      setInputErr(e instanceof Error ? e.message : String(e));
    }
  };

  const rows = (q.data?.rows ?? []).filter((r) => show.has(r.change)).sort((x, y) => ORDER.indexOf(x.change) - ORDER.indexOf(y.change));
  const noPrev = q.error instanceof ApiError && q.error.status === 404 && !a;

  return (
    <div>
      <PageHeader title="Compare executions" description="Test-by-test differences between two runs">
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <Input className="w-36 font-mono" placeholder="Base, e.g. #41" value={refA} onChange={(e) => setRefA(e.target.value)} aria-label="Base execution" />
          <ArrowRight className="size-4 text-muted-foreground" />
          <Input className="w-36 font-mono" placeholder="Target, e.g. #42" value={refB} onChange={(e) => setRefB(e.target.value)} aria-label="Target execution" />
          <button type="submit" className="h-8 rounded-md bg-primary px-3 text-sm text-primary-foreground hover:bg-primary/90">
            Compare
          </button>
          {inputErr && <span className="text-sm text-destructive">{inputErr}</span>}
        </form>
      </PageHeader>
      {!b ? (
        <EmptyState icon={GitCompare} title="Choose two executions" description="Enter run numbers, or open Compare from an execution to compare it with its previous run." />
      ) : q.isLoading ? (
        <LoadingRows />
      ) : noPrev ? (
        <EmptyState icon={GitCompare} title="No previous comparable run" description="Enter a base run number above." />
      ) : q.error || !q.data ? (
        <ErrorState error={q.error} />
      ) : (
        <div className="space-y-4 p-6">
          <div className="flex flex-col gap-3 md:flex-row">
            <SideCard title="Base" s={q.data.a} />
            <SideCard title="Target" s={q.data.b} />
          </div>
          <div className="grid grid-cols-3 gap-3 md:grid-cols-6">
            <Stat label="Regressed" value={q.data.counts.regressed ?? 0} tone="destructive" />
            <Stat label="Fixed" value={q.data.counts.fixed ?? 0} tone="success" />
            <Stat label="Changed" value={q.data.counts.changed ?? 0} tone="warning" />
            <Stat label="New" value={q.data.counts.added ?? 0} />
            <Stat label="Removed" value={q.data.counts.removed ?? 0} />
            <Stat label="Success rate Δ" value={`${(q.data.b.summary.successRate - q.data.a.summary.successRate).toFixed(1)} pt`} />
          </div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show changes">
            {ORDER.map((c) => (
              <button
                key={c}
                aria-pressed={show.has(c)}
                onClick={() =>
                  setShow((s) => {
                    const n = new Set(s);
                    if (n.has(c)) n.delete(c);
                    else n.add(c);
                    return n;
                  })
                }
                className={cn('rounded-md border border-border px-2 py-0.5 text-xs', show.has(c) ? 'bg-accent text-foreground' : 'text-muted-foreground')}
              >
                {CHANGE[c].label} ({q.data!.counts[c] ?? 0})
              </button>
            ))}
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Change</TableHead>
                <TableHead>Test</TableHead>
                <TableHead>Base</TableHead>
                <TableHead>Target</TableHead>
                <TableHead>Duration Δ</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.key}>
                  <TableCell>
                    <Badge variant={CHANGE[r.change].variant}>{CHANGE[r.change].label}</Badge>
                  </TableCell>
                  <TableCell className="max-w-xl">
                    <div className="truncate text-sm">{r.name}</div>
                    <div className="text-[11px] text-muted-foreground">{[r.step, r.browser].filter(Boolean).join(' · ')}</div>
                  </TableCell>
                  <TableCell>{r.a ? <StatusBadge status={r.a.status} /> : '—'}</TableCell>
                  <TableCell>{r.b ? <StatusBadge status={r.b.status} /> : '—'}</TableCell>
                  <TableCell className="text-xs tabular-nums">
                    {r.a && r.b ? (
                      <span className={r.b.durationMs - r.a.durationMs > 0 ? 'text-warning' : 'text-success'}>
                        {r.b.durationMs - r.a.durationMs > 0 ? '+' : '−'}
                        {duration(Math.abs(r.b.durationMs - r.a.durationMs))}
                      </span>
                    ) : (
                      '—'
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {!rows.length && <p className="text-center text-sm text-muted-foreground">No rows for the selected change types.</p>}
        </div>
      )}
    </div>
  );
}
