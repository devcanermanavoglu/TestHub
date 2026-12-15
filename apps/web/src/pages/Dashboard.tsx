import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Activity, CalendarClock, Server } from 'lucide-react';
import { Badge, Card, CardContent, CardHeader, CardTitle, Progress, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@testhub/ui';
import { api, qs } from '@/lib/api';
import { ago, duration, pct } from '@/lib/format';
import { useProjects } from '@/lib/queries';
import { EmptyState, ErrorState, LoadingRows, PageHeader, ProjectDot, Stat } from '@/components/common';
import { axis, C, ChartCard, dayLabel, tooltipStyle } from '@/components/charts';
import { Onboarding } from '@/components/Onboarding';
import { KindBadge, StatusBadge, StatusIcon } from '@/components/status';

interface Summary {
  stats: { projects: number; testCases: number; uiTestCases: number; apiRequests: number; passed: number; failed: number; skipped: number; running: number; queued: number; successRate: number | null; avgDurationMs: number };
  charts: {
    successRate7d: { day: string; rate: number | null; total: number }[];
    executions30d: { day: string; total: number; failed: number }[];
    statusDistribution: { passed: number; failed: number; skipped: number };
    typeDistribution: { ui: number; api: number };
    mostFailed: { name: string; kind: string; failures: number; runs: number }[];
    slowest: { name: string; kind: string; avg: number }[];
    projects: { id: string; name: string; color: string; rate: number | null; total: number }[];
  };
  widgets: {
    recent: { id: string; runNumber: number; name: string; kind: string; status: string; passed: number; failed: number; durationMs: number | null; finishedAt: string; environmentName: string | null; project: { name: string; color: string }; triggeredBy: { name: string } | null }[];
    running: { id: string; runNumber: number; name: string; kind: string; status: string; total: number; completed: number; passed: number; failed: number; startedAt: string; currentTest: string | null; project: { name: string; color: string } }[];
    queued: { id: string; runNumber: number; name: string; kind: string; status: string; createdAt: string; project: { name: string; color: string }; triggeredBy: { name: string } | null }[];
    upcoming: { id: string; name: string; cron: string; timezone: string; nextRunAt: string; project: { name: string; color: string } }[];
    activity: { id: string; action: string; entityType: string; createdAt: string; user: { name: string } | null }[];
    workers: { id: string; hostname: string; runningJobs: number; concurrency: number; cpuUsage: number; online: boolean }[];
  };
}

const RANGES: [string, string][] = [
  ['1', 'Last 24 hours'],
  ['7', 'Last 7 days'],
  ['30', 'Last 30 days'],
  ['90', 'Last 90 days'],
];

export default function Dashboard() {
  const projects = useProjects();
  const [projectId, setProjectId] = useState<string>('all');
  const [days, setDays] = useState('30');
  const from = new Date(Date.now() - Number(days) * 86400_000).toISOString();
  const q = useQuery({
    queryKey: ['dashboard', projectId, days],
    queryFn: () => api.get<Summary>(`/dashboard/summary${qs({ projectId: projectId === 'all' ? undefined : projectId, from })}`),
    refetchInterval: 30_000,
  });
  const d = q.data;

  return (
    <div>
      <PageHeader
        title="Dashboard"
        description="Overview of automation health across your projects"
        actions={
          <>
            <Select value={projectId} onValueChange={setProjectId}>
              <SelectTrigger className="w-44" aria-label="Project filter">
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
            <Select value={days} onValueChange={setDays}>
              <SelectTrigger className="w-36" aria-label="Date range">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {RANGES.map(([v, l]) => (
                  <SelectItem key={v} value={v}>
                    {l}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
        }
      />
      <div className="px-4 pt-4 empty:hidden sm:px-6">
        <Onboarding />
      </div>
      {q.isLoading && <LoadingRows rows={10} />}
      {q.error && <ErrorState error={q.error} retry={() => q.refetch()} />}
      {d && (
        <div className="space-y-4 p-4 sm:p-6">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
            <Stat label="Projects" value={d.stats.projects} />
            <Stat label="Test cases" value={d.stats.testCases} hint={`${d.stats.uiTestCases} UI · ${d.stats.apiRequests} API`} />
            <Stat label="Passed" value={d.stats.passed} tone="success" />
            <Stat label="Failed" value={d.stats.failed} tone="destructive" />
            <Stat label="Skipped" value={d.stats.skipped} />
            <Stat label="Running / queued" value={`${d.stats.running} / ${d.stats.queued}`} tone="running" />
            <Stat label="Success rate" value={pct(d.stats.successRate)} />
            <Stat label="Avg. duration" value={duration(d.stats.avgDurationMs)} />
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <ChartCard title="Success rate · last 7 days" empty={!d.charts.successRate7d.some((x) => x.total)}>
              <ResponsiveContainer>
                <LineChart data={d.charts.successRate7d}>
                  <CartesianGrid stroke={C.grid} vertical={false} />
                  <XAxis dataKey="day" tickFormatter={dayLabel} {...axis} />
                  <YAxis domain={[0, 100]} unit="%" width={40} {...axis} />
                  <Tooltip {...tooltipStyle} labelFormatter={dayLabel} formatter={(v) => [`${v ?? '—'}%`, 'Success rate']} />
                  <Line type="monotone" dataKey="rate" stroke={C.success} strokeWidth={2} dot={{ r: 3 }} connectNulls />
                </LineChart>
              </ResponsiveContainer>
            </ChartCard>
            <ChartCard title="Executions · last 30 days" className="lg:col-span-2" empty={!d.charts.executions30d.some((x) => x.total)}>
              <ResponsiveContainer>
                <AreaChart data={d.charts.executions30d}>
                  <CartesianGrid stroke={C.grid} vertical={false} />
                  <XAxis dataKey="day" tickFormatter={dayLabel} {...axis} />
                  <YAxis allowDecimals={false} width={32} {...axis} />
                  <Tooltip {...tooltipStyle} labelFormatter={dayLabel} />
                  <Area type="monotone" dataKey="total" name="Executions" stroke={C.primary} fill={C.primary} fillOpacity={0.15} />
                  <Area type="monotone" dataKey="failed" name="Failed" stroke={C.destructive} fill={C.destructive} fillOpacity={0.15} />
                </AreaChart>
              </ResponsiveContainer>
            </ChartCard>
          </div>

          <div className="grid gap-4 lg:grid-cols-4">
            <ChartCard title="Result distribution" empty={!(d.charts.statusDistribution.passed + d.charts.statusDistribution.failed + d.charts.statusDistribution.skipped)}>
              <ResponsiveContainer>
                <PieChart>
                  <Pie
                    data={[
                      { name: 'Passed', value: d.charts.statusDistribution.passed, fill: C.success },
                      { name: 'Failed', value: d.charts.statusDistribution.failed, fill: C.destructive },
                      { name: 'Skipped', value: d.charts.statusDistribution.skipped, fill: C.muted },
                    ]}
                    dataKey="value"
                    innerRadius="55%"
                    outerRadius="80%"
                    paddingAngle={2}
                    stroke="none"
                  />
                  <Tooltip {...tooltipStyle} />
                </PieChart>
              </ResponsiveContainer>
            </ChartCard>
            <ChartCard title="UI vs API tests run" empty={!(d.charts.typeDistribution.ui + d.charts.typeDistribution.api)}>
              <ResponsiveContainer>
                <PieChart>
                  <Pie
                    data={[
                      { name: 'UI (Playwright)', value: d.charts.typeDistribution.ui, fill: C.primary },
                      { name: 'API (Postman)', value: d.charts.typeDistribution.api, fill: C.running },
                    ]}
                    dataKey="value"
                    innerRadius="55%"
                    outerRadius="80%"
                    paddingAngle={2}
                    stroke="none"
                  />
                  <Tooltip {...tooltipStyle} />
                </PieChart>
              </ResponsiveContainer>
            </ChartCard>
            <ChartCard title="Success rate by project" className="lg:col-span-2" empty={!d.charts.projects.length}>
              <ResponsiveContainer>
                <BarChart data={d.charts.projects} layout="vertical" margin={{ left: 8 }}>
                  <CartesianGrid stroke={C.grid} horizontal={false} />
                  <XAxis type="number" domain={[0, 100]} unit="%" {...axis} />
                  <YAxis type="category" dataKey="name" width={110} {...axis} />
                  <Tooltip {...tooltipStyle} formatter={(v, _n, p) => [`${v}% of ${p.payload.total} runs`, 'Success']} />
                  <Bar dataKey="rate" radius={[0, 4, 4, 0]}>
                    {d.charts.projects.map((p) => (
                      <Cell key={p.id} fill={p.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </ChartCard>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Most failing tests</CardTitle>
              </CardHeader>
              <ul className="divide-y divide-border">
                {!d.charts.mostFailed.length && <li className="p-4 text-sm text-muted-foreground">No failures in this range.</li>}
                {d.charts.mostFailed.map((m) => (
                  <li key={m.name} className="flex items-center gap-2 px-4 py-2 text-sm">
                    <KindBadge kind={m.kind} />
                    <span className="flex-1 truncate">{m.name}</span>
                    <span className="tabular-nums text-destructive">{m.failures}</span>
                    <span className="text-xs text-muted-foreground">/ {m.runs} runs</span>
                  </li>
                ))}
              </ul>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Slowest tests</CardTitle>
              </CardHeader>
              <ul className="divide-y divide-border">
                {!d.charts.slowest.length && <li className="p-4 text-sm text-muted-foreground">No data.</li>}
                {d.charts.slowest.map((s) => (
                  <li key={s.name} className="flex items-center gap-2 px-4 py-2 text-sm">
                    <KindBadge kind={s.kind} />
                    <span className="flex-1 truncate">{s.name}</span>
                    <span className="tabular-nums text-muted-foreground">{duration(s.avg)} avg</span>
                  </li>
                ))}
              </ul>
            </Card>
          </div>

          <div className="grid gap-4 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader>
                <CardTitle>Recent executions</CardTitle>
                <Link to="/executions" className="text-xs text-primary hover:underline">
                  View all
                </Link>
              </CardHeader>
              {!d.widgets.recent.length ? (
                <EmptyState title="No executions yet" description="Run a test from the Test Explorer or use Quick Run." />
              ) : (
                <ul className="divide-y divide-border">
                  {d.widgets.recent.map((r) => (
                    <li key={r.id}>
                      <Link to={`/executions/${r.id}`} className="flex items-center gap-3 px-4 py-2 text-sm hover:bg-muted/40">
                        <StatusBadge status={r.status} className="w-24 justify-center" />
                        <span className="font-mono text-xs text-muted-foreground">#{r.runNumber}</span>
                        <span className="flex-1 truncate">{r.name}</span>
                        <ProjectDot color={r.project.color} />
                        <span className="hidden w-24 truncate text-xs text-muted-foreground md:block">{r.project.name}</span>
                        <span className="w-16 text-right text-xs tabular-nums text-muted-foreground">{duration(r.durationMs)}</span>
                        <span className="w-24 text-right text-xs text-muted-foreground">{ago(r.finishedAt)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <div className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-1.5">
                    <Activity className="size-4 text-running" /> Running now
                  </CardTitle>
                  <Badge variant="secondary">{d.widgets.queued.length} queued</Badge>
                </CardHeader>
                <ul className="divide-y divide-border">
                  {!d.widgets.running.length && <li className="p-4 text-sm text-muted-foreground">Nothing running.</li>}
                  {d.widgets.running.map((r) => (
                    <li key={r.id}>
                      <Link to={`/executions/${r.id}`} className="block space-y-1 px-4 py-2 hover:bg-muted/40">
                        <div className="flex items-center gap-2 text-sm">
                          <StatusIcon status={r.status} />
                          <span className="flex-1 truncate">{r.name}</span>
                          <span className="text-xs tabular-nums text-muted-foreground">
                            {r.completed}/{r.total || '?'}
                          </span>
                        </div>
                        <Progress value={r.total ? (r.completed / r.total) * 100 : 0} indicatorClassName={r.failed ? 'bg-destructive' : 'bg-running'} />
                        {r.currentTest && <p className="truncate text-[11px] text-muted-foreground">{r.currentTest}</p>}
                      </Link>
                    </li>
                  ))}
                  {d.widgets.queued.map((r) => (
                    <li key={r.id}>
                      <Link to={`/executions/${r.id}`} className="flex items-center gap-2 px-4 py-1.5 text-sm hover:bg-muted/40">
                        <StatusIcon status={r.status} />
                        <span className="flex-1 truncate text-muted-foreground">{r.name}</span>
                        <span className="text-[11px] text-muted-foreground">{ago(r.createdAt)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-1.5">
                    <CalendarClock className="size-4" /> Upcoming schedules
                  </CardTitle>
                </CardHeader>
                <ul className="divide-y divide-border">
                  {!d.widgets.upcoming.length && <li className="p-4 text-sm text-muted-foreground">No active schedules.</li>}
                  {d.widgets.upcoming.map((s) => (
                    <li key={s.id} className="flex items-center gap-2 px-4 py-2 text-sm">
                      <ProjectDot color={s.project.color} />
                      <span className="flex-1 truncate">{s.name}</span>
                      <span className="text-xs text-muted-foreground" title={`${s.cron} (${s.timezone})`}>
                        {ago(s.nextRunAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-1.5">
                    <Server className="size-4" /> Workers
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 p-3">
                  {!d.widgets.workers.length && <p className="text-sm text-muted-foreground">No worker has registered.</p>}
                  {d.widgets.workers.map((w) => (
                    <div key={w.id} className="flex items-center gap-2 text-sm">
                      <span className={w.online ? 'size-2 rounded-full bg-success' : 'size-2 rounded-full bg-muted-foreground'} aria-label={w.online ? 'online' : 'offline'} />
                      <span className="flex-1 truncate font-mono text-xs">{w.hostname}</span>
                      <span className="text-xs text-muted-foreground">
                        {w.online ? `${w.runningJobs}/${w.concurrency} jobs · CPU ${Math.round(w.cpuUsage)}%` : 'offline'}
                      </span>
                    </div>
                  ))}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Activity</CardTitle>
                </CardHeader>
                <ul className="divide-y divide-border">
                  {d.widgets.activity.map((a) => (
                    <li key={a.id} className="px-4 py-1.5 text-xs">
                      <span className="font-medium">{a.user?.name ?? 'System'}</span> <span className="text-muted-foreground">{a.action.replace(/[._]/g, ' ')}</span>
                      <span className="float-right text-muted-foreground">{ago(a.createdAt)}</span>
                    </li>
                  ))}
                </ul>
              </Card>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
