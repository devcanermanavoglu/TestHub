import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { FlaskConical, Layers, Play, Trash2, UserPlus, Variable, Webhook } from 'lucide-react';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  toast,
} from '@testhub/ui';
import { api, ApiError } from '@/lib/api';
import { useProjectCan } from '@/lib/auth';
import { useDirectory, useProject } from '@/lib/queries';
import type { Role } from '@/lib/types';
import { useUi } from '@/stores/ui';
import { ConfirmDialog, ErrorState, LoadingRows, PageHeader, Stat } from '@/components/common';
import { RunDialog } from '@/components/run/RunDialog';
import { ProjectFormFields, parseAllowedHosts, projectSchema, type ProjectForm } from './Projects';

interface Member {
  id: string;
  userId: string;
  user: { id: string; name: string; email: string; isActive: boolean; role: { key: string; name: string } };
  role: { id: string; key: string; name: string } | null;
}

const err = (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Request failed');

function Members({ projectId, canManage }: { projectId: string; canManage: boolean }) {
  const qc = useQueryClient();
  const members = useQuery({ queryKey: ['members', projectId], queryFn: () => api.get<Member[]>(`/projects/${projectId}/members`) });
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api.get<Role[]>('/roles'), enabled: canManage });
  const directory = useDirectory();
  const [userId, setUserId] = useState('');
  const [removing, setRemoving] = useState<Member | null>(null);
  const invalidate = () => qc.invalidateQueries({ queryKey: ['members', projectId] });
  const add = useMutation({ mutationFn: () => api.post(`/projects/${projectId}/members`, { userId }), onSuccess: () => (setUserId(''), invalidate()), onError: err });
  const update = useMutation({ mutationFn: ({ uid, roleId }: { uid: string; roleId: string | null }) => api.patch(`/projects/${projectId}/members/${uid}`, { roleId }), onSuccess: invalidate, onError: err });
  const remove = useMutation({ mutationFn: (uid: string) => api.delete(`/projects/${projectId}/members/${uid}`), onSuccess: invalidate, onError: err });
  const memberIds = new Set(members.data?.map((m) => m.userId));

  return (
    <Card>
      <CardHeader>
        <CardTitle>Members</CardTitle>
        {canManage && (
          <div className="flex items-center gap-2">
            <Select value={userId} onValueChange={setUserId}>
              <SelectTrigger className="w-60" aria-label="User to add">
                <SelectValue placeholder="Add a user…" />
              </SelectTrigger>
              <SelectContent>
                {directory.data
                  ?.filter((u) => !memberIds.has(u.id))
                  .map((u) => (
                    <SelectItem key={u.id} value={u.id}>
                      {u.name} <span className="text-muted-foreground">{u.email}</span>
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
            <Button size="sm" disabled={!userId} loading={add.isPending} onClick={() => add.mutate()}>
              <UserPlus /> Add
            </Button>
          </div>
        )}
      </CardHeader>
      {members.isLoading ? (
        <LoadingRows rows={3} />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Email</TableHead>
              <TableHead>Global role</TableHead>
              <TableHead>Project role</TableHead>
              <TableHead className="w-10" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {members.data?.map((m) => (
              <TableRow key={m.id}>
                <TableCell className="font-medium">
                  {m.user.name} {!m.user.isActive && <span className="text-xs text-muted-foreground">(inactive)</span>}
                </TableCell>
                <TableCell className="text-muted-foreground">{m.user.email}</TableCell>
                <TableCell>{m.user.role.name}</TableCell>
                <TableCell>
                  {canManage && roles.data ? (
                    <Select value={m.role?.id ?? 'inherit'} onValueChange={(v) => update.mutate({ uid: m.userId, roleId: v === 'inherit' ? null : v })}>
                      <SelectTrigger className="h-7 w-48" aria-label={`Project role for ${m.user.name}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="inherit">Inherit ({m.user.role.name})</SelectItem>
                        {roles.data.map((r) => (
                          <SelectItem key={r.id} value={r.id}>
                            {r.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    (m.role?.name ?? <span className="text-muted-foreground">Inherited</span>)
                  )}
                </TableCell>
                <TableCell>
                  {canManage && (
                    <Button variant="ghost" size="icon-sm" aria-label={`Remove ${m.user.name}`} onClick={() => setRemoving(m)}>
                      <Trash2 />
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`Remove ${removing?.user.name}?`}
        description="They lose access to this project unless they are an administrator."
        destructive
        confirmLabel="Remove"
        onConfirm={() => remove.mutateAsync(removing!.userId)}
      />
    </Card>
  );
}

function Settings({ projectId, initial, canManage }: { projectId: string; initial: ProjectForm & { isActive: boolean; name: string }; canManage: boolean }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const form = useForm<ProjectForm>({ resolver: zodResolver(projectSchema), defaultValues: initial });
  const [active, setActive] = useState(initial.isActive);
  const [deleting, setDeleting] = useState(false);
  const save = useMutation({
    mutationFn: (v: ProjectForm) => api.patch(`/projects/${projectId}`, { ...v, allowedHosts: parseAllowedHosts(v.allowedHosts), baseUrl: v.baseUrl || undefined, isActive: active }),
    onSuccess: () => {
      toast.success('Project updated');
      qc.invalidateQueries({ queryKey: ['projects'] });
      qc.invalidateQueries({ queryKey: ['project', projectId] });
    },
    onError: err,
  });
  const del = useMutation({
    mutationFn: () => api.delete(`/projects/${projectId}`),
    onSuccess: () => {
      toast.success('Project deleted');
      qc.invalidateQueries({ queryKey: ['projects'] });
      navigate('/projects');
    },
    onError: err,
  });
  if (!canManage) return <p className="p-4 text-sm text-muted-foreground">You cannot edit this project.</p>;
  return (
    <Card>
      <CardContent>
        <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="max-w-xl space-y-4">
          <ProjectFormFields form={form} />
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={active} onCheckedChange={setActive} /> Active
          </label>
          <div className="flex justify-between">
            <Button type="submit" loading={save.isPending}>
              Save changes
            </Button>
            <Button type="button" variant="destructive" onClick={() => setDeleting(true)}>
              <Trash2 /> Delete project
            </Button>
          </div>
        </form>
      </CardContent>
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete project?"
        description="The project is soft-deleted together with its schedules. Execution history is kept for audit."
        typeToConfirm={initial.name}
        destructive
        confirmLabel="Delete"
        onConfirm={() => del.mutateAsync()}
      />
    </Card>
  );
}

export default function ProjectDetail() {
  const { id } = useParams<{ id: string }>();
  const q = useProject(id);
  const setProject = useUi((s) => s.setProject);
  const can = useProjectCan(q.data?.myPermissions);
  const [running, setRunning] = useState(false);
  if (q.isLoading) return <LoadingRows />;
  if (q.error || !q.data) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  const p = q.data;
  const links = [
    { to: '/tests', label: 'Playwright tests', icon: FlaskConical, n: p._count.repositories, unit: 'repositories' },
    { to: '/postman', label: 'Postman collections', icon: Webhook, n: p._count.collections, unit: 'collections' },
    { to: '/suites', label: 'Test suites', icon: Layers, n: p._count.suites, unit: 'suites' },
    { to: '/environments', label: 'Environments', icon: Variable, n: p._count.environments, unit: 'environments' },
  ];
  return (
    <div>
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            <span className="size-3 rounded-full" style={{ background: p.color }} /> {p.name}
          </span>
        }
        description={p.description}
        actions={
          can('executions:run') && (
            <Button onClick={() => setRunning(true)}>
              <Play /> Run all automations
            </Button>
          )
        }
      />
      <Tabs defaultValue="overview" className="p-6">
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="members">Members</TabsTrigger>
          <TabsTrigger value="settings">Settings</TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className="mt-4 space-y-4">
          <div className="grid gap-3 md:grid-cols-4">
            {links.map((l) => (
              <Link key={l.to} to={l.to} onClick={() => setProject(p.id)} className="rounded-lg border border-border p-3 hover:border-primary/50">
                <div className="flex items-center gap-2 text-sm font-medium">
                  <l.icon className="size-4 text-muted-foreground" /> {l.label}
                </div>
                <div className="mt-1 text-xs text-muted-foreground">
                  {l.n} {l.unit}
                </div>
              </Link>
            ))}
          </div>
          <div className="grid gap-3 md:grid-cols-4">
            <Stat label="Owner" value={<span className="text-base">{p.owner.name}</span>} />
            <Stat label="Members" value={p._count.members} />
            <Stat label="Schedules" value={p._count.schedules ?? 0} />
            <Stat label="Base URL" value={<span className="truncate text-sm font-normal">{p.baseUrl ?? '—'}</span>} />
          </div>
          <p className="text-xs text-muted-foreground">Your permissions here: {p.myPermissions?.join(', ')}</p>
        </TabsContent>
        <TabsContent value="members" className="mt-4">
          <Members projectId={p.id} canManage={can('members:manage')} />
        </TabsContent>
        <TabsContent value="settings" className="mt-4">
          <Settings
            projectId={p.id}
            canManage={can('projects:manage')}
            initial={{ name: p.name, description: p.description ?? '', color: p.color, baseUrl: p.baseUrl ?? '', allowedHosts: p.allowedHosts.join(', '), isActive: p.isActive }}
          />
        </TabsContent>
      </Tabs>
      {running && <RunDialog open={running} onOpenChange={setRunning} projectId={p.id} target={{ type: 'project' }} title={`All automations in ${p.name}`} />}
    </div>
  );
}
