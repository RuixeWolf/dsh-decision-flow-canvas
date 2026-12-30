import { createHash } from 'node:crypto';
import type { BigIntStats } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';

import { appError } from '../../shared/errors/index.js';
import type { RootState } from './authorized-root.js';
import { mapFileError } from './errors.js';
import {
  EXCLUSIVE_WRITE_OPEN_FLAGS,
  READ_ONLY_OPEN_FLAGS,
  fileSnapshotIdentity,
  hasReliableIdentity,
  objectIdentity,
  sameObjectIdentity,
  sameSnapshotIdentity,
  type SafeFileHandle,
  type SafeFileSystem,
} from './file-system.js';
import { fileLimitError, type FileStoreLimits } from './limits.js';
import {
  computeManifestHash,
  createFileManifest,
  type FileManifest,
  type FileManifestEntry,
} from './manifest.js';
import {
  comparePathKeys,
  foldPathSegment,
  parseRelativePath,
  type ParsedRelativePath,
} from './path-policy.js';
import type { DigestPort } from '../../application/ports/digest.js';

const CHUNK_SIZE = 64 * 1024;

export interface FileScanContext {
  readonly root: RootState;
  readonly fs: SafeFileSystem;
  readonly limits: Readonly<FileStoreLimits>;
  readonly digest: DigestPort;
}

export interface ScannedFile {
  readonly entry: FileManifestEntry;
  readonly absolutePath: string;
  readonly identity: ReturnType<typeof fileSnapshotIdentity>;
}

export function assertWithinRoot(rootLocation: string, target: string, allowRoot = false): string {
  const rel = relative(rootLocation, target);
  if (
    rel === '..' ||
    rel.startsWith(`..${sep}`) ||
    isAbsolute(rel) ||
    (!allowRoot && rel.length === 0)
  ) {
    throw appError('PATH_UNSAFE', { reason: 'outside_root' });
  }
  return target;
}

export function resolveWithinRoot(
  root: RootState,
  segments: readonly string[],
  allowRoot = false,
): string {
  return assertWithinRoot(root.location, join(root.location, ...segments), allowRoot);
}

export async function lstatMapped(
  fs: SafeFileSystem,
  path: string,
  missingReason?: 'FILE_CHANGED' | 'FILE_INTEGRITY_MISMATCH',
): Promise<BigIntStats> {
  try {
    return await fs.lstat(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' && missingReason === 'FILE_CHANGED') {
      throw appError('FILE_CHANGED', { reason: 'identity_changed' }, error);
    }
    throw mapFileError(error, 'lstat', { readOperation: true });
  }
}

export async function readdirMapped(fs: SafeFileSystem, path: string): Promise<readonly string[]> {
  try {
    return await fs.readdir(path);
  } catch (error) {
    throw mapFileError(error, 'readdir', { readOperation: true });
  }
}

export async function mkdirMapped(fs: SafeFileSystem, path: string): Promise<void> {
  try {
    await fs.mkdir(path, { mode: 0o700 });
  } catch (error) {
    throw mapFileError(error, 'mkdir');
  }
}

export async function assertRealDirectory(
  stat: BigIntStats,
): Promise<void> {
  if (stat.isSymbolicLink()) {
    throw appError('FILE_LINK_UNSAFE', { reason: 'symlink_or_reparse' });
  }
  if (!stat.isDirectory()) {
    throw appError('FILE_INTEGRITY_MISMATCH', { reason: 'type_mismatch' });
  }
  if (!hasReliableIdentity(stat)) {
    throw appError('FILE_LINK_UNSAFE', { reason: 'identity_unavailable' });
  }
}

export async function assertRegularSingleLinkFile(stat: BigIntStats): Promise<void> {
  if (stat.isSymbolicLink()) {
    throw appError('FILE_LINK_UNSAFE', { reason: 'symlink_or_reparse' });
  }
  if (!stat.isFile()) {
    throw appError('FILE_LINK_UNSAFE', { reason: 'non_regular_file' });
  }
  if (stat.nlink !== 1n) {
    throw appError('FILE_LINK_UNSAFE', { reason: 'hard_link' });
  }
  if (!hasReliableIdentity(stat)) {
    throw appError('FILE_LINK_UNSAFE', { reason: 'identity_unavailable' });
  }
}

