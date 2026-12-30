import type { ErrorCode } from '../../shared/errors/index.js';
import type {
  IsoTimestamp,
  NativeSessionId,
  NodeId,
  OperationId,
  Revision,
  WorkflowId,
} from '../../shared/ids.js';
import type {
  LogLevel,
  LogResult,
  NodeHealth,
  NodePhase,
} from '../../shared/vocabulary.js';

/**
 * Allowlisted structured log metadata. User content (titles, goals, tasks,
 * prompts, questions, answers, notes, file contents, tool I/O, credentials or
 * absolute paths) is deliberately absent from this shape.
 */
export interface StructuredLogFields {
  readonly level: LogLevel;
  readonly event: string;
  readonly code?: ErrorCode;
  readonly operationId?: OperationId;
  readonly workflowId?: WorkflowId;
  readonly nodeId?: NodeId;
  readonly nativeSessionId?: NativeSessionId;
  readonly phase?: NodePhase;
  readonly health?: NodeHealth;
  readonly revision?: Revision;
  readonly pathKey?: string;
  readonly result?: LogResult;
}

export interface LogRecord extends StructuredLogFields {
  readonly timestamp: IsoTimestamp;
}

export interface LogSink {
  write(line: string): void;
}

export interface Logger {
  /** Best-effort logging: never throws; returns undefined if the sink failed. */
  log(fields: StructuredLogFields): LogRecord | undefined;
}
