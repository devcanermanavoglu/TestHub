import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Video } from 'lucide-react';
import { Button, Card, CardContent, Input, Textarea, toast } from '@testhub/ui';
import {
  ASSERT_TYPES,
  describeStep,
  generateFiles,
  type OutputFormat,
  type RecParam,
  type RecStep,
} from '@testhub/shared-types';
import { EmptyState, ErrorState, LoadingRows, NoProjectState, PageHeader } from '@/components/common';
import { useT } from '@/lib/i18n';
import { api, apiUrl } from '@/lib/api';
import { useProjectCan } from '@/lib/auth';
import { useCurrentProject, useProject, useRepositories } from '@/lib/queries';

type Row = {
  id: string;
  projectId: string;
  name: string;
  status: string;
  startUrl: string;
  testFolder: string;
  viewport: { width: number; height: number };
  steps: RecStep[];
  parameters: RecParam[];
  outputFormat: OutputFormat;
  repositoryId: string | null;
  savedPath: string | null;
  activeSession: Session | null;
};
type BrowserState = { steps: RecStep[]; url: string };
type PointerPosition = { x: number; y: number };
type Session = { id: string; expiresAt: string };
const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

function BrowserPreview({
  session,
  browserState,
  viewport,
  busy,
  onInput,
}: {
  session: Session;
  browserState?: BrowserState;
  viewport: Row['viewport'];
  busy: boolean;
  onInput: (action: Record<string, unknown>, path?: string) => Promise<void>;
}) {
  const [picking, setPicking] = useState(false);
  const [url, setUrl] = useState('');
  const [picture, setPicture] = useState('');
  const screen = useRef<HTMLDivElement>(null);
  const pointer = useRef<PointerPosition | undefined>(undefined);
  const scroll = useRef(0);

  useEffect(() => {
    const stream = new EventSource(apiUrl(`/recorder/sessions/${session.id}/frames`));
    // Decode off-screen before swapping src, otherwise the <img> blanks between frames (flicker).
    let latest = 0;
    stream.onmessage = ({ data }) => {
      const id = ++latest;
      const next = new Image();
      next.src = `data:image/jpeg;base64,${data}`;
      void next
        .decode()
        .catch(() => undefined)
        .then(() => {
          if (id === latest) setPicture(next.src);
        });
    };
    return () => stream.close();
  }, [session.id]);

  useEffect(() => {
    const surface = screen.current;
    if (!surface) return;
    const wheel = (event: WheelEvent) => {
      if (!(event.target instanceof HTMLImageElement)) return;
      event.preventDefault();
      const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? surface.clientHeight : 1;
      scroll.current += event.deltaY * units;
    };
    surface.addEventListener('wheel', wheel, { passive: false });
    return () => surface.removeEventListener('wheel', wheel);
  }, []);

  useEffect(() => {
    let sending = false;
    const timer = setInterval(() => {
      if (sending) return;
      const point = pointer.current;
      const deltaY = Math.max(-2000, Math.min(2000, scroll.current));
      pointer.current = undefined;
      scroll.current -= deltaY;
      if (busy || (!point && !deltaY)) return;
      sending = true;
      void onInput({ type: 'motion', point, deltaY }).finally(() => {
        sending = false;
      });
    }, 125);
    return () => clearInterval(timer);
  }, [busy, onInput]);

  const position = (event: MouseEvent<HTMLImageElement>): PointerPosition => {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(
        0,
        Math.min(viewport.width - 1, ((event.clientX - rect.left) / rect.width) * viewport.width),
      ),
      y: Math.max(
        0,
        Math.min(viewport.height - 1, ((event.clientY - rect.top) / rect.height) * viewport.height),
      ),
    };
  };
  const click = (event: MouseEvent<HTMLImageElement>) => {
    event.currentTarget.focus();
    const point = position(event);
    pointer.current = undefined;
    if (picking) {
      void onInput(point, '/pick');
      setPicking(false);
    } else void onInput({ ...point, type: 'click' });
  };
  const key = (event: KeyboardEvent<HTMLImageElement>) => {
    event.preventDefault();
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey)
      void onInput({ type: 'text', text: event.key });
    else {
      const named = [
        'Enter',
        'Backspace',
        'Delete',
        'Escape',
        'ArrowUp',
        'ArrowDown',
        'ArrowLeft',
        'ArrowRight',
        'Home',
        'End',
        'PageUp',
        'PageDown',
      ];
      if (named.includes(event.key) || event.key === 'Tab')
        void onInput({ type: 'key', key: event.shiftKey ? 'Shift+' + event.key : event.key });
    }
  };
  return (
    <div className="space-y-3">
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (url.trim()) {
            void onInput({ type: 'goto', url });
            setUrl('');
          }
        }}
      >
        <Input
          aria-label="Browser address"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder={browserState?.url ?? 'Navigate to URL'}
        />
        <Button size="sm" variant="outline" type="submit" disabled={busy || !url.trim()}>
          Go
        </Button>
        <Button
          size="sm"
          variant={picking ? 'default' : 'outline'}
          type="button"
          aria-pressed={picking}
          onClick={() => setPicking(!picking)}
        >
          Pick assertion
        </Button>
      </form>
      <div ref={screen} className="overflow-hidden rounded-md border bg-background">
        {picture ? (
          <img
            tabIndex={0}
            src={picture}
            className={`block h-auto w-full focus-visible:ring-2 focus-visible:ring-ring ${picking ? 'cursor-crosshair' : 'cursor-pointer'}`}
            alt="Remote browser. Click to focus and type."
            onClick={click}
            onKeyDown={key}
            onPointerMove={(event) => {
              pointer.current = position(event);
            }}
            onPointerLeave={() => {
              pointer.current = undefined;
            }}
            draggable={false}
          />
        ) : (
          <p className="p-12 text-center text-sm text-muted-foreground">Waiting for the remote browser.</p>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Session ends at {new Date(session.expiresAt).toLocaleTimeString()}.
      </p>
    </div>
  );
}

