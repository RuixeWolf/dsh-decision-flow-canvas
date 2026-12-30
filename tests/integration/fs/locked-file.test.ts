import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SAFE_FILE_SYSTEM,
  SafeFileStore,
  mapFileError,
  type OperationId,
} from '../../../src/index.js';
import { testUuid, unwrap } from '../../helpers/fixtures.js';
import { createStoreWithRoot, wrapFileSystem } from '../../helpers/fs-fixtures.js';

const LOCK_SCRIPT = fileURLToPath(new URL('../../workers/exclusive-lock.ps1', import.meta.url));

function errno(code: string): NodeJS.ErrnoException {
  const error = new Error(`injected ${code}`) as NodeJS.ErrnoException;
  error.code = code;
  return error;
}

function err(result: { readonly ok: boolean; readonly error?: { readonly code: string; readonly params: Record<string, unknown> } }) {
  expect(result.ok).toBe(false);
  if (result.ok) return { code: '', params: {} };
  return { code: result.error?.code ?? '', params: result.error?.params ?? {} };
}

async function startWindowsLock(path: string): Promise<{
  readonly ready: Promise<void>;
  release(): Promise<void>;
  kill(): void;
}> {
  const child = spawn(
    'pwsh',
    ['-NoProfile', '-NonInteractive', '-File', LOCK_SCRIPT, '-Path', path],
    { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true },
  );
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8');
  });
  const ready = new Promise<void>((resolve, reject) => {
    let stdout = '';
    const timer = setTimeout(() => {
      reject(new Error(`lock worker did not become ready: ${stderr}`));
    }, 10_000);
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
      if (stdout.includes('LOCKED')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('exit', (code) => {
      if (!stdout.includes('LOCKED')) {
        clearTimeout(timer);
        reject(new Error(`lock worker exited early (${code}): ${stderr}`));
      }
    });
  });
  return {
    ready,
    async release(): Promise<void> {
      child.stdin.write('\n');
      child.stdin.end();
      await new Promise<void>((resolve) => child.once('exit', () => resolve()));
    },
    kill(): void {
      child.kill();
    },
  };
}

