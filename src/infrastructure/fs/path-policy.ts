import { AppError, appError, type AppResult } from '../../shared/errors/index.js';
import type { PathUnsafeReason } from '../../shared/vocabulary.js';
import type { FileStoreLimits } from './limits.js';

const FORBIDDEN_WINDOWS_CHARACTERS = /[<>"|?*]/;
const DRIVE_PREFIX = /^[A-Za-z]:/;
const UNC_PREFIX = /^[\\/]{2}/;
const RESERVED_DEVICE_NAMES = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  'COM1',
  'COM2',
  'COM3',
  'COM4',
  'COM5',
  'COM6',
  'COM7',
  'COM8',
  'COM9',
  'LPT1',
  'LPT2',
  'LPT3',
  'LPT4',
  'LPT5',
  'LPT6',
  'LPT7',
  'LPT8',
  'LPT9',
]);
const RESERVED_SERVICE_NAMES = new Set(['.staging', 'snapshots']);

export interface ParsedRelativePath {
  readonly displayPath: string;
  readonly segments: readonly string[];
  readonly pathKey: string;
}

export interface RelativePathPolicyOptions {
  /** Internal sidecar/service paths may address `.staging` or `snapshots`. */
  readonly allowReservedServicePaths?: boolean;
  /** Staging content must never target the reserved `.meta` namespace. */
  readonly forbidDotMeta?: boolean;
}

/**
 * Locale-independent, conservative case folding approximating Unicode full
 * case folding (for example ss/SS/ß/ẞ and σ/Σ/ς) while preserving NFC.
 */
export function foldPathSegment(segment: string): string {
  return segment
    .normalize('NFC')
    .toLowerCase()
    .toUpperCase()
    .toLowerCase()
    .normalize('NFC');
}

export function pathKeyForSegments(segments: readonly string[]): string {
  return segments.map((segment) => foldPathSegment(segment)).join('/');
}

export function pathKeyForDisplayPath(displayPath: string): string {
  return pathKeyForSegments(displayPath.split('/'));
}

export function comparePathKeys(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function reject(reason: PathUnsafeReason): never {
  throw appError('PATH_UNSAFE', { reason });
}

function isReservedDeviceName(segment: string): boolean {
  const base = (segment.split('.')[0] ?? '').replace(/[ .]+$/u, '').toUpperCase();
  return RESERVED_DEVICE_NAMES.has(base);
}

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Pure relative path policy applied before any filesystem access. Paths are
 * POSIX-style (`/` separators), relative to the authorized root, and never
 * contain links, traversal, Windows aliases or service-owned namespaces.
 */
export function parseRelativePath(
  input: unknown,
  limits: Readonly<FileStoreLimits>,
  options: RelativePathPolicyOptions = {},
): ParsedRelativePath {
  if (typeof input !== 'string') reject('invalid_type');
  if (input.length === 0) reject('empty');
  if (input.length > limits.maxPathUtf16CodeUnits) reject('too_long');
  if (hasControlCharacters(input)) reject('control_character');
  if (DRIVE_PREFIX.test(input) || UNC_PREFIX.test(input) || input.startsWith('\\\\')) {
    reject('drive_or_unc');
  }
  if (input.startsWith('/')) reject('absolute');
  if (input.includes('\\')) reject('backslash');

  const segments = input.split('/');
  if (segments.some((segment) => segment.length === 0)) reject('empty_segment');
  if (segments.some((segment) => segment === '.' || segment === '..')) reject('dot_segment');
  if (segments.length > limits.maxDepth) reject('too_deep');

  for (const segment of segments) {
    if (segment.includes(':')) reject('ads_colon');
    if (FORBIDDEN_WINDOWS_CHARACTERS.test(segment)) reject('forbidden_character');
    if (segment.endsWith('.') || segment.endsWith(' ')) reject('trailing_dot_or_space');
    if (isReservedDeviceName(segment)) reject('reserved_name');
  }

  const pathKey = pathKeyForSegments(segments);
  const firstKey = foldPathSegment(segments[0] as string);
  if (options.allowReservedServicePaths !== true && RESERVED_SERVICE_NAMES.has(firstKey)) {
    reject('reserved_service_path');
  }
  if (
    options.forbidDotMeta === true &&
    segments.some((segment) => foldPathSegment(segment) === '.meta')
  ) {
    reject('reserved_service_path');
  }
  return { displayPath: input, segments, pathKey };
}

export function validateRelativePath(
  input: unknown,
  limits: Readonly<FileStoreLimits>,
  options: RelativePathPolicyOptions = {},
): AppResult<ParsedRelativePath> {
  try {
    return { ok: true, value: parseRelativePath(input, limits, options) };
  } catch (error) {
    if (error instanceof AppError) return { ok: false, error };
    throw error;
  }
}

const SNAPSHOT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const STAGING_ID_PATTERN = /^stg-[0-9a-f]{32}$/;

export function isStagingId(value: unknown): value is string {
  return typeof value === 'string' && STAGING_ID_PATTERN.test(value);
}

export function validateSnapshotId(
  value: unknown,
  limits: Readonly<FileStoreLimits>,
): AppResult<string> {
  if (typeof value !== 'string' || !SNAPSHOT_ID_PATTERN.test(value)) {
    return { ok: false, error: appError('PATH_UNSAFE', { reason: 'snapshot_id_invalid' }) };
  }
  let parsed: ParsedRelativePath;
  try {
    parsed = parseRelativePath(value, limits);
  } catch {
    return { ok: false, error: appError('PATH_UNSAFE', { reason: 'snapshot_id_invalid' }) };
  }
  if (parsed.segments.length !== 1) {
    return { ok: false, error: appError('PATH_UNSAFE', { reason: 'snapshot_id_invalid' }) };
  }
  return { ok: true, value };
}

export function validateStagingId(
  value: unknown,
  limits: Readonly<FileStoreLimits>,
): AppResult<string> {
  if (typeof value !== 'string' || !STAGING_ID_PATTERN.test(value)) {
    return { ok: false, error: appError('PATH_UNSAFE', { reason: 'staging_id_invalid' }) };
  }
  try {
    parseRelativePath(value, limits, {
      allowReservedServicePaths: true,
    });
    return { ok: true, value };
  } catch {
    return { ok: false, error: appError('PATH_UNSAFE', { reason: 'staging_id_invalid' }) };
  }
}

export function hasPathKeyCollision(
  entries: readonly { readonly pathKey: string }[],
): boolean {
  const seen = new Set<string>();
  for (const entry of entries) {
    if (seen.has(entry.pathKey)) return true;
    seen.add(entry.pathKey);
  }
  return false;
}