export async function assertNoSiblingCollision(
  fs: SafeFileSystem,
  parentAbs: string,
  segment: string,
): Promise<boolean> {
  const names = await readdirMapped(fs, parentAbs);
  const key = foldPathSegment(segment);
  let exact = false;
  for (const name of names) {
    if (name === segment) {
      exact = true;
      continue;
    }
    if (foldPathSegment(name) === key) {
      throw appError('PATH_UNSAFE', { reason: 'collision' });
    }
  }
  return exact;
}

/**
 * Creates missing directory segments one at a time with lstat identity checks
 * and rejects case/normalization collisions before writing.
 */
export async function ensureDirectoryChain(
  ctx: FileScanContext,
  segments: readonly string[],
): Promise<string> {
  let parentAbs = ctx.root.location;
  let relativeSegments: string[] = [];
  for (const segment of segments) {
    relativeSegments = [...relativeSegments, segment];
    const target = resolveWithinRoot(ctx.root, relativeSegments);
    const exactExists = await assertNoSiblingCollision(ctx.fs, parentAbs, segment);
    let stat: BigIntStats | undefined;
    if (exactExists) {
      stat = await lstatMapped(ctx.fs, target);
    } else {
      try {
        await ctx.fs.mkdir(target, { mode: 0o700 });
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== 'EEXIST') throw mapFileError(error, 'mkdir');
      }
      stat = await lstatMapped(ctx.fs, target);
    }
    await assertRealDirectory(stat);
    parentAbs = target;
  }
  return parentAbs;
}

export async function assertExistingDirectoryChain(
  ctx: FileScanContext,
  segments: readonly string[],
): Promise<{ readonly absolutePath: string; readonly stat: BigIntStats }> {
  let parentAbs = ctx.root.location;
  let relativeSegments: string[] = [];
  let stat: BigIntStats | undefined;
  for (const segment of segments) {
    relativeSegments = [...relativeSegments, segment];
    const target = resolveWithinRoot(ctx.root, relativeSegments);
    await assertNoSiblingCollision(ctx.fs, parentAbs, segment);
    stat = await lstatMapped(ctx.fs, target);
    await assertRealDirectory(stat);
    parentAbs = target;
  }
  if (stat === undefined) {
    throw appError('PATH_UNSAFE', { reason: 'empty' });
  }
  return { absolutePath: parentAbs, stat };
}

export interface ExistingDirectoryPrefix {
  /** Deepest existing real directory on the prefix (root when none exists). */
  readonly parentAbs: string;
  /** Index of the first missing segment, or null when every segment exists. */
  readonly missingAt: number | null;
}

/**
 * Walks an existing directory prefix without following links: each present
 * segment must be a real directory with a non-colliding sibling key. Missing
 * segments stop the walk so callers can distinguish absent destinations from
 * unsafe path components.
 */
export async function walkExistingDirectoryPrefix(
  ctx: FileScanContext,
  segments: readonly string[],
): Promise<ExistingDirectoryPrefix> {
  let parentAbs = ctx.root.location;
  const prefix: string[] = [];
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index] as string;
    const exact = await assertNoSiblingCollision(ctx.fs, parentAbs, segment);
    if (!exact) return { parentAbs, missingAt: index };
    prefix.push(segment);
    const targetAbs = resolveWithinRoot(ctx.root, prefix);
    const stat = await lstatMapped(ctx.fs, targetAbs);
    await assertRealDirectory(stat);
    parentAbs = targetAbs;
  }
  return { parentAbs, missingAt: null };
}

