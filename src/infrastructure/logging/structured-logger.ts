import type { Clock } from '../../application/ports/clock.js';
import type {
  LogRecord,
  LogSink,
  Logger,
  StructuredLogFields,
} from '../../application/ports/logger.js';
import { isErrorCode } from '../../shared/errors/index.js';
import {
  isIsoTimestamp,
  isNativeSessionId,
  isRevision,
  isUuid,
  type IsoTimestamp,
} from '../../shared/ids.js';
import {
  LOG_LEVELS,
  LOG_RESULTS,
  NODE_HEALTHS,
  NODE_PHASES,
  includesValue,
} from '../../shared/vocabulary.js';

const EVENT_PATTERN = /^[a-z][a-zA-Z0-9_.:-]{0,63}$/;

/** Relative path keys only: no roots, drive letters, backslashes, ADS or traversal. */
export function isSafeLogPathKey(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 200) return false;
  if (/^[\\/]/.test(value) || /^[A-Za-z]:/.test(value)) return false;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    const character = value.charAt(index);
    if (character === '\\' || character === ':' || code <= 0x1f || code === 0x7f) return false;
  }
  const segments = value.split('/');
  return segments.every((segment) => segment.length > 0 && segment !== '.' && segment !== '..');
}

const OPTIONAL_FIELD_VALIDATORS: Readonly<Record<string, (value: unknown) => boolean>> = {
  code: isErrorCode,
  operationId: isUuid,
  workflowId: isUuid,
  nodeId: isUuid,
  nativeSessionId: isNativeSessionId,
  phase: (value) => includesValue(NODE_PHASES, value),
  health: (value) => includesValue(NODE_HEALTHS, value),
  revision: isRevision,
  pathKey: isSafeLogPathKey,
  result: (value) => includesValue(LOG_RESULTS, value),
};

/**
 * Constructs a fresh record from the allowlist only. Unknown properties are
 * never copied, and an invalid value silently drops that field (an invalid
 * level/event/timestamp drops the whole record). Content smuggled into an
 * allowlisted field as a sentinel fails its validator and is therefore absent
 * from the output.
 */
export function buildLogRecord(
  fields: StructuredLogFields,
  timestamp: IsoTimestamp,
): LogRecord | undefined {
  const source = fields as unknown as Record<string, unknown>;
  if (!includesValue(LOG_LEVELS, source.level)) return undefined;
  if (typeof source.event !== 'string' || !EVENT_PATTERN.test(source.event)) return undefined;
  if (!isIsoTimestamp(timestamp)) return undefined;

  const record: Record<string, unknown> = {
    timestamp,
    level: source.level,
    event: source.event,
  };
  for (const [field, validator] of Object.entries(OPTIONAL_FIELD_VALIDATORS)) {
    if (!Object.hasOwn(source, field)) continue;
    const value = source[field];
    if (validator(value)) record[field] = value;
  }
  return Object.freeze(record) as unknown as LogRecord;
}

/** Rebuilds the allowlist before serializing so tampered objects cannot leak extras. */
export function serializeLogRecord(record: LogRecord): string {
  const safe = buildLogRecord(record, record.timestamp);
  return JSON.stringify(safe ?? {});
}

export interface CreateLoggerOptions {
  readonly clock: Clock;
  readonly sink: LogSink;
}

/**
 * Best-effort structured logger. Sink or clock failures are isolated and
 * never propagate to business operations; log() returns undefined when
 * nothing could be written.
 */
export function createLogger(options: CreateLoggerOptions): Logger {
  return {
    log(fields: StructuredLogFields): LogRecord | undefined {
      try {
        const record = buildLogRecord(fields, options.clock.now());
        if (record === undefined) return undefined;
        options.sink.write(serializeLogRecord(record));
        return record;
      } catch {
        return undefined;
      }
    },
  };
}
