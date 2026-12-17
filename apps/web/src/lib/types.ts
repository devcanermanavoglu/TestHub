import type { ExecutionStatus } from '@testhub/shared-types';

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface Me {
  id: string;
  email: string;
  name: string;
  role: { key: string; name: string };
  permissions: string[];
  notificationPrefs: Record<string, boolean>;
  memberships: { projectId: string; role: { key: string; name: string } | null }[];
  lastLoginAt: string | null;
  createdAt: string;
}

export interface UserRef {
  id: string;
  name: string;
  email?: string;
}

export interface Project {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  icon: string;
  color: string;
  baseUrl: string | null;
  allowedHosts: string[];
  isActive: boolean;
  owner: UserRef;
  createdAt: string;
  updatedAt: string;
  _count: { members: number; repositories: number; collections: number; suites: number; environments: number; schedules?: number };
  testCaseCount?: number;
  executions30d?: number;
  successRate?: number | null;
  lastExecutionAt?: string | null;
  hasExecutions?: boolean;
  myPermissions?: string[];
}

export interface Role {
  id: string;
  key: string;
  name: string;
  description: string | null;
  permissions: { key: string }[];
  _count?: { users: number };
}

export interface Environment {
  id: string;
  projectId: string;
  name: string;
  description: string | null;
  isProtected: boolean;
  _count?: { variables: number };
}

