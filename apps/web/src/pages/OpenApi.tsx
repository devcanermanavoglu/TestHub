import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Card,
  CardContent,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Input,
  cn,
  Textarea,
  toast,
} from '@testhub/ui';
import {
  ASSERTION_TYPES,
  HTTP_METHODS,
  isMutating,
  requestFromEndpoint,
  ruleId,
  TEST_CATEGORIES,
  type ApiRequest,
  type ApiTestCaseInput,
  type AssertionType,
  type OaEndpoint,
  type SpecDiff,
} from '@testhub/shared-types';
import { ChevronRight, FileCode } from 'lucide-react';
import { ExpectedStatus, TestCaseDetail } from '@/components/api/TestCaseDetail';
import { MethodBadge } from '@/components/status';
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LoadingRows,
  NoProjectState,
  PageHeader,
} from '@/components/common';
import { useT } from '@/lib/i18n';
import { api, apiUrl } from '@/lib/api';
import { useProjectCan } from '@/lib/auth';
import { useCurrentProject, useEnvironments, useProject } from '@/lib/queries';

type SourceRow = {
  id: string;
  name: string;
  baseUrl: string | null;
  url: string | null;
  testCaseCount: number;
  current?: { endpointCount: number };
};
type Case = ApiTestCaseInput & { id: string; orphaned?: boolean };
type Source = SourceRow & {
  endpoints: OaEndpoint[];
  testCases: Case[];
  pendingSyncId: string | null;
  version: { version: number } | null;
};
type Preview = { info: { title: string; specVersion: string }; endpoints: OaEndpoint[] };
type Sync = { id: string; diff: SpecDiff };
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

