import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { FolderKanban, Plus } from 'lucide-react';
import { Button, Card, Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, FieldError, Input, Label, Textarea, toast } from '@testhub/ui';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { ago, pct } from '@/lib/format';
import { useProjects } from '@/lib/queries';
import type { Project } from '@/lib/types';
import { useUi } from '@/stores/ui';
import { EmptyState, ErrorState, LoadingRows, PageHeader } from '@/components/common';

const allowedHostPattern = /^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i;

export function parseAllowedHosts(value = ''): string[] {
  const hosts = value.split(/[\s,]+/).filter(Boolean).map((entry) => {
    if (!/^https?:\/\//i.test(entry) || !URL.canParse(entry)) {
      return entry.toLowerCase().replace(/\.$/, '');
    }
    const url = new URL(entry);
    return url.username || url.password ? entry : url.hostname.replace(/\.$/, '');
  });
  return [...new Set(hosts)];
}

export const projectSchema = z.object({
  name: z.string().min(2, 'At least 2 characters').max(80),
  description: z.string().max(1000).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Hex colour like #6366F1'),
  allowedHosts: z.string().optional().refine((value) => {
    const hosts = parseAllowedHosts(value);
    return hosts.length <= 100 && hosts.every((host) => allowedHostPattern.test(host));
  }, 'Enter up to 100 host names or HTTP(S) URLs, separated by commas.'),
  baseUrl: z.union([z.literal(''), z.string().url('Must be a URL')]).optional(),
});
export type ProjectForm = z.infer<typeof projectSchema>;

export function ProjectFormFields({ form }: { form: ReturnType<typeof useForm<ProjectForm>> }) {
  const { register, formState } = form;
  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <Label htmlFor="p-name">Name</Label>
        <Input id="p-name" aria-invalid={!!formState.errors.name} {...register('name')} />
        <FieldError>{formState.errors.name?.message}</FieldError>
      </div>
      <div className="space-y-1">
        <Label htmlFor="p-desc">Description</Label>
        <Textarea id="p-desc" rows={3} {...register('description')} />
      </div>
      <div className="grid grid-cols-[120px_1fr] gap-3">
        <div className="space-y-1">
          <Label htmlFor="p-color">Colour</Label>
          <Input id="p-color" type="color" className="h-8 p-1" {...register('color')} />
          <FieldError>{formState.errors.color?.message}</FieldError>
        </div>
        <div className="space-y-1">
          <Label htmlFor="p-url">Default base URL</Label>
          <Input id="p-url" placeholder="https://staging.example.com" aria-invalid={!!formState.errors.baseUrl} {...register('baseUrl')} />
          <FieldError>{formState.errors.baseUrl?.message}</FieldError>
        </div>
        <div className="col-span-full space-y-1">
          <Label htmlFor="p-hosts">Allowed hosts</Label>
          <Input id="p-hosts" placeholder="api.example.com, https://example.org" aria-invalid={!!formState.errors.allowedHosts} {...register('allowedHosts')} />
          <p className="text-xs text-muted-foreground">Add each Recorder host or use a wildcard such as *.example.org.</p>
          <FieldError>{formState.errors.allowedHosts?.message}</FieldError>
        </div>
      </div>
    </div>
  );
}

function CreateProject({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const setProject = useUi((s) => s.setProject);
  const form = useForm<ProjectForm>({ resolver: zodResolver(projectSchema), defaultValues: { name: '', description: '', color: '#6366F1', baseUrl: '' } });
  const create = useMutation({
    mutationFn: (v: ProjectForm) => api.post<Project>('/projects', { ...v, allowedHosts: parseAllowedHosts(v.allowedHosts), baseUrl: v.baseUrl || undefined, description: v.description || undefined }),
    onSuccess: (p) => {
      toast.success(`Project "${p.name}" created`);
      qc.invalidateQueries({ queryKey: ['projects'] });
      setProject(p.id);
      form.reset();
      onOpenChange(false);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not create project'),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={form.handleSubmit((v) => create.mutate(v))} className="space-y-4">
          <DialogHeader>
            <DialogTitle>New project</DialogTitle>
          </DialogHeader>
          <ProjectFormFields form={form} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={create.isPending}>
              Create
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function Projects() {
  const { can } = useAuth();
  const q = useProjects();
  const [open, setOpen] = useState(false);
  return (
    <div>
      <PageHeader
        title="Projects"
        description="Each project groups its tests, collections, suites, environments and schedules."
        actions={
          can('projects:create') && (
            <Button onClick={() => setOpen(true)}>
              <Plus /> New project
            </Button>
          )
        }
      />
      {q.isLoading && <LoadingRows />}
      {q.error && <ErrorState error={q.error} retry={() => q.refetch()} />}
      {q.data && !q.data.length && <EmptyState icon={FolderKanban} title="No projects" description="You are not a member of any project yet." />}
      <div className="grid gap-4 p-6 md:grid-cols-2 xl:grid-cols-3">
        {q.data?.map((p) => (
          <Link key={p.id} to={`/projects/${p.id}`} className="group focus-visible:outline-none">
            <Card className="h-full space-y-3 p-4 transition-colors group-hover:border-primary/50 group-focus-visible:ring-2 group-focus-visible:ring-ring">
              <div className="flex items-start gap-3">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-md text-sm font-semibold text-white" style={{ background: p.color }}>
                  {p.name.slice(0, 2).toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <h2 className="truncate font-medium">{p.name}</h2>
                    {!p.isActive && <span className="text-xs text-muted-foreground">(archived)</span>}
                  </div>
                  <p className="line-clamp-2 text-sm text-muted-foreground">{p.description || 'No description'}</p>
                </div>
              </div>
              <dl className="grid grid-cols-4 gap-2 text-center text-xs">
                {[
                  ['Tests', p.testCaseCount ?? 0],
                  ['Collections', p._count.collections],
                  ['Suites', p._count.suites],
                  ['Members', p._count.members],
                ].map(([l, v]) => (
                  <div key={l} className="rounded-md bg-muted/50 py-1.5">
                    <dd className="text-sm font-semibold tabular-nums">{v}</dd>
                    <dt className="text-muted-foreground">{l}</dt>
                  </div>
                ))}
              </dl>
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>
                  Success (30d): <span className="font-medium text-foreground">{pct(p.successRate)}</span> · {p.executions30d ?? 0} runs
                </span>
                <span>Last run {ago(p.lastExecutionAt)}</span>
              </div>
            </Card>
          </Link>
        ))}
      </div>
      <CreateProject open={open} onOpenChange={setOpen} />
    </div>
  );
}
