import type { BusinessIdKind } from './vocabulary.js';

export type { BusinessIdKind } from './vocabulary.js';

export type Brand<T, B extends string> = T & { readonly __brand: B };

export type WorkflowId = Brand<string, 'WorkflowId'>;
export type NodeId = Brand<string, 'NodeId'>;
export type CandidateGroupId = Brand<string, 'CandidateGroupId'>;
export type StageId = Brand<string, 'StageId'>;
export type DecisionId = Brand<string, 'DecisionId'>;
export type DecisionBatchId = Brand<string, 'DecisionBatchId'>;
export type OptionId = Brand<string, 'OptionId'>;
export type SnapshotId = Brand<string, 'SnapshotId'>;
export type OperationId = Brand<string, 'OperationId'>;
export type ManifestId = Brand<string, 'ManifestId'>;
export type HandoffId = Brand<string, 'HandoffId'>;
export type AuditEventId = Brand<string, 'AuditEventId'>;
export type Revision = Brand<number, 'Revision'>;
export type IsoTimestamp = Brand<string, 'IsoTimestamp'>;

/** Host-issued identifiers are opaque; only their character safety is asserted. */
export type NativeSessionId = Brand<string, 'NativeSessionId'>;
export type NativeRunId = Brand<string, 'NativeRunId'>;
export type NativeWorkspaceId = Brand<string, 'NativeWorkspaceId'>;

export interface BusinessIdByKind {
  readonly workflow: WorkflowId;
  readonly node: NodeId;
  readonly candidateGroup: CandidateGroupId;
  readonly stage: StageId;
  readonly decision: DecisionId;
  readonly option: OptionId;
  readonly snapshot: SnapshotId;
  readonly operation: OperationId;
  readonly manifest: ManifestId;
  readonly handoff: HandoffId;
  readonly batch: DecisionBatchId;
  readonly auditEvent: AuditEventId;
}

export type BrandedBusinessId = BusinessIdByKind[BusinessIdKind];

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** Host IDs are printable ASCII tokens without whitespace, at most 256 chars. */
const OPAQUE_NATIVE_ID_PATTERN = /^[\x21-\x7e]{1,256}$/;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

export function isRevision(value: unknown): value is Revision {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** Canonical UTC ISO-8601 with millisecond precision, e.g. 2026-12-29T03:19:28.910Z. */
export function isIsoTimestamp(value: unknown): value is IsoTimestamp {
  if (typeof value !== 'string' || !TIMESTAMP_PATTERN.test(value)) return false;
  const parsed = new Date(value);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString() === value;
}

export function isNativeSessionId(value: unknown): value is NativeSessionId {
  return typeof value === 'string' && OPAQUE_NATIVE_ID_PATTERN.test(value);
}

export function isNativeRunId(value: unknown): value is NativeRunId {
  return typeof value === 'string' && OPAQUE_NATIVE_ID_PATTERN.test(value);
}

export function isNativeWorkspaceId(value: unknown): value is NativeWorkspaceId {
  return typeof value === 'string' && OPAQUE_NATIVE_ID_PATTERN.test(value);
}

function parseBranded<T>(value: unknown, guard: (candidate: unknown) => boolean): T | null {
  return guard(value) ? (value as T) : null;
}

export function parseWorkflowId(value: unknown): WorkflowId | null {
  return parseBranded<WorkflowId>(value, isUuid);
}
export function parseNodeId(value: unknown): NodeId | null {
  return parseBranded<NodeId>(value, isUuid);
}
export function parseCandidateGroupId(value: unknown): CandidateGroupId | null {
  return parseBranded<CandidateGroupId>(value, isUuid);
}
export function parseStageId(value: unknown): StageId | null {
  return parseBranded<StageId>(value, isUuid);
}
export function parseDecisionId(value: unknown): DecisionId | null {
  return parseBranded<DecisionId>(value, isUuid);
}
export function parseDecisionBatchId(value: unknown): DecisionBatchId | null {
  return parseBranded<DecisionBatchId>(value, isUuid);
}
export function parseOptionId(value: unknown): OptionId | null {
  return parseBranded<OptionId>(value, isUuid);
}
export function parseSnapshotId(value: unknown): SnapshotId | null {
  return parseBranded<SnapshotId>(value, isUuid);
}
export function parseOperationId(value: unknown): OperationId | null {
  return parseBranded<OperationId>(value, isUuid);
}
export function parseManifestId(value: unknown): ManifestId | null {
  return parseBranded<ManifestId>(value, isUuid);
}
export function parseHandoffId(value: unknown): HandoffId | null {
  return parseBranded<HandoffId>(value, isUuid);
}
export function parseRevision(value: unknown): Revision | null {
  return isRevision(value) ? value : null;
}
export function parseIsoTimestamp(value: unknown): IsoTimestamp | null {
  return isIsoTimestamp(value) ? value : null;
}
export function parseNativeSessionId(value: unknown): NativeSessionId | null {
  return isNativeSessionId(value) ? value : null;
}
export function parseNativeRunId(value: unknown): NativeRunId | null {
  return isNativeRunId(value) ? value : null;
}
export function parseNativeWorkspaceId(value: unknown): NativeWorkspaceId | null {
  return isNativeWorkspaceId(value) ? value : null;
}
