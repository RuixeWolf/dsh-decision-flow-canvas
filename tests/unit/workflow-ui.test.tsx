// @vitest-environment jsdom
import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { translateClient, type ClientMessageKey } from '../../src/client/i18n.js'
import type { WorkflowClientApi } from '../../src/client/workflow-api.js'
import { WorkflowClientError } from '../../src/client/workflow-api.js'
import { WorkflowBoard } from '../../src/client/workflow/board.js'
import type {
  SessionCatalogueLike,
  UiWorkspaceNavigationLike,
} from '../../src/client/workflow/native-jump.js'
import { NodeDetail } from '../../src/client/workflow/node-detail.js'
import { RootCreate } from '../../src/client/workflow/root-create.js'
import { WorkflowListView, WorkflowPanel } from '../../src/client/workflow/workbench.js'
import { WorkflowCreate } from '../../src/client/workflow/workflow-create.js'
import { WorkflowView } from '../../src/client/workflow/workflow-view.js'
import type {
  BoardProjectionDto,
  NodeDetailDto,
  NodeSessionDto,
  RootStateDto,
  WorkflowListItemDto,
  WorkspaceOptionDto,
} from '../../src/shared/remote/workflow.js'

const flowState = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))

vi.mock('@xyflow/react', async () => {
  const ReactModule = await import('react')
  return {
    ReactFlowProvider: ({ children }: { children?: React.ReactNode }) =>
      ReactModule.createElement('div', { 'data-testid': 'stub-provider' }, children),
    ReactFlow: (props: Record<string, unknown>) => {
      flowState.current = props
      const nodes = (Array.isArray(props.nodes) ? props.nodes : []) as {
        id: string
        type: string
        data: Record<string, unknown>
        selected?: boolean
      }[]
      const edges = (Array.isArray(props.edges) ? props.edges : []) as {
        id: string
        source: string
        target: string
        className?: string
        label?: string
        style?: Record<string, unknown>
      }[]
      const nodeTypes = (props.nodeTypes ?? {}) as Record<
        string,
        (nodeProps: Record<string, unknown>) => React.ReactNode
      >
      return ReactModule.createElement(
        'div',
        { className: 'react-flow', 'data-testid': 'stub-flow' },
        nodes.map((node) => {
          const Component = nodeTypes[node.type]
          return ReactModule.createElement(
            'div',
            { key: node.id, 'data-stub-node': node.id },
            Component
              ? Component({
                  id: node.id,
                  data: node.data,
                  selected: node.selected === true,
                  type: node.type,
                })
              : null
          )
        }),
        edges.map((edge) =>
          ReactModule.createElement('div', {
            key: edge.id,
            'data-testid': `stub-edge-${edge.id}`,
            'data-source': edge.source,
            'data-target': edge.target,
            'data-class': edge.className ?? '',
            'data-label': edge.label ?? '',
            'data-dash': JSON.stringify(edge.style?.strokeDasharray ?? null),
          })
        ),
        props.children as React.ReactNode
      )
    },
    Background: () => null,
    Controls: (props: Record<string, unknown>) =>
      ReactModule.createElement('div', {
        'data-testid': 'stub-controls',
        'aria-label': String(props['aria-label'] ?? ''),
      }),
  }
})

function translator(locale: 'zh' | 'en' = 'en') {
  return (key: string, params?: Record<string, unknown>): string =>
    translateClient(locale, key as ClientMessageKey, params as Record<string, string | number>)
}

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  flowState.current = null
})

afterEach(async () => {
  await act(async () => {
    root.unmount()
  })
  container.remove()
  vi.useRealTimers()
})

async function render(element: React.ReactElement): Promise<void> {
  await act(async () => {
    root.render(element)
    await Promise.resolve()
  })
}

async function flush(times = 3): Promise<void> {
  for (let index = 0; index < times; index += 1) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

async function wait(ms: number): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, ms)
    })
  })
}

function byTestId<T extends Element = HTMLElement>(id: string): T {
  const found = container.querySelector<T>(`[data-testid="${id}"]`)
  if (found === null) throw new Error(`missing test id ${id}`)
  return found
}

function queryTestId<T extends Element = HTMLElement>(id: string): T | null {
  return container.querySelector<T>(`[data-testid="${id}"]`)
}

function setValue(
  element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: string
): void {
  const prototype =
    element instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set
  if (setter === undefined) throw new Error('missing value setter')
  setter.call(element, value)
  element.dispatchEvent(
    new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })
  )
}

async function click(element: Element | null): Promise<void> {
  if (element === null) throw new Error('missing click target')
  await act(async () => {
    ;(element as HTMLElement).click()
    await Promise.resolve()
  })
}

