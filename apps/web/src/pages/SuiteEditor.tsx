import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ChevronDown,
  ChevronRight,
  FlaskConical,
  GripVertical,
  Play,
  Plus,
  Save,
  Trash2,
  Webhook,
  X,
} from 'lucide-react';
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
  cn,
} from '@testhub/ui';
import type { ExecutionTarget } from '@testhub/shared-types';
import { api, ApiError } from '@/lib/api';
import { useProjectCan } from '@/lib/auth';
import { dateTime } from '@/lib/format';
import {
  useCollections,
  useCurrentProject,
  useEnvironments,
  useProject,
  useRepositories,
} from '@/lib/queries';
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

/** What a step runs: the requests / files it includes, each removable, plus a picker to add more. */
function StepContents({
  step,
  onChange,
  readOnly,
}: {
  step: Step;
  onChange: (s: Step) => void;
  readOnly: boolean;
}) {
  const t = step.target;
  const col = useQuery({
    queryKey: ['collection', t.type === 'postman' ? t.collectionId : null],
    queryFn: () =>
      api.get<CollectionDetail>(
        `/collections/${(t as Extract<LeafTarget, { type: 'postman' }>).collectionId}`,
      ),
    enabled: t.type === 'postman',
  });
  const tree = useQuery({
    queryKey: ['tree', t.type === 'playwright' ? t.repositoryId : null],
    queryFn: () =>
      api.get<{ files: RepoFile[]; testCases: TestCase[] }>(
        `/repositories/${(t as Extract<LeafTarget, { type: 'playwright' }>).repositoryId}/tree`,
      ),
    enabled: t.type === 'playwright' && !!t.fileIds?.length,
  });
  const [adding, setAdding] = useState(false);
  const row = 'flex items-center gap-2 rounded px-2 py-1 text-xs hover:bg-accent';
  const removeBtn = (name: string, onClick: () => void) =>
    !readOnly && (
      <button
        type="button"
        className="ml-auto text-muted-foreground hover:text-destructive"
        aria-label={`Remove ${name}`}
        onClick={onClick}
      >
        <X className="size-3.5" />
      </button>
    );

  if (t.type === 'playwright') {
    if (!t.fileIds?.length)
      return (
        <p className="px-2 py-1 text-xs text-muted-foreground">
          {t.folder
            ? `All tests in ${t.folder}/`
            : t.tag
              ? `All tests tagged ${t.tag}`
              : 'All tests in the repository'}
        </p>
      );
    const files = tree.data?.files.filter((f) => t.fileIds!.includes(f.id)) ?? [];
    return (
      <ul>
        {files.map((f) => (
          <li key={f.id} className={row}>
            <span className="font-mono">{f.path}</span>
            {removeBtn(f.path, () =>
              onChange({ ...step, target: { ...t, fileIds: t.fileIds!.filter((x) => x !== f.id) } }),
            )}
          </li>
        ))}
        {t.fileIds.length === 1 && !readOnly && (
          <li className="px-2 text-[11px] text-muted-foreground">
            Removing the last file makes the step run every test.
          </li>
        )}
      </ul>
    );
  }

  if (col.isLoading) return <p className="px-2 py-1 text-xs text-muted-foreground">Loading…</p>;
  const all = col.data?.items ?? [];
  const requests = all.filter((i) => !i.isFolder);
  const whole = !t.itemIds?.length;
  const included = whole ? requests : all.filter((i) => t.itemIds!.includes(i.itemId));
  const setIds = (ids: string[]) =>
    onChange({ ...step, target: { ...t, itemIds: ids.length && ids.length < all.length ? ids : undefined } });
  const others = all.filter((i) => !i.isFolder && !included.some((x) => x.itemId === i.itemId));
  return (
    <div className="space-y-1">
      <p className="px-2 text-[11px] text-muted-foreground">
        {whole
          ? `Whole collection: ${requests.length} requests`
          : `${included.length} of ${requests.length} requests`}
      </p>
      <ul>
        {included.map((i) => (
          <li key={i.itemId} className={row}>
            {i.isFolder ? (
              <span className="font-medium">{i.name}/</span>
            ) : (
              <>
                <MethodBadge method={i.method} /> <span>{i.name}</span>
              </>
            )}
            {included.length > 1 &&
              removeBtn(i.name, () =>
                setIds((whole ? requests.map((x) => x.itemId) : t.itemIds!).filter((x) => x !== i.itemId)),
              )}
          </li>
        ))}
      </ul>
      {!readOnly && others.length > 0 && (
        <div className="px-2">
          <button
            type="button"
            className="text-xs text-primary hover:underline"
            onClick={() => setAdding((a) => !a)}
          >
            {adding ? 'Done' : `+ Add requests (${others.length} more)`}
          </button>
          {adding && (
            <ul className="mt-1 max-h-48 overflow-y-auto rounded border border-border p-1">
              {others.map((i) => (
                <li key={i.itemId}>
                  <label className={row}>
                    <Checkbox
                      checked={false}
                      onCheckedChange={() => setIds([...(t.itemIds ?? []), i.itemId])}
                    />
                    <MethodBadge method={i.method} /> {i.name}
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function StepRow({
  step,
  index,
  steps,
  onChange,
  onRemove,
  readOnly,
}: {
  step: Step;
  index: number;
  steps: Step[];
  onChange: (s: Step) => void;
  onRemove: () => void;
  readOnly: boolean;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: step.key,
    disabled: readOnly,
  });
  const earlier = steps.slice(0, index);
  const [open, setOpen] = useState(false);
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`rounded-md border border-border bg-card px-2 py-2 ${isDragging ? 'z-10 shadow-lg ring-1 ring-primary' : ''}`}
    >
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="text-muted-foreground"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-label={open ? 'Hide contents' : 'Show contents'}
        >
          {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
        </button>
        {!readOnly && (
          <button
            className="cursor-grab text-muted-foreground active:cursor-grabbing"
            aria-label={`Reorder ${step.label}`}
            {...attributes}
            {...listeners}
          >
            <GripVertical className="size-4" />
          </button>
        )}
        <span className="w-5 text-right text-xs text-muted-foreground">{index + 1}</span>
        {step.target.type === 'playwright' ? (
          <FlaskConical className="size-4 text-running" aria-label="UI step" />
        ) : (
          <Webhook className="size-4 text-primary" aria-label="API step" />
        )}
        <Input
          className="h-7 flex-1"
          value={step.label}
          onChange={(e) => onChange({ ...step, label: e.target.value })}
          disabled={readOnly}
          aria-label="Step label"
        />
        <Select
          value={step.dependsOnKey ?? 'none'}
          onValueChange={(v) => onChange({ ...step, dependsOnKey: v === 'none' ? null : v })}
          disabled={readOnly}
        >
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
      </div>
      {open && (
        <div className="ml-12 mt-2 border-l border-border pl-2">
          <StepContents step={step} onChange={onChange} readOnly={readOnly} />
        </div>
      )}
    </li>
  );
}

/**
 * Click-and-drag selection over a checkbox list. Pressing a row sets it (checked ↔ unchecked); dragging applies
 * that value to every row between the pressed row and the one under the pointer, so moving back shrinks the
 * range and restores the rows it leaves. Keyboard toggling is unchanged.
 */
function useDragSelect(ids: string[], selected: Set<string>, setSelected: (s: Set<string>) => void) {
  const drag = useRef<{ anchor: number; on: boolean; base: Set<string> } | null>(null);
  useEffect(() => {
    const stop = () => (drag.current = null);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    return () => {
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
  }, []);
  const paintTo = (index: number) => {
    const d = drag.current;
    if (!d) return;
    const n = new Set(d.base);
    for (let k = Math.min(d.anchor, index); k <= Math.max(d.anchor, index); k++) {
      if (d.on) n.add(ids[k]!);
      else n.delete(ids[k]!);
    }
    setSelected(n);
  };
  return (id: string) => ({
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault(); // no text selection while painting
      const anchor = ids.indexOf(id);
      drag.current = { anchor, on: !selected.has(id), base: new Set(selected) };
      paintTo(anchor);
    },
    onPointerEnter: () => paintTo(ids.indexOf(id)),
    // The pointerdown already toggled: stop the mouse click from toggling back (keyboard clicks have detail 0).
    onClickCapture: (e: React.MouseEvent) => {
      if (e.detail > 0) e.preventDefault();
    },
  });
}

function AddStep({
  projectId,
  onAdd,
  onClose,
}: {
  projectId: string;
  onAdd: (s: Step) => void;
  onClose: () => void;
}) {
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
  const tree = useQuery({
    queryKey: ['tree', repoId],
    queryFn: () => api.get<{ files: RepoFile[]; testCases: TestCase[] }>(`/repositories/${repoId}/tree`),
    enabled: !!repoId,
  });
  const col = useQuery({
    queryKey: ['collection', colId],
    queryFn: () => api.get<CollectionDetail>(`/collections/${colId}`),
    enabled: !!colId,
  });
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
    return {
      key: newKey(),
      label: ids.length
        ? `API · ${names.slice(0, 2).join(', ')}${names.length > 2 ? ` +${names.length - 2}` : ''}`
        : `API · ${c.name}`,
      target: { type: 'postman', collectionId: c.id, ...(ids.length ? { itemIds: ids } : {}) },
      dependsOnKey: null,
    };
  };
  const step = build();
  const dragFile = useDragSelect(
    tree.data?.files.filter((f) => f.isTest).map((f) => f.id) ?? [],
    fileIds,
    setFileIds,
  );
  const dragItem = useDragSelect(col.data?.items.map((i) => i.itemId) ?? [], itemIds, setItemIds);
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
          <Button
            variant={kind === 'playwright' ? 'default' : 'outline'}
            size="sm"
            onClick={() => setKind('playwright')}
          >
            <FlaskConical /> UI (Playwright)
          </Button>
          <Button
            variant={kind === 'postman' ? 'default' : 'outline'}
            size="sm"
            onClick={() => setKind('postman')}
          >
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
                      <label
                        className="flex cursor-pointer select-none items-center gap-2 px-2 py-1 font-mono text-xs hover:bg-accent"
                        {...dragFile(f.id)}
                      >
                        <Checkbox
                          checked={fileIds.has(f.id)}
                          onCheckedChange={(v) => setFileIds((s) => toggle(s, f.id, v === true))}
                        />{' '}
                        {f.path}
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
                <p className="text-xs text-muted-foreground">
                  Leave everything unchecked to run the whole collection. Tip: press and drag over rows to
                  select several.
                </p>
                <ul className="max-h-60 overflow-y-auto rounded-md border border-border p-1">
                  {col.data.items.map((i) => (
                    <li key={i.itemId}>
                      <label
                        className="flex cursor-pointer select-none items-center gap-2 px-2 py-1 text-xs hover:bg-accent"
                        style={{ paddingLeft: i.folderPath.length * 14 + 8 }}
                        {...dragItem(i.itemId)}
                      >
                        <Checkbox
                          checked={itemIds.has(i.itemId)}
                          onCheckedChange={(v) => setItemIds((s) => toggle(s, i.itemId, v === true))}
                        />
                        {i.isFolder ? (
                          <span className="font-medium">{i.name}/</span>
                        ) : (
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
  const suite = useQuery({
    queryKey: ['suite', id],
    queryFn: () => api.get<Suite>(`/suites/${id}`),
    enabled: !isNew,
  });
  const projectId = isNew ? current?.id : suite.data?.projectId;
  const projectQ = useProject(projectId);
  const can = useProjectCan(projectQ.data?.myPermissions);
  const readOnly = !can('suites:manage');
  const envs = useEnvironments(projectId);

  const [name, setName] = useState('');
  const [tried, setTried] = useState(false);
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
    setSteps(
      (s.items ?? []).map((i) => ({
        key: i.id,
        label: i.label,
        target: i.target as LeafTarget,
        dependsOnKey: i.dependsOnId,
      })),
    );
  }, [suite.data]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    setSteps((list) => {
      const moved = arrayMove(
        list,
        list.findIndex((s) => s.key === e.active.id),
        list.findIndex((s) => s.key === e.over!.id),
      );
      // A step can only depend on an earlier one: drop dependencies that now point forward.
      return moved.map((s, i) =>
        s.dependsOnKey && !moved.slice(0, i).some((p) => p.key === s.dependsOnKey)
          ? { ...s, dependsOnKey: null }
          : s,
      );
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
        items: steps.map((s) => ({
          key: s.key,
          label: s.label,
          target: s.target,
          dependsOnKey: s.dependsOnKey,
        })),
      };
      return isNew
        ? api.post<Suite>('/suites', { ...body, projectId })
        : api.put<Suite>(`/suites/${id}`, body);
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
  if (!isNew && (suite.error || !suite.data))
    return <ErrorState error={suite.error} retry={() => suite.refetch()} />;
  if (!projectId) return <ErrorState error={new Error('Select a project first')} />;

  // Save stays clickable: a click with missing fields shows what is missing instead of doing nothing.
  const missing = [!name.trim() && 'a name', !steps.length && 'at least one step'].filter(
    Boolean,
  ) as string[];
  const showErrors = tried && missing.length > 0;
  const trySave = () => {
    if (missing.length) {
      setTried(true);
      toast.error(`Add ${missing.join(' and ')} to save the suite`);
      if (!name.trim()) document.getElementById('s-name')?.focus();
      return;
    }
    save.mutate();
  };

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
              <>
                {missing.length > 0 && (
                  <span className="text-xs text-muted-foreground">Required: {missing.join(', ')}</span>
                )}
                <Button onClick={trySave} loading={save.isPending}>
                  <Save /> Save
                </Button>
              </>
            )}
          </>
        }
      />
      <div className="grid gap-4 p-6 lg:grid-cols-[1fr_320px]">
        <Card className={cn('flex flex-col', showErrors && !steps.length && 'border-destructive')}>
          <CardHeader>
            <CardTitle>
              Steps{' '}
              <span className="text-destructive" aria-hidden>
                *
              </span>
              {steps.length > 0 && (
                <span className="ml-2 text-xs font-normal text-muted-foreground">{steps.length}</span>
              )}
            </CardTitle>
            {!readOnly && (
              <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
                <Plus /> Add step
              </Button>
            )}
          </CardHeader>
          <CardContent className={cn(!steps.length && 'flex flex-1 flex-col')}>
            {!steps.length ? (
              <div className="flex min-h-60 flex-1 flex-col items-center justify-center gap-3 rounded-md border border-dashed border-border py-10 text-center">
                <div className="flex gap-2 text-muted-foreground">
                  <FlaskConical className="size-6" />
                  <Webhook className="size-6" />
                </div>
                <div>
                  <p className="text-sm font-medium">No steps yet</p>
                  <p className="text-sm text-muted-foreground">
                    A suite needs at least one step: a Playwright test (UI) or a Postman collection (API).
                    Drag steps to reorder them.
                  </p>
                </div>
                {!readOnly && (
                  <Button onClick={() => setAdding(true)}>
                    <Plus /> Add first step
                  </Button>
                )}
                {showErrors && <p className="text-xs text-destructive">Add at least one step to save.</p>}
              </div>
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
                        onRemove={() =>
                          setSteps((list) =>
                            list
                              .filter((x) => x.key !== s.key)
                              .map((x) => (x.dependsOnKey === s.key ? { ...x, dependsOnKey: null } : x)),
                          )
                        }
                      />
                    ))}
                  </ol>
                </SortableContext>
              </DndContext>
            )}
          </CardContent>
          <p className="mt-auto border-t border-border px-4 py-3 text-xs text-muted-foreground">
            {mode === 'SEQUENTIAL'
              ? 'Steps run one after another in this order.'
              : 'Steps without dependencies run in parallel; a step with a dependency waits for it.'}
            {stopOnFailure && ' Remaining steps are skipped after the first failure.'}
          </p>
        </Card>
        <Card>
          <CardContent className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="s-name">
                Name{' '}
                <span className="text-destructive" aria-hidden>
                  *
                </span>
              </Label>
              <Input
                id="s-name"
                value={name}
                maxLength={100}
                placeholder="e.g. Checkout smoke"
                required
                aria-invalid={showErrors && !name.trim()}
                aria-describedby="s-name-help"
                className={cn(showErrors && !name.trim() && 'border-destructive')}
                onChange={(e) => setName(e.target.value)}
                disabled={readOnly}
              />
              <p
                id="s-name-help"
                className={cn(
                  'flex justify-between text-xs',
                  showErrors && !name.trim() ? 'text-destructive' : 'text-muted-foreground',
                )}
              >
                <span>
                  {showErrors && !name.trim()
                    ? 'Name is required.'
                    : 'Required. Shown in run history and reports.'}
                </span>
                <span>{name.length}/100</span>
              </p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="s-desc">
                Description <span className="font-normal text-muted-foreground">(optional)</span>
              </Label>
              <Textarea
                id="s-desc"
                rows={3}
                maxLength={1000}
                placeholder="What does this suite cover?"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                disabled={readOnly}
              />
              <p className="text-right text-xs text-muted-foreground">{description.length}/1000</p>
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
              <p className="text-xs text-muted-foreground">
                {mode === 'SEQUENTIAL'
                  ? 'Steps run one by one, top to bottom.'
                  : 'Independent steps run at the same time; set "depends on" on a step to make it wait.'}
              </p>
            </div>
            <div className="space-y-1">
              <Label>Default environment</Label>
              <Select
                value={environmentId ?? 'none'}
                onValueChange={(v) => setEnv(v === 'none' ? null : v)}
                disabled={readOnly}
              >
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
              <p className="text-xs text-muted-foreground">
                Optional. Pre-selected when you run the suite and used by schedules.
              </p>
            </div>
            <div className="space-y-1">
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={stopOnFailure} onCheckedChange={setStop} disabled={readOnly} /> Stop on
                failure
              </label>
              <p className="text-xs text-muted-foreground">
                {stopOnFailure
                  ? 'After the first failed step, the rest are skipped.'
                  : 'All steps run even if one fails.'}
              </p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="s-retry">Retry failed steps</Label>
              <Input
                id="s-retry"
                type="number"
                min={0}
                max={3}
                value={retryFailed}
                onChange={(e) => setRetry(Math.max(0, Math.min(3, Number(e.target.value) || 0)))}
                disabled={readOnly}
              />
              <p className="text-xs text-muted-foreground">
                0–3. A failed step is run again up to this many times.
              </p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="s-tags">Tags</Label>
              <Input
                id="s-tags"
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                placeholder="smoke, nightly"
                disabled={readOnly}
              />
              <p className="text-xs text-muted-foreground">
                Optional, comma-separated. Shown in the suite list.
              </p>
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
      {adding && (
        <AddStep
          projectId={projectId}
          onClose={() => setAdding(false)}
          onAdd={(s) => setSteps((l) => [...l, s])}
        />
      )}
      {running && suite.data && (
        <RunDialog
          open
          onOpenChange={setRunning}
          projectId={projectId}
          target={{ type: 'suite', suiteId: suite.data.id }}
          title={`Suite: ${suite.data.name}`}
          defaultEnvironmentId={suite.data.environmentId}
        />
      )}
    </div>
  );
}
