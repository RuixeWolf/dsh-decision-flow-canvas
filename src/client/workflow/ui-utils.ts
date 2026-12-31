import { localizedErrorText, zh, type ClientMessageKey } from '../i18n.js'
import { WorkflowClientError } from '../workflow-api.js'

export interface TranslateLike {
  (key: string, params?: Record<string, unknown>): string
}

/** Generates a bounded non-empty idempotency key for one user submission attempt. */
export function makeIdempotencyKey(prefix = 'dfc'): string {
  const cryptoLike = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  const uuid = typeof cryptoLike?.randomUUID === 'function' ? cryptoLike.randomUUID() : null
  if (uuid !== null) return `${prefix}-${uuid}`
  const random = Math.random().toString(36).slice(2)
  return `${prefix}-${Date.now().toString(36)}-${random}`
}

export interface ErrorInfo {
  readonly code: string
  readonly params: Readonly<Record<string, unknown>>
}

export function errorInfo(error: unknown): ErrorInfo {
  if (error instanceof WorkflowClientError) {
    return { code: error.code, params: error.details }
  }
  if (typeof error === 'object' && error !== null) {
    const record = error as { code?: unknown; details?: unknown }
    if (typeof record.code === 'string') {
      return {
        code: record.code,
        params:
          typeof record.details === 'object' && record.details !== null
            ? (record.details as Record<string, unknown>)
            : {},
      }
    }
  }
  return { code: 'decision-flow/host-error', params: {} }
}

/** Localizes a Remote/project error code with safe params through the slot translator. */
export function errorText(
  t: TranslateLike,
  error: ErrorInfo | string,
  params: Readonly<Record<string, unknown>> = {}
): string {
  const info = typeof error === 'string' ? { code: error, params } : error
  const text = localizedErrorText(info.code, info.params)
  const resolved: Record<string, string | number> = {}
  for (const [name, value] of Object.entries(text.params)) {
    if (typeof value === 'string' && Object.hasOwn(zh, value)) {
      resolved[name] = t(value)
    } else {
      resolved[name] = value
    }
  }
  return t(text.key, resolved)
}

export function localText(t: TranslateLike, key: ClientMessageKey): string {
  return t(key)
}

/** Formats an ISO timestamp into a deterministic short display value without altering meaning. */
export function formatTimestamp(value: string | null | undefined): string {
  if (typeof value !== 'string' || value.length === 0) return '—'
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return value
  const iso = parsed.toISOString()
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`
}

export function formatEpochMillis(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '—'
  return formatTimestamp(new Date(value).toISOString())
}
