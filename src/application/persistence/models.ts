import type { JsonValue } from '../../shared/canonical-json.js'
import type { ErrorCode, ErrorDto } from '../../shared/errors/index.js'
import type {
  AuditEventId,
  CandidateGroupId,
  IsoTimestamp,
  NativeSessionId,
  NodeId,
  OperationId,
  Revision,
  SnapshotId,
  StageId,
  WorkflowId,
} from '../../shared/ids.js'
import type {
  GateMode,
  NodeCopyMode,
  NodeHealth,
  NodePhase,
  OperationStatus,
  SessionBindingState,
  SnapshotRecordType,
  WorkflowCreationState,
  WorkflowLifecycle,
} from '../../shared/vocabulary.js'

export interface WorkflowRecord {
  readonly id: WorkflowId
  readonly workspaceId: string
  readonly title: string
  readonly description: string
  readonly templateSnapshot: JsonValue
  readonly implementationMode: GateMode
  readonly acceptanceMode: GateMode
  readonly lifecycle: WorkflowLifecycle
  readonly archivedAt: IsoTimestamp | null
  readonly revision: Revision
  readonly createdAt: IsoTimestamp
  readonly updatedAt: IsoTimestamp
}

export type WorkflowUpdate = Partial<
  Pick<
    WorkflowRecord,
    | 'title'
    | 'description'
    | 'templateSnapshot'
    | 'implementationMode'
    | 'acceptanceMode'
    | 'lifecycle'
    | 'archivedAt'
  >
>

export interface CreateWorkflowInput {
  readonly id: WorkflowId
  readonly workspaceId: string
  readonly title: string
  readonly description: string
  readonly templateSnapshot: JsonValue
  readonly implementationMode: GateMode
  readonly acceptanceMode: GateMode
  readonly lifecycle: WorkflowLifecycle
  readonly archivedAt: IsoTimestamp | null
  readonly createdAt: IsoTimestamp
}

export interface StageRecord {
  readonly id: StageId
  readonly workflowId: WorkflowId
  readonly name: string
  readonly orderIndex: number
  readonly goal: string | null
  readonly suggestedTask: string | null
  readonly constraints: readonly string[]
}

export interface CreateStageInput {
  readonly id: StageId
  readonly workflowId: WorkflowId
  readonly name: string
  readonly orderIndex: number
  readonly goal: string | null
  readonly suggestedTask: string | null
  readonly constraints: readonly string[]
}

export interface CandidateGroupRecord {
  readonly id: CandidateGroupId
  readonly workflowId: WorkflowId
  readonly parentNodeId: NodeId | null
  readonly stageId: StageId | null
  readonly taskTitle: string
  readonly preferredNodeId: NodeId | null
  readonly revision: Revision
  readonly createdAt: IsoTimestamp
  readonly updatedAt: IsoTimestamp
}

export interface NewCandidateGroupInput {
  readonly id: CandidateGroupId
  readonly workflowId: WorkflowId
  readonly parentNodeId: NodeId | null
  readonly stageId: StageId | null
  readonly taskTitle: string
  readonly createdAt: IsoTimestamp
}

export interface NodeRecord {
  readonly id: NodeId
  readonly workflowId: WorkflowId
  readonly groupId: CandidateGroupId
  readonly stageId: StageId | null
  readonly parentNodeId: NodeId | null
  readonly sourceNodeId: NodeId | null
  readonly nativeSessionId: NativeSessionId | null
  readonly nativeForkRef: JsonValue | null
  readonly title: string
  readonly goal: string
  readonly constraints: readonly string[]
  readonly copyMode: NodeCopyMode
  readonly phase: NodePhase
  readonly health: NodeHealth
  readonly archivedAt: IsoTimestamp | null
  readonly revision: Revision
  readonly resumePhase: NodePhase | null
  readonly failedFrom: NodePhase | null
  readonly implementationModeOverride: GateMode | null
  readonly acceptanceModeOverride: GateMode | null
  readonly createdAt: IsoTimestamp
  readonly updatedAt: IsoTimestamp
}

