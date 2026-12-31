import type { AppResult } from '../../shared/errors/index.js'
import type {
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
  AuditEventRecord,
  BindingRegistryState,
  CandidateGroupRecord,
  CommitSessionBindingInput,
  CreateNodeInput,
  CreateOperationInput,
  CreateStageInput,
  CreateWorkflowCreationInput,
  CreateWorkflowInput,
  NewCandidateGroupInput,
  NodeRecord,
  NodeUpdate,
  OperationCreation,
  OperationRecord,
  OperationResourceRef,
  RecordNativeEvidenceInput,
  ReserveSessionBindingInput,
  SessionBindingRecord,
  SnapshotRecord,
  StageRecord,
  TransitionOperationInput,
  TransitionWorkflowCreationInput,
  UpdateOperationResourcesInput,
  UpdateWorkflowCreationEvidenceInput,
  WorkflowCreationRecord,
  WorkflowIndexRecord,
  WorkflowRecord,
  WorkflowUpdate,
} from './models.js'

export interface WorkflowIndexRepository {
  upsert(record: WorkflowIndexRecord): AppResult<WorkflowIndexRecord>
  get(workflowId: WorkflowId): AppResult<WorkflowIndexRecord | null>
  findByPathKey(pathKey: string): AppResult<WorkflowIndexRecord | null>
  list(): AppResult<readonly WorkflowIndexRecord[]>
  updateCache(
    workflowId: WorkflowId,
    cache: {
      readonly labelCache: string | null
      readonly lifecycleCache: WorkflowIndexRecord['lifecycleCache']
      readonly modifiedAtCache: WorkflowIndexRecord['modifiedAtCache']
      readonly lastOpenedAt: IsoTimestamp | null
    },
    updatedAt: IsoTimestamp
  ): AppResult<WorkflowIndexRecord>
}

export interface WorkflowCreationRepository {
  createOrGet(
    input: CreateWorkflowCreationInput
  ): AppResult<{ readonly record: WorkflowCreationRecord; readonly created: boolean }>
  getByToken(token: string): AppResult<WorkflowCreationRecord | null>
  getByIdempotencyKey(key: string): AppResult<WorkflowCreationRecord | null>
  getByPathKey(pathKey: string): AppResult<WorkflowCreationRecord | null>
  list(): AppResult<readonly WorkflowCreationRecord[]>
  listRecoverable(): AppResult<readonly WorkflowCreationRecord[]>
  transition(input: TransitionWorkflowCreationInput): AppResult<WorkflowCreationRecord>
  updateEvidence(input: UpdateWorkflowCreationEvidenceInput): AppResult<WorkflowCreationRecord>
  delete(token: string): AppResult<void>
}

export interface SessionBindingRepository {
  reserve(input: ReserveSessionBindingInput): AppResult<SessionBindingRecord>
  get(nativeSessionId: NativeSessionId): AppResult<SessionBindingRecord | null>
  findByNode(workflowId: WorkflowId, nodeId: NodeId): AppResult<SessionBindingRecord | null>
  list(): AppResult<readonly SessionBindingRecord[]>
  commit(input: CommitSessionBindingInput): AppResult<SessionBindingRecord>
  replaceAll(input: {
    readonly bindings: readonly ReserveSessionBindingInput[]
    readonly updatedAt: IsoTimestamp
  }): AppResult<void>
  getRegistryState(): AppResult<BindingRegistryState>
  setRegistryState(
    state: BindingRegistryState,
    updatedAt: IsoTimestamp
  ): AppResult<BindingRegistryState>
}

export interface WorkflowRepository {
  createWorkflow(input: CreateWorkflowInput): AppResult<WorkflowRecord>
  getWorkflow(id: WorkflowId): AppResult<WorkflowRecord | null>
  listWorkflows(): AppResult<readonly WorkflowRecord[]>
  updateWorkflow(
    id: WorkflowId,
    expectedRevision: Revision,
    patch: WorkflowUpdate,
    updatedAt: IsoTimestamp
  ): AppResult<WorkflowRecord>

  createStage(input: CreateStageInput): AppResult<StageRecord>
  getStage(id: StageId): AppResult<StageRecord | null>
  listStages(workflowId: WorkflowId): AppResult<readonly StageRecord[]>

