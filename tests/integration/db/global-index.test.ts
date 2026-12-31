import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  normalizePathKey,
  openGlobalPersistence,
  openWorkflowPersistence,
  type AppError,
} from '../../../src/index.js'
import {
  createTempDir,
  removeTempDir,
  seedWorkflow,
  TestClock,
  testPaths,
} from '../../helpers/db-fixtures.js'
import { FIXED_TIMESTAMP, testId, unwrap } from '../../helpers/fixtures.js'

let tempDir = ''

beforeEach(() => {
  tempDir = createTempDir()
})

afterEach(() => {
  removeTempDir(tempDir)
})

function expectErrorCode(
  result: { readonly ok: boolean; readonly error?: AppError },
  code: string
): AppError {
  expect(result.ok).toBe(false)
  if (result.ok || result.error === undefined) throw new Error('expected failure')
  expect(result.error.code).toBe(code)
  return result.error
}

describe('global workflow index repository', () => {
  it('enforces root/path uniqueness and refreshes caches without touching authoritative workflow data', async () => {
    const clock = new TestClock()
    const pathsService = testPaths(join(tempDir, 'dsh-home'))
    const global = unwrap(await openGlobalPersistence({ clock, pathsService, busyTimeoutMs: 100 }))
    const workflowRoot = join(tempDir, 'workflow')
    const workflowStore = unwrap(
      await openWorkflowPersistence({
        clock,
        pathsService,
        rootPath: workflowRoot,
        mode: 'create',
        busyTimeoutMs: 100,
      })
    )
    try {
      const { workflow, rootNode } = seedWorkflow(workflowStore)
      const rootPath = workflowStore.paths.rootPath
      const pathKey = normalizePathKey(rootPath)
      const index = unwrap(
        global.workflowIndex.upsert({
          workflowId: workflow.id,
          workspaceId: workflow.workspaceId,
          rootPath,
          pathKey,
          labelCache: 'Stale cache label',
          lifecycleCache: 'active',
          modifiedAtCache: FIXED_TIMESTAMP,
          lastOpenedAt: null,
          updatedAt: FIXED_TIMESTAMP,
        })
      )
      expect(index.workflowId).toBe(workflow.id)
      expect(unwrap(global.workflowIndex.get(workflow.id))).toEqual(index)
      expect(unwrap(global.workflowIndex.findByPathKey(pathKey))).toEqual(index)
      expect(unwrap(global.workflowIndex.list())).toHaveLength(1)

      const duplicateRoot = global.workflowIndex.upsert({
        workflowId: testId.workflow(2),
        workspaceId: 'workspace-1',
        rootPath,
        pathKey: normalizePathKey(join(tempDir, 'other-root')),
        labelCache: null,
        lifecycleCache: null,
        modifiedAtCache: null,
        lastOpenedAt: null,
        updatedAt: FIXED_TIMESTAMP,
      })
      const rootError = expectErrorCode(duplicateRoot, 'INVALID_REQUEST')
      expect(rootError.params).toMatchObject({ field: 'workflow_index.rootPath' })

      const duplicatePathKey = global.workflowIndex.upsert({
        workflowId: testId.workflow(3),
        workspaceId: 'workspace-1',
        rootPath: join(tempDir, 'different-root'),
        pathKey,
        labelCache: null,
        lifecycleCache: null,
        modifiedAtCache: null,
        lastOpenedAt: null,
        updatedAt: FIXED_TIMESTAMP,
      })
      expectErrorCode(duplicatePathKey, 'INVALID_REQUEST')
      expect(unwrap(global.workflowIndex.list())).toHaveLength(1)

      // Business changes are authoritative in the workflow database.
      const updatedWorkflow = unwrap(
        workflowStore.workflow.updateWorkflow(
          workflow.id,
          workflow.revision,
          { title: 'Authoritative title', lifecycle: 'completed' },
          FIXED_TIMESTAMP
        )
      )
      expect(updatedWorkflow.revision).toBe(1)
      expect(updatedWorkflow.title).toBe('Authoritative title')
      // Global cache is stale and does not override the workflow row.
      expect(unwrap(global.workflowIndex.get(workflow.id))?.labelCache).toBe('Stale cache label')
      expect(unwrap(workflowStore.workflow.getWorkflow(workflow.id))?.title).toBe(
        'Authoritative title'
      )

      const refreshed = unwrap(
        global.workflowIndex.updateCache(
          workflow.id,
          {
            labelCache: updatedWorkflow.title,
            lifecycleCache: updatedWorkflow.lifecycle,
            modifiedAtCache: FIXED_TIMESTAMP,
            lastOpenedAt: FIXED_TIMESTAMP,
          },
          FIXED_TIMESTAMP
        )
      )
      expect(refreshed).toMatchObject({
        labelCache: 'Authoritative title',
        lifecycleCache: 'completed',
        lastOpenedAt: FIXED_TIMESTAMP,
      })
      expect(unwrap(workflowStore.workflow.getWorkflow(workflow.id))).toEqual(updatedWorkflow)

      const staleWorkflow = workflowStore.workflow.updateWorkflow(
        workflow.id,
        0 as never,
        { title: 'Should not write' },
        FIXED_TIMESTAMP
      )
      const staleWorkflowError = expectErrorCode(staleWorkflow, 'CONFLICT_REVISION')
      expect(staleWorkflowError.params).toMatchObject({
        entity: 'workflow',
        expected: 0,
        actual: 1,
      })
      expect(unwrap(workflowStore.workflow.getWorkflow(workflow.id))?.title).toBe(
        'Authoritative title'
      )

      const updatedNode = unwrap(
        workflowStore.workflow.updateNode(
          rootNode.id,
          rootNode.revision,
          { title: 'Renamed root', constraints: ['updated constraint'] },
          FIXED_TIMESTAMP
        )
      )
      expect(updatedNode.revision).toBe(1)
      const staleNode = workflowStore.workflow.updateNode(
        rootNode.id,
        0 as never,
        { title: 'Should not write either' },
        FIXED_TIMESTAMP
      )
      const staleNodeError = expectErrorCode(staleNode, 'CONFLICT_REVISION')
      expect(staleNodeError.params).toMatchObject({ entity: 'node', expected: 0, actual: 1 })
      expect(unwrap(workflowStore.workflow.getNode(rootNode.id))).toMatchObject({
        title: 'Renamed root',
        constraints: ['updated constraint'],
        revision: 1,
      })

      // Re-upserting the same workflow moves its locator atomically.
      const moved = unwrap(
        global.workflowIndex.upsert({
          ...refreshed,
          rootPath: join(tempDir, 'moved-root'),
          pathKey: normalizePathKey(join(tempDir, 'moved-root')),
          updatedAt: FIXED_TIMESTAMP,
        })
      )
      expect(moved.rootPath).toBe(join(tempDir, 'moved-root'))
      expect(unwrap(global.workflowIndex.list())).toHaveLength(1)
      expect(unwrap(global.workflowIndex.findByPathKey(pathKey))).toBeNull()
    } finally {
      workflowStore.connection.close()
      global.connection.close()
    }
  })
})
