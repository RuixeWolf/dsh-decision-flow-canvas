import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Clock } from '../../application/ports/clock.js'
import { AppError, appError, type AppResult } from '../../shared/errors/index.js'
import { DatabasePathService, type GlobalDatabasePaths } from './paths.js'
import { openGlobalPersistence, type GlobalPersistence } from './persistence.js'

export const GLOBAL_INITIALIZATION_MARKER_FILE = '.initialized.json'

export interface GlobalBootstrapOptions {
  readonly clock: Clock
  readonly pathsService?: DatabasePathService
  readonly busyTimeoutMs?: number
}

export interface GlobalBootstrapResult {
  readonly persistence: GlobalPersistence
  readonly paths: GlobalDatabasePaths
  readonly markerPath: string
  /** True only when neither the global database nor the marker existed before this call. */
  readonly freshInstall: boolean
  /** True when the empty binding registry was explicitly bootstrapped as complete. */
  readonly registryBootstrapped: boolean
  /** True when a marker exists but the global database was missing (global data loss). */
  readonly globalLossDetected: boolean
  readonly initializationMarkerPresent: boolean
}

function fileExists(path: string): boolean {
  try {
    return existsSync(path) && statSync(path).size > 0
  } catch {
    return false
  }
}

function writeMarker(path: string, initializedAt: string): AppResult<void> {
  try {
    writeFileSync(path, JSON.stringify({ schemaVersion: 1, initializedAt }), {
      encoding: 'utf8',
      flag: 'wx',
    })
    return { ok: true, value: undefined }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return { ok: true, value: undefined }
    return {
      ok: false,
      error: appError('FILE_IO_FAILED', { operation: 'write', reason: 'io_error' }, error),
    }
  }
}

/**
 * Opens the global database and distinguishes a fresh installation from a
 * lost global database using a durable initialization marker in the global
 * data directory:
 * - neither database nor marker existed → fresh install: write marker and
 *   bootstrap the binding registry as complete over an empty authorized root;
 * - marker exists but database is missing → lost global database: never treat
 *   the empty index as an empty product; keep the binding registry incomplete;
 * - database exists → keep its recorded registry state, only ensure the marker.
 */
export async function openAndBootstrapGlobalPersistence(
  options: GlobalBootstrapOptions
): Promise<AppResult<GlobalBootstrapResult>> {
  const pathsService = options.pathsService ?? new DatabasePathService()
  const initialPaths = pathsService.globalPaths()
  const markerPath = join(initialPaths.dataDir, GLOBAL_INITIALIZATION_MARKER_FILE)
  const markerExisted = fileExists(markerPath)
  const databaseExisted = fileExists(initialPaths.databasePath)

  const opened = await openGlobalPersistence({ clock: options.clock, pathsService })
  if (!opened.ok) return opened
  const persistence = opened.value

  let registryBootstrapped = false
  const freshInstall = !markerExisted && !databaseExisted
  const globalLossDetected = markerExisted && !databaseExisted
  try {
    if (freshInstall) {
      const bootstrapped = persistence.sessionBindings.setRegistryState(
        { complete: true, missingRoots: 0 },
        options.clock.now()
      )
      if (!bootstrapped.ok) {
        persistence.connection.close()
        return bootstrapped
      }
      registryBootstrapped = true
    }
    if (!markerExisted) {
      mkdirSync(initialPaths.dataDir, { recursive: true })
      const written = writeMarker(markerPath, options.clock.now())
      if (!written.ok) {
        persistence.connection.close()
        return written
      }
    }
  } catch (error) {
    try {
      persistence.connection.close()
    } catch {
      // Preserve the primary failure.
    }
    if (error instanceof AppError) return { ok: false, error }
    return {
      ok: false,
      error: appError('FILE_IO_FAILED', { operation: 'write', reason: 'io_error' }, error),
    }
  }

  return {
    ok: true,
    value: {
      persistence,
      paths: persistence.paths,
      markerPath,
      freshInstall,
      registryBootstrapped,
      globalLossDetected,
      initializationMarkerPresent: true,
    },
  }
}
