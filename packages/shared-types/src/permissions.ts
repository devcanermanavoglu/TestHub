import type { RoleKey } from './enums';

/** Every permission key enforced by the API. Seeded into the Permission table. */
export const PERMISSIONS = {
  'users:manage': { group: 'Administration', description: 'Create, edit and deactivate users' },
  'roles:manage': { group: 'Administration', description: 'Edit role permissions' },
  'settings:manage': { group: 'Administration', description: 'Manage system settings and worker limits' },
  'audit:read': { group: 'Administration', description: 'Read audit logs' },
  'workers:read': { group: 'Administration', description: 'See workers and queues' },
  'projects:create': { group: 'Projects', description: 'Create projects' },
  'projects:manage': { group: 'Projects', description: 'Edit project settings' },
  'members:manage': { group: 'Projects', description: 'Add / remove project members' },
  'tests:read': { group: 'Tests', description: 'View tests, collections and suites' },
  'tests:write': { group: 'Tests', description: 'Upload, edit, move and delete tests and collections' },
  'suites:manage': { group: 'Tests', description: 'Create and edit test suites' },
  'environments:read': { group: 'Environments', description: 'View environments (secrets stay masked)' },
  'environments:manage': { group: 'Environments', description: 'Create and edit environments and variables' },
  'executions:run': { group: 'Execution', description: 'Start, cancel and rerun executions' },
  'executions:run-protected': { group: 'Execution', description: 'Run against protected environments (e.g. Production)' },
  'executions:read': { group: 'Execution', description: 'View executions, logs and reports' },
  'reports:export': { group: 'Execution', description: 'Download reports and artifacts' },
  'schedules:manage': { group: 'Execution', description: 'Create and edit schedules' },
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

const READ: Permission[] = ['tests:read', 'environments:read', 'executions:read'];

export const DEFAULT_ROLE_PERMISSIONS: Record<RoleKey, Permission[]> = {
  ADMIN: ALL_PERMISSIONS,
  PROJECT_MANAGER: [
    ...READ,
    'projects:create',
    'projects:manage',
    'members:manage',
    'tests:write',
    'suites:manage',
    'environments:manage',
    'executions:run',
    'executions:run-protected',
    'reports:export',
    'schedules:manage',
    'workers:read',
  ],
  TESTER: [...READ, 'tests:write', 'suites:manage', 'executions:run', 'reports:export'],
  VIEWER: [...READ, 'reports:export'],
};
