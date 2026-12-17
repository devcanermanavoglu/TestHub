import { useState } from 'react';
import { NavLink } from 'react-router';
import { ChevronDown, ChevronsLeft, ChevronsRight, ChevronsUpDown, FlaskRound, X } from 'lucide-react';
import {
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tooltip,
} from '@testhub/ui';
import { useT } from '@/lib/i18n';
import { useCurrentProject } from '@/lib/queries';
import { useUi } from '@/stores/ui';
import { ProjectDot } from '../common';
import { NAV, useNavAllowed } from './nav';

/** `mobile`: rendered inside the small-screen drawer, always expanded, with a close button instead of collapse. */
export function Sidebar({ mobile = false }: { mobile?: boolean }) {
  const [hiddenGroups, setHiddenGroups] = useState<string[]>([]);
  const t = useT();
  const { sidebarCollapsed, toggleSidebar, setMobileNavOpen } = useUi();
  const collapsed = sidebarCollapsed && !mobile;
  const { project, projects, setProject } = useCurrentProject();
  const allowed = useNavAllowed();

  return (
    <aside
      className={cn(
        'flex h-full shrink-0 flex-col border-r border-border bg-sidebar/80 backdrop-blur-xl transition-[width] duration-150',
        collapsed ? 'w-14' : 'w-60',
      )}
      aria-label={t('Main navigation')}
    >
      <div
        className={cn(
          'flex h-12 items-center gap-2 border-b border-border px-3',
          collapsed && 'justify-center px-0',
        )}
      >
        <div className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground th-logo">
          <FlaskRound className="size-4" />
        </div>
        {!collapsed && <span className="text-sm font-semibold tracking-tight">TestHub</span>}
        {mobile && (
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            aria-label={t('Close menu')}
            className="ml-auto rounded p-1 text-muted-foreground hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        )}
      </div>

      <div className="p-2">
        <DropdownMenu>
          <DropdownMenuTrigger
            className={cn(
              'flex w-full items-center gap-2 rounded-md border border-border px-2 py-1.5 text-left text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              collapsed && 'justify-center px-0',
            )}
            aria-label={t('Select project')}
          >
            <ProjectDot color={project?.color} />
            {!collapsed && (
              <>
                <span className="flex-1 truncate">{project?.name ?? t('No project')}</span>
                <ChevronsUpDown className="size-3.5 text-muted-foreground" />
              </>
            )}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            <DropdownMenuLabel>{t('Projects')}</DropdownMenuLabel>
            {projects.map((p) => (
              <DropdownMenuItem key={p.id} onSelect={() => setProject(p.id)}>
                <ProjectDot color={p.color} />
                <span className="flex-1 truncate">{p.name}</span>
                {p.id === project?.id && <span className="text-xs text-primary">{t('current')}</span>}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <NavLink to="/projects">{t('Manage projects…')}</NavLink>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <nav className="flex-1 overflow-y-auto px-2 pb-2">
        {NAV.map((g) => {
          const items = g.items.filter((i) => allowed(i.permission));
          if (!items.length) return null;
          const expanded = collapsed || !hiddenGroups.includes(g.group);
          return (
            <div key={g.group} className="mt-3 first:mt-1">
              {!collapsed && g.group && (
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() =>
                    setHiddenGroups((groups) =>
                      groups.includes(g.group)
                        ? groups.filter((name) => name !== g.group)
                        : [...groups, g.group],
                    )
                  }
                  className="flex w-full items-center justify-between px-2 pb-1 text-left text-[10px] font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground"
                >
                  {t(g.group)}
                  <ChevronDown className={cn('size-3', !expanded && '-rotate-90')} />
                </button>
              )}
              <ul hidden={!expanded} className="space-y-px">
                {items.map((i) => (
                  <li key={i.to}>
                    <Tooltip content={collapsed ? t(i.label) : null} side="right">
                      <NavLink
                        to={i.to}
                        aria-label={t(i.label)}
                        end={i.to === '/' || i.to === '/executions'}
                        className={({ isActive }) =>
                          cn(
                            'flex h-8 items-center gap-2.5 rounded-md px-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                            isActive && 'th-nav-active font-medium text-foreground',
                            collapsed && 'justify-center px-0',
                          )
                        }
                      >
                        <i.icon className="size-4 shrink-0" />
                        {!collapsed && <span className="truncate">{t(i.label)}</span>}
                        {!collapsed && i.badge && (
                          <span className="ml-auto rounded bg-primary/15 px-1.5 py-px text-[10px] font-semibold text-primary">
                            {i.badge}
                          </span>
                        )}
                      </NavLink>
                    </Tooltip>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </nav>

      {!mobile && (
        <button
          onClick={toggleSidebar}
          className="flex h-9 items-center gap-2 border-t border-border px-4 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={t(collapsed ? 'Expand sidebar' : 'Collapse sidebar')}
        >
          {collapsed ? (
            <ChevronsRight className="mx-auto size-4" />
          ) : (
            <>
              <ChevronsLeft className="size-4" /> {t('Collapse')} <span className="ml-auto font-mono">[</span>
            </>
          )}
        </button>
      )}
    </aside>
  );
}
