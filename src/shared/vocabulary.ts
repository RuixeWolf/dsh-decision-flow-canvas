/**
 * Portable value vocabularies used by the domain model, DTO schemas, guards
 * and structured logging. No layer may invent alternative spellings for
 * these machine values.
 */

export const NODE_PHASES = [
  'provisioning',
  'draft',
  'analyzing',
  'awaiting_decisions',
  'awaiting_implementation',
  'implementing',
  'awaiting_acceptance',
  'completed',
  'paused',
  'failed',
] as const
export type NodePhase = (typeof NODE_PHASES)[number]

/** Phases that can be entered normally, paused, or failed and later resumed. */
export const PAUSABLE_PHASES = [
  'provisioning',
  'draft',
  'analyzing',
  'awaiting_decisions',
  'awaiting_implementation',
  'implementing',
  'awaiting_acceptance',
] as const
export type PausablePhase = (typeof PAUSABLE_PHASES)[number]
export const RESUMABLE_PHASES = PAUSABLE_PHASES
export type ResumablePhase = PausablePhase

export const NODE_HEALTHS = [
  'ok',
  'native_missing',
  'files_missing',
  'integrity_mismatch',
  'recovery_required',
  'incompatible',
] as const
export type NodeHealth = (typeof NODE_HEALTHS)[number]

export const WORKFLOW_LIFECYCLES = ['active', 'completed'] as const
export type WorkflowLifecycle = (typeof WORKFLOW_LIFECYCLES)[number]

export const GATE_MODES = ['manual', 'automatic'] as const
export type GateMode = (typeof GATE_MODES)[number]

export const GATE_KINDS = ['implementation', 'acceptance'] as const
export type GateKind = (typeof GATE_KINDS)[number]

export const DECISION_REQUIREMENTS = ['required', 'optional'] as const
export type DecisionRequirement = (typeof DECISION_REQUIREMENTS)[number]

export const DECISION_STATUSES = ['pending', 'answered', 'skipped', 'deferred', 'removed'] as const
export type DecisionStatus = (typeof DECISION_STATUSES)[number]

export const DECISION_ANSWER_KINDS = ['option', 'custom', 'skip', 'defer'] as const
export type DecisionAnswerKind = (typeof DECISION_ANSWER_KINDS)[number]

export const NATIVE_RUN_STATUSES = [
  'idle',
  'queued',
  'running',
  'stopping',
  'settled',
  'error',
  'interrupted',
  'unknown',
] as const
export type NativeRunStatus = (typeof NATIVE_RUN_STATUSES)[number]

export const CAPABILITY_STATUSES = ['yes', 'partial', 'no', 'unknown'] as const
export type CapabilityStatus = (typeof CAPABILITY_STATUSES)[number]

export const OPERATION_STATUSES = [
  'pending',
  'in_progress',
  'succeeded',
  'failed',
  'recovery_required',
] as const
export type OperationStatus = (typeof OPERATION_STATUSES)[number]

export const DATABASE_KINDS = ['global', 'workflow'] as const
export type DatabaseKind = (typeof DATABASE_KINDS)[number]

export const SESSION_BINDING_STATES = ['reserved', 'committed'] as const
export type SessionBindingState = (typeof SESSION_BINDING_STATES)[number]

export const NODE_COPY_MODES = ['root', 'dispatch', 'compact', 'native_fork'] as const
export type NodeCopyMode = (typeof NODE_COPY_MODES)[number]

export const SNAPSHOT_RECORD_TYPES = ['copy', 'inheritance', 'completed', 'checkpoint'] as const
export type SnapshotRecordType = (typeof SNAPSHOT_RECORD_TYPES)[number]

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const
export type LogLevel = (typeof LOG_LEVELS)[number]

export const LOG_RESULTS = ['ok', 'failed', 'unknown', 'accepted'] as const
export type LogResult = (typeof LOG_RESULTS)[number]

export const HOST_OPERATIONS = [
  'capabilities',
  'createSession',
  'forkSession',
  'readSession',
  'getRunState',
  'subscribe',
  'followup',
  'cancel',
  'awaitIdle',
  'navigate',
  'listWorkspaces',
  'workspaceMainDirectory',
  'registerWorkspace',
  'listSessions',
  'readSessionState',
  'applyReadOnly',
  'setWorkingDirectory',
  'verifyWorkingDirectory',
] as const
export type HostOperation = (typeof HOST_OPERATIONS)[number]

