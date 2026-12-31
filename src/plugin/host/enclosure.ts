/**
 * Closed-directory verification for node enclosures.
 *
 * The enclosure must exist below the authorized root, every path component
 * from the root to the enclosure must be a real directory (no symbolic link,
 * junction or other reparse point), and the canonical real path must stay
 * inside the canonical root. Missing directories, links and fallback paths
 * fail closed with a stable reason; no absolute path leaves the Host.
 */
import { lstatSync, realpathSync } from 'node:fs'
import { join } from 'node:path'

/** Closed verification result of an enclosure. */
export type EnclosureCheck =
  | { readonly ok: true; readonly realPath: string; readonly label: string }
  | {
      readonly ok: false
      readonly reason:
        'invalid-enclosure' | 'enclosure-missing' | 'enclosure-link' | 'enclosure-outside-root'
      readonly label: string | null
    }

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i

function isSafeSegment(segment: string): boolean {
  if (segment.length === 0 || segment.length > 100) return false
  if (segment === '.' || segment === '..') return false
  if (/[\\/:]/.test(segment)) return false
  if (segment.includes(String.fromCharCode(0))) return false
  if (/[\s.]$/.test(segment)) return false
  if (WINDOWS_RESERVED.test(segment)) return false
  return true
}

function samePath(left: string, right: string): boolean {
  const normalize = (value: string): string =>
    process.platform === 'win32' ? value.toLowerCase() : value
  return normalize(left) === normalize(right)
}

function isMissingError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

/**
 * Verifies that the relative enclosure below the authorized root is a real,
 * link-free directory that resolves inside the canonical root.
 * @param authorizedRoot - absolute path of the authorized workflow root.
 * @param segments - relative path segments of the node enclosure below the root.
 * @returns the canonical enclosure path and a relative label, or a closed reason.
 */
export function verifyEnclosure(
  authorizedRoot: string,
  segments: readonly string[]
): EnclosureCheck {
  if (segments.length === 0 || segments.length > 16) {
    return { ok: false, reason: 'invalid-enclosure', label: null }
  }
  if (!segments.every(isSafeSegment)) {
    return { ok: false, reason: 'invalid-enclosure', label: null }
  }
  const label = segments.join('/')
  let realRoot: string
  try {
    const rootStat = lstatSync(authorizedRoot)
    if (rootStat.isSymbolicLink()) return { ok: false, reason: 'enclosure-link', label: null }
    if (!rootStat.isDirectory()) return { ok: false, reason: 'enclosure-missing', label: null }
    realRoot = realpathSync(authorizedRoot)
  } catch (error) {
    if (isMissingError(error)) return { ok: false, reason: 'enclosure-missing', label: null }
    return { ok: false, reason: 'enclosure-outside-root', label: null }
  }
  let current = realRoot
  for (const segment of segments) {
    const next = join(current, segment)
    let stat: ReturnType<typeof lstatSync>
    try {
      stat = lstatSync(next)
    } catch (error) {
      if (isMissingError(error)) return { ok: false, reason: 'enclosure-missing', label }
      return { ok: false, reason: 'enclosure-missing', label }
    }
    if (stat.isSymbolicLink()) return { ok: false, reason: 'enclosure-link', label }
    if (!stat.isDirectory()) return { ok: false, reason: 'enclosure-missing', label }
    let realNext: string
    try {
      realNext = realpathSync(next)
    } catch {
      return { ok: false, reason: 'enclosure-link', label }
    }
    if (!samePath(realNext, join(current, segment))) {
      return { ok: false, reason: 'enclosure-link', label }
    }
    current = realNext
  }
  const realRootWithSep =
    realRoot.endsWith('\\') || realRoot.endsWith('/')
      ? realRoot
      : `${realRoot}${process.platform === 'win32' ? '\\' : '/'}`
  const lowerRoot = process.platform === 'win32' ? realRootWithSep.toLowerCase() : realRootWithSep
  const lowerCurrent = process.platform === 'win32' ? current.toLowerCase() : current
  if (!lowerCurrent.startsWith(lowerRoot) || samePath(current, realRoot)) {
    return { ok: false, reason: 'enclosure-outside-root', label }
  }
  return { ok: true, realPath: current, label }
}