export async function assertExistingFileChain(
  ctx: FileScanContext,
  parsed: ParsedRelativePath,
): Promise<{ readonly absolutePath: string; readonly stat: BigIntStats }> {
  const parentSegments = parsed.segments.slice(0, -1);
  let parentAbs = ctx.root.location;
  let prefix: string[] = [];
  for (const segment of parentSegments) {
    prefix = [...prefix, segment];
    await assertNoSiblingCollision(ctx.fs, parentAbs, segment);
    const target = resolveWithinRoot(ctx.root, prefix);
    const stat = await lstatMapped(ctx.fs, target);
    await assertRealDirectory(stat);
    parentAbs = target;
  }
  const finalSegment = parsed.segments.at(-1) as string;
  const exact = await assertNoSiblingCollision(ctx.fs, parentAbs, finalSegment);
  if (!exact) {
    // On case-sensitive filesystems lstat below returns the platform-safe
    // missing error; case-only/normalization collisions were rejected above.
  }
  const absolutePath = resolveWithinRoot(ctx.root, parsed.segments);
  const stat = await lstatMapped(ctx.fs, absolutePath);
  await assertRegularSingleLinkFile(stat);
  return { absolutePath, stat };
}

async function readFileChunks(
  handle: SafeFileHandle,
  expectedSize: bigint,
  maxFileBytes: number,
  onChunk: (chunk: Uint8Array) => Promise<void> | void,
): Promise<bigint> {
  const buffer = Buffer.allocUnsafe(CHUNK_SIZE);
  let offset = 0;
  let total = 0n;
  while (true) {
    let result;
    try {
      result = await handle.read(buffer, 0, buffer.length, offset);
    } catch (error) {
      throw mapFileError(error, 'read', { readOperation: true });
    }
    if (result.bytesRead === 0) break;
    total += BigInt(result.bytesRead);
    if (total > BigInt(maxFileBytes)) {
      throw fileLimitError('single_file_bytes', total, maxFileBytes);
    }
    if (total > expectedSize) {
      throw appError('FILE_CHANGED', { reason: 'size_changed' });
    }
    await onChunk(buffer.subarray(0, result.bytesRead));
    offset += result.bytesRead;
  }
  return total;
}

export async function hashRegularFileInternal(
  ctx: FileScanContext,
  absolutePath: string,
  beforeStat: BigIntStats,
): Promise<{ readonly sha256: string; readonly size: number; readonly identity: ReturnType<typeof fileSnapshotIdentity> }> {
  await assertRegularSingleLinkFile(beforeStat);
  const before = fileSnapshotIdentity(beforeStat);
  if (before.size > BigInt(ctx.limits.maxFileBytes)) {
    throw fileLimitError('single_file_bytes', before.size, ctx.limits.maxFileBytes);
  }
  let handle: SafeFileHandle;
  try {
    handle = await ctx.fs.open(absolutePath, READ_ONLY_OPEN_FLAGS);
  } catch (error) {
    throw mapFileError(error, 'open', { readOperation: true });
  }
  try {
    let openedStat;
    try {
      openedStat = await handle.stat();
    } catch (error) {
      throw mapFileError(error, 'lstat', { readOperation: true });
    }
    await assertRegularSingleLinkFile(openedStat);
    const opened = fileSnapshotIdentity(openedStat);
    if (!sameObjectIdentity(opened, before)) {
      throw appError('FILE_CHANGED', { reason: 'identity_changed' });
    }
    if (opened.size !== before.size) {
      throw appError('FILE_CHANGED', { reason: 'size_changed' });
    }
    if (!sameSnapshotIdentity(opened, before)) {
      throw appError('FILE_CHANGED', { reason: 'content_changed' });
    }
    const hash = createHash('sha256');
    const total = await readFileChunks(handle, before.size, ctx.limits.maxFileBytes, (chunk) => {
      hash.update(chunk);
    });
    if (total !== before.size) {
      throw appError('FILE_CHANGED', { reason: 'size_changed' });
    }
    let afterStat;
    try {
      afterStat = await handle.stat();
    } catch (error) {
      throw mapFileError(error, 'lstat', { readOperation: true });
    }
    await assertRegularSingleLinkFile(afterStat);
    const after = fileSnapshotIdentity(afterStat);
    if (!sameObjectIdentity(after, before)) {
      throw appError('FILE_CHANGED', { reason: 'identity_changed' });
    }
    if (after.size !== before.size) {
      throw appError('FILE_CHANGED', { reason: 'size_changed' });
    }
    if (!sameSnapshotIdentity(after, before)) {
      throw appError('FILE_CHANGED', { reason: 'content_changed' });
    }
    return { sha256: hash.digest('hex'), size: Number(before.size), identity: before };
  } finally {
    try {
      await handle.close();
    } catch {
      // All bytes and identity were verified before close; keep the primary outcome.
    }
  }
}

