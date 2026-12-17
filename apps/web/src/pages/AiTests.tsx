import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bot,
  BriefcaseBusiness,
  Check,
  ChevronRight,
  CircleCheck,
  FileCheck2,
  Flame,
  Loader2,
  Plus,
  Ruler,
  ShieldAlert,
  Sparkles,
  ThumbsUp,
  Trash2,
  TriangleAlert,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import { Badge, Button, Card, CardContent, Checkbox, cn, Input, Label, toast } from '@testhub/ui';
import type { ApiTestCaseInput, OaEndpoint } from '@testhub/shared-types';
import { api } from '@/lib/api';
import { useCurrentProject } from '@/lib/queries';
import { EmptyState, NoProjectState, PageHeader } from '@/components/common';
import { MethodBadge } from '@/components/status';

type TypeKey = 'smoke' | 'positive' | 'negative' | 'boundary' | 'security' | 'business' | 'contract';
const TYPES: { key: TypeKey; label: string; icon: LucideIcon; desc: string; tone: string }[] = [
  {
    key: 'smoke',
    label: 'Smoke',
    icon: Flame,
    desc: 'One happy-path call per endpoint: is it up and answering?',
    tone: 'text-orange-400',
  },
  {
    key: 'positive',
    label: 'Positive',
    icon: ThumbsUp,
    desc: 'Valid variations: required only, all fields, each enum value.',
    tone: 'text-success',
  },
  {
    key: 'negative',
    label: 'Negative',
    icon: XCircle,
    desc: 'Missing fields, wrong types, invalid enums, unknown ids.',
    tone: 'text-destructive',
  },
  {
    key: 'boundary',
    label: 'Boundary / edge cases',
    icon: Ruler,
    desc: 'Min/max, empty, 0, negative, huge numbers, unicode.',
    tone: 'text-warning',
  },
  {
    key: 'security',
    label: 'Security',
    icon: ShieldAlert,
    desc: 'Injection, XSS, path traversal, mass assignment, missing auth.',
    tone: 'text-purple-400',
  },
  {
    key: 'business',
    label: 'Business rules',
    icon: BriefcaseBusiness,
    desc: 'Duplicates, invalid state changes, broken references.',
    tone: 'text-sky-400',
  },
  {
    key: 'contract',
    label: 'Contract',
    icon: FileCheck2,
    desc: 'Response matches the documented schema and fields.',
    tone: 'text-teal-400',
  },
];
const typeOf = (k: string) => TYPES.find((t) => t.key === k);

type SourceRow = { id: string; name: string; current?: { endpointCount: number } | null };
type Note = {
  endpoint: string;
  error?: string;
  proposed: number;
  kept: number;
  model?: string;
  failed?: string[];
};
type Job = {
  id: string;
  sourceId: string;
  sourceName: string;
  status: 'running' | 'done';
  createdAt: string;
  endpointKeys: string[];
  types: TypeKey[];
  notes: Record<string, Note>;
  drafts: ApiTestCaseInput[];
};
type JobRow = Omit<Job, 'drafts' | 'notes'> & { drafts: number; done: number };

const draftType = (d: ApiTestCaseInput) => /– AI (\w+):/.exec(d.name)?.[1] ?? d.category;
const draftTitle = (d: ApiTestCaseInput) => d.name.replace(/^.* – AI( \w+)?: /, '');

