import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Loader2, Sparkles, TriangleAlert } from 'lucide-react';
import {
  Badge,
  Button,
  Checkbox,
  cn,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  toast,
} from '@testhub/ui';
import type { ApiTestCaseInput, OaEndpoint } from '@testhub/shared-types';
import { api } from '@/lib/api';
import { MethodBadge } from '@/components/status';

type AiStatus = { configured: boolean; model: string; fallbackModel: string | null };
type Note = { endpoint: string; error?: string; proposed: number; kept: number; model?: string };
type Result = { drafts: ApiTestCaseInput[]; notes: Note[] };

export const useAiStatus = () =>
  useQuery({ queryKey: ['ai-status'], queryFn: () => api.get<AiStatus>('/ai/status'), staleTime: 60_000 });

type Job = {
  id: string;
  status: 'running' | 'done';
  createdAt: string;
  endpointKeys: string[];
  notes: Record<string, Note>;
  drafts: ApiTestCaseInput[];
};
type JobRow = Omit<Job, 'drafts' | 'notes'> & { drafts: number; done: number };

export const useAiJobs = (sourceId: string) =>
  useQuery({
    queryKey: ['ai-jobs', sourceId],
    queryFn: () => api.get<JobRow[]>(`/openapi/${sourceId}/ai/jobs`),
    refetchInterval: (q) => (q.state.data?.some((j) => j.status === 'running') ? 5000 : false),
  });

/**
 * Generation runs on the server: the dialog can be closed and reopened (from "AI drafts" or the notification),
 * and drafts stay for 7 days. Nothing becomes a test until "Save".
 */
