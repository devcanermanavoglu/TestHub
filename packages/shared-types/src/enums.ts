export const EXECUTION_STATUSES = [
  'PENDING',
  'QUEUED',
  'PREPARING',
  'RUNNING',
  'PASSED',
  'FAILED',
  'SKIPPED',
  'CANCELLED',
  'TIMEOUT',
  'ERROR',
] as const;
export type ExecutionStatus = (typeof EXECUTION_STATUSES)[number];

export const TERMINAL_STATUSES: readonly ExecutionStatus[] = ['PASSED', 'FAILED', 'SKIPPED', 'CANCELLED', 'TIMEOUT', 'ERROR'];
export const ACTIVE_STATUSES: readonly ExecutionStatus[] = ['PENDING', 'QUEUED', 'PREPARING', 'RUNNING'];
export const isTerminal = (s: ExecutionStatus) => TERMINAL_STATUSES.includes(s);

export type ExecutionKind = 'PLAYWRIGHT' | 'POSTMAN' | 'SUITE' | 'K6';
export type TriggerType = 'MANUAL' | 'SCHEDULE' | 'RERUN' | 'SUITE';
export type FailureCategory = 'ASSERTION' | 'TEST_CODE' | 'INFRASTRUCTURE' | 'TIMEOUT' | 'CANCELLED';

export const ROLE_KEYS = ['ADMIN', 'PROJECT_MANAGER', 'TESTER', 'VIEWER'] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];

export const HTTP_METHOD_COLORS: Record<string, string> = {
  GET: '#22C55E',
  POST: '#F59E0B',
  PUT: '#3B82F6',
  PATCH: '#A855F7',
  DELETE: '#EF4444',
};
