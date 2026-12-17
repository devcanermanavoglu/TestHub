import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { AlertTriangle, Info, Lock, Play } from 'lucide-react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  toast,
} from '@testhub/ui';
import type { ExecutionTarget, RunConfig } from '@testhub/shared-types';
import { api, ApiError } from '@/lib/api';
import { useEnvironments, useProject } from '@/lib/queries';
import type { CollectionDetail, ExecutionRow } from '@/lib/types';
import { ConfirmDialog } from '../common';

const LAST_KEY = 'testhub-last-run-config';

export interface RunDialogProps {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  projectId: string;
  target: ExecutionTarget;
  title: string;
  /** Called with the created execution; default navigates to the live monitor. */
  onStarted?: (ex: ExecutionRow) => void;
  defaultEnvironmentId?: string | null;
}

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <div className="space-y-1">
      <Label>{label}</Label>
      {children}
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Opt<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: [T, string][]; label: string }) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as T)}>
      <SelectTrigger aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map(([v, l]) => (
          <SelectItem key={v} value={v}>
            {l}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function RunDialog({ open, onOpenChange, projectId, target, title, onStarted, defaultEnvironmentId }: RunDialogProps) {
  const navigate = useNavigate();
  const envs = useEnvironments(projectId);
  const hasUi = target.type !== 'postman';
  const hasApi = target.type !== 'playwright';
  const saved = useMemo<Partial<RunConfig> & { environmentId?: string }>(() => {
    try {
      return JSON.parse(localStorage.getItem(`${LAST_KEY}:${projectId}`) ?? '{}');
    } catch {
      return {};
    }
  }, [projectId]);

  const [envId, setEnvId] = useState<string>('');
  const [c, setC] = useState<RunConfig>(() => ({
    browser: 'chromium',
    headless: true,
    mode: 'parallel',
    workers: 2,
    retries: 0,
    timeoutMs: 30_000,
    executionTimeoutMs: 1_800_000,
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    trace: 'retain-on-failure',
    baseUrl: undefined,
    iterations: 1,
    requestTimeoutMs: 30_000,
    bail: false,
    persistEnvironment: false,
    ...saved,
  }));
  const [confirming, setConfirming] = useState(false);
  const set = <K extends keyof RunConfig>(k: K, v: RunConfig[K]) => setC((p) => ({ ...p, [k]: v }));
  // Prefill Base URL override with the project's default URL when empty.
  const projectBaseUrl = useProject(projectId).data?.baseUrl;
  useEffect(() => {
    if (open && projectBaseUrl) setC((p) => (p.baseUrl ? p : { ...p, baseUrl: projectBaseUrl }));
  }, [open, projectBaseUrl]);

  useEffect(() => {
    if (!open || envId || !envs.data?.length) return;
    const preferred = defaultEnvironmentId ?? saved.environmentId;
    const pick = envs.data.find((e) => e.id === preferred) ?? envs.data.find((e) => !e.isProtected) ?? envs.data[0]!;
    setEnvId(pick.id);
  }, [open, envs.data, envId, defaultEnvironmentId, saved.environmentId]);

  const env = envs.data?.find((e) => e.id === envId);
  const collectionId = target.type === 'postman' ? target.collectionId : null;
  const collection = useQuery({
    queryKey: ['collection', collectionId],
    queryFn: () => api.get<CollectionDetail>(`/collections/${collectionId}`),
    enabled: !!collectionId && open,
  });
  const deps = useQuery({
    queryKey: ['deps', collectionId, target.type === 'postman' ? target.itemIds : null],
    queryFn: () => api.post<{ warnings: string[] }>(`/collections/${collectionId}/dependencies`, { itemIds: target.type === 'postman' ? (target.itemIds ?? []) : [] }),
    enabled: !!collectionId && open && target.type === 'postman' && !!target.itemIds?.length,
  });

  const run = useMutation({
    mutationFn: () =>
      api.post<ExecutionRow>('/executions', {
        projectId,
        target,
        environmentId: envId || undefined,
        config: { ...c, baseUrl: c.baseUrl || undefined, dataFileId: c.dataFileId || undefined },
        confirmProtected: env?.isProtected ? true : undefined,
      }),
    onSuccess: (ex) => {
      localStorage.setItem(`${LAST_KEY}:${projectId}`, JSON.stringify({ ...c, dataFileId: undefined, environmentId: envId }));
      toast.success(`Execution #${ex.runNumber} queued`, { description: ex.name });
      onOpenChange(false);
      if (onStarted) onStarted(ex);
      else navigate(`/executions/${ex.id}`);
    },
    onError: (e) => toast.error('Could not start execution', { description: e instanceof ApiError ? e.message : String(e) }),
  });

  const start = () => (env?.isProtected ? setConfirming(true) : run.mutate());

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle>Run configuration</DialogTitle>
            <DialogDescription className="truncate">{title}</DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Environment">
              <Select value={envId} onValueChange={setEnvId}>
                <SelectTrigger aria-label="Environment">
                  <SelectValue placeholder="No environment" />
                </SelectTrigger>
                <SelectContent>
                  {envs.data?.map((e) => (
                    <SelectItem key={e.id} value={e.id}>
                      <span className="flex items-center gap-1.5">
                        {e.isProtected && <Lock className="size-3 text-warning" />}
                        {e.name}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {hasUi && (
              <Field label="Base URL override" hint="Defaults to BASE_URL of the environment">
                <Input placeholder="https://…" value={c.baseUrl ?? ''} onChange={(e) => set('baseUrl', e.target.value || undefined)} />
              </Field>
            )}
          </div>

          {env?.isProtected && (
            <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 p-2.5 text-sm text-warning">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <span>
                <b>{env.name}</b> is a protected environment. You need the run-protected permission and must confirm before the run starts.
              </span>
            </div>
          )}

          {hasUi && (
            <fieldset className="space-y-3 rounded-md border border-border p-3">
              <legend className="px-1 text-xs font-medium text-muted-foreground">Playwright</legend>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Browser">
                  <Opt label="Browser" value={c.browser} onChange={(v) => set('browser', v)} options={[['chromium', 'Chromium'], ['firefox', 'Firefox'], ['webkit', 'WebKit'], ['all', 'All browsers']]} />
                </Field>
                <Field label="Execution">
                  <Opt label="Execution mode" value={c.mode} onChange={(v) => set('mode', v)} options={[['parallel', 'Parallel'], ['sequential', 'Sequential']]} />
                </Field>
                <Field label="Parallel workers" hint={c.mode === 'sequential' ? 'Sequential forces 1 worker' : undefined}>
                  <Input type="number" min={1} max={8} value={c.workers} disabled={c.mode === 'sequential'} onChange={(e) => set('workers', Math.max(1, Math.min(8, Number(e.target.value) || 1)))} />
                </Field>
                <Field label="Retries">
                  <Input type="number" min={0} max={5} value={c.retries} onChange={(e) => set('retries', Math.max(0, Math.min(5, Number(e.target.value) || 0)))} />
                </Field>
                <Field label="Test timeout (s)">
                  <Input type="number" min={1} max={600} value={c.timeoutMs / 1000} onChange={(e) => set('timeoutMs', Math.max(1, Number(e.target.value) || 30) * 1000)} />
                </Field>
                <Field label="Screenshots">
                  <Opt label="Screenshots" value={c.screenshot} onChange={(v) => set('screenshot', v)} options={[['only-on-failure', 'On failure'], ['on', 'Always'], ['off', 'Off']]} />
                </Field>
                <Field label="Video">
                  <Opt label="Video" value={c.video} onChange={(v) => set('video', v)} options={[['retain-on-failure', 'Keep on failure'], ['on-first-retry', 'On first retry'], ['on', 'Always'], ['off', 'Off']]} />
                </Field>
                <Field label="Trace">
                  <Opt label="Trace" value={c.trace} onChange={(v) => set('trace', v)} options={[['retain-on-failure', 'Keep on failure'], ['on-first-retry', 'On first retry'], ['on', 'Always'], ['off', 'Off']]} />
                </Field>
                <div className="flex items-end gap-2 pb-1">
                  <Switch id="headless" checked={c.headless} onCheckedChange={(v) => set('headless', v)} />
                  <Label htmlFor="headless" className="text-sm text-foreground">
                    Headless
                  </Label>
                </div>
              </div>
              <p className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
                <Info className="mt-px size-3 shrink-0" />
                Headed mode runs inside a virtual display (Xvfb) in the sandbox — there is no visible browser window. Your project's own <code>projects</code>/<code>webServer</code> config is replaced by the browser chosen here.
              </p>
            </fieldset>
          )}

          {hasApi && (
            <fieldset className="space-y-3 rounded-md border border-border p-3">
              <legend className="px-1 text-xs font-medium text-muted-foreground">Postman / Newman</legend>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Iterations">
                  <Input type="number" min={1} max={100} value={c.iterations} onChange={(e) => set('iterations', Math.max(1, Math.min(100, Number(e.target.value) || 1)))} />
                </Field>
                <Field label="Request timeout (s)">
                  <Input type="number" min={1} max={300} value={c.requestTimeoutMs / 1000} onChange={(e) => set('requestTimeoutMs', Math.max(1, Number(e.target.value) || 30) * 1000)} />
                </Field>
                {collection.data && (
                  <Field label="Iteration data">
                    <Select value={c.dataFileId ?? 'none'} onValueChange={(v) => set('dataFileId', v === 'none' ? undefined : v)}>
                      <SelectTrigger aria-label="Iteration data file">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">None</SelectItem>
                        {collection.data.dataFiles.map((d) => (
                          <SelectItem key={d.id} value={d.id}>
                            {d.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                )}
                <div className="flex items-end gap-2 pb-1">
                  <Switch id="bail" checked={c.bail} onCheckedChange={(v) => set('bail', v)} />
                  <Label htmlFor="bail" className="text-sm text-foreground">
                    Stop on first failure
                  </Label>
                </div>
              </div>
            </fieldset>
          )}

          {!!deps.data?.warnings.length && (
            <div className="space-y-1 rounded-md border border-warning/40 bg-warning/10 p-2.5 text-xs text-warning">
              <div className="flex items-center gap-1.5 font-medium">
                <AlertTriangle className="size-3.5" /> Request dependencies
              </div>
              {deps.data.warnings.map((w) => (
                <p key={w}>{w}</p>
              ))}
              <p className="text-muted-foreground">Collection and folder scripts and variables are kept. Select the dependent requests too, or provide the variables in the environment.</p>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Execution timeout (min)">
              <Input type="number" min={1} max={120} value={c.executionTimeoutMs / 60000} onChange={(e) => set('executionTimeoutMs', Math.max(1, Math.min(120, Number(e.target.value) || 30)) * 60000)} />
            </Field>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button onClick={start} loading={run.isPending}>
              <Play /> Run
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {env && (
        <ConfirmDialog
          open={confirming}
          onOpenChange={setConfirming}
          title={`Run against ${env.name}?`}
          description="This environment is protected. The run will hit real systems."
          typeToConfirm={env.name}
          confirmLabel="Run on protected environment"
          destructive
          onConfirm={() => run.mutateAsync()}
          loading={run.isPending}
        />
      )}
    </>
  );
}
