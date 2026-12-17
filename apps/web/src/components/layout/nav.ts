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
  Sparkles,
  Users,
  Variable,
  Webhook,
} from 'lucide-react';
import { useAuth, useProjectCan } from '@/lib/auth';
import { useCurrentProject, useProject } from '@/lib/queries';

export interface NavItem {
  label: string;
  to: string;
  icon: LucideIcon;
  /** global permission needed to see the entry */
  permission?: string;
  shortcut?: string;
  /** small tag next to the label, e.g. AI */
  badge?: string;
}

/** Groups follow the QA workflow: build tests, run them, analyse results, manage the platform. Labels are i18n keys. */
export const NAV: { group: string; items: NavItem[] }[] = [
  {
    group: '',
    items: [{ label: 'Dashboard', to: '/', icon: LayoutDashboard, shortcut: 'g d' }],
  },
  {
    group: 'Build',
    items: [
      { label: 'Playwright Tests', to: '/tests', icon: FlaskConical, shortcut: 'g t' },
      { label: 'Postman Collections', to: '/postman', icon: Webhook, shortcut: 'g a' },
      { label: 'Swagger / OpenAPI', to: '/openapi', icon: FileCode },
      { label: 'AI Test Studio', to: '/ai-tests', icon: Sparkles, permission: 'tests:write', badge: 'AI' },
      { label: 'Performance', to: '/performance', icon: Gauge },
      { label: 'Recorder', to: '/recorder', icon: Video, permission: 'tests:write' },
      { label: 'Test Data', to: '/test-data', icon: Database },
      { label: 'Test Suites', to: '/suites', icon: Layers, shortcut: 'g s' },
    ],
  },
  {
    group: 'Run',
    items: [
      { label: 'Live Executions', to: '/executions/live', icon: Activity, shortcut: 'g l' },
      { label: 'Execution History', to: '/executions', icon: History, shortcut: 'g h' },
      { label: 'Scheduled Tests', to: '/schedules', icon: CalendarClock },
      { label: 'Environments', to: '/environments', icon: Variable, shortcut: 'g e' },
      { label: 'Queue Monitor', to: '/queue', icon: ListOrdered, permission: 'workers:read' },
    ],
  },
  {
    group: 'Analyze',
    items: [
      { label: 'Reports', to: '/reports', icon: FileBarChart, shortcut: 'g r' },
      { label: 'Analytics', to: '/analytics', icon: BarChart3 },
    ],
  },
  {
    group: 'Manage',
    items: [
      { label: 'Projects', to: '/projects', icon: FolderKanban, shortcut: 'g p' },
      { label: 'Users', to: '/admin/users', icon: Users, permission: 'users:manage' },
      { label: 'Roles & Permissions', to: '/admin/roles', icon: ShieldCheck, permission: 'roles:manage' },
      { label: 'Workers', to: '/admin/workers', icon: Server, permission: 'workers:read' },
      { label: 'Audit Logs', to: '/admin/audit', icon: ScrollText, permission: 'audit:read' },
      { label: 'Settings', to: '/admin/settings', icon: Settings, permission: 'settings:manage' },
    ],
  },
];

export const ALL_NAV = NAV.flatMap((g) => g.items);

/** Nav permissions granted per project; every other nav permission is global (admin). */
const PROJECT_SCOPED_PERMISSIONS = ['tests:write'];

/** Whether a nav item is visible: project-scoped permissions follow the current project's role (which may grant more or less than the global role), the rest follow the global role. */
export function useNavAllowed() {
  const { can } = useAuth();
  const { project } = useCurrentProject();
  const projectCan = useProjectCan(useProject(project?.id).data?.myPermissions);
  return (permission?: string) =>
    !permission ||
    (PROJECT_SCOPED_PERMISSIONS.includes(permission) ? projectCan(permission) : can(permission));
}

export function titleFor(pathname: string) {
  const exact = ALL_NAV.find((n) => n.to === pathname);
  if (exact) return exact.label;
  const prefix = [...ALL_NAV]
    .sort((a, b) => b.to.length - a.to.length)
    .find((n) => n.to !== '/' && pathname.startsWith(n.to));
  return prefix?.label ?? '';
}
