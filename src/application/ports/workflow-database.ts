import type { AppResult } from '../../shared/errors/index.js'
import type { CreateStageInput, CreateWorkflowInput } from '../persistence/models.js'
import type {
  OperationRepository,
  RootIntentRepository,
  SessionBindingRepository,
  WorkflowCreationRepository,
  WorkflowIndexRepository,
  WorkflowRepository,
} from '../persistence/repositories.js'

/**
 * Application-owned view of one opened Workflow database. The connection is
 * opened and migrated on demand (P1 migrator/backup rules) and must be closed
 * by the caller; no transaction is held across awaited host work.
 */
export interface WorkflowDatabaseSession {
  readonly version: number
  readonly workflow: WorkflowRepository
  readonly operations: OperationRepository
  readonly rootIntents: RootIntentRepository
  close(): void
}

export interface InitializeWorkflowDatabaseInput {
  /** Absolute Host-side path of the fresh database inside owned staging. */
  readonly databasePath: string
  readonly workflow: CreateWorkflowInput
  readonly stages: readonly CreateStageInput[]
}

export interface WorkflowDatabasePort {
  /** Opens and migrates an existing Workflow database (`existing_only`; never creates). */
  openExisting(rootPath: string): Promise<AppResult<WorkflowDatabaseSession>>
  /** Creates a fresh Workflow database at the given staging path, current schema, with workflow + stages. */
  initializeNew(
    input: InitializeWorkflowDatabaseInput
  ): Promise<AppResult<{ readonly version: number }>>
}

/** Global-database transaction boundary used to register locator + intent atomically. */
export interface UnitOfWork {
  run<T>(work: () => AppResult<T>): AppResult<T>
}

export interface GlobalRepositories {
  readonly workflowCreations: WorkflowCreationRepository
  readonly workflowIndex: WorkflowIndexRepository
  readonly sessionBindings: SessionBindingRepository
}
