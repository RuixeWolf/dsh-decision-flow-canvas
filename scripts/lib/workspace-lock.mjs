/**
 * Cross-process lock for scripts that write shared workspace outputs such as
 * `lib/`, `dist/` and the temporary Typert staging workspace.
 */
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

/** Environment marker that lets child processes reuse an already-held lock. */
const LOCK_ENV = 'DSH_DECISION_FLOW_WORKSPACE_LOCKED'
/** Gitignored directory that stores the lock file. */
const LOCK_DIRECTORY = '.build'
/** Lock file name inside `LOCK_DIRECTORY`. */
const LOCK_FILENAME = 'workspace.lock'
/** Maximum wait for another build/generation process to finish. */
const LOCK_TIMEOUT_MS = 120_000
/** Age after which an unreadable or orphaned lock is treated as stale. */
const LOCK_STALE_MS = 10 * 60_000
/** Poll interval while another process holds the lock. */
const LOCK_POLL_MS = 100

/**
 * Runs an operation while holding the workspace build lock.
 * Nested calls in child processes reuse the inherited lock marker.
 * @param {string} projectRoot - Repository root containing the `.build` directory.
 * @param {() => Promise<T> | T} operation - Work to execute under the lock.
 * @returns {Promise<T>} Result returned by the operation.
 * @template T
 */
export async function withWorkspaceLock(projectRoot, operation) {
  if (process.env[LOCK_ENV] === '1') return await operation()

  const lockDirectory = join(projectRoot, LOCK_DIRECTORY)
  mkdirSync(lockDirectory, { recursive: true })
  const lockPath = join(lockDirectory, LOCK_FILENAME)
  const deadline = Date.now() + LOCK_TIMEOUT_MS

  for (;;) {
    try {
      const descriptor = openSync(lockPath, 'wx')
      try {
        writeSync(descriptor, `${process.pid}\n${Date.now()}\n`)
      } finally {
        closeSync(descriptor)
      }
      break
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error
      if (lockIsStale(lockPath)) {
        rmSync(lockPath, { force: true })
        continue
      }
      if (Date.now() >= deadline) {
        throw new Error(`workspace lock timed out after ${LOCK_TIMEOUT_MS}ms: ${lockPath}`, {
          cause: error,
        })
      }
      await delay(LOCK_POLL_MS)
    }
  }

  const previousMarker = process.env[LOCK_ENV]
  process.env[LOCK_ENV] = '1'
  try {
    return await operation()
  } finally {
    if (previousMarker === undefined) delete process.env[LOCK_ENV]
    else process.env[LOCK_ENV] = previousMarker
    rmSync(lockPath, { force: true })
  }
}

/**
 * Checks whether an existing lock belongs to a dead process or is too old.
 * @param {string} lockPath - Absolute path to the lock file.
 * @returns {boolean} True when the lock may be reclaimed.
 */
function lockIsStale(lockPath) {
  try {
    const [pidText, createdAtText] = readFileSync(lockPath, 'utf8').trim().split(/\s+/)
    const pid = Number(pidText)
    const createdAt = Number(createdAtText)
    if (Number.isInteger(pid) && pid > 0 && Number.isFinite(createdAt)) {
      if (Date.now() - createdAt > LOCK_STALE_MS) return true
      return !isProcessAlive(pid)
    }
    return Date.now() - statSync(lockPath).mtimeMs > 5_000
  } catch {
    return false
  }
}

/**
 * Probes whether a process id is still alive on the current platform.
 * @param {number} pid - Process identifier to probe.
 * @returns {boolean} True when the process exists or access is denied.
 */
function isProcessAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}
