import { z } from 'zod';

export const BROWSERS = ['chromium', 'firefox', 'webkit'] as const;
export type Browser = (typeof BROWSERS)[number];

export const runConfigSchema = z.object({
  browser: z.enum(['chromium', 'firefox', 'webkit', 'all']).default('chromium'),
  headless: z.boolean().default(true),
  mode: z.enum(['parallel', 'sequential']).default('parallel'),
  workers: z.number().int().min(1).max(8).default(2),
  retries: z.number().int().min(0).max(5).default(0),
  /** per-test timeout, ms */
  timeoutMs: z.number().int().min(1_000).max(600_000).default(30_000),
  /** whole execution hard limit, ms */
  executionTimeoutMs: z.number().int().min(10_000).max(7_200_000).default(1_800_000),
  screenshot: z.enum(['off', 'on', 'only-on-failure']).default('only-on-failure'),
  video: z.enum(['off', 'on', 'retain-on-failure', 'on-first-retry']).default('retain-on-failure'),
  trace: z.enum(['off', 'on', 'retain-on-failure', 'on-first-retry']).default('retain-on-failure'),
  baseUrl: z.string().url().optional().or(z.literal('').transform(() => undefined)),
  /** Newman */
  iterations: z.number().int().min(1).max(100).default(1),
  dataFileId: z.string().uuid().optional(),
  requestTimeoutMs: z.number().int().min(100).max(300_000).default(30_000),
  bail: z.boolean().default(false),
  /** Newman: write pm.environment.set(...) values back to the run's environment (manual runs by environment managers only). */
  persistEnvironment: z.boolean().default(false),
});
export type RunConfig = z.infer<typeof runConfigSchema>;

const playwrightTarget = z.object({
  type: z.literal('playwright'),
  repositoryId: z.string().uuid(),
  /** Empty selection = every test in the repository. */
  testCaseIds: z.array(z.string().uuid()).optional(),
  fileIds: z.array(z.string().uuid()).optional(),
  folder: z.string().optional(),
  tag: z.string().optional(),
});
const postmanTarget = z.object({
  type: z.literal('postman'),
  collectionId: z.string().uuid(),
  /** Request or folder item ids. Empty = whole collection. */
  itemIds: z.array(z.string()).optional(),
});

/** What to run. Resolved by the API into an immutable ExecutionPlan at creation time. */
export const executionTargetSchema = z.discriminatedUnion('type', [
  playwrightTarget,
  postmanTarget,
  z.object({ type: z.literal('suite'), suiteId: z.string().uuid() }),
  /** Every automation of the project; optionally only one kind. */
  z.object({ type: z.literal('project'), only: z.enum(['playwright', 'postman']).optional() }),
  /** Several collections / repositories under one parent execution. */
  z.object({ type: z.literal('multi'), targets: z.array(z.union([playwrightTarget, postmanTarget])).min(1) }),
]);
export type PlaywrightTarget = z.infer<typeof playwrightTarget>;
export type PostmanTarget = z.infer<typeof postmanTarget>;
export const leafTargetSchema = z.union([playwrightTarget, postmanTarget]);
export type ExecutionTarget = z.infer<typeof executionTargetSchema>;

export interface PlaywrightPlan {
  type: 'playwright';
  repositoryId: string;
  repoRevision: number;
  /** "path/to/file.spec.ts:12" locations; empty = run everything */
  locations: string[];
  grep?: string;
  /** For bookkeeping: testCaseId → location */
  testCases: { id: string; location: string; fileVersionId?: string }[];
}

export interface PostmanPlan {
  type: 'postman';
  collectionId: string;
  collectionVersionId: string;
  /** Selected request/folder item ids; empty = whole collection */
  itemIds: string[];
  dependencyWarnings: string[];
}

export interface SuitePlan {
  type: 'suite';
  suiteId?: string;
  mode: 'SEQUENTIAL' | 'PARALLEL';
  stopOnFailure: boolean;
  retryFailed: number;
  /** child execution ids, in order, with their dependency (by child id) */
  children: { executionId: string; dependsOn?: string }[];
}

export type ExecutionPlan = PlaywrightPlan | PostmanPlan | SuitePlan;

export const createExecutionSchema = z.object({
  projectId: z.string().uuid(),
  target: executionTargetSchema,
  environmentId: z.string().uuid().optional(),
  config: runConfigSchema.partial().default({}),
  /** Required when running against a protected environment. */
  confirmProtected: z.boolean().optional(),
  name: z.string().max(200).optional(),
});
export type CreateExecutionInput = z.infer<typeof createExecutionSchema>;

/** BullMQ job payloads */
export interface ExecutionJob {
  executionId: string;
}
export interface DiscoveryJob {
  repositoryId: string;
  revision: number;
}
export interface ScheduleJob {
  scheduleId: string;
}

export const QUEUES = {
  performance: 'k6-execution',
  executions: 'executions',
  discovery: 'discovery',
  schedules: 'schedules',
} as const;

/** Redis pub/sub channels (worker → api) */
export const CHANNELS = {
  executionEvents: 'testhub:execution-events',
  cancel: 'testhub:cancel',
  discoveryEvents: 'testhub:discovery-events',
} as const;

export interface LogLine {
  seq: number;
  ts: string;
  level: 'info' | 'warn' | 'error' | 'debug';
  stream: 'stdout' | 'stderr' | 'system';
  message: string;
}

export type ExecutionEvent =
  | { type: 'logs'; executionId: string; lines: LogLine[] }
  | { type: 'status'; executionId: string; parentId?: string | null; status: string; finished?: boolean }
  | {
      type: 'progress';
      executionId: string;
      total: number;
      completed: number;
      passed: number;
      failed: number;
      skipped: number;
      currentTest?: string | null;
    }
  | { type: 'item'; executionId: string; item: { name: string; status: string; durationMs: number } };

/** Socket.IO event names (api ↔ web) */
export const WS = {
  subscribe: 'execution:subscribe',
  unsubscribe: 'execution:unsubscribe',
  snapshot: 'execution:snapshot',
  logs: 'execution:logs',
  status: 'execution:status',
  progress: 'execution:progress',
  item: 'execution:item',
  activity: 'executions:activity',
  notification: 'notification',
  discovery: 'discovery',
} as const;
