import type { Execution } from '@testhub/database';
import type { ExecutionStatus, FailureCategory, RunConfig } from '@testhub/shared-types';
import type { LogSink } from '../log-sink';
import type { Progress } from '../progress';

export interface RunContext {
  execution: Execution;
  config: RunConfig;
  sink: LogSink;
  progress: Progress;
  vars: Record<string, string>;
  secrets: string[];
  /** set when a cancel request arrives */
  cancelled: () => boolean;
  /** registers a child execution so cancelling the parent cancels it too */
  addChild: (executionId: string) => void;
}

export interface RunOutcome {
  status: ExecutionStatus;
  category?: FailureCategory;
  message?: string;
}