async function typeInto(id: string, value: string): Promise<void> {
  const element = byTestId<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(id)
  await act(async () => {
    setValue(element, value)
    await Promise.resolve()
  })
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const WORKSPACES: readonly WorkspaceOptionDto[] = [
  { workspaceId: 'ws-a', title: 'Alpha Workspace', mainDirectory: 'C:\\work\\alpha' },
  { workspaceId: 'ws-b', title: 'Beta Workspace', mainDirectory: 'C:\\work\\beta' },
]

const ITEMS: readonly WorkflowListItemDto[] = [
  {
    workflowId: '00000000-0000-4000-8000-000000000001',
    workspaceId: 'ws-a',
    title: 'validationTitle',
    lifecycle: 'active',
    modifiedAt: '2026-12-30T10:00:00.000Z',
    lastOpenedAt: null,
    updatedAt: '2026-12-30T10:00:00.000Z',
  },
  {
    workflowId: '00000000-0000-4000-8000-000000000002',
    workspaceId: 'ws-b',
    title: 'Beta workflow',
    lifecycle: 'completed',
    modifiedAt: '2026-12-29T10:00:00.000Z',
    lastOpenedAt: '2026-12-29T11:00:00.000Z',
    updatedAt: '2026-12-29T10:00:00.000Z',
  },
  {
    workflowId: '00000000-0000-4000-8000-000000000003',
    workspaceId: 'ws-a',
    title: 'Alpha second',
    lifecycle: 'active',
    modifiedAt: '2026-12-31T10:00:00.000Z',
    lastOpenedAt: null,
    updatedAt: '2026-12-31T10:00:00.000Z',
  },
]

function fakeApi(overrides: Partial<WorkflowClientApi> = {}): WorkflowClientApi {
  const defaults: WorkflowClientApi = {
    workspaceOptions: vi.fn(async () => ({ options: WORKSPACES })),
    registerWorkspaceFolder: vi.fn(async () => {
      throw new WorkflowClientError('decision-flow/workspace-not-empty')
    }),
    listWorkflows: vi.fn(async () => ({ workflows: ITEMS })),
    openWorkflow: vi.fn(async () => {
      throw new WorkflowClientError('decision-flow/workflow-not-found', { workflowId: 'x' })
    }),
    beginWorkflowCreation: vi.fn(async () => {
      throw new WorkflowClientError('decision-flow/host-error')
    }),
    confirmWorkflowCreation: vi.fn(async () => {
      throw new WorkflowClientError('decision-flow/host-error')
    }),
    createRoot: vi.fn(async () => {
      throw new WorkflowClientError('decision-flow/host-error')
    }),
    retryRoot: vi.fn(async () => {
      throw new WorkflowClientError('decision-flow/host-error')
    }),
    reconcileRoot: vi.fn(async () => {
      throw new WorkflowClientError('decision-flow/host-error')
    }),
    listRootCandidates: vi.fn(async () => ({ candidates: [] })),
    adoptRootCandidate: vi.fn(async () => {
      throw new WorkflowClientError('decision-flow/host-error')
    }),
    getSessionStatuses: vi.fn(async () => ({ statuses: [] })),
    getNodeDetail: vi.fn(async () => {
      throw new WorkflowClientError('decision-flow/node-not-found', { nodeId: 'x' })
    }),
  }
  return { ...defaults, ...overrides }
}

describe('workflow list UI', () => {
  it('groups across workspaces, filters/sorts, preserves user content verbatim and supports keyboard buttons', async () => {
    const listing = deferred<{ workflows: readonly WorkflowListItemDto[] }>()
    const api = fakeApi({ listWorkflows: vi.fn(() => listing.promise) })
    const onOpen = vi.fn()
    const onCreate = vi.fn()
    await render(
      <WorkflowListView
        t={translator('en')}
        api={api}
        workspaceOptions={WORKSPACES}
        workspaceError={null}
        onRetryWorkspaces={vi.fn()}
        onOpen={onOpen}
        onCreate={onCreate}
      />
    )
    expect(byTestId('dfc-workflows-loading')).toBeDefined()
    await act(async () => {
      listing.resolve({ workflows: ITEMS })
      await Promise.resolve()
    })
    await flush()
    expect(byTestId('dfc-workspace-group-ws-a')).toBeDefined()
    expect(byTestId('dfc-workspace-group-ws-b')).toBeDefined()
    expect(container.textContent).toContain('Alpha Workspace')
    expect(container.textContent).toContain('Beta Workspace')
    // A workflow title equal to a dictionary key is user content and must not be translated.
    const first = byTestId('dfc-workflow-item-00000000-0000-4000-8000-000000000001')
    expect(first.textContent).toContain('validationTitle')
    expect(first.textContent).not.toContain('The name is required')
    expect(first.tagName).toBe('BUTTON')
    // Default sort is modified-desc within groups.
    const alphaGroup = byTestId('dfc-workspace-group-ws-a')
    const alphaButtons = [...alphaGroup.querySelectorAll('button')].map((button) =>
      button.getAttribute('data-testid')
    )
    expect(alphaButtons).toEqual([
      'dfc-workflow-item-00000000-0000-4000-8000-000000000003',
      'dfc-workflow-item-00000000-0000-4000-8000-000000000001',
    ])
    // Search narrows across all workspaces and shows a no-match state with clear.
    await typeInto('dfc-workflow-search', 'beta')
    expect(queryTestId('dfc-workspace-group-ws-a')).toBeNull()
    expect(byTestId('dfc-workspace-group-ws-b')).toBeDefined()
    await typeInto('dfc-workflow-search', 'zzz-nothing')
    expect(byTestId('dfc-workflows-no-match')).toBeDefined()
    await click(byTestId('dfc-list-clear-filters'))
    expect(byTestId('dfc-workspace-group-ws-a')).toBeDefined()
    // Lifecycle and workspace filters combine.
    await typeInto('dfc-lifecycle-filter', 'completed')
    expect(queryTestId('dfc-workspace-group-ws-a')).toBeNull()
    expect(byTestId('dfc-workspace-group-ws-b')).toBeDefined()
    await typeInto('dfc-lifecycle-filter', '')
    await typeInto('dfc-workspace-filter', 'ws-a')
    expect(queryTestId('dfc-workspace-group-ws-b')).toBeNull()
    await click(byTestId('dfc-list-clear-filters'))
    await typeInto('dfc-workflow-sort', 'titleAsc')
    const ordered = [...container.querySelectorAll('[data-testid^="dfc-workflow-item-"]')].map(
      (item) => item.getAttribute('data-testid')
    )
    expect(ordered).toEqual([
      'dfc-workflow-item-00000000-0000-4000-8000-000000000003',
      'dfc-workflow-item-00000000-0000-4000-8000-000000000001',
      'dfc-workflow-item-00000000-0000-4000-8000-000000000002',
    ])
    await click(byTestId('dfc-workflow-item-00000000-0000-4000-8000-000000000002'))
    expect(onOpen).toHaveBeenCalledWith(ITEMS[1])
    await click(byTestId('dfc-open-create'))
    expect(onCreate).toHaveBeenCalledTimes(1)
  })

  it('distinguishes empty from load failure and retries a failed load', async () => {
    const listWorkflows = vi
      .fn<WorkflowClientApi['listWorkflows']>()
      .mockRejectedValueOnce(
        new WorkflowClientError('decision-flow/storage-error', { reason: 'database_corrupt' })
      )
      .mockResolvedValueOnce({ workflows: [] })
    const onCreate = vi.fn()
    await render(
      <WorkflowListView
        t={translator('en')}
        api={fakeApi({ listWorkflows })}
        workspaceOptions={WORKSPACES}
        workspaceError={null}
        onRetryWorkspaces={vi.fn()}
        onOpen={vi.fn()}
        onCreate={onCreate}
      />
    )
    await flush()
    const errorBox = byTestId('dfc-workflows-error')
    expect(errorBox.textContent).toContain('Failed to load workflows')
    expect(errorBox.textContent).toContain('Storage operation failed')
    expect(queryTestId('dfc-workflows-empty')).toBeNull()
    await click(byTestId('dfc-workflows-retry'))
    await flush()
    expect(byTestId('dfc-workflows-empty')).toBeDefined()
    expect(byTestId('dfc-workflows-empty').textContent).toContain('No workflows yet')
    await click(byTestId('dfc-empty-create'))
    expect(onCreate).toHaveBeenCalledTimes(1)
    expect(listWorkflows).toHaveBeenCalledTimes(2)
  })

  it('shows a workspace option error with an explicit retry action', async () => {
    const onRetry = vi.fn()
    await render(
      <WorkflowListView
        t={translator('en')}
        api={fakeApi({ listWorkflows: async () => ({ workflows: [] }) })}
        workspaceOptions={[]}
        workspaceError={{ code: 'decision-flow/host-unavailable', params: {} }}
        onRetryWorkspaces={onRetry}
        onOpen={vi.fn()}
        onCreate={vi.fn()}
      />
    )
    await flush()
    expect(byTestId('dfc-workspace-options-error').textContent).toContain(
      'host service is unavailable'
    )
    await click(byTestId('dfc-workspace-options-error').querySelector('button'))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })
})

const PLAN = {
  workflowId: '00000000-0000-4000-8000-0000000000aa',
  token: '00000000-0000-4000-8000-0000000000bb',
  workspaceId: 'ws-a',
  workspaceTitle: 'Alpha Workspace',
  workRoot: 'C:\\work\\alpha\\.decision-flow\\workflows\\00000000-0000-4000-8000-0000000000aa',
  title: 'Architecture review',
  description: 'Pick one',
  implementationMode: 'manual' as const,
  acceptanceMode: 'automatic' as const,
  stages: ['Discovery', 'Decision'],
}

describe('workflow creation UI', () => {
  it('validates metadata, previews the exact work root, cancels without writes and confirms idempotently', async () => {
    const confirmDeferred = deferred<{
      workflowId: string
      workspaceId: string
      workRoot: string
      title: string
      alreadyExisted: boolean
    }>()
    const beginWorkflowCreation = vi.fn<WorkflowClientApi['beginWorkflowCreation']>(
      async () => PLAN
    )
    const confirmWorkflowCreation = vi.fn<WorkflowClientApi['confirmWorkflowCreation']>(
      () => confirmDeferred.promise
    )
    const onCreated = vi.fn()
    const onCancel = vi.fn()
    const api = fakeApi({ beginWorkflowCreation, confirmWorkflowCreation })
    await render(
      <WorkflowCreate
        t={translator('en')}
        api={api}
        workspaceOptions={WORKSPACES}
        onWorkspaceRegistered={vi.fn()}
        onCreated={onCreated}
        onCancel={onCancel}
      />
    )
    // Missing workspace is rejected locally before calling the server.
    await click(byTestId('dfc-preview-create'))
    expect(byTestId('dfc-create-local-error').textContent).toContain('Choose a Workspace')
    expect(beginWorkflowCreation).not.toHaveBeenCalled()
    await typeInto('dfc-workspace-select', 'ws-a')
    // Missing title rejected.
    await click(byTestId('dfc-preview-create'))
    expect(byTestId('dfc-create-local-error').textContent).toContain('name is required')
    await typeInto('dfc-create-title', 'Architecture review')
    await typeInto('dfc-create-description', 'Pick one')
    await typeInto('dfc-create-acceptance-mode', 'automatic')
    await click(byTestId('dfc-add-stage'))
    await typeInto('dfc-stage-input-0', 'Discovery')
    await click(byTestId('dfc-add-stage'))
    await typeInto('dfc-stage-input-1', ' discovery ')
    await click(byTestId('dfc-preview-create'))
    expect(byTestId('dfc-create-local-error').textContent).toContain('distinct')
    expect(beginWorkflowCreation).not.toHaveBeenCalled()
    await typeInto('dfc-stage-input-1', 'Decision')
    // Reorder and remove controls update the ordered stages while keeping the payload editable.
    const upButtons = [...container.querySelectorAll('button')].filter((button) =>
      (button.getAttribute('aria-label') ?? '').startsWith('Move stage')
    )
    await click(upButtons[2] ?? null)
    expect(byTestId<HTMLInputElement>('dfc-stage-input-0').value).toBe('Decision')
    expect(byTestId<HTMLInputElement>('dfc-stage-input-1').value).toBe('Discovery')
    await click(upButtons[1] ?? null)
    expect(byTestId<HTMLInputElement>('dfc-stage-input-0').value).toBe('Discovery')
    await click(byTestId('dfc-add-stage'))
    await typeInto('dfc-stage-input-2', 'Temporary')
    const removeButtons = [...container.querySelectorAll('button')].filter((button) =>
      (button.getAttribute('aria-label') ?? '').startsWith('Remove stage')
    )
    await click(removeButtons[2] ?? null)
    expect(container.querySelector('[data-testid="dfc-stage-input-2"]')).toBeNull()
    await click(byTestId('dfc-preview-create'))
    await flush()
    expect(beginWorkflowCreation).toHaveBeenCalledTimes(1)
    const firstPayload = beginWorkflowCreation.mock.calls[0]?.[0] as unknown as {
      idempotencyKey: string
      workspaceId: string
      title: string
      description: string
      implementationMode: string
      acceptanceMode: string
      stages: string[]
    }
    expect(firstPayload).toMatchObject({
      workspaceId: 'ws-a',
      title: 'Architecture review',
      description: 'Pick one',
      implementationMode: 'manual',
      acceptanceMode: 'automatic',
      stages: ['Discovery', 'Decision'],
    })
    expect(firstPayload.idempotencyKey.length).toBeGreaterThan(0)
    expect(byTestId('dfc-planned-work-root').textContent).toBe(PLAN.workRoot)
    expect(byTestId('dfc-create-confirm').textContent).toContain('Architecture review')
    // Going back to the form does not confirm or write anything.
    await click(byTestId('dfc-back-to-form'))
    expect(confirmWorkflowCreation).not.toHaveBeenCalled()
    expect(onCreated).not.toHaveBeenCalled()
    // Returning to confirm with unchanged fields reuses the same idempotency key.
    await click(byTestId('dfc-preview-create'))
    await flush()
    expect(
      (beginWorkflowCreation.mock.calls[1]?.[0] as unknown as { idempotencyKey: string })
        .idempotencyKey
    ).toBe(firstPayload.idempotencyKey)
    // Confirm is disabled while pending, preventing duplicate submissions.
    await click(byTestId('dfc-confirm-create'))
    const confirmButton = byTestId<HTMLButtonElement>('dfc-confirm-create')
    expect(confirmButton.disabled).toBe(true)
    expect(confirmButton.textContent).toContain('Creating workflow')
    await click(confirmButton)
    expect(confirmWorkflowCreation).toHaveBeenCalledTimes(1)
    expect(confirmWorkflowCreation).toHaveBeenCalledWith({ token: PLAN.token })
    await act(async () => {
      confirmDeferred.resolve({
        workflowId: PLAN.workflowId,
        workspaceId: PLAN.workspaceId,
        workRoot: PLAN.workRoot,
        title: PLAN.title,
        alreadyExisted: false,
      })
      await Promise.resolve()
    })
    expect(onCreated).toHaveBeenCalledWith({
      workflowId: PLAN.workflowId,
      workspaceId: PLAN.workspaceId,
      workRoot: PLAN.workRoot,
      title: PLAN.title,
      alreadyExisted: false,
    })
  })

  it('rotates the creation idempotency key when the workspace or dedicated location changes', async () => {
    const beginWorkflowCreation = vi.fn<WorkflowClientApi['beginWorkflowCreation']>(
      async () => PLAN
    )
    const registerWorkspaceFolder = vi.fn<WorkflowClientApi['registerWorkspaceFolder']>(
      async () => ({
        workspaceId: 'ws-new',
        title: null,
        mainDirectory: '/tmp/empty-folder',
        created: true,
      })
    )
    const api = fakeApi({ beginWorkflowCreation, registerWorkspaceFolder })
    await render(
      <WorkflowCreate
        t={translator('en')}
        api={api}
        workspaceOptions={WORKSPACES}
        pickDirectory={async () => '/tmp/empty-folder'}
        onWorkspaceRegistered={vi.fn()}
        onCreated={vi.fn()}
        onCancel={vi.fn()}
      />
    )
    await typeInto('dfc-create-title', 'Key rotation')
    await typeInto('dfc-workspace-select', 'ws-a')
    await click(byTestId('dfc-preview-create'))
    await flush()
    await click(byTestId('dfc-back-to-form'))
    await typeInto('dfc-workspace-select', 'ws-b')
    await click(byTestId('dfc-preview-create'))
    await flush()
    await click(byTestId('dfc-back-to-form'))
    const radios = container.querySelectorAll<HTMLInputElement>('input[name="dfc-location-mode"]')
    await click(radios[1] ?? null)
    await click(byTestId('dfc-pick-folder'))
    await flush()
    await click(byTestId('dfc-preview-create'))
    await flush()
    const calls = beginWorkflowCreation.mock.calls.map(
      (call) => call[0] as unknown as { idempotencyKey: string; workspaceId: string }
    )
    expect(calls.map((call) => call.workspaceId)).toEqual(['ws-a', 'ws-b', 'ws-new'])
    expect(new Set(calls.map((call) => call.idempotencyKey)).size).toBe(3)
  })

  it('registers a dedicated empty folder through the official picker and retries confirm with the same token', async () => {
    const pickDirectory = vi.fn<() => Promise<string | null>>(async () => '/tmp/empty-folder')
    const registerWorkspaceFolder = vi.fn<WorkflowClientApi['registerWorkspaceFolder']>(
      async () => ({
        workspaceId: 'ws-new',
        title: null,
        mainDirectory: '/tmp/empty-folder',
        created: true,
      })
    )
    const onWorkspaceRegistered = vi.fn()
    const beginWorkflowCreation = vi.fn<WorkflowClientApi['beginWorkflowCreation']>(
      async (request) => ({
        ...PLAN,
        workspaceId: request.workspaceId,
        workspaceTitle: null,
      })
    )
    const confirmWorkflowCreation = vi
      .fn<WorkflowClientApi['confirmWorkflowCreation']>()
      .mockRejectedValueOnce(
        new WorkflowClientError('decision-flow/storage-error', { reason: 'database_corrupt' })
      )
      .mockResolvedValueOnce({
        workflowId: PLAN.workflowId,
        workspaceId: 'ws-new',
        workRoot: '/tmp/empty-folder/.decision-flow/workflows/x',
        title: 'Dedicated',
        alreadyExisted: false,
      })
    const api = fakeApi({ beginWorkflowCreation, confirmWorkflowCreation, registerWorkspaceFolder })
    const onCreated = vi.fn()
    await render(
      <WorkflowCreate
        t={translator('en')}
        api={api}
        workspaceOptions={WORKSPACES}
        pickDirectory={pickDirectory}
        onWorkspaceRegistered={onWorkspaceRegistered}
        onCreated={onCreated}
        onCancel={vi.fn()}
      />
    )
    // Switch to dedicated folder mode and pick an empty folder.
    const radios = container.querySelectorAll<HTMLInputElement>('input[name="dfc-location-mode"]')
    await click(radios[1] ?? null)
    await click(byTestId('dfc-pick-folder'))
    await flush()
    expect(pickDirectory).toHaveBeenCalledTimes(1)
    expect(registerWorkspaceFolder).toHaveBeenCalledWith({
      directory: '/tmp/empty-folder',
      title: null,
    })
    expect(onWorkspaceRegistered).toHaveBeenCalledWith({
      workspaceId: 'ws-new',
      title: null,
      mainDirectory: '/tmp/empty-folder',
    })
    await typeInto('dfc-create-title', 'Dedicated')
    await click(byTestId('dfc-preview-create'))
    await flush()
    expect(beginWorkflowCreation).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: 'ws-new', title: 'Dedicated' })
    )
    await click(byTestId('dfc-confirm-create'))
    await flush()
    expect(byTestId('dfc-create-error').textContent).toContain('Storage operation failed')
    // Retry with the same token and idempotency semantics; no new begin/preview call.
    await click(byTestId('dfc-confirm-create'))
    await flush()
    expect(confirmWorkflowCreation).toHaveBeenCalledTimes(2)
    expect(confirmWorkflowCreation.mock.calls[1]?.[0]).toEqual({ token: PLAN.token })
    expect(beginWorkflowCreation).toHaveBeenCalledTimes(1)
    expect(onCreated).toHaveBeenCalledTimes(1)
  })

  it('explains when the host directory picker is unavailable', async () => {
    await render(
      <WorkflowCreate
        t={translator('en')}
        api={fakeApi()}
        workspaceOptions={[]}
        onWorkspaceRegistered={vi.fn()}
        onCreated={vi.fn()}
        onCancel={vi.fn()}
      />
    )
    const radios = container.querySelectorAll<HTMLInputElement>('input[name="dfc-location-mode"]')
    await click(radios[1] ?? null)
    expect(byTestId('dfc-no-workspaces').textContent).toContain('No registered Workspace')
    await click(byTestId('dfc-pick-folder'))
    expect(byTestId('dfc-create-local-error').textContent).toContain(
      'directory picker is unavailable'
    )
  })
})