export type NodeUpdate = Partial<
  Pick<
    NodeRecord,
    | 'nativeForkRef'
    | 'title'
    | 'goal'
    | 'constraints'
    | 'phase'
    | 'health'
    | 'archivedAt'
    | 'resumePhase'
    | 'failedFrom'
    | 'implementationModeOverride'
    | 'acceptanceModeOverride'
  >
>

export interface CreateNodeInput {
  readonly id: NodeId
  readonly workflowId: WorkflowId
  readonly groupId: CandidateGroupId
  readonly stageId: StageId | null
  readonly parentNodeId: NodeId | null
  readonly sourceNodeId: NodeId | null
  readonly nativeSessionId: NativeSessionId | null
  readonly nativeForkRef: JsonValue | null
  readonly title: string
  readonly goal: string
  readonly constraints: readonly string[]
  readonly copyMode: NodeCopyMode
  readonly phase: NodePhase
  readonly health: NodeHealth
  readonly archivedAt: IsoTimestamp | null
  readonly resumePhase: NodePhase | null
  readonly failedFrom: NodePhase | null
  readonly implementationModeOverride: GateMode | null
  readonly acceptanceModeOverride: GateMode | null
  readonly createdAt: IsoTimestamp
}

export interface SnapshotRecord {
  readonly id: SnapshotId
  readonly nodeId: NodeId
  readonly type: SnapshotRecordType
  readonly nodeRevision: Revision
  readonly payload: JsonValue
  readonly hash: string
  readonly createdAt: IsoTimestamp
}

export interface AuditEventRecord {
  readonly id: AuditEventId
  readonly workflowId: WorkflowId
  readonly nodeId: NodeId | null
  readonly operationId: OperationId | null
  readonly actor: string
  readonly action: string
  readonly beforeRef: string | null
  readonly afterRef: string | null
  readonly details: JsonValue
  readonly timestamp: IsoTimestamp
}

export interface WorkflowIndexRecord {
  readonly workflowId: WorkflowId
  readonly workspaceId: string
  readonly rootPath: string
  readonly pathKey: string
  readonly labelCache: string | null
  readonly lifecycleCache: WorkflowLifecycle | null
  readonly modifiedAtCache: IsoTimestamp | null
  readonly lastOpenedAt: IsoTimestamp | null
  readonly updatedAt: IsoTimestamp
}

/** Immutable user payload of one workflow creation intent. */
export interface WorkflowCreationPayload {
  readonly title: string
  readonly description: string
  readonly implementationMode: GateMode
  readonly acceptanceMode: GateMode
  readonly stages: readonly string[]
}

/** Durable result of a succeeded creation intent. */
export interface WorkflowCreationResult {
  readonly workflowId: WorkflowId
  readonly workspaceId: string
  readonly rootPath: string
  readonly title: string
}

/** Durable global workflow creation intent (draft/pending/publishing/terminal). */
export interface WorkflowCreationRecord {
  readonly token: string
  readonly idempotencyKey: string
  readonly requestDigest: string
  readonly workflowId: WorkflowId
  readonly workspaceId: string
  readonly rootPath: string
  readonly pathKey: string
  readonly payload: WorkflowCreationPayload
  readonly state: WorkflowCreationState
  readonly revision: Revision
  readonly stagingId: string | null
  readonly publishManifestHash: string | null
  readonly result: WorkflowCreationResult | null
  readonly error: ErrorDto | null
  readonly createdAt: IsoTimestamp
  readonly updatedAt: IsoTimestamp
}

export interface CreateWorkflowCreationInput {
  readonly token: string
  readonly idempotencyKey: string
  readonly requestDigest: string
  readonly workflowId: WorkflowId
  readonly workspaceId: string
  readonly rootPath: string
  readonly pathKey: string
  readonly payload: WorkflowCreationPayload
  readonly createdAt: IsoTimestamp
}

