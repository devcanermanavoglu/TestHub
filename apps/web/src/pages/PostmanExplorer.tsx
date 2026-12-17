import '@/lib/monaco';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Editor from '@monaco-editor/react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Folder,
  Link2,
  Play,
  Search,
  Trash2,
  Upload,
  Webhook,
  X,
} from 'lucide-react';
import {
  Badge,
  Button,
  Checkbox,
  cn,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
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
import { useCollections, useCurrentProject, useEnvironments, useProject } from '@/lib/queries';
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

// Transparent 1×1 image, used to hide the browser's own drag image.
const EMPTY_DRAG_IMAGE = Object.assign(new Image(), {
  src: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
});

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
type Draft = {
  method: string;
  url: string;
  headers: { key: string; value: string; disabled?: boolean }[];
  body: string;
  prerequest: string;
  test: string;
};

function toDraft(data: PmJsonItem, item: PmItem): Draft {
  const req = (typeof data.request === 'object' ? data.request : { url: data.request }) as
    | PmRequest
    | undefined;
  return {
    method: req?.method ?? item.method ?? 'GET',
    url: typeof req?.url === 'string' ? req.url : (req?.url?.raw ?? item.url ?? ''),
    headers: (req?.header ?? []).map((h) => ({
      key: h.key,
      value: h.value ?? '',
      ...(h.disabled ? { disabled: true } : {}),
    })),
    body: req?.body?.raw ?? (req?.body ? JSON.stringify(req.body, null, 2) : ''),
    prerequest: scriptText(data, 'prerequest'),
    test: scriptText(data, 'test'),
  };
}

/** Adds or updates one variable in the selected environment without leaving the request editor. */
function EnvVarBar({
  envId,
  onSaved,
  prefill,
}: {
  envId: string;
  onSaved: () => void;
  prefill: { key: string; value: string; n: number } | null;
}) {
  const [key, setKey] = useState('');
  const [value, setValue] = useState('');
  const valueRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!prefill) return;
    setKey(prefill.key);
    setValue(prefill.value);
    valueRef.current?.focus();
  }, [prefill]);
  const [secret, setSecret] = useState(false);
  const save = useMutation({
    mutationFn: () =>
      api.put(`/environments/${envId}/variables`, { key: key.trim(), value, isSecret: secret }),
    onSuccess: () => {
      toast.success(`{{${key.trim()}}} saved to environment`);
      setKey('');
      setValue('');
      onSaved();
    },
    onError: errToast,
  });
  return (
    <form
      className="flex flex-wrap items-center gap-2 border-t border-border px-3 py-2 text-xs"
      onSubmit={(e) => {
        e.preventDefault();
        if (key.trim()) save.mutate();
      }}
    >
      <span className="text-muted-foreground">Environment variable</span>
      <Input
        className="h-7 w-36 font-mono text-xs"
        placeholder="key, e.g. email"
        value={key}
        onChange={(e) => setKey(e.target.value)}
        aria-label="Variable key"
      />
      <Input
        className="h-7 w-48 font-mono text-xs"
        type={secret ? 'password' : 'text'}
        placeholder="value"
        ref={valueRef}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        aria-label="Variable value"
      />
      <label className="flex items-center gap-1">
        <Checkbox checked={secret} onCheckedChange={(c) => setSecret(c === true)} /> secret
      </label>
      <Button size="sm" type="submit" disabled={!key.trim() || save.isPending}>
        Save variable
      </Button>
      <span className="text-muted-foreground">Use it as {'{{key}}'} or pm.environment.get('key').</span>
    </form>
  );
}

type MonacoEditor = Parameters<NonNullable<React.ComponentProps<typeof Editor>['onMount']>>[0];

/**
 * Editor with a "Choose variable…" right-click action: it opens a searchable list of the
 * environment / collection variables and inserts the picked one at the cursor (replacing any selection).
 */
