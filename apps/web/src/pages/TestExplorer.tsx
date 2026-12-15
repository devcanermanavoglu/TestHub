import '@/lib/monaco';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Editor, { DiffEditor } from '@monaco-editor/react';
import { AlertTriangle, Download, FlaskConical, FolderPlus, History, Loader2, Play, Plus, RefreshCw, RotateCcw, Save, Search, Upload, X } from 'lucide-react';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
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
  Textarea,
  toast,
  Tooltip,
} from '@testhub/ui';
import { WS, type ExecutionTarget } from '@testhub/shared-types';
import { api, ApiError, download } from '@/lib/api';
import { useProjectCan } from '@/lib/auth';
import { ago, bytes, dateTime, duration } from '@/lib/format';
import { languageFor } from '@/lib/monaco';
import { useCurrentProject, useProject, useRepositories } from '@/lib/queries';
import { getSocket } from '@/lib/socket';
import type { FileDetail, FileVersion, RepoFile, Repository, TestCase } from '@/lib/types';
import { useUi } from '@/stores/ui';
import { ConfirmDialog, EmptyState, ErrorState, LoadingRows } from '@/components/common';
import { buildTree, FileTree, type FileAction, type TreeNode } from '@/components/explorer/FileTree';
import { ImportDialog } from '@/components/explorer/ImportDialog';
import { RunDialog } from '@/components/run/RunDialog';
import { StatusBadge } from '@/components/status';

