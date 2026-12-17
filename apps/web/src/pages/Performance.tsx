import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Button, Card, CardContent, Input, Textarea, toast } from '@testhub/ui';
import {
  generateK6Script,
  perfConfigSchema,
  perfId,
  perfLimitsSchema,
  PERF_METRICS,
  PERF_TEMPLATES,
  PERF_TEST_TYPES,
  requestFromEndpoint,
  stepFromApiRequest,
  stepFromPostman,
  templateConfig,
  type OaEndpoint,
  type PerfConfig,
  type PerfLimits,
  type PerfStep,
  type PerfTestType,
  type PerfThreshold,
  type PmCollection,
  type PmItem,
} from '@testhub/shared-types';
import { Gauge } from 'lucide-react';
import { ConfirmDialog, EmptyState, ErrorState, LoadingRows, NoProjectState, PageHeader } from '@/components/common';
import { useT } from '@/lib/i18n';
import { api } from '@/lib/api';
import { useAuth, useProjectCan } from '@/lib/auth';
import { useCollections, useCurrentProject, useEnvironments, useProject } from '@/lib/queries';

type TestRow = {
  id: string;
  projectId: string;
  name: string;
  description?: string;
  testType: PerfTestType;
  currentVersion: number;
};
type Run = { id: string; runNumber: number; status: string };
type Test = TestRow & { version: { config: PerfConfig; script: string }; runs: Run[] };
type Report = {
  execution: { id: string; status: string; errorMessage: string | null };
  summary: null | {
    configFingerprint: string;
    durationMs: number;
    maxVus: number;
    p95: number;
    p99: number;
    totalRequests: number;
    failedRequests: number;
    rps: number;
    thresholds: { metric: string; expression: string; passed: boolean }[];
    endpoints: { name: string; method: string; requests: number; failed: number; p95: number }[];
  };
  buckets: { id: string; ts: string; vus: number; requests: number; failed: number; p95: number }[];
};
const DEMO_URL = 'http://demo:4000/api/products';
const initialStep = (baseUrl?: string): PerfStep => ({
  id: perfId(),
  name: 'Get products',
  method: 'GET',
  url: baseUrl || DEMO_URL,
  headers: [],
  checks: [{ type: 'status', expected: '200' }],
  thinkTimeSec: 1,
  extract: [],
  probability: 100,
});
const err = (error: unknown) => (error instanceof Error ? error.message : String(error));

function ImportSteps({ projectId, onAdd }: { projectId: string; onAdd: (steps: PerfStep[]) => void }) {
  const [choice, setChoice] = useState('');
  const [warnings, setWarnings] = useState<string[]>([]);
  const openApi = useQuery({
    queryKey: ['openapi-list', projectId],
    queryFn: () => api.get<{ id: string; name: string }[]>(`/projects/${projectId}/openapi`),
  });
  const collections = useCollections(projectId);
  const convert = useMutation({
    mutationFn: async () => {
      const [kind, id] = choice.split(':');
      if (kind === 'openapi') {
        const source = await api.get<{ baseUrl: string | null; endpoints: OaEndpoint[] }>(`/openapi/${id}`);
        return source.endpoints.map((endpoint) => {
          const request = requestFromEndpoint(endpoint);
          if (source.baseUrl)
            request.url = request.url.replace(/^\{\{baseUrl\}\}/, source.baseUrl.replace(/\/$/, ''));
          return stepFromApiRequest(endpoint.summary ?? endpoint.key, request);
        });
      }
      const collection = await api.get<PmCollection>(`/collections/${id}/download`);
      const convertItems = (items: PmItem[], inherited: boolean): ReturnType<typeof stepFromPostman>[] =>
        items.flatMap((item) =>
          item.item
            ? convertItems(item.item, inherited || !!item.event?.length)
            : [stepFromPostman(item, inherited)],
        );
      return convertItems(collection.item, !!collection.event?.length);
    },
    onSuccess(result) {
      setWarnings(result.flatMap((item) => item.warnings));
      onAdd(result.flatMap((item) => (item.step ? [item.step] : [])).slice(0, 50));
    },
    onError: (error) => toast.error(err(error)),
  });
  return (
    <details className="space-y-2 rounded border p-3 text-sm">
      <summary>Import requests</summary>
      <div className="flex flex-wrap gap-2">
        <select
          aria-label="Import source"
          className="rounded border bg-background p-2"
          value={choice}
          onChange={(e) => setChoice(e.target.value)}
        >
          <option value="">Choose a source</option>
          {openApi.data?.map((source) => (
            <option key={source.id} value={`openapi:${source.id}`}>
              OpenAPI · {source.name}
            </option>
          ))}
          {collections.data?.map((source) => (
            <option key={source.id} value={`postman:${source.id}`}>
              Postman · {source.name}
            </option>
          ))}
        </select>
        <Button
          size="sm"
          variant="outline"
          disabled={!choice || convert.isPending}
          onClick={() => convert.mutate()}
        >
          Convert requests
        </Button>
      </div>
      {warnings.length > 0 && (
        <ul className="max-h-32 overflow-auto text-muted-foreground">
          {warnings.map((warning, i) => (
            <li key={i}>{warning}</li>
          ))}
        </ul>
      )}
    </details>
  );
}

