import { Link, useLocation, useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { Bell, ChevronRight, Languages, LogOut, Menu, Moon, Play, Search, Sun, User } from 'lucide-react';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
  toast,
  Tooltip,
  cn,
} from '@testhub/ui';
import { WS } from '@testhub/shared-types';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { ago } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { getSocket } from '@/lib/socket';
import type { Notification } from '@/lib/types';
import { useUi } from '@/stores/ui';
import { Kbd } from '../common';
import { titleFor } from './nav';

function Breadcrumb() {
  const { pathname } = useLocation();
  const t = useT();
  const parts = pathname.split('/').filter(Boolean);
  const crumbs: { label: string; to: string }[] = [{ label: 'TestHub', to: '/' }];
  const section = titleFor(pathname);
  if (section && pathname !== '/') {
    const base = '/' + (parts[0] === 'admin' || (parts[0] === 'executions' && parts[1] === 'live') ? parts.slice(0, 2).join('/') : parts[0]);
    crumbs.push({ label: t(section), to: base });
  } else if (pathname === '/') crumbs.push({ label: t('Dashboard'), to: '/' });
  if (parts[0] === 'executions' && parts[1] && parts[1] !== 'live') crumbs.push({ label: t('Execution'), to: pathname });
  if ((parts[0] === 'projects' || parts[0] === 'suites') && parts[1]) crumbs.push({ label: t(parts[1] === 'new' ? 'New' : 'Details'), to: pathname });
  if (parts[0] === 'reports' && parts[1] === 'compare') crumbs.push({ label: t('Compare'), to: pathname });
  if (parts[0] === 'profile') crumbs.push({ label: t('Profile'), to: pathname });
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1 text-sm">
      {crumbs.map((c, i) => (
        <span key={i} className="flex min-w-0 items-center gap-1">
          {i > 0 && <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />}
          {i === crumbs.length - 1 ? (
            <span className="truncate font-medium" aria-current="page">
              {c.label}
            </span>
          ) : (
            <Link to={c.to} className="truncate text-muted-foreground hover:text-foreground">
              {c.label}
            </Link>
          )}
        </span>
      ))}
    </nav>
  );
}

function Notifications() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const t = useT();
  const { data } = useQuery({ queryKey: ['notifications'], queryFn: () => api.get<{ items: Notification[]; unreadCount: number }>('/notifications') });
  const markRead = useMutation({
    mutationFn: (ids?: string[]) => api.post('/notifications/read', { ids }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });

  useEffect(() => {
    const s = getSocket();
    const onN = (n: Notification) => {
      qc.invalidateQueries({ queryKey: ['notifications'] });
      const fn = /fail|offline|timed out/i.test(n.title) ? toast.error : toast.success;
      fn(n.title, { description: n.message, action: n.link ? { label: t('Open'), onClick: () => navigate(n.link!) } : undefined });
    };
    s.on(WS.notification, onN);
    return () => {
      s.off(WS.notification, onN);
    };
  }, [qc, navigate, t]);

  const unread = data?.unreadCount ?? 0;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`${t('Notifications')}${unread ? ` (${unread} unread)` : ''}`} className="relative">
          <Bell />
          {unread > 0 && (
            <span className="absolute right-1 top-1 flex min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground">
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96 p-0">
        <div className="flex items-center justify-between border-b border-border px-3 py-2">
          <span className="text-sm font-medium">{t('Notifications')}</span>
          <div className="flex gap-1">
            <Button variant="ghost" size="sm" onClick={() => markRead.mutate(undefined)} disabled={!unread}>
              {t('Mark all read')}
            </Button>
            <Button variant="ghost" size="sm" asChild>
              <Link to="/profile#notifications">{t('Preferences')}</Link>
            </Button>
          </div>
        </div>
        <ul className="max-h-96 overflow-y-auto">
          {!data?.items.length && <li className="px-3 py-8 text-center text-sm text-muted-foreground">{t('No notifications')}</li>}
          {data?.items.map((n) => (
            <li key={n.id}>
              <button
                className={cn('flex w-full flex-col gap-0.5 border-b border-border px-3 py-2 text-left hover:bg-accent', !n.readAt && 'bg-primary/5')}
                onClick={() => {
                  if (!n.readAt) markRead.mutate([n.id]);
                  if (n.link) navigate(n.link);
                }}
              >
                <span className="flex items-center gap-2 text-sm font-medium">
                  {!n.readAt && <span className="size-1.5 rounded-full bg-primary" aria-label="unread" />}
                  {n.title}
                </span>
                <span className="line-clamp-2 text-xs text-muted-foreground">{n.message}</span>
                <span className="text-[11px] text-muted-foreground">{ago(n.createdAt)}</span>
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

export function Header() {
  const { me, logout } = useAuth();
  const { theme, setTheme, setCommandOpen, setQuickRunOpen, lang, setLang, setMobileNavOpen } = useUi();
  const navigate = useNavigate();
  const t = useT();
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-3 sm:gap-3 sm:px-4">
      <Button variant="ghost" size="icon" className="md:hidden" onClick={() => setMobileNavOpen(true)} aria-label={t('Open menu')}>
        <Menu />
      </Button>
      <Breadcrumb />
      <div className="ml-auto flex items-center gap-1.5">
        <button
          onClick={() => setCommandOpen(true)}
          className="hidden h-8 w-64 items-center gap-2 rounded-md border border-border px-2.5 text-sm text-muted-foreground hover:bg-accent md:flex"
          aria-label="Search (Ctrl+K)"
        >
          <Search className="size-4" />
          <span className="flex-1 text-left">{t('Search…')}</span>
          <Kbd>⌘K</Kbd>
        </button>
        <Tooltip content={t('Quick run (R)')}>
          <Button size="sm" onClick={() => setQuickRunOpen(true)} aria-label={t('Quick Run')}>
            <Play /> <span className="hidden sm:inline">{t('Quick Run')}</span>
          </Button>
        </Tooltip>
        <Notifications />
        <Tooltip content={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}>
          <Button variant="ghost" size="icon" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label={t('Toggle theme')}>
            {theme === 'dark' ? <Sun /> : <Moon />}
          </Button>
        </Tooltip>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className="gap-2" aria-label="User menu">
              <span className="flex size-6 items-center justify-center rounded-full bg-primary/20 text-[11px] font-semibold text-primary">
                {me?.name
                  .split(' ')
                  .map((s) => s[0])
                  .slice(0, 2)
                  .join('')}
              </span>
              <span className="hidden max-w-32 truncate lg:inline">{me?.name}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel>
              <div className="text-sm text-foreground">{me?.name}</div>
              <div className="truncate">{me?.email}</div>
              <div className="mt-1 text-primary">{me?.role.name}</div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => navigate('/profile')}>
              <User /> {t('Profile & sessions')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setLang(lang === 'tr' ? 'en' : 'tr')}>
              <Languages /> {t('Language')}: {lang === 'tr' ? 'Türkçe' : 'English'}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void logout()} variant="destructive">
              <LogOut /> {t('Log out')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