export const WORKFLOW_WRITE_ACTIONS = [
  'create_node',
  'copy_node',
  'dispatch_child',
  'modify_node',
  'revise_decision',
] as const
export type WorkflowWriteAction = (typeof WORKFLOW_WRITE_ACTIONS)[number]

export const NODE_MUTATION_ACTIONS = [
  'revise_decision',
  'submit_decision',
  'request_implementation',
  'submit_artifacts',
  'update_handoff',
  'record_acceptance',
] as const
export type NodeMutationAction = (typeof NODE_MUTATION_ACTIONS)[number]

export const NODE_READONLY_ACTIONS = [
  'view',
  'export',
  'dispatch',
  'copy',
  'set_preferred',
  'archive',
] as const
export type NodeReadOnlyAction = (typeof NODE_READONLY_ACTIONS)[number]

export type TransitionEndpoint =
  NodePhase | 'workflow:active' | 'workflow:completed' | WorkflowWriteAction

export const EDGE_KINDS = ['solid', 'dashed'] as const
export type EdgeKind = (typeof EDGE_KINDS)[number]

export const DEPENDENT_ARTIFACT_KINDS = [
  'implementation_gate',
  'acceptance_gate',
  'manifest',
  'handoff',
] as const
export type DependentArtifactKind = (typeof DEPENDENT_ARTIFACT_KINDS)[number]

export const INVALID_REQUEST_REASONS = [
  'schema_invalid',
  'empty_value',
  'unknown_code',
  'malformed',
  'unsupported',
  'append_only',
] as const
export type InvalidRequestReason = (typeof INVALID_REQUEST_REASONS)[number]

export const REVISION_ENTITIES = [
  'node',
  'workflow',
  'candidate_group',
  'decision',
  'operation',
  'session_binding',
] as const
export type RevisionEntity = (typeof REVISION_ENTITIES)[number]

export const IMMUTABLE_RELATION_FIELDS = [
  'workflowId',
  'parentNodeId',
  'sourceNodeId',
  'candidateGroupId',
  'stageId',
  'nativeSessionId',
] as const
export type ImmutableRelationField = (typeof IMMUTABLE_RELATION_FIELDS)[number]

export const LINEAGE_INVALID_REASONS = [
  'parent_not_found',
  'parent_cross_workflow',
  'source_not_found',
  'source_cross_workflow',
  'self_reference',
  'cycle',
  'copy_context_mismatch',
  'additional_root_not_allowed',
  'group_not_found',
  'group_cross_workflow',
  'group_parent_mismatch',
  'group_stage_mismatch',
  'duplicate_node_id',
  'dangling_reference',
] as const
export type LineageInvalidReason = (typeof LINEAGE_INVALID_REASONS)[number]

export const CANDIDATE_GROUP_INVALID_REASONS = [
  'preferred_not_member',
  'member_other_group',
  'member_cross_workflow',
  'duplicate_member',
] as const
export type CandidateGroupInvalidReason = (typeof CANDIDATE_GROUP_INVALID_REASONS)[number]

export const BUSY_REASONS = [
  'active_run',
  'run_state_unknown',
  'write_transaction_open',
  'pending_operations',
  'host_not_idle',
  'not_quiescent',
] as const
export type BusyReason = (typeof BUSY_REASONS)[number]

export const HANDOFF_INVALID_REASONS = [
  'missing',
  'not_finalized',
  'stale',
  'manifest_invalid',
  'stale_revision',
] as const
export type HandoffInvalidReason = (typeof HANDOFF_INVALID_REASONS)[number]

export const DECISION_ANSWER_INVALID_REASONS = [
  'answer_missing',
  'malformed',
  'unknown_kind',
  'multiple_primary_selections',
  'option_not_found',
  'custom_text_empty',
  'custom_not_allowed',
  'skip_or_defer_not_allowed',
  'reason_required',
  'note_not_string',
] as const
export type DecisionAnswerInvalidReason = (typeof DECISION_ANSWER_INVALID_REASONS)[number]

