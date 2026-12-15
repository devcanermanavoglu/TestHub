import { useState } from 'react';
import { ChevronDown, ChevronRight, FileCode2, FileText, Folder, FolderOpen } from 'lucide-react';
import { Checkbox, cn, ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from '@testhub/ui';
import type { RepoFile, TestCase } from '@/lib/types';
import { StatusIcon } from '../status';

export interface TreeNode {
  name: string;
  path: string;
  file?: RepoFile;
  children: TreeNode[];
  isDir: boolean;
}

export function buildTree(files: RepoFile[]): TreeNode {
  const root: TreeNode = { name: '', path: '', children: [], isDir: true };
  const dirs = new Map<string, TreeNode>([['', root]]);
  const ensureDir = (path: string): TreeNode => {
    const hit = dirs.get(path);
    if (hit) return hit;
    const i = path.lastIndexOf('/');
    const parent = ensureDir(i < 0 ? '' : path.slice(0, i));
    const node: TreeNode = { name: path.slice(i + 1), path, children: [], isDir: true };
    parent.children.push(node);
    dirs.set(path, node);
    return node;
  };
  for (const f of files) {
    if (f.isDirectory) {
      ensureDir(f.path).file = f;
      continue;
    }
    const i = f.path.lastIndexOf('/');
    ensureDir(i < 0 ? '' : f.path.slice(0, i)).children.push({ name: f.path.slice(i + 1), path: f.path, file: f, children: [], isDir: false });
  }
  const sort = (n: TreeNode) => {
    n.children.sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name));
    n.children.forEach(sort);
  };
  sort(root);
  return root;
}

export type FileAction = 'run' | 'rename' | 'move' | 'copy' | 'delete' | 'download' | 'new-file' | 'new-folder' | 'upload-here';

interface Props {
  root: TreeNode;
  testsByFile: Map<string, TestCase[]>;
  selectedFileId: string | null;
  selectedTestId: string | null;
  checkedTests: Set<string>;
  onToggleTests: (ids: string[], on: boolean) => void;
  onOpenFile: (f: RepoFile) => void;
  onOpenTest: (t: TestCase) => void;
  onAction: (a: FileAction, node: TreeNode) => void;
  onDropFile: (fileId: string, targetFolder: string) => void;
  canWrite: boolean;
  canRun: boolean;
  filter: (t: TestCase) => boolean;
  /** search text: when set, all folders are expanded */
  expandAll: boolean;
}

function testsUnder(node: TreeNode, byFile: Map<string, TestCase[]>, filter: (t: TestCase) => boolean): TestCase[] {
  if (!node.isDir) return (node.file && byFile.get(node.file.id)?.filter(filter)) ?? [];
  return node.children.flatMap((c) => testsUnder(c, byFile, filter));
}

