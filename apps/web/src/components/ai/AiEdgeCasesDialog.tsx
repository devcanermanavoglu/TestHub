import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Check, Loader2, Sparkles, TriangleAlert } from 'lucide-react';
import {
  Badge,
  Button,
  Checkbox,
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

/**
 * Asks the AI for edge cases, one endpoint per request (each call can take a minute or more), and lets the user
 * keep only the drafts they want. Nothing is saved until "Save".
 */
export function AiEdgeCasesDialog({
  sourceId,
  endpoints,
  initial,
  close,
  onSaved,
}: {
  sourceId: string;
  endpoints: OaEndpoint[];
  initial?: string;
  close: () => void;
  onSaved: () => void;
}) {
  const status = useAiStatus();
  const [keys, setKeys] = useState<string[]>(initial ? [initial] : []);
  const [perEndpoint, setPerEndpoint] = useState(6);
  const [progress, setProgress] = useState<Record<string, 'running' | Note>>({});
  const [drafts, setDrafts] = useState<ApiTestCaseInput[]>([]);
  const [keep, setKeep] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);

  const generate = async () => {
    setBusy(true);
    setDrafts([]);
    setKeep(new Set());
    setProgress(Object.fromEntries(keys.map((k) => [k, 'running'])));
    const queue = [...keys];
    const all: ApiTestCaseInput[] = [];
    const worker = async () => {
      for (let k = queue.shift(); k; k = queue.shift()) {
        const key = k;
        try {
          const r = await api.post<Result>(`/openapi/${sourceId}/ai/edge-cases`, {
            endpointKeys: [key],
            perEndpoint,
          });
          all.push(...r.drafts);
          setDrafts([...all]);
          setKeep(new Set(all.map((_, i) => i)));
          setProgress((p) => ({ ...p, [key]: r.notes[0] ?? { endpoint: key, proposed: 0, kept: 0 } }));
        } catch (e) {
          setProgress((p) => ({
            ...p,
            [key]: { endpoint: key, error: (e as Error).message, proposed: 0, kept: 0 },
          }));
        }
      }
    };
    await Promise.all([worker(), worker()]); // two at a time: the AI API rate-limits busy models
    setBusy(false);
  };

  const save = useMutation({
    mutationFn: () =>
      api.post(`/openapi/${sourceId}/test-cases`, { cases: drafts.filter((_, i) => keep.has(i)) }),
    onSuccess: () => {
      toast.success(`${keep.size} AI test case(s) saved`);
      onSaved();
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const models = [
    ...new Set(Object.values(progress).flatMap((p) => (p !== 'running' && p.model ? [p.model] : []))),
  ];
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && close()}>
      <DialogContent size="lg" className="max-h-[90vh] overflow-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="size-4 text-primary" /> AI edge cases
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
                <span className="text-xs text-muted-foreground">Each endpoint can take 1–3 minutes.</span>
              )}
            </div>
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
                <ul className="max-h-72 space-y-1 overflow-auto rounded-md border border-border p-1">
                  {drafts.map((d, i) => {
                    const expected = (d.assertions.rules[0] as { expected?: string } | undefined)?.expected;
                    return (
                      <li key={i}>
                        <label className="flex cursor-pointer gap-2 rounded px-2 py-1.5 text-xs hover:bg-accent">
                          <Checkbox
                            className="mt-0.5"
                            checked={keep.has(i)}
                            onCheckedChange={(v) =>
                              setKeep((s) => {
                                const n = new Set(s);
                                if (v === true) n.add(i);
                                else n.delete(i);
                                return n;
                              })
                            }
                          />
                          <span className="min-w-0 flex-1 space-y-0.5">
                            <span className="flex flex-wrap items-center gap-1.5">
                              <Badge variant="outline">{d.category}</Badge>
                              <span className="font-medium">{d.name.replace(/^.* – AI: /, '')}</span>
                              {expected && <span className="text-muted-foreground">expects {expected}</span>}
                            </span>
                            <span className="block truncate font-mono text-muted-foreground">
                              {d.request.method} {d.request.url}
                              {d.request.query.length
                                ? `?${d.request.query.map((q) => `${q.key}=${q.value}`).join('&')}`
                                : ''}
                            </span>
                            {d.description && (
                              <span className="block text-muted-foreground">
                                {d.description.replace(/^AI \([^)]*\): /, '')}
                              </span>
                            )}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={close} disabled={busy}>
            Close
          </Button>
          <Button onClick={() => save.mutate()} disabled={busy || !keep.size || save.isPending}>
            Save {keep.size || ''} test{keep.size === 1 ? '' : 's'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
