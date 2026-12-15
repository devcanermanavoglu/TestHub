import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Pencil, Play, Plus, Trash2 } from 'lucide-react';
import {
  Button,
  Dialog,
  DialogContent,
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from '@testhub/ui';
import type { ExecutionTarget } from '@testhub/shared-types';
import { api, ApiError, qs } from '@/lib/api';
import { useProjectCan } from '@/lib/auth';
import { ago, dateTime } from '@/lib/format';
import { useCollections, useCurrentProject, useEnvironments, useProject, useRepositories } from '@/lib/queries';
import type { ExecutionRow, Schedule, Suite } from '@/lib/types';
import { ConfirmDialog, EmptyState, ErrorState, LoadingRows, PageHeader } from '@/components/common';
import { StatusBadge } from '@/components/status';

const DEFAULT_TZ = 'Europe/Istanbul';
const PRESETS: [string, string][] = [
  ['0 9 * * *', 'Every day at 09:00'],
  ['0 9 * * 1-5', 'Weekdays at 09:00'],
  ['0 */4 * * *', 'Every 4 hours'],
  ['*/30 * * * *', 'Every 30 minutes'],
  ['0 2 * * 0', 'Sundays at 02:00'],
];
const TIMEZONES: string[] = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [DEFAULT_TZ, 'UTC'];
const errToast = (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Request failed');

function encodeTarget(t: ExecutionTarget): string {
  if (t.type === 'project') return `project:${t.only ?? 'all'}`;
  if (t.type === 'suite') return `suite:${t.suiteId}`;
  if (t.type === 'playwright') return `repo:${t.repositoryId}`;
  if (t.type === 'postman') return `col:${t.collectionId}`;
  return 'project:all';
}
function decodeTarget(v: string): ExecutionTarget {
  const [k, id] = v.split(':') as [string, string];
  if (k === 'suite') return { type: 'suite', suiteId: id };
  if (k === 'repo') return { type: 'playwright', repositoryId: id };
  if (k === 'col') return { type: 'postman', collectionId: id };
  return id === 'all' ? { type: 'project' } : { type: 'project', only: id as 'playwright' | 'postman' };
}

function ScheduleDialog({ projectId, schedule, onClose }: { projectId: string; schedule: Schedule | null; onClose: () => void }) {
  const qc = useQueryClient();
  const envs = useEnvironments(projectId);
  const repos = useRepositories(projectId);
  const cols = useCollections(projectId);
  const suites = useQuery({ queryKey: ['suites', projectId], queryFn: () => api.get<Suite[]>(`/projects/${projectId}/suites`) });
  const [name, setName] = useState(schedule?.name ?? '');
  const [target, setTarget] = useState(schedule ? encodeTarget(schedule.target as ExecutionTarget) : 'project:all');
  const [envId, setEnvId] = useState<string | null>(schedule?.environmentId ?? null);
  const [cron, setCron] = useState(schedule?.cron ?? '0 9 * * *');
  const [tz, setTz] = useState(schedule?.timezone ?? DEFAULT_TZ);
  const [overlap, setOverlap] = useState(schedule?.overlapPolicy ?? 'SKIP');
  const [active, setActive] = useState(schedule?.isActive ?? true);
  const [notifyFail, setNotifyFail] = useState(schedule?.notifyOnFailure ?? true);
  const [notifyOk, setNotifyOk] = useState(schedule?.notifyOnSuccess ?? false);
  const [browser, setBrowser] = useState(String((schedule?.config as { browser?: string })?.browser ?? 'chromium'));
  const [debounced, setDebounced] = useState({ cron, tz });
  useEffect(() => {
    const t = setTimeout(() => setDebounced({ cron, tz }), 300);
    return () => clearTimeout(t);
  }, [cron, tz]);
  const preview = useQuery({
    queryKey: ['cron-preview', debounced],
    queryFn: () => api.get<{ valid: boolean; error?: string; next: string[] }>(`/schedules/preview${qs({ cron: debounced.cron, timezone: debounced.tz })}`),
    enabled: !!debounced.cron.trim(),
  });
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name,
        target: decodeTarget(target),
        environmentId: envId,
        cron,
        timezone: tz,
        overlapPolicy: overlap,
        isActive: active,
        notifyOnFailure: notifyFail,
        notifyOnSuccess: notifyOk,
        config: { ...(schedule?.config ?? {}), browser },
      };
      return schedule ? api.patch(`/schedules/${schedule.id}`, body) : api.post('/schedules', { ...body, projectId });
    },
    onSuccess: () => {
      toast.success('Schedule saved');
      qc.invalidateQueries({ queryKey: ['schedules'] });
      onClose();
    },
    onError: errToast,
  });
  const env = envs.data?.find((e) => e.id === envId);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="lg">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>{schedule ? 'Edit schedule' : 'New schedule'}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="sch-name">Name</Label>
              <Input id="sch-name" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div className="space-y-1">
              <Label>What to run</Label>
              <Select value={target} onValueChange={setTarget}>
                <SelectTrigger aria-label="Target">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="project:all">All automations (UI + API)</SelectItem>
                  <SelectItem value="project:playwright">All Playwright tests</SelectItem>
                  <SelectItem value="project:postman">All Postman collections</SelectItem>
                  {suites.data?.map((s) => (
                    <SelectItem key={s.id} value={`suite:${s.id}`}>
                      Suite: {s.name}
                    </SelectItem>
                  ))}
                  {repos.data?.map((r) => (
                    <SelectItem key={r.id} value={`repo:${r.id}`}>
                      Repository: {r.name}
                    </SelectItem>
                  ))}
                  {cols.data?.map((c) => (
                    <SelectItem key={c.id} value={`col:${c.id}`}>
                      Collection: {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Environment</Label>
              <Select value={envId ?? 'none'} onValueChange={(v) => setEnvId(v === 'none' ? null : v)}>
                <SelectTrigger aria-label="Environment">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None</SelectItem>
                  {envs.data?.map((e) => (
                    <SelectItem key={e.id} value={e.id}>
                      {e.name}
                      {e.isProtected ? ' (protected)' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {env?.isProtected && <p className="text-xs text-warning">Scheduled runs on a protected environment are allowed only if you have the run-protected permission.</p>}
            </div>
            <div className="space-y-1">
              <Label>Browser</Label>
              <Select value={browser} onValueChange={setBrowser}>
                <SelectTrigger aria-label="Browser">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {['chromium', 'firefox', 'webkit', 'all'].map((b) => (
                    <SelectItem key={b} value={b}>
                      {b}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="sch-cron">Cron expression</Label>
              <Input id="sch-cron" className="font-mono" value={cron} onChange={(e) => setCron(e.target.value)} aria-invalid={preview.data?.valid === false} required />
              <div className="flex flex-wrap gap-1">
                {PRESETS.map(([c, l]) => (
                  <button type="button" key={c} className="rounded border border-border px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-accent" onClick={() => setCron(c)}>
                    {l}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1">
              <Label>Timezone</Label>
              <Select value={tz} onValueChange={setTz}>
                <SelectTrigger aria-label="Timezone">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  {TIMEZONES.map((t) => (
                    <SelectItem key={t} value={t}>
                      {t}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="rounded-md border border-border bg-muted/30 p-2.5 text-xs">
            {preview.data?.valid === false ? (
              <p className="text-destructive">Invalid cron: {preview.data.error}</p>
            ) : (
              <>
                <p className="mb-1 font-medium">Next runs ({tz})</p>
                <ul className="grid grid-cols-1 gap-0.5 text-muted-foreground sm:grid-cols-2">
                  {preview.data?.next.map((n) => (
                    <li key={n}>{new Date(n).toLocaleString(undefined, { timeZone: tz, dateStyle: 'medium', timeStyle: 'short' })}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label>If the previous run is still going</Label>
              <Select value={overlap} onValueChange={(v) => setOverlap(v as typeof overlap)}>
                <SelectTrigger aria-label="Overlap policy">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="SKIP">Skip this run</SelectItem>
                  <SelectItem value="QUEUE">Queue it after the previous one</SelectItem>
                  <SelectItem value="ALLOW">Run in parallel</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2 pt-5 text-sm">
              <label className="flex items-center gap-2">
                <Switch checked={active} onCheckedChange={setActive} /> Active
              </label>
              <label className="flex items-center gap-2">
                <Switch checked={notifyFail} onCheckedChange={setNotifyFail} /> Notify on failure
              </label>
              <label className="flex items-center gap-2">
                <Switch checked={notifyOk} onCheckedChange={setNotifyOk} /> Notify on success
              </label>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={save.isPending} disabled={!name.trim() || preview.data?.valid === false}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function Schedules() {
  const qc = useQueryClient();
  const { project } = useCurrentProject();
  const projectQ = useProject(project?.id);
  const can = useProjectCan(projectQ.data?.myPermissions);
  const canManage = can('schedules:manage');
  const q = useQuery({ queryKey: ['schedules', project?.id], queryFn: () => api.get<Schedule[]>(`/schedules${qs({ projectId: project?.id })}`), enabled: !!project });
  const [editing, setEditing] = useState<{ s: Schedule | null } | null>(null);
  const [deleting, setDeleting] = useState<Schedule | null>(null);
  const invalidate = () => qc.invalidateQueries({ queryKey: ['schedules'] });
  const toggle = useMutation({ mutationFn: (s: Schedule) => api.patch(`/schedules/${s.id}`, { isActive: !s.isActive }), onSuccess: invalidate, onError: errToast });
  const runNow = useMutation({
    mutationFn: (s: Schedule) => api.post<ExecutionRow | { skipped: true; reason: string }>(`/schedules/${s.id}/run`),
    onSuccess: (r) => {
      if (r && 'runNumber' in r) toast.success(`Execution #${r.runNumber} queued`);
      else toast.message('Run skipped', { description: (r as { reason?: string })?.reason });
      invalidate();
    },
    onError: errToast,
  });
  const del = useMutation({ mutationFn: (id: string) => api.delete(`/schedules/${id}`), onSuccess: invalidate, onError: errToast });

  if (!project) return <EmptyState icon={CalendarClock} title="No project selected" />;
  return (
    <div>
      <PageHeader
        title="Scheduled Tests"
        description={`Cron schedules for ${project.name} (default timezone ${DEFAULT_TZ})`}
        actions={
          canManage && (
            <Button onClick={() => setEditing({ s: null })}>
              <Plus /> New schedule
            </Button>
          )
        }
      />
      {q.isLoading ? (
        <LoadingRows />
      ) : q.error ? (
        <ErrorState error={q.error} retry={() => q.refetch()} />
      ) : !q.data?.length ? (
        <EmptyState icon={CalendarClock} title="No schedules" />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Active</TableHead>
              <TableHead>Name</TableHead>
              <TableHead>Cron</TableHead>
              <TableHead>Next run</TableHead>
              <TableHead>Last run</TableHead>
              <TableHead>Overlap</TableHead>
              <TableHead>Owner</TableHead>
              <TableHead className="w-28" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {q.data.map((s) => (
              <TableRow key={s.id}>
                <TableCell>
                  <Switch checked={s.isActive} disabled={!canManage} onCheckedChange={() => toggle.mutate(s)} aria-label={s.isActive ? `Pause ${s.name}` : `Activate ${s.name}`} />
                </TableCell>
                <TableCell className="font-medium">{s.name}</TableCell>
                <TableCell>
                  <code className="text-xs">{s.cron}</code>
                  <div className="text-[11px] text-muted-foreground">{s.timezone}</div>
                </TableCell>
                <TableCell className="text-xs">{s.isActive && s.nextRunAt ? <span title={dateTime(s.nextRunAt)}>{ago(s.nextRunAt)}</span> : <span className="text-muted-foreground">paused</span>}</TableCell>
                <TableCell>
                  {s.lastExecution ? (
                    <Link to={`/executions/${s.lastExecution.id}`} className="flex items-center gap-2 text-xs">
                      <StatusBadge status={s.lastExecution.status} /> {ago(s.lastRunAt)}
                    </Link>
                  ) : (
                    <span className="text-xs text-muted-foreground">never</span>
                  )}
                </TableCell>
                <TableCell className="text-xs">{s.overlapPolicy.toLowerCase()}</TableCell>
                <TableCell className="text-xs text-muted-foreground">{s.createdBy?.name ?? '—'}</TableCell>
                <TableCell>
                  <div className="flex justify-end gap-0.5">
                    {can('executions:run') && (
                      <Button size="icon-sm" variant="ghost" aria-label={`Run ${s.name} now`} onClick={() => runNow.mutate(s)}>
                        <Play />
                      </Button>
                    )}
                    {canManage && (
                      <>
                        <Button size="icon-sm" variant="ghost" aria-label={`Edit ${s.name}`} onClick={() => setEditing({ s })}>
                          <Pencil />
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
      {editing && <ScheduleDialog projectId={project.id} schedule={editing.s} onClose={() => setEditing(null)} />}
      <ConfirmDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)} title={`Delete schedule ${deleting?.name}?`} destructive confirmLabel="Delete" onConfirm={() => del.mutateAsync(deleting!.id)} />
    </div>
  );
}