function Thresholds({
  values,
  onChange,
}: {
  values: PerfThreshold[];
  onChange: (rows: PerfThreshold[]) => void;
}) {
  return (
    <fieldset className="space-y-2 rounded border p-3 text-sm">
      <legend className="px-1">Thresholds</legend>
      {values.map((row, i) => {
        const patch = (data: Partial<PerfThreshold>) =>
          onChange(values.map((value, index) => (index === i ? { ...value, ...data } : value)));
        return (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Threshold metric"
              className="rounded border bg-background p-2"
              value={row.metric}
              onChange={(e) => patch({ metric: e.target.value as PerfThreshold['metric'] })}
            >
              {PERF_METRICS.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
            <select
              aria-label="Threshold statistic"
              className="rounded border bg-background p-2"
              value={row.stat}
              onChange={(e) => patch({ stat: e.target.value as PerfThreshold['stat'] })}
            >
              {['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)', 'rate', 'count'].map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
            <select
              aria-label="Threshold operator"
              className="rounded border bg-background p-2"
              value={row.op}
              onChange={(e) => patch({ op: e.target.value as PerfThreshold['op'] })}
            >
              {['<', '<=', '>', '>='].map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
            <Input
              className="w-20"
              aria-label="Threshold value"
              type="number"
              step="any"
              value={row.value}
              onChange={(e) => patch({ value: Number(e.target.value) })}
            />
            <label className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={row.abortOnFail}
                onChange={(e) => patch({ abortOnFail: e.target.checked })}
              />
              Abort on failure
            </label>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onChange(values.filter((_, index) => i !== index))}
            >
              Remove
            </Button>
          </div>
        );
      })}
      <Button
        size="sm"
        variant="outline"
        disabled={values.length >= 30}
        onClick={() =>
          onChange([
            ...values,
            { metric: 'http_req_duration', stat: 'p(95)', op: '<', value: 500, abortOnFail: false },
          ])
        }
      >
        Add threshold
      </Button>
    </fieldset>
  );
}

function RequestDetails({
  step,
  onChange,
}: {
  step: PerfStep;
  onChange: (patch: Partial<PerfStep>) => void;
}) {
  return (
    <details className="space-y-2 text-sm md:col-span-4">
      <summary>Request details</summary>
      <div className="grid gap-2 sm:grid-cols-2">
        <label>
          Think time (s)
          <Input
            type="number"
            min={0}
            max={60}
            step="0.1"
            value={step.thinkTimeSec}
            onChange={(e) => onChange({ thinkTimeSec: Number(e.target.value) })}
          />
        </label>
        <label>
          Probability (%)
          <Input
            type="number"
            min={0}
            max={100}
            value={step.probability}
            onChange={(e) => onChange({ probability: Number(e.target.value) })}
          />
        </label>
      </div>
      <label className="block">
        Request body
        <Textarea value={step.body ?? ''} onChange={(e) => onChange({ body: e.target.value })} />
      </label>
      {step.checks.map((check, i) => {
        const patch = (value: Partial<PerfStep['checks'][number]>) =>
          onChange({
            checks: step.checks.map((item, index) => (i === index ? { ...item, ...value } : item)),
          });
        return (
          <div className="flex flex-wrap gap-2" key={i}>
            <select
              aria-label="Check type"
              className="rounded border bg-background p-2"
              value={check.type}
              onChange={(e) => patch({ type: e.target.value as typeof check.type })}
            >
              {['status', 'status_in', 'body_contains', 'duration_lt'].map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
            <Input
              className="flex-1"
              aria-label="Expected check value"
              value={check.expected}
              onChange={(e) => patch({ expected: e.target.value })}
            />
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onChange({ checks: step.checks.filter((_, index) => i !== index) })}
            >
              Remove check
            </Button>
          </div>
        );
      })}
      <Button
        size="sm"
        variant="outline"
        disabled={step.checks.length >= 20}
        onClick={() => onChange({ checks: [...step.checks, { type: 'status', expected: '200' }] })}
      >
        Add check
      </Button>
    </details>
  );
}

function Builder({ projectId, test, canWrite }: { projectId: string; test?: Test; canWrite: boolean }) {
  const [name, setName] = useState(test?.name ?? '');
  const [type, setType] = useState<PerfTestType>(test?.testType ?? 'SMOKE');
  const [config, setConfig] = useState<PerfConfig>(
    test?.version.config ?? templateConfig('SMOKE', [initialStep()]),
  );
  const [advanced, setAdvanced] = useState<string | null>(null);
  // Default new steps to the project's base URL; swap it into an untouched new test once loaded.
  const baseUrl = useProject(projectId).data?.baseUrl ?? undefined;
  useEffect(() => {
    if (test || !baseUrl) return;
    setConfig((c) => ({
      ...c,
      scenarios: c.scenarios.map((sc) => ({
        ...sc,
        steps: sc.steps.map((st) => (st.url === DEMO_URL ? { ...st, url: baseUrl } : st)),
      })),
    }));
  }, [test, baseUrl]);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const save = useMutation({
    mutationFn: () => {
      const dto = {
        name,
        testType: type,
        config: perfConfigSchema.parse(advanced === null ? config : JSON.parse(advanced)),
      };
      return test
        ? api.put<TestRow>(`/performance/${test.id}`, dto)
        : api.post<TestRow>(`/projects/${projectId}/performance`, dto);
    },
    onSuccess(row) {
      void qc.invalidateQueries({ queryKey: ['performance-list', projectId] });
      void qc.invalidateQueries({ queryKey: ['performance-test', row.id] });
      navigate(`/performance/${row.id}`);
      toast.success('Performance test saved');
    },
    onError: (error) => toast.error(err(error)),
  });
  const scenarios = config.scenarios;
  return (
    <Card>
      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm">
            Test name
            <Input value={name} onChange={(e) => setName(e.target.value)} disabled={!canWrite} />
          </label>
          <label className="grid gap-1 text-sm">
            Test type
            <select
              className="rounded border bg-background p-2"
              value={type}
              disabled={!canWrite}
              onChange={(e) => {
                const testType = e.target.value as PerfTestType;
                setType(testType);
                setConfig(
                  templateConfig(
                    testType,
                    config.scenarios.flatMap((scenario) => scenario.steps).slice(0, 50),
                  ),
                );
                setAdvanced(null);
              }}
            >
              {PERF_TEST_TYPES.map((option) => (
                <option key={option} value={option}>
                  {PERF_TEMPLATES[option].label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {canWrite && (
          <ImportSteps
            projectId={projectId}
            onAdd={(steps) => {
              setAdvanced(null);
              setConfig((old) => ({
                ...old,
                scenarios: old.scenarios.map((scenario, index) =>
                  index === 0 ? { ...scenario, steps: [...scenario.steps, ...steps].slice(0, 50) } : scenario,
                ),
              }));
            }}
          />
        )}
        <fieldset disabled={!canWrite || advanced !== null} className="space-y-3">
          <label className="grid gap-1 text-sm">
            Executor
            <select
              className="rounded border bg-background p-2"
              value={config.executor}
              onChange={(e) => setConfig({ ...config, executor: e.target.value as PerfConfig['executor'] })}
            >
              <option value="ramping-vus">Ramp virtual users</option>
              <option value="constant-vus">Constant virtual users</option>
              <option value="per-vu-iterations">Iterations per user</option>
            </select>
          </label>
          {config.executor === 'ramping-vus' ? (
            <div className="space-y-2">
              {config.stages.map((stage, i) => (
                <div key={i} className="flex items-end gap-2">
                  <label className="text-sm">
                    Stage {i + 1} duration (s)
                    <Input
                      type="number"
                      min={1}
                      value={stage.durationSec}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          stages: config.stages.map((item, index) =>
                            index === i ? { ...item, durationSec: Number(e.target.value) } : item,
                          ),
                        })
                      }
                    />
                  </label>
                  <label className="text-sm">
                    Target users
                    <Input
                      type="number"
                      min={0}
                      value={stage.target}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          stages: config.stages.map((item, index) =>
                            index === i ? { ...item, target: Number(e.target.value) } : item,
                          ),
                        })
                      }
                    />
                  </label>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={config.stages.length === 1}
                    onClick={() =>
                      setConfig({ ...config, stages: config.stages.filter((_, index) => index !== i) })
                    }
                  >
                    Remove
                  </Button>
                </div>
              ))}
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  setConfig({ ...config, stages: [...config.stages, { target: 1, durationSec: 10 }] })
                }
              >
                Add stage
              </Button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <label className="text-sm">
                Virtual users
                <Input
                  type="number"
                  min={1}
                  value={config.vus}
                  onChange={(e) => setConfig({ ...config, vus: Number(e.target.value) })}
                />
              </label>
              {config.executor === 'constant-vus' ? (
                <label className="text-sm">
                  Duration (s)
                  <Input
                    type="number"
                    min={1}
                    value={config.durationSec}
                    onChange={(e) => setConfig({ ...config, durationSec: Number(e.target.value) })}
                  />
                </label>
              ) : (
                <label className="text-sm">
                  Iterations
                  <Input
                    type="number"
                    min={1}
                    value={config.iterations}
                    onChange={(e) => setConfig({ ...config, iterations: Number(e.target.value) })}
                  />
                </label>
              )}
            </div>
          )}
          {scenarios.map((scenario, scenarioIndex) => {
            const patchScenario = (changes: Partial<typeof scenario>) =>
              setConfig({
                ...config,
                scenarios: scenarios.map((item, index) =>
                  index === scenarioIndex ? { ...item, ...changes } : item,
                ),
              });
            const update = (steps: PerfStep[]) => patchScenario({ steps });
            return (
              <div key={scenario.id} className="space-y-2 rounded border p-3">
                <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_120px_auto]">
                  <label className="text-sm">
                    Scenario name
                    <Input value={scenario.name} onChange={(e) => patchScenario({ name: e.target.value })} />
                  </label>
                  <label className="text-sm">
                    Weight (%)
                    <Input
                      type="number"
                      min={0}
                      max={100}
                      value={scenario.weight}
                      onChange={(e) => patchScenario({ weight: Number(e.target.value) })}
                    />
                  </label>
                  {scenarios.length > 1 && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="self-end"
                      onClick={() =>
                        setConfig({
                          ...config,
                          scenarios: scenarios.filter((item) => item.id !== scenario.id),
                        })
                      }
                    >
                      Remove scenario
                    </Button>
                  )}
                </div>
                {scenario.steps.map((step, i) => {
                  const patch = (partial: Partial<PerfStep>) =>
                    update(
                      scenario.steps.map((item, index) => (index === i ? { ...item, ...partial } : item)),
                    );
                  return (
                    <div
                      className="grid gap-2 rounded border p-2 md:grid-cols-[minmax(0,1fr)_90px_minmax(0,2fr)_auto]"
                      key={step.id}
                    >
                      <Input
                        aria-label={`Step ${i + 1} name`}
                        value={step.name}
                        onChange={(e) => patch({ name: e.target.value })}
                      />
                      <select
                        aria-label={`Step ${i + 1} method`}
                        className="rounded border bg-background p-2"
                        value={step.method}
                        onChange={(e) => patch({ method: e.target.value as PerfStep['method'] })}
                      >
                        {['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'].map((method) => (
                          <option key={method}>{method}</option>
                        ))}
                      </select>
                      <Input
                        aria-label={`Step ${i + 1} URL`}
                        value={step.url}
                        onChange={(e) => patch({ url: e.target.value })}
                      />
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={scenario.steps.length === 1}
                        onClick={() => update(scenario.steps.filter((item) => item.id !== step.id))}
                      >
                        Remove
                      </Button>
                      <RequestDetails step={step} onChange={patch} />
                    </div>
                  );
                })}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => update([...scenario.steps, initialStep(baseUrl)])}
                >
                  Add HTTP request
                </Button>
              </div>
            );
          })}
          <Button
            size="sm"
            variant="outline"
            disabled={scenarios.length >= 20}
            onClick={() =>
              setConfig({
                ...config,
                scenarios: [
                  ...scenarios,
                  { id: perfId(), name: 'New scenario', weight: 0, steps: [initialStep(baseUrl)] },
                ],
              })
            }
          >
            Add scenario
          </Button>
          <Thresholds
            values={config.thresholds}
            onChange={(thresholds) => setConfig({ ...config, thresholds })}
          />
        </fieldset>
        {canWrite && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              if (advanced === null) setAdvanced(JSON.stringify(config, null, 2));
              else {
                try {
                  setConfig(perfConfigSchema.parse(JSON.parse(advanced)));
                  setAdvanced(null);
                } catch (error) {
                  toast.error(err(error));
                }
              }
            }}
          >
            {advanced === null ? 'Edit advanced configuration' : 'Apply to builder'}
          </Button>
        )}
        {advanced !== null && (
          <Textarea
            aria-label="Scenarios, checks and thresholds JSON"
            rows={16}
            className="font-mono text-xs"
            value={advanced}
            onChange={(e) => setAdvanced(e.target.value)}
          />
        )}
        <details>
          <summary className="text-sm">Generated k6 script</summary>
          <pre className="mt-2 max-h-64 overflow-auto rounded border p-2 text-xs">
            {generateK6Script(config, { name, type })}
          </pre>
        </details>
        {canWrite && (
          <Button disabled={save.isPending || !name.trim()} onClick={() => save.mutate()}>
            Save performance test
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

function Limits() {
  const { can } = useAuth();
  const limits = useQuery({
    queryKey: ['perf-limits'],
    queryFn: () => api.get<PerfLimits>('/performance/limits'),
  });
  const [draft, setDraft] = useState<string | null>(null);
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: () => api.put('/performance/limits', perfLimitsSchema.parse(JSON.parse(draft ?? '{}'))),
    onSuccess: () => {
      setDraft(null);
      void qc.invalidateQueries({ queryKey: ['perf-limits'] });
    },
    onError: (error) => toast.error(err(error)),
  });
  return (
    <Card>
      <CardContent className="space-y-2 text-sm">
        <h2 className="font-medium">Run limits</h2>
        {limits.data && (
          <p>
            {limits.data.maxVus} virtual users · {limits.data.maxDurationSec}s · {limits.data.maxRps}{' '}
            requests/s · {limits.data.maxConcurrent} concurrent
          </p>
        )}
        {can('settings:manage') &&
          limits.data &&
          (draft === null ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setDraft(JSON.stringify(limits.data, null, 2))}
            >
              Edit limits
            </Button>
          ) : (
            <>
              <Textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                aria-label="Performance limits JSON"
                rows={10}
              />
              <Button size="sm" onClick={() => save.mutate()}>
                Save limits
              </Button>
            </>
          ))}
      </CardContent>
    </Card>
  );
}