export function FileTree(props: Props) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [openFiles, setOpenFiles] = useState<Set<string>>(new Set());
  const [dragOver, setDragOver] = useState<string | null>(null);
  const toggle = (set: Set<string>, key: string) => {
    const n = new Set(set);
    if (n.has(key)) n.delete(key);
    else n.add(key);
    return n;
  };

  const render = (node: TreeNode, depth: number): React.ReactNode => {
    const tests = testsUnder(node, props.testsByFile, props.filter);
    const checkedCount = tests.filter((t) => props.checkedTests.has(t.id)).length;
    const checkState = !tests.length ? false : checkedCount === tests.length ? true : checkedCount ? 'indeterminate' : false;
    const pad = { paddingLeft: depth * 12 + 4 };

    if (node.isDir) {
      if (!props.expandAll && node.path && !tests.length && !node.children.length && !node.file) return null;
      const isOpen = props.expandAll || !collapsed.has(node.path);
      return (
        <li key={`d:${node.path}`} role="treeitem" aria-expanded={isOpen} aria-selected={false}>
          {node.path && (
            <ContextMenu>
              <ContextMenuTrigger asChild>
                <div
                  className={cn('group flex h-7 items-center gap-1 rounded-sm pr-2 text-sm hover:bg-accent', dragOver === node.path && 'bg-primary/15 ring-1 ring-primary')}
                  style={pad}
                  onDragOver={(e) => {
                    if (!props.canWrite) return;
                    e.preventDefault();
                    setDragOver(node.path);
                  }}
                  onDragLeave={() => setDragOver(null)}
                  onDrop={(e) => {
                    setDragOver(null);
                    const id = e.dataTransfer.getData('text/x-testhub-file');
                    if (id) props.onDropFile(id, node.path);
                  }}
                >
                  <Checkbox checked={checkState} disabled={!tests.length} onCheckedChange={(v) => props.onToggleTests(tests.map((t) => t.id), v === true)} aria-label={`Select tests in ${node.name}`} />
                  <button className="flex min-w-0 flex-1 items-center gap-1 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring" onClick={() => setCollapsed((s) => toggle(s, node.path))}>
                    {isOpen ? <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" /> : <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />}
                    {isOpen ? <FolderOpen className="size-4 shrink-0 text-primary/80" /> : <Folder className="size-4 shrink-0 text-primary/80" />}
                    <span className="truncate">{node.name}</span>
                  </button>
                  {tests.length > 0 && <span className="text-[10px] tabular-nums text-muted-foreground">{tests.length}</span>}
                </div>
              </ContextMenuTrigger>
              <ContextMenuContent>
                {props.canRun && <ContextMenuItem onSelect={() => props.onAction('run', node)}>Run folder</ContextMenuItem>}
                {props.canWrite && (
                  <>
                    <ContextMenuItem onSelect={() => props.onAction('new-file', node)}>New file here…</ContextMenuItem>
                    <ContextMenuItem onSelect={() => props.onAction('new-folder', node)}>New folder here…</ContextMenuItem>
                    <ContextMenuItem onSelect={() => props.onAction('upload-here', node)}>Upload into folder…</ContextMenuItem>
                  </>
                )}
              </ContextMenuContent>
            </ContextMenu>
          )}
          {isOpen && (
            <ul role="group">
              {node.children.map((c) => render(c, node.path ? depth + 1 : depth))}
            </ul>
          )}
        </li>
      );
    }

    const f = node.file!;
    const fileTests = props.testsByFile.get(f.id)?.filter(props.filter) ?? [];
    if (props.expandAll && f.isTest && !fileTests.length) return null;
    const open = props.expandAll || openFiles.has(f.id);
    const worst = fileTests.find((t) => ['FAILED', 'ERROR', 'TIMEOUT'].includes(t.lastStatus ?? ''))?.lastStatus ?? (fileTests.length && fileTests.every((t) => t.lastStatus === 'PASSED') ? 'PASSED' : null);
    return (
      <li key={f.id} role="treeitem" aria-selected={props.selectedFileId === f.id} aria-expanded={f.isTest ? open : undefined}>
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <div
              draggable={props.canWrite}
              onDragStart={(e) => e.dataTransfer.setData('text/x-testhub-file', f.id)}
              className={cn('group flex h-7 items-center gap-1 rounded-sm pr-2 text-sm hover:bg-accent', props.selectedFileId === f.id && !props.selectedTestId && 'bg-accent')}
              style={pad}
            >
              {f.isTest ? (
                <Checkbox checked={checkState} disabled={!fileTests.length} onCheckedChange={(v) => props.onToggleTests(fileTests.map((t) => t.id), v === true)} aria-label={`Select tests in ${node.name}`} />
              ) : (
                <span className="w-4" />
              )}
              <button
                className="flex min-w-0 flex-1 items-center gap-1 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                onClick={() => {
                  props.onOpenFile(f);
                  if (f.isTest) setOpenFiles((s) => toggle(s, f.id));
                }}
              >
                {f.isTest ? open ? <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" /> : <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" /> : <span className="w-3.5" />}
                {f.isTest ? <FileCode2 className="size-4 shrink-0 text-running" /> : <FileText className="size-4 shrink-0 text-muted-foreground" />}
                <span className="truncate">{node.name}</span>
              </button>
              {f.isTest && <StatusIcon status={worst} title />}
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent>
            {props.canRun && f.isTest && <ContextMenuItem onSelect={() => props.onAction('run', node)}>Run file</ContextMenuItem>}
            <ContextMenuItem onSelect={() => props.onAction('download', node)}>Download</ContextMenuItem>
            {props.canWrite && (
              <>
                <ContextMenuSeparator />
                <ContextMenuItem onSelect={() => props.onAction('rename', node)}>Rename…</ContextMenuItem>
                <ContextMenuItem onSelect={() => props.onAction('move', node)}>Move…</ContextMenuItem>
                <ContextMenuItem onSelect={() => props.onAction('copy', node)}>Duplicate</ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem variant="destructive" onSelect={() => props.onAction('delete', node)}>
                  Delete
                </ContextMenuItem>
              </>
            )}
          </ContextMenuContent>
        </ContextMenu>
        {f.isTest && open && (
          <ul role="group">
            {fileTests.map((t) => (
              <li key={t.id} role="treeitem" aria-selected={props.selectedTestId === t.id}>
                <div className={cn('flex h-6 items-center gap-1.5 rounded-sm pr-2 text-[13px] hover:bg-accent', props.selectedTestId === t.id && 'bg-accent')} style={{ paddingLeft: (depth + 1) * 12 + 22 }}>
                  <Checkbox checked={props.checkedTests.has(t.id)} onCheckedChange={(v) => props.onToggleTests([t.id], v === true)} aria-label={`Select ${t.title}`} />
                  <StatusIcon status={t.lastStatus} title />
                  <button className="min-w-0 flex-1 truncate text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring" onClick={() => props.onOpenTest(t)} title={t.fullTitle}>
                    {t.titlePath.length > 1 && <span className="text-muted-foreground">{t.titlePath.slice(0, -1).join(' › ')} › </span>}
                    {t.title}
                  </button>
                  <span className="font-mono text-[10px] text-muted-foreground">:{t.line}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </li>
    );
  };

  return (
    <ul role="tree" aria-label="Test files" className="py-1 text-sm">
      {props.root.children.map((c) => render(c, 0))}
    </ul>
  );
}
