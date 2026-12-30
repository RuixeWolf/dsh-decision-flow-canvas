import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Clock } from '../../src/application/ports/clock.js';
import type { IdGenerator } from '../../src/application/ports/id-generator.js';
import {
  DatabasePathService,
  openGlobalPersistence,
  openWorkflowPersistence,
  type GlobalPersistence,
  type NodeRecord,
  type NodePhase,
  type WorkflowPersistence,
  type WorkflowRecord,
} from '../../src/index.js';
import type {
  BusinessIdByKind,
  BusinessIdKind,
  CandidateGroupId,
  IsoTimestamp,
  NativeSessionId,
  NodeId,
  StageId,
  WorkflowId,
} from '../../src/shared/ids.js';
import { FIXED_TIMESTAMP, testId, testUuid, unwrap } from './fixtures.js';

export class TestClock implements Clock {
  #now: IsoTimestamp;

  constructor(initial: IsoTimestamp = FIXED_TIMESTAMP) {
    this.#now = initial;
  }

  now(): IsoTimestamp {
    return this.#now;
  }

  set(value: IsoTimestamp): void {
    this.#now = value;
  }

  advance(milliseconds: number): IsoTimestamp {
    this.#now = new Date(Date.parse(this.#now) + milliseconds).toISOString() as IsoTimestamp;
    return this.#now;
  }
}

export function createSequentialIdGenerator(start = 100): IdGenerator {
  let counter = start;
  return {
    next<K extends BusinessIdKind>(kind: K): BusinessIdByKind[K] {
      void kind;
      const value = testUuid(counter);
      counter += 1;
      return value as BusinessIdByKind[K];
    },
  };
}

export function createTempDir(prefix = 'dfc-persistence-'): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function removeTempDir(path: string): void {
  rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
}

export function testPaths(dshHome: string): DatabasePathService {
  return new DatabasePathService({ dshHome, env: {} });
}

export async function openTestGlobal(
  rootDir: string,
  clock: Clock = new TestClock(),
): Promise<{ readonly persistence: GlobalPersistence; readonly pathsService: DatabasePathService }> {
  const pathsService = testPaths(join(rootDir, 'dsh-home'));
  const opened = await openGlobalPersistence({ clock, pathsService, busyTimeoutMs: 100 });
  return { persistence: unwrap(opened), pathsService };
}

export async function openTestWorkflow(
  rootDir: string,
  workflowRoot: string,
  clock: Clock = new TestClock(),
  dshHome = join(rootDir, 'dsh-home'),
): Promise<WorkflowPersistence> {
  const pathsService = testPaths(dshHome);
  const opened = await openWorkflowPersistence({
    clock,
    pathsService,
    rootPath: workflowRoot,
    mode: 'create',
    busyTimeoutMs: 100,
  });
  return unwrap(opened);
}

export function seedWorkflow(
  persistence: WorkflowPersistence,
  options: {
    readonly workflowId?: WorkflowId;
    readonly stageId?: StageId | null;
    readonly groupId?: CandidateGroupId;
    readonly rootNodeId?: NodeId;
    readonly nativeSessionId?: NativeSessionId | null;
    readonly phase?: NodePhase;
    readonly templateSnapshot?: WorkflowRecord['templateSnapshot'];
  } = {},
): {
  readonly workflow: WorkflowRecord;
  readonly rootNode: NodeRecord;
} {
  const workflowId = options.workflowId ?? testId.workflow(1);
  const stageId = options.stageId === undefined ? testId.stage(2) : options.stageId;
  const groupId = options.groupId ?? testId.group(3);
  const rootNodeId = options.rootNodeId ?? testId.node(4);
  const workflow = unwrap(
    persistence.workflow.createWorkflow({
      id: workflowId,
      workspaceId: 'workspace-1',
      title: 'Test workflow',
      description: 'Synthetic test workflow',
      templateSnapshot: options.templateSnapshot ?? { schemaVersion: 1 },
      implementationMode: 'manual',
      acceptanceMode: 'manual',
      lifecycle: 'active',
      archivedAt: null,
      createdAt: FIXED_TIMESTAMP,
    }),
  );
  if (stageId !== null) {
    unwrap(
      persistence.workflow.createStage({
        id: stageId,
        workflowId,
        name: 'Discovery',
        orderIndex: 0,
        goal: 'Find the right approach',
        suggestedTask: null,
        constraints: ['keep scope'],
      }),
    );
  }
  unwrap(
    persistence.workflow.createCandidateGroup({
      id: groupId,
      workflowId,
      parentNodeId: null,
      stageId,
      taskTitle: 'Root task',
      createdAt: FIXED_TIMESTAMP,
    }),
  );
  const rootNode = unwrap(
    persistence.workflow.createNode({
      id: rootNodeId,
      workflowId,
      groupId,
      stageId,
      parentNodeId: null,
      sourceNodeId: null,
      nativeSessionId:
        options.nativeSessionId === undefined
          ? ('session-1' as NativeSessionId)
          : options.nativeSessionId,
      nativeForkRef: null,
      title: 'Root node',
      goal: 'Solve the task',
      constraints: [],
      copyMode: 'root',
      phase: options.phase ?? 'draft',
      health: 'ok',
      archivedAt: null,
      resumePhase: null,
      failedFrom: null,
      implementationModeOverride: null,
      acceptanceModeOverride: null,
      createdAt: FIXED_TIMESTAMP,
    }),
  );
  return { workflow, rootNode };
}