export default function AiTests() {
  const { project } = useCurrentProject();
  const [search, setSearch] = useSearchParams();
  const jobId = search.get('job');
  const qc = useQueryClient();
  const status = useQuery({
    queryKey: ['ai-status'],
    queryFn: () =>
      api.get<{ configured: boolean; model: string; fallbackModel: string | null }>('/ai/status'),
  });
  const jobs = useQuery({
    queryKey: ['ai-jobs', project?.id],
    queryFn: () => api.get<JobRow[]>(`/projects/${project!.id}/ai/jobs`),
    enabled: !!project,
    refetchInterval: (q) => (q.state.data?.some((j) => j.status === 'running') ? 4000 : false),
  });
  const open = (id: string | null) => setSearch(id ? { job: id } : {});
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/ai/jobs/${id}`),
    onSuccess: (_, id) => {
      if (id === jobId) open(null);
      void qc.invalidateQueries({ queryKey: ['ai-jobs', project?.id] });
    },
  });

  if (!project) return <NoProjectState />;
  return (
    <>
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            <Sparkles className="size-5 text-primary" /> AI Test Studio
            <Badge variant="secondary">Beta</Badge>
          </span>
        }
        description={
          status.data?.configured
            ? `Pick test types and endpoints; the AI writes the tests, you review and save them. Model: ${status.data.model}${status.data.fallbackModel ? `, falls back to ${status.data.fallbackModel}` : ''}.`
            : 'AI is not configured on the server (AI_BASE_URL, AI_API_KEY).'
        }
        actions={
          jobId && (
            <Button onClick={() => open(null)}>
              <Plus /> New generation
            </Button>
          )
        }
      />
      <div className="grid items-start gap-4 p-6 lg:grid-cols-[280px_minmax(0,1fr)]">
        <Card>
          <CardContent className="space-y-2">
            <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              Runs (kept 7 days)
            </p>
            {!jobs.data?.length && (
              <p className="py-4 text-center text-xs text-muted-foreground">No runs yet.</p>
            )}
            <ul className="space-y-1">
              {jobs.data?.map((j) => (
                <li key={j.id} className="group relative">
                  <button
                    type="button"
                    onClick={() => open(j.id)}
                    className={cn(
                      'w-full rounded-md border border-transparent p-2 text-left text-xs hover:bg-accent',
                      j.id === jobId && 'border-primary/50 bg-accent',
                    )}
                  >
                    <div className="flex items-center gap-1.5 font-medium">
                      {j.status === 'running' ? (
                        <Loader2 className="size-3.5 animate-spin text-primary" />
                      ) : (
                        <CircleCheck className="size-3.5 text-success" />
                      )}
                      <span className="truncate">{j.sourceName}</span>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {j.types.map((t) => (
                        <span key={t} className="rounded bg-muted px-1.5 py-0.5 text-[10px]">
                          {typeOf(t)?.label ?? t}
                        </span>
                      ))}
                    </div>
                    <div className="mt-1 text-muted-foreground">
                      {new Date(j.createdAt).toLocaleString()} · {j.endpointKeys.length} endpoint ·{' '}
                      {j.status === 'running'
                        ? `${j.done}/${j.endpointKeys.length} done`
                        : `${j.drafts} tests`}
                    </div>
                  </button>
                  <button
                    type="button"
                    aria-label="Delete run"
                    className="absolute top-2 right-2 hidden rounded p-1 text-muted-foreground group-hover:block hover:text-destructive"
                    onClick={() => remove.mutate(j.id)}
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
        {jobId ? (
          <JobView
            key={jobId}
            id={jobId}
            onSaved={() => void qc.invalidateQueries({ queryKey: ['ai-jobs', project.id] })}
          />
        ) : (
          status.data?.configured && (
            <Wizard
              projectId={project.id}
              onStarted={(id) => {
                void qc.invalidateQueries({ queryKey: ['ai-jobs', project.id] });
                open(id);
              }}
            />
          )
        )}
      </div>
    </>
  );
}

function Step({
  n,
  title,
  done,
  children,
}: {
  n: number;
  title: string;
  done: boolean;
  children: React.ReactNode;
}) {
  return (
    <Card>
      <CardContent className="space-y-3">
        <div className="flex items-center gap-2">
          <span
            className={cn(
              'flex size-6 items-center justify-center rounded-full border text-xs font-semibold',
              done
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border text-muted-foreground',
            )}
          >
            {done ? <Check className="size-3.5" /> : n}
          </span>
          <h2 className="text-sm font-semibold">{title}</h2>
        </div>
        {children}
      </CardContent>
    </Card>
  );
}

function Wizard({ projectId, onStarted }: { projectId: string; onStarted: (id: string) => void }) {
  const sources = useQuery({
    queryKey: ['openapi-list', projectId],
    queryFn: () => api.get<SourceRow[] | { items: SourceRow[] }>(`/projects/${projectId}/openapi`),
    select: (d) => (Array.isArray(d) ? d : d.items),
  });
  const [sourceId, setSourceId] = useState('');
  const [types, setTypes] = useState<TypeKey[]>(['negative', 'boundary']);
  const [keys, setKeys] = useState<string[]>([]);
  const [filter, setFilter] = useState('');
  const [perEndpoint, setPerEndpoint] = useState(6);
  useEffect(() => {
    if (!sourceId && sources.data?.[0]) setSourceId(sources.data[0].id);
  }, [sources.data, sourceId]);
  const source = useQuery({
    queryKey: ['openapi-source', sourceId],
    queryFn: () => api.get<{ endpoints: OaEndpoint[] }>(`/openapi/${sourceId}`),
    enabled: !!sourceId,
  });
  const endpoints = (source.data?.endpoints ?? []).filter((e) =>
    [e.method, e.path, e.summary, ...e.tags].join(' ').toLowerCase().includes(filter.toLowerCase()),
  );
  const groups = useMemo(() => {
    const m = new Map<string, OaEndpoint[]>();
    for (const e of endpoints) {
      const tag = e.tags[0] ?? 'other';
      m.set(tag, [...(m.get(tag) ?? []), e]);
    }
    return [...m];
  }, [endpoints]);
  const toggle = (k: string, on: boolean) =>
    setKeys((ks) => (on ? [...new Set([...ks, k])] : ks.filter((x) => x !== k)));
  const start = useMutation({
    mutationFn: () =>
      api.post<{ id: string }>(`/openapi/${sourceId}/ai/edge-cases`, {
        endpointKeys: keys,
        types,
        perEndpoint,
      }),
    onSuccess: (j) => {
      toast.success('AI generation started', {
        description: 'Keep working; you will get a notification when it is ready.',
      });
      onStarted(j.id);
    },
    onError: (e) => toast.error((e as Error).message),
  });

  if (sources.data && !sources.data.length)
    return (
      <Card>
        <EmptyState
          icon={Bot}
          title="No API source yet"
          description="Import a Swagger / OpenAPI document first; the AI reads its endpoints."
          action={
            <Button asChild variant="outline">
              <Link to="/openapi">Go to Swagger / OpenAPI</Link>
            </Button>
          }
        />
      </Card>
    );
  return (
    <div className="space-y-4">
      <Step n={1} title="What should the AI test?" done={types.length > 0}>
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {TYPES.map((t) => {
            const on = types.includes(t.key);
            return (
              <button
                key={t.key}
                type="button"
                aria-pressed={on}
                onClick={() => setTypes((ts) => (on ? ts.filter((x) => x !== t.key) : [...ts, t.key]))}
                className={cn(
                  'relative rounded-lg border p-3 text-left transition-colors hover:bg-accent',
                  on ? 'border-primary bg-primary/10' : 'border-border',
                )}
              >
                {on && <Check className="absolute top-2 right-2 size-4 text-primary" />}
                <t.icon className={cn('mb-2 size-5', t.tone)} />
                <div className="text-sm font-medium">{t.label}</div>
                <div className="text-xs text-muted-foreground">{t.desc}</div>
              </button>
            );
          })}
        </div>
      </Step>

      <Step n={2} title={`Which endpoints? (${keys.length} selected, max 20)`} done={keys.length > 0}>
        <div className="flex flex-wrap items-center gap-2">
          {(sources.data?.length ?? 0) > 1 && (
            <select
              aria-label="API source"
              className="h-9 rounded-md border border-input bg-background px-2 text-sm"
              value={sourceId}
              onChange={(e) => {
                setSourceId(e.target.value);
                setKeys([]);
              }}
            >
              {sources.data!.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
          <Input
            className="max-w-xs"
            placeholder="Filter endpoints"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <button
            type="button"
            className="text-xs text-primary hover:underline"
            onClick={() => setKeys(endpoints.slice(0, 20).map((e) => e.key))}
          >
            Select first 20
          </button>
          <button type="button" className="text-xs text-primary hover:underline" onClick={() => setKeys([])}>
            Clear
          </button>
        </div>
        <div className="max-h-[420px] space-y-3 overflow-auto rounded-md border border-border p-2">
          {source.isLoading && <Loader2 className="mx-auto size-4 animate-spin" />}
          {groups.map(([tag, list]) => {
            const all = list.every((e) => keys.includes(e.key));
            return (
              <div key={tag}>
                <label className="flex items-center gap-2 px-2 py-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  <Checkbox
                    checked={all}
                    onCheckedChange={(v) => list.forEach((e) => toggle(e.key, v === true))}
                  />
                  {tag} <span className="font-normal normal-case">({list.length})</span>
                </label>
                {list.map((e) => (
                  <label
                    key={e.key}
                    className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-xs hover:bg-accent"
                  >
                    <Checkbox
                      checked={keys.includes(e.key)}
                      disabled={!keys.includes(e.key) && keys.length >= 20}
                      onCheckedChange={(v) => toggle(e.key, v === true)}
                    />
                    <MethodBadge method={e.method} />
                    <span className="font-mono">{e.path}</span>
                    <span className="truncate text-muted-foreground">{e.summary}</span>
                  </label>
                ))}
              </div>
            );
          })}
        </div>
      </Step>

      <Step n={3} title="Generate" done={false}>
        <div className="flex flex-wrap items-end gap-4">
          <div className="space-y-1">
            <Label htmlFor="ai-per">Tests per endpoint</Label>
            <Input
              id="ai-per"
              type="number"
              min={1}
              max={15}
              className="w-24"
              value={perEndpoint}
              onChange={(e) => setPerEndpoint(Math.max(1, Math.min(15, Number(e.target.value) || 1)))}
            />
          </div>
          <Button
            size="lg"
            disabled={!types.length || !keys.length || start.isPending}
            onClick={() => start.mutate()}
          >
            {start.isPending ? <Loader2 className="animate-spin" /> : <Sparkles />} Generate{' '}
            {keys.length ? `for ${keys.length} endpoint(s)` : ''}
          </Button>
          <p className="text-xs text-muted-foreground">
            Runs on the server (about 15–60 s per endpoint). You can leave this page; a notification tells you
            when it is ready. Nothing is saved or run until you approve it.
          </p>
        </div>
      </Step>
    </div>
  );
}

function JobView({ id, onSaved }: { id: string; onSaved: () => void }) {
  const qc = useQueryClient();
  const job = useQuery({
    queryKey: ['ai-job', id],
    queryFn: () => api.get<Job>(`/ai/jobs/${id}`),
    refetchInterval: (q) => (q.state.data?.status === 'running' ? 3000 : false),
  });
  const [removed, setRemoved] = useState<Set<number>>(new Set());
  const [typeFilter, setTypeFilter] = useState<string | null>(null);
  const j = job.data;
  const drafts = j?.drafts ?? [];
  const kept = drafts.map((_, i) => i).filter((i) => !removed.has(i));
  const save = useMutation({
    mutationFn: () => api.post(`/openapi/${j!.sourceId}/test-cases`, { cases: kept.map((i) => drafts[i]) }),
    onSuccess: async () => {
      toast.success(`${kept.length} test case(s) saved to ${j!.sourceName}`, {
        action: { label: 'Open', onClick: () => window.location.assign(`/openapi/${j!.sourceId}`) },
      });
      await api.delete(`/ai/jobs/${id}`);
      void qc.removeQueries({ queryKey: ['ai-job', id] });
      onSaved();
    },
    onError: (e) => toast.error((e as Error).message),
  });
  if (job.isLoading) return <Loader2 className="mx-auto mt-10 size-5 animate-spin" />;
  if (!j)
    return (
      <EmptyState
        title="Run not found"
        description="It may have been saved, deleted or expired (runs are kept 7 days)."
      />
    );

  const done = Object.keys(j.notes).length;
  const counts = drafts.reduce<Record<string, number>>(
    (m, d) => ({ ...m, [draftType(d)]: (m[draftType(d)] ?? 0) + 1 }),
    {},
  );
  const models = [...new Set(Object.values(j.notes).flatMap((n) => (n.model ? [n.model] : [])))];
  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold">{j.sourceName}</h2>
            {j.types.map((t) => (
              <Badge key={t} variant="outline">
                {typeOf(t)?.label ?? t}
              </Badge>
            ))}
            <span className="ml-auto text-xs text-muted-foreground">
              {new Date(j.createdAt).toLocaleString()}
              {models.length ? ` · ${models.join(', ')}` : ''}
            </span>
          </div>
          <div>
            <div className="mb-1 flex justify-between text-xs text-muted-foreground">
              <span>{j.status === 'running' ? 'AI is writing tests…' : 'Finished'}</span>
              <span>
                {done}/{j.endpointKeys.length} endpoints · {drafts.length} tests
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full bg-primary transition-all"
                style={{ width: `${(done / j.endpointKeys.length) * 100}%` }}
              />
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <FilterChip on={!typeFilter} onClick={() => setTypeFilter(null)}>
              All {drafts.length}
            </FilterChip>
            {Object.entries(counts).map(([t, n]) => (
              <FilterChip key={t} on={typeFilter === t} onClick={() => setTypeFilter(t)}>
                {typeOf(t)?.label ?? t} {n}
              </FilterChip>
            ))}
          </div>
        </CardContent>
      </Card>

      {j.endpointKeys.map((key) => {
        const note = j.notes[key];
        const rows = drafts
          .map((d, i) => [d, i] as const)
          .filter(([d]) => d.endpointKey === key && (!typeFilter || draftType(d) === typeFilter));
        const [method, ...path] = key.split(' ');
        return (
          <section key={key} className="overflow-hidden rounded-lg border border-border bg-card">
            <header className="flex items-center gap-2 border-b border-border bg-muted/40 px-4 py-2.5 text-xs">
              <MethodBadge method={method ?? null} />
              <span className="font-mono text-sm font-medium">{path.join(' ')}</span>
              <span className="ml-auto flex items-center gap-1 text-muted-foreground">
                {!note && (
                  <>
                    <Loader2 className="size-3.5 animate-spin" /> thinking…
                  </>
                )}
                {note?.error && (
                  <span className="flex items-center gap-1 text-destructive">
                    <TriangleAlert className="size-3.5" /> {note.error}
                  </span>
                )}
                {note && !note.error && `${rows.length} test(s)`}
                {note && !note.error && !!note.failed?.length && (
                  <span className="text-warning" title={note.failed.join('\n')}>
                    · {note.failed.length} type(s) failed
                  </span>
                )}
              </span>
            </header>
            <ul className="divide-y divide-border">
              {rows.map(([d, i]) => (
                <DraftRow
                  key={i}
                  draft={d}
                  kept={!removed.has(i)}
                  onKeep={(on) =>
                    setRemoved((s) => {
                      const n = new Set(s);
                      if (on) n.delete(i);
                      else n.add(i);
                      return n;
                    })
                  }
                />
              ))}
            </ul>
          </section>
        );
      })}

      {drafts.length > 0 && (
        <div className="sticky bottom-4 flex items-center gap-3 rounded-lg border border-border bg-card/95 px-4 py-3 shadow-lg backdrop-blur">
          <span className="text-sm">
            <b>{kept.length}</b> of {drafts.length} tests selected
          </span>
          <button
            type="button"
            className="text-xs text-primary hover:underline"
            onClick={() =>
              setRemoved(kept.length === drafts.length ? new Set(drafts.map((_, i) => i)) : new Set())
            }
          >
            {kept.length === drafts.length ? 'Unselect all' : 'Select all'}
          </button>
          <span className="ml-auto text-xs text-muted-foreground">
            Saved tests go to {j.sourceName} → Test cases
          </span>
          <Button
            disabled={!kept.length || save.isPending || j.status === 'running'}
            onClick={() => save.mutate()}
          >
            {save.isPending ? <Loader2 className="animate-spin" /> : <ChevronRight />} Save {kept.length}{' '}
            test(s)
          </Button>
        </div>
      )}
    </div>
  );
}

function FilterChip({
  on,
  onClick,
  children,
}: {
  on: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'rounded-full border px-2.5 py-0.5 text-xs',
        on
          ? 'border-primary bg-primary/15 text-primary'
          : 'border-border text-muted-foreground hover:bg-accent',
      )}
    >
      {children}
    </button>
  );
}

function DraftRow({
  draft: d,
  kept,
  onKeep,
}: {
  draft: ApiTestCaseInput;
  kept: boolean;
  onKeep: (on: boolean) => void;
}) {
  const t = typeOf(draftType(d));
  const expected = ((d.assertions.rules[0] as { expected?: string } | undefined)?.expected ?? '')
    .split(',')
    .filter(Boolean);
  const extra = d.assertions.rules.slice(1) as { type: string; path?: string; expected?: string }[];
  const url = `${d.request.url}${d.request.query.length ? `?${d.request.query.map((q) => `${q.key}=${q.value}`).join('&')}` : ''}`;
  return (
    <li className={cn('flex gap-3 px-4 py-3 text-xs transition-opacity', !kept && 'opacity-45')}>
      <Checkbox
        className="mt-0.5"
        aria-label={`Keep ${d.name}`}
        checked={kept}
        onCheckedChange={(v) => onKeep(v === true)}
      />
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 font-medium">
            {t && <t.icon className={cn('size-3.5', t.tone)} />}
            {t?.label ?? draftType(d)}
          </span>
          <span className="text-sm font-medium">{draftTitle(d)}</span>
          <span className="ml-auto flex items-center gap-1 text-muted-foreground">
            expects
            {expected.map((c) => (
              <span
                key={c}
                className={cn(
                  'rounded px-1.5 py-0.5 font-mono font-semibold',
                  c.startsWith('2')
                    ? 'bg-success/15 text-success'
                    : c.startsWith('4')
                      ? 'bg-warning/15 text-warning'
                      : 'bg-destructive/15 text-destructive',
                )}
              >
                {c}
              </span>
            ))}
          </span>
        </div>
        {d.description && (
          <p className="text-muted-foreground">{d.description.replace(/^AI \([^)]*\): /, '')}</p>
        )}
        <p className="font-mono break-all">
          <span className="font-semibold">{d.request.method}</span>{' '}
          <span className="text-muted-foreground">{url}</span>
        </p>
        {extra.length > 0 && (
          <p className="text-muted-foreground">
            Also checks:{' '}
            {extra
              .map((r) =>
                r.type === 'jsonpath_exists'
                  ? `${r.path} exists`
                  : r.type === 'response_time_lt'
                    ? `under ${r.expected} ms`
                    : r.type,
              )
              .join(' · ')}
          </p>
        )}
        {d.request.body.mode !== 'none' && d.request.body.raw && (
          <details>
            <summary className="cursor-pointer text-primary select-none">Request body</summary>
            <pre className="mt-1 max-h-60 overflow-auto rounded-md bg-muted p-3 font-mono text-[11px]">
              {d.request.body.raw}
            </pre>
          </details>
        )}
      </div>
    </li>
  );
}
