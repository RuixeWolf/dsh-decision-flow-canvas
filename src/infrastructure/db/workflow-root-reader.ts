import type {
  AuthorizedWorkflowReader,
  AuthorizedWorkflowSnapshot,
} from '../../application/persistence/binding-registry-rebuilder.js';
import type { Clock } from '../../application/ports/clock.js';
import { appError, type AppResult } from '../../shared/errors/index.js';
import { openDatabaseWithMigrations } from './migrator.js';
import type { DatabasePathService } from './paths.js';
import { SqliteWorkflowRepository } from './repositories/workflow-repository.js';

export interface SqliteAuthorizedWorkflowReaderOptions {
  readonly paths: DatabasePathService;
  readonly clock: Clock;
  readonly busyTimeoutMs?: number;
}

export class SqliteAuthorizedWorkflowReader implements AuthorizedWorkflowReader {
  readonly #options: SqliteAuthorizedWorkflowReaderOptions;

  constructor(options: SqliteAuthorizedWorkflowReaderOptions) {
    this.#options = options;
  }

  async readRoot(rootPath: string): Promise<AppResult<readonly AuthorizedWorkflowSnapshot[]>> {
    const paths = this.#options.paths.workflowPaths(rootPath);
    const opened = await openDatabaseWithMigrations({
      databaseKind: 'workflow',
      databasePath: paths.databasePath,
      backupsDir: paths.backupsDir,
      mode: 'existing_only',
      clock: this.#options.clock,
      ...(this.#options.busyTimeoutMs === undefined
        ? {}
        : { busyTimeoutMs: this.#options.busyTimeoutMs }),
    });
    if (!opened.ok) return opened;
    try {
      const repository = new SqliteWorkflowRepository(opened.value.connection);
      const workflows = repository.listWorkflows();
      if (!workflows.ok) return workflows;
      const snapshots: AuthorizedWorkflowSnapshot[] = [];
      for (const workflow of workflows.value) {
        const nodes = repository.listNodes(workflow.id);
        if (!nodes.ok) return nodes;
        snapshots.push({
          workflowId: workflow.id,
          workspaceId: workflow.workspaceId,
          title: workflow.title,
          lifecycle: workflow.lifecycle,
          rootPath: paths.rootPath,
          nodes: nodes.value.map((node) => ({
            nodeId: node.id,
            nativeSessionId: node.nativeSessionId,
          })),
        });
      }
      return { ok: true, value: snapshots };
    } catch (error) {
      return {
        ok: false,
        error: appError(
          'DATABASE_CORRUPT',
          { databaseKind: 'workflow', reason: 'unreadable' },
          error,
        ),
      };
    } finally {
      opened.value.connection.close();
    }
  }
}
