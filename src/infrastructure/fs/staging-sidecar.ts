import type { OperationId } from '../../shared/ids.js';
import { isIsoTimestamp, isUuid } from '../../shared/ids.js';
import { canonicalJson } from '../../shared/canonical-json.js';
import { appError } from '../../shared/errors/index.js';
import { isStagingId } from './path-policy.js';

export const STAGING_SIDECAR_SCHEMA_VERSION = 1 as const;
export const STAGING_SIDECAR_DESTINATION_MAX = 1024;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const ROOT_ID_PATTERN = /^root-[0-9a-f]{32}$/;
const DECIMAL_BIGINT = /^\d{1,40}$/;

export interface StagingSidecar {
  readonly schemaVersion: typeof STAGING_SIDECAR_SCHEMA_VERSION;
  readonly stagingId: string;
  readonly operationId: OperationId;
  readonly marker: string;
  readonly rootId: string;
  readonly rootDev: string;
  readonly rootIno: string;
  readonly relativePath: string;
  readonly createdAt: string;
  readonly expectedDestination: string | null;
  readonly expectedManifestHash: string | null;
}

function sidecarInvalid(): never {
  throw appError('STAGING_OWNERSHIP_INVALID', { reason: 'sidecar_invalid' });
}

export function serializeStagingSidecar(sidecar: StagingSidecar): string {
  return canonicalJson({
    schemaVersion: sidecar.schemaVersion,
    stagingId: sidecar.stagingId,
    operationId: sidecar.operationId,
    marker: sidecar.marker,
    rootId: sidecar.rootId,
    rootDev: sidecar.rootDev,
    rootIno: sidecar.rootIno,
    relativePath: sidecar.relativePath,
    createdAt: sidecar.createdAt,
    expectedDestination: sidecar.expectedDestination,
    expectedManifestHash: sidecar.expectedManifestHash,
  });
}

export function parseStagingSidecar(text: string): StagingSidecar {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    sidecarInvalid();
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) sidecarInvalid();
  const record = raw as Record<string, unknown>;
  const expectedKeys = [
    'createdAt',
    'expectedDestination',
    'expectedManifestHash',
    'marker',
    'operationId',
    'relativePath',
    'rootDev',
    'rootId',
    'rootIno',
    'schemaVersion',
    'stagingId',
  ];
  const keys = Object.keys(record).sort();
  if (
    keys.length !== expectedKeys.length ||
    keys.some((key, index) => key !== expectedKeys[index])
  ) {
    sidecarInvalid();
  }
  if (
    record.schemaVersion !== STAGING_SIDECAR_SCHEMA_VERSION ||
    typeof record.stagingId !== 'string' ||
    !isStagingId(record.stagingId) ||
    typeof record.operationId !== 'string' ||
    !isUuid(record.operationId) ||
    typeof record.marker !== 'string' ||
    record.marker.length === 0 ||
    record.marker.length > 256 ||
    typeof record.rootId !== 'string' ||
    !ROOT_ID_PATTERN.test(record.rootId) ||
    typeof record.rootDev !== 'string' ||
    !DECIMAL_BIGINT.test(record.rootDev) ||
    typeof record.rootIno !== 'string' ||
    !DECIMAL_BIGINT.test(record.rootIno) ||
    typeof record.relativePath !== 'string' ||
    record.relativePath !== `.staging/${record.stagingId}` ||
    typeof record.createdAt !== 'string' ||
    !isIsoTimestamp(record.createdAt) ||
    (record.expectedDestination !== null && typeof record.expectedDestination !== 'string') ||
    (record.expectedManifestHash !== null && typeof record.expectedManifestHash !== 'string') ||
    (record.expectedDestination === null) !== (record.expectedManifestHash === null) ||
    (typeof record.expectedDestination === 'string' &&
      (record.expectedDestination.length === 0 ||
        record.expectedDestination.length > STAGING_SIDECAR_DESTINATION_MAX)) ||
    (typeof record.expectedManifestHash === 'string' &&
      !SHA256_HEX.test(record.expectedManifestHash))
  ) {
    sidecarInvalid();
  }
  return {
    schemaVersion: STAGING_SIDECAR_SCHEMA_VERSION,
    stagingId: record.stagingId,
    operationId: record.operationId as OperationId,
    marker: record.marker,
    rootId: record.rootId,
    rootDev: record.rootDev,
    rootIno: record.rootIno,
    relativePath: record.relativePath,
    createdAt: record.createdAt,
    expectedDestination: record.expectedDestination as string | null,
    expectedManifestHash: record.expectedManifestHash as string | null,
  };
}
