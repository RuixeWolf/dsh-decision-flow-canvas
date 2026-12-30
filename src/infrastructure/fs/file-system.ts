import { constants, type BigIntStats } from 'node:fs';
import {
  lstat,
  mkdir,
  open,
  readdir,
  rename,
  rmdir,
  unlink,
} from 'node:fs/promises';

export interface SafeFileHandle {
  stat(): Promise<BigIntStats>;
  read(
    buffer: Uint8Array,
    offset: number,
    length: number,
    position: number | null,
  ): Promise<{ readonly bytesRead: number }>;
  write(
    buffer: Uint8Array,
    offset: number,
    length: number,
    position: number | null,
  ): Promise<{ readonly bytesWritten: number }>;
  truncate(length: number): Promise<void>;
  sync(): Promise<void>;
  close(): Promise<void>;
}

/**
 * Narrow filesystem seam. Production uses Node's fs/promises; tests wrap it
 * to inject identity changes, EXDEV, rename/hash failures and volume changes
 * without any production fault switch.
 */
export interface SafeFileSystem {
  lstat(path: string): Promise<BigIntStats>;
  open(path: string, flags: string | number, mode?: number): Promise<SafeFileHandle>;
  readdir(path: string): Promise<readonly string[]>;
  mkdir(path: string, options?: { readonly mode?: number }): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  unlink(path: string): Promise<void>;
  rmdir(path: string): Promise<void>;
  volumeId(path: string): Promise<string>;
  syncDirectory?(path: string): Promise<void>;
}

class NodeSafeFileSystem implements SafeFileSystem {
  async lstat(path: string): Promise<BigIntStats> {
    return lstat(path, { bigint: true });
  }

  async open(path: string, flags: string | number, mode?: number): Promise<SafeFileHandle> {
    const handle = await open(path, flags, mode);
    return {
      async stat(): Promise<BigIntStats> {
        return handle.stat({ bigint: true });
      },
      async read(buffer, offset, length, position) {
        const result = await handle.read(buffer, offset, length, position);
        return { bytesRead: result.bytesRead };
      },
      async write(buffer, offset, length, position) {
        const result = await handle.write(buffer, offset, length, position);
        return { bytesWritten: result.bytesWritten };
      },
      async truncate(length: number): Promise<void> {
        await handle.truncate(length);
      },
      async sync(): Promise<void> {
        await handle.sync();
      },
      async close(): Promise<void> {
        await handle.close();
      },
    };
  }

  async readdir(path: string): Promise<readonly string[]> {
    return readdir(path, { encoding: 'utf8' });
  }

  async mkdir(path: string, options?: { readonly mode?: number }): Promise<void> {
    if (options?.mode === undefined) {
      await mkdir(path);
    } else {
      await mkdir(path, { mode: options.mode });
    }
  }

  async rename(from: string, to: string): Promise<void> {
    await rename(from, to);
  }

  async unlink(path: string): Promise<void> {
    await unlink(path);
  }

  async rmdir(path: string): Promise<void> {
    await rmdir(path);
  }

  async volumeId(path: string): Promise<string> {
    const stat = await lstat(path, { bigint: true });
    return stat.dev.toString();
  }

  async syncDirectory(path: string): Promise<void> {
    if (process.platform === 'win32') return;
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
      handle = await open(path, 'r');
      await handle.sync();
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EINVAL' && code !== 'EPERM' && code !== 'EBADF' && code !== 'EISDIR') {
        throw error;
      }
    } finally {
      if (handle !== undefined) await handle.close();
    }
  }
}

export const DEFAULT_SAFE_FILE_SYSTEM: SafeFileSystem = new NodeSafeFileSystem();

export const READ_ONLY_OPEN_FLAGS =
  constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);
export const EXCLUSIVE_WRITE_OPEN_FLAGS =
  constants.O_WRONLY |
  constants.O_CREAT |
  constants.O_EXCL |
  (constants.O_NOFOLLOW ?? 0);
export const READ_WRITE_OPEN_FLAGS =
  constants.O_RDWR | (constants.O_NOFOLLOW ?? 0);

export interface FileObjectIdentity {
  readonly dev: bigint;
  readonly ino: bigint;
}

export interface FileSnapshotIdentity extends FileObjectIdentity {
  readonly size: bigint;
  readonly mtimeNs: bigint;
  readonly ctimeNs: bigint;
}

export function objectIdentity(stat: BigIntStats): FileObjectIdentity {
  return { dev: stat.dev, ino: stat.ino };
}

export function fileSnapshotIdentity(stat: BigIntStats): FileSnapshotIdentity {
  return {
    dev: stat.dev,
    ino: stat.ino,
    size: stat.size,
    mtimeNs: stat.mtimeNs,
    ctimeNs: stat.ctimeNs,
  };
}

export function sameObjectIdentity(
  left: FileObjectIdentity,
  right: FileObjectIdentity,
): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

export function sameSnapshotIdentity(
  left: FileSnapshotIdentity,
  right: FileSnapshotIdentity,
): boolean {
  return (
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.size === right.size &&
    left.mtimeNs === right.mtimeNs &&
    left.ctimeNs === right.ctimeNs
  );
}

export function hasReliableIdentity(stat: BigIntStats): boolean {
  return stat.dev !== 0n || stat.ino !== 0n;
}
