import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FlaskConical, Layers, Play, Rocket, Webhook } from 'lucide-react';
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@testhub/ui';
import type { ExecutionTarget } from '@testhub/shared-types';
import { api } from '@/lib/api';
import { useCollections, useCurrentProject, useRepositories } from '@/lib/queries';
import type { Suite } from '@/lib/types';
import { useUi } from '@/stores/ui';
import { RunDialog } from './RunDialog';

/** Header "Quick Run": pick something runnable from the current project, then the normal run configuration. */
export function QuickRun() {
  const { quickRunOpen, setQuickRunOpen } = useUi();
  const { project } = useCurrentProject();
  const repos = useRepositories(project?.id);
  const cols = useCollections(project?.id);
  const suites = useQuery({ queryKey: ['suites', project?.id], queryFn: () => api.get<Suite[]>(`/projects/${project!.id}/suites`), enabled: !!project && quickRunOpen });
  const [pick, setPick] = useState<{ target: ExecutionTarget; title: string; envId?: string | null } | null>(null);

  if (!project) return null;
  const Row = ({ icon: Icon, label, hint, target, envId }: { icon: typeof Play; label: string; hint?: string; target: ExecutionTarget; envId?: string | null }) => (
    <button
      className="flex w-full items-center gap-3 rounded-md border border-border px-3 py-2 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onClick={() => {
        setQuickRunOpen(false);
        setPick({ target, title: label, envId });
      }}
    >
      <Icon className="size-4 text-muted-foreground" />
      <span className="flex-1 text-sm">{label}</span>
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </button>
  );

  return (
    <>
      <Dialog open={quickRunOpen} onOpenChange={setQuickRunOpen}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Quick run</DialogTitle>
            <DialogDescription>Project: {project.name}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Row icon={Rocket} label="All automations" hint="UI + API" target={{ type: 'project' }} />
            <Row icon={FlaskConical} label="All Playwright tests" target={{ type: 'project', only: 'playwright' }} />
            <Row icon={Webhook} label="All API tests" target={{ type: 'project', only: 'postman' }} />
          </div>
          {!!suites.data?.length && (
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">Suites</p>
              {suites.data.map((s) => (
                <Row key={s.id} icon={Layers} label={s.name} hint={`${s._count?.items ?? 0} steps`} target={{ type: 'suite', suiteId: s.id }} envId={s.environmentId} />
              ))}
            </div>
          )}
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground">Repositories & collections</p>
            {repos.data
              ?.filter((r) => r.revision > 0)
              .map((r) => <Row key={r.id} icon={FlaskConical} label={`${r.name} (all tests)`} hint={`${r._count?.testCases ?? 0} tests`} target={{ type: 'playwright', repositoryId: r.id }} />)}
            {cols.data?.map((c) => <Row key={c.id} icon={Webhook} label={c.name} hint={`${c.requestCount ?? 0} requests`} target={{ type: 'postman', collectionId: c.id }} />)}
          </div>
        </DialogContent>
      </Dialog>
      {pick && (
        <RunDialog
          open={!!pick}
          onOpenChange={(o) => !o && setPick(null)}
          projectId={project.id}
          target={pick.target}
          title={pick.title}
          defaultEnvironmentId={pick.envId}
        />
      )}
    </>
  );
}

export { Button };
