import type { Clock } from '../../application/ports/clock.js'
import type {
  InitializeWorkflowDatabaseInput,
  UnitOfWork,
  WorkflowDatabasePort,
  WorkflowDatabaseSession,
} from '../../application/ports/workflow-database.js'
import { AppError, appError, type AppResult } from '../../shared/errors/index.js'
import type { SqliteConnection } from './connection.js'
import { openDatabaseWithMigrations } from './migrator.js'
import { openWorkflowPersistence } from './persistence.js'
import { SqliteRootRepository } from './repositories/root-repository.js'
import { SqliteWorkflowRepository } from './repositories/workflow-repository.js'

/** Creates the P2 Workflow database port backed by the P1 migrator/repositories. */
export function createWorkflowDatabasePort(options: {
  readonly clock: Clock
}): WorkflowDatabasePort {
  const clock = options.clock
  return {
    async openExisting(rootPath: string): Promise<AppResult<WorkflowDatabaseSession>> {
      const opened = await openWorkflowPersistence({
        rootPath,
        mode: 'existing_only',
        clock,
      })
      if (!opened.ok) return opened
      return {
        ok: true,
        value: {
          version: opened.value.version,
          workflow: opened.value.workflow,
          operations: opened.value.operations,
          rootIntents: new SqliteRootRepository(opened.value.connection),
          close: () => opened.value.connection.close(),
        },
      }
    },

    async initializeNew(
      input: InitializeWorkflowDatabaseInput
    ): Promise<AppResult<{ readonly version: number }>> {
      let connection: SqliteConnection | null = null
      try {
        const opened = await openDatabaseWithMigrations({
          databaseKind: 'workflow',
          databasePath: input.databasePath,
          backupsDir: `${input.databasePath}.backups`,
          mode: 'create',
          clock,
        })
        if (!opened.ok) return opened
        connection = opened.value.connection
        const workflowRepo = new SqliteWorkflowRepository(connection)
        connection.transaction(() => {
          const created = workflowRepo.createWorkflow(input.workflow)
          if (!created.ok) throw created.error
          for (const stage of input.stages) {
            const stored = workflowRepo.createStage(stage)
            if (!stored.ok) throw stored.error
          }
        })
        const version = opened.value.version
        connection.close()
        connection = null
        return { ok: true, value: { version } }
      } catch (error) {
        if (connection !== null) {
          try {
            connection.close()
          } catch {
            // Preserve the primary failure.
          }
        }
        if (error instanceof AppError) return { ok: false, error }
        return {
          ok: false,
          error: appError('MIGRATION_FAILED', { databaseKind: 'workflow', reason: 'apply' }, error),
        }
      }
    },
  }
}

/** Transaction helper over an already-open global connection. */
export function createUnitOfWork(
  connection: SqliteConnection,
  databaseKind: 'global' | 'workflow' = 'global'
): UnitOfWork {
  return {
    run<T>(work: () => AppResult<T>): AppResult<T> {
      try {
        return connection.transaction(() => {
          const result = work()
          if (!result.ok) throw result.error
          return result
        })
      } catch (error) {
        if (error instanceof AppError) return { ok: false, error }
        return {
          ok: false,
          error: appError('DATABASE_CORRUPT', { databaseKind, reason: 'unreadable' }, error),
        }
      }
    },
  }
}
