import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, EyeOff, KeyRound, Lock, Pencil, Plus, Trash2, Variable } from 'lucide-react';
import {
  Badge,
  Button,
  Checkbox,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  toast,
} from '@testhub/ui';
import { api, ApiError } from '@/lib/api';
import { useProjectCan } from '@/lib/auth';
import { ago } from '@/lib/format';
import { useCurrentProject, useEnvironments, useProject } from '@/lib/queries';
import type { Environment, EnvVariable } from '@/lib/types';
import { ConfirmDialog, EmptyState, ErrorState, LoadingRows, PageHeader } from '@/components/common';

const errToast = (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Request failed');

function EnvDialog({ projectId, env, onClose }: { projectId: string; env: Environment | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(env?.name ?? '');
  const [description, setDescription] = useState(env?.description ?? '');
  const [isProtected, setProtected] = useState(env?.isProtected ?? false);
  const save = useMutation({
    mutationFn: () => (env ? api.patch(`/environments/${env.id}`, { name, description, isProtected }) : api.post(`/projects/${projectId}/environments`, { name, description, isProtected })),
    onSuccess: () => {
      toast.success(env ? 'Environment updated' : 'Environment created');
      qc.invalidateQueries({ queryKey: ['environments', projectId] });
      onClose();
    },
    onError: errToast,
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="sm">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>{env ? 'Edit environment' : 'New environment'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="env-name">Name</Label>
            <Input id="env-name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={60} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="env-desc">Description</Label>
            <Textarea id="env-desc" value={description} onChange={(e) => setDescription(e.target.value)} rows={2} />
          </div>
          <label className="flex items-start gap-2 text-sm">
            <Switch checked={isProtected} onCheckedChange={setProtected} className="mt-0.5" />
            <span>
              Protected
              <span className="block text-xs text-muted-foreground">Runs need the run-protected permission and an explicit confirmation (use for Production).</span>
            </span>
          </label>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={save.isPending} disabled={!name.trim()}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function VarDialog({ envId, variable, onClose }: { envId: string; variable: EnvVariable | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [key, setKey] = useState(variable?.key ?? '');
  const [value, setValue] = useState(variable?.isSecret ? '' : (variable?.value ?? ''));
  const [isSecret, setSecret] = useState(variable?.isSecret ?? false);
  const [description, setDescription] = useState(variable?.description ?? '');
  const [show, setShow] = useState(false);
  const keepSecret = !!variable?.isSecret && isSecret && value === '';
  const save = useMutation({
    mutationFn: () => api.put(`/environments/${envId}/variables`, { key, isSecret, description, ...(keepSecret ? {} : { value }) }),
    onSuccess: () => {
      toast.success('Variable saved');
      qc.invalidateQueries({ queryKey: ['environment', envId] });
      onClose();
    },
    onError: errToast,
  });
  const secretToPlain = !!variable?.isSecret && !isSecret;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="md">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>{variable ? `Edit ${variable.key}` : 'New variable'}</DialogTitle>
            <DialogDescription>Secret values are encrypted at rest, never sent back to the browser and masked in logs and reports.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="var-key">Key</Label>
            <Input id="var-key" className="font-mono" value={key} onChange={(e) => setKey(e.target.value)} disabled={!!variable} required pattern="[A-Za-z_][A-Za-z0-9_.\-]*" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="var-value">Value</Label>
            <div className="relative">
              <Input
                id="var-value"
                className="pr-9 font-mono"
                type={isSecret && !show ? 'password' : 'text'}
                autoComplete="off"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder={variable?.isSecret && variable.hasValue ? '•••••••• (leave empty to keep the current secret)' : ''}
              />
              {isSecret && (
                <button type="button" className="absolute right-2 top-2 text-muted-foreground" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide value' : 'Show typed value'}>
                  {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              )}
            </div>
            {secretToPlain && <p className="text-xs text-warning">Turning off "secret" requires entering the value again; the stored secret is never revealed.</p>}
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={isSecret} onCheckedChange={(v) => setSecret(v === true)} /> Secret
          </label>
          <div className="space-y-1">
            <Label htmlFor="var-desc">Description</Label>
            <Input id="var-desc" value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={save.isPending} disabled={!key || (secretToPlain && !value)}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function Environments() {
  const qc = useQueryClient();
  const { project } = useCurrentProject();
  const projectQ = useProject(project?.id);
  const can = useProjectCan(projectQ.data?.myPermissions);
  const canManage = can('environments:manage');
  const envs = useEnvironments(project?.id);
  const [envId, setEnvId] = useState<string | null>(null);
  const env = envs.data?.find((e) => e.id === envId) ?? envs.data?.[0] ?? null;
  const detail = useQuery({
    queryKey: ['environment', env?.id],
    queryFn: () => api.get<Environment & { variables: EnvVariable[] }>(`/environments/${env!.id}`),
    enabled: !!env,
  });
  const [envDialog, setEnvDialog] = useState<{ env: Environment | null } | null>(null);
  const [varDialog, setVarDialog] = useState<{ v: EnvVariable | null } | null>(null);
  const [deleteEnv, setDeleteEnv] = useState(false);
  const [deleteVar, setDeleteVar] = useState<EnvVariable | null>(null);
  const delEnv = useMutation({
    mutationFn: () => api.delete(`/environments/${env!.id}`),
    onSuccess: () => {
      toast.success('Environment deleted');
      setEnvId(null);
      qc.invalidateQueries({ queryKey: ['environments', project?.id] });
    },
    onError: errToast,
  });
  const delVar = useMutation({
    mutationFn: (key: string) => api.delete(`/environments/${env!.id}/variables/${encodeURIComponent(key)}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['environment', env?.id] }),
    onError: errToast,
  });

  if (!project) return <EmptyState icon={Variable} title="No project selected" />;
  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Environments"
        description={`Variables and secrets used by runs in ${project.name}`}
        actions={
          canManage && (
            <Button onClick={() => setEnvDialog({ env: null })}>
              <Plus /> New environment
            </Button>
          )
        }
      />
      {envs.isLoading ? (
        <LoadingRows />
      ) : envs.error ? (
        <ErrorState error={envs.error} retry={() => envs.refetch()} />
      ) : !envs.data?.length ? (
        <EmptyState icon={Variable} title="No environments" />
      ) : (
        <div className="flex min-h-0 flex-1">
          <nav className="w-56 shrink-0 space-y-0.5 border-r border-border p-2" aria-label="Environments">
            {envs.data.map((e) => (
              <button
                key={e.id}
                onClick={() => setEnvId(e.id)}
                className={cn('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent', env?.id === e.id && 'bg-accent font-medium')}
                aria-current={env?.id === e.id}
              >
                {e.isProtected ? <Lock className="size-3.5 text-warning" aria-label="protected" /> : <span className="size-3.5" />}
                <span className="flex-1 truncate">{e.name}</span>
                <span className="text-xs text-muted-foreground">{e._count?.variables ?? ''}</span>
              </button>
            ))}
          </nav>
          {env && (
            <div className="min-w-0 flex-1 overflow-y-auto">
              <div className="flex items-center gap-2 border-b border-border px-4 py-2.5">
                <h2 className="font-medium">{env.name}</h2>
                {env.isProtected && (
                  <Badge variant="warning">
                    <Lock /> protected
                  </Badge>
                )}
                <span className="truncate text-sm text-muted-foreground">{env.description}</span>
                {canManage && (
                  <div className="ml-auto flex gap-1">
                    <Button size="sm" variant="ghost" onClick={() => setEnvDialog({ env })}>
                      <Pencil /> Edit
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setDeleteEnv(true)}>
                      <Trash2 /> Delete
                    </Button>
                    <Button size="sm" onClick={() => setVarDialog({ v: null })}>
                      <Plus /> Variable
                    </Button>
                  </div>
                )}
              </div>
              {detail.isLoading ? (
                <LoadingRows />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Key</TableHead>
                      <TableHead>Value</TableHead>
                      <TableHead>Description</TableHead>
                      <TableHead>Updated</TableHead>
                      <TableHead className="w-20" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {detail.data?.variables.map((v) => (
                      <TableRow key={v.id}>
                        <TableCell className="font-mono text-xs">
                          <span className="flex items-center gap-1.5">
                            {v.isSecret && <KeyRound className="size-3.5 text-warning" aria-label="secret" />}
                            {v.key}
                          </span>
                        </TableCell>
                        <TableCell className="max-w-80 truncate font-mono text-xs">
                          {v.isSecret ? <span className="text-muted-foreground">{v.hasValue ? '•••••••• (encrypted)' : '(empty)'}</span> : v.value}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">{v.description}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {v.updatedBy ?? v.createdBy ?? '—'} · {ago(v.updatedAt)}
                        </TableCell>
                        <TableCell>
                          {canManage && (
                            <div className="flex gap-0.5">
                              <Button size="icon-sm" variant="ghost" aria-label={`Edit ${v.key}`} onClick={() => setVarDialog({ v })}>
                                <Pencil />
                              </Button>
                              <Button size="icon-sm" variant="ghost" aria-label={`Delete ${v.key}`} onClick={() => setDeleteVar(v)}>
                                <Trash2 />
                              </Button>
                            </div>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
              {detail.data && !detail.data.variables.length && <EmptyState title="No variables" />}
            </div>
          )}
        </div>
      )}
      {envDialog && <EnvDialog projectId={project.id} env={envDialog.env} onClose={() => setEnvDialog(null)} />}
      {varDialog && env && <VarDialog envId={env.id} variable={varDialog.v} onClose={() => setVarDialog(null)} />}
      <ConfirmDialog open={deleteEnv} onOpenChange={setDeleteEnv} title={`Delete ${env?.name}?`} description="Schedules and suites using it fall back to no environment." typeToConfirm={env?.isProtected ? env.name : undefined} destructive confirmLabel="Delete" onConfirm={() => delEnv.mutateAsync()} />
      <ConfirmDialog open={!!deleteVar} onOpenChange={(o) => !o && setDeleteVar(null)} title={`Delete ${deleteVar?.key}?`} destructive confirmLabel="Delete" onConfirm={() => delVar.mutateAsync(deleteVar!.key)} />
    </div>
  );
}