const errToast = (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Request failed');

interface TreeResponse {
  repository: Repository;
  files: RepoFile[];
  testCases: TestCase[];
}

interface HistoryRow {
  id: string;
  status: string;
  durationMs: number;
  retries: number;
  isFlaky: boolean;
  projectName: string | null;
  errorMessage: string | null;
  createdAt: string;
  execution: { id: string; runNumber: number; environmentName: string | null; triggeredBy: { name: string } | null };
}

function DiscoveryBanner({ repo, onRetry, canWrite }: { repo: Repository; onRetry: () => void; canWrite: boolean }) {
  if (repo.discoveryStatus === 'PENDING' || repo.discoveryStatus === 'RUNNING')
    return (
      <div className="flex items-center gap-2 border-b border-border bg-running/10 px-3 py-1.5 text-xs text-running">
        <Loader2 className="size-3.5 animate-spin" /> Discovering tests in the sandbox (revision {repo.revision})…
      </div>
    );
  if (repo.discoveryStatus === 'FAILED')
    return (
      <div className="flex items-start gap-2 border-b border-border bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
        <AlertTriangle className="mt-px size-3.5 shrink-0" />
        <span className="flex-1 whitespace-pre-wrap break-words">Test discovery failed: {repo.discoveryError}</span>
        {canWrite && (
          <button className="underline" onClick={onRetry}>
            Retry
          </button>
        )}
      </div>
    );
  return null;
}

function PathPrompt({ title, label, initial, onSubmit, onClose, loading }: { title: string; label: string; initial: string; onSubmit: (v: string) => void; onClose: () => void; loading?: boolean }) {
  const [v, setV] = useState(initial);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="sm">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (v.trim()) onSubmit(v.trim());
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="path-input">{label}</Label>
            <Input id="path-input" value={v} onChange={(e) => setV(e.target.value)} autoFocus className="font-mono" />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={loading}>
              OK
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Versions({ file, onDiff, canWrite }: { file: FileDetail; onDiff: (v: FileVersion) => void; canWrite: boolean }) {
  const qc = useQueryClient();
  const versions = useQuery({ queryKey: ['versions', file.id, file.currentVersion], queryFn: () => api.get<FileVersion[]>(`/files/${file.id}/versions`) });
  const restore = useMutation({
    mutationFn: (v: number) => api.post(`/files/${file.id}/versions/${v}/restore`),
    onSuccess: () => {
      toast.success('Version restored as a new version');
      qc.invalidateQueries({ queryKey: ['file', file.id] });
      qc.invalidateQueries({ queryKey: ['tree', file.repositoryId] });
    },
    onError: errToast,
  });
  if (versions.isLoading) return <LoadingRows rows={3} />;
  return (
    <ul className="divide-y divide-border text-sm">
      {versions.data?.map((v) => (
        <li key={v.id} className="flex items-center gap-2 px-3 py-2">
          <Badge variant={v.version === file.currentVersion ? 'default' : 'outline'}>v{v.version}</Badge>
          <div className="min-w-0 flex-1">
            <div className="truncate">{v.message ?? '—'}</div>
            <div className="text-xs text-muted-foreground">
              {v.createdBy?.name ?? 'system'} · {dateTime(v.createdAt)} · rev {v.repoRevision} · {bytes(v.size)}
              {v.path !== file.path && <> · was {v.path}</>}
            </div>
          </div>
          {v.version !== file.currentVersion && (
            <>
              <Button size="sm" variant="ghost" onClick={() => onDiff(v)}>
                Diff
              </Button>
              {canWrite && (
                <Button size="sm" variant="ghost" onClick={() => restore.mutate(v.version)} loading={restore.isPending && restore.variables === v.version}>
                  <RotateCcw /> Restore
                </Button>
              )}
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

function TestHistory({ testId }: { testId: string }) {
  const h = useQuery({ queryKey: ['test-history', testId], queryFn: () => api.get<HistoryRow[]>(`/test-cases/${testId}/history`) });
  if (h.isLoading) return <LoadingRows rows={3} />;
  if (!h.data?.length) return <p className="p-3 text-sm text-muted-foreground">This test has not run yet.</p>;
  return (
    <ul className="divide-y divide-border text-sm">
      {h.data.map((r) => (
        <li key={r.id}>
          <Link to={`/executions/${r.execution.id}`} className="block space-y-0.5 px-3 py-1.5 hover:bg-muted/40">
            <div className="flex items-center gap-2">
              <StatusBadge status={r.status} />
              {r.isFlaky && <Badge variant="warning">flaky</Badge>}
              <span className="font-mono text-xs text-muted-foreground">#{r.execution.runNumber}</span>
              <span className="ml-auto text-xs text-muted-foreground">{duration(r.durationMs)}</span>
            </div>
            <div className="text-xs text-muted-foreground">
              {r.projectName ?? ''} {r.execution.environmentName ? `· ${r.execution.environmentName}` : ''} · {ago(r.createdAt)}
            </div>
            {r.errorMessage && <p className="line-clamp-2 font-mono text-[11px] text-destructive">{r.errorMessage}</p>}
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Details({ file, test, canWrite, canRun, onRun }: { file: FileDetail; test: TestCase | null; canWrite: boolean; canRun: boolean; onRun: (t: ExecutionTarget, title: string) => void }) {
  const qc = useQueryClient();
  const [desc, setDesc] = useState(file.description ?? '');
  const [tags, setTags] = useState(file.tags.map((t) => t.name).join(', '));
  useEffect(() => {
    setDesc(file.description ?? '');
    setTags(file.tags.map((t) => t.name).join(', '));
  }, [file.id, file.description, file.tags]);
  const save = useMutation({
    mutationFn: () =>
      api.patch(`/files/${file.id}`, {
        description: desc,
        tags: tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      }),
    onSuccess: () => {
      toast.success('Saved');
      qc.invalidateQueries({ queryKey: ['file', file.id] });
      qc.invalidateQueries({ queryKey: ['tree', file.repositoryId] });
    },
    onError: errToast,
  });

  return (
    <div className="flex h-full flex-col">
      <div className="space-y-2 border-b border-border p-3">
        {test ? (
          <>
            <p className="text-xs text-muted-foreground">{test.titlePath.slice(0, -1).join(' › ') || 'Test'}</p>
            <h2 className="font-medium leading-snug">{test.title}</h2>
            <div className="flex flex-wrap items-center gap-1.5">
              <StatusBadge status={test.lastStatus ?? 'PENDING'} />
              {test.tags.map((t) => (
                <Badge key={t} variant="secondary">
                  {t}
                </Badge>
              ))}
              <span className="text-xs text-muted-foreground">line {test.line}</span>
            </div>
            {canRun && (
              <Button size="sm" className="w-full" onClick={() => onRun({ type: 'playwright', repositoryId: file.repositoryId, testCaseIds: [test.id] }, test.fullTitle)}>
                <Play /> Run this test
              </Button>
            )}
          </>
        ) : (
          <>
            <h2 className="break-all font-mono text-sm">{file.path}</h2>
            <p className="text-xs text-muted-foreground">
              v{file.currentVersion} · {file.testCases.length} test(s) · owner {file.owner?.name ?? '—'}
            </p>
            {canRun && file.isTest && (
              <Button size="sm" className="w-full" onClick={() => onRun({ type: 'playwright', repositoryId: file.repositoryId, fileIds: [file.id] }, file.path)}>
                <Play /> Run file
              </Button>
            )}
          </>
        )}
      </div>
      <Tabs defaultValue={test ? 'history' : 'info'} key={test?.id ?? file.id} className="flex min-h-0 flex-1 flex-col">
        <TabsList className="px-3">
          <TabsTrigger value="info">Info</TabsTrigger>
          {test && (
            <TabsTrigger value="history">
              <History /> History
            </TabsTrigger>
          )}
        </TabsList>
        <TabsContent value="info" className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          <div className="space-y-1">
            <Label htmlFor="file-desc">Description</Label>
            <Textarea id="file-desc" rows={4} value={desc} onChange={(e) => setDesc(e.target.value)} disabled={!canWrite} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="file-tags">Tags (comma separated)</Label>
            <Input id="file-tags" value={tags} onChange={(e) => setTags(e.target.value)} disabled={!canWrite} placeholder="smoke, regression" />
          </div>
          {canWrite && (
            <Button size="sm" variant="secondary" onClick={() => save.mutate()} loading={save.isPending}>
              Save details
            </Button>
          )}
          <dl className="space-y-1 text-xs">
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Last change</dt>
              <dd>
                {file.version.createdBy?.name ?? 'system'} · {ago(file.version.createdAt)}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Size</dt>
              <dd>{bytes(file.version.size)}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">SHA-256</dt>
              <dd className="truncate font-mono">{file.version.sha256.slice(0, 16)}…</dd>
            </div>
          </dl>
        </TabsContent>
        {test && (
          <TabsContent value="history" className="min-h-0 flex-1 overflow-y-auto">
            <TestHistory testId={test.id} />
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}

export default function TestExplorer() {
  const qc = useQueryClient();
  const theme = useUi((s) => s.theme);
  const { project } = useCurrentProject();
  const projectQ = useProject(project?.id);
  const can = useProjectCan(projectQ.data?.myPermissions);
  const canWrite = can('tests:write');
  const canRun = can('executions:run');
  const repos = useRepositories(project?.id);
  const [params, setParams] = useSearchParams();
  const [repoId, setRepoId] = useState<string | null>(null);
  const repo = repos.data?.find((r) => r.id === repoId) ?? repos.data?.find((r) => r.revision > 0) ?? repos.data?.[0] ?? null;

  const tree = useQuery({ queryKey: ['tree', repo?.id], queryFn: () => api.get<TreeResponse>(`/repositories/${repo!.id}/tree`), enabled: !!repo });
  const fileId = params.get('file');
  const testId = params.get('test');
  const file = useQuery({ queryKey: ['file', fileId], queryFn: () => api.get<FileDetail>(`/files/${fileId}`), enabled: !!fileId });
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [tagFilter, setTagFilter] = useState('all');
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [draft, setDraft] = useState<string | null>(null);
  const [diffWith, setDiffWith] = useState<{ v: FileVersion; content: string } | null>(null);
  const [run, setRun] = useState<{ target: ExecutionTarget; title: string } | null>(null);
  const [importOpen, setImportOpen] = useState<{ folder?: string } | null>(null);
  const [prompt, setPrompt] = useState<{ kind: 'rename' | 'move' | 'new-file' | 'new-folder' | 'new-repo'; node?: TreeNode } | null>(null);
  const [deleting, setDeleting] = useState<TreeNode | null>(null);
  const [commitMsg, setCommitMsg] = useState('');

  // Live discovery updates for this project's repositories.
  useEffect(() => {
    const s = getSocket();
    const on = (d: { repositoryId: string; status: string; tests?: number; error?: string }) => {
      qc.invalidateQueries({ queryKey: ['repositories', project?.id] });
      qc.invalidateQueries({ queryKey: ['tree', d.repositoryId] });
      if (d.status === 'DONE') toast.success(`Discovery finished: ${d.tests ?? 0} tests found`);
      if (d.status === 'FAILED') toast.error('Test discovery failed', { description: d.error });
    };
    s.on(WS.discovery, on);
    return () => {
      s.off(WS.discovery, on);
    };
  }, [qc, project?.id]);

  useEffect(() => {
    setDraft(null);
    setDiffWith(null);
  }, [fileId]);

  const testsByFile = useMemo(() => {
    const m = new Map<string, TestCase[]>();
    for (const t of tree.data?.testCases ?? []) m.set(t.fileId, [...(m.get(t.fileId) ?? []), t]);
    return m;
  }, [tree.data]);
  const allTags = useMemo(() => [...new Set([...(tree.data?.testCases.flatMap((t) => t.tags) ?? []), ...(tree.data?.files.flatMap((f) => f.tags.map((t) => t.name)) ?? [])])].sort(), [tree.data]);
  const fileTags = useMemo(() => new Map(tree.data?.files.map((f) => [f.id, f.tags.map((t) => t.name)])), [tree.data]);
  const root = useMemo(() => buildTree(tree.data?.files ?? []), [tree.data]);
  const s = search.trim().toLowerCase();
  const filter = (t: TestCase) =>
    (!s || t.fullTitle.toLowerCase().includes(s) || (tree.data?.files.find((f) => f.id === t.fileId)?.path.toLowerCase().includes(s) ?? false)) &&
    (statusFilter === 'all' || (statusFilter === 'NOT_RUN' ? !t.lastStatus : t.lastStatus === statusFilter)) &&
    (tagFilter === 'all' || t.tags.includes(tagFilter) || (fileTags.get(t.fileId)?.includes(tagFilter) ?? false));
  const filtering = !!s || statusFilter !== 'all' || tagFilter !== 'all';
  const selectedTest = tree.data?.testCases.find((t) => t.id === testId) ?? null;

  const invalidateTree = () => {
    qc.invalidateQueries({ queryKey: ['tree', repo?.id] });
    qc.invalidateQueries({ queryKey: ['repositories', project?.id] });
  };
  const saveContent = useMutation({
    mutationFn: () => api.put<unknown>(`/files/${fileId}/content`, { content: draft ?? '', message: commitMsg || undefined }),
    onSuccess: () => {
      toast.success('Saved as a new version', { description: 'Tests in this file are being re-discovered.' });
      setDraft(null);
      setCommitMsg('');
      qc.invalidateQueries({ queryKey: ['file', fileId] });
      invalidateTree();
    },
    onError: errToast,
  });
  const op = useMutation({
    mutationFn: async ({ kind, node, value }: { kind: string; node?: TreeNode; value?: string }) => {
      const f = node?.file;
      switch (kind) {
        case 'rename':
          return api.post(`/files/${f!.id}/rename`, { path: value });
        case 'move':
          return api.post(`/files/${f!.id}/move`, { targetFolder: value === '/' ? '' : value });
        case 'copy':
          return api.post(`/files/${f!.id}/copy`, {});
        case 'delete':
          return api.delete(`/files/${f!.id}`);
        case 'new-file':
          return api.post<{ id: string }>(`/repositories/${repo!.id}/files`, { path: value, content: '' });
        case 'new-folder':
          return api.post(`/repositories/${repo!.id}/folders`, { path: value });
        case 'new-repo':
          return api.post<Repository>(`/projects/${project!.id}/repositories`, { name: value });
        case 'discover':
          return api.post(`/repositories/${repo!.id}/discover`);
      }
    },
    onSuccess: (res, { kind }) => {
      invalidateTree();
      setPrompt(null);
      if (kind === 'delete' && deleting?.file?.id === fileId) setParams({});
      if (kind === 'new-file' && res && typeof res === 'object' && 'id' in res) setParams({ file: String((res as { id: string }).id) });
      if (kind === 'new-repo' && res && typeof res === 'object' && 'id' in res) setRepoId(String((res as { id: string }).id));
      if (kind === 'discover') toast.success('Discovery queued');
    },
    onError: errToast,
  });

  const onAction = (a: FileAction, node: TreeNode) => {
    if (a === 'run') {
      const target: ExecutionTarget = node.isDir ? { type: 'playwright', repositoryId: repo!.id, folder: node.path } : { type: 'playwright', repositoryId: repo!.id, fileIds: [node.file!.id] };
      setRun({ target, title: node.path });
    } else if (a === 'download') void download(`/files/${node.file!.id}/download`).catch(errToast);
    else if (a === 'delete') setDeleting(node);
    else if (a === 'copy') op.mutate({ kind: 'copy', node });
    else if (a === 'upload-here') setImportOpen({ folder: node.path });
    else setPrompt({ kind: a, node });
  };

  if (!project) return <EmptyState icon={FlaskConical} title="No project selected" description="Create or join a project first." />;
  if (repos.isLoading) return <LoadingRows />;
  if (repos.error) return <ErrorState error={repos.error} retry={() => repos.refetch()} />;

  const selection = [...checked].filter((id) => tree.data?.testCases.some((t) => t.id === id));
  const content = file.data?.content ?? '';
  const dirty = draft !== null && draft !== content;
  const folders = ['/', ...(tree.data?.files.filter((f) => f.isDirectory).map((f) => f.path) ?? [])];

  return (
    <div className="flex h-full flex-col">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <Select value={repo?.id ?? ''} onValueChange={(v) => (setRepoId(v), setParams({}), setChecked(new Set()))}>
          <SelectTrigger className="w-48" aria-label="Repository">
            <SelectValue placeholder="Repository" />
          </SelectTrigger>
          <SelectContent>
            {repos.data?.map((r) => (
              <SelectItem key={r.id} value={r.id}>
                {r.name} <span className="text-muted-foreground">({r._count?.testCases ?? 0})</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {canWrite && (
          <Tooltip content="New repository">
            <Button size="icon" variant="ghost" onClick={() => setPrompt({ kind: 'new-repo' })} aria-label="New repository">
              <Plus />
            </Button>
          </Tooltip>
        )}
        <div className="relative w-64">
          <Search className="absolute left-2 top-2 size-4 text-muted-foreground" />
          <Input className="pl-8" placeholder="Search tests or files…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search tests" />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-36" aria-label="Status filter">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Any status</SelectItem>
            {['PASSED', 'FAILED', 'SKIPPED', 'TIMEOUT', 'ERROR', 'NOT_RUN'].map((s) => (
              <SelectItem key={s} value={s}>
                {s === 'NOT_RUN' ? 'Not run' : s.charAt(0) + s.slice(1).toLowerCase()}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={tagFilter} onValueChange={setTagFilter}>
          <SelectTrigger className="w-36" aria-label="Tag filter">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Any tag</SelectItem>
            {allTags.map((t) => (
              <SelectItem key={t} value={t}>
                {t}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="ml-auto flex items-center gap-1.5">
          {repo && canWrite && (
            <>
              <Tooltip content="Re-run test discovery">
                <Button variant="ghost" size="icon" onClick={() => op.mutate({ kind: 'discover' })} aria-label="Re-run discovery">
                  <RefreshCw />
                </Button>
              </Tooltip>
              <Button variant="outline" size="sm" onClick={() => setPrompt({ kind: 'new-folder', node: undefined })}>
                <FolderPlus /> Folder
              </Button>
              <Button variant="outline" size="sm" onClick={() => setImportOpen({})}>
                <Upload /> Import
              </Button>
            </>
          )}
          {repo && (
            <Tooltip content="Download repository as ZIP">
              <Button variant="ghost" size="icon" aria-label="Download repository" onClick={() => void download(`/repositories/${repo.id}/download`).catch(errToast)}>
                <Download />
              </Button>
            </Tooltip>
          )}
          {canRun && repo && (
            <>
              {tagFilter !== 'all' && (
                <Button size="sm" variant="secondary" onClick={() => setRun({ target: { type: 'playwright', repositoryId: repo.id, tag: tagFilter }, title: `Tag ${tagFilter} in ${repo.name}` })}>
                  <Play /> Run tag
                </Button>
              )}
              <Button
                size="sm"
                disabled={!tree.data?.testCases.length}
                onClick={() =>
                  setRun(
                    selection.length
                      ? { target: { type: 'playwright', repositoryId: repo.id, testCaseIds: selection }, title: `${selection.length} selected test(s)` }
                      : { target: { type: 'playwright', repositoryId: repo.id }, title: `All tests in ${repo.name}` },
                  )
                }
              >
                <Play /> {selection.length ? `Run ${selection.length} selected` : 'Run all'}
              </Button>
            </>
          )}
        </div>
      </div>

      {repo && <DiscoveryBanner repo={tree.data?.repository ?? repo} canWrite={canWrite} onRetry={() => op.mutate({ kind: 'discover' })} />}
      {!!repo?.dependencyWarnings.length && (
        <details className="border-b border-border bg-warning/10 px-3 py-1.5 text-xs text-warning">
          <summary className="cursor-pointer">
            <AlertTriangle className="mr-1 inline size-3.5" /> {repo.dependencyWarnings.length} dependency warning(s)
          </summary>
          {repo.dependencyWarnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
        </details>
      )}

      {!repo ? (
        <EmptyState icon={FlaskConical} title="No repository" description="Create a repository or import tests to get started." />
      ) : (
        <ResizablePanelGroup direction="horizontal" autoSaveId="test-explorer" className="min-h-0 flex-1">
          <ResizablePanel defaultSize={26} minSize={15}>
            <div className="flex h-full flex-col">
              <div className="flex items-center justify-between border-b border-border px-3 py-1.5 text-xs text-muted-foreground">
                <span>
                  {tree.data?.testCases.length ?? 0} tests · rev {tree.data?.repository.revision ?? repo.revision}
                </span>
                {selection.length > 0 && (
                  <button className="flex items-center gap-1 hover:text-foreground" onClick={() => setChecked(new Set())}>
                    <X className="size-3" /> clear {selection.length}
                  </button>
                )}
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-1">
                {tree.isLoading ? (
                  <LoadingRows rows={8} />
                ) : !tree.data?.files.length ? (
                  <EmptyState title="Empty repository" description={canWrite ? 'Import a spec file or a ZIP project.' : undefined} action={canWrite && <Button size="sm" onClick={() => setImportOpen({})}><Upload /> Import</Button>} />
                ) : (
                  <FileTree
                    root={root}
                    testsByFile={testsByFile}
                    selectedFileId={fileId}
                    selectedTestId={testId}
                    checkedTests={checked}
                    onToggleTests={(ids, on) =>
                      setChecked((prev) => {
                        const n = new Set(prev);
                        ids.forEach((id) => (on ? n.add(id) : n.delete(id)));
                        return n;
                      })
                    }
                    onOpenFile={(f) => !f.isDirectory && setParams({ file: f.id })}
                    onOpenTest={(t) => setParams({ file: t.fileId, test: t.id })}
                    onAction={onAction}
                    onDropFile={(id, folder) => op.mutate({ kind: 'move', node: { file: tree.data!.files.find((f) => f.id === id)!, name: '', path: '', children: [], isDir: false }, value: folder })}
                    canWrite={canWrite}
                    canRun={canRun}
                    filter={filter}
                    expandAll={filtering}
                  />
                )}
              </div>
            </div>
          </ResizablePanel>
          <ResizableHandle />
          <ResizablePanel defaultSize={50} minSize={25}>
            {!fileId ? (
              <EmptyState icon={FlaskConical} title="Select a file" description="Pick a test file or a test case from the tree to view its code, versions and history." />
            ) : file.isLoading ? (
              <LoadingRows rows={12} />
            ) : file.error || !file.data ? (
              <ErrorState error={file.error} retry={() => file.refetch()} />
            ) : (
              <Tabs defaultValue="code" key={file.data.id} className="flex h-full flex-col">
                <div className="flex items-center gap-2 border-b border-border pr-2">
                  <TabsList className="border-0 px-2">
                    <TabsTrigger value="code">Code</TabsTrigger>
                    <TabsTrigger value="versions">Versions ({file.data.currentVersion})</TabsTrigger>
                  </TabsList>
                  <span className="truncate font-mono text-xs text-muted-foreground">{file.data.path}</span>
                  {dirty && <Badge variant="warning">unsaved</Badge>}
                  {canWrite && !file.data.binary && (
                    <div className="ml-auto flex items-center gap-1.5">
                      {dirty && <Input className="h-7 w-56 text-xs" placeholder="Change message (optional)" value={commitMsg} onChange={(e) => setCommitMsg(e.target.value)} />}
                      {dirty && (
                        <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
                          Discard
                        </Button>
                      )}
                      <Button size="sm" disabled={!dirty} loading={saveContent.isPending} onClick={() => saveContent.mutate()}>
                        <Save /> Save
                      </Button>
                    </div>
                  )}
                </div>
                <TabsContent value="code" className="min-h-0 flex-1">
                  {file.data.binary ? (
                    <EmptyState title="Binary file" description="Binary files can be downloaded but not edited." />
                  ) : diffWith ? (
                    <div className="flex h-full flex-col">
                      <div className="flex items-center justify-between border-b border-border px-3 py-1 text-xs">
                        <span>
                          v{diffWith.v.version} ↔ v{file.data.currentVersion} (current)
                        </span>
                        <button className="text-muted-foreground hover:text-foreground" onClick={() => setDiffWith(null)}>
                          Close diff
                        </button>
                      </div>
                      <DiffEditor
                        original={diffWith.content}
                        modified={content}
                        language={languageFor(file.data.path)}
                        theme={theme === 'dark' ? 'vs-dark' : 'light'}
                        options={{ readOnly: true, renderSideBySide: true, minimap: { enabled: false }, fontSize: 13, fontFamily: 'JetBrains Mono, monospace' }}
                      />
                    </div>
                  ) : (
                    <Editor
                      path={file.data.path}
                      value={draft ?? content}
                      language={languageFor(file.data.path)}
                      theme={theme === 'dark' ? 'vs-dark' : 'light'}
                      onChange={(v) => setDraft(v ?? '')}
                      onMount={(editor) => {
                        if (selectedTest) {
                          editor.revealLineInCenter(selectedTest.line);
                          editor.setSelection({ startLineNumber: selectedTest.line, startColumn: 1, endLineNumber: selectedTest.line, endColumn: 200 });
                        }
                      }}
                      options={{ readOnly: !canWrite, minimap: { enabled: false }, fontSize: 13, fontFamily: 'JetBrains Mono, monospace', scrollBeyondLastLine: false, tabSize: 2 }}
                    />
                  )}
                </TabsContent>
                <TabsContent value="versions" className="min-h-0 flex-1 overflow-y-auto">
                  <Versions
                    file={file.data}
                    canWrite={canWrite}
                    onDiff={async (v) => {
                      try {
                        const old = await api.get<FileDetail>(`/files/${file.data!.id}?version=${v.version}`);
                        setDiffWith({ v, content: old.content ?? '' });
                      } catch (e) {
                        errToast(e);
                      }
                    }}
                  />
                </TabsContent>
              </Tabs>
            )}
          </ResizablePanel>
          <ResizableHandle />
          <ResizablePanel defaultSize={24} minSize={15}>
            {file.data ? <Details file={file.data} test={selectedTest} canWrite={canWrite} canRun={canRun} onRun={(target, title) => setRun({ target, title })} /> : <div className="p-4 text-sm text-muted-foreground">No selection.</div>}
          </ResizablePanel>
        </ResizablePanelGroup>
      )}

      {run && project && <RunDialog open onOpenChange={(o) => !o && setRun(null)} projectId={project.id} target={run.target} title={run.title} />}
      {importOpen && project && <ImportDialog open onOpenChange={(o) => !o && setImportOpen(null)} projectId={project.id} repository={repo} folder={importOpen.folder} />}
      {prompt?.kind === 'rename' && prompt.node && (
        <PathPrompt title="Rename file" label="New path" initial={prompt.node.path} loading={op.isPending} onClose={() => setPrompt(null)} onSubmit={(v) => op.mutate({ kind: 'rename', node: prompt.node, value: v })} />
      )}
      {prompt?.kind === 'move' && prompt.node && (
        <Dialog open onOpenChange={(o) => !o && setPrompt(null)}>
          <DialogContent size="sm">
            <DialogHeader>
              <DialogTitle>Move {prompt.node.name}</DialogTitle>
            </DialogHeader>
            <ul className="max-h-72 overflow-y-auto rounded-md border border-border">
              {folders.map((f) => (
                <li key={f}>
                  <button className="w-full px-3 py-1.5 text-left font-mono text-sm hover:bg-accent" onClick={() => op.mutate({ kind: 'move', node: prompt.node, value: f })}>
                    {f === '/' ? '/ (root)' : f}
                  </button>
                </li>
              ))}
            </ul>
          </DialogContent>
        </Dialog>
      )}
      {prompt?.kind === 'new-file' && (
        <PathPrompt title="New file" label="Path" initial={prompt.node?.path ? `${prompt.node.path}/new.spec.ts` : 'tests/new.spec.ts'} loading={op.isPending} onClose={() => setPrompt(null)} onSubmit={(v) => op.mutate({ kind: 'new-file', value: v })} />
      )}
      {prompt?.kind === 'new-folder' && (
        <PathPrompt title="New folder" label="Path" initial={prompt.node?.path ? `${prompt.node.path}/` : ''} loading={op.isPending} onClose={() => setPrompt(null)} onSubmit={(v) => op.mutate({ kind: 'new-folder', value: v.replace(/\/+$/, '') })} />
      )}
      {prompt?.kind === 'new-repo' && <PathPrompt title="New repository" label="Name" initial="" loading={op.isPending} onClose={() => setPrompt(null)} onSubmit={(v) => op.mutate({ kind: 'new-repo', value: v })} />}
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete ${deleting?.path}?`}
        description="The file is removed in a new repository revision. Its versions and past execution results are kept."
        destructive
        confirmLabel="Delete"
        onConfirm={() => op.mutateAsync({ kind: 'delete', node: deleting! })}
      />
    </div>
  );
}