  createCandidateGroup(input: NewCandidateGroupInput): AppResult<CandidateGroupRecord>
  getCandidateGroup(id: CandidateGroupId): AppResult<CandidateGroupRecord | null>
  listCandidateGroups(workflowId: WorkflowId): AppResult<readonly CandidateGroupRecord[]>
  setPreferredNode(
    id: CandidateGroupId,
    preferredNodeId: NodeId | null,
    expectedRevision: Revision,
    updatedAt: IsoTimestamp
  ): AppResult<CandidateGroupRecord>

  createNode(input: CreateNodeInput): AppResult<NodeRecord>
  getNode(id: NodeId): AppResult<NodeRecord | null>
  listNodes(workflowId: WorkflowId): AppResult<readonly NodeRecord[]>
  updateNode(
    id: NodeId,
    expectedRevision: Revision,
    patch: NodeUpdate,
    updatedAt: IsoTimestamp
  ): AppResult<NodeRecord>
  updateNodeWithAudit(
    id: NodeId,
    expectedRevision: Revision,
    patch: NodeUpdate,
    updatedAt: IsoTimestamp,
    audit: AuditEventRecord
  ): AppResult<{ readonly node: NodeRecord; readonly audit: AuditEventRecord }>
  bindNodeNativeSession(
    id: NodeId,
    nativeSessionId: NativeSessionId,
    expectedRevision: Revision,
    updatedAt: IsoTimestamp
  ): AppResult<NodeRecord>

  appendSnapshot(record: SnapshotRecord): AppResult<SnapshotRecord>
  getSnapshot(id: SnapshotId): AppResult<SnapshotRecord | null>
  listSnapshotsByNode(nodeId: NodeId): AppResult<readonly SnapshotRecord[]>

  appendAuditEvent(record: AuditEventRecord): AppResult<AuditEventRecord>
  listAuditEvents(workflowId: WorkflowId): AppResult<readonly AuditEventRecord[]>
}

export interface OperationRepository {
  createOrGet(input: CreateOperationInput): AppResult<OperationCreation>
  get(id: OperationId): AppResult<OperationRecord | null>
  getByIdempotencyKey(key: string): AppResult<OperationRecord | null>
  transition(input: TransitionOperationInput): AppResult<OperationRecord>
  transitionWithAudit(
    input: TransitionOperationInput,
    audit: AuditEventRecord
  ): AppResult<{ readonly operation: OperationRecord; readonly audit: AuditEventRecord }>
  updateOwnedResources(input: UpdateOperationResourcesInput): AppResult<OperationRecord>
  updateOwnedResourcesWithAudit(
    input: UpdateOperationResourcesInput,
    audit: AuditEventRecord
  ): AppResult<{ readonly operation: OperationRecord; readonly audit: AuditEventRecord }>
  /** Persists a host-issued native Session ID as durable operation evidence before further steps. */
  recordNativeEvidence(input: RecordNativeEvidenceInput): AppResult<OperationRecord>
  list(): AppResult<readonly OperationRecord[]>
  listNonTerminal(): AppResult<readonly OperationRecord[]>
  listActiveByNode(nodeId: NodeId): AppResult<readonly OperationRecord[]>
  listByNode(nodeId: NodeId): AppResult<readonly OperationRecord[]>
}

export interface CreateRootIntentInput {
  readonly workflowId: WorkflowId
  readonly group: NewCandidateGroupInput
  readonly node: CreateNodeInput
  readonly operation: CreateOperationInput
}

export interface RootIntentCreation {
  readonly created: boolean
  readonly operation: OperationRecord
  readonly group: CandidateGroupRecord
  readonly node: NodeRecord
}

/**
 * Atomic root intent: one workflow-database transaction records the root
 * candidate group, the provisioning root node and the workflow-level
 * `provision_root` operation before any file or host side effect.
 */
export interface RootIntentRepository {
  createRootIntent(input: CreateRootIntentInput): AppResult<RootIntentCreation>
  findRoot(workflowId: WorkflowId): AppResult<NodeRecord | null>
}

export type SessionBindingUpdater = (input: {
  readonly ownedResources: readonly OperationResourceRef[]
  readonly updatedAt: IsoTimestamp
}) => AppResult<OperationRecord>
