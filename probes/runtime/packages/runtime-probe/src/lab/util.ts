/**
 * Shared helpers for the disposable runtime probe lab steps.
 *
 * Every helper is confined to the probe-owned directory under
 * `$DSH_HOME/probes/runtime-probe/`; none touches user projects or ordinary
 * Sessions.
 */
import { createHash } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'

/** Probe-owned state directory (`$DSH_HOME/probes/runtime-probe`). */
export function probeDir(): string {
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
  return join(home, 'probes', 'runtime-probe')
}

/** Probe-owned lab directory (`$DSH_HOME/probes/runtime-probe/lab`). */
export function labDir(): string {
  return join(probeDir(), 'lab')
}

/** Write one JSON lab record under the probe-owned lab directory. */
export function writeLab(name: string, value: unknown): string {
  const dir = labDir()
  mkdirSync(dir, { recursive: true })
  const target = join(dir, name)
  writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  return target
}

/** Read one JSON lab record; a missing or corrupt file returns undefined. */
export function readLab<T>(name: string): T | undefined {
  try {
    return JSON.parse(readFileSync(join(labDir(), name), 'utf8')) as T
  } catch {
    return undefined
  }
}

/** Get one optional Host service by key without assuming it is composed. */
export function svc<T>(ctx: Context, name: string): T | undefined {
  try {
    return (ctx as unknown as { get(key: string): unknown }).get(name) as T | undefined
  } catch {
    return undefined
  }
}

/** Delay helper. */
export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Compact error text for lab evidence (never includes credentials). */
export function errorText(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`.slice(0, 400)
  return String(error).slice(0, 400)
}

/** SHA-256 of a file, or null when the file does not exist / cannot be read. */
export function sha256File(path: string): string | null {
  try {
    return createHash('sha256').update(readFileSync(path)).digest('hex')
  } catch {
    return null
  }
}

/** SHA-256 of a string. */
export function sha256Text(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/** Replace machine-specific path prefixes with sanitized evidence labels. */
export function labelPath(value: unknown, workspacePath?: string): string {
  if (typeof value !== 'string') return '<missing>'
  const lower = value.toLowerCase()
  if (workspacePath !== undefined && lower.startsWith(workspacePath.toLowerCase())) {
    return `<workspace>${value.slice(workspacePath.length)}`
  }
  const probe = probeDir()
  if (lower.startsWith(probe.toLowerCase())) {
    return `DSH_HOME/probes/runtime-probe${value.slice(probe.length)}`
  }
  const home = homedir()
  if (lower.startsWith(home.toLowerCase())) return `$HOME${value.slice(home.length)}`
  return value
}

/** Case-insensitive normalized real path for comparisons; null when the path is absent. */
export function realPathOf(path: string): string | null {
  try {
    if (!existsSync(path)) return null
    return realpathSync.native(path).toLowerCase()
  } catch {
    return null
  }
}

/** Whether two existing paths resolve to the same real filesystem object. */
export function sameRealPath(a: string, b: string): boolean {
  const left = realPathOf(a)
  const right = realPathOf(b)
  return left !== null && right !== null && left === right
}

/** Whether a path or any of its ancestors inside the probe lab is a reparse point / link. */
export function linkInChain(path: string, stopAt: string): boolean {
  let cursor = path
  const stop = stopAt.toLowerCase()
  for (let i = 0; i < 32; i += 1) {
    try {
      if (lstatSync(cursor).isSymbolicLink()) return true
    } catch {
      // Missing component: not a link; callers separately check existence.
    }
    if (cursor.toLowerCase() === stop) return false
    const parent = join(cursor, '..')
    if (parent === cursor) return false
    cursor = parent
  }
  return true
}

/** New unique probe run stamp (digits only, safe for names). */
export function stamp(): string {
  return new Date()
    .toISOString()
    .replace(/[^0-9]/g, '')
    .slice(0, 17)
}

/** Extract plain text from an assistant/message event data. */
export function assistantTextOfEvent(event: { type?: string; data?: unknown }): string {
  const data = event.data as
    { message?: { content?: { type?: string; text?: string }[] } } | undefined
  const content = data?.message?.content
  if (!Array.isArray(content)) return ''
  return content
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text as string)
    .join(' ')
}