function RunReport({ id, comparisonId }: { id: string; comparisonId: string }) {
  const query = useQuery({
    queryKey: ['performance-run', id],
    queryFn: () => api.get<Report>(`/performance/runs/${id}`),
    refetchInterval: (query) =>
      ['PASSED', 'FAILED', 'ERROR', 'TIMEOUT', 'CANCELLED'].includes(query.state.data?.execution.status ?? '')
        ? false
        : 2000,
  });
  const compared = useQuery({
    queryKey: ['performance-compare', comparisonId, id],
    queryFn: () =>
      api.get<{ sameConfiguration: boolean; delta: Record<string, number> }>(
        `/performance/compare/${comparisonId}/${id}`,
      ),
    enabled: !!comparisonId && !!query.data?.summary,
  });
  if (!query.data)
    return query.error ? <ErrorState error={query.error} retry={() => query.refetch()} /> : <LoadingRows />;
  const { summary, buckets, execution } = query.data;
  const comparison = compared.data;
  return (
    <Card>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-medium">Run report · {execution.status}</h2>
          <Link className="text-sm underline" to={`/executions/${execution.id}`}>
            Logs and execution details
          </Link>
          {summary && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const url = URL.createObjectURL(
                  new Blob([JSON.stringify({ execution, summary, buckets }, null, 2)], {
                    type: 'application/json',
                  }),
                );
                Object.assign(document.createElement('a'), {
                  href: url,
                  download: `performance-${id}.json`,
                }).click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              }}
            >
              Export JSON report
            </Button>
          )}
        </div>
        {compared.error && <p className="text-sm text-destructive">{err(compared.error)}</p>}
        {execution.errorMessage && <p className="text-sm text-destructive">{execution.errorMessage}</p>}
        {buckets.length > 0 && (
          <div className="h-48">
            <ResponsiveContainer>
              <LineChart
                data={buckets.map((sample) => ({
                  ...sample,
                  time: new Date(sample.ts).toLocaleTimeString(),
                }))}
              >
                <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" />
                <XAxis dataKey="time" />
                <YAxis yAxisId="work" />
                <YAxis yAxisId="latency" orientation="right" />
                <Tooltip />
                <Line
                  yAxisId="work"
                  type="monotone"
                  dataKey="requests"
                  name="Requests / 2s"
                  stroke="#38bdf8"
                  dot={false}
                />
                <Line
                  yAxisId="work"
                  type="monotone"
                  dataKey="vus"
                  name="Virtual users"
                  stroke="#a78bfa"
                  dot={false}
                />
                <Line
                  yAxisId="work"
                  type="monotone"
                  dataKey="failed"
                  name="Failed requests"
                  stroke="#fb7185"
                  dot={false}
                />
                <Line
                  yAxisId="latency"
                  type="monotone"
                  dataKey="p95"
                  name="p95 latency (ms)"
                  stroke="#fbbf24"
                  dot={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
        {summary && (
          <>
            {comparison && !comparison.sameConfiguration && (
              <p className="text-sm text-amber-500">The selected runs used different load configurations.</p>
            )}
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              {(
                [
                  ['Requests', 'totalRequests'],
                  ['Failed', 'failedRequests'],
                  ['Requests/s', 'rps'],
                  ['p95 ms', 'p95'],
                  ['p99 ms', 'p99'],
                ] as const
              ).map(([label, key]) => (
                <div className="rounded border p-2" key={key}>
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd>
                    {summary[key].toFixed(key === 'rps' ? 1 : 0)}
                    {comparison && (
                      <span className="ml-1 text-xs text-muted-foreground">
                        Δ {comparison.delta[key]?.toFixed(1)}
                      </span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
            <details>
              <summary className="text-sm">Threshold results</summary>
              <ul className="text-sm">
                {summary.thresholds.map((threshold) => (
                  <li key={threshold.metric + threshold.expression}>
                    {threshold.metric} {threshold.expression} · {threshold.passed ? 'Passed' : 'Failed'}
                  </li>
                ))}
              </ul>
            </details>
            <details>
              <summary className="text-sm">Endpoint results</summary>
              <ul className="text-sm">
                {summary.endpoints.map((item) => (
                  <li key={item.method + item.name}>
                    {item.method} {item.name} · {item.requests} requests · {item.failed} failed · p95{' '}
                    {item.p95} ms
                  </li>
                ))}
              </ul>
            </details>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function TestDetail({ test }: { test: Test }) {
  const [params] = useSearchParams();
  const [runId, setRunId] = useState(params.get('run') ?? '');
  const [comparison, setComparison] = useState('');
  const [target, setTarget] = useState('');
  const [mutating, setMutating] = useState(false);
  const [protectedConfirmed, setProtectedConfirmed] = useState(false);
  const qc = useQueryClient();
  const envs = useEnvironments(test.projectId);
  const project = useProject(test.projectId);
  const can = useProjectCan(project.data?.myPermissions);
  const needsMutating = test.version.config.scenarios.some((scenario) =>
    scenario.steps.some((step) => ['POST', 'PUT', 'PATCH', 'DELETE'].includes(step.method)),
  );
  const needsProtected = envs.data?.some((env) => env.id === target && env.isProtected);
  const run = useMutation({
    mutationFn: () =>
      api.post<Run>(`/performance/${test.id}/run`, {
        environmentId: target || undefined,
        confirmMutating: mutating,
        confirmProtected: protectedConfirmed,
      }),
    onSuccess: (row) => {
      setRunId(row.id);
      void qc.invalidateQueries({ queryKey: ['performance-test', test.id] });
    },
    onError: (error) => toast.error(err(error)),
  });
  const cancel = useMutation({
    mutationFn: () => api.post(`/executions/${runId}/cancel`),
    onError: (error) => toast.error(err(error)),
  });
  return (
    <>
      <PageHeader
        title={test.name}
        description={`Version ${test.currentVersion}`}
        actions={
          <Link className="text-sm underline" to="/performance">
            All performance tests
          </Link>
        }
      />
      <div className="space-y-4 p-6">
        <Builder
          key={test.id + ':' + test.currentVersion}
          projectId={test.projectId}
          test={test}
          canWrite={can('tests:write')}
        />
        <Card>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <label className="grid gap-1 text-sm">
                Environment
                <select
                  className="rounded border bg-background p-2"
                  value={target}
                  onChange={(e) => {
                    setTarget(e.target.value);
                    setProtectedConfirmed(false);
                  }}
                >
                  <option value="">No environment</option>
                  {envs.data?.map((env) => (
                    <option key={env.id} value={env.id}>
                      {env.name}
                    </option>
                  ))}
                </select>
              </label>
              {needsMutating && (
                <label className="flex gap-2 text-sm">
                  <input type="checkbox" checked={mutating} onChange={(e) => setMutating(e.target.checked)} />
                  Allow requests that modify data
                </label>
              )}
              {needsProtected && (
                <label className="flex gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={protectedConfirmed}
                    onChange={(e) => setProtectedConfirmed(e.target.checked)}
                  />
                  Confirm protected environment
                </label>
              )}
              {can('executions:run') && (
                <Button
                  disabled={
                    run.isPending || (needsMutating && !mutating) || (needsProtected && !protectedConfirmed)
                  }
                  onClick={() => run.mutate()}
                >
                  Run performance test
                </Button>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <select
                aria-label="Performance run"
                className="rounded border bg-background p-2 text-sm"
                value={runId}
                onChange={(e) => {
                  setRunId(e.target.value);
                  setComparison('');
                }}
              >
                <option value="">Select a run</option>
                {test.runs.map((item) => (
                  <option key={item.id} value={item.id}>
                    Run #{item.runNumber}
                  </option>
                ))}
              </select>
              <select
                aria-label="Compare against run"
                className="rounded border bg-background p-2 text-sm"
                disabled={!runId}
                value={comparison}
                onChange={(e) => setComparison(e.target.value)}
              >
                <option value="">Compare against</option>
                {test.runs
                  .filter((item) => item.id !== runId)
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      Run #{item.runNumber}
                    </option>
                  ))}
              </select>
              {runId && can('executions:run') && (
                <Button size="sm" variant="outline" onClick={() => cancel.mutate()}>
                  Cancel run
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
        {runId && <RunReport key={runId} id={runId} comparisonId={comparison} />}
      </div>
    </>
  );
}

export default function Performance() {
  const { id } = useParams();
  const t = useT();
  const { project } = useCurrentProject();
  const projectInfo = useProject(project?.id);
  const can = useProjectCan(projectInfo.data?.myPermissions);
  const detail = useQuery({
    queryKey: ['performance-test', id],
    queryFn: () => api.get<Test>(`/performance/${id}`),
    enabled: !!id && id !== 'new',
  });
  const tests = useQuery({
    queryKey: ['performance-list', project?.id],
    queryFn: () => api.get<TestRow[]>(`/projects/${project?.id}/performance`),
    enabled: !!project && !id,
  });
  const qc = useQueryClient();
  const [deleting, setDeleting] = useState<TestRow | null>(null);
  const remove = useMutation({
    mutationFn: (testId: string) => api.delete(`/performance/${testId}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['performance-list', project?.id] }),
  });
  if (id === 'new' && project)
    return (
      <>
        <PageHeader title="New performance test" />
        <div className="space-y-4 p-6">
          <Limits />
          <Builder projectId={project.id} canWrite={can('tests:write')} />
        </div>
      </>
    );
  if (id && id !== 'new')
    return detail.data ? (
      <TestDetail key={id} test={detail.data} />
    ) : detail.error ? (
      <ErrorState error={detail.error} retry={() => detail.refetch()} />
    ) : (
      <LoadingRows />
    );
  return (
    <>
      <PageHeader
        title="Performance"
        actions={
          project &&
          can('tests:write') && (
            <Button asChild>
              <Link to="/performance/new">New performance test</Link>
            </Button>
          )
        }
      />
      <div className="space-y-4 p-6">
        <Limits />
        {tests.error && <ErrorState error={tests.error} retry={() => tests.refetch()} />}
        {tests.isLoading && <LoadingRows />}
        {!project ? (
          <NoProjectState />
        ) : (
          tests.data?.length === 0 && (
            <EmptyState
              icon={Gauge}
              title={t('No performance tests yet')}
              description={t('Build a k6 load test from scratch or from an API collection.')}
              action={
                can('tests:write') && (
                  <Button asChild>
                    <Link to="/performance/new">{t('New performance test')}</Link>
                  </Button>
                )
              }
            />
          )
        )}
        {tests.data?.map((item) => (
          <div key={item.id} className="flex items-center rounded border bg-card hover:bg-accent">
            <Link className="flex-1 p-4" to={`/performance/${item.id}`}>
              {item.name}
              <span className="ml-3 text-sm text-muted-foreground">
                {PERF_TEMPLATES[item.testType].label} · v{item.currentVersion}
              </span>
            </Link>
            {can('tests:write') && (
              <Button size="sm" variant="ghost" className="mr-3" onClick={() => setDeleting(item)}>
                {t('Delete')}
              </Button>
            )}
          </div>
        ))}
        <ConfirmDialog
          open={!!deleting}
          onOpenChange={(o) => !o && setDeleting(null)}
          title={t('Delete {0}?', deleting?.name ?? '')}
          destructive
          confirmLabel={t('Delete')}
          onConfirm={() => remove.mutateAsync(deleting!.id)}
        />
      </div>
    </>
  );
}