function rootState(overrides: Partial<RootStateDto> = {}): RootStateDto {
  return {
    root: {
      nodeId: '00000000-0000-4000-8000-0000000000c1',
      title: 'Root node',
      goal: 'Design',
      constraints: [],
      stageId: null,
      phase: 'draft',
      health: 'ok',
      nativeSessionId: 'session-real-1',
    },
    operation: {
      operationId: '00000000-0000-4000-8000-0000000000d1',
      state: 'succeeded',
      lastErrorCode: null,
      lastErrorParams: {},
      stage: 'finalize',
      nativeRefKnown: true,
    },
    recovery: { inProgress: false, retry: 'none', resumeKnownSession: false, adoptable: false },
    ready: true,
    ...overrides,
  }
}

function rootProps(
  api: WorkflowClientApi,
  extra: Partial<React.ComponentProps<typeof RootCreate>> = {}
) {
  return {
    t: translator('en'),
    api,
    workflowId: '00000000-0000-4000-8000-000000000001',
    workspaceId: 'ws-a',
    stages: [],
    rootState: null,
    onStateChange: vi.fn(),
    onRootReady: vi.fn(),
    ...extra,
  }
}

describe('root creation and recovery UI', () => {
  it('prevents double submit, shows real provisioning progress and reloads only after the root is draft', async () => {
    const pending = deferred<RootStateDto>()
    const createRoot = vi.fn<WorkflowClientApi['createRoot']>(() => pending.promise)
    const onRootReady = vi.fn()
    const onStateChange = vi.fn()
    const api = fakeApi({ createRoot })
    await render(<RootCreate {...rootProps(api, { onRootReady, onStateChange })} />)
    // Empty submit does not call the server and never fabricates a node.
    await click(byTestId('dfc-root-submit'))
    expect(byTestId('dfc-root-local-error').textContent).toContain('name is required')
    expect(createRoot).not.toHaveBeenCalled()
    await typeInto('dfc-root-title', 'Root node')
    await typeInto('dfc-root-goal', 'Design')
    await typeInto('dfc-root-constraints', 'One\n\nTwo')
    await click(byTestId('dfc-root-submit'))
    const submit = byTestId<HTMLButtonElement>('dfc-root-submit')
    expect(submit.disabled).toBe(true)
    expect(submit.textContent).toContain('Preparing root node')
    expect(byTestId('dfc-root-progress').textContent).toContain('Preparing the node directory')
    await click(submit)
    expect(createRoot).toHaveBeenCalledTimes(1)
    expect(createRoot.mock.calls[0]?.[0]).toMatchObject({
      workflowId: '00000000-0000-4000-8000-000000000001',
      workspaceId: 'ws-a',
      title: 'Root node',
      goal: 'Design',
      constraints: ['One', 'Two'],
      stageId: null,
    })
    expect(onRootReady).not.toHaveBeenCalled()
    await act(async () => {
      pending.resolve(rootState())
      await Promise.resolve()
    })
    expect(onStateChange).toHaveBeenCalledWith(rootState())
    expect(onRootReady).toHaveBeenCalledTimes(1)
    await render(<RootCreate {...rootProps(api, { rootState: rootState() })} />)
    expect(byTestId('dfc-root-ready').textContent).toContain('ready (draft)')
  })

  it('shows failure reasons, retries the same root directly when evidence exists, and localizes stage/reason', async () => {
    const failed = rootState({
      root: {
        nodeId: '00000000-0000-4000-8000-0000000000c1',
        title: 'Root node',
        goal: 'Design',
        constraints: [],
        stageId: null,
        phase: 'failed',
        health: 'recovery_required',
        nativeSessionId: null,
      },
      operation: {
        operationId: '00000000-0000-4000-8000-0000000000d1',
        state: 'failed',
        lastErrorCode: 'ROOT_PROVISIONING_FAILED',
        lastErrorParams: { stage: 'prepare', reason: 'read-only-not-applied' },
        stage: 'prepare',
        nativeRefKnown: true,
      },
      recovery: { inProgress: false, retry: 'direct', resumeKnownSession: true, adoptable: false },
      ready: false,
    })
    const retryRoot = vi.fn<WorkflowClientApi['retryRoot']>(async () => rootState())
    const api = fakeApi({ retryRoot })
    const onRootReady = vi.fn()
    await render(<RootCreate {...rootProps(api, { rootState: failed, onRootReady })} />)
    expect(byTestId('dfc-root-last-error').textContent).toContain(
      'Read-only and working-directory preparation'
    )
    expect(byTestId('dfc-root-last-error').textContent).toContain('Read-only mode was not applied')
    expect(byTestId('dfc-root-known-evidence').textContent).toContain('Recorded Session evidence')
    expect(byTestId('dfc-root-not-ready').textContent).toContain('did not complete')
    await click(byTestId('dfc-root-retry'))
    await flush()
    expect(retryRoot).toHaveBeenCalledWith(
      expect.objectContaining({
        nodeId: '00000000-0000-4000-8000-0000000000c1',
        confirmNotCreated: false,
      })
    )
    expect(onRootReady).toHaveBeenCalledTimes(1)
  })

  it('requires explicit confirmation before retrying an unknown outcome and never auto-adopts candidates', async () => {
    const unknown = rootState({
      root: {
        nodeId: '00000000-0000-4000-8000-0000000000c1',
        title: 'Root node',
        goal: 'Design',
        constraints: [],
        stageId: null,
        phase: 'provisioning',
        health: 'recovery_required',
        nativeSessionId: null,
      },
      operation: {
        operationId: '00000000-0000-4000-8000-0000000000d2',
        state: 'recovery_required',
        lastErrorCode: 'RECOVERY_REQUIRED',
        lastErrorParams: { operationId: 'x', reason: 'unknown_outcome' },
        stage: 'create',
        nativeRefKnown: false,
      },
      recovery: {
        inProgress: false,
        retry: 'confirm_not_created',
        resumeKnownSession: false,
        adoptable: true,
      },
      ready: false,
    })
    const adoptRootCandidate = vi.fn<WorkflowClientApi['adoptRootCandidate']>(async () =>
      rootState()
    )
    const listRootCandidates = vi.fn<WorkflowClientApi['listRootCandidates']>(async () => ({
      candidates: [
        {
          sessionId: 'session-cand-1',
          running: false,
          blank: true,
          agentAvailable: true,
          updatedAt: 1700000000000,
        },
        {
          sessionId: 'session-cand-2',
          running: true,
          blank: false,
          agentAvailable: false,
          updatedAt: 1700000005000,
        },
      ],
    }))
    const retryRoot = vi.fn<WorkflowClientApi['retryRoot']>(async () => rootState())
    const api = fakeApi({ adoptRootCandidate, listRootCandidates, retryRoot })
    const onRootReady = vi.fn()
    await render(<RootCreate {...rootProps(api, { rootState: unknown, onRootReady })} />)
    expect(byTestId('dfc-root-not-ready').textContent).toContain('unknown')
    const retryButton = byTestId<HTMLButtonElement>('dfc-root-retry')
    expect(retryButton.disabled).toBe(true)
    expect(retryButton.textContent).toContain('Confirm not created and retry')
    expect(listRootCandidates).not.toHaveBeenCalled()
    expect(adoptRootCandidate).not.toHaveBeenCalled()
    // A candidate list is only fetched on explicit request.
    await click(byTestId('dfc-root-find-candidates'))
    await flush()
    expect(listRootCandidates).toHaveBeenCalledTimes(1)
    const adoptButton = byTestId<HTMLButtonElement>('dfc-root-adopt')
    expect(adoptButton.disabled).toBe(true)
    expect(container.textContent).toContain('session-cand-1')
    expect(container.textContent).toContain('Agent available')
    // Even a single selection requires explicit confirmation.
    await click(byTestId('dfc-root-candidate-session-cand-2'))
    expect(adoptButton.disabled).toBe(false)
    expect(adoptRootCandidate).not.toHaveBeenCalled()
    await click(adoptButton)
    await flush()
    expect(adoptRootCandidate).toHaveBeenCalledWith(
      expect.objectContaining({
        nodeId: '00000000-0000-4000-8000-0000000000c1',
        candidateSessionId: 'session-cand-2',
      })
    )
    expect(onRootReady).toHaveBeenCalledTimes(1)
    expect(retryRoot).not.toHaveBeenCalled()
  })

  it('requires the not-created checkbox for unknown retries and shows an honest in-progress state', async () => {
    const unknown = rootState({
      root: {
        nodeId: '00000000-0000-4000-8000-0000000000c1',
        title: 'Root node',
        goal: 'Design',
        constraints: [],
        stageId: null,
        phase: 'provisioning',
        health: 'recovery_required',
        nativeSessionId: null,
      },
      operation: {
        operationId: '00000000-0000-4000-8000-0000000000d2',
        state: 'recovery_required',
        lastErrorCode: 'RECOVERY_REQUIRED',
        lastErrorParams: { operationId: 'x', reason: 'unknown_outcome' },
        stage: 'create',
        nativeRefKnown: false,
      },
      recovery: {
        inProgress: false,
        retry: 'confirm_not_created',
        resumeKnownSession: false,
        adoptable: true,
      },
      ready: false,
    })
    const retryRoot = vi.fn<WorkflowClientApi['retryRoot']>(async () => rootState())
    await render(<RootCreate {...rootProps(fakeApi({ retryRoot }), { rootState: unknown })} />)
    expect(byTestId<HTMLButtonElement>('dfc-root-retry').disabled).toBe(true)
    await click(byTestId('dfc-root-confirm-not-created'))
    expect(byTestId<HTMLButtonElement>('dfc-root-retry').disabled).toBe(false)
    await click(byTestId('dfc-root-retry'))
    await flush()
    expect(retryRoot).toHaveBeenCalledWith(
      expect.objectContaining({
        confirmNotCreated: true,
        nodeId: '00000000-0000-4000-8000-0000000000c1',
      })
    )
    const inProgress = rootState({
      root: {
        nodeId: '00000000-0000-4000-8000-0000000000c1',
        title: 'Root node',
        goal: 'Design',
        constraints: [],
        stageId: null,
        phase: 'provisioning',
        health: 'ok',
        nativeSessionId: null,
      },
      operation: {
        operationId: '00000000-0000-4000-8000-0000000000d3',
        state: 'in_progress',
        lastErrorCode: null,
        lastErrorParams: {},
        stage: null,
        nativeRefKnown: false,
      },
      recovery: { inProgress: true, retry: 'none', resumeKnownSession: false, adoptable: false },
      ready: false,
    })
    await render(<RootCreate {...rootProps(fakeApi(), { rootState: inProgress })} />)
    expect(byTestId('dfc-root-in-progress').textContent).toContain('Preparing the node directory')
    expect(queryTestId('dfc-root-ready')).toBeNull()
    expect(byTestId('dfc-root-reconcile')).toBeDefined()
  })
})