export interface TransitionWorkflowCreationInput {
  readonly token: string
  readonly expectedRevision: Revision
  readonly to: WorkflowCreationState
  readonly updatedAt: IsoTimestamp
  readonly result?: WorkflowCreationResult
  readonly error?: ErrorDto | null
}

export interface UpdateWorkflowCreationEvidenceInput {
  readonly token: string
  readonly expectedRevision: Revision
  readonly updatedAt: IsoTimestamp
  readonly stagingId?: string | null
  readonly publishManifestHash?: string | null
}

export interface SessionBindingRecord {
  readonly nativeSessionId: NativeSessionId
  readonly workflowId: WorkflowId
  readonly nodeId: NodeId
  readonly operationId: OperationId
  readonly state: SessionBindingState
  readonly revision: Revision
  readonly createdAt: IsoTimestamp
  readonly updatedAt: IsoTimestamp
}

export interface ReserveSessionBindingInput {
  readonly nativeSessionId: NativeSessionId
  readonly workflowId: WorkflowId
  readonly nodeId: NodeId
  readonly operationId: OperationId
  readonly createdAt: IsoTimestamp
}

export interface CommitSessionBindingInput {
  readonly nativeSessionId: NativeSessionId
  readonly operationId: OperationId
  readonly expectedRevision: Revision
  readonly updatedAt: IsoTimestamp
}

export interface BindingRegistryState {
  readonly complete: boolean
  readonly missingRoots: number
}

export type OperationResourceRef =
  | {
      readonly kind: 'staging_path'
      readonly pathKind: 'file' | 'directory'
      readonly rootId: string
      readonly relativePath: string
      readonly marker: string
      /** Durable publish intent recorded before rename; absent for plain staging. */
      readonly publishIntent?: FilePublishIntent | undefined
    }
  | {
      readonly kind: 'native_session'
      readonly sessionRef: string
    }

export interface FilePublishIntent {
  readonly destination: string
  readonly manifestHash: string
}

export interface OperationRecord {
  readonly id: OperationId
  readonly idempotencyKey: string
  readonly kind: string
  readonly workflowId: WorkflowId
  readonly nodeId: NodeId | null
  readonly state: OperationStatus
  readonly revision: Revision
  readonly requestDigest: string
  readonly payload: JsonValue
  readonly callMarker: string | null
  readonly result: JsonValue | null
  readonly ownedResources: readonly OperationResourceRef[]
  readonly nativeRef: string | null
  readonly lastErrorCode: ErrorCode | null
  readonly lastError: ErrorDto | null
  readonly createdAt: IsoTimestamp
  readonly updatedAt: IsoTimestamp
}

export interface CreateOperationInput {
  readonly id: OperationId
  readonly idempotencyKey: string
  readonly kind: string
  readonly workflowId: WorkflowId
  readonly nodeId: NodeId | null
  readonly requestDigest: string
  readonly payload: JsonValue
  readonly callMarker: string
  readonly createdAt: IsoTimestamp
}

export interface OperationCreation {
  readonly operation: OperationRecord
  readonly created: boolean
}

export interface TransitionOperationInput {
  readonly operationId: OperationId
  readonly expectedRevision: Revision
  readonly to: OperationStatus
  readonly updatedAt: IsoTimestamp
  readonly result?: JsonValue
  readonly nativeRef?: string | null
  readonly lastError?: ErrorDto | null
}

export interface UpdateOperationResourcesInput {
  readonly operationId: OperationId
  readonly expectedRevision: Revision
  readonly ownedResources: readonly OperationResourceRef[]
  readonly updatedAt: IsoTimestamp
}

export interface RecordNativeEvidenceInput {
  readonly operationId: OperationId
  readonly expectedRevision: Revision
  readonly nativeRef: string
  readonly ownedResources: readonly OperationResourceRef[]
  readonly updatedAt: IsoTimestamp
}
