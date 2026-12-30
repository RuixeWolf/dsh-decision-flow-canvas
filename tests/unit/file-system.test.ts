import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SAFE_FILE_SYSTEM,
  EXCLUSIVE_WRITE_OPEN_FLAGS,
  READ_ONLY_OPEN_FLAGS,
  fileLimitError,
  fileSnapshotIdentity,
  hasReliableIdentity,
  objectIdentity,
  sameObjectIdentity,
  sameSnapshotIdentity,
} from '../../src/index.js';
import { createTempFsRoot } from '../helpers/fs-fixtures.js';

describe('FileStoreLimits overflow-safe errors and identity helpers', () => {
  it('clamps limit errors to safe typed numbers and enforces actual > maximum', () => {
    expect(fileLimitError('entries', 7n, 5).params).toEqual({
      limit: 'entries',
      actual: 7,
      maximum: 5,
    });
    const huge = fileLimitError('single_file_bytes', BigInt(Number.MAX_SAFE_INTEGER) + 100n, 5);
    expect(huge.code).toBe('FILE_LIMIT_EXCEEDED');
    expect(huge.params.actual).toBe(Number.MAX_SAFE_INTEGER);
    const nan = fileLimitError('tree_bytes', Number.NaN, 8);
    expect(nan.params.actual).toBe(Number.MAX_SAFE_INTEGER);
    const below = fileLimitError('tree_bytes', 5, 5);
    expect(below.params.actual).toBe(6);
    const bigIntBelow = fileLimitError('tree_bytes', 2n, 5);
    expect(bigIntBelow.params.actual).toBe(6);
    const ordinary = fileLimitError('entries', 3.9, 2);
    expect(ordinary.params.actual).toBe(3);
  });

  it('treats partially available OS identity fields as usable', () => {
    expect(hasReliableIdentity({ dev: 0n, ino: 0n } as never)).toBe(false);
    expect(hasReliableIdentity({ dev: 0n, ino: 1n } as never)).toBe(true);
    expect(hasReliableIdentity({ dev: 1n, ino: 0n } as never)).toBe(true);
    expect(hasReliableIdentity({ dev: 1n, ino: 2n } as never)).toBe(true);
    const fakeStat = {
      dev: 1n,
      ino: 2n,
      size: 3n,
      mtimeNs: 4n,
      ctimeNs: 5n,
    };
    const identity = fileSnapshotIdentity(fakeStat as never);
    expect(identity).toEqual(fakeStat);
    expect(sameObjectIdentity(objectIdentity(fakeStat as never), identity)).toBe(true);
    expect(sameSnapshotIdentity(identity, { ...identity })).toBe(true);
    expect(sameSnapshotIdentity(identity, { ...identity, mtimeNs: 99n })).toBe(false);
  });
});

describe('default NodeSafeFileSystem seam', () => {
  it('supports direct mkdir with and without explicit mode and a handle roundtrip', async () => {
    const temp = createTempFsRoot();
    try {
      const first = join(temp.path, 'first');
      const second = join(temp.path, 'second');
      await DEFAULT_SAFE_FILE_SYSTEM.mkdir(first);
      await DEFAULT_SAFE_FILE_SYSTEM.mkdir(second, { mode: 0o700 });
      expect(existsSync(first)).toBe(true);
      expect(existsSync(second)).toBe(true);
      expect(await DEFAULT_SAFE_FILE_SYSTEM.readdir(temp.path)).toEqual(['first', 'second']);
      await DEFAULT_SAFE_FILE_SYSTEM.syncDirectory?.(first);
      expect(await DEFAULT_SAFE_FILE_SYSTEM.volumeId(first)).toMatch(/^\d+$/);

      const file = join(first, 'sample.txt');
      const writer = await DEFAULT_SAFE_FILE_SYSTEM.open(file, EXCLUSIVE_WRITE_OPEN_FLAGS, 0o600);
      const bytes = Buffer.from('hello', 'utf8');
      const written = await writer.write(bytes, 0, bytes.length, null);
      expect(written.bytesWritten).toBe(bytes.length);
      await writer.truncate(bytes.length);
      await writer.sync();
      const writerStat = await writer.stat();
      expect(writerStat.size).toBe(5n);
      await writer.close();

      const reader = await DEFAULT_SAFE_FILE_SYSTEM.open(file, READ_ONLY_OPEN_FLAGS);
      const target = Buffer.alloc(5);
      const read = await reader.read(target, 0, 5, null);
      expect(read.bytesRead).toBe(5);
      expect(target.toString('utf8')).toBe('hello');
      expect((await reader.stat()).isFile()).toBe(true);
      await reader.close();
      expect(readFileSync(file, 'utf8')).toBe('hello');

      const moved = join(second, 'moved.txt');
      await DEFAULT_SAFE_FILE_SYSTEM.rename(file, moved);
      expect(existsSync(file)).toBe(false);
      writeFileSync(join(second, 'other.txt'), 'x');
      await DEFAULT_SAFE_FILE_SYSTEM.unlink(moved);
      await DEFAULT_SAFE_FILE_SYSTEM.unlink(join(second, 'other.txt'));
      await DEFAULT_SAFE_FILE_SYSTEM.rmdir(second);
      expect(existsSync(second)).toBe(false);
    } finally {
      temp.cleanup();
    }
  });
});