describe('locked or temporarily unreadable files fail safely', () => {
  it('maps OS errors to stable safe codes without raw text or absolute paths', () => {
    const cases: readonly [string, string, string][] = [
      ['EBUSY', 'FILE_LOCKED', 'busy_or_locked'],
      ['EAGAIN', 'FILE_LOCKED', 'busy_or_locked'],
      ['EWOULDBLOCK', 'FILE_LOCKED', 'busy_or_locked'],
      ['EMFILE', 'FILE_LOCKED', 'too_many_open_files'],
      ['ENFILE', 'FILE_LOCKED', 'too_many_open_files'],
      ['EPERM', 'FILE_LOCKED', 'access_denied_or_locked'],
      ['EACCES', 'FILE_LOCKED', 'access_denied_or_locked'],
    ];
    for (const [code, expectedCode, expectedReason] of cases) {
      const mapped = mapFileError(errno(code), 'open', { readOperation: true });
      expect(mapped.code, code).toBe(expectedCode);
      expect(mapped.params, code).toEqual({ reason: expectedReason });
      expect(JSON.stringify(mapped)).not.toContain(code);
      expect(JSON.stringify(mapped)).not.toContain('C:\\');
    }
    expect(mapFileError(errno('ENOSPC'), 'write')).toMatchObject({
      code: 'FILE_IO_FAILED',
      params: { operation: 'write', reason: 'no_space' },
    });
    expect(mapFileError(errno('EXDEV'), 'rename')).toMatchObject({
      code: 'CROSS_VOLUME_UNSUPPORTED',
      params: { reason: 'exdev' },
    });
    expect(
      mapFileError(errno('EEXIST'), 'rename', { targetPathKey: 'published/out' }),
    ).toMatchObject({
      code: 'DESTINATION_EXISTS',
      params: { targetPathKey: 'published/out' },
    });
    expect(mapFileError(errno('ELOOP'), 'open', { readOperation: true })).toMatchObject({
      code: 'FILE_LINK_UNSAFE',
      params: { reason: 'symlink_or_reparse' },
    });
    expect(mapFileError(errno('ENOENT'), 'open', { readOperation: true })).toMatchObject({
      code: 'FILE_INTEGRITY_MISMATCH',
      params: { reason: 'missing' },
    });
    expect(mapFileError(errno('ENOENT'), 'mkdir')).toMatchObject({
      code: 'FILE_IO_FAILED',
      params: { operation: 'mkdir', reason: 'not_found' },
    });
    expect(mapFileError(errno('EISDIR'), 'open', { readOperation: true })).toMatchObject({
      code: 'FILE_INTEGRITY_MISMATCH',
      params: { reason: 'type_mismatch' },
    });
    expect(mapFileError(errno('EISDIR'), 'write')).toMatchObject({
      code: 'FILE_IO_FAILED',
      params: { operation: 'write', reason: 'is_directory' },
    });
    expect(mapFileError(errno('ENAMETOOLONG'), 'open')).toMatchObject({
      code: 'PATH_UNSAFE',
      params: { reason: 'too_long' },
    });
    expect(mapFileError(errno('EUNKNOWN'), 'write')).toMatchObject({
      code: 'FILE_IO_FAILED',
      params: { operation: 'write', reason: 'io_error' },
    });
    const noCode = mapFileError(new Error('raw message with C:\\secret\\file'), 'write');
    expect(noCode.code).toBe('FILE_IO_FAILED');
    expect(JSON.stringify(noCode)).not.toContain('secret');
    const existing = mapFileError(errno('EEXIST'), 'open');
    expect(existing.params).toEqual({ operation: 'open', reason: 'already_exists' });
  });

  it('maps injected lock/unreadable errors to FILE_LOCKED and publishes no snapshot', async () => {
    const { temp, root } = await createStoreWithRoot();
    try {
      writeFileSync(join(temp.path, 'locked.txt'), 'content');
      const filePath = join(temp.path, 'locked.txt');
      for (const [code, reason] of [
        ['EBUSY', 'busy_or_locked'],
        ['EPERM', 'access_denied_or_locked'],
        ['EMFILE', 'too_many_open_files'],
      ] as const) {
        const fs = wrapFileSystem({
          open: async (path, flags, mode) => {
            if (path === filePath) throw errno(code);
            return mode === undefined
              ? DEFAULT_SAFE_FILE_SYSTEM.open(path, flags)
              : DEFAULT_SAFE_FILE_SYSTEM.open(path, flags, mode);
          },
        });
        const store = new SafeFileStore({ fs });
        const wrappedRoot = unwrap(await store.authorizeRoot(temp.path));
        const scan = await store.scanSelection(wrappedRoot, ['locked.txt']);
        expect(err(scan), code).toMatchObject({
          code: 'FILE_LOCKED',
          params: { reason },
        });
        const snapshot = await store.createSnapshot(wrappedRoot, {
          snapshotId: `snap-${code.toLowerCase()}`,
          selections: ['locked.txt'],
          operationId: testUuid(code === 'EBUSY' ? 80 : code === 'EPERM' ? 81 : 82) as OperationId,
          marker: `marker-${code}`,
        });
        expect(err(snapshot), code).toMatchObject({
          code: 'FILE_LOCKED',
          params: { reason },
        });
        expect(existsSync(join(temp.path, 'snapshots', `snap-${code.toLowerCase()}`))).toBe(false);
        expect(readFileSync(filePath, 'utf8')).toBe('content');
      }
      expect(root.rootId).toBeTruthy();
    } finally {
      temp.cleanup();
    }
  });

  it('fails safely with a real exclusive Windows file lock and retries only after revalidation', async ({ skip }) => {
    if (process.platform !== 'win32') {
      skip('real exclusive-lock fixture is implemented for Windows; injected mapping covers POSIX');
      return;
    }
    const { temp, store, root } = await createStoreWithRoot();
    let lock: Awaited<ReturnType<typeof startWindowsLock>> | undefined;
    try {
      const filePath = join(temp.path, 'locked.txt');
      writeFileSync(filePath, 'locked-content');
      try {
        lock = await startWindowsLock(filePath);
        await lock.ready;
      } catch (error) {
        lock?.kill();
        skip(`unable to start exclusive lock child process: ${String(error)}`);
        return;
      }
      const scan = await store.scanSelection(root, ['locked.txt']);
      expect(err(scan)).toMatchObject({
        code: 'FILE_LOCKED',
        params: { reason: 'busy_or_locked' },
      });
      const snapshot = await store.createSnapshot(root, {
        snapshotId: 'snap-locked',
        selections: ['locked.txt'],
        operationId: testUuid(83) as OperationId,
        marker: 'marker-83',
      });
      expect(err(snapshot)).toMatchObject({
        code: 'FILE_LOCKED',
        params: { reason: 'busy_or_locked' },
      });
      expect(existsSync(join(temp.path, 'snapshots', 'snap-locked'))).toBe(false);
      await lock.release();
      lock = undefined;
      expect(readFileSync(filePath, 'utf8')).toBe('locked-content');

      // Retry must rescan/rehash; a changed file cannot reuse the old result.
      writeFileSync(filePath, 'new-content-after-lock');
      const retried = unwrap(
        await store.createSnapshot(root, {
          snapshotId: 'snap-locked',
          selections: ['locked.txt'],
          operationId: testUuid(84) as OperationId,
          marker: 'marker-84',
        }),
      );
      expect(retried.files).toBe(1);
      expect(readFileSync(join(temp.path, 'snapshots', 'snap-locked', 'locked.txt'), 'utf8')).toBe(
        'new-content-after-lock',
      );
      const freshManifest = unwrap(await store.scanSelection(root, ['locked.txt']));
      expect(retried.targetManifestHash).toBe(store.manifestHash(freshManifest));
    } finally {
      if (lock !== undefined) {
        try {
          await lock.release();
        } catch {
          lock.kill();
        }
      }
      temp.cleanup();
    }
  });
});
