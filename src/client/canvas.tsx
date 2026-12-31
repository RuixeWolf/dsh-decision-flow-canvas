/**
 * Empty React Flow compatibility canvas of the foundation shell.
 *
 * The canvas verifies that the pinned `@xyflow/react@13.1.0` renderer mounts
 * with the host-provided React instance, that viewport controls work and that
 * renderer styles follow the module lifecycle. It intentionally carries no
 * workflow nodes or edges, disables dragging, connecting and selection, and
 * installs no connect handler, so no business relationship can be created.
 *
 * A missing renderer style (`meta().stylesheets` not installed by the host
 * renderer) or a failed renderer mount is reported as an explicit localized
 * unavailable state instead of a blank success.
 */
import * as React from 'react'
import {
  Background,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  type AriaLabelConfig,
  type Edge,
  type Node,
} from '@xyflow/react'
import { FOUNDATION_PLUGIN_ID, FOUNDATION_STYLE_KEYS } from '../shared/remote/types.js'

/** Minimal translate signature matching the slot-injected `t` function. */
export interface CanvasTranslate {
  (key: string, params?: Record<string, unknown>): string
}

/** Controlled node set: always empty in the foundation canvas. */
export const EMPTY_NODES: readonly Node[] = Object.freeze([])
/** Controlled edge set: always empty in the foundation canvas. */
export const EMPTY_EDGES: readonly Edge[] = Object.freeze([])

/** Builds the localized accessible labels passed to the React Flow renderer. */
export function buildAriaLabelConfig(t: CanvasTranslate): Partial<AriaLabelConfig> {
  return {
    'node.a11yDescription.default': t('nodeDescription'),
    'edge.a11yDescription.default': t('edgeDescription'),
    'controls.ariaLabel': t('controlsAria'),
    'controls.zoomIn.ariaLabel': t('zoomIn'),
    'controls.zoomOut.ariaLabel': t('zoomOut'),
    'controls.fitView.ariaLabel': t('fitView'),
  }
}

/**
 * Checks which renderer/product stylesheets from `meta().stylesheets` are
 * currently installed by the host renderer in this document.
 * @param doc - document to inspect; defaults to the current browser document.
 * @returns style keys that are absent or empty.
 */
export function missingRendererStyles(
  doc: Document | undefined = typeof document === 'undefined' ? undefined : document
): readonly string[] {
  if (doc === undefined) return [...FOUNDATION_STYLE_KEYS]
  const missing: string[] = []
  for (const key of FOUNDATION_STYLE_KEYS) {
    const selector = `style[data-plugin="${FOUNDATION_PLUGIN_ID}"][data-path="${key}"]`
    let node: Element | null
    try {
      node = doc.querySelector(selector)
    } catch {
      node = null
    }
    if (node === null || (node.textContent ?? '').trim().length === 0) missing.push(key)
  }
  return missing
}

interface CanvasErrorBoundaryProps {
  readonly children?: React.ReactNode
  readonly onError: () => void
}

interface CanvasErrorBoundaryState {
  readonly failed: boolean
}

/** Catches renderer render/lifecycle failures and reports them to the canvas. */
class CanvasErrorBoundary extends React.Component<
  CanvasErrorBoundaryProps,
  CanvasErrorBoundaryState
> {
  override state: CanvasErrorBoundaryState = { failed: false }

  static getDerivedStateFromError(): CanvasErrorBoundaryState {
    return { failed: true }
  }

  override componentDidCatch(): void {
    this.props.onError()
  }

  override render(): React.ReactNode {
    return this.state.failed ? null : (this.props.children ?? null)
  }
}

/** Props of the compatibility canvas. */
export interface FoundationCanvasProps {
  readonly t: CanvasTranslate
  readonly colorScheme?: 'light' | 'dark'
}

/**
 * Renders the empty, non-editable compatibility canvas inside a scoped container.
 * Missing injected styles or a failed renderer mount surface a localized alert.
 * @param props - translator and resolved host color scheme.
 * @returns the React element of the canvas.
 */
export function FoundationCanvas({
  t,
  colorScheme = 'light',
}: FoundationCanvasProps): React.ReactElement {
  const containerRef = React.useRef<HTMLDivElement | null>(null)
  const [missingStyles, setMissingStyles] = React.useState<readonly string[]>(() =>
    missingRendererStyles()
  )
  const [mountFailed, setMountFailed] = React.useState(false)

  React.useEffect(() => {
    const check = (): void => {
      setMissingStyles(missingRendererStyles())
    }
    check()
    if (typeof MutationObserver === 'undefined' || typeof document === 'undefined') {
      return undefined
    }
    const observer = new MutationObserver(check)
    observer.observe(document.head, { childList: true, subtree: true, characterData: true })
    return () => {
      observer.disconnect()
    }
  }, [])

  React.useEffect(() => {
    if (missingStyles.length > 0 || mountFailed) return
    const node = containerRef.current
    if (node === null) return
    if (node.querySelector('.react-flow') === null) setMountFailed(true)
  }, [missingStyles, mountFailed])

  const unavailable = missingStyles.length > 0 || mountFailed
  if (unavailable) {
    return (
      <div
        className="dfc-canvas dfc-canvas-unavailable"
        data-testid="dfc-canvas-unavailable"
        data-dfc-renderer-state="unavailable"
        role="alert"
      >
        <p className="dfc-error">{t('rendererUnavailable')}</p>
        <p className="dfc-muted">
          {missingStyles.length > 0
            ? `${t('rendererMissingStyles')}: ${missingStyles.join(', ')}`
            : t('rendererMountFailed')}
        </p>
      </div>
    )
  }

  return (
    <div
      ref={containerRef}
      className="dfc-canvas"
      data-testid="dfc-canvas"
      data-dfc-color-scheme={colorScheme}
      role="group"
      aria-label={t('canvasAria')}
    >
      <CanvasErrorBoundary onError={() => setMountFailed(true)}>
        <ReactFlowProvider>
          <ReactFlow
            nodes={EMPTY_NODES as Node[]}
            edges={EMPTY_EDGES as Edge[]}
            nodesDraggable={false}
            nodesConnectable={false}
            nodesFocusable={false}
            edgesFocusable={false}
            edgesReconnectable={false}
            elementsSelectable={false}
            connectOnClick={false}
            panOnDrag
            zoomOnScroll
            zoomOnPinch
            zoomOnDoubleClick={false}
            preventScrolling={false}
            fitView
            forceColorMode={colorScheme}
            ariaLabelConfig={buildAriaLabelConfig(t)}
          >
            <Background />
            <Controls
              showInteractive={false}
              showZoom
              showFitView
              position="bottom-right"
              aria-label={t('controlsAria')}
            />
          </ReactFlow>
        </ReactFlowProvider>
      </CanvasErrorBoundary>
    </div>
  )
}