function ImportDialog({
  projectId,
  close,
  onImport,
}: {
  projectId: string;
  close: () => void;
  onImport: (id: string) => void;
}) {
  const [from, setFrom] = useState('url');
  const [url, setUrl] = useState('');
  const [content, setContent] = useState('');
  const [name, setName] = useState('');
  const [environmentId, setEnvironment] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const environments = useEnvironments(projectId);
  const input = { projectId, ...(from === 'url' ? { url } : { content }) };
  const preview = useMutation({
    mutationFn: () => api.post<Preview>('/openapi/preview', input),
    onSuccess(data) {
      setSelected(data.endpoints.map((item) => item.key));
    },
    onError: (error) => toast.error(errorText(error)),
  });
  const save = useMutation({
    mutationFn: () =>
      api.post<{ id: string }>('/openapi/import', {
        ...input,
        selected,
        name: name.trim() || undefined,
        environmentId: environmentId || undefined,
      }),
    onSuccess(data) {
      onImport(data.id);
    },
    onError: (error) => toast.error(errorText(error)),
  });
  const change = (changeInput: () => void) => {
    preview.reset();
    changeInput();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent size="lg" className="max-h-[85vh] overflow-auto">
        <DialogHeader>
          <DialogTitle>Import Swagger / OpenAPI</DialogTitle>
        </DialogHeader>
        <label className="grid gap-1 text-sm">
          Source
          <select
            className="rounded border bg-background p-2"
            value={from}
            onChange={(e) => change(() => setFrom(e.target.value))}
          >
            <option value="url">Swagger UI or spec URL</option>
            <option value="file">File or pasted document</option>
          </select>
        </label>
        {from === 'url' ? (
          <label className="grid gap-1 text-sm">
            URL
            <Input
              placeholder="http://demo:4000/api/docs"
              value={url}
              onChange={(e) => change(() => setUrl(e.target.value))}
            />
          </label>
        ) : (
          <>
            <Input
              type="file"
              aria-label="OpenAPI file"
              accept=".json,.yaml,.yml"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (file) {
                  const value = await file.text();
                  change(() => setContent(value));
                }
              }}
            />
            <Textarea
              aria-label="OpenAPI document"
              rows={8}
              value={content}
              onChange={(e) => change(() => setContent(e.target.value))}
            />
          </>
        )}
        <Button
          disabled={preview.isPending || !(from === 'url' ? url : content).trim()}
          onClick={() => preview.mutate()}
        >
          Preview endpoints
        </Button>
        {preview.data && (
          <>
            <label className="grid gap-1 text-sm">
              Source name
              <Input
                value={name}
                placeholder={preview.data.info.title}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label className="grid gap-1 text-sm">
              Add base URL to environment
              <select
                className="rounded border bg-background p-2"
                value={environmentId}
                onChange={(e) => setEnvironment(e.target.value)}
              >
                <option value="">Skip</option>
                {environments.data?.map((env) => (
                  <option key={env.id} value={env.id}>
                    {env.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="max-h-56 space-y-1 overflow-auto text-sm">
              {preview.data.endpoints.map((item) => (
                <label className="flex gap-2" key={item.key}>
                  <input
                    type="checkbox"
                    checked={selected.includes(item.key)}
                    onChange={(e) =>
                      setSelected((keys) =>
                        e.target.checked ? [...keys, item.key] : keys.filter((key) => key !== item.key),
                      )
                    }
                  />
                  {item.method} {item.path}
                  {item.deprecated ? ' (deprecated)' : ''}
                </label>
              ))}
            </div>
            <Button disabled={save.isPending || !selected.length} onClick={() => save.mutate()}>
              Import {selected.length} endpoints
            </Button>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function JsonField<T>({ label, value, onChange }: { label: string; value: T; onChange: (value: T) => void }) {
  const [raw, setRaw] = useState(JSON.stringify(value, null, 2));
  const [invalid, setInvalid] = useState(false);
  return (
    <label className="grid gap-1 text-sm">
      {label}
      <Textarea
        className="font-mono text-xs"
        rows={4}
        value={raw}
        aria-invalid={invalid}
        onChange={(e) => {
          setRaw(e.target.value);
          try {
            onChange(JSON.parse(e.target.value) as T);
            setInvalid(false);
          } catch {
            setInvalid(true);
          }
        }}
      />
      {invalid && <span className="text-destructive">Enter valid JSON.</span>}
    </label>
  );
}

function RequestBuilder({
  initial,
  onSave,
  close,
}: {
  initial: ApiTestCaseInput;
  onSave: (value: ApiTestCaseInput) => Promise<void>;
  close: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const save = useMutation({
    mutationFn: () => onSave(draft),
    onSuccess: close,
    onError: (error) => toast.error(errorText(error)),
  });
  const request = (patch: Partial<ApiRequest>) =>
    setDraft((old) => ({ ...old, request: { ...old.request, ...patch } }));
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent size="lg" className="max-h-[86vh] overflow-auto">
        <DialogHeader>
          <DialogTitle>Request builder</DialogTitle>
        </DialogHeader>
        <label className="grid gap-1 text-sm">
          Test name
          <Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        </label>
        <div className="flex gap-2">
          <select
            aria-label="HTTP method"
            className="rounded border bg-background p-2"
            value={draft.request.method}
            onChange={(e) => request({ method: e.target.value })}
          >
            {HTTP_METHODS.map((method) => (
              <option key={method}>{method}</option>
            ))}
          </select>
          <Input
            aria-label="Request URL"
            value={draft.request.url}
            onChange={(e) => request({ url: e.target.value })}
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <JsonField
            label="Query parameters"
            value={draft.request.query}
            onChange={(query) => request({ query })}
          />
          <JsonField
            label="Headers"
            value={draft.request.headers}
            onChange={(headers) => request({ headers })}
          />
          <JsonField
            label="Authentication"
            value={draft.request.auth}
            onChange={(auth) => request({ auth })}
          />
          <JsonField label="Request body" value={draft.request.body} onChange={(body) => request({ body })} />
        </div>
        <fieldset className="space-y-2 rounded border p-3">
          <legend className="px-1 text-sm">Assertions</legend>
          <div className="flex gap-2">
            <select
              aria-label="Assertion logic"
              className="rounded border bg-background p-2"
              value={draft.assertions.logic}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  assertions: { ...draft.assertions, logic: e.target.value as 'AND' | 'OR' },
                })
              }
            >
              <option>AND</option>
              <option>OR</option>
            </select>
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                setDraft({
                  ...draft,
                  assertions: {
                    ...draft.assertions,
                    rules: [
                      ...draft.assertions.rules,
                      { id: ruleId(), type: 'status_equals', expected: '200' },
                    ],
                  },
                })
              }
            >
              Add assertion
            </Button>
          </div>
          {draft.assertions.rules.map((rule, index) => {
            const setRule = (updated: typeof rule | null) =>
              setDraft({
                ...draft,
                assertions: {
                  ...draft.assertions,
                  rules: draft.assertions.rules.flatMap((item, ruleIndex) =>
                    ruleIndex !== index ? [item] : updated ? [updated] : [],
                  ),
                },
              });
            return (
              <div key={'id' in rule ? rule.id : index} className="grid gap-2">
                {'logic' in rule ? (
                  <JsonField label="Nested group" value={rule} onChange={setRule} />
                ) : (
                  <>
                    <select
                      aria-label="Assertion type"
                      className="rounded border bg-background p-2"
                      value={rule.type}
                      onChange={(e) => setRule({ id: rule.id, type: e.target.value as AssertionType })}
                    >
                      {Object.entries(ASSERTION_TYPES).map(([key, spec]) => (
                        <option value={key} key={key}>
                          {spec.label}
                        </option>
                      ))}
                    </select>
                    {ASSERTION_TYPES[rule.type].needs.map((key) =>
                      key === 'schema' ? (
                        <JsonField
                          key={key}
                          label="JSON schema"
                          value={rule.schema ?? {}}
                          onChange={(schema) => setRule({ ...rule, schema })}
                        />
                      ) : (
                        <Input
                          key={key}
                          aria-label={key}
                          placeholder={key}
                          value={rule[key as 'path' | 'header' | 'expected'] ?? ''}
                          onChange={(e) => setRule({ ...rule, [key]: e.target.value })}
                        />
                      ),
                    )}
                  </>
                )}
                <Button size="sm" variant="ghost" onClick={() => setRule(null)}>
                  Remove assertion
                </Button>
              </div>
            );
          })}
        </fieldset>
        <JsonField
          label="Extracted variables"
          value={draft.extractions}
          onChange={(extractions) => setDraft({ ...draft, extractions })}
        />
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={draft.enabled !== false}
            onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
          />
          Enabled
        </label>
        <Button
          disabled={save.isPending || !draft.name.trim() || !draft.request.url.trim()}
          onClick={() => save.mutate()}
        >
          Save test case
        </Button>
      </DialogContent>
    </Dialog>
  );
}

function GenerateDialog({
  source,
  endpoint,
  close,
  onSaved,
}: {
  source: Source;
  endpoint: OaEndpoint | undefined;
  close: () => void;
  onSaved: () => void;
}) {
  const [endpointKeys, setEndpointKeys] = useState(
    endpoint ? [endpoint.key] : source.endpoints.map((item) => item.key),
  );
  const [selected, setSelected] = useState<Record<string, string[]>>({
    positive: Object.keys(TEST_CATEGORIES.positive.kinds),
  });
  const [drafts, setDrafts] = useState<ApiTestCaseInput[]>([]);
  const generate = useMutation({
    mutationFn: () =>
      api.post<ApiTestCaseInput[]>(`/openapi/${source.id}/generate`, { endpointKeys, select: selected }),
    onSuccess: setDrafts,
    onError: (error) => toast.error(errorText(error)),
  });
  const save = useMutation({
    mutationFn: () => api.post(`/openapi/${source.id}/test-cases`, { cases: drafts }),
    onSuccess: onSaved,
    onError: (error) => toast.error(errorText(error)),
  });
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent size="lg" className="max-h-[85vh] overflow-auto">
        <DialogHeader>
          <DialogTitle>Generate tests</DialogTitle>
        </DialogHeader>
        <div className="max-h-36 overflow-auto text-sm">
          {source.endpoints.map((item) => (
            <label key={item.key} className="flex gap-2">
              <input
                type="checkbox"
                checked={endpointKeys.includes(item.key)}
                onChange={(e) => {
                  setDrafts([]);
                  setEndpointKeys((keys) =>
                    e.target.checked ? [...keys, item.key] : keys.filter((key) => key !== item.key),
                  );
                }}
              />
              {item.method} {item.path}
            </label>
          ))}
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {Object.entries(TEST_CATEGORIES).map(([category, data]) => (
            <fieldset key={category} className="space-y-1 rounded border p-2 text-sm">
              <legend>{data.label}</legend>
              {Object.entries(data.kinds).map(([key, label]) => (
                <label key={key} className="flex gap-2">
                  <input
                    type="checkbox"
                    checked={selected[category]?.includes(key) ?? false}
                    onChange={(e) => {
                      setDrafts([]);
                      setSelected({
                        ...selected,
                        [category]: e.target.checked
                          ? [...(selected[category] ?? []), key]
                          : (selected[category] ?? []).filter((item) => item !== key),
                      });
                    }}
                  />
                  {label}
                </label>
              ))}
            </fieldset>
          ))}
        </div>
        <Button disabled={generate.isPending || !endpointKeys.length} onClick={() => generate.mutate()}>
          Generate draft
        </Button>
        {drafts.length > 0 && (
          <>
            <ul className="max-h-48 overflow-auto text-sm">
              {drafts.map((item, i) => (
                <li key={i}>
                  {item.category} · {item.name}
                </li>
              ))}
            </ul>
            <Button disabled={save.isPending} onClick={() => save.mutate()}>
              Save {drafts.length} tests
            </Button>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function SyncDialog({ source, close, onSaved }: { source: Source; close: () => void; onSaved: () => void }) {
  const [content, setContent] = useState('');
  const [sync, setSync] = useState<Sync | null>(null);
  const history = useQuery({
    queryKey: ['openapi-sync', source.id],
    queryFn: () => api.get<Sync[]>(`/openapi/${source.id}/syncs`),
  });
  const pending = sync ?? history.data?.find((item) => item.id === source.pendingSyncId);
  const preview = useMutation({
    mutationFn: () => api.post<Sync>(`/openapi/${source.id}/sync`, { content: content.trim() || undefined }),
    onSuccess: setSync,
    onError: (error) => toast.error(errorText(error)),
  });
  const decide = useMutation({
    mutationFn: (action: string) => api.post(`/openapi/syncs/${pending?.id}/${action}`),
    onSuccess: onSaved,
    onError: (error) => toast.error(errorText(error)),
  });
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent size="lg" className="max-h-[85vh] overflow-auto">
        <DialogHeader>
          <DialogTitle>Synchronize specification</DialogTitle>
        </DialogHeader>
        <Input
          type="file"
          aria-label="Updated specification file"
          accept=".json,.yml,.yaml"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (file) setContent(await file.text());
          }}
        />
        <Textarea
          rows={6}
          aria-label="Updated specification"
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder={source.url ? 'Leave empty to fetch the imported URL' : 'Paste the new specification'}
        />
        <Button
          disabled={preview.isPending || (!content.trim() && !source.url)}
          onClick={() => preview.mutate()}
        >
          Check changes
        </Button>
        {pending && (
          <>
            <div className="space-y-2 text-sm">
              <p>
                {pending.diff.added.length} added · {pending.diff.removed.length} removed ·{' '}
                {pending.diff.modified.length} changed
              </p>
              <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded border p-3 text-xs">
                {JSON.stringify(pending.diff, null, 2)}
              </pre>
            </div>
            <div className="flex gap-2">
              <Button disabled={decide.isPending} onClick={() => decide.mutate('apply')}>
                Apply specification
              </Button>
              <Button variant="outline" disabled={decide.isPending} onClick={() => decide.mutate('reject')}>
                Reject
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Explorer({ source, projectId }: { source: Source; projectId: string }) {
  const [filter, setFilter] = useState('');
  const [key, setKey] = useState('');
  const [build, setBuild] = useState<ApiTestCaseInput | null>(null);
  const [dialog, setDialog] = useState<'generate' | 'sync' | 'run' | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [envId, setEnvId] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [protectedConfirmed, setProtectedConfirmed] = useState(false);
  const [toDelete, setToDelete] = useState<{ id: string; name: string } | null>(null);
  const t = useT();
  const environments = useEnvironments(projectId);
  const project = useProject(projectId);
  const can = useProjectCan(project.data?.myPermissions);
  const canWrite = can('tests:write');
  const qc = useQueryClient();
  const navigate = useNavigate();
  const base = `/openapi/${source.id}`;
  const reload = () => {
    void qc.invalidateQueries({ queryKey: ['openapi-source', source.id] });
    void qc.invalidateQueries({ queryKey: ['openapi-list', projectId] });
  };
  const done = () => {
    reload();
    setDialog(null);
  };
  const endpoint = source.endpoints.find((item) => item.key === key) ?? source.endpoints[0];
  const PAGE = 20;
  const [caseQuery, setCaseQuery] = useState('');
  const [caseCat, setCaseCat] = useState('all');
  const [casePage, setCasePage] = useState(0);
  const [openCase, setOpenCase] = useState<string | null>(null);
  const filteredCases = source.testCases
    .map((item, index) => ({ item, index }))
    .filter(
      ({ item }) =>
        (caseCat === 'all' || item.category === caseCat) &&
        `${item.name} ${item.endpointKey ?? ''}`.toLowerCase().includes(caseQuery.toLowerCase()),
    );
  const pageCount = Math.ceil(filteredCases.length / PAGE);
  const pageCases = filteredCases.slice(casePage * PAGE, (casePage + 1) * PAGE);
  const tests = source.testCases.filter(
    (item) => item.enabled !== false && (!selected.length || selected.includes(item.id)),
  );
  const mutating = tests.some((item) => isMutating(item.request.method));
  const isProtected = environments.data?.some((item) => item.id === envId && item.isProtected);
  const run = useMutation({
    mutationFn: () =>
      api.post<{ id: string }>(base + '/run', {
        caseIds: selected,
        environmentId: envId || undefined,
        allowMutating: confirmed,
        confirmProtected: protectedConfirmed,
      }),
    onSuccess: (result) => navigate(`/executions/${result.id}`),
    onError: (error) => toast.error(errorText(error)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/openapi/test-cases/${id}`),
    onSuccess: (_, id) => {
      setSelected((ids) => ids.filter((item) => item !== id));
      reload();
    },
    onError: (error) => toast.error(errorText(error)),
  });
  const reorder = useMutation({
    mutationFn: (ids: string[]) => api.post(base + '/test-cases/reorder', { ids }),
    onSuccess: reload,
    onError: (error) => toast.error(errorText(error)),
  });
  return (
    <>
      <ConfirmDialog
        open={!!toDelete}
        onOpenChange={(open) => !open && setToDelete(null)}
        title={t('Delete test case?')}
        description={toDelete && t('{0} will be deleted. This cannot be undone.', toDelete.name)}
        destructive
        confirmLabel={t('Delete')}
        loading={remove.isPending}
        onConfirm={() => toDelete && remove.mutateAsync(toDelete.id)}
      />
      <PageHeader
        title={source.name}
        description={`OpenAPI source · version ${source.version?.version ?? 1}`}
        actions={
          <>
            <Link className="text-sm underline" to="/openapi">
              Sources
            </Link>
            {canWrite && (
              <Button variant="outline" onClick={() => setDialog('sync')}>
                Sync
              </Button>
            )}
            {canWrite && (
              <Button variant="outline" onClick={() => setDialog('generate')}>
                Generate tests
              </Button>
            )}
            {can('executions:run') && (
              <Button
                disabled={!tests.length}
                onClick={() => {
                  setConfirmed(false);
                  setProtectedConfirmed(false);
                  setDialog('run');
                }}
              >
                Run tests
              </Button>
            )}
          </>
        }
      />
      <div className="grid items-start gap-4 p-6 lg:grid-cols-[minmax(220px,1fr)_minmax(0,3fr)]">
        <Card>
          <CardContent className="space-y-2">
            <Input
              aria-label="Filter endpoints"
              placeholder="Filter endpoints"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
            <ul className="max-h-[60vh] space-y-1 overflow-auto">
              {source.endpoints
                .filter((item) =>
                  [item.path, item.method, item.summary, ...item.tags]
                    .join(' ')
                    .toLowerCase()
                    .includes(filter.toLowerCase()),
                )
                .map((item) => (
                  <li key={item.key}>
                    <button
                      type="button"
                      aria-pressed={endpoint?.key === item.key}
                      className="w-full rounded p-2 text-left text-sm hover:bg-accent aria-pressed:bg-accent"
                      onClick={() => setKey(item.key)}
                    >
                      <span className="font-mono text-primary">{item.method}</span> {item.path}
                    </button>
                  </li>
                ))}
            </ul>
          </CardContent>
        </Card>
        <div className="space-y-4">
          {endpoint && (
            <Card>
              <CardContent className="space-y-3">
                <h2 className="font-mono text-sm">
                  {endpoint.method} {endpoint.path}
                </h2>
                {endpoint.summary && <p className="text-sm">{endpoint.summary}</p>}
                <details className="text-sm">
                  <summary>Parameters and responses</summary>
                  <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap text-xs">
                    {JSON.stringify(
                      {
                        parameters: endpoint.parameters,
                        requestBody: endpoint.requestBody,
                        responses: endpoint.responses,
                      },
                      null,
                      2,
                    )}
                  </pre>
                </details>
                {canWrite && (
                  <Button
                    variant="outline"
                    onClick={() =>
                      setBuild({
                        name: endpoint.summary ?? endpoint.key,
                        category: 'manual',
                        endpointKey: endpoint.key,
                        request: requestFromEndpoint(endpoint),
                        assertions: { logic: 'AND', rules: [] },
                        extractions: [],
                      })
                    }
                  >
                    Build request
                  </Button>
                )}
              </CardContent>
            </Card>
          )}
          <Card>
            <CardContent className="space-y-2">
              <h2 className="text-sm font-semibold">Test cases</h2>
              {source.testCases.length === 0 && (
                <p className="text-sm text-muted-foreground">
                  Generate tests or build a request to add a test case.
                </p>
              )}
              {source.testCases.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    className="h-8 max-w-xs"
                    placeholder="Search test cases"
                    value={caseQuery}
                    onChange={(e) => {
                      setCaseQuery(e.target.value);
                      setCasePage(0);
                    }}
                  />
                  {['all', ...new Set(source.testCases.map((c) => c.category))].map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => {
                        setCaseCat(cat);
                        setCasePage(0);
                      }}
                      className={cn(
                        'rounded-full border px-2.5 py-0.5 text-xs',
                        caseCat === cat
                          ? 'border-primary bg-primary/15 text-primary'
                          : 'border-border text-muted-foreground hover:bg-accent',
                      )}
                    >
                      {cat}{' '}
                      {cat === 'all'
                        ? source.testCases.length
                        : source.testCases.filter((c) => c.category === cat).length}
                    </button>
                  ))}
                </div>
              )}
              <ul className="divide-y divide-border rounded-md border border-border">
                {pageCases.map(({ item, index }) => {
                  const open = openCase === item.id;
                  const [method, ...rest] = (item.endpointKey ?? item.request.method).split(' ');
                  return (
                    <li key={item.id} className={cn(open && 'bg-muted/30')}>
                      <div className="flex items-center gap-2 px-2 py-1.5 text-sm">
                        <input
                          type="checkbox"
                          aria-label={`Select ${item.name}`}
                          disabled={item.enabled === false}
                          checked={selected.includes(item.id)}
                          onChange={(e) =>
                            setSelected((ids) =>
                              e.target.checked ? [...ids, item.id] : ids.filter((id) => id !== item.id),
                            )
                          }
                        />
                        <button
                          type="button"
                          aria-expanded={open}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                          onClick={() => setOpenCase(open ? null : item.id)}
                        >
                          <ChevronRight
                            className={cn(
                              'size-3.5 shrink-0 text-muted-foreground transition-transform',
                              open && 'rotate-90',
                            )}
                          />
                          <MethodBadge method={method ?? null} />
                          <span className="hidden shrink-0 font-mono text-xs text-muted-foreground md:inline">
                            {rest.join(' ')}
                          </span>
                          <span className="truncate">
                            {item.name.replace(/^.* – /, '')}
                            {item.orphaned ? ' · Endpoint removed' : ''}
                          </span>
                        </button>
                        <ExpectedStatus c={item} />
                        <span className="w-16 text-right text-xs text-muted-foreground">{item.category}</span>
                        {canWrite && (
                          <>
                            <Button size="sm" variant="ghost" onClick={() => setBuild(item)}>
                              Edit
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={index === 0 || reorder.isPending}
                              onClick={() => {
                                const ids = source.testCases.map((test) => test.id);
                                [ids[index - 1], ids[index]] = [ids[index]!, ids[index - 1]!];
                                reorder.mutate(ids);
                              }}
                            >
                              Move up
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setToDelete({ id: item.id, name: item.name })}
                            >
                              Delete
                            </Button>
                          </>
                        )}
                      </div>
                      {open && (
                        <div className="border-t border-border px-9 py-3">
                          <TestCaseDetail c={item} />
                        </div>
                      )}
                    </li>
                  );
                })}
                {!pageCases.length && source.testCases.length > 0 && (
                  <li className="p-4 text-center text-sm text-muted-foreground">No test case matches.</li>
                )}
              </ul>
              {pageCount > 1 && (
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>
                    {casePage * PAGE + 1}–{Math.min((casePage + 1) * PAGE, filteredCases.length)} of{' '}
                    {filteredCases.length}
                  </span>
                  <div className="flex items-center gap-1">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={casePage === 0}
                      onClick={() => setCasePage((p) => p - 1)}
                    >
                      Previous
                    </Button>
                    {Array.from({ length: pageCount }, (_, p) => (
                      <Button
                        key={p}
                        size="sm"
                        variant={p === casePage ? 'default' : 'ghost'}
                        onClick={() => setCasePage(p)}
                      >
                        {p + 1}
                      </Button>
                    ))}
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={casePage >= pageCount - 1}
                      onClick={() => setCasePage((p) => p + 1)}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
              <div className="flex gap-3 text-sm">
                {['postman', 'json', 'openapi'].map((format) => (
                  <a key={format} className="underline" href={apiUrl(base + '/export?format=' + format)}>
                    Export {format}
                  </a>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
      {build && (
        <RequestBuilder
          initial={build}
          close={() => setBuild(null)}
          onSave={async (dto) => {
            if (dto.id) await api.put(`/openapi/test-cases/${dto.id}`, { ...dto });
            else await api.post(base + '/test-cases', { cases: [dto] });
            reload();
          }}
        />
      )}
      {dialog === 'generate' && (
        <GenerateDialog source={source} endpoint={endpoint} close={() => setDialog(null)} onSaved={done} />
      )}
      {dialog === 'sync' && <SyncDialog source={source} close={() => setDialog(null)} onSaved={done} />}
      {dialog === 'run' && (
        <Dialog open onOpenChange={(open) => !open && setDialog(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Run {tests.length} API tests</DialogTitle>
            </DialogHeader>
            <label className="grid gap-1 text-sm">
              Environment
              <select
                className="rounded border bg-background p-2"
                value={envId}
                onChange={(e) => {
                  setEnvId(e.target.value);
                  setProtectedConfirmed(false);
                }}
              >
                <option value="">No environment</option>
                {environments.data?.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            {mutating && (
              <label className="flex gap-2 text-sm">
                <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                Allow requests that modify data
              </label>
            )}
            {isProtected && (
              <label className="flex gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={protectedConfirmed}
                  onChange={(e) => setProtectedConfirmed(e.target.checked)}
                />
                Confirm protected environment
              </label>
            )}
            <Button
              disabled={run.isPending || (mutating && !confirmed) || (isProtected && !protectedConfirmed)}
              onClick={() => run.mutate()}
            >
              Run tests
            </Button>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

export default function OpenApi() {
  const { id } = useParams();
  const { project } = useCurrentProject();
  const detail = useQuery({
    queryKey: ['openapi-source', id],
    queryFn: () => api.get<Source>(`/openapi/${id}`),
    enabled: !!id,
  });
  const list = useQuery({
    queryKey: ['openapi-list', project?.id],
    queryFn: () => api.get<SourceRow[]>(`/projects/${project?.id}/openapi`),
    enabled: !!project && !id,
  });
  const projectDetail = useProject(project?.id);
  const can = useProjectCan(projectDetail.data?.myPermissions);
  const [importing, setImporting] = useState(false);
  const [toDelete, setToDelete] = useState<SourceRow | null>(null);
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const remove = useMutation({
    mutationFn: (sourceId: string) => api.delete(`/openapi/${sourceId}`),
    onSuccess: () => {
      toast.success('Specification deleted');
      void qc.invalidateQueries({ queryKey: ['openapi-list', project?.id] });
    },
    onError: (error) => toast.error(errorText(error)),
  });
  if (id) {
    if (detail.isLoading) return <LoadingRows />;
    if (!detail.data) return <ErrorState error={detail.error} retry={() => detail.refetch()} />;
    return (
      <Explorer
        key={id}
        source={detail.data}
        projectId={(detail.data as Source & { projectId: string }).projectId}
      />
    );
  }
  return (
    <>
      <PageHeader
        title="Swagger / OpenAPI"
        actions={
          project &&
          can('tests:write') && (
            <Button onClick={() => setImporting(true)}>{t('Import specification')}</Button>
          )
        }
      />
      <ConfirmDialog
        open={!!toDelete}
        onOpenChange={(open) => !open && setToDelete(null)}
        title={t('Delete specification?')}
        description={
          toDelete &&
          t(
            '{0} and its {1} tests will be deleted. This cannot be undone.',
            toDelete.name,
            toDelete.testCaseCount,
          )
        }
        destructive
        confirmLabel={t('Delete')}
        loading={remove.isPending}
        onConfirm={() => toDelete && remove.mutateAsync(toDelete.id)}
      />
      <div className="space-y-3 p-6">
        {!project && <NoProjectState />}
        {list.isLoading && <LoadingRows />}
        {list.error && <ErrorState error={list.error} retry={() => list.refetch()} />}
        {list.data?.length === 0 && (
          <EmptyState
            icon={FileCode}
            title={t('No API specifications yet')}
            description={t('Import a Swagger or OpenAPI spec to generate API tests.')}
            action={
              can('tests:write') && (
                <Button onClick={() => setImporting(true)}>{t('Import specification')}</Button>
              )
            }
          />
        )}
        {list.data?.map((row) => (
          <div className="flex items-center rounded border bg-card hover:bg-accent" key={row.id}>
            <Link className="block flex-1 p-4" to={`/openapi/${row.id}`}>
              <span className="font-medium">{row.name}</span>
              <span className="ml-3 text-sm text-muted-foreground">
                {row.current?.endpointCount ?? 0} endpoints · {row.testCaseCount} tests
              </span>
            </Link>
            {can('tests:write') && (
              <Button
                variant="ghost"
                size="sm"
                className="mr-3"
                disabled={remove.isPending}
                onClick={() => setToDelete(row)}
              >
                Delete
              </Button>
            )}
          </div>
        ))}
      </div>
      {importing && project && (
        <ImportDialog
          projectId={project.id}
          close={() => setImporting(false)}
          onImport={(sourceId) => {
            setImporting(false);
            void qc.invalidateQueries({ queryKey: ['openapi-list', project.id] });
            navigate(`/openapi/${sourceId}`);
          }}
        />
      )}
    </>
  );
}
