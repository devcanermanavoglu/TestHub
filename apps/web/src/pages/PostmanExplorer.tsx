import '@/lib/monaco';
import { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Editor from '@monaco-editor/react';
import { ChevronDown, ChevronRight, Download, FileSpreadsheet, Folder, Link2, Play, Search, Trash2, Upload, Webhook, X } from 'lucide-react';
import {
  Badge,
  Button,
  Checkbox,
  cn,
  Input,
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  toast,
  Tooltip,
} from '@testhub/ui';
import type { ExecutionTarget, PmItem as PmJsonItem, PmRequest } from '@testhub/shared-types';
import { api, ApiError, download } from '@/lib/api';
import { useProjectCan } from '@/lib/auth';
import { bytes, dateTime } from '@/lib/format';
import { useCollections, useCurrentProject, useProject } from '@/lib/queries';
import type { CollectionDetail, PmItem } from '@/lib/types';
import { useUi } from '@/stores/ui';
import { ConfirmDialog, EmptyState, ErrorState, LoadingRows } from '@/components/common';
import { RunDialog } from '@/components/run/RunDialog';
import { MethodBadge, StatusIcon } from '@/components/status';

const errToast = (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Request failed');

function scriptText(item: PmJsonItem, listen: string) {
  const ev = item.event?.find((e) => e.listen === listen);
  const exec = ev?.script?.exec;
  return Array.isArray(exec) ? exec.join('\n') : (exec ?? '');
}

function RequestDetail({ collectionId, item, theme }: { collectionId: string; item: PmItem; theme: string }) {
  const q = useQuery({ queryKey: ['pm-item', collectionId, item.itemId], queryFn: () => api.get<PmJsonItem>(`/collections/${collectionId}/items/${encodeURIComponent(item.itemId)}`) });
  if (q.isLoading) return <LoadingRows rows={6} />;
  if (q.error || !q.data) return <ErrorState error={q.error} />;
  const req = (typeof q.data.request === 'object' ? q.data.request : { url: q.data.request }) as PmRequest | undefined;
  const url = typeof req?.url === 'string' ? req.url : (req?.url?.raw ?? item.url ?? '');
  const pre = scriptText(q.data, 'prerequest');
  const test = scriptText(q.data, 'test');
  const body = req?.body?.raw ?? (req?.body ? JSON.stringify(req.body, null, 2) : '');
  const editorOpts = { readOnly: true, minimap: { enabled: false }, fontSize: 12, fontFamily: 'JetBrains Mono, monospace', scrollBeyondLastLine: false, lineNumbers: 'off' as const };

  return (
    <div className="flex h-full flex-col">
      <div className="space-y-2 border-b border-border p-3">
        <div className="text-xs text-muted-foreground">{item.folderPath.join(' / ') || 'Collection root'}</div>
        <h2 className="font-medium">{item.name}</h2>
        <div className="flex items-center gap-2 rounded-md border border-border bg-muted/40 px-2 py-1.5 font-mono text-xs">
          <MethodBadge method={req?.method ?? item.method} />
          <span className="break-all">{url}</span>
        </div>
        {(!!item.usesVariables.length || !!item.setsVariables.length) && (
          <div className="flex flex-wrap gap-1 text-[11px]">
            {item.setsVariables.map((v) => (
              <Badge key={`s${v}`} variant="success" title="Set by this request's scripts">
                sets {v}
              </Badge>
            ))}
            {item.usesVariables.map((v) => (
              <Badge key={`u${v}`} variant="outline" title="Used by this request">
                {`{{${v}}}`}
              </Badge>
            ))}
          </div>
        )}
      </div>
      <Tabs defaultValue="headers" className="flex min-h-0 flex-1 flex-col">
        <TabsList className="px-3">
          <TabsTrigger value="headers">Headers ({req?.header?.length ?? 0})</TabsTrigger>
          <TabsTrigger value="body">Body</TabsTrigger>
          <TabsTrigger value="pre">Pre-request{pre ? ' •' : ''}</TabsTrigger>
          <TabsTrigger value="tests">Tests{test ? ' •' : ''}</TabsTrigger>
        </TabsList>
        <TabsContent value="headers" className="min-h-0 flex-1 overflow-y-auto">
          <table className="w-full text-xs">
            <tbody>
              {req?.header?.map((h, i) => (
                <tr key={i} className="border-b border-border">
                  <td className="w-1/3 px-3 py-1.5 font-mono text-muted-foreground">{h.key}</td>
                  <td className="break-all px-3 py-1.5 font-mono">{h.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!req?.header?.length && <p className="p-3 text-sm text-muted-foreground">No headers.</p>}
        </TabsContent>
        <TabsContent value="body" className="min-h-0 flex-1">
          {body ? <Editor value={body} language={/^\s*[[{]/.test(body) ? 'json' : 'plaintext'} theme={theme === 'dark' ? 'vs-dark' : 'light'} options={editorOpts} /> : <p className="p-3 text-sm text-muted-foreground">No body.</p>}
        </TabsContent>
        <TabsContent value="pre" className="min-h-0 flex-1">
          {pre ? <Editor value={pre} language="javascript" theme={theme === 'dark' ? 'vs-dark' : 'light'} options={editorOpts} /> : <p className="p-3 text-sm text-muted-foreground">No pre-request script.</p>}
        </TabsContent>
        <TabsContent value="tests" className="min-h-0 flex-1">
          {test ? <Editor value={test} language="javascript" theme={theme === 'dark' ? 'vs-dark' : 'light'} options={editorOpts} /> : <p className="p-3 text-sm text-muted-foreground">No test script.</p>}
        </TabsContent>
      </Tabs>
    </div>
  );
}

export default function PostmanExplorer() {
  const qc = useQueryClient();
  const theme = useUi((s) => s.theme);
  const { project } = useCurrentProject();
  const projectQ = useProject(project?.id);
  const can = useProjectCan(projectQ.data?.myPermissions);
  const canWrite = can('tests:write');
  const canRun = can('executions:run');
  const cols = useCollections(project?.id);
  const [colId, setColId] = useState<string | null>(null);
  const col = cols.data?.find((c) => c.id === colId) ?? cols.data?.[0] ?? null;
  const detail = useQuery({ queryKey: ['collection', col?.id], queryFn: () => api.get<CollectionDetail>(`/collections/${col!.id}`), enabled: !!col });
  const [selected, setSelected] = useState<PmItem | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [run, setRun] = useState<{ target: ExecutionTarget; title: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const envRef = useRef<HTMLInputElement>(null);
  const dataRef = useRef<HTMLInputElement>(null);
  const [importMode, setImportMode] = useState<'new' | 'version'>('new');

  const items = useMemo(() => detail.data?.items ?? [], [detail.data]);
  const children = useMemo(() => {
    const m = new Map<string | null, PmItem[]>();
    for (const i of items) m.set(i.parentItemId, [...(m.get(i.parentItemId) ?? []), i]);
    for (const list of m.values()) list.sort((a, b) => a.order - b.order);
    return m;
  }, [items]);
  const requestsUnder = (i: PmItem): PmItem[] => (i.isFolder ? (children.get(i.itemId) ?? []).flatMap(requestsUnder) : [i]);
  const s = search.trim().toLowerCase();
  const matches = (i: PmItem): boolean => !s || (i.isFolder ? requestsUnder(i).some(matches) : `${i.name} ${i.url ?? ''} ${i.method ?? ''}`.toLowerCase().includes(s));

  const upload = useMutation({
    mutationFn: ({ file, kind }: { file: File; kind: 'collection' | 'env' | 'data' }) => {
      const fd = new FormData();
      fd.append('file', file, file.name);
      if (kind === 'collection') {
        if (importMode === 'version' && col) fd.append('collectionId', col.id);
        return api.post<{ collectionId: string; version: number; name: string; requests: number; folders: number }>(`/projects/${project!.id}/postman/import`, fd);
      }
      if (kind === 'env') return api.post<{ environmentId: string; variables: number }>(`/projects/${project!.id}/postman/environments/import`, fd);
      return api.post(`/collections/${col!.id}/data-files`, fd);
    },
    onSuccess: (r, { kind }) => {
      if (kind === 'collection') {
        const res = r as { collectionId: string; version: number; name: string; requests: number; folders: number };
        toast.success(`Imported "${res.name}" v${res.version}`, { description: `${res.requests} requests in ${res.folders} folders` });
        setColId(res.collectionId);
        setSelected(null);
        setChecked(new Set());
        qc.invalidateQueries({ queryKey: ['collections', project?.id] });
        qc.invalidateQueries({ queryKey: ['collection', res.collectionId] });
      } else if (kind === 'env') {
        toast.success(`Environment imported (${(r as { variables: number }).variables} variables)`, { description: 'Secret-looking values were stored encrypted.' });
        qc.invalidateQueries({ queryKey: ['environments', project?.id] });
      } else {
        toast.success('Data file added');
        qc.invalidateQueries({ queryKey: ['collection', col?.id] });
      }
    },
    onError: errToast,
  });
  const delCol = useMutation({
    mutationFn: () => api.delete(`/collections/${col!.id}`),
    onSuccess: () => {
      toast.success('Collection deleted');
      setColId(null);
      setSelected(null);
      qc.invalidateQueries({ queryKey: ['collections', project?.id] });
    },
    onError: errToast,
  });
  const delData = useMutation({
    mutationFn: (id: string) => api.delete(`/collections/${col!.id}/data-files/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['collection', col?.id] }),
    onError: errToast,
  });

  const pick = (kind: 'collection' | 'env' | 'data') => (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) upload.mutate({ file: f, kind });
  };

  const toggle = (ids: string[], on: boolean) =>
    setChecked((prev) => {
      const n = new Set(prev);
      ids.forEach((id) => (on ? n.add(id) : n.delete(id)));
      return n;
    });

  const renderItem = (i: PmItem, depth: number): React.ReactNode => {
    if (!matches(i)) return null;
    const pad = { paddingLeft: depth * 14 + 6 };
    if (i.isFolder) {
      const reqs = requestsUnder(i);
      const n = reqs.filter((r) => checked.has(r.itemId)).length;
      const open = !!s || !collapsed.has(i.itemId);
      return (
        <li key={i.itemId} role="treeitem" aria-expanded={open} aria-selected={false}>
          <div className="group flex h-7 items-center gap-1.5 rounded-sm pr-2 hover:bg-accent" style={pad}>
            <Checkbox checked={!reqs.length ? false : n === reqs.length ? true : n ? 'indeterminate' : false} onCheckedChange={(v) => toggle(reqs.map((r) => r.itemId), v === true)} aria-label={`Select ${i.name}`} />
            <button
              className="flex min-w-0 flex-1 items-center gap-1 text-left text-sm"
              onClick={() =>
                setCollapsed((c) => {
                  const x = new Set(c);
                  if (x.has(i.itemId)) x.delete(i.itemId);
                  else x.add(i.itemId);
                  return x;
                })
              }
            >
              {open ? <ChevronDown className="size-3.5 text-muted-foreground" /> : <ChevronRight className="size-3.5 text-muted-foreground" />}
              <Folder className="size-4 text-primary/80" />
              <span className="truncate">{i.name}</span>
            </button>
            {canRun && (
              <Tooltip content="Run folder">
                <button className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100" aria-label={`Run folder ${i.name}`} onClick={() => setRun({ target: { type: 'postman', collectionId: col!.id, itemIds: [i.itemId] }, title: `${col!.name} / ${i.name}` })}>
                  <Play className="size-3.5 text-primary" />
                </button>
              </Tooltip>
            )}
          </div>
          {open && <ul role="group">{(children.get(i.itemId) ?? []).map((c) => renderItem(c, depth + 1))}</ul>}
        </li>
      );
    }
    return (
      <li key={i.itemId} role="treeitem" aria-selected={selected?.itemId === i.itemId}>
        <div className={cn('group flex h-7 items-center gap-1.5 rounded-sm pr-2 hover:bg-accent', selected?.itemId === i.itemId && 'bg-accent')} style={pad}>
          <Checkbox checked={checked.has(i.itemId)} onCheckedChange={(v) => toggle([i.itemId], v === true)} aria-label={`Select ${i.name}`} />
          <button className="flex min-w-0 flex-1 items-center gap-1 text-left text-sm" onClick={() => setSelected(i)}>
            <MethodBadge method={i.method} />
            <span className="truncate">{i.name}</span>
          </button>
          {!!i.dependsOn.length && (
            <Tooltip content={`Uses variables set by: ${i.dependsOn.map((d) => items.find((x) => x.itemId === d)?.name ?? d).join(', ')}`}>
              <Link2 className="size-3.5 text-warning" aria-label="Has dependencies" />
            </Tooltip>
          )}
          <StatusIcon status={i.lastStatus} title />
          {canRun && (
            <Tooltip content="Run request">
              <button className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100" aria-label={`Run ${i.name}`} onClick={() => setRun({ target: { type: 'postman', collectionId: col!.id, itemIds: [i.itemId] }, title: `${col!.name} / ${i.name}` })}>
                <Play className="size-3.5 text-primary" />
              </button>
            </Tooltip>
          )}
        </div>
      </li>
    );
  };

  if (!project) return <EmptyState icon={Webhook} title="No project selected" />;
  if (cols.isLoading) return <LoadingRows />;
  if (cols.error) return <ErrorState error={cols.error} retry={() => cols.refetch()} />;
  const checkedIds = [...checked].filter((id) => items.some((i) => i.itemId === id));

  return (
    <div className="flex h-full flex-col">
      <input ref={fileRef} type="file" accept=".json,application/json" className="sr-only" onChange={pick('collection')} aria-label="Collection file" />
      <input ref={envRef} type="file" accept=".json,application/json" className="sr-only" onChange={pick('env')} aria-label="Environment file" />
      <input ref={dataRef} type="file" accept=".csv,.json" className="sr-only" onChange={pick('data')} aria-label="Data file" />
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <Select value={col?.id ?? ''} onValueChange={(v) => (setColId(v), setSelected(null), setChecked(new Set()))}>
          <SelectTrigger className="w-56" aria-label="Collection">
            <SelectValue placeholder="No collections" />
          </SelectTrigger>
          <SelectContent>
            {cols.data?.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.name} <span className="text-muted-foreground">v{c.version} · {c.requestCount}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="relative w-64">
          <Search className="absolute left-2 top-2 size-4 text-muted-foreground" />
          <Input className="pl-8" placeholder="Search requests…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search requests" />
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          {canWrite && (
            <>
              <Button
                variant="outline"
                size="sm"
                loading={upload.isPending}
                onClick={() => {
                  setImportMode('new');
                  fileRef.current?.click();
                }}
              >
                <Upload /> Import collection
              </Button>
              {col && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setImportMode('version');
                    fileRef.current?.click();
                  }}
                >
                  Upload new version
                </Button>
              )}
              {can('environments:manage') && (
                <Button variant="ghost" size="sm" onClick={() => envRef.current?.click()}>
                  Import environment
                </Button>
              )}
            </>
          )}
          {col && (
            <Tooltip content="Download collection JSON">
              <Button variant="ghost" size="icon" aria-label="Download collection" onClick={() => void download(`/collections/${col.id}/download`).catch(errToast)}>
                <Download />
              </Button>
            </Tooltip>
          )}
          {col && canWrite && (
            <Tooltip content="Delete collection">
              <Button variant="ghost" size="icon" aria-label="Delete collection" onClick={() => setDeleting(true)}>
                <Trash2 />
              </Button>
            </Tooltip>
          )}
          {col && canRun && (
            <Button
              size="sm"
              onClick={() =>
                setRun(
                  checkedIds.length
                    ? { target: { type: 'postman', collectionId: col.id, itemIds: checkedIds }, title: `${checkedIds.length} request(s) from ${col.name}` }
                    : { target: { type: 'postman', collectionId: col.id }, title: col.name },
                )
              }
            >
              <Play /> {checkedIds.length ? `Run ${checkedIds.length} selected` : 'Run collection'}
            </Button>
          )}
        </div>
      </div>

      {!col ? (
        <EmptyState icon={Webhook} title="No Postman collections" description="Import a Postman v2.1 collection export (.json)." action={canWrite && <Button onClick={() => fileRef.current?.click()}><Upload /> Import collection</Button>} />
      ) : (
        <ResizablePanelGroup direction="horizontal" autoSaveId="postman-explorer" className="min-h-0 flex-1">
          <ResizablePanel defaultSize={34} minSize={20}>
            <div className="flex h-full flex-col">
              <div className="flex items-center justify-between border-b border-border px-3 py-1.5 text-xs text-muted-foreground">
                <span>{items.filter((i) => !i.isFolder).length} requests</span>
                {checkedIds.length > 0 && (
                  <button className="flex items-center gap-1 hover:text-foreground" onClick={() => setChecked(new Set())}>
                    <X className="size-3" /> clear {checkedIds.length}
                  </button>
                )}
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-1">
                {detail.isLoading ? <LoadingRows /> : <ul role="tree" aria-label="Requests">{(children.get(null) ?? []).map((i) => renderItem(i, 0))}</ul>}
              </div>
              <div className="border-t border-border p-2">
                <div className="mb-1 flex items-center justify-between text-xs font-medium text-muted-foreground">
                  <span>Iteration data files</span>
                  {canWrite && (
                    <button className="text-primary hover:underline" onClick={() => dataRef.current?.click()}>
                      Add CSV/JSON
                    </button>
                  )}
                </div>
                {!detail.data?.dataFiles.length && <p className="text-xs text-muted-foreground">None.</p>}
                <ul className="space-y-0.5">
                  {detail.data?.dataFiles.map((d) => (
                    <li key={d.id} className="flex items-center gap-1.5 text-xs">
                      <FileSpreadsheet className="size-3.5 text-muted-foreground" />
                      <span className="flex-1 truncate">{d.name}</span>
                      <span className="text-muted-foreground">{bytes(d.size)}</span>
                      {canWrite && (
                        <button aria-label={`Remove ${d.name}`} onClick={() => delData.mutate(d.id)}>
                          <X className="size-3 text-muted-foreground hover:text-destructive" />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </ResizablePanel>
          <ResizableHandle />
          <ResizablePanel defaultSize={66} minSize={30}>
            {selected ? (
              <RequestDetail collectionId={col.id} item={selected} theme={theme} />
            ) : (
              <div className="space-y-2 p-6 text-sm">
                <h2 className="text-base font-medium">{col.name}</h2>
                {col.description && <p className="text-muted-foreground">{col.description}</p>}
                <p className="text-muted-foreground">
                  Version {detail.data?.version?.version ?? col.version} · updated {dateTime(col.updatedAt)}
                </p>
                <p className="text-muted-foreground">
                  Select a request to see its URL, headers, body and scripts. When you run individual requests, collection- and folder-level scripts and variables are kept. If a request uses variables set by another request (<Link2 className="inline size-3.5 text-warning" />), you get a warning before the run.
                </p>
              </div>
            )}
          </ResizablePanel>
        </ResizablePanelGroup>
      )}

      {run && <RunDialog open onOpenChange={(o) => !o && setRun(null)} projectId={project.id} target={run.target} title={run.title} />}
      <ConfirmDialog open={deleting} onOpenChange={setDeleting} title={`Delete ${col?.name}?`} description="The collection is removed. Past executions and reports are kept." destructive confirmLabel="Delete" onConfirm={() => delCol.mutateAsync()} />
    </div>
  );
}
