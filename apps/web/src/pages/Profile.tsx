import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Laptop, LogOut } from 'lucide-react';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, FieldError, Input, Label, Switch, toast } from '@testhub/ui';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { ago, dateTime } from '@/lib/format';
import type { Me } from '@/lib/types';
import { LoadingRows, PageHeader } from '@/components/common';

const PREFS: [string, string][] = [
  ['executionCompleted', 'An execution I started finished'],
  ['executionFailed', 'An execution I started failed'],
  ['executionTimeout', 'An execution timed out'],
  ['scheduleFailed', 'A scheduled run failed (schedule owner and project managers)'],
  ['workerOffline', 'A worker went offline (admins)'],
  ['testFileUpdated', 'Someone changed a test file I own'],
  ['aiGenerated', 'My AI test generation finished'],
];
const PASSWORD_RULE = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,128}$/;

interface Session {
  id: string;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
  current: boolean;
}

const err = (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Request failed');

export default function Profile() {
  const qc = useQueryClient();
  const { me, logout } = useAuth();
  const [name, setName] = useState(me?.name ?? '');
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const sessions = useQuery({ queryKey: ['sessions'], queryFn: () => api.get<Session[]>('/auth/sessions') });
  const prefs = { executionCompleted: true, executionFailed: true, scheduleFailed: true, workerOffline: true, executionTimeout: true, testFileUpdated: true, aiGenerated: true, ...(me?.notificationPrefs ?? {}) };

  const update = useMutation({
    mutationFn: (body: Partial<{ name: string; notificationPrefs: Record<string, boolean> }>) => api.patch<Me>('/auth/me', body),
    onSuccess: (m) => {
      qc.setQueryData(['me'], (old: Me | undefined) => (old ? { ...old, ...m } : m));
      toast.success('Saved');
    },
    onError: err,
  });
  const changePw = useMutation({
    mutationFn: () => api.post('/auth/change-password', { currentPassword: cur, newPassword: next }),
    onSuccess: () => {
      toast.success('Password changed', { description: 'Other sessions were signed out.' });
      setCur('');
      setNext('');
      qc.invalidateQueries({ queryKey: ['sessions'] });
    },
    onError: err,
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api.delete(`/auth/sessions/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['sessions'] }),
    onError: err,
  });

  if (!me) return <LoadingRows />;
  const weak = next.length > 0 && !PASSWORD_RULE.test(next);

  return (
    <div>
      <PageHeader title="Profile" description={`${me.email} · ${me.role.name}`} />
      <div className="grid max-w-5xl gap-4 p-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Account</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="pf-name">Name</Label>
              <div className="flex gap-2">
                <Input id="pf-name" value={name} onChange={(e) => setName(e.target.value)} />
                <Button variant="secondary" disabled={name.trim().length < 2 || name === me.name} onClick={() => update.mutate({ name: name.trim() })}>
                  Save
                </Button>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              Member since {dateTime(me.createdAt)} · last login {ago(me.lastLoginAt)}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Change password</CardTitle>
          </CardHeader>
          <CardContent>
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                changePw.mutate();
              }}
            >
              <div className="space-y-1">
                <Label htmlFor="pf-cur">Current password</Label>
                <Input id="pf-cur" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="pf-new">New password</Label>
                <Input id="pf-new" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} aria-invalid={weak} />
                <FieldError>{weak ? '8+ characters with upper and lower case letters and a digit' : null}</FieldError>
              </div>
              <Button type="submit" disabled={!cur || !next || weak} loading={changePw.isPending}>
                Change password
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card id="notifications">
          <CardHeader>
            <CardTitle>Notifications</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {PREFS.map(([k, label]) => (
              <label key={k} className="flex items-center justify-between gap-3 text-sm">
                {label}
                <Switch checked={prefs[k as keyof typeof prefs]} onCheckedChange={(v) => update.mutate({ notificationPrefs: { ...prefs, [k]: v } })} />
              </label>
            ))}
            <p className="text-xs text-muted-foreground">Delivered in-app (bell icon). E-mail and chat providers can be added on the server side.</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Active sessions</CardTitle>
            <Button size="sm" variant="ghost" onClick={() => void logout()}>
              <LogOut /> Log out
            </Button>
          </CardHeader>
          <ul className="divide-y divide-border">
            {sessions.data?.map((s) => (
              <li key={s.id} className="flex items-center gap-3 px-4 py-2 text-sm">
                <Laptop className="size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs">{s.userAgent ?? 'Unknown device'}</div>
                  <div className="text-[11px] text-muted-foreground">
                    {s.ip ?? '—'} · active {ago(s.lastUsedAt)} · expires {dateTime(s.expiresAt)}
                  </div>
                </div>
                {s.current ? (
                  <Badge variant="success">this device</Badge>
                ) : (
                  <Button size="sm" variant="outline" onClick={() => revoke.mutate(s.id)}>
                    Revoke
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}