const STATUS_OK: NodeSessionDto = {
  nativeSessionId: 'sess-root',
  binding: 'bound',
  status: 'idle',
  available: true,
  readOnly: 'read_only',
  drift: false,
}

function sampleProjection(overrides: Partial<BoardProjectionDto> = {}): BoardProjectionDto {
  return {
    workflow: {
      workflowId: '00000000-0000-4000-8000-000000000001',
      workspaceId: 'ws-a',
      title: 'Fixture workflow',
      description: 'A fixture',
      implementationMode: 'manual',
      acceptanceMode: 'automatic',
      lifecycle: 'active',
      revision: 2,
      createdAt: '2026-12-30T10:00:00.000Z',
      updatedAt: '2026-12-30T10:00:00.000Z',
      modifiedAt: '2026-12-30T10:00:00.000Z',
      workRoot: 'C:\\work\\alpha\\.decision-flow\\workflows\\w',
    },
    stages: [
      { stageId: 'stage-1', name: 'Discovery', orderIndex: 0 },
      { stageId: 'stage-2', name: 'Decision', orderIndex: 1 },
    ],
    nodes: [
      {
        nodeId: 'root',
        groupId: 'g-root',
        stageId: 'stage-1',
        parentNodeId: null,
        sourceNodeId: null,
        title: 'Root R',
        goal: 'Root goal',
        constraints: [],
        copyMode: 'root',
        phase: 'draft',
        health: 'ok',
        preferred: false,
        nativeSessionId: 'sess-root',
        nativeBinding: 'bound',
        createdAt: '2026-12-30T10:00:00.000Z',
        updatedAt: '2026-12-30T10:00:00.000Z',
      },
      {
        nodeId: 'a',
        groupId: 'g-cand',
        stageId: 'stage-1',
        parentNodeId: 'root',
        sourceNodeId: null,
        title: 'Dispatch A',
        goal: 'Goal of A',
        constraints: [],
        copyMode: 'dispatch',
        phase: 'draft',
        health: 'ok',
        preferred: true,
        nativeSessionId: 'sess-a',
        nativeBinding: 'bound',
        createdAt: '2026-12-30T10:00:00.000Z',
        updatedAt: '2026-12-30T10:00:00.000Z',
      },
      {
        nodeId: 'b',
        groupId: 'g-cand',
        stageId: 'stage-1',
        parentNodeId: 'root',
        sourceNodeId: 'a',
        title: 'Needle in title',
        goal: 'Goal of B',
        constraints: [],
        copyMode: 'compact',
        phase: 'implementing',
        health: 'ok',
        preferred: false,
        nativeSessionId: 'sess-b',
        nativeBinding: 'bound',
        createdAt: '2026-12-30T10:00:00.000Z',
        updatedAt: '2026-12-30T10:00:00.000Z',
      },
      {
        nodeId: 'e',
        groupId: 'g-e',
        stageId: 'stage-2',
        parentNodeId: 'b',
        sourceNodeId: null,
        title: 'Dispatch E',
        goal: 'Goal of E',
        constraints: [],
        copyMode: 'dispatch',
        phase: 'draft',
        health: 'ok',
        preferred: false,
        nativeSessionId: 'sess-e',
        nativeBinding: 'bound',
        createdAt: '2026-12-30T10:00:00.000Z',
        updatedAt: '2026-12-30T10:00:00.000Z',
      },
    ],
    edges: [
      { id: 'solid:root->a', from: 'root', to: 'a', kind: 'solid' },
      { id: 'solid:root->b?', from: 'root', to: 'b', kind: 'solid' },
      { id: 'dashed:a->b', from: 'a', to: 'b', kind: 'dashed' },
      { id: 'solid:b->e', from: 'b', to: 'e', kind: 'solid' },
    ],
    rootNodeId: 'root',
    ...overrides,
  }
}

