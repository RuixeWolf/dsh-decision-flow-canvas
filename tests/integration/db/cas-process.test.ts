import { spawn } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  openWorkflowPersistence,
  type NodeId,
  type WorkflowId,
} from '../../../src/index.js';
import {
  createTempDir,
  removeTempDir,
  testPaths,
  TestClock,
} from '../../helpers/db-fixtures.js';
import { compileSourceForWorkers } from '../../helpers/worker-compile.js';
import { FIXED_TIMESTAMP, testId, unwrap } from '../../helpers/fixtures.js';

const PROJECT_ROOT = process.cwd();
const FIXTURE_PATH = join(PROJECT_ROOT, 'tests/fixtures/db/workflow-v1.sqlite');
const WORKER_SCRIPT = join(PROJECT_ROOT, 'tests', 'workers', 'cas-worker.mjs');

let tempDir = '';

beforeEach(() => {
  tempDir = createTempDir();
});

afterEach(() => {
  removeTempDir(tempDir);
});

interface CasResult {
  readonly ok: boolean;
  readonly code?: string;
  readonly params?: Record<string, unknown>;
  readonly title?: string;
  readonly revision?: number;
}

function spawnWorker(input: {
  readonly moduleRoot: string;
  readonly syncDir: string;
  readonly workflowRoot: string;
  readonly workflowId: WorkflowId;
  readonly nodeId: NodeId;
  readonly title: string;
}): Promise<number> {
  return new Promise((resolve, reject) => {
    const inheritedEnv = Object.fromEntries(
      Object.entries(process.env).filter(
        ([key]) =>
          !key.startsWith('VITEST') &&
          key !== 'NODE_V8_COVERAGE' &&
          key !== 'NODE_OPTIONS',
      ),
    );
    const child = spawn(
      process.execPath,
      [WORKER_SCRIPT],
      {
        cwd: PROJECT_ROOT,
        env: {
          ...inheritedEnv,
          DFC_MODULE_ROOT: input.moduleRoot,
          DFC_CAS_SYNC_DIR: input.syncDir,
          DFC_CAS_WORKFLOW_ROOT: input.workflowRoot,
          DFC_CAS_WORKFLOW_ID: input.workflowId,
          DFC_CAS_NODE_ID: input.nodeId,
          DFC_CAS_TITLE: input.title,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let output = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      output += chunk.toString();
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`CAS worker timed out: ${output}`));
    }, 30_000);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`CAS worker exited ${String(code)}: ${output}`));
        return;
      }
      resolve(code);
    });
  });
}

describe('multi-process aggregate compare-and-swap', () => {
  it('has exactly one winner when two processes update the same node from the same revision', async () => {
    const syncDir = join(tempDir, 'sync');
    const workflowRoot = join(tempDir, 'workflow');
    const compiled = compileSourceForWorkers(tempDir);
    mkdirSync(syncDir, { recursive: true });
    mkdirSync(workflowRoot, { recursive: true });
    copyFileSync(FIXTURE_PATH, join(workflowRoot, 'workflow.sqlite'));
    const clock = new TestClock();
    const pathsService = testPaths(join(tempDir, 'dsh-home'));
    const seeded = unwrap(
      await openWorkflowPersistence({
        clock,
        pathsService,
        rootPath: workflowRoot,
        mode: 'existing_only',
        busyTimeoutMs: 5000,
      }),
    );
    // Complete the v1 migration with an empty workflow database, then add one node.
    const workflow = unwrap(
      seeded.workflow.createWorkflow({
        id: testId.workflow(1),
        workspaceId: 'workspace-cas',
        title: 'CAS workflow',
        description: '',
        templateSnapshot: {},
        implementationMode: 'manual',
        acceptanceMode: 'manual',
        lifecycle: 'active',
        archivedAt: null,
        createdAt: FIXED_TIMESTAMP,
      }),
    );
    unwrap(
      seeded.workflow.createCandidateGroup({
        id: testId.group(3),
        workflowId: workflow.id,
        parentNodeId: null,
        stageId: null,
        taskTitle: 'CAS task',
        createdAt: FIXED_TIMESTAMP,
      }),
    );
    const node = unwrap(
      seeded.workflow.createNode({
        id: testId.node(4),
        workflowId: workflow.id,
        groupId: testId.group(3),
        stageId: null,
        parentNodeId: null,
        sourceNodeId: null,
        nativeSessionId: 'session-cas' as never,
        nativeForkRef: null,
        title: 'Initial title',
        goal: 'Initial goal',
        constraints: ['unchanged'],
        copyMode: 'root',
        phase: 'draft',
        health: 'ok',
        archivedAt: null,
        resumePhase: null,
        failedFrom: null,
        implementationModeOverride: null,
        acceptanceModeOverride: null,
        createdAt: FIXED_TIMESTAMP,
      }),
    );
    seeded.connection.close();

    const first = spawnWorker({
      moduleRoot: compiled.compiledRoot,
      syncDir,
      workflowRoot,
      workflowId: workflow.id,
      nodeId: node.id,
      title: 'Writer A',
    });
    const second = spawnWorker({
      moduleRoot: compiled.compiledRoot,
      syncDir,
      workflowRoot,
      workflowId: workflow.id,
      nodeId: node.id,
      title: 'Writer B',
    });
    const readyDeadline = Date.now() + 25_000;
    let readyFiles: string[] = [];
    while (Date.now() < readyDeadline) {
      readyFiles = readdirSync(syncDir).filter((name) => name.startsWith('ready-'));
      if (readyFiles.length >= 2) break;
      await delay(20);
    }
    expect(readyFiles).toHaveLength(2);
    writeFileSync(join(syncDir, 'go'), 'go');
    await Promise.all([first, second]);

    const resultFiles = readdirSync(syncDir).filter((name) => name.startsWith('result-'));
    expect(resultFiles).toHaveLength(2);
    const results = resultFiles.map(
      (name) => JSON.parse(readFileSync(join(syncDir, name), 'utf8')) as CasResult,
    );
    const winners = results.filter((result) => result.ok);
    const losers = results.filter((result) => !result.ok);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);
    expect(winners[0]?.revision).toBe(1);
    expect(['Writer A', 'Writer B']).toContain(winners[0]?.title);
    expect(losers[0]?.code).toBe('CONFLICT_REVISION');
    expect(losers[0]?.params).toMatchObject({ entity: 'node', expected: 0, actual: 1 });

    const reopened = unwrap(
      await openWorkflowPersistence({
        clock,
        pathsService,
        rootPath: workflowRoot,
        mode: 'existing_only',
        busyTimeoutMs: 100,
      }),
    );
    try {
      const finalNode = unwrap(reopened.workflow.getNode(node.id));
      expect(finalNode).toMatchObject({
        title: winners[0]?.title,
        goal: 'Initial goal',
        constraints: ['unchanged'],
        revision: 1,
      });
      const retry = unwrap(
        reopened.workflow.updateNode(
          node.id,
          1 as never,
          { title: 'After retry' },
          FIXED_TIMESTAMP,
        ),
      );
      expect(retry).toMatchObject({ title: 'After retry', revision: 2 });
    } finally {
      reopened.connection.close();
    }
  }, 45_000);
});