export function AiEdgeCasesDialog({
  sourceId,
  endpoints,
  initial,
  jobId: initialJob,
  close,
  onSaved,
}: {
  sourceId: string;
  endpoints: OaEndpoint[];
  initial?: string;
  jobId?: string;
  close: () => void;
  onSaved: () => void;
}) {
  const status = useAiStatus();
  const qc = useQueryClient();
  const [jobId, setJobId] = useState(initialJob);
  const [keys, setKeys] = useState<string[]>(initial ? [initial] : []);
  const [perEndpoint, setPerEndpoint] = useState(6);
  const [removed, setRemoved] = useState<Set<number>>(new Set());
  const job = useQuery({
    queryKey: ['ai-job', jobId],
    queryFn: () => api.get<Job>(`/ai/jobs/${jobId}`),
    enabled: !!jobId,
    refetchInterval: (q) => (q.state.data?.status === 'running' ? 3000 : false),
  });
  const jobs = useAiJobs(sourceId);
  useEffect(() => {
    if (job.data) setKeys(job.data.endpointKeys);
  }, [job.data?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = useMutation({
    mutationFn: () =>
      api.post<Job>(`/openapi/${sourceId}/ai/edge-cases`, { endpointKeys: keys, perEndpoint }),
    onSuccess: (j) => {
      setRemoved(new Set());
      setJobId(j.id);
      void qc.invalidateQueries({ queryKey: ['ai-jobs', sourceId] });
      toast.success('AI generation started', {
        description: 'You can close this and keep working; you will get a notification.',
      });
    },
    onError: (e) => toast.error((e as Error).message),
  });
  const busy = job.data?.status === 'running';
  const drafts = job.data?.drafts ?? [];
  const keep = new Set(drafts.map((_, i) => i).filter((i) => !removed.has(i)));
  const setKeep = (next: Set<number>) =>
    setRemoved(new Set(drafts.map((_, i) => i).filter((i) => !next.has(i))));
  const progress: Record<string, 'running' | Note> = job.data
    ? Object.fromEntries(
        job.data.endpointKeys.map((k) => [
          k,
          job.data!.notes[k] ?? (busy ? 'running' : { endpoint: k, proposed: 0, kept: 0 }),
        ]),
      )
    : {};
  const generate = () => start.mutate();

  const save = useMutation({
    mutationFn: () =>
      api.post(`/openapi/${sourceId}/test-cases`, { cases: drafts.filter((_, i) => keep.has(i)) }),
    onSuccess: () => {
      toast.success(`${keep.size} AI test case(s) saved`);
      if (jobId)
        void api
          .delete(`/ai/jobs/${jobId}`)
          .then(() => qc.invalidateQueries({ queryKey: ['ai-jobs', sourceId] }));
      onSaved();
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const models = [
    ...new Set(Object.values(progress).flatMap((p) => (p !== 'running' && p.model ? [p.model] : []))),
  ];
  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent size="xl" className="max-h-[90vh] overflow-y-auto overflow-x-hidden [&>*]:min-w-0">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="size-4 text-primary" /> AI edge cases
            {jobId && (
              <button
                type="button"
                className="ml-auto mr-8 text-xs font-normal text-primary hover:underline"
                onClick={() => {
                  setJobId(undefined);
                  setRemoved(new Set());
                }}
              >
                ← All runs / new run
              </button>
            )}
          </DialogTitle>
        </DialogHeader>
        {status.data && !status.data.configured ? (
          <p className="text-sm text-muted-foreground">
            AI is not configured on the server (AI_BASE_URL, AI_API_KEY).
          </p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              The AI reads each endpoint's schema and proposes boundary, negative and business-rule tests,
              each one change away from a valid request. Review them, then save the ones you want; they run
              like any other test case.
              {status.data && (
                <>
                  {' '}
                  Model: <span className="font-mono">{status.data.model}</span>
                  {status.data.fallbackModel && (
                    <>
                      {' '}
                      (falls back to <span className="font-mono">{status.data.fallbackModel}</span> when busy)
                    </>
                  )}
                  .
                </>
              )}
            </p>
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <Label>Endpoints ({keys.length} selected, max 10)</Label>
                <button
                  type="button"
                  className="text-xs text-primary hover:underline"
                  onClick={() => setKeys([])}
                  disabled={busy}
                >
                  Clear
                </button>
              </div>
              <ul className="max-h-52 overflow-auto rounded-md border border-border p-1">
                {endpoints.map((e) => {
                  const p = progress[e.key];
                  return (
                    <li key={e.key}>
                      <label className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs hover:bg-accent">
                        <Checkbox
                          checked={keys.includes(e.key)}
                          disabled={busy || (!keys.includes(e.key) && keys.length >= 10)}
                          onCheckedChange={(v) =>
                            setKeys((k) => (v === true ? [...k, e.key] : k.filter((x) => x !== e.key)))
                          }
                        />
                        <MethodBadge method={e.method} />
                        <span className="font-mono">{e.path}</span>
                        <span className="ml-auto flex items-center gap-1 text-muted-foreground">
                          {p === 'running' && (
                            <>
                              <Loader2 className="size-3.5 animate-spin" /> thinking…
                            </>
                          )}
                          {p && p !== 'running' && !p.error && (
                            <>
                              <Check className="size-3.5 text-success" /> {p.kept} case(s)
                              {p.model ? ` · ${p.model}` : ''}
                            </>
                          )}
                          {p && p !== 'running' && p.error && (
                            <span className="flex items-center gap-1 text-destructive" title={p.error}>
                              <TriangleAlert className="size-3.5" /> {p.error.slice(0, 60)}
                            </span>
                          )}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </div>
            <div className="flex items-end gap-3">
              <div className="space-y-1">
                <Label htmlFor="ai-per">Cases per endpoint</Label>
                <Input
                  id="ai-per"
                  type="number"
                  min={1}
                  max={15}
                  className="w-24"
                  value={perEndpoint}
                  disabled={busy}
                  onChange={(e) => setPerEndpoint(Math.max(1, Math.min(15, Number(e.target.value) || 1)))}
                />
              </div>
              <Button onClick={generate} disabled={busy || !keys.length}>
                {busy ? <Loader2 className="animate-spin" /> : <Sparkles />}{' '}
                {busy ? 'Generating…' : 'Generate'}
              </Button>
              {busy && (
                <span className="text-xs text-muted-foreground">
                  Runs on the server, 1–3 min per endpoint. You can close this; you will get a notification.
                </span>
              )}
            </div>
            {!jobId && !!jobs.data?.length && (
              <div className="space-y-1">
                <Label>Previous runs (kept 7 days)</Label>
                <ul className="divide-y divide-border rounded-md border border-border">
                  {jobs.data.map((j) => (
                    <li key={j.id}>
                      <button
                        type="button"
                        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-accent"
                        onClick={() => setJobId(j.id)}
                      >
                        {j.status === 'running' ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <Check className="size-3.5 text-success" />
                        )}
                        <span>{new Date(j.createdAt).toLocaleString()}</span>
                        <span className="text-muted-foreground">
                          {j.endpointKeys.length} endpoint(s) · {j.drafts} draft(s)
                          {j.status === 'running' ? ` · ${j.done}/${j.endpointKeys.length} done` : ''}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {drafts.length > 0 && (
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <Label>
                    Proposed tests ({keep.size}/{drafts.length} kept)
                    {models.length ? ` · ${models.join(', ')}` : ''}
                  </Label>
                  <button
                    type="button"
                    className="text-xs text-primary hover:underline"
                    onClick={() =>
                      setKeep(keep.size === drafts.length ? new Set() : new Set(drafts.map((_, i) => i)))
                    }
                  >
                    {keep.size === drafts.length ? 'Uncheck all' : 'Check all'}
                  </button>
                </div>
                <div className="space-y-3">
                  {[...new Set(drafts.map((d) => d.endpointKey ?? ''))].map((key) => {
                    const rows = drafts
                      .map((d, i) => [d, i] as const)
                      .filter(([d]) => (d.endpointKey ?? '') === key);
                    const [method, ...path] = key.split(' ');
                    return (
                      <section key={key} className="overflow-hidden rounded-md border border-border">
                        <header className="flex items-center gap-2 border-b border-border bg-muted/40 px-3 py-2 text-xs">
                          <MethodBadge method={method ?? null} />
                          <span className="font-mono font-medium">{path.join(' ')}</span>
                          <span className="ml-auto text-muted-foreground">{rows.length} test(s)</span>
                        </header>
                        <ul className="divide-y divide-border">
                          {rows.map(([d, i]) => {
                            const expected = (
                              (d.assertions.rules[0] as { expected?: string } | undefined)?.expected ?? ''
                            )
                              .split(',')
                              .filter(Boolean);
                            const url = `${d.request.url}${d.request.query.length ? `?${d.request.query.map((q) => `${q.key}=${q.value}`).join('&')}` : ''}`;
                            return (
                              <li
                                key={i}
                                className={cn('flex gap-3 px-3 py-2 text-xs', !keep.has(i) && 'opacity-50')}
                              >
                                <Checkbox
                                  className="mt-0.5"
                                  aria-label={`Keep ${d.name}`}
                                  checked={keep.has(i)}
                                  onCheckedChange={(v) => {
                                    const n = new Set(keep);
                                    if (v === true) n.add(i);
                                    else n.delete(i);
                                    setKeep(n);
                                  }}
                                />
                                <div className="min-w-0 flex-1 space-y-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <Badge variant={d.category === 'boundary' ? 'secondary' : 'outline'}>
                                      {d.category}
                                    </Badge>
                                    <span className="text-sm font-medium">
                                      {d.name.replace(/^.* – AI: /, '')}
                                    </span>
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
                                    <p className="text-muted-foreground">
                                      {d.description.replace(/^AI \([^)]*\): /, '')}
                                    </p>
                                  )}
                                  <p className="font-mono break-all text-muted-foreground">
                                    {d.request.method} {url}
                                  </p>
                                  {d.request.body.mode !== 'none' && d.request.body.raw && (
                                    <details>
                                      <summary className="cursor-pointer text-primary">Request body</summary>
                                      <pre className="mt-1 max-h-48 overflow-auto rounded bg-muted p-2 font-mono text-[11px]">
                                        {d.request.body.raw}
                                      </pre>
                                    </details>
                                  )}
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      </section>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            {busy ? 'Close (keeps running)' : 'Close'}
          </Button>
          <Button onClick={() => save.mutate()} disabled={!keep.size || save.isPending}>
            Save {keep.size || ''} test{keep.size === 1 ? '' : 's'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