describe('React Flow read-only board UI', () => {
  it('renders only projection nodes/edges with dragging, connecting and change callbacks disabled; legend uses text + line style', async () => {
    const onSelectNode = vi.fn()
    const onVisible = vi.fn()
    await render(
      <WorkflowBoard
        t={translator('en')}
        projection={sampleProjection()}
        statuses={{
          root: { ...STATUS_OK, nodeId: 'root', status: 'cold', readOnly: 'unverified' },
          a: { ...STATUS_OK, nodeId: 'a', nativeSessionId: 'sess-a', status: 'idle' },
          b: { ...STATUS_OK, nodeId: 'b', nativeSessionId: 'sess-b', status: 'running' },
          e: { ...STATUS_OK, nodeId: 'e', nativeSessionId: 'sess-e', status: 'waiting_input' },
        }}
        statusError={false}
        selectedNodeId={null}
        onSelectNode={onSelectNode}
        onClearSelection={vi.fn()}
        onCreateRoot={vi.fn()}
        onVisibleNodeIdsChange={onVisible}
      />
    )
    const props = flowState.current
    expect(props).not.toBeNull()
    expect(props?.['nodesDraggable']).toBe(false)
    expect(props?.['nodesConnectable']).toBe(false)
    expect(props?.['edgesReconnectable']).toBe(false)
    expect(props?.['elementsSelectable']).toBe(true)
    expect('onConnect' in (props ?? {})).toBe(false)
    expect('onNodesChange' in (props ?? {})).toBe(false)
    expect('onEdgesChange' in (props ?? {})).toBe(false)
    expect((props?.['nodes'] as unknown[]).length).toBe(4)
    expect((props?.['edges'] as unknown[]).length).toBe(4)
    // Edge line style: solid has no dash; dashed has an explicit dash pattern; both carry localized text labels.
    const solid = queryTestId('stub-edge-solid:b->e')
    expect(solid?.getAttribute('data-dash')).toBe('null')
    expect(solid?.getAttribute('data-label')).toContain('Dispatch (solid)')
    const dashed = queryTestId('stub-edge-dashed:a->b')
    expect(dashed?.getAttribute('data-dash')).not.toBe('null')
    expect(dashed?.getAttribute('data-label')).toContain('Copy (dashed)')
    // Legend uses text plus line samples, not colour alone.
    const legend = byTestId('dfc-edge-legend')
    expect(legend.textContent).toContain('Dispatch (solid)')
    expect(legend.textContent).toContain('Copy (dashed)')
    expect(legend.querySelectorAll('svg line')).toHaveLength(2)
    expect(legend.querySelector('svg line[stroke-dasharray]')).not.toBeNull()
    // Node card shows real fields; future metrics show Not yet enabled instead of fabricated zeroes.
    const cardB = byTestId('dfc-board-node-b')
    expect(cardB.getAttribute('data-phase')).toBe('implementing')
    expect(cardB.getAttribute('data-native-status')).toBe('running')
    expect(cardB.textContent).toContain('Needle in title')
    expect(cardB.textContent).toContain('Implementing')
    expect(cardB.textContent).toContain('Required-decision progress: Not yet enabled')
    expect(cardB.textContent).toContain('Artifact count: Not yet enabled')
    expect(cardB.textContent).not.toContain('Artifact count: 0')
    // Preferred badge exists only for the preferred candidate group member.
    const badges = container.querySelectorAll('[data-testid="dfc-preferred-badge"]')
    expect(badges).toHaveLength(1)
    expect(
      byTestId('dfc-board-node-a').querySelector('[data-testid="dfc-preferred-badge"]')
    ).not.toBeNull()
    expect(
      byTestId('dfc-board-node-root').querySelector('[data-testid="dfc-preferred-badge"]')
    ).toBeNull()
    // Root has a stage; a stage-less node shows an explicit no-stage label.
    await render(
      <WorkflowBoard
        t={translator('en')}
        projection={sampleProjection({
          nodes: [
            {
              ...sampleProjection().nodes[0]!,
              nodeId: 'root',
              stageId: null,
              title: 'Stage-less root',
            },
          ],
          edges: [],
          rootNodeId: 'root',
        })}
        statuses={{}}
        statusError={false}
        selectedNodeId={null}
        onSelectNode={onSelectNode}
        onClearSelection={vi.fn()}
        onCreateRoot={vi.fn()}
        onVisibleNodeIdsChange={onVisible}
      />
    )
    expect(byTestId('dfc-board-node-root').textContent).toContain('Unassigned stage')
    expect(byTestId('dfc-board-node-root').textContent).toContain('Stage: Unassigned stage')
    expect(byTestId('dfc-board-node-root').textContent).toContain('Unknown')
    void onVisible
  })

  it('separates the stage label from the value in the Chinese node card', async () => {
    await render(
      <WorkflowBoard
        t={translator('zh')}
        projection={sampleProjection({
          nodes: [
            { ...sampleProjection().nodes[0]!, nodeId: 'root', stageId: null, title: '无阶段根' },
          ],
          edges: [],
          rootNodeId: 'root',
        })}
        statuses={{}}
        statusError={false}
        selectedNodeId={null}
        onSelectNode={vi.fn()}
        onClearSelection={vi.fn()}
        onCreateRoot={vi.fn()}
        onVisibleNodeIdsChange={vi.fn()}
      />
    )
    expect(byTestId('dfc-board-node-root').textContent).toContain('阶段: 未分配阶段')
  })

  it('selects with click and Enter/Space, clears with Escape, and locates through the node list/search', async () => {
    const onSelectNode = vi.fn()
    const onClearSelection = vi.fn()
    await render(
      <WorkflowBoard
        t={translator('en')}
        projection={sampleProjection()}
        statuses={{}}
        statusError={false}
        selectedNodeId={null}
        onSelectNode={onSelectNode}
        onClearSelection={onClearSelection}
        onCreateRoot={vi.fn()}
        onVisibleNodeIdsChange={vi.fn()}
      />
    )
    const button = byTestId('dfc-board-node-a').querySelector('button')
    expect(button).not.toBeNull()
    await click(button)
    expect(onSelectNode).toHaveBeenCalledWith('a')
    await act(async () => {
      button?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(onSelectNode).toHaveBeenCalledTimes(2)
    await act(async () => {
      button?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
    })
    expect(onSelectNode).toHaveBeenCalledTimes(3)
    await act(async () => {
      button?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(onClearSelection).toHaveBeenCalled()
    await click(byTestId('dfc-node-list-item-b'))
    expect(onSelectNode).toHaveBeenCalledWith('b')
    // Search narrows the node list; no results shown explicitly.
    await typeInto('dfc-node-search', 'needle')
    expect(container.querySelectorAll('[data-testid^="dfc-node-list-item-"]')).toHaveLength(1)
    await typeInto('dfc-node-search', 'nothing-matches')
    expect(byTestId('dfc-search-empty').textContent).toContain('No matching nodes')
    // Keyboard Enter in the search box locates the first match.
    await typeInto('dfc-node-search', 'Dispatch')
    await act(async () => {
      byTestId('dfc-node-search').dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
      )
    })
    expect(onSelectNode).toHaveBeenCalled()
  })

  it('filters nodes and removes edges with hidden endpoints, restores on clear, and shows no-match state', async () => {
    const onVisible = vi.fn()
    await render(
      <WorkflowBoard
        t={translator('en')}
        projection={sampleProjection()}
        statuses={{}}
        statusError={false}
        selectedNodeId={null}
        onSelectNode={vi.fn()}
        onClearSelection={vi.fn()}
        onCreateRoot={vi.fn()}
        onVisibleNodeIdsChange={onVisible}
      />
    )
    const initialIds = (flowState.current?.['nodes'] as { id: string }[]).map((node) => node.id)
    expect(initialIds.sort()).toEqual(['a', 'b', 'e', 'root'])
    // Filter by Decision stage: only E remains; its incoming edge is removed (no dangling edge).
    await typeInto('dfc-stage-filter', 'stage-2')
    let props = flowState.current
    expect((props?.['nodes'] as { id: string }[]).map((node) => node.id)).toEqual(['e'])
    expect((props?.['edges'] as unknown[]).length).toBe(0)
    expect(onVisible).toHaveBeenLastCalledWith(['e'])
    // Combine with a non-matching phase -> explicit no-match, clear restores all.
    await typeInto('dfc-phase-filter', 'completed')
    expect(byTestId('dfc-board-no-match').textContent).toContain('No nodes match')
    await click(byTestId('dfc-no-match-clear'))
    props = flowState.current
    expect((props?.['nodes'] as { id: string }[]).length).toBe(4)
    expect((props?.['edges'] as unknown[]).length).toBe(4)
    expect(byTestId<HTMLSelectElement>('dfc-stage-filter').value).toBe('')
    // Re-layout and fit-all are presentation-only buttons.
    await click(byTestId('dfc-relayout'))
    await click(byTestId('dfc-fit-all'))
    expect(byTestId('dfc-board').getAttribute('aria-label')).toBe('Workflow board')
  })

  it('shows the empty-workflow create entry instead of fabricating nodes', async () => {
    const onCreateRoot = vi.fn()
    await render(
      <WorkflowBoard
        t={translator('en')}
        projection={sampleProjection({ nodes: [], edges: [], rootNodeId: null })}
        statuses={{}}
        statusError={false}
        selectedNodeId={null}
        onSelectNode={vi.fn()}
        onClearSelection={vi.fn()}
        onCreateRoot={onCreateRoot}
        onVisibleNodeIdsChange={vi.fn()}
      />
    )
    expect(byTestId('dfc-board-empty').textContent).toContain('This workflow has no nodes yet')
    expect(flowState.current).toBeNull()
    await click(byTestId('dfc-create-root'))
    expect(onCreateRoot).toHaveBeenCalledTimes(1)
  })

  it('supports instance fit view, node/pane callbacks, selected + status-error + dark rendering and unassigned filters', async () => {
    const onSelectNode = vi.fn()
    const onClearSelection = vi.fn()
    const fitView = vi.fn()
    await render(
      <WorkflowBoard
        t={translator('zh')}
        projection={sampleProjection()}
        statuses={{}}
        statusError
        selectedNodeId="a"
        onSelectNode={onSelectNode}
        onClearSelection={onClearSelection}
        onCreateRoot={vi.fn()}
        onVisibleNodeIdsChange={vi.fn()}
        colorScheme="dark"
      />
    )
    expect(byTestId('dfc-board-node-a').getAttribute('data-selected')).toBe('true')
    expect(byTestId('dfc-board-node-a').getAttribute('data-native-status')).toBe('unknown')
    // Wire a fake React Flow instance so fit-view branches run.
    await act(async () => {
      ;(flowState.current?.['onInit'] as ((instance: unknown) => void) | undefined)?.({ fitView })
    })
    await click(byTestId('dfc-fit-all'))
    expect(fitView).toHaveBeenCalledWith({ padding: 0.2, duration: 0 })
    await click(byTestId('dfc-node-list-item-b'))
    expect(onSelectNode).toHaveBeenCalledWith('b')
    expect(fitView).toHaveBeenCalledWith(
      expect.objectContaining({ nodes: [{ id: 'b' }], maxZoom: 1.2, duration: 0 })
    )
    // Direct flow callbacks are still presentation/selection only.
    await act(async () => {
      ;(
        flowState.current?.['onNodeClick'] as
          ((event: unknown, node: { id: string }) => void) | undefined
      )?.({}, { id: 'e' })
      ;(flowState.current?.['onPaneClick'] as (() => void) | undefined)?.()
    })
    expect(onSelectNode).toHaveBeenCalledWith('e')
    expect(onClearSelection).toHaveBeenCalled()
    // Unassigned-stage filter matches nothing in this stage-only fixture and offers clearing.
    await typeInto('dfc-stage-filter', '__none__')
    expect(byTestId('dfc-board-no-match')).toBeDefined()
    await click(byTestId('dfc-no-match-clear'))
    await typeInto('dfc-phase-filter', 'draft')
    expect(
      (flowState.current?.['nodes'] as { id: string }[]).map((node) => node.id).sort()
    ).toEqual(['a', 'e', 'root'])
    await click(byTestId('dfc-relayout'))
  })
})

function sampleDetail(overrides: Partial<NodeDetailDto> = {}): NodeDetailDto {
  return {
    node: {
      nodeId: 'a',
      groupId: 'g',
      stageId: 'stage-1',
      parentNodeId: 'root',
      sourceNodeId: null,
      title: 'Dispatch A',
      goal: 'Goal of A',
      constraints: ['constraint one', 'constraint two'],
      copyMode: 'dispatch',
      phase: 'draft',
      health: 'ok',
      preferred: true,
      nativeSessionId: 'sess-a',
      nativeBinding: 'bound',
      createdAt: '2026-12-30T10:00:00.000Z',
      updatedAt: '2026-12-30T10:05:00.000Z',
    },
    stageName: 'Discovery',
    session: { ...STATUS_OK, nativeSessionId: 'sess-a' },
    createdAt: '2026-12-30T10:00:00.000Z',
    updatedAt: '2026-12-30T10:05:00.000Z',
    guardNotice: 'p2_not_p4_guard',
    ...overrides,
  }
}

function fakeCatalogue(ids: string[] = ['sess-a']) {
  const state = {
    ids: [...ids],
    refreshCalls: 0,
    failRefresh: false,
    visibleImmediately: true,
  }
  const sessions: SessionCatalogueLike = {
    refresh: async () => {
      state.refreshCalls += 1
      if (state.failRefresh) throw new Error('refresh failed')
    },
    listSnapshot: () => ({
      ids: state.visibleImmediately ? [...state.ids] : [],
      byId: Object.fromEntries(
        (state.visibleImmediately ? state.ids : []).map((id) => [id, { id }])
      ),
    }),
  }
  return { state, sessions }
}

describe('node detail and native Session navigation UI', () => {
  it('shows real node fields, independent native status and read-only/guard notices; jumps only after catalogue refresh', async () => {
    const { state, sessions } = fakeCatalogue()
    const opened: string[] = []
    const uiWorkspace: UiWorkspaceNavigationLike = {
      openSession: (id) => {
        opened.push(id)
      },
    }
    await render(
      <NodeDetail
        t={translator('en')}
        detail={sampleDetail()}
        session={{ ...STATUS_OK, nativeSessionId: 'sess-a', status: 'idle' }}
        statusError={false}
        onClose={vi.fn()}
        onRefreshStatus={vi.fn()}
        sessions={sessions}
        uiWorkspace={uiWorkspace}
      />
    )
    expect(byTestId('dfc-detail-title').textContent).toBe('Dispatch A')
    expect(byTestId('dfc-detail-goal').textContent).toBe('Goal of A')
    expect(container.textContent).toContain('constraint one')
    expect(byTestId('dfc-detail-stage').textContent).toBe('Discovery')
    expect(byTestId('dfc-detail-phase').textContent).toBe('Draft')
    expect(byTestId('dfc-detail-health').textContent).toBe('OK')
    expect(byTestId('dfc-detail-native-id').textContent).toBe('sess-a')
    expect(byTestId('dfc-detail-native-status').textContent).toBe('Idle')
    expect(byTestId('dfc-detail-session-availability').textContent).toBe('Available')
    expect(byTestId('dfc-detail-binding').textContent).toBe('Bound')
    expect(byTestId('dfc-detail-readonly').textContent).toBe('Read-only (confirmed)')
    expect(byTestId('dfc-detail-guard-notice').textContent).toContain('does not provide P4')
    expect(byTestId('dfc-detail-future').textContent).toContain('not enabled in P2')
    expect(byTestId<HTMLButtonElement>('dfc-native-jump').disabled).toBe(false)
    await click(byTestId('dfc-native-jump'))
    await flush()
    expect(state.refreshCalls).toBe(1)
    expect(opened).toEqual(['sess-a'])
    expect(byTestId('dfc-native-jump-result').textContent).toContain(
      'Requested the host to open the same native Session'
    )
  })

  it('reports timeout, refresh failure, open failure and missing navigation without embedded chat fallback', async () => {
    const { state, sessions } = fakeCatalogue(['other-session'])
    const opened: string[] = []
    const uiWorkspace: UiWorkspaceNavigationLike = {
      openSession: (id) => {
        opened.push(id)
      },
    }
    const detail = sampleDetail()
    await render(
      <NodeDetail
        t={translator('en')}
        detail={detail}
        session={{ ...STATUS_OK, nativeSessionId: 'sess-a' }}
        statusError={false}
        onClose={vi.fn()}
        onRefreshStatus={vi.fn()}
        sessions={sessions}
        uiWorkspace={uiWorkspace}
        jumpTimeoutMs={0}
      />
    )
    await click(byTestId('dfc-native-jump'))
    await flush()
    expect(byTestId('dfc-native-jump-result').textContent).toContain(
      'did not appear after refreshing'
    )
    expect(opened).toEqual([])
    expect(container.querySelector('iframe')).toBeNull()
    expect(container.textContent).not.toContain('Send')

    state.failRefresh = true
    await click(byTestId('dfc-native-jump'))
    await flush()
    expect(byTestId('dfc-native-jump-result').textContent).toContain(
      'Refreshing the Session catalogue failed'
    )
    expect(opened).toEqual([])

    // Navigation unavailable: action is disabled with an explicit localized reason.
    await render(
      <NodeDetail
        t={translator('en')}
        detail={detail}
        session={{ ...STATUS_OK, nativeSessionId: 'sess-a' }}
        statusError={false}
        onClose={vi.fn()}
        onRefreshStatus={vi.fn()}
      />
    )
    expect(byTestId<HTMLButtonElement>('dfc-native-jump').disabled).toBe(true)
    expect(byTestId('dfc-native-jump-reason').textContent).toContain(
      'Host native navigation is unavailable'
    )

    const failingSessions: SessionCatalogueLike = {
      refresh: async () => undefined,
      listSnapshot: () => ({ ids: ['sess-a'], byId: {} }),
    }
    const failingNavigation: UiWorkspaceNavigationLike = {
      openSession: () => {
        throw new Error('host failed')
      },
    }
    await render(
      <NodeDetail
        t={translator('en')}
        detail={detail}
        session={{ ...STATUS_OK, nativeSessionId: 'sess-a' }}
        statusError={false}
        onClose={vi.fn()}
        onRefreshStatus={vi.fn()}
        sessions={failingSessions}
        uiWorkspace={failingNavigation}
      />
    )
    await click(byTestId('dfc-native-jump'))
    await flush()
    expect(byTestId('dfc-native-jump-result').textContent).toContain(
      'host refused to open the native Session'
    )
  })

  it('disables native jump for unbound, missing and unknown sessions and surfaces read-only drift', async () => {
    const { sessions } = fakeCatalogue()
    const uiWorkspace: UiWorkspaceNavigationLike = { openSession: vi.fn() }
    const cases: readonly [NodeSessionDto, string][] = [
      [
        {
          nativeSessionId: null,
          binding: 'unbound',
          status: 'unbound',
          available: false,
          readOnly: 'unverified',
          drift: false,
        },
        'no bound native Session',
      ],
      [
        {
          nativeSessionId: 'sess-a',
          binding: 'bound',
          status: 'missing',
          available: false,
          readOnly: 'unverified',
          drift: false,
        },
        'missing; native jump is disabled',
      ],
      [
        {
          nativeSessionId: 'sess-a',
          binding: 'bound',
          status: 'unknown',
          available: false,
          readOnly: 'unverified',
          drift: false,
        },
        'state is unknown',
      ],
    ]
    for (const [session, expectedReason] of cases) {
      await render(
        <NodeDetail
          t={translator('en')}
          detail={sampleDetail()}
          session={session}
          statusError={false}
          onClose={vi.fn()}
          onRefreshStatus={vi.fn()}
          sessions={sessions}
          uiWorkspace={uiWorkspace}
        />
      )
      expect(byTestId<HTMLButtonElement>('dfc-native-jump').disabled, JSON.stringify(session)).toBe(
        true
      )
      expect(byTestId('dfc-native-jump-reason').textContent).toContain(expectedReason)
    }
    const drift: NodeSessionDto = {
      nativeSessionId: 'sess-a',
      binding: 'bound',
      status: 'idle',
      available: true,
      readOnly: 'not_read_only',
      drift: true,
    }
    await render(
      <NodeDetail
        t={translator('zh')}
        detail={sampleDetail()}
        session={drift}
        statusError={false}
        onClose={vi.fn()}
        onRefreshStatus={vi.fn()}
        sessions={sessions}
        uiWorkspace={uiWorkspace}
      />
    )
    expect(byTestId('dfc-detail-readonly').textContent).toContain('已不再是只读')
    expect(byTestId('dfc-detail-drift').textContent).toContain('不再处于只读模式')
    expect(byTestId('dfc-detail-guard-notice').textContent).toContain('P4')
    // Status query failure shows an explicit error and never degrades to idle/missing.
    await render(
      <NodeDetail
        t={translator('en')}
        detail={sampleDetail()}
        session={drift}
        statusError
        onClose={vi.fn()}
        onRefreshStatus={vi.fn()}
        sessions={sessions}
        uiWorkspace={uiWorkspace}
      />
    )
    expect(byTestId('dfc-detail-status-error').textContent).toContain('Native status query failed')
    expect(byTestId('dfc-detail-native-status').textContent).toBe('Unknown')
    expect(byTestId<HTMLButtonElement>('dfc-native-jump').disabled).toBe(true)
    expect(queryTestId('dfc-detail-drift')).toBeNull()
  })
})

describe('workflow view integration: open, reconcile, status polling and detail focus', () => {
  const projection = sampleProjection({
    nodes: [sampleProjection().nodes[0]!],
    edges: [],
    rootNodeId: 'root',
  })
  const rootReady: RootStateDto = rootState({
    root: {
      nodeId: 'root',
      title: 'Root R',
      goal: 'Root goal',
      constraints: [],
      stageId: 'stage-1',
      phase: 'draft',
      health: 'ok',
      nativeSessionId: 'sess-root',
    },
  })

  it('opens the target workflow, reconciles on open, polls visible node statuses while visible, opens detail and restores focus on close', async () => {
    const openWorkflow = vi.fn(async () => projection)
    const reconcileRoot = vi.fn(async () => rootReady)
    const getSessionStatuses = vi.fn(async () => ({
      statuses: [{ ...STATUS_OK, nodeId: 'root' }],
    }))
    const getNodeDetail = vi.fn(async () => ({
      ...sampleDetail(),
      node: projection.nodes[0]!,
      stageName: 'Discovery',
      session: STATUS_OK,
      createdAt: projection.nodes[0]!.createdAt,
      updatedAt: projection.nodes[0]!.updatedAt,
    }))
    const api = fakeApi({ openWorkflow, reconcileRoot, getSessionStatuses, getNodeDetail })
    await render(
      <WorkflowView
        t={translator('en')}
        api={api}
        workflowId={projection.workflow.workflowId}
        workspaceId="ws-a"
        workspaceTitle="Alpha Workspace"
        colorScheme="light"
        pollIntervalMs={25}
        onBack={vi.fn()}
      />
    )
    await flush(6)
    expect(reconcileRoot).toHaveBeenCalledWith({
      workflowId: projection.workflow.workflowId,
      workspaceId: 'ws-a',
    })
    expect(openWorkflow.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(byTestId('dfc-workflow-title').textContent).toBe('Fixture workflow')
    expect(byTestId('dfc-work-root').textContent).toBe(projection.workflow.workRoot)
    expect(byTestId('dfc-workflow-lifecycle').textContent).toBe('Active')
    expect(byTestId('dfc-workflow-stages').textContent).toContain('Discovery → Decision')
    expect(getSessionStatuses).toHaveBeenCalledWith({
      workflowId: projection.workflow.workflowId,
      workspaceId: 'ws-a',
      nodeIds: ['root'],
    })
    expect(byTestId('dfc-board-node-root').getAttribute('data-native-status')).toBe('idle')
    // Polling refreshes native status while the page is visible.
    const callsBefore = getSessionStatuses.mock.calls.length
    await wait(70)
    expect(getSessionStatuses.mock.calls.length).toBeGreaterThan(callsBefore)
    // Clicking the node opens the detail via the node-detail query.
    await click(byTestId('dfc-board-node-root').querySelector('button'))
    await flush(4)
    expect(getNodeDetail).toHaveBeenCalledWith({
      workflowId: projection.workflow.workflowId,
      workspaceId: 'ws-a',
      nodeId: 'root',
    })
    expect(byTestId('dfc-node-detail').textContent).toContain('Root R')
    // Closing the detail returns focus to the selected node card.
    await click(byTestId('dfc-detail-close'))
    await wait(5)
    expect(queryTestId('dfc-node-detail')).toBeNull()
    expect(document.activeElement?.closest('[data-node-id="root"]')).not.toBeNull()
  })

  it('stops polling when the document is hidden and resumes on visibility change', async () => {
    const openWorkflow = vi.fn(async () => projection)
    const reconcileRoot = vi.fn(async () => rootReady)
    const getSessionStatuses = vi.fn(async () => ({
      statuses: [{ ...STATUS_OK, nodeId: 'root' }],
    }))
    const api = fakeApi({ openWorkflow, reconcileRoot, getSessionStatuses })
    await render(
      <WorkflowView
        t={translator('en')}
        api={api}
        workflowId={projection.workflow.workflowId}
        workspaceId="ws-a"
        colorScheme="light"
        pollIntervalMs={20}
        onBack={vi.fn()}
      />
    )
    await flush(6)
    const original = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState')
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    const hiddenCalls = getSessionStatuses.mock.calls.length
    await wait(80)
    expect(getSessionStatuses.mock.calls.length).toBe(hiddenCalls)
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await wait(60)
    expect(getSessionStatuses.mock.calls.length).toBeGreaterThan(hiddenCalls)
    if (original !== undefined) {
      Object.defineProperty(document, 'visibilityState', original)
    } else {
      delete (document as unknown as { visibilityState?: unknown }).visibilityState
    }
  })

  it('shows localised load errors with retry and renders the root recovery surface for a non-draft root', async () => {
    const openWorkflow = vi
      .fn<WorkflowClientApi['openWorkflow']>()
      .mockRejectedValueOnce(
        new WorkflowClientError('decision-flow/storage-error', { reason: 'database_corrupt' })
      )
      .mockResolvedValue({
        ...projection,
        nodes: [
          {
            ...projection.nodes[0]!,
            phase: 'provisioning',
            health: 'recovery_required',
            nativeSessionId: null,
          },
        ],
      })
    const reconcileRoot = vi.fn(async () =>
      rootState({
        root: {
          nodeId: 'root',
          title: 'Root R',
          goal: 'Root goal',
          constraints: [],
          stageId: 'stage-1',
          phase: 'provisioning',
          health: 'recovery_required',
          nativeSessionId: null,
        },
        operation: {
          operationId: '00000000-0000-4000-8000-0000000000d4',
          state: 'recovery_required',
          lastErrorCode: 'RECOVERY_REQUIRED',
          lastErrorParams: { operationId: 'x', reason: 'unknown_outcome' },
          stage: 'create',
          nativeRefKnown: false,
        },
        recovery: {
          inProgress: false,
          retry: 'confirm_not_created',
          resumeKnownSession: false,
          adoptable: true,
        },
        ready: false,
      })
    )
    const api = fakeApi({ openWorkflow, reconcileRoot })
    await render(
      <WorkflowView
        t={translator('en')}
        api={api}
        workflowId={projection.workflow.workflowId}
        workspaceId="ws-a"
        colorScheme="light"
        onBack={vi.fn()}
      />
    )
    await flush(4)
    const errorBox = byTestId('dfc-workflow-error')
    expect(errorBox.textContent).toContain('Failed to load the workflow board')
    expect(errorBox.textContent).toContain('Storage operation failed')
    expect(queryTestId('dfc-board-empty')).toBeNull()
    await click(byTestId('dfc-workflow-retry'))
    await flush(6)
    expect(byTestId('dfc-root-status').getAttribute('data-root-ready')).toBe('false')
    expect(byTestId('dfc-root-status').getAttribute('data-root-retry')).toBe('confirm_not_created')
    expect(byTestId('dfc-root-find-candidates')).toBeDefined()
    expect(queryTestId('dfc-board')).toBeNull()
  })
})

describe('workbench panel: list ↔ create ↔ workflow navigation and host services', () => {
  const projection = sampleProjection({
    nodes: [sampleProjection().nodes[0]!],
    edges: [],
    rootNodeId: 'root',
  })
  const ready = rootState({
    root: {
      nodeId: 'root',
      title: 'Root R',
      goal: 'Root goal',
      constraints: [],
      stageId: null,
      phase: 'draft',
      health: 'ok',
      nativeSessionId: 'sess-root',
    },
  })

  it('loads workspace options and workflows, navigates into creation and an opened workflow, and returns to the list', async () => {
    const workspaceOptions = vi.fn(async () => ({ options: WORKSPACES }))
    const listWorkflows = vi.fn(async () => ({ workflows: ITEMS }))
    const openWorkflow = vi.fn(async () => projection)
    const reconcileRoot = vi.fn(async () => ready)
    const getSessionStatuses = vi.fn(async () => ({ statuses: [{ ...STATUS_OK, nodeId: 'root' }] }))
    const api = fakeApi({
      workspaceOptions,
      listWorkflows,
      openWorkflow,
      reconcileRoot,
      getSessionStatuses,
      beginWorkflowCreation: vi.fn(async () => PLAN),
      confirmWorkflowCreation: vi.fn(async () => ({
        workflowId: PLAN.workflowId,
        workspaceId: PLAN.workspaceId,
        workRoot: PLAN.workRoot,
        title: PLAN.title,
        alreadyExisted: false,
      })),
    })
    const pickDirectory = vi.fn(async () => '/tmp/empty')
    const uiWorkspace = { openSession: vi.fn(), pickDirectory }
    const host = { uiWorkspace, sessions: fakeCatalogue().sessions }
    await render(
      <WorkflowPanel
        t={translator('en')}
        workflow={api}
        host={host}
        pollIntervalMs={25}
        jumpTimeoutMs={0}
        useTheme={(selector) => selector({ active: { colorScheme: 'dark' } })}
      />
    )
    await flush(5)
    expect(workspaceOptions).toHaveBeenCalledTimes(1)
    expect(byTestId('dfc-workbench')).toBeDefined()
    expect(byTestId('dfc-workspace-group-ws-a')).toBeDefined()
    // Enter creation, verify the dedicated picker is wired to the host service, then cancel back to the list.
    await click(byTestId('dfc-open-create'))
    expect(byTestId('dfc-create-form')).toBeDefined()
    const radios = container.querySelectorAll<HTMLInputElement>('input[name="dfc-location-mode"]')
    await click(radios[1] ?? null)
    // The default fake register rejects non-empty; the picker must still be invoked through the host service.
    await click(byTestId('dfc-pick-folder'))
    await flush()
    expect(pickDirectory).toHaveBeenCalledTimes(1)
    expect(byTestId('dfc-create-error')).toBeDefined()
    // Fill the form for a real creation and confirm -> opens the new workflow.
    await click(radios[0] ?? null)
    await typeInto('dfc-workspace-select', 'ws-a')
    await typeInto('dfc-create-title', 'Created from panel')
    await click(byTestId('dfc-preview-create'))
    await flush()
    expect(byTestId('dfc-create-confirm')).toBeDefined()
    await click(byTestId('dfc-confirm-create'))
    await flush(6)
    expect(openWorkflow).toHaveBeenCalledWith({
      workflowId: PLAN.workflowId,
      workspaceId: PLAN.workspaceId,
    })
    expect(byTestId('dfc-workflow-view')).toBeDefined()
    expect(byTestId('dfc-workflow-title').textContent).toBe('Fixture workflow')
    await click(byTestId('dfc-back-to-list'))
    await flush(4)
    expect(byTestId('dfc-workbench')).toBeDefined()
    expect(listWorkflows.mock.calls.length).toBeGreaterThanOrEqual(2)
    // A workspace-options failure is shown with retry and can recover.
    workspaceOptions.mockRejectedValueOnce(
      new WorkflowClientError('decision-flow/host-unavailable')
    )
    await click(byTestId('dfc-workflows-refresh'))
    await flush(3)
    expect(byTestId('dfc-workbench')).toBeDefined()
  })

  it('shows workspace option load failures with a working retry and opens a workflow item', async () => {
    const workspaceOptions = vi
      .fn<WorkflowClientApi['workspaceOptions']>()
      .mockRejectedValueOnce(new WorkflowClientError('decision-flow/host-unavailable'))
      .mockResolvedValue({ options: WORKSPACES })
    const openWorkflow = vi.fn(async () => projection)
    const api = fakeApi({
      workspaceOptions,
      openWorkflow,
      reconcileRoot: vi.fn(async () => ready),
      getSessionStatuses: vi.fn(async () => ({ statuses: [] })),
    })
    await render(<WorkflowPanel t={translator('en')} workflow={api} />)
    await flush(4)
    expect(byTestId('dfc-workspace-options-error').textContent).toContain(
      'host service is unavailable'
    )
    const retry = byTestId('dfc-workspace-options-error').querySelector('button')
    await click(retry)
    await flush(4)
    expect(queryTestId('dfc-workspace-options-error')).toBeNull()
    expect(workspaceOptions).toHaveBeenCalledTimes(2)
    // Opening an item passes its workflow/workspace ids to the workflow view.
    await click(byTestId('dfc-workflow-item-00000000-0000-4000-8000-000000000002'))
    await flush(5)
    expect(openWorkflow).toHaveBeenCalledWith({
      workflowId: '00000000-0000-4000-8000-000000000002',
      workspaceId: 'ws-b',
    })
    expect(byTestId('dfc-workflow-view')).toBeDefined()
    // Workspace title lookup comes from the options list.
    expect(byTestId('dfc-workflow-header').textContent).toContain('Beta Workspace')
  })
})

describe('workflow view edge states: reconcile failure, status failure, detail retry and empty roots', () => {
  const rootReady: RootStateDto = rootState({
    root: {
      nodeId: 'root',
      title: 'Root R',
      goal: 'Root goal',
      constraints: [],
      stageId: null,
      phase: 'draft',
      health: 'ok',
      nativeSessionId: 'sess-root',
    },
  })
  const baseProjection = sampleProjection()
  const projection = sampleProjection({
    workflow: { ...baseProjection.workflow, description: '' },
    stages: [],
    nodes: [sampleProjection().nodes[0]!],
    edges: [],
    rootNodeId: 'root',
  })
  const detailForRoot: NodeDetailDto = {
    ...sampleDetail(),
    node: projection.nodes[0]!,
    stageName: null,
    session: STATUS_OK,
    createdAt: projection.nodes[0]!.createdAt,
    updatedAt: projection.nodes[0]!.updatedAt,
  }

  it('shows reconcile failure, status query failure, detail loading/error/retry, manual refresh and closes cleanly', async () => {
    let detailCalls = 0
    let statusCalls = 0
    const openWorkflow = vi.fn<WorkflowClientApi['openWorkflow']>(async () => projection)
    const reconcileRoot = vi
      .fn<WorkflowClientApi['reconcileRoot']>()
      .mockRejectedValueOnce(
        new WorkflowClientError('decision-flow/recovery-required', { reason: 'unknown_outcome' })
      )
      .mockResolvedValue(rootReady)
    const getSessionStatuses = vi.fn<WorkflowClientApi['getSessionStatuses']>(async () => {
      statusCalls += 1
      if (statusCalls === 1) throw new WorkflowClientError('decision-flow/host-error')
      return { statuses: [{ ...STATUS_OK, nodeId: 'root' }] }
    })
    const getNodeDetail = vi.fn<WorkflowClientApi['getNodeDetail']>(async () => {
      detailCalls += 1
      if (detailCalls === 1)
        throw new WorkflowClientError('decision-flow/node-not-found', { nodeId: 'root' })
      return detailForRoot
    })
    const api = fakeApi({ openWorkflow, reconcileRoot, getSessionStatuses, getNodeDetail })
    await render(
      <WorkflowView
        t={translator('en')}
        api={api}
        workflowId={projection.workflow.workflowId}
        workspaceId="ws-a"
        colorScheme="light"
        pollIntervalMs={60_000}
        jumpTimeoutMs={150}
        onBack={vi.fn()}
      />
    )
    await flush(6)
    expect(byTestId('dfc-reconcile-error').textContent).toContain('Reconcile state')
    expect(byTestId('dfc-workflow-stages').textContent).toBe('No stages defined')
    expect(queryTestId('dfc-workflow-description')).toBeNull()
    // Status query failed: nodes show unknown rather than idle/missing.
    expect(byTestId('dfc-board-node-root').getAttribute('data-native-status')).toBe('unknown')
    // Selecting the node: first detail query fails, explicit retry succeeds.
    await click(byTestId('dfc-board-node-root').querySelector('button'))
    await flush(4)
    expect(byTestId('dfc-detail-error').textContent).toContain('Failed to load node detail')
    const retryDetail = byTestId('dfc-detail-error').querySelector('button')
    await click(retryDetail)
    await flush(4)
    expect(queryTestId('dfc-detail-error')).toBeNull()
    expect(byTestId('dfc-node-detail').textContent).toContain('Root R')
    // Status error is still explicit in the detail and disables native jump.
    expect(byTestId('dfc-detail-status-error').textContent).toContain('Native status query failed')
    expect(byTestId('dfc-detail-native-status').textContent).toBe('Unknown')
    expect(byTestId<HTMLButtonElement>('dfc-native-jump').disabled).toBe(true)
    // Manual refresh re-queries statuses and detail, clearing the status error.
    const detailBefore = detailCalls
    await click(byTestId('dfc-detail-refresh'))
    await flush(6)
    expect(statusCalls).toBeGreaterThanOrEqual(2)
    expect(detailCalls).toBeGreaterThan(detailBefore)
    expect(queryTestId('dfc-detail-status-error')).toBeNull()
    expect(byTestId('dfc-detail-native-status').textContent).toBe('Idle')
    expect(byTestId('dfc-detail-session-availability').textContent).toBe('Available')
    expect(queryTestId('dfc-detail-drift')).toBeNull()
    // Closing returns to the board with no detail panel.
    await click(byTestId('dfc-detail-close'))
    await flush(2)
    expect(queryTestId('dfc-node-detail')).toBeNull()
  })

  it('renders the root creation form for an empty workflow and tolerates a rootNodeId without a matching node', async () => {
    const emptyProjection = sampleProjection({
      nodes: [],
      edges: [],
      rootNodeId: 'missing-root-node',
    })
    const emptyRoot: RootStateDto = {
      root: null,
      operation: null,
      recovery: { inProgress: false, retry: 'none', resumeKnownSession: false, adoptable: false },
      ready: false,
    }
    const api = fakeApi({
      openWorkflow: vi.fn(async () => emptyProjection),
      reconcileRoot: vi.fn(async () => emptyRoot),
    })
    await render(
      <WorkflowView
        t={translator('en')}
        api={api}
        workflowId={emptyProjection.workflow.workflowId}
        workspaceId="ws-a"
        colorScheme="light"
        onBack={vi.fn()}
      />
    )
    await flush(5)
    expect(byTestId('dfc-root-create')).toBeDefined()
    expect(queryTestId('dfc-board')).toBeNull()
    expect(queryTestId('dfc-node-detail')).toBeNull()
  })
})

describe('root creation and workflow creation error branches', () => {
  it('surfaces create, reconcile, retry, candidate-list and adopt failures with localized messages', async () => {
    const failed = rootState({
      root: {
        nodeId: '00000000-0000-4000-8000-0000000000c1',
        title: 'Root node',
        goal: 'Design',
        constraints: [],
        stageId: null,
        phase: 'failed',
        health: 'recovery_required',
        nativeSessionId: null,
      },
      operation: {
        operationId: '00000000-0000-4000-8000-0000000000d1',
        state: 'failed',
        lastErrorCode: 'ROOT_PROVISIONING_FAILED',
        lastErrorParams: { stage: 'directory', reason: 'storage-error' },
        stage: 'directory',
        nativeRefKnown: false,
      },
      recovery: { inProgress: false, retry: 'direct', resumeKnownSession: false, adoptable: true },
      ready: false,
    })
    const createRoot = vi
      .fn<WorkflowClientApi['createRoot']>()
      .mockRejectedValue(new WorkflowClientError('decision-flow/operation-conflict'))
    const reconcileRoot = vi
      .fn<WorkflowClientApi['reconcileRoot']>()
      .mockRejectedValue(
        new WorkflowClientError('decision-flow/storage-error', { reason: 'database_corrupt' })
      )
    const retryRoot = vi
      .fn<WorkflowClientApi['retryRoot']>()
      .mockRejectedValue(new WorkflowClientError('decision-flow/recovery-required'))
    const listRootCandidates = vi
      .fn<WorkflowClientApi['listRootCandidates']>()
      .mockRejectedValue(new WorkflowClientError('decision-flow/host-error'))
    const adoptRootCandidate = vi
      .fn<WorkflowClientApi['adoptRootCandidate']>()
      .mockRejectedValue(new WorkflowClientError('decision-flow/native-session-already-bound'))
    const api = fakeApi({
      createRoot,
      reconcileRoot,
      retryRoot,
      listRootCandidates,
      adoptRootCandidate,
    })
    // Form failure.
    await render(<RootCreate {...rootProps(api)} />)
    await typeInto('dfc-root-title', 'Root node')
    await typeInto('dfc-root-goal', 'Design')
    await click(byTestId('dfc-root-submit'))
    await flush(3)
    expect(byTestId('dfc-root-error').textContent).toContain('idempotency key')
    // Failure state actions.
    await render(<RootCreate {...rootProps(api, { rootState: failed })} />)
    await click(byTestId('dfc-root-reconcile'))
    await flush(3)
    expect(byTestId('dfc-root-error').textContent).toContain('Storage operation failed')
    await click(byTestId('dfc-root-retry'))
    await flush(3)
    expect(byTestId('dfc-root-error').textContent).toContain('outcome is unknown')
    await click(byTestId('dfc-root-find-candidates'))
    await flush(3)
    expect(byTestId('dfc-root-error').textContent).toContain('host operation failed')
    expect(queryTestId('dfc-root-candidates')).toBeNull()
    // Candidate adoption failure: list once successfully, select, adopt fails.
    listRootCandidates.mockResolvedValueOnce({
      candidates: [
        {
          sessionId: 'candidate-1',
          running: false,
          blank: true,
          agentAvailable: true,
          updatedAt: 1700000000000,
        },
      ],
    })
    await click(byTestId('dfc-root-find-candidates'))
    await flush(3)
    await click(byTestId('dfc-root-candidate-candidate-1'))
    await click(byTestId('dfc-root-adopt'))
    await flush(3)
    expect(byTestId('dfc-root-error').textContent).toContain('already occupied')
    // Hide candidates returns to recovery actions.
    await click(byTestId('dfc-root-hide-candidates'))
    expect(queryTestId('dfc-root-candidates')).toBeNull()
  })

  it('reports begin and picker failures in the workflow creation form', async () => {
    const pickDirectory = vi
      .fn<() => Promise<string | null>>()
      .mockRejectedValue(new Error('picker failed'))
    const beginWorkflowCreation = vi
      .fn<WorkflowClientApi['beginWorkflowCreation']>()
      .mockRejectedValue(new WorkflowClientError('decision-flow/validation-nope'))
    await render(
      <WorkflowCreate
        t={translator('en')}
        api={fakeApi({ beginWorkflowCreation })}
        workspaceOptions={WORKSPACES}
        pickDirectory={pickDirectory}
        onWorkspaceRegistered={vi.fn()}
        onCreated={vi.fn()}
        onCancel={vi.fn()}
      />
    )
    const radios = container.querySelectorAll<HTMLInputElement>('input[name="dfc-location-mode"]')
    await click(radios[1] ?? null)
    await click(byTestId('dfc-pick-folder'))
    await flush(3)
    expect(byTestId('dfc-create-error').textContent).toContain('host operation failed')
    await typeInto('dfc-workspace-select', 'ws-a')
    await typeInto('dfc-create-title', 'Title')
    await click(byTestId('dfc-preview-create'))
    await flush(3)
    expect(byTestId('dfc-create-error').textContent).toContain('Could not create the preview')
  })

  it('sorts title-desc and modified-asc, and labels unknown workspaces and untitled workflows', async () => {
    const unknownItems: readonly WorkflowListItemDto[] = [
      {
        workflowId: '00000000-0000-4000-8000-000000000011',
        workspaceId: 'ws-unknown',
        title: null,
        lifecycle: null,
        modifiedAt: null,
        lastOpenedAt: null,
        updatedAt: '2026-12-30T10:00:00.000Z',
      },
      {
        workflowId: '00000000-0000-4000-8000-000000000012',
        workspaceId: 'ws-unknown',
        title: 'Zeta',
        lifecycle: 'active',
        modifiedAt: '2026-12-30T09:00:00.000Z',
        lastOpenedAt: null,
        updatedAt: '2026-12-30T09:00:00.000Z',
      },
    ]
    await render(
      <WorkflowListView
        t={translator('en')}
        api={fakeApi({ listWorkflows: vi.fn(async () => ({ workflows: unknownItems })) })}
        workspaceOptions={[]}
        workspaceError={null}
        onRetryWorkspaces={vi.fn()}
        onOpen={vi.fn()}
        onCreate={vi.fn()}
      />
    )
    await flush(4)
    expect(container.textContent).toContain('Unknown Workspace')
    expect(container.textContent).toContain('(no cached title)')
    expect(container.textContent).toContain('Never opened')
    await typeInto('dfc-workflow-sort', 'modifiedAsc')
    let ordered = [...container.querySelectorAll('[data-testid^="dfc-workflow-item-"]')].map(
      (item) => item.getAttribute('data-testid')
    )
    expect(ordered).toEqual([
      'dfc-workflow-item-00000000-0000-4000-8000-000000000011',
      'dfc-workflow-item-00000000-0000-4000-8000-000000000012',
    ])
    await typeInto('dfc-workflow-sort', 'titleDesc')
    ordered = [...container.querySelectorAll('[data-testid^="dfc-workflow-item-"]')].map((item) =>
      item.getAttribute('data-testid')
    )
    expect(ordered).toEqual([
      'dfc-workflow-item-00000000-0000-4000-8000-000000000012',
      'dfc-workflow-item-00000000-0000-4000-8000-000000000011',
    ])
    await typeInto('dfc-workflow-sort', 'modifiedDesc')
    // Unknown lifecycle renders a fallback label without translating user content.
    expect(
      byTestId('dfc-workflow-item-00000000-0000-4000-8000-000000000011').textContent
    ).toContain('Unknown')
  })
})