export const GATE_STALE_REASONS = [
  'decision_revision_stale',
  'manifest_missing',
  'manifest_stale',
  'manifest_decision_revision_stale',
  'acceptance_evidence_missing',
  'acceptance_evidence_rejected',
  'acceptance_evidence_stale',
] as const
export type GateStaleReason = (typeof GATE_STALE_REASONS)[number]

export const CAPABILITY_UNAVAILABLE_REASONS = [
  'not_wired_in_p1',
  'capability_not_verified',
  'cut_point_outside_verified_boundary',
  'source_not_quiescent',
  'operation_not_supported',
  'service_unavailable',
  'host_version_unverified',
] as const
export type CapabilityUnavailableReason = (typeof CAPABILITY_UNAVAILABLE_REASONS)[number]

export const PERSISTENCE_BUSY_REASONS = ['sqlite_busy', 'sqlite_locked', 'writer_busy'] as const
export type PersistenceBusyReason = (typeof PERSISTENCE_BUSY_REASONS)[number]

export const MIGRATION_FAILURE_REASONS = [
  'prepare',
  'backup',
  'backup_verify',
  'apply',
  'validate',
  'commit',
  'unknown_outcome',
] as const
export type MigrationFailureReason = (typeof MIGRATION_FAILURE_REASONS)[number]

export const DATABASE_CORRUPT_REASONS = [
  'application_id_mismatch',
  'wrong_database_kind',
  'unreadable',
  'integrity_check_failed',
  'ledger_inconsistent',
  'empty_file',
  'missing_schema_migrations',
] as const
export type DatabaseCorruptReason = (typeof DATABASE_CORRUPT_REASONS)[number]

export const RECOVERY_REQUIRED_REASONS = ['unknown_outcome'] as const
export type RecoveryRequiredReason = (typeof RECOVERY_REQUIRED_REASONS)[number]

/** Stages of the workflow-level root provisioning operation (P2). */
export const ROOT_PROVISION_STAGES = ['directory', 'create', 'prepare', 'bind', 'finalize'] as const
export type RootProvisionStage = (typeof ROOT_PROVISION_STAGES)[number]

/** Closed safe reasons why root provisioning stopped before becoming ready (P2). */
export const ROOT_PROVISION_FAILURE_REASONS = [
  'enclosure-invalid',
  'enclosure-missing',
  'enclosure-link',
  'enclosure-outside-root',
  'session-not-found',
  'read-only-unavailable',
  'read-only-not-applied',
  'working-directory-not-applied',
  'working-directory-mismatch',
  'sandbox-root-mismatch',
  'host-rejected',
  'permission-denied',
  'capability-unavailable',
  'unknown-outcome',
  'host-error',
  'storage-error',
] as const
export type RootProvisionFailureReason = (typeof ROOT_PROVISION_FAILURE_REASONS)[number]

/** Closed durable workflow creation intent states (global database, P2). */
export const WORKFLOW_CREATION_STATES = [
  'draft',
  'pending',
  'publishing',
  'succeeded',
  'failed',
  'recovery_required',
] as const
export type WorkflowCreationState = (typeof WORKFLOW_CREATION_STATES)[number]

/** Closed native Session status kinds presented by P2 node views. */
export const NATIVE_SESSION_STATUS_KINDS = [
  'unbound',
  'cold',
  'idle',
  'running',
  'waiting_input',
  'unknown',
  'missing',
] as const
export type NativeSessionStatusKind = (typeof NATIVE_SESSION_STATUS_KINDS)[number]

/** Observed read-only posture of a node's native Session (P2). */
export const READ_ONLY_POSTURES = ['read_only', 'not_read_only', 'unverified'] as const
export type ReadOnlyPosture = (typeof READ_ONLY_POSTURES)[number]

export const PATH_UNSAFE_REASONS = [
  'invalid_type',
  'empty',
  'absolute',
  'drive_or_unc',
  'backslash',
  'empty_segment',
  'dot_segment',
  'control_character',
  'ads_colon',
  'forbidden_character',
  'reserved_name',
  'trailing_dot_or_space',
  'too_long',
  'too_deep',
  'collision',
  'outside_root',
  'reserved_service_path',
  'forged_root',
  'root_not_absolute',
  'root_missing',
  'root_not_directory',
  'root_invalid',
  'destination_invalid',
  'snapshot_id_invalid',
  'staging_id_invalid',
] as const
export type PathUnsafeReason = (typeof PATH_UNSAFE_REASONS)[number]

