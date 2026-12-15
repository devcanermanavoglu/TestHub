import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Badge, Card, CardHeader, CardTitle, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@testhub/ui';
import { api, qs } from '@/lib/api';
import { duration, pct } from '@/lib/format';
import { useProjects } from '@/lib/queries';
import { ErrorState, LoadingRows, PageHeader, Stat } from '@/components/common';
import { axis, C, ChartCard, dayLabel, tooltipStyle } from '@/components/charts';
import { KindBadge } from '@/components/status';

interface Overview {
  totals: { executions: number; tests: number; passRate: number | null; avgDurationMs: number };
  trend: { day: string; passRate: number | null; failureRate: number | null; passed: number; failed: number; skipped: number }[];
  durations: { day: string; avgMs: number; runs: number }[];
  flaky: { name: string; file: string | null; flaky: number; runs: number; testCaseId: string | null }[];
  flakyAcrossRuns: { name: string; file: string | null; passes: number; failures: number; versions: number }[];
  mostFailed: { name: string; kind: string; failures: number; runs: number }[];
  slowest: { name: string; kind: string; avg: number; max: number; runs: number }[];
  browsers: { browser: string; passRate: number | null; total: number }[];
  environments: { environment: string; passRate: number | null; total: number }[];
  projects: { project: string; color: string; passRate: number | null; total: number }[];
  apiResponseTimes: { day: string; avgMs: number; p95Ms: number; requests: number }[];
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

export default function Analytics() {
  const projects = useProjects();
  const [projectId, setProjectId] = useState('');
  const [from, setFrom] = useState(iso(new Date(Date.now() - 30 * 86400_000)));
  const [to, setTo] = useState(iso(new Date()));
  const q = useQuery({
    queryKey: ['analytics', projectId, from, to],
    queryFn: () => api.get<Overview>(`/analytics${qs({ projectId, from: new Date(from).toISOString(), to: new Date(`${to}T23:59:59`).toISOString() })}`),
  });
  const d = q.data;

  const Bars = ({ data, k }: { data: { passRate: number | null; total: number; [k: string]: unknown }[]; k: string }) => (
    <ResponsiveContainer>
      <BarChart data={data}>
        <CartesianGrid stroke={C.grid} vertical={false} />
        <XAxis dataKey={k} {...axis} />
        <YAxis domain={[0, 100]} unit="%" width={40} {...axis} />
        <Tooltip {...tooltipStyle} formatter={(v, _n, p) => [`${v}% (${p.payload.total} tests)`, 'Pass rate']} />
        <Bar dataKey="passRate" fill={C.primary} radius={[4, 4, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );

  return (
    <div>
      <PageHeader title="Analytics" description="Trends, flaky tests and performance from real execution results">
        <div className="flex flex-wrap items-center gap-2">
          <Select value={projectId || 'all'} onValueChange={(v) => setProjectId(v === 'all' ? '' : v)}>
            <SelectTrigger className="w-48" aria-label="Project filter">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All projects</SelectItem>
              {projects.data?.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input type="date" className="w-40" value={from} max={to} onChange={(e) => setFrom(e.target.value)} aria-label="From" />
          <span className="text-muted-foreground">–</span>
          <Input type="date" className="w-40" value={to} min={from} onChange={(e) => setTo(e.target.value)} aria-label="To" />
        </div>
      </PageHeader>
      {q.isLoading ? (
        <LoadingRows rows={10} />
      ) : q.error || !d ? (
        <ErrorState error={q.error} retry={() => q.refetch()} />
      ) : (
        <div className="space-y-4 p-6">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Executions" value={d.totals.executions} />
            <Stat label="Test results" value={d.totals.tests} />
            <Stat label="Pass rate" value={pct(d.totals.passRate)} tone="success" />
            <Stat label="Avg. execution" value={duration(d.totals.avgDurationMs)} />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <ChartCard title="Pass / failure rate per day" empty={!d.trend.length}>
              <ResponsiveContainer>
                <LineChart data={d.trend}>
                  <CartesianGrid stroke={C.grid} vertical={false} />
                  <XAxis dataKey="day" tickFormatter={dayLabel} {...axis} />
                  <YAxis domain={[0, 100]} unit="%" width={40} {...axis} />
                  <Tooltip {...tooltipStyle} labelFormatter={dayLabel} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Line type="monotone" dataKey="passRate" name="Pass rate" stroke={C.success} strokeWidth={2} dot={false} connectNulls />
                  <Line type="monotone" dataKey="failureRate" name="Failure rate" stroke={C.destructive} strokeWidth={2} dot={false} connectNulls />
                </LineChart>
              </ResponsiveContainer>
            </ChartCard>
            <ChartCard title="Results per day" empty={!d.trend.length}>
              <ResponsiveContainer>
                <BarChart data={d.trend}>
                  <CartesianGrid stroke={C.grid} vertical={false} />
                  <XAxis dataKey="day" tickFormatter={dayLabel} {...axis} />
                  <YAxis allowDecimals={false} width={36} {...axis} />
                  <Tooltip {...tooltipStyle} labelFormatter={dayLabel} />
                  <Bar dataKey="passed" name="Passed" stackId="s" fill={C.success} />
                  <Bar dataKey="failed" name="Failed" stackId="s" fill={C.destructive} />
                  <Bar dataKey="skipped" name="Skipped" stackId="s" fill={C.muted} />
                </BarChart>
              </ResponsiveContainer>
            </ChartCard>
            <ChartCard title="Average execution duration" empty={!d.durations.length}>
              <ResponsiveContainer>
                <LineChart data={d.durations}>
                  <CartesianGrid stroke={C.grid} vertical={false} />
                  <XAxis dataKey="day" tickFormatter={dayLabel} {...axis} />
                  <YAxis tickFormatter={(v) => duration(v)} width={56} {...axis} />
                  <Tooltip {...tooltipStyle} labelFormatter={dayLabel} formatter={(v) => [duration(Number(v)), 'Average']} />
                  <Line type="monotone" dataKey="avgMs" stroke={C.primary} strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </ChartCard>
            <ChartCard title="API response time" empty={!d.apiResponseTimes.length}>
              <ResponsiveContainer>
                <LineChart data={d.apiResponseTimes}>
                  <CartesianGrid stroke={C.grid} vertical={false} />
                  <XAxis dataKey="day" tickFormatter={dayLabel} {...axis} />
                  <YAxis unit="ms" width={56} {...axis} />
                  <Tooltip {...tooltipStyle} labelFormatter={dayLabel} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Line type="monotone" dataKey="avgMs" name="Average" stroke={C.running} strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="p95Ms" name="p95" stroke={C.warning} strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </ChartCard>
            <ChartCard title="Pass rate by browser" empty={!d.browsers.length}>
              <Bars data={d.browsers} k="browser" />
            </ChartCard>
            <ChartCard title="Pass rate by environment" empty={!d.environments.length}>
              <Bars data={d.environments} k="environment" />
            </ChartCard>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Flaky tests</CardTitle>
                <span className="text-xs text-muted-foreground">passed only after a retry</span>
              </CardHeader>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Test</TableHead>
                    <TableHead className="text-right">Flaky / runs</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {d.flaky.map((f) => (
                    <TableRow key={`${f.name}${f.file}`}>
                      <TableCell>
                        <div className="truncate text-sm">{f.name}</div>
                        <div className="truncate font-mono text-[11px] text-muted-foreground">{f.file}</div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        <Badge variant="warning">
                          {f.flaky} / {f.runs}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                  {!d.flaky.length && (
                    <TableRow>
                      <TableCell colSpan={2} className="text-sm text-muted-foreground">
                        No retry-flaky tests in this range.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Unstable across runs</CardTitle>
                <span className="text-xs text-muted-foreground">both passed and failed on the same code version</span>
              </CardHeader>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Test</TableHead>
                    <TableHead className="text-right">Pass / fail</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {d.flakyAcrossRuns.map((f) => (
                    <TableRow key={`${f.name}${f.file}`}>
                      <TableCell>
                        <div className="truncate text-sm">{f.name}</div>
                        <div className="truncate font-mono text-[11px] text-muted-foreground">{f.file}</div>
                      </TableCell>
                      <TableCell className="text-right text-xs tabular-nums">
                        <span className="text-success">{f.passes}</span> / <span className="text-destructive">{f.failures}</span>
                      </TableCell>
                    </TableRow>
                  ))}
                  {!d.flakyAcrossRuns.length && (
                    <TableRow>
                      <TableCell colSpan={2} className="text-sm text-muted-foreground">
                        None detected.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Most failing</CardTitle>
              </CardHeader>
              <Table>
                <TableBody>
                  {d.mostFailed.map((m) => (
                    <TableRow key={m.name}>
                      <TableCell className="w-12">
                        <KindBadge kind={m.kind} />
                      </TableCell>
                      <TableCell className="max-w-sm truncate">{m.name}</TableCell>
                      <TableCell className="text-right text-xs tabular-nums">
                        <span className="text-destructive">{m.failures}</span> / {m.runs}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Slowest</CardTitle>
              </CardHeader>
              <Table>
                <TableBody>
                  {d.slowest.map((m) => (
                    <TableRow key={m.name}>
                      <TableCell className="w-12">
                        <KindBadge kind={m.kind} />
                      </TableCell>
                      <TableCell className="max-w-sm truncate">{m.name}</TableCell>
                      <TableCell className="text-right text-xs tabular-nums">
                        {duration(m.avg)} avg · {duration(m.max)} max
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
