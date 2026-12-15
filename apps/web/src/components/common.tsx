import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { AlertTriangle, FolderKanban, Inbox, RotateCw } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
  buttonVariants,
  cn,
  Input,
  Skeleton,
} from '@testhub/ui';
import { ApiError } from '@/lib/api';
import { useT } from '@/lib/i18n';

export function PageHeader({ title, description, actions, children }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 border-b border-border px-4 py-4 sm:px-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-lg font-semibold tracking-tight">{title}</h1>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </div>
  );
}

export function EmptyState({ icon: Icon = Inbox, title, description, action }: { icon?: typeof Inbox; title: string; description?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      <div className="rounded-full border border-border bg-muted/40 p-3">
        <Icon className="size-5 text-muted-foreground" />
      </div>
      <p className="text-sm font-medium">{title}</p>
      {description && <p className="max-w-sm text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/** Shown by project-scoped pages when no project exists or is selected. */
export function NoProjectState() {
  const t = useT();
  return (
    <EmptyState
      icon={FolderKanban}
      title={t('Select a project first')}
      description={t('Pick a project from the sidebar, or create your first one.')}
      action={
        <Button variant="outline" size="sm" asChild>
          <Link to="/projects">{t('Go to projects')}</Link>
        </Button>
      }
    />
  );
}

export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  const t = useT();
  const msg = error instanceof ApiError ? error.message : error instanceof Error ? error.message : 'Something went wrong';
  const status = error instanceof ApiError ? error.status : null;
  return (
    <div role="alert" className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      <AlertTriangle className="size-6 text-destructive" />
      <p className="text-sm font-medium">{t(status === 404 ? 'Not found' : status === 403 ? 'You do not have access to this' : 'Could not load data')}</p>
      <p className="max-w-md whitespace-pre-wrap text-sm text-muted-foreground">{msg}</p>
      {retry && (
        <Button variant="outline" size="sm" onClick={retry}>
          <RotateCw /> {t('Retry')}
        </Button>
      )}
    </div>
  );
}

export function LoadingRows({ rows = 6, className }: { rows?: number; className?: string }) {
  const t = useT();
  return (
    <div className={cn('space-y-2 p-4', className)} aria-busy="true" aria-label={t('Loading')}>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-7 w-full" style={{ opacity: 1 - i * 0.12 }} />
      ))}
    </div>
  );
}

/** Confirmation dialog. With `typeToConfirm`, the user must type the given text (used for protected environments). */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  destructive,
  typeToConfirm,
  onConfirm,
  loading,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description?: ReactNode;
  confirmLabel?: string;
  destructive?: boolean;
  typeToConfirm?: string;
  onConfirm: () => unknown;
  loading?: boolean;
}) {
  const [typed, setTyped] = useState('');
  const t = useT();
  const ok = !typeToConfirm || typed === typeToConfirm;
  return (
    <AlertDialog
      open={open}
      onOpenChange={(o) => {
        if (!o) setTyped('');
        onOpenChange(o);
      }}
    >
      <AlertDialogContent>
        <AlertDialogTitle className="text-base font-semibold">{title}</AlertDialogTitle>
        {description && <AlertDialogDescription className="text-sm text-muted-foreground">{description}</AlertDialogDescription>}
        {typeToConfirm && (
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">{t('Type {0} to confirm', typeToConfirm)}</p>
            <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus aria-label="Confirmation text" />
          </div>
        )}
        <div className="flex justify-end gap-2">
          <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
          <AlertDialogAction
            disabled={!ok || loading}
            className={cn(buttonVariants({ variant: destructive ? 'destructive' : 'default' }))}
            onClick={(e) => {
              e.preventDefault();
              // a rejected onConfirm keeps the dialog open; the caller's onError reports the failure
              Promise.resolve(onConfirm()).then(() => onOpenChange(false), () => {});
            }}
          >
            {confirmLabel ?? t('Confirm')}
          </AlertDialogAction>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-border bg-muted px-1 font-mono text-[10px] text-muted-foreground">{children}</kbd>;
}

const TONE = { success: 'text-success', destructive: 'text-destructive', running: 'text-running', warning: 'text-warning' } as const;

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'success' | 'destructive' | 'running' | 'warning' }) {
  return (
    <div className="rounded-lg border border-border bg-card px-3 py-2.5">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={cn('mt-0.5 text-xl font-semibold tabular-nums', tone && TONE[tone])}>{value}</div>
      {hint && <div className="text-[11px] text-muted-foreground">{hint}</div>}
    </div>
  );
}

export function ProjectDot({ color, className }: { color?: string; className?: string }) {
  return <span className={cn('inline-block size-2 shrink-0 rounded-full', className)} style={{ background: color ?? '#71717A' }} aria-hidden />;
}
