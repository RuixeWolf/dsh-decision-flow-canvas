import type {
  AuditEventRecord,
  CandidateGroupRecord,
  NodeRecord,
  OperationRecord,
  SessionBindingRecord,
  SnapshotRecord,
  StageRecord,
  WorkflowCreationRecord,
  WorkflowIndexRecord,
  WorkflowRecord,
} from '../../../application/persistence/models.js'
import type { JsonValue } from '../../../shared/canonical-json.js'
import {
  errorDtoSchema,
  jsonObjectSchema,
  jsonValueSchema,
  operationPayloadWrapperSchema,
  operationResourcesSchema,
  stringListSchema,
  workflowCreationPayloadSchema,
  workflowCreationResultSchema,
} from '../../../shared/dto/index.js'
import { appError, isErrorCode, type ErrorDto } from '../../../shared/errors/index.js'
import {
  isIsoTimestamp,
  isNativeSessionId,
  isUuid,
  type AuditEventId,
  type CandidateGroupId,
  type IsoTimestamp,
  type NativeSessionId,
  type NodeId,
  type OperationId,
  type Revision,
  type SnapshotId,
  type StageId,
  type WorkflowId,
} from '../../../shared/ids.js'
import {
  DATABASE_KINDS,
  GATE_MODES,
  includesValue,
  NODE_COPY_MODES,
  NODE_HEALTHS,
  NODE_PHASES,
  SESSION_BINDING_STATES,
  SNAPSHOT_RECORD_TYPES,
  WORKFLOW_CREATION_STATES,
  WORKFLOW_LIFECYCLES,
  type DatabaseKind,
} from '../../../shared/vocabulary.js'

export type RawRow = Readonly<Record<string, unknown>>

export interface ZodLike<T> {
  safeParse(
    input: unknown
  ): { readonly success: true; readonly data: T } | { readonly success: false }
}

function corruptRow(kind: DatabaseKind): never {
  throw appError('DATABASE_CORRUPT', { databaseKind: kind, reason: 'unreadable' })
}

function text(
  row: RawRow,
  key: string,
  kind: DatabaseKind,
  allowEmpty = false,
  max = 20000
): string {
  const value = row[key]
  if (typeof value !== 'string' || value.length > max || (!allowEmpty && value.length === 0)) {
    corruptRow(kind)
  }
  return value
}

function nullableText(row: RawRow, key: string, kind: DatabaseKind, max = 20000): string | null {
  const value = row[key]
  if (value === null) return null
  if (typeof value !== 'string' || value.length > max) corruptRow(kind)
  return value
}

function int(row: RawRow, key: string, kind: DatabaseKind, min = 0): number {
  const value = row[key]
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) corruptRow(kind)
  return value
}

function flag(row: RawRow, key: string, kind: DatabaseKind): boolean {
  const value = row[key]
  if (value !== 0 && value !== 1) corruptRow(kind)
  return value === 1
}

function uuid<T extends string>(row: RawRow, key: string, kind: DatabaseKind): T {
  const value = row[key]
  if (!isUuid(value)) corruptRow(kind)
  return value as T
}

function nullableUuid<T extends string>(row: RawRow, key: string, kind: DatabaseKind): T | null {
  const value = row[key]
  if (value === null) return null
  if (!isUuid(value)) corruptRow(kind)
  return value as T
}

function timestamp(row: RawRow, key: string, kind: DatabaseKind): IsoTimestamp {
  const value = row[key]
  if (!isIsoTimestamp(value)) corruptRow(kind)
  return value
}

function nullableTimestamp(row: RawRow, key: string, kind: DatabaseKind): IsoTimestamp | null {
  const value = row[key]
  if (value === null) return null
  if (!isIsoTimestamp(value)) corruptRow(kind)
  return value
}

function enumValue<T extends string>(
  row: RawRow,
  key: string,
  values: readonly T[],
  kind: DatabaseKind
): T {
  const value = row[key]
  if (!includesValue(values, value)) corruptRow(kind)
  return value
}

function nullableEnum<T extends string>(
  row: RawRow,
  key: string,
  values: readonly T[],
  kind: DatabaseKind
): T | null {
  const value = row[key]
  if (value === null) return null
  if (!includesValue(values, value)) corruptRow(kind)
  return value
}

export function parseJsonColumn<T>(raw: unknown, schema: ZodLike<T>, kind: DatabaseKind): T {
  if (typeof raw !== 'string') corruptRow(kind)
  let parsed: unknown
  try {
    parsed = JSON.parse(raw) as unknown
  } catch {
    corruptRow(kind)
  }
  const result = schema.safeParse(parsed)
  if (!result.success) corruptRow(kind)
  return result.data
}

