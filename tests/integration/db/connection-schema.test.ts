import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  appError,
  openSqliteConnection,
  readPragmaNumber,
  readPragmaText,
  type AppError,
} from '../../../src/index.js';
import {
  createTempDir,
  openTestWorkflow,
  removeTempDir,
  seedWorkflow,
  TestClock,
} from '../../helpers/db-fixtures.js';
import { testId, testUuid, unwrap } from '../../helpers/fixtures.js';
import type { NativeSessionId, WorkflowId } from '../../../src/shared/ids.js';

let tempDir = '';

beforeEach(() => {
  tempDir = createTempDir();
});

afterEach(() => {
  removeTempDir(tempDir);
});

function expectErrorCode(result: { readonly ok: boolean; readonly error?: AppError }, code: string): AppError {
  expect(result.ok).toBe(false);
  if (result.ok || result.error === undefined) throw new Error('expected failure');
  expect(result.error.code).toBe(code);
  return result.error;
}

describe('SQLite connection factory and P1 schema', () => {
  it('initializes Workflow schema to v2 with required pragmas', async () => {
    const persistence = await openTestWorkflow(tempDir, join(tempDir, 'workflow'));
    try {
      const connection = persistence.connection;
      expect(persistence.version).toBe(2);
      expect(persistence.migrated).toBe(true);
      expect(persistence.backup).toBeNull();
      expect(readPragmaNumber(connection, 'foreign_keys')).toBe(1);
      expect(readPragmaNumber(connection, 'busy_timeout')).toBe(100);
      expect(readPragmaText(connection, 'journal_mode')).toBe('wal');
      expect(readPragmaNumber(connection, 'application_id')).toBe(0x44464357);
      expect(readPragmaNumber(connection, 'user_version')).toBe(2);

      const tables = connection
        .all<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
        .map((row) => row.name);
      expect(tables).toEqual(
        expect.arrayContaining([
          'schema_migrations',
          'workflows',
          'stages',
          'candidate_groups',
          'nodes',
          'snapshots',
          'operations',
          'audit_events',
        ]),
      );
      const ledger = connection.all<{ version: number; name: string; checksum: string }>(
        'SELECT version, name, checksum FROM schema_migrations ORDER BY version',
      );
      expect(ledger.map((row) => `${row.version}:${row.name}`)).toEqual([
        '1:001_core',
        '2:002_integrity',
      ]);
      expect(ledger.every((row) => /^[0-9a-f]{64}$/.test(row.checksum))).toBe(true);

      const triggerNames = connection
        .all<{ name: string }>("SELECT name FROM sqlite_master WHERE type='trigger'")
        .map((row) => row.name);
      expect(triggerNames).toContain('nodes_copy_context_matches');
      expect(triggerNames).toContain('candidate_groups_preferred_member_update');
      expect(triggerNames).toContain('snapshots_append_only_update');
      expect(triggerNames).toContain('audit_events_append_only_delete');
      const indexNames = connection
        .all<{ name: string }>("SELECT name FROM sqlite_master WHERE type='index'")
        .map((row) => row.name);
      expect(indexNames).toContain('idx_nodes_native_session_unique');
      expect(indexNames).toContain('idx_operations_active_node_unique');

      const sql001 = readFileSync(
        join(process.cwd(), 'src/infrastructure/db/migrations/workflow/001_core.sql'),
        'utf8',
      );
      const sql002 = readFileSync(
        join(process.cwd(), 'src/infrastructure/db/migrations/workflow/002_integrity.sql'),
        'utf8',
      );
      expect(sql001).not.toContain('CREATE TRIGGER');
      expect(sql001).not.toContain('CREATE UNIQUE INDEX');
      expect(sql002).toContain('CREATE TRIGGER');
      expect(sql002).not.toContain('CREATE TABLE');
    } finally {
      persistence.connection.close();
    }
  });

  it('rejects foreign keys, rolls back partial writes, and maps SQLite busy to PERSISTENCE_BUSY', async () => {
    const persistence = await openTestWorkflow(tempDir, join(tempDir, 'workflow'));
    try {
      const { rootNode } = seedWorkflow(persistence);
      const connection = persistence.connection;

      // Foreign key rejection through the repository.
      const missingGroupNode = persistence.workflow.createNode({
        id: testId.node(90),
        workflowId: testId.workflow(1),
        groupId: testId.group(99),
        stageId: null,
        parentNodeId: rootNode.id,
        sourceNodeId: null,
        nativeSessionId: null,
        nativeForkRef: null,
        title: 'Invalid group',
        goal: '',
        constraints: [],
        copyMode: 'dispatch',
        phase: 'draft',
        health: 'ok',
        archivedAt: null,
        resumePhase: null,
        failedFrom: null,
        implementationModeOverride: null,
        acceptanceModeOverride: null,
        createdAt: rootNode.createdAt,
      });
      expectErrorCode(missingGroupNode, 'LINEAGE_INVALID');
      expect(unwrap(persistence.workflow.getNode(testId.node(90)))).toBeNull();

      // Explicit rollback leaves no partial row.
      expect(() =>
        connection.transaction(() => {
          connection.run(
            `INSERT INTO stages (id, workflow_id, name, order_index, constraints_json)
             VALUES (?, ?, 'Rolled back', 9, '[]')`,
            testId.stage(90),
            testId.workflow(1),
          );
          throw appError('INVALID_REQUEST', { field: 'stage', reason: 'unsupported' });
        }),
      ).toThrowError(/INVALID_REQUEST/);
      expect(unwrap(persistence.workflow.getStage(testId.stage(90)))).toBeNull();

      // Process-local single-writer queue rejects a second product connection.
      const second = openSqliteConnection({
        path: persistence.paths.databasePath,
        databaseKind: 'workflow',
        busyTimeoutMs: 100,
      });
      try {
        expect(() =>
          connection.transaction(() => {
            second.transaction(() => undefined);
          }),
        ).toThrowError(/PERSISTENCE_BUSY/);
      } finally {
        second.close();
      }

      // External SQLite writer holding the write lock maps to retryable PERSISTENCE_BUSY.
      const external = new DatabaseSync(persistence.paths.databasePath);
      try {
        external.exec('BEGIN IMMEDIATE');
        let busyError: AppError | null = null;
        try {
          connection.transaction(() => undefined);
        } catch (error) {
          busyError = error as AppError;
        }
        expect(busyError?.code).toBe('PERSISTENCE_BUSY');
        if (busyError?.code === 'PERSISTENCE_BUSY') {
          expect(busyError.params).toEqual({ reason: 'sqlite_busy' });
        }
      } finally {
        if (external.isTransaction) external.exec('ROLLBACK');
        external.close();
      }
    } finally {
      persistence.connection.close();
    }
  });

  it('enforces lineage, copy-context, immutability, preferred-member, and append-only constraints', async () => {
    const persistence = await openTestWorkflow(tempDir, join(tempDir, 'workflow'));
    try {
      const { workflow, rootNode } = seedWorkflow(persistence);
      const repo = persistence.workflow;
      const connection = persistence.connection;
      const stageId = testId.stage(2);
      const baseGroup = testId.group(3);

      // Cross-workflow parent rejected by composite foreign key.
      const otherWorkflowId = testId.workflow(20) as WorkflowId;
      unwrap(
        repo.createWorkflow({
          id: otherWorkflowId,
          workspaceId: 'workspace-2',
          title: 'Other workflow',
          description: '',
          templateSnapshot: {},
          implementationMode: 'manual',
          acceptanceMode: 'manual',
          lifecycle: 'active',
          archivedAt: null,
          createdAt: rootNode.createdAt,
        }),
      );
      unwrap(
        repo.createCandidateGroup({
          id: testId.group(20),
          workflowId: otherWorkflowId,
          parentNodeId: null,
          stageId: null,
          taskTitle: 'Other group',
          createdAt: rootNode.createdAt,
        }),
      );

      const cross = repo.createNode({
        id: testId.node(20),
        workflowId: otherWorkflowId,
        groupId: testId.group(20),
        stageId: null,
        parentNodeId: rootNode.id,
        sourceNodeId: null,
        nativeSessionId: null,
        nativeForkRef: null,
        title: 'Cross workflow parent',
        goal: '',
        constraints: [],
        copyMode: 'dispatch',
        phase: 'draft',
        health: 'ok',
        archivedAt: null,
        resumePhase: null,
        failedFrom: null,
        implementationModeOverride: null,
        acceptanceModeOverride: null,
        createdAt: rootNode.createdAt,
      });
      expectErrorCode(cross, 'LINEAGE_INVALID');

      // Self-reference rejected.
      const self = repo.createNode({
        id: testId.node(21),
        workflowId: workflow.id,
        groupId: baseGroup,
        stageId,
        parentNodeId: testId.node(21),
        sourceNodeId: null,
        nativeSessionId: null,
        nativeForkRef: null,
        title: 'Self parent',
        goal: '',
        constraints: [],
        copyMode: 'dispatch',
        phase: 'draft',
        health: 'ok',
        archivedAt: null,
        resumePhase: null,
        failedFrom: null,
        implementationModeOverride: null,
        acceptanceModeOverride: null,
        createdAt: rootNode.createdAt,
      });
      expect(self.ok).toBe(false);

      // Copy context mismatch (stage differs from source).
      const copyMismatch = repo.createNode({
        id: testId.node(22),
        workflowId: workflow.id,
        groupId: baseGroup,
        stageId: null,
        parentNodeId: null,
        sourceNodeId: rootNode.id,
        nativeSessionId: null,
        nativeForkRef: null,
        title: 'Bad copy',
        goal: '',
        constraints: [],
        copyMode: 'compact',
        phase: 'draft',
        health: 'ok',
        archivedAt: null,
        resumePhase: null,
        failedFrom: null,
        implementationModeOverride: null,
        acceptanceModeOverride: null,
        createdAt: rootNode.createdAt,
      });
      const copyError = expectErrorCode(copyMismatch, 'LINEAGE_INVALID');
      expect(copyError.params).toEqual({ reason: 'copy_context_mismatch' });

      // Immutable lineage update rejected by trigger.
      let immutable: AppError | null = null;
      try {
        connection.exec(`UPDATE nodes SET stage_id = NULL WHERE id = '${rootNode.id}'`);
      } catch (error) {
        immutable = error as AppError;
      }
      expect(immutable?.code).toBe('RELATION_IMMUTABLE');
      if (immutable?.code === 'RELATION_IMMUTABLE') {
        expect(immutable.params).toEqual({ field: 'stageId' });
      }
      const unchanged = unwrap(repo.getNode(rootNode.id));
      expect(unchanged?.stageId).toBe(stageId);

      // Native session can bind once only during provisioning.
      unwrap(
        repo.updateNode(
          rootNode.id,
          rootNode.revision,
          { title: 'Still same relations' },
          rootNode.updatedAt,
        ),
      );
      const draftBinding = repo.bindNodeNativeSession(
        rootNode.id,
        'session-new' as NativeSessionId,
        (rootNode.revision + 1) as never,
        rootNode.updatedAt,
      );
      expectErrorCode(draftBinding, 'RELATION_IMMUTABLE');

      // Non-member preferred choice rejected; stale revision conflicts.
      const nonMember = repo.setPreferredNode(
        baseGroup,
        testId.node(99),
        0 as never,
        rootNode.updatedAt,
      );
      expectErrorCode(nonMember, 'CANDIDATE_GROUP_INVALID');
      const preferred = unwrap(
        repo.setPreferredNode(baseGroup, rootNode.id, 0 as never, rootNode.updatedAt),
      );
      expect(preferred.revision).toBe(1);
      expect(preferred.preferredNodeId).toBe(rootNode.id);
      const stalePreferred = repo.setPreferredNode(baseGroup, null, 0 as never, rootNode.updatedAt);
      const staleError = expectErrorCode(stalePreferred, 'CONFLICT_REVISION');
      expect(staleError.params).toMatchObject({ entity: 'candidate_group', expected: 0, actual: 1 });

      // Group revision cannot change without an increment.
      let groupRevision: AppError | null = null;
      try {
        connection.exec(
          `UPDATE candidate_groups SET preferred_node_id = NULL, updated_at = '${rootNode.updatedAt}' WHERE id = '${baseGroup}'`,
        );
      } catch (error) {
        groupRevision = error as AppError;
      }
      expect(groupRevision?.code).toBe('INVALID_REQUEST');

      // Partial unique native session index allows multiple NULL copies.
      const copy = unwrap(
        repo.createNode({
          id: testId.node(30),
          workflowId: workflow.id,
          groupId: baseGroup,
          stageId,
          parentNodeId: null,
          sourceNodeId: rootNode.id,
          nativeSessionId: null,
          nativeForkRef: null,
          title: 'Copy without session',
          goal: '',
          constraints: [],
          copyMode: 'compact',
          phase: 'draft',
          health: 'ok',
          archivedAt: null,
          resumePhase: null,
          failedFrom: null,
          implementationModeOverride: null,
          acceptanceModeOverride: null,
          createdAt: rootNode.createdAt,
        }),
      );
      const copy2 = unwrap(
        repo.createNode({
          id: testId.node(31),
          workflowId: workflow.id,
          groupId: baseGroup,
          stageId,
          parentNodeId: null,
          sourceNodeId: rootNode.id,
          nativeSessionId: null,
          nativeForkRef: null,
          title: 'Another copy without session',
          goal: '',
          constraints: [],
          copyMode: 'native_fork',
          phase: 'draft',
          health: 'ok',
          archivedAt: null,
          resumePhase: null,
          failedFrom: null,
          implementationModeOverride: null,
          acceptanceModeOverride: null,
          createdAt: rootNode.createdAt,
        }),
      );
      expect(copy.nativeSessionId).toBeNull();
      expect(copy2.nativeSessionId).toBeNull();
      const duplicateSession = repo.createNode({
        id: testId.node(32),
        workflowId: workflow.id,
        groupId: baseGroup,
        stageId,
        parentNodeId: null,
        sourceNodeId: rootNode.id,
        nativeSessionId: 'session-1' as NativeSessionId,
        nativeForkRef: null,
        title: 'Duplicate session',
        goal: '',
        constraints: [],
        copyMode: 'compact',
        phase: 'draft',
        health: 'ok',
        archivedAt: null,
        resumePhase: null,
        failedFrom: null,
        implementationModeOverride: null,
        acceptanceModeOverride: null,
        createdAt: rootNode.createdAt,
      });
      expectErrorCode(duplicateSession, 'NATIVE_SESSION_ALREADY_BOUND');

      // Snapshots and audit are append-only even through direct SQL.
      const snapshot = unwrap(
        repo.appendSnapshot({
          id: testId.snapshot(1),
          nodeId: rootNode.id,
          type: 'copy',
          nodeRevision: rootNode.revision as never,
          payload: { summary: 'synthetic' },
          hash: 'a'.repeat(64),
          createdAt: rootNode.createdAt,
        }),
      );
      const audit = unwrap(
        repo.appendAuditEvent({
          id: testUuid(500) as never,
          workflowId: workflow.id,
          nodeId: rootNode.id,
          operationId: null,
          actor: 'test',
          action: 'snapshot_created',
          beforeRef: null,
          afterRef: snapshot.id,
          details: { safe: true },
          timestamp: rootNode.createdAt,
        }),
      );
      expect(unwrap(repo.listSnapshotsByNode(rootNode.id))).toHaveLength(1);
      expect(unwrap(repo.listAuditEvents(workflow.id)).map((event) => event.id)).toContain(audit.id);
      for (const statement of [
        `UPDATE snapshots SET payload_json = '{}' WHERE id = '${snapshot.id}'`,
        `DELETE FROM snapshots WHERE id = '${snapshot.id}'`,
        `UPDATE audit_events SET action = 'changed' WHERE id = '${audit.id}'`,
        `DELETE FROM audit_events WHERE id = '${audit.id}'`,
      ]) {
        let failure: AppError | null = null;
        try {
          connection.exec(statement);
        } catch (error) {
          failure = error as AppError;
        }
        expect(failure?.code).toBe('INVALID_REQUEST');
        if (failure?.code === 'INVALID_REQUEST') {
          expect(failure.params).toMatchObject({ reason: 'append_only' });
        }
      }
      expect(unwrap(repo.getSnapshot(snapshot.id))?.payload).toEqual({ summary: 'synthetic' });

      // JSON columns are validated with Zod on write and read.
      const badTemplate = repo.createWorkflow({
        id: testId.workflow(40),
        workspaceId: 'workspace-3',
        title: 'Bad template',
        description: '',
        templateSnapshot: ['not-an-object'] as never,
        implementationMode: 'manual',
        acceptanceMode: 'manual',
        lifecycle: 'active',
        archivedAt: null,
        createdAt: rootNode.createdAt,
      });
      expectErrorCode(badTemplate, 'INVALID_REQUEST');
      connection.exec(
        `UPDATE workflows SET template_snapshot_json = '{broken' WHERE id = '${workflow.id}'`,
      );
      const corruptRead = repo.getWorkflow(workflow.id);
      expectErrorCode(corruptRead, 'DATABASE_CORRUPT');
    } finally {
      persistence.connection.close();
    }
  });

  it('rejects malformed files and wrong database kinds without modifying their bytes', async () => {
    const corruptPath = join(tempDir, 'corrupt.sqlite');
    writeFileSync(corruptPath, 'not a sqlite database file');
    const before = readFileSync(corruptPath);
    const opened = await import('../../../src/index.js').then(({ openDatabaseWithMigrations }) =>
      openDatabaseWithMigrations({
        databaseKind: 'workflow',
        databasePath: corruptPath,
        backupsDir: join(tempDir, 'backups'),
        mode: 'existing_only',
        clock: new TestClock(),
        busyTimeoutMs: 100,
      }),
    );
    const error = expectErrorCode(opened, 'DATABASE_CORRUPT');
    expect(error.params).toMatchObject({ reason: 'unreadable' });
    expect(readFileSync(corruptPath)).toEqual(before);
  });
});
