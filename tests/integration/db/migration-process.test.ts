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
} from '../../../src/index.js';
import {
  createTempDir,
  removeTempDir,
  testPaths,
  TestClock,
} from '../../helpers/db-fixtures.js';
import { compileSourceForWorkers } from '../../helpers/worker-compile.js';
import { unwrap } from '../../helpers/fixtures.js';

const PROJECT_ROOT = process.cwd();
const FIXTURE_PATH = join(PROJECT_ROOT, 'tests/fixtures/db/workflow-v1.sqlite');
const WORKER_SCRIPT = join(PROJECT_ROOT, 'tests', 'workers', 'migration-worker.mjs');

let tempDir = '';

beforeEach(() => {
  tempDir = createTempDir();
});

afterEach(() => {
  removeTempDir(tempDir);
});

interface ChildResult {
  readonly ok: boolean;
  readonly code?: string;
  readonly migrated?: boolean;
  readonly backup?: string | null;
  readonly version?: number;
  readonly previousVersion?: number;
}

function spawnWorker(
  moduleRoot: string,
  workflowRoot: string,
  syncDir: string,
): Promise<number> {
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
          DFC_MODULE_ROOT: moduleRoot,
          DFC_WORKER_SYNC_DIR: syncDir,
          DFC_WORKFLOW_ROOT: workflowRoot,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let stderr = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`worker timed out: ${stderr}`));
    }, 30_000);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`worker exited ${String(code)}: ${stderr}`));
        return;
      }
      resolve(code);
    });
  });
}

describe('multi-process on-demand migration', () => {
  it('allows exactly one migration winner across two OS processes and one backup', async () => {
    const workflowRoot = join(tempDir, 'workflow');
    const syncDir = join(tempDir, 'sync');
    const compiled = compileSourceForWorkers(tempDir);
    mkdirSync(workflowRoot, { recursive: true });
    mkdirSync(syncDir, { recursive: true });
    copyFileSync(FIXTURE_PATH, join(workflowRoot, 'workflow.sqlite'));

    const first = spawnWorker(compiled.compiledRoot, workflowRoot, syncDir);
    const second = spawnWorker(compiled.compiledRoot, workflowRoot, syncDir);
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
      (name) => JSON.parse(readFileSync(join(syncDir, name), 'utf8')) as ChildResult,
    );
    const winners = results.filter((result) => result.ok && result.migrated === true);
    expect(winners).toHaveLength(1);
    expect(winners[0]?.backup).toBeTruthy();
    for (const result of results) {
      if (!result.ok) {
        expect(['MIGRATION_LOCK_TIMEOUT', 'PERSISTENCE_BUSY']).toContain(result.code);
      }
    }
    const backupsDir = join(workflowRoot, 'backups');
    const backupFiles = readdirSync(backupsDir);
    expect(backupFiles.filter((name) => name.endsWith('.sqlite'))).toHaveLength(1);
    expect(backupFiles.filter((name) => name.endsWith('.json'))).toHaveLength(1);

    const retry = unwrap(
      await openWorkflowPersistence({
        clock: new TestClock(),
        pathsService: testPaths(join(tempDir, 'dsh-home')),
        rootPath: workflowRoot,
        mode: 'existing_only',
        busyTimeoutMs: 100,
      }),
    );
    expect(retry.migrated).toBe(false);
    expect(retry.backup).toBeNull();
    expect(retry.version).toBe(2);
    expect(
      unwrap(
        retry.workflow.listNodes('00000000-0000-4000-8000-000000000101' as never),
      ),
    ).toHaveLength(2);
    retry.connection.close();
    expect(readdirSync(backupsDir).filter((name) => name.endsWith('.sqlite'))).toHaveLength(1);
  }, 45_000);
});