export function parseNullableJsonColumn<T>(
  raw: unknown,
  schema: ZodLike<T>,
  kind: DatabaseKind
): T | null {
  if (raw === null) return null
  return parseJsonColumn(raw, schema, kind)
}

export function writeJsonColumn<T>(value: T, schema: ZodLike<T>, kind: DatabaseKind): string {
  const result = schema.safeParse(value)
  if (!result.success) {
    throw appError('INVALID_REQUEST', { field: 'json', reason: 'schema_invalid' })
  }
  try {
    return JSON.stringify(result.data)
  } catch {
    corruptRow(kind)
  }
}

export function parseErrorDtoColumn(raw: unknown, kind: DatabaseKind): ErrorDto | null {
  if (raw === null) return null
  return parseJsonColumn(raw, errorDtoSchema as unknown as ZodLike<ErrorDto>, kind)
}

export function parseWorkflowRow(row: RawRow, kind: DatabaseKind = 'workflow'): WorkflowRecord {
  return {
    id: uuid<WorkflowId>(row, 'id', kind),
    workspaceId: text(row, 'workspace_id', kind, false, 256),
    title: text(row, 'title', kind, false, 1000),
    description: text(row, 'description', kind, true, 20000),
    templateSnapshot: parseJsonColumn(row.template_snapshot_json, jsonObjectSchema, kind),
    implementationMode: enumValue(row, 'implementation_mode', GATE_MODES, kind),
    acceptanceMode: enumValue(row, 'acceptance_mode', GATE_MODES, kind),
    lifecycle: enumValue(row, 'lifecycle', WORKFLOW_LIFECYCLES, kind),
    archivedAt: nullableTimestamp(row, 'archived_at', kind),
    revision: int(row, 'revision', kind) as Revision,
    createdAt: timestamp(row, 'created_at', kind),
    updatedAt: timestamp(row, 'updated_at', kind),
  }
}

export function parseStageRow(row: RawRow, kind: DatabaseKind = 'workflow'): StageRecord {
  return {
    id: uuid<StageId>(row, 'id', kind),
    workflowId: uuid<WorkflowId>(row, 'workflow_id', kind),
    name: text(row, 'name', kind, false, 500),
    orderIndex: int(row, 'order_index', kind),
    goal: nullableText(row, 'goal', kind),
    suggestedTask: nullableText(row, 'suggested_task', kind),
    constraints: parseJsonColumn(row.constraints_json, stringListSchema, kind),
  }
}

export function parseCandidateGroupRow(
  row: RawRow,
  kind: DatabaseKind = 'workflow'
): CandidateGroupRecord {
  return {
    id: uuid<CandidateGroupId>(row, 'id', kind),
    workflowId: uuid<WorkflowId>(row, 'workflow_id', kind),
    parentNodeId: nullableUuid<NodeId>(row, 'parent_node_id', kind),
    stageId: nullableUuid<StageId>(row, 'stage_id', kind),
    taskTitle: text(row, 'task_title', kind, false, 1000),
    preferredNodeId: nullableUuid<NodeId>(row, 'preferred_node_id', kind),
    revision: int(row, 'revision', kind) as Revision,
    createdAt: timestamp(row, 'created_at', kind),
    updatedAt: timestamp(row, 'updated_at', kind),
  }
}

export function parseNodeRow(row: RawRow, kind: DatabaseKind = 'workflow'): NodeRecord {
  const nativeSessionValue = row.native_session_id
  if (nativeSessionValue !== null && !isNativeSessionId(nativeSessionValue)) corruptRow(kind)
  return {
    id: uuid<NodeId>(row, 'id', kind),
    workflowId: uuid<WorkflowId>(row, 'workflow_id', kind),
    groupId: uuid<CandidateGroupId>(row, 'group_id', kind),
    stageId: nullableUuid<StageId>(row, 'stage_id', kind),
    parentNodeId: nullableUuid<NodeId>(row, 'parent_node_id', kind),
    sourceNodeId: nullableUuid<NodeId>(row, 'source_node_id', kind),
    nativeSessionId: nativeSessionValue as NativeSessionId | null,
    nativeForkRef: parseNullableJsonColumn(row.native_fork_ref_json, jsonValueSchema, kind),
    title: text(row, 'title', kind, false, 1000),
    goal: text(row, 'goal', kind, true, 20000),
    constraints: parseJsonColumn(row.constraints_json, stringListSchema, kind),
    copyMode: enumValue(row, 'copy_mode', NODE_COPY_MODES, kind),
    phase: enumValue(row, 'phase', NODE_PHASES, kind),
    health: enumValue(row, 'health', NODE_HEALTHS, kind),
    archivedAt: nullableTimestamp(row, 'archived_at', kind),
    revision: int(row, 'revision', kind) as Revision,
    resumePhase: nullableEnum(row, 'resume_phase', NODE_PHASES, kind),
    failedFrom: nullableEnum(row, 'failed_from', NODE_PHASES, kind),
    implementationModeOverride: nullableEnum(row, 'implementation_mode_override', GATE_MODES, kind),
    acceptanceModeOverride: nullableEnum(row, 'acceptance_mode_override', GATE_MODES, kind),
    createdAt: timestamp(row, 'created_at', kind),
    updatedAt: timestamp(row, 'updated_at', kind),
  }
}