interface TreeScanState {
  readonly ctx: FileScanContext;
  readonly entries: FileManifestEntry[];
  readonly seenKeys: Set<string>;
  visited: number;
  totalBytes: bigint;
}

async function scanDirectoryRecursive(
  state: TreeScanState,
  directoryAbs: string,
  relativeSegments: readonly string[],
  displayPrefixSegments: readonly string[],
  directoryStat: BigIntStats,
): Promise<void> {
  const beforeIdentity = objectIdentity(directoryStat);
  const beforeNames = [...(await readdirMapped(state.ctx.fs, directoryAbs))].sort();
  for (const name of beforeNames) {
    state.visited += 1;
    if (state.visited > state.ctx.limits.maxEntries) {
      throw fileLimitError('entries', state.visited, state.ctx.limits.maxEntries);
    }
    const childRelative = [...relativeSegments, name];
    const displaySegments = [...displayPrefixSegments, ...childRelative];
    const displayPath = displaySegments.join('/');
    const parsed = parseRelativePath(displayPath, state.ctx.limits);
    if (state.seenKeys.has(parsed.pathKey)) {
      throw appError('PATH_UNSAFE', { reason: 'collision' });
    }
    state.seenKeys.add(parsed.pathKey);
    const childAbs = assertWithinRoot(
      state.ctx.root.location,
      join(directoryAbs, name),
    );
    const stat = await lstatMapped(state.ctx.fs, childAbs);
    if (stat.isSymbolicLink()) {
      throw appError('FILE_LINK_UNSAFE', { reason: 'symlink_or_reparse' });
    }
    if (stat.isDirectory()) {
      await assertRealDirectory(stat);
      await scanDirectoryRecursive(
        state,
        childAbs,
        childRelative,
        displayPrefixSegments,
        stat,
      );
      continue;
    }
    await assertRegularSingleLinkFile(stat);
    if (stat.size > BigInt(state.ctx.limits.maxFileBytes)) {
      throw fileLimitError('single_file_bytes', stat.size, state.ctx.limits.maxFileBytes);
    }
    if (stat.size > BigInt(state.ctx.limits.maxTotalBytes) - state.totalBytes) {
      throw fileLimitError(
        'tree_bytes',
        state.totalBytes + stat.size,
        state.ctx.limits.maxTotalBytes,
      );
    }
    const hashed = await hashRegularFileInternal(state.ctx, childAbs, stat);
    if (hashed.identity.size > BigInt(state.ctx.limits.maxTotalBytes) - state.totalBytes) {
      throw fileLimitError(
        'tree_bytes',
        state.totalBytes + hashed.identity.size,
        state.ctx.limits.maxTotalBytes,
      );
    }
    state.totalBytes += hashed.identity.size;
    state.entries.push({
      pathKey: parsed.pathKey,
      displayPath,
      kind: 'file',
      size: hashed.size,
      sha256: hashed.sha256,
    });
  }

  const afterNames = [...(await readdirMapped(state.ctx.fs, directoryAbs))].sort();
  if (
    afterNames.length !== beforeNames.length ||
    afterNames.some((name, index) => name !== beforeNames[index])
  ) {
    throw appError('FILE_CHANGED', { reason: 'directory_changed' });
  }
  const afterStat = await lstatMapped(state.ctx.fs, directoryAbs, 'FILE_CHANGED');
  if (afterStat.isSymbolicLink()) {
    throw appError('FILE_LINK_UNSAFE', { reason: 'symlink_or_reparse' });
  }
  if (
    !afterStat.isDirectory() ||
    !sameObjectIdentity(objectIdentity(afterStat), beforeIdentity)
  ) {
    throw appError('FILE_CHANGED', { reason: 'identity_changed' });
  }
}