export const FILE_LINK_UNSAFE_REASONS = [
  'symlink_or_reparse',
  'hard_link',
  'non_regular_file',
  'identity_unavailable',
] as const
export type FileLinkUnsafeReason = (typeof FILE_LINK_UNSAFE_REASONS)[number]

export const FILE_LIMIT_NAMES = ['single_file_bytes', 'tree_bytes', 'entries'] as const
export type FileLimitName = (typeof FILE_LIMIT_NAMES)[number]

export const FILE_CHANGED_REASONS = [
  'identity_changed',
  'size_changed',
  'content_changed',
  'root_changed',
  'directory_changed',
  'source_changed',
] as const
export type FileChangedReason = (typeof FILE_CHANGED_REASONS)[number]

export const FILE_INTEGRITY_REASONS = [
  'missing',
  'hash_mismatch',
  'size_mismatch',
  'manifest_mismatch',
  'manifest_invalid',
  'unexpected_entry',
  'destination_conflict',
  'sidecar_invalid',
  'type_mismatch',
] as const
export type FileIntegrityReason = (typeof FILE_INTEGRITY_REASONS)[number]

export const FILE_LOCKED_REASONS = [
  'busy_or_locked',
  'access_denied_or_locked',
  'too_many_open_files',
] as const
export type FileLockedReason = (typeof FILE_LOCKED_REASONS)[number]

export const CROSS_VOLUME_REASONS = ['device_mismatch', 'exdev'] as const
export type CrossVolumeReason = (typeof CROSS_VOLUME_REASONS)[number]

export const STAGING_OWNERSHIP_INVALID_REASONS = [
  'sidecar_missing',
  'sidecar_invalid',
  'sidecar_mismatch',
  'root_mismatch',
  'operation_mismatch',
  'staging_mismatch',
  'unowned_staging',
  'unexpected_content',
  'forged_staging',
  'staging_not_allocated',
  'unsafe_staging_tree',
] as const
export type StagingOwnershipInvalidReason = (typeof STAGING_OWNERSHIP_INVALID_REASONS)[number]

export const FILE_IO_OPERATIONS = [
  'lstat',
  'open',
  'read',
  'write',
  'readdir',
  'mkdir',
  'rename',
  'fsync',
  'remove',
  'truncate',
] as const
export type FileIoOperation = (typeof FILE_IO_OPERATIONS)[number]

export const FILE_IO_FAILURE_REASONS = [
  'not_found',
  'permission_denied',
  'no_space',
  'not_directory',
  'is_directory',
  'already_exists',
  'io_error',
  'unknown',
] as const
export type FileIoFailureReason = (typeof FILE_IO_FAILURE_REASONS)[number]

export const HANDOFF_STATES = ['missing', 'draft', 'valid', 'frozen', 'stale'] as const
export type HandoffState = (typeof HANDOFF_STATES)[number]

export const MANIFEST_STATES = ['missing', 'draft', 'current', 'stale', 'frozen'] as const
export type ManifestState = (typeof MANIFEST_STATES)[number]

export const FORK_CUT_POINT_KINDS = [
  'quiescent_committed_boundary',
  'open_turn',
  'streaming',
  'cancelling',
  'unknown',
] as const
export type ForkCutPointKind = (typeof FORK_CUT_POINT_KINDS)[number]

export const RESUME_ENVELOPE_KINDS = [
  'decision_resume',
  'implementation_resume',
  'user_followup',
] as const
export type ResumeEnvelopeKind = (typeof RESUME_ENVELOPE_KINDS)[number]

export const HOST_EVENT_TYPES = ['run_state_changed', 'idle_confirmed', 'session_missing'] as const
export type HostEventType = (typeof HOST_EVENT_TYPES)[number]

export const BUSINESS_ID_KINDS = [
  'workflow',
  'node',
  'candidateGroup',
  'stage',
  'decision',
  'option',
  'snapshot',
  'operation',
  'manifest',
  'handoff',
  'batch',
  'auditEvent',
] as const
export type BusinessIdKind = (typeof BUSINESS_ID_KINDS)[number]

export function includesValue<T extends string>(
  values: readonly T[],
  candidate: unknown
): candidate is T {
  return typeof candidate === 'string' && (values as readonly string[]).includes(candidate)
}