export function parseSnapshotRow(row: RawRow, kind: DatabaseKind = 'workflow'): SnapshotRecord {
  const hash = text(row, 'hash', kind, false, 200)
  if (!/^[0-9a-f]{64}$/.test(hash)) corruptRow(kind)
  return {
    id: uuid<SnapshotId>(row, 'id', kind),
    nodeId: uuid<NodeId>(row, 'node_id', kind),
    type: enumValue(row, 'type', SNAPSHOT_RECORD_TYPES, kind),
    nodeRevision: int(row, 'node_revision', kind) as Revision,
    payload: parseJsonColumn(row.payload_json, jsonValueSchema, kind),
    hash,
    createdAt: timestamp(row, 'created_at', kind),
  }
}

export function parseAuditEventRow(row: RawRow, kind: DatabaseKind = 'workflow'): AuditEventRecord {
  return {
    id: uuid<AuditEventId>(row, 'id', kind),
    workflowId: uuid<WorkflowId>(row, 'workflow_id', kind),
    nodeId: nullableUuid<NodeId>(row, 'node_id', kind),
    operationId: nullableUuid<OperationId>(row, 'operation_id', kind),
    actor: text(row, 'actor', kind, false, 120),
    action: text(row, 'action', kind, false, 120),
    beforeRef: nullableText(row, 'before_ref', kind, 500),
    afterRef: nullableText(row, 'after_ref', kind, 500),
    details: parseJsonColumn(row.details_json, jsonObjectSchema, kind),
    timestamp: timestamp(row, 'timestamp', kind),
  }
}

export function parseWorkflowIndexRow(
  row: RawRow,
  kind: DatabaseKind = 'global'
): WorkflowIndexRecord {
  return {
    workflowId: uuid<WorkflowId>(row, 'workflow_id', kind),
    workspaceId: text(row, 'workspace_id', kind, false, 256),
    rootPath: text(row, 'root_path', kind, false, 2000),
    pathKey: text(row, 'path_key', kind, false, 2000),
    labelCache: nullableText(row, 'label_cache', kind, 1000),
    lifecycleCache: nullableEnum(row, 'lifecycle_cache', WORKFLOW_LIFECYCLES, kind),
    modifiedAtCache: nullableTimestamp(row, 'modified_at_cache', kind),
    lastOpenedAt: nullableTimestamp(row, 'last_opened_at', kind),
    updatedAt: timestamp(row, 'updated_at', kind),
  }
}

export function parseWorkflowCreationRow(
  row: RawRow,
  kind: DatabaseKind = 'global'
): WorkflowCreationRecord {
  const payload = parseJsonColumn(row.payload_json, workflowCreationPayloadSchema, kind)
  const result = parseNullableJsonColumn(row.result_json, workflowCreationResultSchema, kind)
  const error = parseErrorDtoColumn(row.error_json, kind)
  const token = text(row, 'token', kind, false, 64)
  if (!isUuid(token)) corruptRow(kind)
  const requestDigest = text(row, 'request_digest', kind, false, 64)
  if (!/^[0-9a-f]{64}$/.test(requestDigest)) corruptRow(kind)
  return {
    token,
    idempotencyKey: text(row, 'idempotency_key', kind, false, 200),
    requestDigest,
    workflowId: uuid<WorkflowId>(row, 'workflow_id', kind),
    workspaceId: text(row, 'workspace_id', kind, false, 256),
    rootPath: text(row, 'root_path', kind, false, 2000),
    pathKey: text(row, 'path_key', kind, false, 2000),
    payload: {
      title: payload.title,
      description: payload.description,
      implementationMode: payload.implementationMode,
      acceptanceMode: payload.acceptanceMode,
      stages: [...payload.stages],
    },
    state: enumValue(row, 'state', WORKFLOW_CREATION_STATES, kind),
    revision: int(row, 'revision', kind) as Revision,
    stagingId: nullableText(row, 'staging_id', kind, 64),
    publishManifestHash: nullableText(row, 'publish_manifest_hash', kind, 64),
    result:
      result === null
        ? null
        : {
            workflowId: result.workflowId,
            workspaceId: result.workspaceId,
            rootPath: result.rootPath,
            title: result.title,
          },
    error,
    createdAt: timestamp(row, 'created_at', kind),
    updatedAt: timestamp(row, 'updated_at', kind),
  }
}

