import { AppError, appError } from '../../shared/errors/index.js';
import type { FileIoOperation } from '../../shared/vocabulary.js';

export interface MapFileErrorOptions {
  /** Safe relative path-key used only for EEXIST / destination diagnostics. */
  readonly targetPathKey?: string;
  /** Treat EPERM/EACCES as a locked read instead of a write IO failure. */
  readonly readOperation?: boolean;
}

function errnoCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined;
  const code = (error as { readonly code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

export function mapFileError(
  error: unknown,
  operation: FileIoOperation,
  options: MapFileErrorOptions = {},
): AppError {
  if (error instanceof AppError) return error;
  const code = errnoCode(error);
  const readOperation = options.readOperation ?? (
    operation === 'lstat' || operation === 'open' || operation === 'read' || operation === 'readdir'
  );
  switch (code) {
    case 'ELOOP':
      return appError('FILE_LINK_UNSAFE', { reason: 'symlink_or_reparse' }, error);
    case 'EBUSY':
    case 'EAGAIN':
    case 'EWOULDBLOCK':
      return appError('FILE_LOCKED', { reason: 'busy_or_locked' }, error);
    case 'EMFILE':
    case 'ENFILE':
      return appError('FILE_LOCKED', { reason: 'too_many_open_files' }, error);
    case 'EPERM':
    case 'EACCES':
      if (readOperation) {
        return appError('FILE_LOCKED', { reason: 'access_denied_or_locked' }, error);
      }
      return appError(
        'FILE_IO_FAILED',
        { operation, reason: 'permission_denied' },
        error,
      );
    case 'EEXIST':
    case 'ENOTEMPTY':
      if (options.targetPathKey !== undefined) {
        return appError('DESTINATION_EXISTS', { targetPathKey: options.targetPathKey }, error);
      }
      return appError('FILE_IO_FAILED', { operation, reason: 'already_exists' }, error);
    case 'EXDEV':
      return appError('CROSS_VOLUME_UNSUPPORTED', { reason: 'exdev' }, error);
    case 'ENAMETOOLONG':
      return appError('PATH_UNSAFE', { reason: 'too_long' }, error);
    case 'ENOSPC':
    case 'EDQUOT':
      return appError('FILE_IO_FAILED', { operation, reason: 'no_space' }, error);
    case 'ENOENT':
      if (readOperation) {
        return appError('FILE_INTEGRITY_MISMATCH', { reason: 'missing' }, error);
      }
      return appError('FILE_IO_FAILED', { operation, reason: 'not_found' }, error);
    case 'ENOTDIR':
      if (readOperation) {
        return appError('FILE_INTEGRITY_MISMATCH', { reason: 'type_mismatch' }, error);
      }
      return appError('FILE_IO_FAILED', { operation, reason: 'not_directory' }, error);
    case 'EISDIR':
      if (readOperation) {
        return appError('FILE_INTEGRITY_MISMATCH', { reason: 'type_mismatch' }, error);
      }
      return appError('FILE_IO_FAILED', { operation, reason: 'is_directory' }, error);
    default:
      return appError(
        'FILE_IO_FAILED',
        { operation, reason: code === undefined ? 'unknown' : 'io_error' },
        error,
      );
  }
}
