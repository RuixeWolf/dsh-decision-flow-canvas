/**
 * Client-only native Session navigation (task 4.5).
 *
 * The only side effects are refreshing the host Session catalogue and calling
 * the official `uiWorkspace.openSession(id)` once the exact ID is present. It
 * never creates, renames or prompts a Session and never renders a custom or
 * embedded chat as a fallback.
 */

export interface SessionCatalogueSnapshotLike {
  readonly ids: readonly string[]
  readonly byId: Readonly<Record<string, unknown>>
}

/** Narrow structural view of the host `sessions` service. */
export interface SessionCatalogueLike {
  refresh(): Promise<void>
  listSnapshot(): SessionCatalogueSnapshotLike | undefined
}

/** Narrow structural view of the host `uiWorkspace` service. */
export interface UiWorkspaceNavigationLike {
  openSession(sessionId: string): void
}

export interface NativeNavigationDeps {
  readonly sessions?: SessionCatalogueLike | undefined
  readonly uiWorkspace?: UiWorkspaceNavigationLike | undefined
  readonly timeoutMs?: number
  readonly pollIntervalMs?: number
  readonly sleep?: (ms: number) => Promise<void>
  readonly now?: () => number
}

export type NativeJumpResult =
  | { readonly ok: true }
  | {
      readonly ok: false
      readonly reason: 'unavailable' | 'refresh_failed' | 'timeout' | 'open_failed'
    }

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

function isVisible(sessions: SessionCatalogueLike, sessionId: string): boolean {
  let snapshot: SessionCatalogueSnapshotLike | undefined
  try {
    snapshot = sessions.listSnapshot()
  } catch {
    return false
  }
  if (snapshot === undefined) return false
  if (Array.isArray(snapshot.ids) && snapshot.ids.includes(sessionId)) return true
  return (
    typeof snapshot.byId === 'object' &&
    snapshot.byId !== null &&
    Object.prototype.hasOwnProperty.call(snapshot.byId, sessionId)
  )
}

/**
 * Refreshes the Client Session catalogue, waits until the exact Session ID is
 * visible, then asks the host to open that same Session.
 */
export async function navigateToNativeSession(
  deps: NativeNavigationDeps,
  sessionId: string
): Promise<NativeJumpResult> {
  if (deps.sessions === undefined || deps.uiWorkspace === undefined) {
    return { ok: false, reason: 'unavailable' }
  }
  if (typeof sessionId !== 'string' || sessionId.length === 0) {
    return { ok: false, reason: 'unavailable' }
  }
  const sessions = deps.sessions
  const navigation = deps.uiWorkspace
  try {
    await sessions.refresh()
  } catch {
    return { ok: false, reason: 'refresh_failed' }
  }
  const timeoutMs =
    typeof deps.timeoutMs === 'number' && deps.timeoutMs >= 0 ? deps.timeoutMs : 5000
  const intervalMs =
    typeof deps.pollIntervalMs === 'number' && deps.pollIntervalMs > 0 ? deps.pollIntervalMs : 50
  const sleep = deps.sleep ?? defaultSleep
  const now = deps.now ?? (() => Date.now())
  const deadline = now() + timeoutMs
  if (!isVisible(sessions, sessionId)) {
    while (now() < deadline) {
      await sleep(intervalMs)
      if (isVisible(sessions, sessionId)) break
    }
  }
  if (!isVisible(sessions, sessionId)) {
    return { ok: false, reason: 'timeout' }
  }
  try {
    navigation.openSession(sessionId)
  } catch {
    return { ok: false, reason: 'open_failed' }
  }
  return { ok: true }
}