function VarEditor({
  vars,
  format,
  ...props
}: React.ComponentProps<typeof Editor> & {
  vars: { key: string; info: string }[];
  format: (key: string) => string;
}) {
  const [mounted, setMounted] = useState<{
    ed: MonacoEditor;
    monaco: Parameters<NonNullable<React.ComponentProps<typeof Editor>['onMount']>>[1];
  } | null>(null);
  const latest = useRef({ vars, format });
  latest.current = { vars, format };
  // Hover on {{key}} / pm.variables.get('key') shows the value (read-only).
  useEffect(() => {
    if (!mounted) return;
    const { ed, monaco } = mounted;
    const hover = monaco.languages.registerHoverProvider(props.language ?? 'plaintext', {
      provideHover: (model, pos) => {
        if (model !== ed.getModel()) return null;
        const line = model.getLineContent(pos.lineNumber);
        for (const m of line.matchAll(
          /\{\{([\w.-]+)\}\}|pm\.(?:variables|environment|collectionVariables)\.get\(\s*['"`]([\w.-]+)['"`]\s*\)/g,
        )) {
          const start = m.index + 1;
          if (pos.column < start || pos.column > start + m[0].length) continue;
          const key = m[1] ?? m[2];
          const info =
            latest.current.vars.find((v) => v.key === key)?.info ?? 'Not set: define it in the environment';
          return {
            range: new monaco.Range(pos.lineNumber, start, pos.lineNumber, start + m[0].length),
            contents: [{ value: `**${key}**` }, { value: '`' + info.replace(/`/g, "'") + '`' }],
          };
        }
        return null;
      },
    });
    return () => hover.dispose();
  }, [mounted, props.language]);
  useEffect(() => {
    if (!mounted || props.options?.readOnly) return;
    const { ed, monaco } = mounted;
    let picking = false;
    // Completion providers are global per language: answer only for this editor, and only right after the action.
    const provider = monaco.languages.registerCompletionItemProvider(props.language ?? 'plaintext', {
      provideCompletionItems: (model) => {
        if (!picking || model !== ed.getModel()) return { suggestions: [] };
        picking = false;
        const sel = ed.getSelection()!;
        const typed = model.getValueInRange(sel);
        return {
          suggestions: latest.current.vars.map((v, i) => ({
            label: { label: v.key, description: v.info },
            kind: monaco.languages.CompletionItemKind.Variable,
            insertText: latest.current.format(v.key),
            filterText: typed + v.key,
            sortText: String(i).padStart(4, '0'),
            range: sel,
          })),
        };
      },
    });
    const action = ed.addAction({
      id: 'testhub.chooseVar',
      label: 'Choose variable…',
      contextMenuGroupId: '0_testhub_vars',
      contextMenuOrder: 0,
      run: (e) => {
        if (!latest.current.vars.length)
          return void toast.error('No variables yet: save one to the environment first');
        picking = true;
        e.focus();
        e.trigger('testhub', 'editor.action.triggerSuggest', {});
      },
    });
    return () => {
      provider.dispose();
      action.dispose();
    };
  }, [mounted, props.language, props.options?.readOnly]);
  return (
    <Editor
      {...props}
      className={cn('var-editor', props.className)}
      onMount={(e, m) => {
        setMounted({ ed: e, monaco: m });
        props.onMount?.(e, m);
      }}
    />
  );
}

/** Variable badge: hover shows where the value comes from; click edits it in the selected environment. */
function VarBadge({
  name,
  info,
  current,
  envId,
  projectId,
  canEdit,
  onSaved,
}: {
  name: string;
  info: string;
  current: string;
  envId: string;
  projectId: string;
  canEdit: boolean;
  onSaved: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const save = useMutation({
    mutationFn: async () => {
      // No environment yet: create one so the value has somewhere to live.
      const id =
        envId ||
        (await api.post<{ id: string }>(`/projects/${projectId}/environments`, { name: 'Default' })).id;
      return api.put(`/environments/${id}/variables`, { key: name, value });
    },
    onSuccess: () => {
      toast.success(`{{${name}}} saved to environment`);
      setOpen(false);
      onSaved();
    },
    onError: errToast,
  });
  const badge = (
    <Badge variant="outline" className={canEdit ? 'cursor-pointer' : 'cursor-help'}>
      {`{{${name}}}`}
    </Badge>
  );
  if (!canEdit) return <Tooltip content={<span className="font-mono text-xs">{info}</span>}>{badge}</Tooltip>;
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setValue(current);
      }}
    >
      <Tooltip content={<span className="font-mono text-xs">{info} · click to edit</span>}>
        <PopoverTrigger asChild>
          <button type="button">{badge}</button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent className="w-80 space-y-2 text-xs">
        <div className="font-mono">{`{{${name}}}`}</div>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <Input
            autoFocus
            className="h-7 font-mono text-xs"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={info.includes('secret') ? 'new secret value' : 'value'}
            aria-label={`${name} value`}
          />
          <Button size="sm" type="submit" disabled={save.isPending}>
            Save
          </Button>
        </form>
        <p className="text-muted-foreground">
          {envId
            ? 'Saved to the selected environment; it overrides the collection value.'
            : 'No environment yet: a "Default" environment is created.'}
        </p>
      </PopoverContent>
    </Popover>
  );
}

type SentItem = {
  status: string;
  durationMs: number | null;
  errorMessage: string | null;
  details: {
    response?: {
      code: number;
      status: string;
      responseTime: number;
      headers: { key: string; value: string }[];
      body: string;
    } | null;
    console?: string[];
  };
};
/**
 * Same text as JSON.stringify(v, null, 2), plus the JS path and value each line belongs to,
 * so a right-click on a line knows which field it is.
 */
export function prettyWithPaths(root: unknown) {
  const lines: string[] = [];
  const paths: (string | null)[] = [];
  const values: unknown[] = [];
  const seg = (k: string) => (/^[A-Za-z_$][\w$]*$/.test(k) ? `.${k}` : `[${JSON.stringify(k)}]`);
  const walk = (v: unknown, path: string, indent: string, prefix: string, comma: string) => {
    const push = (text: string) => {
      lines.push(text);
      paths.push(path || null);
      values.push(v);
    };
    const entries = Array.isArray(v)
      ? v.map((x, i) => [String(i), x, `${path}[${i}]`, ''] as const)
      : v && typeof v === 'object'
        ? Object.entries(v).map(([k, x]) => [k, x, `${path}${seg(k)}`, `${JSON.stringify(k)}: `] as const)
        : null;
    if (!entries || !entries.length)
      return push(
        `${indent}${prefix}${entries ? (Array.isArray(v) ? '[]' : '{}') : JSON.stringify(v)}${comma}`,
      );
    push(`${indent}${prefix}${Array.isArray(v) ? '[' : '{'}`);
    entries.forEach(([, x, p, pre], i) => walk(x, p, indent + '  ', pre, i < entries.length - 1 ? ',' : ''));
    lines.push(`${indent}${Array.isArray(v) ? ']' : '}'}${comma}`);
    paths.push(path || null);
    values.push(v);
  };
  walk(root, '', '', '', '');
  return { text: lines.join('\n'), paths, values };
}

const JS_PATH = /^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*|\[\d+\])*$/;

/** Response of the last Send, plus a helper that writes a pm.environment.set(...) line into the Tests script. */
function ResponsePanel({
  sent,
  theme,
  onExtract,
  onAddEnv,
}: {
  sent: SentItem | null;
  theme: string;
  onExtract: (line: string) => void;
  onAddEnv: (key: string, value: string) => void;
}) {
  const [path, setPath] = useState('');
  const [key, setKey] = useState('');
  // Monaco actions are registered once: read the latest props through a ref.
  const latest = useRef({ map: null as ReturnType<typeof prettyWithPaths> | null, onExtract, onAddEnv });
  if (!sent)
    return (
      <p className="p-3 text-sm text-muted-foreground">
        Press Send to run this request in the sandbox. Variables your scripts set with pm.environment.set(...)
        are saved to the selected environment.
      </p>
    );
  const r = sent.details.response;
  const body = r?.body ?? '';
  let pretty = body;
  let map: ReturnType<typeof prettyWithPaths> | null = null;
  try {
    map = prettyWithPaths(JSON.parse(body));
    pretty = map.text;
  } catch {
    /* not JSON */
  }
  latest.current = { map, onExtract, onAddEnv };
  const ok = JS_PATH.test(path) && /^[A-Za-z_][A-Za-z0-9_.-]*$/.test(key);
  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-3 py-2 text-xs">
        {r ? (
          <>
            <Badge variant={r.code < 400 ? 'success' : 'destructive'}>
              {r.code} {r.status}
            </Badge>
            <span className="text-muted-foreground">{r.responseTime} ms</span>
          </>
        ) : (
          <Badge variant="destructive">No response</Badge>
        )}
        {sent.errorMessage && <span className="break-all text-destructive">{sent.errorMessage}</span>}
      </div>
      <form
        className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2 text-xs"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ok) return;
          onExtract(`pm.environment.set('${key}', pm.response.json().${path});`);
          toast.success(`Added to Tests: next Send saves {{${key}}}`);
          setPath('');
          setKey('');
        }}
      >
        <span className="text-muted-foreground">Save from response</span>
        <Input
          className="h-7 w-48 font-mono text-xs"
          placeholder="JSON path, e.g. data.token"
          value={path}
          onChange={(e) => setPath(e.target.value)}
          aria-label="JSON path"
        />
        <span className="text-muted-foreground">as</span>
        <Input
          className="h-7 w-36 font-mono text-xs"
          placeholder="accessToken"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          aria-label="Variable key"
        />
        <Button size="sm" variant="outline" type="submit" disabled={!ok}>
          Add to Tests
        </Button>
      </form>
      <div className="min-h-0 flex-1">
        <Editor
          value={pretty}
          language={pretty !== body || /^\s*[[{]/.test(body) ? 'json' : 'plaintext'}
          theme={theme === 'dark' ? 'vs-dark' : 'light'}
          options={{
            readOnly: true,
            minimap: { enabled: false },
            fontSize: 12,
            fontFamily: 'JetBrains Mono, monospace',
            scrollBeyondLastLine: false,
            lineNumbers: 'off',
          }}
          onMount={(ed) => {
            const at = () => {
              const pos = ed.getPosition();
              const m = latest.current.map;
              if (!pos || !m) return null;
              const path = m.paths[pos.lineNumber - 1];
              const value = m.values[pos.lineNumber - 1];
              if (!path) return null;
              const name = /(?:\.([A-Za-z_$][\w$]*)|\["([^"]+)"\])$/.exec(path);
              const sel = ed.getModel()?.getValueInRange(ed.getSelection()!) ?? '';
              return {
                path,
                key: (name?.[1] ?? name?.[2] ?? 'value').replace(/[^A-Za-z0-9_.-]/g, '_'),
                value: sel || (typeof value === 'string' ? value : JSON.stringify(value)),
              };
            };
            ed.addAction({
              id: 'testhub.addEnv',
              label: 'Add to environment…',
              contextMenuGroupId: '0_testhub',
              contextMenuOrder: 1,
              run: () => {
                const f = at();
                if (f) latest.current.onAddEnv(f.key, f.value);
                else toast.error('Right-click a field of the JSON response');
              },
            });
            ed.addAction({
              id: 'testhub.extract',
              label: 'Save this field to environment on every Send',
              contextMenuGroupId: '0_testhub',
              contextMenuOrder: 2,
              run: () => {
                const f = at();
                if (!f) return void toast.error('Right-click a field of the JSON response');
                latest.current.onExtract(`pm.environment.set('${f.key}', pm.response.json()${f.path});`);
                toast.success(`Added to Tests: every Send saves {{${f.key}}}`);
              },
            });
          }}
        />
      </div>
    </div>
  );
}

function RequestDetail({
  collectionId,
  projectId,
  item,
  theme,
  canWrite,
  canEnv,
  canRun,
}: {
  collectionId: string;
  projectId: string;
  item: PmItem;
  theme: string;
  canWrite: boolean;
  canEnv: boolean;
  canRun: boolean;
}) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['pm-item', collectionId, item.itemId],
    queryFn: () =>
      api.get<PmJsonItem>(`/collections/${collectionId}/items/${encodeURIComponent(item.itemId)}`),
  });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [tab, setTab] = useState('headers');
  const [sent, setSent] = useState<SentItem | null>(null);
  const [prefill, setPrefill] = useState<{ key: string; value: string; n: number } | null>(null);
  const envs = useEnvironments(projectId);
  const [envPick, setEnvPick] = useState<string | null>(() => localStorage.getItem(`pm-env:${projectId}`));
  const envId = envs.data?.some((e) => e.id === envPick) ? envPick! : (envs.data?.[0]?.id ?? '');
  const envQ = useQuery({
    queryKey: ['environment', envId],
    queryFn: () =>
      api.get<{ variables: { key: string; value: string | null; isSecret: boolean }[] }>(
        `/environments/${envId}`,
      ),
    enabled: !!envId,
  });
  const save = useMutation({
    mutationFn: (d: Draft) =>
      api.put<{ version: number }>(
        `/collections/${collectionId}/items/${encodeURIComponent(item.itemId)}`,
        d,
      ),
    onSuccess: (r) => {
      toast.success(`Saved as version ${r.version}`);
      setDraft(null);
      qc.invalidateQueries({ queryKey: ['pm-item', collectionId] });
      qc.invalidateQueries({ queryKey: ['collection', collectionId] });
      qc.invalidateQueries({ queryKey: ['collections'] });
    },
    onError: errToast,
  });
  const send = useMutation({
    mutationFn: async (d: Draft) => {
      if (draft) await save.mutateAsync(d);
      const ex = await api.post<{ id: string }>('/executions', {
        projectId,
        target: { type: 'postman', collectionId, itemIds: [item.itemId] },
        environmentId: envId || undefined,
        config: { persistEnvironment: canEnv },
        name: `Send · ${item.name}`,
      });
      for (let i = 0; i < 120; i++) {
        await new Promise((r) => setTimeout(r, 1000));
        const e = await api.get<{ finishedAt: string | null }>(`/executions/${ex.id}`);
        if (e.finishedAt) break;
      }
      const items = await api.get<SentItem[] | { items: SentItem[] }>(`/executions/${ex.id}/items`);
      const list = Array.isArray(items) ? items : items.items;
      return (
        list[list.length - 1] ?? {
          status: 'ERROR',
          durationMs: null,
          errorMessage: 'The request did not run: see Çalıştırma Geçmişi for the log.',
          details: {},
        }
      );
    },
    onSuccess: (r) => {
      setSent(r);
      qc.invalidateQueries({ queryKey: ['environment', envId] });
      qc.invalidateQueries({ queryKey: ['collection', collectionId] });
    },
    onError: errToast,
  });
  if (q.isLoading) return <LoadingRows rows={6} />;
  if (q.error || !q.data) return <ErrorState error={q.error} />;
  const d = draft ?? toDraft(q.data, item);
  const colVars =
    (q.data as PmJsonItem & { collectionVariables?: { key: string; value?: unknown }[] })
      .collectionVariables ?? [];
  const varValue = (name: string) => {
    const ev = envQ.data?.variables.find((v) => v.key === name);
    if (ev) return ev.isSecret ? '' : (ev.value ?? '');
    const cv = String(colVars.find((v) => v.key === name)?.value ?? '');
    return cv === '••••••' ? '' : cv;
  };
  const varInfo = (name: string) => {
    const ev = envQ.data?.variables.find((v) => v.key === name);
    if (ev) return ev.isSecret ? 'Environment: •••••• (secret)' : `Environment: ${ev.value ?? ''}`;
    const cv = colVars.find((v) => v.key === name);
    if (cv) return `Collection: ${String(cv.value ?? '')}`;
    return item.setsVariables.includes(name)
      ? 'Set by this request at run time'
      : 'Not set: define it in the environment, or set it from another request';
  };
  const set = (patch: Partial<Draft>) => setDraft({ ...d, ...patch });
  const setHeader = (i: number, patch: Partial<Draft['headers'][number]>) =>
    set({ headers: d.headers.map((h, j) => (j === i ? { ...h, ...patch } : h)) });
  const editorOpts = {
    readOnly: !canWrite,
    suggestFontSize: 13,
    suggestLineHeight: 26,
    minimap: { enabled: false },
    fontSize: 12,
    fontFamily: 'JetBrains Mono, monospace',
    scrollBeyondLastLine: false,
    lineNumbers: 'off' as const,
  };
  const varNames = [
    ...new Set([...(envQ.data?.variables.map((v) => v.key) ?? []), ...colVars.map((v) => v.key)]),
  ]
    .sort()
    .map((key) => ({ key, info: varInfo(key) }));
  const editor = (value: string, language: string, onChange: (v: string) => void) => (
    <VarEditor
      vars={varNames}
      format={language === 'javascript' ? (k) => `pm.variables.get('${k}')` : (k) => `{{${k}}}`}
      value={value}
      language={language}
      theme={theme === 'dark' ? 'vs-dark' : 'light'}
      options={editorOpts}
      onChange={(v) => onChange(v ?? '')}
    />
  );

  return (
    <div className="flex h-full flex-col">
      <div className="space-y-2 border-b border-border p-3">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <div className="text-xs text-muted-foreground">
              {item.folderPath.join(' / ') || 'Collection root'}
            </div>
            <h2 className="font-medium">{item.name}</h2>
          </div>
          {envs.data && envs.data.length > 0 && (
            <Select
              value={envId}
              onValueChange={(v) => {
                setEnvPick(v);
                localStorage.setItem(`pm-env:${projectId}`, v);
              }}
            >
              <SelectTrigger className="h-8 w-44 text-xs" aria-label="Environment">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {envs.data.map((e) => (
                  <SelectItem key={e.id} value={e.id}>
                    {e.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {canRun && (
            <Button size="sm" onClick={() => send.mutate(d)} disabled={send.isPending || save.isPending}>
              <Play className="size-3.5" /> {send.isPending ? 'Sending…' : 'Send'}
            </Button>
          )}
          {canWrite && draft && (
            <>
              <Button size="sm" variant="ghost" onClick={() => setDraft(null)} disabled={save.isPending}>
                Discard
              </Button>
              <Button size="sm" onClick={() => save.mutate(d)} disabled={save.isPending}>
                Save
              </Button>
            </>
          )}
        </div>
        <div className="flex items-center gap-2 rounded-md border border-border bg-muted/40 px-2 py-1 font-mono text-xs">
          {canWrite ? (
            <select
              className="bg-transparent font-semibold"
              value={d.method}
              onChange={(e) => set({ method: e.target.value })}
              aria-label="Method"
            >
              {METHODS.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          ) : (
            <MethodBadge method={d.method} />
          )}
          <input
            className="min-w-0 flex-1 bg-transparent py-0.5 outline-none"
            value={d.url}
            readOnly={!canWrite}
            onChange={(e) => set({ url: e.target.value })}
            aria-label="URL"
          />
        </div>
        {(!!item.usesVariables.length || !!item.setsVariables.length) && (
          <div className="flex flex-wrap gap-1 text-[11px]">
            {item.setsVariables.map((v) => (
              <Badge key={`s${v}`} variant="success" title="Set by this request's scripts">
                sets {v}
              </Badge>
            ))}
            {item.usesVariables.map((v) => (
              <VarBadge
                key={`u${v}`}
                name={v}
                info={varInfo(v)}
                current={varValue(v)}
                envId={envId}
                projectId={projectId}
                canEdit={canEnv}
                onSaved={() => {
                  qc.invalidateQueries({ queryKey: ['environment'] });
                  qc.invalidateQueries({ queryKey: ['environments', projectId] });
                }}
              />
            ))}
          </div>
        )}
      </div>
      <ResizablePanelGroup
        direction="vertical"
        autoSaveId="postman-request-response"
        className="min-h-0 flex-1"
      >
        <ResizablePanel defaultSize={55} minSize={20} className="flex flex-col">
          <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
            <TabsList className="px-3">
              <TabsTrigger value="headers">Headers ({d.headers.length})</TabsTrigger>
              <TabsTrigger value="body">Body</TabsTrigger>
              <TabsTrigger value="pre">Pre-request{d.prerequest ? ' •' : ''}</TabsTrigger>
              <TabsTrigger value="tests">Tests{d.test ? ' •' : ''}</TabsTrigger>
            </TabsList>
            <TabsContent value="headers" className="min-h-0 flex-1 overflow-y-auto p-3">
              <div className="space-y-1">
                {d.headers.map((h, i) => (
                  <div key={i} className="flex items-center gap-2">
                    {canWrite && (
                      <Checkbox
                        checked={!h.disabled}
                        onCheckedChange={(c) => setHeader(i, { disabled: c !== true || undefined })}
                        aria-label="Enabled"
                      />
                    )}
                    <Input
                      className="h-7 w-1/3 font-mono text-xs"
                      value={h.key}
                      readOnly={!canWrite}
                      onChange={(e) => setHeader(i, { key: e.target.value })}
                      aria-label="Header name"
                    />
                    <Input
                      className="h-7 flex-1 font-mono text-xs"
                      value={h.value}
                      readOnly={!canWrite}
                      onChange={(e) => setHeader(i, { value: e.target.value })}
                      aria-label="Header value"
                    />
                    {canWrite && (
                      <button
                        aria-label={`Remove ${h.key}`}
                        onClick={() => set({ headers: d.headers.filter((_, j) => j !== i) })}
                      >
                        <X className="size-3.5 text-muted-foreground hover:text-destructive" />
                      </button>
                    )}
                  </div>
                ))}
                {!d.headers.length && <p className="text-sm text-muted-foreground">No headers.</p>}
                {canWrite && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => set({ headers: [...d.headers, { key: '', value: '' }] })}
                  >
                    Add header
                  </Button>
                )}
              </div>
            </TabsContent>
            <TabsContent value="body" className="min-h-0 flex-1">
              {editor(d.body, /^\s*[[{]/.test(d.body) ? 'json' : 'plaintext', (body) => set({ body }))}
            </TabsContent>
            <TabsContent value="pre" className="min-h-0 flex-1">
              {editor(d.prerequest, 'javascript', (prerequest) => set({ prerequest }))}
            </TabsContent>
            <TabsContent value="tests" className="min-h-0 flex-1">
              {editor(d.test, 'javascript', (test) => set({ test }))}
            </TabsContent>
          </Tabs>
        </ResizablePanel>
        <ResizableHandle />
        <ResizablePanel defaultSize={45} minSize={15} className="flex flex-col">
          <div className="border-b border-border px-3 py-1.5 text-xs font-medium text-muted-foreground">
            Response
          </div>
          <div className="min-h-0 flex-1">
            <ResponsePanel
              sent={sent}
              theme={theme}
              onExtract={(line) =>
                set({ test: d.test ? `${d.test.replace(/\s*$/, '')}\n${line}\n` : `${line}\n` })
              }
              onAddEnv={(key, value) =>
                canEnv && envId
                  ? setPrefill({ key, value, n: Date.now() })
                  : toast.error('Create an environment under Ortamlar first (needs environments:manage)')
              }
            />
          </div>
        </ResizablePanel>
      </ResizablePanelGroup>
      {canEnv && envId && (
        <EnvVarBar
          envId={envId}
          prefill={prefill}
          onSaved={() => qc.invalidateQueries({ queryKey: ['environment', envId] })}
        />
      )}
      {canEnv && envs.data && !envs.data.length && (
        <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
          No environments yet: create one under Ortamlar to store variables like email and password.
        </p>
      )}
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
  const detail = useQuery({
    queryKey: ['collection', col?.id],
    queryFn: () => api.get<CollectionDetail>(`/collections/${col!.id}`),
    enabled: !!col,
  });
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
  const requestsUnder = (i: PmItem): PmItem[] =>
    i.isFolder ? (children.get(i.itemId) ?? []).flatMap(requestsUnder) : [i];
  const s = search.trim().toLowerCase();
  const matches = (i: PmItem): boolean =>
    !s ||
    (i.isFolder
      ? requestsUnder(i).some(matches)
      : `${i.name} ${i.url ?? ''} ${i.method ?? ''}`.toLowerCase().includes(s));

  const upload = useMutation({
    mutationFn: ({ file, kind }: { file: File; kind: 'collection' | 'env' | 'data' }) => {
      const fd = new FormData();
      fd.append('file', file, file.name);
      if (kind === 'collection') {
        if (importMode === 'version' && col) fd.append('collectionId', col.id);
        return api.post<{
          collectionId: string;
          version: number;
          name: string;
          requests: number;
          folders: number;
        }>(`/projects/${project!.id}/postman/import`, fd);
      }
      if (kind === 'env')
        return api.post<{ environmentId: string; variables: number }>(
          `/projects/${project!.id}/postman/environments/import`,
          fd,
        );
      return api.post(`/collections/${col!.id}/data-files`, fd);
    },
    onSuccess: (r, { kind }) => {
      if (kind === 'collection') {
        const res = r as {
          collectionId: string;
          version: number;
          name: string;
          requests: number;
          folders: number;
        };
        toast.success(`Imported "${res.name}" v${res.version}`, {
          description: `${res.requests} requests in ${res.folders} folders`,
        });
        setColId(res.collectionId);
        setSelected(null);
        setChecked(new Set());
        qc.invalidateQueries({ queryKey: ['collections', project?.id] });
        qc.invalidateQueries({ queryKey: ['collection', res.collectionId] });
      } else if (kind === 'env') {
        toast.success(`Environment imported (${(r as { variables: number }).variables} variables)`, {
          description: 'Secret-looking values were stored encrypted.',
        });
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

  const reorder = useMutation({
    mutationFn: (v: { parentItemId: string | null; itemIds: string[] }) =>
      api.post(`/collections/${col!.id}/reorder`, v),
    // Show the new order (and numbers) right away instead of waiting for the save.
    onMutate: (v) =>
      qc.setQueryData<CollectionDetail>(
        ['collection', col?.id],
        (d) =>
          d && {
            ...d,
            items: d.items.map((x) =>
              v.itemIds.includes(x.itemId) ? { ...x, order: v.itemIds.indexOf(x.itemId) } : x,
            ),
          },
      ),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['collection', col?.id] });
      qc.invalidateQueries({ queryKey: ['collections'] });
    },
    onError: errToast,
  });
  // Drag and drop reorders siblings only (same folder); off while searching, since hidden rows would be lost.
  const canDrag = canWrite && !s && !reorder.isPending;
  const [drag, setDrag] = useState<{ id: string; over?: string; after?: boolean } | null>(null);
  const [ghost, setGhost] = useState<{
    x: number;
    y: number;
    dx: number;
    dy: number;
    w: number;
    pad: string;
  } | null>(null);
  const dragging = !!drag;
  useEffect(() => {
    if (!dragging) return setGhost(null);
    const move = (e: DragEvent) => {
      if (!e.clientX && !e.clientY) return;
      setGhost((g) => g && { ...g, x: e.clientX, y: e.clientY });
    };
    document.addEventListener('dragover', move, true); // capture: rows stop propagation
    return () => document.removeEventListener('dragover', move, true);
  }, [dragging]);
  const dragProps = (i: PmItem) =>
    canDrag
      ? {
          draggable: true,
          onDragStart: (e: React.DragEvent) => {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', i.itemId);
            // The browser's drag image is a frozen snapshot, so its number cannot change: hide it and draw a
            // look-alike copy of the row (same size, same grab point) whose number follows the drop position.
            e.dataTransfer.setDragImage(EMPTY_DRAG_IMAGE, 0, 0);
            const r = e.currentTarget.getBoundingClientRect();
            setGhost({
              x: e.clientX,
              y: e.clientY,
              dx: e.clientX - r.left,
              dy: e.clientY - r.top,
              w: r.width,
              pad: (e.currentTarget as HTMLElement).style.paddingLeft,
            });
            setDrag({ id: i.itemId });
          },
          onDragOver: (e: React.DragEvent) => {
            const src = drag && items.find((x) => x.itemId === drag.id);
            if (!src || src.parentItemId !== i.parentItemId || src.itemId === i.itemId) return;
            e.preventDefault();
            e.stopPropagation();
            const r = e.currentTarget.getBoundingClientRect();
            const after = e.clientY > r.top + r.height / 2;
            if (drag.over !== i.itemId || drag.after !== after) setDrag({ ...drag, over: i.itemId, after });
          },
          onDrop: (e: React.DragEvent) => {
            e.preventDefault();
            e.stopPropagation();
            if (!drag?.over) return setDrag(null);
            const sibs = (children.get(i.parentItemId) ?? [])
              .map((x) => x.itemId)
              .filter((x) => x !== drag.id);
            sibs.splice(sibs.indexOf(drag.over) + (drag.after ? 1 : 0), 0, drag.id);
            const to = runOrder.get(drag.id);
            setDrag(null);
            reorder.mutate({ parentItemId: i.parentItemId, itemIds: sibs });
            if (to) toast.success(`Moved to #${to}`);
          },
          onDragEnd: () => setDrag(null),
        }
      : {};
  // Run order (1, 2, 3…) of every request, depth-first like Newman; while dragging it previews the order after the drop.
  const runOrder = useMemo(() => {
    const kids = (parent: string | null) => {
      const list = (children.get(parent) ?? []).map((x) => x.itemId);
      const src = drag?.over ? items.find((x) => x.itemId === drag.id) : null;
      if (!src || src.parentItemId !== parent) return list;
      const rest = list.filter((x) => x !== drag!.id);
      rest.splice(rest.indexOf(drag!.over!) + (drag!.after ? 1 : 0), 0, drag!.id);
      return rest;
    };
    const out = new Map<string, number>();
    const walk = (parent: string | null) => {
      for (const id of kids(parent)) {
        if (items.find((x) => x.itemId === id)?.isFolder) walk(id);
        else out.set(id, out.size + 1);
      }
    };
    walk(null);
    return out;
  }, [children, items, drag]);
  const dropLine = (i: PmItem) =>
    drag?.over === i.itemId &&
    (drag.after ? 'shadow-[inset_0_-2px_0_var(--primary)]' : 'shadow-[inset_0_2px_0_var(--primary)]');

  const renderItem = (i: PmItem, depth: number): React.ReactNode => {
    if (!matches(i)) return null;
    const pad = { paddingLeft: depth * 14 + 6 };
    if (i.isFolder) {
      const reqs = requestsUnder(i);
      const n = reqs.filter((r) => checked.has(r.itemId)).length;
      const open = !!s || !collapsed.has(i.itemId);
      return (
        <li key={i.itemId} role="treeitem" aria-expanded={open} aria-selected={false}>
          <div
            className={cn(
              'group flex h-7 items-center gap-1.5 rounded-sm pr-2 hover:bg-accent',
              canDrag && 'cursor-grab',
              dropLine(i),
            )}
            style={pad}
            {...dragProps(i)}
          >
            <Checkbox
              checked={!reqs.length ? false : n === reqs.length ? true : n ? 'indeterminate' : false}
              onCheckedChange={(v) =>
                toggle(
                  reqs.map((r) => r.itemId),
                  v === true,
                )
              }
              aria-label={`Select ${i.name}`}
            />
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
              {open ? (
                <ChevronDown className="size-3.5 text-muted-foreground" />
              ) : (
                <ChevronRight className="size-3.5 text-muted-foreground" />
              )}
              <Folder className="size-4 text-primary/80" />
              <span className="truncate">{i.name}</span>
            </button>
            {canRun && (
              <Tooltip content="Run folder">
                <button
                  className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                  aria-label={`Run folder ${i.name}`}
                  onClick={() =>
                    setRun({
                      target: { type: 'postman', collectionId: col!.id, itemIds: [i.itemId] },
                      title: `${col!.name} / ${i.name}`,
                    })
                  }
                >
                  <Play className="size-3.5 text-primary" />
                </button>
              </Tooltip>
            )}
          </div>
          {open && (
            <ul role="group">{(children.get(i.itemId) ?? []).map((c) => renderItem(c, depth + 1))}</ul>
          )}
        </li>
      );
    }
    return (
      <li key={i.itemId} role="treeitem" aria-selected={selected?.itemId === i.itemId}>
        <div
          className={cn(
            'group flex h-7 items-center gap-1.5 rounded-sm pr-2 hover:bg-accent',
            selected?.itemId === i.itemId && 'bg-accent',
            canDrag && 'cursor-grab',
            drag?.id === i.itemId && 'opacity-50',
            dropLine(i),
          )}
          style={pad}
          {...dragProps(i)}
        >
          <Checkbox
            checked={checked.has(i.itemId)}
            onCheckedChange={(v) => toggle([i.itemId], v === true)}
            aria-label={`Select ${i.name}`}
          />
          <button
            className="flex min-w-0 flex-1 items-center gap-1 text-left text-sm"
            onClick={() => setSelected(i)}
          >
            <span
              className={cn(
                'w-6 shrink-0 text-right font-mono text-[11px] tabular-nums text-muted-foreground',
                drag?.id === i.itemId && drag.over && 'font-semibold text-primary',
              )}
              title="Run order"
            >
              {runOrder.get(i.itemId)}
            </span>
            <MethodBadge method={i.method} />
            <span className="truncate">{i.name}</span>
          </button>
          {!!i.dependsOn.length && (
            <Tooltip
              content={`Uses variables set by: ${i.dependsOn.map((d) => items.find((x) => x.itemId === d)?.name ?? d).join(', ')}`}
            >
              <Link2 className="size-3.5 text-warning" aria-label="Has dependencies" />
            </Tooltip>
          )}
          {drag?.over === i.itemId && runOrder.has(drag.id) && (
            <Badge className="shrink-0 text-[10px]">
              #{runOrder.get(drag.id)} {drag.after ? 'below' : 'above'}
            </Badge>
          )}
          <StatusIcon status={i.lastStatus} title />
          {canRun && (
            <Tooltip content="Run request">
              <button
                className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                aria-label={`Run ${i.name}`}
                onClick={() =>
                  setRun({
                    target: { type: 'postman', collectionId: col!.id, itemIds: [i.itemId] },
                    title: `${col!.name} / ${i.name}`,
                  })
                }
              >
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
      <input
        ref={fileRef}
        type="file"
        accept=".json,application/json"
        className="sr-only"
        onChange={pick('collection')}
        aria-label="Collection file"
      />
      <input
        ref={envRef}
        type="file"
        accept=".json,application/json"
        className="sr-only"
        onChange={pick('env')}
        aria-label="Environment file"
      />
      <input
        ref={dataRef}
        type="file"
        accept=".csv,.json"
        className="sr-only"
        onChange={pick('data')}
        aria-label="Data file"
      />
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <Select
          value={col?.id ?? ''}
          onValueChange={(v) => (setColId(v), setSelected(null), setChecked(new Set()))}
        >
          <SelectTrigger className="w-56" aria-label="Collection">
            <SelectValue placeholder="No collections" />
          </SelectTrigger>
          <SelectContent>
            {cols.data?.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.name}{' '}
                <span className="text-muted-foreground">
                  v{c.version} · {c.requestCount}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="relative w-64">
          <Search className="absolute left-2 top-2 size-4 text-muted-foreground" />
          <Input
            className="pl-8"
            placeholder="Search requests…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search requests"
          />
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
              <Button
                variant="ghost"
                size="icon"
                aria-label="Download collection"
                onClick={() => void download(`/collections/${col.id}/download`).catch(errToast)}
              >
                <Download />
              </Button>
            </Tooltip>
          )}
          {col && canWrite && (
            <Tooltip content="Delete collection">
              <Button
                variant="ghost"
                size="icon"
                aria-label="Delete collection"
                onClick={() => setDeleting(true)}
              >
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
                    ? {
                        target: { type: 'postman', collectionId: col.id, itemIds: checkedIds },
                        title: `${checkedIds.length} request(s) from ${col.name}`,
                      }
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
        <EmptyState
          icon={Webhook}
          title="No Postman collections"
          description="Import a Postman v2.1 collection export (.json)."
          action={
            canWrite && (
              <Button onClick={() => fileRef.current?.click()}>
                <Upload /> Import collection
              </Button>
            )
          }
        />
      ) : (
        <ResizablePanelGroup direction="horizontal" autoSaveId="postman-explorer" className="min-h-0 flex-1">
          <ResizablePanel defaultSize={34} minSize={20}>
            <div className="flex h-full flex-col">
              <div className="flex items-center justify-between border-b border-border px-3 py-1.5 text-xs text-muted-foreground">
                <span>{items.filter((i) => !i.isFolder).length} requests</span>
                {checkedIds.length > 0 && (
                  <button
                    className="flex items-center gap-1 hover:text-foreground"
                    onClick={() => setChecked(new Set())}
                  >
                    <X className="size-3" /> clear {checkedIds.length}
                  </button>
                )}
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-1">
                {detail.isLoading ? (
                  <LoadingRows />
                ) : (
                  <ul role="tree" aria-label="Requests">
                    {(children.get(null) ?? []).map((i) => renderItem(i, 0))}
                  </ul>
                )}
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
              <RequestDetail
                key={selected.itemId}
                collectionId={col.id}
                projectId={project.id}
                item={selected}
                theme={theme}
                canWrite={canWrite}
                canEnv={can('environments:manage')}
                canRun={canRun}
              />
            ) : (
              <div className="space-y-2 p-6 text-sm">
                <h2 className="text-base font-medium">{col.name}</h2>
                {col.description && <p className="text-muted-foreground">{col.description}</p>}
                <p className="text-muted-foreground">
                  Version {detail.data?.version?.version ?? col.version} · updated {dateTime(col.updatedAt)}
                </p>
                <p className="text-muted-foreground">
                  Select a request to see its URL, headers, body and scripts. When you run individual
                  requests, collection- and folder-level scripts and variables are kept. If a request uses
                  variables set by another request (<Link2 className="inline size-3.5 text-warning" />
                  ), you get a warning before the run.
                </p>
              </div>
            )}
          </ResizablePanel>
        </ResizablePanelGroup>
      )}

      {drag &&
        ghost &&
        createPortal(
          <div
            className="pointer-events-none fixed z-50 flex h-7 items-center gap-1.5 rounded-sm bg-accent/80 pr-2 text-sm opacity-80"
            style={{
              left: ghost.x - ghost.dx,
              top: ghost.y - ghost.dy,
              width: ghost.w,
              paddingLeft: ghost.pad,
            }}
          >
            <Checkbox checked={checked.has(drag.id)} tabIndex={-1} aria-hidden />
            <span className="w-6 shrink-0 text-right font-mono text-[11px] font-semibold tabular-nums text-primary">
              {runOrder.get(drag.id)}
            </span>
            <MethodBadge method={items.find((x) => x.itemId === drag.id)?.method ?? null} />
            <span className="truncate">{items.find((x) => x.itemId === drag.id)?.name}</span>
          </div>,
          document.body,
        )}
      {run && (
        <RunDialog
          open
          onOpenChange={(o) => !o && setRun(null)}
          projectId={project.id}
          target={run.target}
          title={run.title}
        />
      )}
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete ${col?.name}?`}
        description="The collection is removed. Past executions and reports are kept."
        destructive
        confirmLabel="Delete"
        onConfirm={() => delCol.mutateAsync()}
      />
    </div>
  );
}
