import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { FlaskConical, GripVertical, Play, Plus, Save, Trash2, Webhook } from 'lucide-react';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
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
  Textarea,
  toast,
} from '@testhub/ui';
import type { ExecutionTarget } from '@testhub/shared-types';
import { api, ApiError } from '@/lib/api';
import { useProjectCan } from '@/lib/auth';
import { dateTime } from '@/lib/format';
import { useCollections, useCurrentProject, useEnvironments, useProject, useRepositories } from '@/lib/queries';
import type { CollectionDetail, RepoFile, Suite, TestCase } from '@/lib/types';
import { ErrorState, LoadingRows, PageHeader } from '@/components/common';
import { RunDialog } from '@/components/run/RunDialog';
import { MethodBadge } from '@/components/status';

type LeafTarget = Extract<ExecutionTarget, { type: 'playwright' } | { type: 'postman' }>;
interface Step {
  key: string;
  label: string;
  target: LeafTarget;
  dependsOnKey: string | null;
}

const newKey = () => `tmp-${crypto.randomUUID()}`;

function StepRow({ step, index, steps, onChange, onRemove, readOnly }: { step: Step; index: number; steps: Step[]; onChange: (s: Step) => void; onRemove: () => void; readOnly: boolean }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: step.key, disabled: readOnly });
  const earlier = steps.slice(0, index);
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={`flex items-center gap-2 rounded-md border border-border bg-card px-2 py-2 ${isDragging ? 'z-10 shadow-lg ring-1 ring-primary' : ''}`}>
      {!readOnly && (
        <button className="cursor-grab text-muted-foreground active:cursor-grabbing" aria-label={`Reorder ${step.label}`} {...attributes} {...listeners}>
          <GripVertical className="size-4" />
        </button>
      )}
      <span className="w-5 text-right text-xs text-muted-foreground">{index + 1}</span>
      {step.target.type === 'playwright' ? <FlaskConical className="size-4 text-running" aria-label="UI step" /> : <Webhook className="size-4 text-primary" aria-label="API step" />}
      <Input className="h-7 flex-1" value={step.label} onChange={(e) => onChange({ ...step, label: e.target.value })} disabled={readOnly} aria-label="Step label" />
      <Select value={step.dependsOnKey ?? 'none'} onValueChange={(v) => onChange({ ...step, dependsOnKey: v === 'none' ? null : v })} disabled={readOnly}>
        <SelectTrigger className="h-7 w-52" aria-label="Depends on">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="none">No dependency</SelectItem>
          {earlier.map((s, i) => (
            <SelectItem key={s.key} value={s.key}>
              After {i + 1}. {s.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {!readOnly && (
        <Button size="icon-sm" variant="ghost" onClick={onRemove} aria-label={`Remove ${step.label}`}>
          <Trash2 />
        </Button>
      )}
    </li>
  );
}

function AddStep({ projectId, onAdd, onClose }: { projectId: string; onAdd: (s: Step) => void; onClose: () => void }) {
  const [kind, setKind] = useState<'playwright' | 'postman'>('playwright');
  const repos = useRepositories(projectId);
  const cols = useCollections(projectId);
  const [repoId, setRepoId] = useState('');
  const [scope, setScope] = useState<'all' | 'files' | 'folder' | 'tag'>('all');
  const [fileIds, setFileIds] = useState<Set<string>>(new Set());
  const [folder, setFolder] = useState('');
  const [tag, setTag] = useState('');
  const [colId, setColId] = useState('');
  const [itemIds, setItemIds] = useState<Set<string>>(new Set());
  const tree = useQuery({ queryKey: ['tree', repoId], queryFn: () => api.get<{ files: RepoFile[]; testCases: TestCase[] }>(`/repositories/${repoId}/tree`), enabled: !!repoId });
  const col = useQuery({ queryKey: ['collection', colId], queryFn: () => api.get<CollectionDetail>(`/collections/${colId}`), enabled: !!colId });
  const tags = [...new Set(tree.data?.testCases.flatMap((t) => t.tags) ?? [])];

  const build = (): Step | null => {
    if (kind === 'playwright') {
      const repo = repos.data?.find((r) => r.id === repoId);
      if (!repo) return null;
      const t: LeafTarget = { type: 'playwright', repositoryId: repo.id };
      let label = `UI · ${repo.name}`;
      if (scope === 'files' && fileIds.size) {
        t.fileIds = [...fileIds];
        const names = tree.data!.files.filter((f) => fileIds.has(f.id)).map((f) => f.path.split('/').pop());
        label = `UI · ${names.slice(0, 2).join(', ')}${names.length > 2 ? ` +${names.length - 2}` : ''}`;
      } else if (scope === 'folder' && folder) {
        t.folder = folder;
        label = `UI · ${folder}/`;
      } else if (scope === 'tag' && tag) {
        t.tag = tag;
        label = `UI · ${tag}`;
      } else if (scope !== 'all') return null;
      return { key: newKey(), label, target: t, dependsOnKey: null };
    }
    const c = cols.data?.find((x) => x.id === colId);
    if (!c) return null;
    const ids = [...itemIds];
    const names = col.data?.items.filter((i) => itemIds.has(i.itemId)).map((i) => i.name) ?? [];
    return { key: newKey(), label: ids.length ? `API · ${names.slice(0, 2).join(', ')}${names.length > 2 ? ` +${names.length - 2}` : ''}` : `API · ${c.name}`, target: { type: 'postman', collectionId: c.id, ...(ids.length ? { itemIds: ids } : {}) }, dependsOnKey: null };
  };
  const step = build();
  const toggle = (set: Set<string>, id: string, on: boolean) => {
    const n = new Set(set);
    if (on) n.add(id);
    else n.delete(id);
    return n;
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>Add step</DialogTitle>
        </DialogHeader>
        <div className="flex gap-2">
          <Button variant={kind === 'playwright' ? 'default' : 'outline'} size="sm" onClick={() => setKind('playwright')}>
            <FlaskConical /> UI (Playwright)
          </Button>
          <Button variant={kind === 'postman' ? 'default' : 'outline'} size="sm" onClick={() => setKind('postman')}>
            <Webhook /> API (Postman)
          </Button>
        </div>
        {kind === 'playwright' ? (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>Repository</Label>
                <Select value={repoId} onValueChange={(v) => (setRepoId(v), setFileIds(new Set()))}>
                  <SelectTrigger aria-label="Repository">
                    <SelectValue placeholder="Choose…" />
                  </SelectTrigger>
                  <SelectContent>
                    {repos.data?.map((r) => (
                      <SelectItem key={r.id} value={r.id}>
                        {r.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Scope</Label>
                <Select value={scope} onValueChange={(v) => setScope(v as typeof scope)}>
                  <SelectTrigger aria-label="Scope">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All tests</SelectItem>
                    <SelectItem value="files">Selected files</SelectItem>
                    <SelectItem value="folder">Folder</SelectItem>
                    <SelectItem value="tag">Tag</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            {repoId && scope === 'files' && (
              <ul className="max-h-60 overflow-y-auto rounded-md border border-border p-1">
                {tree.data?.files
                  .filter((f) => f.isTest)
                  .map((f) => (
                    <li key={f.id}>
                      <label className="flex items-center gap-2 px-2 py-1 font-mono text-xs hover:bg-accent">
                        <Checkbox checked={fileIds.has(f.id)} onCheckedChange={(v) => setFileIds((s) => toggle(s, f.id, v === true))} /> {f.path}
                      </label>
                    </li>
                  ))}
              </ul>
            )}
            {repoId && scope === 'folder' && (
              <Select value={folder} onValueChange={setFolder}>
                <SelectTrigger aria-label="Folder">
                  <SelectValue placeholder="Choose a folder" />
                </SelectTrigger>
                <SelectContent>
                  {tree.data?.files
                    .filter((f) => f.isDirectory)
                    .map((f) => (
                      <SelectItem key={f.id} value={f.path}>
                        {f.path}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            )}
            {repoId && scope === 'tag' && (
              <Select value={tag} onValueChange={setTag}>
                <SelectTrigger aria-label="Tag">
                  <SelectValue placeholder={tags.length ? 'Choose a tag' : 'No tags found'} />
                </SelectTrigger>
                <SelectContent>
                  {tags.map((t) => (
                    <SelectItem key={t} value={t}>
                      {t}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1">
              <Label>Collection</Label>
              <Select value={colId} onValueChange={(v) => (setColId(v), setItemIds(new Set()))}>
                <SelectTrigger aria-label="Collection">
                  <SelectValue placeholder="Choose…" />
                </SelectTrigger>
                <SelectContent>
                  {cols.data?.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {col.data && (
              <>
                <p className="text-xs text-muted-foreground">Leave everything unchecked to run the whole collection.</p>
                <ul className="max-h-60 overflow-y-auto rounded-md border border-border p-1">
                  {col.data.items.map((i) => (
                    <li key={i.itemId}>
                      <label className="flex items-center gap-2 px-2 py-1 text-xs hover:bg-accent" style={{ paddingLeft: i.folderPath.length * 14 + 8 }}>
                        <Checkbox checked={itemIds.has(i.itemId)} onCheckedChange={(v) => setItemIds((s) => toggle(s, i.itemId, v === true))} />
                        {i.isFolder ? <span className="font-medium">{i.name}/</span> : (
                          <>
                            <MethodBadge method={i.method} /> {i.name}
                          </>
                        )}
                      </label>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!step} onClick={() => step && (onAdd(step), onClose())}>
            <Plus /> Add step
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function SuiteEditor() {
  const { id } = useParams<{ id: string }>();
  const isNew = id === 'new';
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { project: current } = useCurrentProject();
  const suite = useQuery({ queryKey: ['suite', id], queryFn: () => api.get<Suite>(`/suites/${id}`), enabled: !isNew });
  const projectId = isNew ? current?.id : suite.data?.projectId;
  const projectQ = useProject(projectId);
  const can = useProjectCan(projectQ.data?.myPermissions);
  const readOnly = !can('suites:manage');
  const envs = useEnvironments(projectId);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [mode, setMode] = useState<'SEQUENTIAL' | 'PARALLEL'>('SEQUENTIAL');
  const [stopOnFailure, setStop] = useState(false);
  const [retryFailed, setRetry] = useState(0);
  const [environmentId, setEnv] = useState<string | null>(null);
  const [tags, setTags] = useState('');
  const [steps, setSteps] = useState<Step[]>([]);
  const [adding, setAdding] = useState(false);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    const s = suite.data;
    if (!s) return;
    setName(s.name);
    setDescription(s.description ?? '');
    setMode(s.mode);
    setStop(s.stopOnFailure);
    setRetry(s.retryFailed);
    setEnv(s.environmentId);
    setTags(s.tags.map((t) => t.name).join(', '));
    setSteps((s.items ?? []).map((i) => ({ key: i.id, label: i.label, target: i.target as LeafTarget, dependsOnKey: i.dependsOnId })));
  }, [suite.data]);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    setSteps((list) => {
      const moved = arrayMove(list, list.findIndex((s) => s.key === e.active.id), list.findIndex((s) => s.key === e.over!.id));
      // A step can only depend on an earlier one: drop dependencies that now point forward.
      return moved.map((s, i) => (s.dependsOnKey && !moved.slice(0, i).some((p) => p.key === s.dependsOnKey) ? { ...s, dependsOnKey: null } : s));
    });
  };

  const save = useMutation({
    mutationFn: () => {
      const body = {
        name,
        description,
        mode,
        stopOnFailure,
        retryFailed,
        environmentId,
        tags: tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        items: steps.map((s) => ({ key: s.key, label: s.label, target: s.target, dependsOnKey: s.dependsOnKey })),
      };
      return isNew ? api.post<Suite>('/suites', { ...body, projectId }) : api.put<Suite>(`/suites/${id}`, body);
    },
    onSuccess: (s) => {
      toast.success(isNew ? 'Suite created' : `Saved as version ${s.version}`);
      qc.invalidateQueries({ queryKey: ['suites', projectId] });
      qc.invalidateQueries({ queryKey: ['suite', s.id] });
      if (isNew) navigate(`/suites/${s.id}`, { replace: true });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Save failed'),
  });

  if (!isNew && suite.isLoading) return <LoadingRows />;
  if (!isNew && (suite.error || !suite.data)) return <ErrorState error={suite.error} retry={() => suite.refetch()} />;
  if (!projectId) return <ErrorState error={new Error('Select a project first')} />;

  return (
    <div>
      <PageHeader
        title={isNew ? 'New suite' : name || 'Suite'}
        description={!isNew && suite.data ? `Version ${suite.data.version}` : undefined}
        actions={
          <>
            {!isNew && can('executions:run') && (
              <Button variant="outline" onClick={() => setRunning(true)}>
                <Play /> Run
              </Button>
            )}
            {!readOnly && (
              <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!name.trim() || !steps.length}>
                <Save /> Save
              </Button>
            )}
          </>
        }
      />
      <div className="grid gap-4 p-6 lg:grid-cols-[1fr_320px]">
        <Card className="flex flex-col">
          <CardHeader>
            <CardTitle>Steps</CardTitle>
            {!readOnly && (
              <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
                <Plus /> Add step
              </Button>
            )}
          </CardHeader>
          <CardContent>
            {!steps.length ? (
              <p className="py-8 text-center text-sm text-muted-foreground">Add UI and API steps. Drag to reorder.</p>
            ) : (
              <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
                <SortableContext items={steps.map((s) => s.key)} strategy={verticalListSortingStrategy}>
                  <ol className="space-y-1.5">
                    {steps.map((s, i) => (
                      <StepRow
                        key={s.key}
                        step={s}
                        index={i}
                        steps={steps}
                        readOnly={readOnly}
                        onChange={(n) => setSteps((list) => list.map((x) => (x.key === s.key ? n : x)))}
                        onRemove={() => setSteps((list) => list.filter((x) => x.key !== s.key).map((x) => (x.dependsOnKey === s.key ? { ...x, dependsOnKey: null } : x)))}
                      />
                    ))}
                  </ol>
                </SortableContext>
              </DndContext>
            )}
          </CardContent>
          <p className="mt-auto border-t border-border px-4 py-3 text-xs text-muted-foreground">
            {mode === 'SEQUENTIAL' ? 'Steps run one after another in this order.' : 'Steps without dependencies run in parallel; a step with a dependency waits for it.'}
            {stopOnFailure && ' Remaining steps are skipped after the first failure.'}
          </p>
        </Card>
        <Card>
          <CardContent className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="s-name">Name</Label>
              <Input id="s-name" value={name} onChange={(e) => setName(e.target.value)} disabled={readOnly} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="s-desc">Description</Label>
              <Textarea id="s-desc" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} disabled={readOnly} />
            </div>
            <div className="space-y-1">
              <Label>Execution mode</Label>
              <Select value={mode} onValueChange={(v) => setMode(v as typeof mode)} disabled={readOnly}>
                <SelectTrigger aria-label="Execution mode">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="SEQUENTIAL">Sequential</SelectItem>
                  <SelectItem value="PARALLEL">Parallel</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Default environment</Label>
              <Select value={environmentId ?? 'none'} onValueChange={(v) => setEnv(v === 'none' ? null : v)} disabled={readOnly}>
                <SelectTrigger aria-label="Default environment">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Choose at run time</SelectItem>
                  {envs.data?.map((e) => (
                    <SelectItem key={e.id} value={e.id}>
                      {e.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={stopOnFailure} onCheckedChange={setStop} disabled={readOnly} /> Stop on failure
            </label>
            <div className="space-y-1">
              <Label htmlFor="s-retry">Retry failed steps</Label>
              <Input id="s-retry" type="number" min={0} max={3} value={retryFailed} onChange={(e) => setRetry(Math.max(0, Math.min(3, Number(e.target.value) || 0)))} disabled={readOnly} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="s-tags">Tags</Label>
              <Input id="s-tags" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="smoke, nightly" disabled={readOnly} />
            </div>
            {!!suite.data?.versions?.length && (
              <div className="space-y-1 pt-2">
                <Label>Version history</Label>
                <ul className="space-y-0.5 text-xs text-muted-foreground">
                  {suite.data.versions.map((v) => (
                    <li key={v.id}>
                      v{v.version} · {dateTime(v.createdAt)}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
      {adding && <AddStep projectId={projectId} onClose={() => setAdding(false)} onAdd={(s) => setSteps((l) => [...l, s])} />}
      {running && suite.data && <RunDialog open onOpenChange={setRunning} projectId={projectId} target={{ type: 'suite', suiteId: suite.data.id }} title={`Suite: ${suite.data.name}`} defaultEnvironmentId={suite.data.environmentId} />}
    </div>
  );
}
