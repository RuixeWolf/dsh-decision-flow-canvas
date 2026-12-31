import { describe, expect, it } from 'vitest'
import DecisionFlowService from '../../src/plugin/index.js'
import { appError } from '../../src/shared/errors/error.js'
import { testUuid } from '../helpers/fixtures.js'

/**
 * Typert invokes a `direct` Host method through the Cordis service proxy. A JS
 * `#private` helper called from the handler then fails the brand check on the
 * proxy receiver (observed in the real rc.2 Desktop). These tests call the
 * handlers with a Proxy receiver so that pattern can never come back unnoticed.
 */
function proxiedService(runtime: unknown): DecisionFlowService {
  const target = Object.create(DecisionFlowService.prototype) as Record<string, unknown>
  Object.defineProperty(target, 'runtimePromise', {
    value: Promise.resolve(runtime),
    writable: true,
  })
  return new Proxy(target, {}) as unknown as DecisionFlowService
}

describe('DecisionFlowService P2 handlers through a proxy receiver', () => {
  it('executes successful P2 handlers and returns closed DTOs', async () => {
    const runtime = {
      workspaces: {
        listOptions: async () => ({
          ok: true as const,
          value: [{ workspaceId: 'ws-1', title: 'Workspace', mainDirectory: 'C:\\work' }],
        }),
      },
      queries: {
        listWorkflows: async () => ({ ok: true as const, value: { workflows: [] } }),
      },
    }
    const service = proxiedService(runtime)
    await expect(service.workspaceOptions({ _view: 'options' })).resolves.toEqual({
      options: [{ workspaceId: 'ws-1', title: 'Workspace', mainDirectory: 'C:\\work' }],
    })
    await expect(service.listWorkflows({ _view: 'all' })).resolves.toEqual({ workflows: [] })
  })

  it('maps an AppError from a proxied handler to the namespaced RemoteError', async () => {
    const runtime = {
      queries: {
        getNodeDetail: async () => ({
          ok: false as const,
          error: appError('NODE_NOT_FOUND', { nodeId: testUuid(11) }),
        }),
      },
    }
    const service = proxiedService(runtime)
    await expect(
      service.getNodeDetail({
        workflowId: testUuid(12),
        workspaceId: 'ws-1',
        nodeId: testUuid(11),
      })
    ).rejects.toMatchObject({ code: 'decision-flow/node-not-found', isDSHRemoteError: true })
  })

  it('creates the runtime lazily on first P2 use and retries after a transient creation failure', async () => {
    const runtime = {
      workspaces: { listOptions: async () => ({ ok: true as const, value: [] }) },
    }
    const target = Object.create(DecisionFlowService.prototype) as Record<string, unknown>
    let attempts = 0
    target.createRuntime = async () => {
      attempts += 1
      if (attempts === 1) throw new Error('services not ready yet')
      return runtime
    }
    const service = new Proxy(target, {}) as unknown as DecisionFlowService
    expect(attempts).toBe(0)
    await expect(service.workspaceOptions({ _view: 'options' })).rejects.toMatchObject({
      code: 'decision-flow/host-unavailable',
    })
    await expect(service.workspaceOptions({ _view: 'options' })).resolves.toEqual({ options: [] })
    await expect(service.workspaceOptions({ _view: 'options' })).resolves.toEqual({ options: [] })
    expect(attempts).toBe(2)
  })
})