export async function scanDirectoryInternal(
  ctx: FileScanContext,
  relativeDirectory: unknown,
): Promise<FileManifest> {
  const parsed = parseRelativePath(relativeDirectory, ctx.limits);
  const existing = await assertExistingDirectoryChain(ctx, parsed.segments);
  const state: TreeScanState = {
    ctx,
    entries: [],
    seenKeys: new Set<string>(),
    visited: 0,
    totalBytes: 0n,
  };
  await scanDirectoryRecursive(
    state,
    existing.absolutePath,
    [],
    parsed.segments,
    existing.stat,
  );
  const manifest = createFileManifest(state.entries);
  // Validate the final manifest shape and limits before returning anything.
  computeManifestHash(manifest, ctx.digest, ctx.limits);
  return manifest;
}

export async function scanSelectionInternal(
  ctx: FileScanContext,
  selections: unknown,
): Promise<FileManifest> {
  if (!Array.isArray(selections) || selections.length === 0) {
    throw appError('INVALID_REQUEST', { field: 'selections', reason: 'empty_value' });
  }
  const parsedList: ParsedRelativePath[] = [];
  const seen = new Set<string>();
  for (const raw of selections) {
    const parsed = parseRelativePath(raw, ctx.limits);
    if (seen.has(parsed.pathKey)) {
      throw appError('PATH_UNSAFE', { reason: 'collision' });
    }
    seen.add(parsed.pathKey);
    parsedList.push(parsed);
  }
  parsedList.sort((left, right) => comparePathKeys(left.pathKey, right.pathKey));
  if (parsedList.length > ctx.limits.maxEntries) {
    throw fileLimitError('entries', parsedList.length, ctx.limits.maxEntries);
  }
  const entries: FileManifestEntry[] = [];
  let totalBytes = 0n;
  for (const parsed of parsedList) {
    const file = await assertExistingFileChain(ctx, parsed);
    if (file.stat.size > BigInt(ctx.limits.maxFileBytes)) {
      throw fileLimitError('single_file_bytes', file.stat.size, ctx.limits.maxFileBytes);
    }
    if (file.stat.size > BigInt(ctx.limits.maxTotalBytes) - totalBytes) {
      throw fileLimitError(
        'tree_bytes',
        totalBytes + file.stat.size,
        ctx.limits.maxTotalBytes,
      );
    }
    const hashed = await hashRegularFileInternal(ctx, file.absolutePath, file.stat);
    totalBytes += hashed.identity.size;
    entries.push({
      pathKey: parsed.pathKey,
      displayPath: parsed.displayPath,
      kind: 'file',
      size: hashed.size,
      sha256: hashed.sha256,
    });
  }
  const manifest = createFileManifest(entries);
  computeManifestHash(manifest, ctx.digest, ctx.limits);
  return manifest;
}

export async function scanStagingRootInternal(
  ctx: FileScanContext,
  stagingAbs: string,
): Promise<FileManifest> {
  const stat = await lstatMapped(ctx.fs, stagingAbs);
  await assertRealDirectory(stat);
  const state: TreeScanState = {
    ctx,
    entries: [],
    seenKeys: new Set<string>(),
    visited: 0,
    totalBytes: 0n,
  };
  await scanDirectoryRecursive(state, stagingAbs, [], [], stat);
  const manifest = createFileManifest(state.entries);
  computeManifestHash(manifest, ctx.digest, ctx.limits);
  return manifest;
}

export interface CopyResult {
  readonly entry: FileManifestEntry;
  readonly sourceIdentity: ReturnType<typeof fileSnapshotIdentity>;
}