function StepEditor({ step, onEdit }: { step: RecStep; onEdit: (step: RecStep) => void }) {
  return (
    <div className="space-y-2 text-sm">
      <label className="flex gap-2">
        <input
          type="checkbox"
          checked={!step.disabled}
          onChange={(e) => onEdit({ ...step, disabled: !e.target.checked })}
        />
        Enable step
      </label>
      {step.action === 'fill' && (
        <>
          <Input
            aria-label="Parameter name"
            value={step.param ?? ''}
            placeholder="Parameter name"
            onChange={(e) => onEdit({ ...step, param: e.target.value || undefined })}
          />
          {!step.secret && !step.param && (
            <Input
              aria-label="Input value"
              value={step.value ?? ''}
              onChange={(e) => onEdit({ ...step, value: e.target.value })}
            />
          )}
        </>
      )}
      {step.assertion && (
        <div className="grid grid-cols-2 gap-2">
          <select
            aria-label="Assertion type"
            className="rounded border bg-background p-2"
            value={step.assertion.type}
            onChange={(e) =>
              onEdit({
                ...step,
                assertion: { ...step.assertion!, type: e.target.value as keyof typeof ASSERT_TYPES },
              })
            }
          >
            {Object.entries(ASSERT_TYPES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <Input
            aria-label="Expected assertion value"
            placeholder="Expected value"
            value={step.assertion.expected ?? ''}
            onChange={(e) => onEdit({ ...step, assertion: { ...step.assertion!, expected: e.target.value } })}
          />
          {step.assertion.type === 'attribute_equals' && (
            <Input
              aria-label="Attribute"
              value={step.assertion.attribute ?? ''}
              onChange={(e) =>
                onEdit({ ...step, assertion: { ...step.assertion!, attribute: e.target.value } })
              }
            />
          )}
        </div>
      )}
      {!!step.alternatives?.length && (
        <select
          aria-label="Locator"
          className="w-full rounded border bg-background p-2"
          value={`${step.locator?.kind}:${step.locator?.value}`}
          onChange={(e) => {
            const choices = [step.locator!, ...step.alternatives!];
            const next = choices.find((locator) => `${locator.kind}:${locator.value}` === e.target.value);
            if (next)
              onEdit({ ...step, locator: next, alternatives: choices.filter((item) => item !== next) });
          }}
        >
          {[step.locator!, ...step.alternatives].map((locator) => (
            <option key={`${locator.kind}:${locator.value}`} value={`${locator.kind}:${locator.value}`}>
              {locator.kind} · {locator.value}
              {locator.reliability ? ` · ${locator.reliability}` : ''}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

function RecordingEditor({ recording }: { recording: Row }) {
  const [session, setSession] = useState<Session | null>(recording.activeSession);
  const [steps, setSteps] = useState<RecStep[]>(
    recording.steps.length
      ? recording.steps
      : [{ id: crypto.randomUUID(), action: 'goto', url: recording.startUrl }],
  );
  const [parameters, setParameters] = useState(JSON.stringify(recording.parameters, null, 2));
  const [format, setFormat] = useState<OutputFormat>(recording.outputFormat);
  const [repositoryId, setRepository] = useState(recording.repositoryId ?? '');
  const [selectedFile, setSelectedFile] = useState(0);
  const [savedPath, setSavedPath] = useState(recording.savedPath);
  const repositories = useRepositories(recording.projectId);
  const project = useProject(recording.projectId);
  const can = useProjectCan(project.data?.myPermissions);
  const canWrite = can('tests:write');
  const base = `/recordings/${recording.id}`;
  const remote = `/recorder/sessions/${session?.id}`;
  const qc = useQueryClient();
  const browserState = useQuery({
    queryKey: ['recorder-frame', session?.id],
    queryFn: () => api.get<BrowserState>(remote + '?preview=0'),
    enabled: !!session,
    refetchInterval: (query) => (query.state.error ? false : 800),
    retry: false,
  });
  const all = [...steps, ...(session ? (browserState.data?.steps ?? []) : [])];
  function values() {
    const parsed = JSON.parse(parameters) as RecParam[];
    if (!Array.isArray(parsed)) throw new Error('Parameters must be a JSON array');
    const names = new Set(parsed.map((param) => param.name));
    return [
      ...parsed,
      ...new Set(
        all.flatMap((step) => (step.secret && step.param && !names.has(step.param) ? [step.param] : [])),
      ),
    ].map((value) => (typeof value === 'string' ? { name: value, source: 'env' as const } : value));
  }
  let files: ReturnType<typeof generateFiles> = [];
  let previewError = '';
  try {
    files = generateFiles(recording, all, values(), format);
  } catch (error) {
    previewError = errorMessage(error);
  }

  const start = useMutation({
    mutationFn: () => api.post<Session>(base + '/sessions'),
    onSuccess: setSession,
    onError: (error) => toast.error(errorMessage(error)),
  });
  const stop = useMutation({
    mutationFn: async () => {
      const latest = await api.get<BrowserState>(remote + '?preview=0').catch(() => browserState.data);
      await api.delete(remote).catch((error: unknown) => {
        if (!browserState.error) throw error;
      });
      return latest?.steps ?? [];
    },
    onSuccess(captured) {
      setSteps((old) => [...old, ...captured]);
      setSession(null);
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const input = useMutation({
    scope: { id: remote },
    mutationFn: ({ data, path }: { data: Record<string, unknown>; path: string }) =>
      api.post(remote + path, data),
    onError: (error) => toast.error(errorMessage(error)),
  });
  const play = useMutation({
    mutationFn: () => api.post(remote + '/play', { steps: all }),
    onSuccess: () => toast.success('Playback finished'),
    onError: (error) => toast.error(errorMessage(error)),
  });
  const sendInput = input.mutateAsync;
  const onInput = useCallback(
    async (data: Record<string, unknown>, path = '/input') => {
      if (!play.isPending) await sendInput({ data, path }).catch(() => undefined);
    },
    [play.isPending, sendInput],
  );
  const save = useMutation({
    mutationFn: (asFiles: boolean) => {
      const body = {
        steps: all,
        parameters: values(),
        outputFormat: format,
        ...(asFiles ? { repositoryId } : {}),
      };
      return asFiles ? api.post<Row>(base + '/save', body) : api.put<Row>(base, body);
    },
    onSuccess(row) {
      setSavedPath(row.savedPath);
      void qc.invalidateQueries({ queryKey: ['recording-list', recording.projectId] });
      toast.success(row.savedPath ? 'Recording saved to repository' : 'Draft saved');
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  return (
    <>
      <PageHeader
        title={recording.name}
        actions={
          <Link className="text-sm underline" to="/recorder">
            All recordings
          </Link>
        }
      />
      <div className="grid min-w-0 items-start gap-4 p-6 xl:grid-cols-[minmax(0,3fr)_minmax(320px,2fr)]">
        <div className="min-w-0 space-y-4">
          <Card>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap gap-2">
                {canWrite && !session && (
                  <Button disabled={start.isPending} onClick={() => start.mutate()}>
                    Start browser
                  </Button>
                )}
                {session && (
                  <>
                    <Button
                      variant="outline"
                      disabled={play.isPending || !!browserState.error}
                      onClick={() => play.mutate()}
                    >
                      Play steps
                    </Button>
                    <Button variant="outline" disabled={stop.isPending} onClick={() => stop.mutate()}>
                      Stop browser
                    </Button>
                  </>
                )}
              </div>
              {session ? (
                <BrowserPreview
                  key={session.id}
                  session={session}
                  browserState={browserState.data}
                  viewport={recording.viewport}
                  busy={play.isPending}
                  onInput={onInput}
                />
              ) : (
                <p className="text-sm text-muted-foreground">{recording.startUrl}</p>
              )}
              {browserState.error && (
                <p role="alert" className="text-sm text-destructive">
                  {errorMessage(browserState.error)}
                </p>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardContent className="space-y-3">
              <h2 className="text-sm font-medium">Generated Playwright files</h2>
              <label className="grid gap-1 text-sm">
                Output format
                <select
                  className="rounded border bg-background p-2"
                  value={format}
                  onChange={(e) => {
                    setFormat(e.target.value as OutputFormat);
                    setSelectedFile(0);
                  }}
                >
                  <option value="spec">Single spec</option>
                  <option value="pom">Page Objects</option>
                  <option value="steps">Reusable steps</option>
                </select>
              </label>
              {files.length > 0 && (
                <>
                  <select
                    aria-label="Preview file"
                    className="w-full rounded border bg-background p-2 text-sm"
                    value={Math.min(selectedFile, files.length - 1)}
                    onChange={(e) => setSelectedFile(Number(e.target.value))}
                  >
                    {files.map((file, i) => (
                      <option key={file.path} value={i}>
                        {file.path}
                      </option>
                    ))}
                  </select>
                  <pre className="max-h-96 overflow-auto rounded border bg-background p-3 text-xs">
                    {files[Math.min(selectedFile, files.length - 1)]?.content}
                  </pre>
                </>
              )}
              {previewError && <p className="text-sm text-destructive">{previewError}</p>}
              {canWrite && (
                <div className="flex flex-wrap gap-2">
                  <select
                    aria-label="Save to repository"
                    className="rounded border bg-background p-2 text-sm"
                    value={repositoryId}
                    onChange={(e) => setRepository(e.target.value)}
                  >
                    <option value="">Select a repository</option>
                    {repositories.data?.map((repo) => (
                      <option key={repo.id} value={repo.id}>
                        {repo.name}
                      </option>
                    ))}
                  </select>
                  <Button
                    variant="outline"
                    disabled={save.isPending || !!previewError}
                    onClick={() => save.mutate(false)}
                  >
                    Save draft
                  </Button>
                  <Button
                    disabled={!repositoryId || save.isPending || !!previewError}
                    onClick={() => save.mutate(true)}
                  >
                    Save to repository
                  </Button>
                </div>
              )}
              {savedPath && <p className="text-xs text-muted-foreground">{savedPath}</p>}
            </CardContent>
          </Card>
        </div>
        <Card className="min-w-0 xl:sticky xl:top-6">
          <CardContent className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 id="recorded-steps" className="text-sm font-medium">
                Recorded steps
              </h2>
              <span className="text-xs tabular-nums text-muted-foreground">{all.length}</span>
            </div>
            <ol
              aria-labelledby="recorded-steps"
              tabIndex={0}
              className="max-h-[min(60dvh,36rem)] space-y-1.5 overflow-y-auto overscroll-contain pr-1"
            >
              {all.map((step, i) => {
                const label = describeStep(step);
                return (
                  <li key={step.id} className="min-w-0 rounded border">
                    {i < steps.length && canWrite ? (
                      <details className="group">
                        <summary className="flex min-w-0 cursor-pointer list-none items-center gap-2 px-2.5 py-2 text-sm hover:bg-accent [&::-webkit-details-marker]:hidden">
                          <ChevronRight
                            aria-hidden
                            className="size-3.5 shrink-0 text-muted-foreground group-open:rotate-90"
                          />
                          <span
                            title={label}
                            className={
                              step.disabled ? 'truncate text-muted-foreground line-through' : 'truncate'
                            }
                          >
                            {label}
                          </span>
                        </summary>
                        <div className="space-y-2 border-t p-2.5">
                          <StepEditor
                            step={step}
                            onEdit={(value) =>
                              setSteps((old) => old.map((item) => (item.id === step.id ? value : item)))
                            }
                          />
                          <div className="flex gap-2">
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={i === 0}
                              onClick={() =>
                                setSteps((old) => {
                                  const next = [...old];
                                  [next[i - 1], next[i]] = [next[i]!, next[i - 1]!];
                                  return next;
                                })
                              }
                            >
                              Move up
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setSteps((old) => old.filter((item) => item.id !== step.id))}
                            >
                              Remove
                            </Button>
                          </div>
                        </div>
                      </details>
                    ) : (
                      <p title={label} className="truncate px-2.5 py-2 text-sm">
                        {label}
                      </p>
                    )}
                  </li>
                );
              })}
            </ol>
            {canWrite && (
              <details className="border-t pt-2 text-sm">
                <summary className="cursor-pointer">Parameters JSON</summary>
                <Textarea
                  aria-label="Parameters JSON"
                  className="mt-2 font-mono text-xs"
                  rows={4}
                  value={parameters}
                  onChange={(e) => setParameters(e.target.value)}
                />
              </details>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}

export default function Recorder() {
  const { id } = useParams();
  const t = useT();
  const { project } = useCurrentProject();
  const projectInfo = useProject(project?.id);
  const can = useProjectCan(projectInfo.data?.myPermissions);
  const [name, setName] = useState('');
  const [startUrl, setStartUrl] = useState('http://demo:4000');
  const [size, setSize] = useState('1280x720');
  const [testFolder, setTestFolder] = useState('tests/recorded');
  // Prefill Start URL from the project's first concrete allowed host (wildcards can't be opened).
  const firstHost = projectInfo.data?.allowedHosts.find((h) => !h.startsWith('*.'));
  useEffect(() => {
    if (firstHost) setStartUrl(`https://${firstHost}`);
  }, [firstHost]);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const detail = useQuery({
    queryKey: ['recording', id],
    queryFn: () => api.get<Row>(`/recordings/${id}`),
    enabled: !!id,
  });
  const list = useQuery({
    queryKey: ['recording-list', project?.id],
    queryFn: () => api.get<Row[]>(`/projects/${project?.id}/recordings`),
    enabled: !!project && !id,
  });
  const create = useMutation({
    mutationFn: () => {
      const [width, height] = size.split('x').map(Number);
      return api.post<Row>(`/projects/${project?.id}/recordings`, {
        name,
        startUrl,
        viewport: { width, height },
        testFolder,
      });
    },
    onSuccess: (row) => {
      void qc.invalidateQueries({ queryKey: ['recording-list', project?.id] });
      navigate(`/recorder/${row.id}`);
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  if (id)
    return detail.data ? (
      <RecordingEditor key={id} recording={detail.data} />
    ) : detail.error ? (
      <ErrorState error={detail.error} retry={() => detail.refetch()} />
    ) : (
      <LoadingRows />
    );
  return (
    <>
      <PageHeader title="Recorder" />
      <div className="space-y-4 p-6">
        {project && can('tests:write') && (
          <Card>
            <CardContent className="space-y-3">
              <h2 className="text-sm font-medium">New recording</h2>
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="grid gap-1 text-sm">
                  Recording name
                  <Input value={name} onChange={(e) => setName(e.target.value)} />
                </label>
                <label className="grid gap-1 text-sm">
                  Start URL
                  <Input value={startUrl} onChange={(e) => setStartUrl(e.target.value)} />
                </label>
                <label className="grid gap-1 text-sm">
                  Viewport
                  <select
                    className="rounded border bg-background p-2"
                    value={size}
                    onChange={(e) => setSize(e.target.value)}
                  >
                    <option value="1280x720">Desktop · 1280 × 720</option>
                    <option value="390x844">Mobile · 390 × 844</option>
                    <option value="768x1024">Tablet · 768 × 1024</option>
                  </select>
                </label>
                <label className="grid gap-1 text-sm">
                  Test folder
                  <Input value={testFolder} onChange={(e) => setTestFolder(e.target.value)} />
                </label>
              </div>
              <Button
                disabled={create.isPending || !name.trim() || !startUrl.trim()}
                onClick={() => create.mutate()}
              >
                Create recording
              </Button>
            </CardContent>
          </Card>
        )}
        {list.isLoading && <LoadingRows />}
        {list.error && <ErrorState error={list.error} retry={() => list.refetch()} />}
        {!project && <NoProjectState />}
        {list.data?.length === 0 && (
          <EmptyState icon={Video} title={t('No recordings yet')} description={can('tests:write') ? t('Record a browser session above to generate a Playwright test.') : undefined} />
        )}
        {list.data?.map((row) => (
          <Link
            className="block rounded border bg-card p-4 hover:bg-accent"
            to={`/recorder/${row.id}`}
            key={row.id}
          >
            {row.name}
            <span className="ml-3 text-sm text-muted-foreground">{row.status}</span>
          </Link>
        ))}
      </div>
    </>
  );
}
