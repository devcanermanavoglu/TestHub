import { Link } from 'react-router';
import { CheckCircle2, Circle, X } from 'lucide-react';
import { Button, Card, CardContent, cn } from '@testhub/ui';
import { useT } from '@/lib/i18n';
import { useProjects } from '@/lib/queries';
import { useUi } from '@/stores/ui';

/** First-run checklist on the dashboard. Hidden once every step is done or the user dismisses it. */
export function Onboarding() {
  const t = useT();
  const projects = useProjects();
  const { onboardingDismissed, dismissOnboarding, setQuickRunOpen } = useUi();
  if (onboardingDismissed || !projects.data) return null;
  const list = projects.data;
  const steps = [
    { label: 'Create a project', done: list.length > 0, to: '/projects' },
    { label: 'Upload tests', done: list.some((p) => p._count.repositories + p._count.collections > 0), to: '/tests' },
    { label: 'Add an environment', done: list.some((p) => p._count.environments > 0), to: '/environments' },
    { label: 'Run your first test', done: list.some((p) => p.hasExecutions), run: true },
  ];
  if (steps.every((s) => s.done)) return null;
  const next = steps.findIndex((s) => !s.done);

  return (
    <Card>
      <CardContent className="space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">{t('Get started with TestHub')}</h2>
            <p className="text-sm text-muted-foreground">{t('Four steps to your first test run.')}</p>
          </div>
          <Button variant="ghost" size="icon" onClick={dismissOnboarding} aria-label={t('Dismiss')}>
            <X />
          </Button>
        </div>
        <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {steps.map((s, i) => (
            <li key={s.label} className={cn('flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm', i === next && 'border-primary')}>
              {s.done ? <CheckCircle2 className="size-4 shrink-0 text-success" aria-label={t('Done')} /> : <Circle className="size-4 shrink-0 text-muted-foreground" />}
              <span className={cn('flex-1', s.done && 'text-muted-foreground line-through')}>
                {i + 1}. {t(s.label)}
              </span>
              {i === next &&
                (s.run ? (
                  <Button size="sm" onClick={() => setQuickRunOpen(true)}>
                    {t('Start')}
                  </Button>
                ) : (
                  <Button size="sm" asChild>
                    <Link to={s.to!}>{t('Start')}</Link>
                  </Button>
                ))}
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