/** Safe streaming copy into a newly created exclusive staging file. */
export async function copyRegularFileToStaging(
  ctx: FileScanContext,
  sourceAbs: string,
  sourceDisplayPath: string,
  targetAbs: string,
): Promise<CopyResult> {
  let sourceBeforeStat;
  try {
    sourceBeforeStat = await ctx.fs.lstat(sourceAbs);
  } catch (error) {
    throw mapFileError(error, 'lstat', { readOperation: true });
  }
  await assertRegularSingleLinkFile(sourceBeforeStat);
  const sourceBefore = fileSnapshotIdentity(sourceBeforeStat);
  if (sourceBefore.size > BigInt(ctx.limits.maxFileBytes)) {
    throw fileLimitError('single_file_bytes', sourceBefore.size, ctx.limits.maxFileBytes);
  }
  let source: SafeFileHandle;
  try {
    source = await ctx.fs.open(sourceAbs, READ_ONLY_OPEN_FLAGS);
  } catch (error) {
    throw mapFileError(error, 'open', { readOperation: true });
  }
  let target: SafeFileHandle | undefined;
  let targetCreated = false;
  let targetClosed = false;
  let bodyError: unknown;
  try {
    const openedSource = await source.stat();
    await assertRegularSingleLinkFile(openedSource);
    const opened = fileSnapshotIdentity(openedSource);
    if (!sameObjectIdentity(opened, sourceBefore)) {
      throw appError('FILE_CHANGED', { reason: 'identity_changed' });
    }
    if (!sameSnapshotIdentity(opened, sourceBefore)) {
      throw appError('FILE_CHANGED', {
        reason: opened.size !== sourceBefore.size ? 'size_changed' : 'content_changed',
      });
    }
    try {
      target = await ctx.fs.open(targetAbs, EXCLUSIVE_WRITE_OPEN_FLAGS, 0o600);
      targetCreated = true;
    } catch (error) {
      throw mapFileError(error, 'open');
    }
    const hash = createHash('sha256');
    let totalWritten = 0n;
    const totalRead = await readFileChunks(
      source,
      sourceBefore.size,
      ctx.limits.maxFileBytes,
      async (chunk) => {
        hash.update(chunk);
        let offset = 0;
        while (offset < chunk.length) {
          let result;
          try {
            result = await (target as SafeFileHandle).write(
              chunk,
              offset,
              chunk.length - offset,
              null,
            );
          } catch (error) {
            throw mapFileError(error, 'write');
          }
          if (result.bytesWritten <= 0) {
            throw appError('FILE_IO_FAILED', { operation: 'write', reason: 'io_error' });
          }
          offset += result.bytesWritten;
          totalWritten += BigInt(result.bytesWritten);
        }
      },
    );
    if (totalRead !== sourceBefore.size || totalWritten !== sourceBefore.size) {
      throw appError('FILE_CHANGED', { reason: 'size_changed' });
    }
    let afterSource;
    try {
      afterSource = await source.stat();
    } catch (error) {
      throw mapFileError(error, 'lstat', { readOperation: true });
    }
    await assertRegularSingleLinkFile(afterSource);
    const sourceAfter = fileSnapshotIdentity(afterSource);
    if (!sameObjectIdentity(sourceAfter, sourceBefore)) {
      throw appError('FILE_CHANGED', { reason: 'identity_changed' });
    }
    if (sourceAfter.size !== sourceBefore.size) {
      throw appError('FILE_CHANGED', { reason: 'size_changed' });
    }
    if (!sameSnapshotIdentity(sourceAfter, sourceBefore)) {
      throw appError('FILE_CHANGED', { reason: 'content_changed' });
    }
    let targetStat;
    try {
      targetStat = await target.stat();
    } catch (error) {
      throw mapFileError(error, 'lstat');
    }
    await assertRegularSingleLinkFile(targetStat);
    if (targetStat.size !== totalWritten) {
      throw appError('FILE_INTEGRITY_MISMATCH', { reason: 'size_mismatch' });
    }
    try {
      await target.sync();
    } catch (error) {
      throw mapFileError(error, 'fsync');
    }
    targetClosed = true;
    await target.close();
    target = undefined;
    const parsed = parseRelativePath(sourceDisplayPath, ctx.limits);
    return {
      entry: {
        pathKey: parsed.pathKey,
        displayPath: sourceDisplayPath,
        kind: 'file',
        size: Number(totalWritten),
        sha256: hash.digest('hex'),
      },
      sourceIdentity: sourceBefore,
    };
  } catch (error) {
    bodyError = error;
    throw error;
  } finally {
    if (target !== undefined && !targetClosed) {
      try {
        await target.close();
      } catch {
        // Keep the primary operation error; a partial target is removed below.
      }
    }
    if (bodyError !== undefined && targetCreated) {
      try {
        await ctx.fs.unlink(targetAbs);
      } catch {
        // Failure cleanup is best-effort; the uncommitted staging directory
        // remains owned by the operation and is never published.
      }
    }
    try {
      await source.close();
    } catch {
      // Keep the primary outcome; source data was already verified.
    }
  }
}
