import {
  Activity,
  Database,
  FileCode,
  Gauge,
  Video,
  BarChart3,
  CalendarClock,
  FileBarChart,
  FlaskConical,
  FolderKanban,
  History,
  LayoutDashboard,
  Layers,
  ListOrdered,
  type LucideIcon,
  ScrollText,
  Server,
  Settings,
  ShieldCheck,
  Users,
  Variable,
  Webhook,
} from 'lucide-react';

export interface NavItem {
  label: string;
  to: string;
  icon: LucideIcon;
  /** global permission needed to see the entry */
  permission?: string;
  shortcut?: string;
}

export const NAV: { group: string; items: NavItem[] }[] = [
  {
    group: 'Overview',
    items: [
      { label: 'Dashboard', to: '/', icon: LayoutDashboard, shortcut: 'g d' },
      { label: 'Projects', to: '/projects', icon: FolderKanban, shortcut: 'g p' },
    ],
  },
  {
    group: 'Automation',
    items: [
      { label: 'Playwright Tests', to: '/tests', icon: FlaskConical, shortcut: 'g t' },
      { label: 'Postman Collections', to: '/postman', icon: Webhook, shortcut: 'g a' },
      { label: 'Swagger / OpenAPI', to: '/openapi', icon: FileCode },
      { label: 'Performance', to: '/performance', icon: Gauge },
      { label: 'Recorder', to: '/recorder', icon: Video },
      { label: 'Test Data', to: '/test-data', icon: Database },
      { label: 'Test Suites', to: '/suites', icon: Layers, shortcut: 'g s' },
      { label: 'Environments', to: '/environments', icon: Variable, shortcut: 'g e' },
    ],
  },
  {
    group: 'Execution',
    items: [
      { label: 'Live Executions', to: '/executions/live', icon: Activity, shortcut: 'g l' },
      { label: 'Execution History', to: '/executions', icon: History, shortcut: 'g h' },
      { label: 'Scheduled Tests', to: '/schedules', icon: CalendarClock },
      { label: 'Queue Monitor', to: '/queue', icon: ListOrdered, permission: 'workers:read' },
    ],
  },
  {
    group: 'Insights',
    items: [
      { label: 'Reports', to: '/reports', icon: FileBarChart, shortcut: 'g r' },
      { label: 'Analytics', to: '/analytics', icon: BarChart3 },
    ],
  },
  {
    group: 'Administration',
    items: [
      { label: 'Users', to: '/admin/users', icon: Users, permission: 'users:manage' },
      { label: 'Roles & Permissions', to: '/admin/roles', icon: ShieldCheck, permission: 'roles:manage' },
      { label: 'Workers', to: '/admin/workers', icon: Server, permission: 'workers:read' },
      { label: 'Audit Logs', to: '/admin/audit', icon: ScrollText, permission: 'audit:read' },
      { label: 'Settings', to: '/admin/settings', icon: Settings, permission: 'settings:manage' },
    ],
  },
];

export const ALL_NAV = NAV.flatMap((g) => g.items);

export function titleFor(pathname: string) {
  const exact = ALL_NAV.find((n) => n.to === pathname);
  if (exact) return exact.label;
  const prefix = [...ALL_NAV].sort((a, b) => b.to.length - a.to.length).find((n) => n.to !== '/' && pathname.startsWith(n.to));
  return prefix?.label ?? '';
}
