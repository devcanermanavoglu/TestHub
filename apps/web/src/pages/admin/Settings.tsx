import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Save } from 'lucide-react';
import { Button, Card, CardContent, Input, Label, toast } from '@testhub/ui';
import { api, ApiError } from '@/lib/api';
import { ErrorState, LoadingRows, PageHeader } from '@/components/common';

type Settings = Record<string, number>;
const FIELDS: { key: string; label: string; hint: string; min: number; max: number; scale?: number; unit?: string }[] = [
  { key: 'worker.concurrency', label: 'Jobs per worker', hint: 'Parallel executions per worker process. Applied when a worker next polls settings.', min: 1, max: 32 },
  { key: 'queue.globalConcurrency', label: 'Global concurrency', hint: 'Maximum executions running at once across all workers.', min: 1, max: 256 },
  { key: 'execution.defaultTimeoutMs', label: 'Default execution timeout', hint: 'Used when a run does not set its own timeout.', min: 1, max: 120, scale: 60_000, unit: 'min' },
  { key: 'retention.logDays', label: 'Log retention', hint: 'Execution logs older than this are deleted daily.', min: 1, max: 3650, unit: 'days' },
  { key: 'retention.artifactDays', label: 'Artifact retention', hint: 'Screenshots, videos and traces older than this are deleted daily.', min: 1, max: 3650, unit: 'days' },
];

export default function SettingsPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['settings'], queryFn: () => api.get<Settings>('/settings') });
  const [form, setForm] = useState<Settings>({});
  useEffect(() => {
    if (q.data) setForm(q.data);
  }, [q.data]);
  const save = useMutation({
    mutationFn: () => api.put<Settings>('/settings', Object.fromEntries(FIELDS.map((f) => [f.key, form[f.key]]))),
    onSuccess: () => {
      toast.success('Settings saved');
      qc.invalidateQueries({ queryKey: ['settings'] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Save failed'),
  });
  if (q.isLoading) return <LoadingRows />;
  if (q.error) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  return (
    <div>
      <PageHeader title="Settings" description="System-wide execution limits and retention" />
      <div className="p-6">
        <Card className="max-w-2xl">
          <CardContent className="space-y-4">
            {FIELDS.map((f) => (
              <div key={f.key} className="grid grid-cols-[1fr_160px] items-center gap-4">
                <div>
                  <Label htmlFor={f.key} className="text-sm text-foreground">
                    {f.label}
                  </Label>
                  <p className="text-xs text-muted-foreground">{f.hint}</p>
                </div>
                <div className="flex items-center gap-2">
                  <Input
                    id={f.key}
                    type="number"
                    min={f.min}
                    max={f.max}
                    value={form[f.key] != null ? form[f.key]! / (f.scale ?? 1) : ''}
                    onChange={(e) => setForm((s) => ({ ...s, [f.key]: Math.round(Number(e.target.value) * (f.scale ?? 1)) }))}
                  />
                  {f.unit && <span className="text-xs text-muted-foreground">{f.unit}</span>}
                </div>
              </div>
            ))}
            <Button onClick={() => save.mutate()} loading={save.isPending}>
              <Save /> Save
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
