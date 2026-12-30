import type { DigestPort } from '../../application/ports/digest.js';
import { canonicalJson, type JsonObject } from '../../shared/canonical-json.js';
import { appError } from '../../shared/errors/index.js';
import {
  comparePathKeys,
  parseRelativePath,
  pathKeyForDisplayPath,
} from './path-policy.js';
import type { FileStoreLimits } from './limits.js';

export const FILE_MANIFEST_SCHEMA_VERSION = 1 as const;
const SHA256_HEX = /^[0-9a-f]{64}$/;

export interface FileManifestEntry {
  readonly pathKey: string;
  readonly displayPath: string;
  readonly kind: 'file';
  readonly size: number;
  readonly sha256: string;
}

export interface FileManifest {
  readonly schemaVersion: typeof FILE_MANIFEST_SCHEMA_VERSION;
  readonly entries: readonly FileManifestEntry[];
}

function invalidManifest(): never {
  throw appError('FILE_INTEGRITY_MISMATCH', { reason: 'manifest_invalid' });
}

/**
 * Reconstructs a manifest from only the versioned, integrity-relevant fields.
 * Unknown fields (timestamps, absolute paths, permissions, etc.) can never
 * enter the canonical manifest or its hash.
 */
export function normalizeFileManifest(
  manifest: FileManifest,
  limits: Readonly<FileStoreLimits>,
): FileManifest {
  if (
    typeof manifest !== 'object' ||
    manifest === null ||
    manifest.schemaVersion !== FILE_MANIFEST_SCHEMA_VERSION ||
    !Array.isArray(manifest.entries)
  ) {
    invalidManifest();
  }
  if (manifest.entries.length > limits.maxEntries) invalidManifest();
  const entries: FileManifestEntry[] = [];
  const seenKeys = new Set<string>();
  let previousKey: string | null = null;
  for (const raw of manifest.entries) {
    if (typeof raw !== 'object' || raw === null) invalidManifest();
    const entry = raw as Partial<FileManifestEntry>;
    if (
      typeof entry.displayPath !== 'string' ||
      typeof entry.pathKey !== 'string' ||
      entry.kind !== 'file' ||
      typeof entry.size !== 'number' ||
      !Number.isSafeInteger(entry.size) ||
      entry.size < 0 ||
      typeof entry.sha256 !== 'string' ||
      !SHA256_HEX.test(entry.sha256)
    ) {
      invalidManifest();
    }
    let parsed: ReturnType<typeof parseRelativePath>;
    try {
      parsed = parseRelativePath(entry.displayPath, limits);
    } catch {
      invalidManifest();
    }
    if (entry.pathKey !== parsed.pathKey || pathKeyForDisplayPath(entry.displayPath) !== entry.pathKey) {
      invalidManifest();
    }
    if (seenKeys.has(entry.pathKey)) invalidManifest();
    if (previousKey !== null && comparePathKeys(previousKey, entry.pathKey) >= 0) {
      invalidManifest();
    }
    seenKeys.add(entry.pathKey);
    previousKey = entry.pathKey;
    entries.push({
      pathKey: entry.pathKey,
      displayPath: entry.displayPath,
      kind: 'file',
      size: entry.size,
      sha256: entry.sha256,
    });
  }
  return {
    schemaVersion: FILE_MANIFEST_SCHEMA_VERSION,
    entries,
  };
}

export function canonicalManifestJson(
  manifest: FileManifest,
  limits: Readonly<FileStoreLimits>,
): string {
  const normalized = normalizeFileManifest(manifest, limits);
  const json: JsonObject = {
    schemaVersion: normalized.schemaVersion,
    entries: normalized.entries.map((entry) => ({
      pathKey: entry.pathKey,
      displayPath: entry.displayPath,
      kind: 'file',
      size: entry.size,
      sha256: entry.sha256,
    })),
  };
  return canonicalJson(json);
}

export function computeManifestHash(
  manifest: FileManifest,
  digest: DigestPort,
  limits: Readonly<FileStoreLimits>,
): string {
  return digest.sha256Hex(canonicalManifestJson(manifest, limits));
}

export function createFileManifest(
  entries: readonly FileManifestEntry[],
): FileManifest {
  const sorted = [...entries].sort((left, right) =>
    comparePathKeys(left.pathKey, right.pathKey),
  );
  return {
    schemaVersion: FILE_MANIFEST_SCHEMA_VERSION,
    entries: sorted,
  };
}
