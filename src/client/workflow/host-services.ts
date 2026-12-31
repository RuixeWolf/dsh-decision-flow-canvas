/**
 * Narrow structural views of the optional host Client services used by the
 * workbench (native navigation, Session catalogue refresh and the official
 * directory picker). Absent services fail closed with localized explanations.
 */
import type { SessionCatalogueLike, UiWorkspaceNavigationLike } from './native-jump.js'

export interface WorkbenchHostServices {
  readonly sessions?: SessionCatalogueLike | undefined
  readonly uiWorkspace?:
    (UiWorkspaceNavigationLike & { pickDirectory?(): Promise<string | null> }) | undefined
}