export function parseSessionBindingRow(
  row: RawRow,
  kind: DatabaseKind = 'global'
): SessionBindingRecord {
  const nativeSessionValue = row.native_session_id
  if (!isNativeSessionId(nativeSessionValue)) corruptRow(kind)
  return {
    nativeSessionId: nativeSessionValue,
    workflowId: uuid<WorkflowId>(row, 'workflow_id', kind),
    nodeId: uuid<NodeId>(row, 'node_id', kind),
    operationId: uuid<OperationId>(row, 'operation_id', kind),
    state: enumValue(row, 'state', SESSION_BINDING_STATES, kind),
    revision: int(row, 'revision', kind) as Revision,
    createdAt: timestamp(row, 'created_at', kind),
    updatedAt: timestamp(row, 'updated_at', kind),
  }
}

export function parseOperationRow(row: RawRow, kind: DatabaseKind = 'workflow'): OperationRecord {
  const wrapper = parseJsonColumn(row.payload_json, operationPayloadWrapperSchema, kind)
  const result = parseNullableJsonColumn(row.result_json, jsonValueSchema, kind)
  const ownedResources = parseJsonColumn(row.owned_resources_json, operationResourcesSchema, kind)
  const lastError = parseErrorDtoColumn(row.last_error_json, kind)
  const lastErrorCodeValue = row.last_error_code
  if (
    lastErrorCodeValue !== null &&
    (typeof lastErrorCodeValue !== 'string' || !isErrorCode(lastErrorCodeValue))
  ) {
    corruptRow(kind)
  }
  const lastErrorCode = lastErrorCodeValue as OperationRecord['lastErrorCode']
  if ((lastErrorCode === null) !== (lastError === null)) corruptRow(kind)
  if (lastErrorCode !== null && lastError !== null && lastErrorCode !== lastError.code)
    corruptRow(kind)
  const idempotencyKey = text(row, 'idempotency_key', kind, false, 200)
  const kindValue = text(row, 'kind', kind, false, 64)
  if (!/^[a-z][a-z0-9_]{0,63}$/.test(kindValue)) corruptRow(kind)
  const requestDigest = text(row, 'request_digest', kind, false, 64)
  if (!/^[0-9a-f]{64}$/.test(requestDigest)) corruptRow(kind)
  return {
    id: uuid<OperationId>(row, 'id', kind),
    idempotencyKey,
    kind: kindValue,
    workflowId: uuid<WorkflowId>(row, 'workflow_id', kind),
    nodeId: nullableUuid<NodeId>(row, 'node_id', kind),
    state: enumValue(
      row,
      'state',
      ['pending', 'in_progress', 'succeeded', 'failed', 'recovery_required'] as const,
      kind
    ),
    revision: int(row, 'revision', kind) as Revision,
    requestDigest,
    payload: wrapper.request,
    callMarker: wrapper.callMarker,
    result,
    ownedResources,
    nativeRef: nullableText(row, 'native_ref', kind, 500),
    lastErrorCode,
    lastError,
    createdAt: timestamp(row, 'created_at', kind),
    updatedAt: timestamp(row, 'updated_at', kind),
  }
}

export function parseBindingRegistryStateRow(
  row: RawRow,
  kind: DatabaseKind = 'global'
): { readonly complete: boolean; readonly missingRoots: number } {
  return {
    complete: flag(row, 'complete', kind),
    missingRoots: int(row, 'missing_roots', kind),
  }
}

export function assertDatabaseKindValue(value: unknown): DatabaseKind {
  if (!includesValue(DATABASE_KINDS, value)) {
    throw appError('INVALID_REQUEST', { field: 'databaseKind', reason: 'schema_invalid' })
  }
  return value
}

export function assertJsonValue(value: unknown): JsonValue {
  const parsed = jsonValueSchema.safeParse(value)
  if (!parsed.success) {
    throw appError('INVALID_REQUEST', { field: 'json', reason: 'schema_invalid' })
  }
  return parsed.data
}
