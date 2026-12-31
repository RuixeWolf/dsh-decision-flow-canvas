export { mapFileError, type MapFileErrorOptions } from './errors.js'
export {
  DEFAULT_SAFE_FILE_SYSTEM,
  EXCLUSIVE_WRITE_OPEN_FLAGS,
  READ_ONLY_OPEN_FLAGS,
  READ_WRITE_OPEN_FLAGS,
  fileSnapshotIdentity,
  hasReliableIdentity,
  objectIdentity,
  sameObjectIdentity,
  sameSnapshotIdentity,
  type FileObjectIdentity,
  type FileSnapshotIdentity,
  type SafeFileHandle,
  type SafeFileSystem,
} from './file-system.js'
export {
  DEFAULT_FILE_STORE_LIMITS,
  fileLimitError,
  resolveFileStoreLimits,
  validateFileStoreLimits,
  type FileStoreLimits,
} from './limits.js'
export {
  comparePathKeys,
  foldPathSegment,
  hasPathKeyCollision,
  isStagingId,
  parseRelativePath,
  pathKeyForDisplayPath,
  pathKeyForSegments,
  validateRelativePath,
  validateSnapshotId,
  validateStagingId,
  type ParsedRelativePath,
  type RelativePathPolicyOptions,
} from './path-policy.js'
export {
  FILE_MANIFEST_SCHEMA_VERSION,
  canonicalManifestJson,
  computeManifestHash,
  createFileManifest,
  normalizeFileManifest,
  type FileManifest,
  type FileManifestEntry,
} from './manifest.js'
export { createAuthorizedRoot, isAuthorizedRoot, type AuthorizedRoot } from './authorized-root.js'
export {
  STAGING_SIDECAR_SCHEMA_VERSION,
  parseStagingSidecar,
  serializeStagingSidecar,
  type StagingSidecar,
} from './staging-sidecar.js'
export {
  SafeFileStore,
  type DestinationVerification,
  type FilePublishResult,
  type FileSnapshotHookInput,
  type FileSnapshotInput,
  type FileSnapshotJournalHooks,
  type FileSnapshotResult,
  type PersistedPublishIntent,
  type PublishIntentInput,
  type PublishedTreeInspection,
  type SafeFileStoreOptions,
  type StagingHandle,
  type StagingOwnership,
  type StagingOwnershipDetails,
  type StagingPlan,
  type StagingRemovalResult,
  type StagingResourceRef,
  type StagingWriteContent,
} from './safe-file-store.js'
export { SafeFileStoreOperationFilePort } from './operation-file-port.js'
export { SafeFileJournal, type SafeFileJournalOptions } from './safe-file-journal.js'
export {
  SafeFileRecovery,
  type FileRecoveryOutcome,
  type FileRecoveryReport,
  type SafeFileRecoveryOptions,
} from './safe-file-recovery.js'
export { NodeStagingFilePort } from './staging-file-port.js'
