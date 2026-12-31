export { verifyEnclosure, type EnclosureCheck } from './enclosure.js'
export {
  createFoundationHostAdapter,
  freshGenerationId,
  mapRawHostFailure,
} from './host-adapter.js'
export {
  readDshVersion,
  readHostRuntimeFacts,
  resolveHostServices,
  type FoundationHostServices,
  type HostPermissionPresets,
  type HostRuntimeFacts,
  type HostSandboxPolicy,
  type HostSessionAgentLike,
  type HostSessionController,
  type HostSessionLike,
  type HostSessionStateLike,
  type HostSessionSummaryLike,
  type HostWorkingDirectory,
  type HostWorkspaceLike,
  type HostWorkspaceRegistry,
} from './host-runtime.js'
export {
  provisionFoundationSession,
  type FoundationProvisionRequest,
} from './session-primitives.js'
