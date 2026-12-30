import { AppError, appError, type AppResult } from '../../shared/errors/index.js';
import type { FileLimitName } from '../../shared/vocabulary.js';

/** Injectable limits for every scan, copy, manifest and snapshot operation. */
export interface FileStoreLimits {
  readonly maxFileBytes: number;
  readonly maxTotalBytes: number;
  readonly maxEntries: number;
  readonly maxPathUtf16CodeUnits: number;
  readonly maxDepth: number;
}

export const DEFAULT_FILE_STORE_LIMITS: Readonly<FileStoreLimits> = Object.freeze({
  maxFileBytes: 256 * 1024 * 1024,
  maxTotalBytes: 2 * 1024 * 1024 * 1024,
  maxEntries: 20_000,
  maxPathUtf16CodeUnits: 1_024,
  maxDepth: 32,
});

const LIMIT_FIELDS: readonly (keyof FileStoreLimits)[] = [
  'maxFileBytes',
  'maxTotalBytes',
  'maxEntries',
  'maxPathUtf16CodeUnits',
  'maxDepth',
];

export function resolveFileStoreLimits(
  overrides?: Partial<FileStoreLimits>,
): Readonly<FileStoreLimits> {
  if (
    overrides !== undefined &&
    (typeof overrides !== 'object' || overrides === null || Array.isArray(overrides))
  ) {
    throw appError('INVALID_REQUEST', { field: 'FileStoreLimits', reason: 'schema_invalid' });
  }
  const resolved: Record<keyof FileStoreLimits, number> = { ...DEFAULT_FILE_STORE_LIMITS };
  if (overrides !== undefined) {
    for (const field of LIMIT_FIELDS) {
      if (!Object.hasOwn(overrides, field)) continue;
      const value = overrides[field];
      if (
        typeof value !== 'number' ||
        !Number.isSafeInteger(value) ||
        value < 1 ||
        value >= Number.MAX_SAFE_INTEGER
      ) {
        throw appError('INVALID_REQUEST', {
          field: `FileStoreLimits.${field}`,
          reason: 'schema_invalid',
        });
      }
      resolved[field] = value;
    }
  }
  return Object.freeze(resolved);
}

export function validateFileStoreLimits(
  overrides?: Partial<FileStoreLimits>,
): AppResult<Readonly<FileStoreLimits>> {
  try {
    return { ok: true, value: resolveFileStoreLimits(overrides) };
  } catch (error) {
    if (error instanceof AppError) return { ok: false, error };
    throw error;
  }
}

/** Produces a safe, JSON-serializable FILE_LIMIT_EXCEEDED error. */
export function fileLimitError(
  limit: FileLimitName,
  actual: number | bigint,
  maximum: number,
) {
  let safeActual: number;
  if (typeof actual === 'bigint') {
    safeActual =
      actual > BigInt(Number.MAX_SAFE_INTEGER)
        ? Number.MAX_SAFE_INTEGER
        : Number(actual);
  } else {
    safeActual = Number.isFinite(actual) ? Math.trunc(actual) : Number.MAX_SAFE_INTEGER;
  }
  if (safeActual <= maximum) {
    safeActual = maximum < Number.MAX_SAFE_INTEGER ? maximum + 1 : Number.MAX_SAFE_INTEGER;
  }
  return appError('FILE_LIMIT_EXCEEDED', { limit, actual: safeActual, maximum });
}