export interface EnvVariable {
  id: string;
  key: string;
  value: string | null;
  hasValue: boolean;
  isSecret: boolean;
  description: string | null;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Repository {
  id: string;
  projectId: string;
  name: string;
  revision: number;
  hasConfig: boolean;
  discoveryStatus: 'IDLE' | 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED';
  discoveryRevision: number | null;
  discoveryError: string | null;
  dependencyWarnings: string[];
  _count?: { testCases: number; files: number };
}

export interface RepoFile {
  id: string;
  path: string;
  isDirectory: boolean;
  isTest: boolean;
  description: string | null;
  currentVersion: number;
  updatedAt: string;
  owner: UserRef | null;
  tags: { id: string; name: string; color: string }[];
}

export interface TestCase {
  id: string;
  fileId: string;
  title: string;
  titlePath: string[];
  fullTitle: string;
  line: number;
  tags: string[];
  lastStatus: ExecutionStatus | null;
  lastRunAt: string | null;
}

export interface FileDetail {
  id: string;
  repositoryId: string;
  projectId: string;
  path: string;
  description: string | null;
  isTest: boolean;
  owner: UserRef | null;
  tags: { id: string; name: string }[];
  testCases: TestCase[];
  currentVersion: number;
  version: { id: string; version: number; repoRevision: number; sha256: string; size: number; message: string | null; createdAt: string; createdBy: UserRef | null; path: string };
  binary: boolean;
  content: string | null;
}

export interface FileVersion {
  id: string;
  version: number;
  repoRevision: number;
  path: string;
  size: number;
  sha256: string;
  message: string | null;
  createdAt: string;
  createdBy: UserRef | null;
}

export interface Collection {
  id: string;
  projectId: string;
  name: string;
  description: string | null;
  currentVersionId: string | null;
  requestCount?: number;
  version?: number;
  updatedAt: string;
}

export interface PmItem {
  id: string;
  itemId: string;
  parentItemId: string | null;
  isFolder: boolean;
  name: string;
  method: string | null;
  url: string | null;
  order: number;
  folderPath: string[];
  setsVariables: string[];
  usesVariables: string[];
  dependsOn: string[];
  lastStatus: ExecutionStatus | null;
}

export interface CollectionDetail extends Omit<Collection, 'version'> {
  items: PmItem[];
  dataFiles: { id: string; name: string; format: string; size: number; createdAt: string }[];
  version: { version: number; createdAt: string } | null;
}

export interface ExecutionRow {
  id: string;
  runNumber: number;
  name: string;
  kind: 'PLAYWRIGHT' | 'POSTMAN' | 'SUITE' | 'K6';
  status: ExecutionStatus;
  environmentName: string | null;
  browser: string | null;
  total: number;
  completed: number;
  passed: number;
  failed: number;
  skipped: number;
  flaky: number;
  durationMs: number | null;
  failureCategory: string | null;
  triggerType: string;
  tags: string[];
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  currentTest: string | null;
  project: { id: string; name: string; color: string; icon?: string };
  triggeredBy: UserRef | null;
  schedule: { id: string; name: string } | null;
}

export interface ExecutionDetail extends ExecutionRow {
  projectId: string;
  parentId: string | null;
  parent: { id: string; runNumber: number; name: string } | null;
  config: Record<string, unknown>;
  plan: Record<string, unknown> & { dependencyWarnings?: string[]; testId?: string };
  repositoryId: string | null;
  repoRevision: number | null;
  collectionId: string | null;
  errorMessage: string | null;
  rerunOfId: string | null;
  suiteId: string | null;
  workerId: string | null;
  infraAttempts: number;
  cancelRequested: boolean;
  queuedAt: string | null;
  lastLogSeq: number;
  children: {
    id: string;
    runNumber: number;
    name: string;
    kind: string;
    status: ExecutionStatus;
    total: number;
    completed: number;
    passed: number;
    failed: number;
    skipped: number;
    durationMs: number | null;
    errorMessage: string | null;
    failureCategory: string | null;
  }[];
}

export interface Step {
  title: string;
  category: string;
  duration: number;
  error?: string;
  location?: { file: string; line: number };
  steps: Step[];
}

export interface ExecutionItem {
  id: string;
  executionId: string;
  kind: 'PLAYWRIGHT' | 'POSTMAN';
  order: number;
  name: string;
  titlePath: string[];
  testCaseId: string | null;
  fileVersionId: string | null;
  file: string | null;
  line: number | null;
  projectName: string | null;
  requestItemId: string | null;
  status: ExecutionStatus;
  durationMs: number;
  retries: number;
  isFlaky: boolean;
  errorMessage: string | null;
  errorStack: string | null;
  errorLocation: { file: string; line: number; column: number; snippet?: string | null } | null;
  details: {
    tags?: string[];
    stdout?: string;
    stderr?: string;
    request?: { method: string; url: string; headers: { key: string; value: string }[]; body: string } | null;
    response?: { code: number; status: string; responseTime: number; size: number; headers: { key: string; value: string }[]; body: string } | null;
    console?: string[];
    errors?: { type: string; message: string }[];
    iteration?: number;
  };
  attempts: { id: string; attempt: number; status: ExecutionStatus; durationMs: number; errorMessage: string | null; errorStack: string | null; steps: Step[]; stdout: string | null; stderr: string | null }[];
  assertions: { id: string; name: string; passed: boolean; skipped: boolean; message: string | null; iteration: number }[];
  artifacts: { id: string; type: string; name: string; contentType: string; size: number; attempt: number | null }[];
}

export interface LogLine {
  seq: number;
  ts: string;
  level: string;
  stream: string;
  message: string;
}

export interface Suite {
  id: string;
  projectId: string;
  name: string;
  description: string | null;
  mode: 'SEQUENTIAL' | 'PARALLEL';
  stopOnFailure: boolean;
  retryFailed: number;
  environmentId: string | null;
  version: number;
  tags: { id: string; name: string }[];
  _count?: { items: number };
  items?: { id: string; order: number; kind: string; label: string; target: Record<string, unknown>; dependsOnId: string | null }[];
  versions?: { id: string; version: number; createdAt: string }[];
  lastExecution?: { id: string; status: ExecutionStatus; createdAt: string } | null;
  updatedAt: string;
}

export interface Schedule {
  id: string;
  projectId: string;
  name: string;
  kind: string;
  target: Record<string, unknown>;
  environmentId: string | null;
  config: Record<string, unknown>;
  cron: string;
  timezone: string;
  isActive: boolean;
  overlapPolicy: 'SKIP' | 'QUEUE' | 'ALLOW';
  notifyOnFailure: boolean;
  notifyOnSuccess: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
  project?: { id: string; name: string; color: string };
  createdBy?: UserRef | null;
  lastExecution?: { id: string; status: ExecutionStatus; runNumber: number } | null;
  upcoming?: string[];
}

export interface Worker {
  id: string;
  hostname: string;
  concurrency: number;
  runningJobs: number;
  cpuUsage: number;
  memoryUsage: number;
  memoryTotal: number;
  version: string | null;
  startedAt: string;
  lastHeartbeatAt: string;
  online: boolean;
  activeExecutions?: number;
  jobs?: { id: string; runNumber: number; name: string; status: string; startedAt: string | null; project: { name: string } }[];
}

export interface Notification {
  id: string;
  type: string;
  title: string;
  message: string;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}
