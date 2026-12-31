import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openGlobalPersistence } from '../../../src/index.js'
import { sha256Digest } from '../../../src/infrastructure/crypto/sha256-digest.js'
import { SqliteWorkflowCreationRepository } from '../../../src/infrastructure/db/repositories/workflow-creation-repository.js'
import type { AppError } from '../../../src/shared/errors/index.js'
import type { WorkflowId } from '../../../src/shared/ids.js'
import { createTempDir, removeTempDir, TestClock, testPaths } from '../../helpers/db-fixtures.js'
import { testId, testUuid, unwrap } from '../../helpers/fixtures.js'

let tempDir = ''
let clock: TestClock

beforeEach(() => {
  tempDir = createTempDir('dfc-creation-repo-')
  clock = new TestClock()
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

const DIGEST_A = sha256Digest.sha256Hex('payload-a')
const DIGEST_B = sha256Digest.sha256Hex('payload-b')

function createInput(overrides: Record<string, unknown> = {}) {
  const workflowId = (overrides['workflowId'] ?? testId.workflow(1)) as WorkflowId
  return {
    token: (overrides['token'] ?? testUuid(9001)) as string,
    idempotencyKey: (overrides['idempotencyKey'] ?? 'create-key-1') as string,
    requestDigest: (overrides['requestDigest'] ?? DIGEST_A) as string,
    workflowId,
    workspaceId: 'ws-1',
    rootPath: (overrides['rootPath'] ?? `C:/work/.decision-flow/workflows/${workflowId}`) as string,
    pathKey: (overrides['pathKey'] ?? `c:/work/.decision-flow/workflows/${workflowId}`) as string,
    payload: {
      title: 'Architecture review',
      description: 'Pick one',
      implementationMode: 'manual' as const,
      acceptanceMode: 'automatic' as const,
      stages: ['Discovery', 'Decision'],
    },
    createdAt: clock.now(),
  }
}

describe('SqliteWorkflowCreationRepository', () => {
  it('creates draft intents idempotently, detects payload/path conflicts and exposes lookups and recoverable listing', async () => {
    const paths = testPaths(join(tempDir, 'dsh-home'))
    const persistence = unwrap(
      await openGlobalPersistence({ clock, pathsService: paths, busyTimeoutMs: 100 })
    )
    try {
      const repo = new SqliteWorkflowCreationRepository(persistence.connection)
      const input = createInput()
      const first = unwrap(repo.createOrGet(input))
      expect(first.created).toBe(true)
      expect(first.record).toMatchObject({
        token: input.token,
        idempotencyKey: input.idempotencyKey,
        requestDigest: DIGEST_A,
        workflowId: input.workflowId,
        workspaceId: 'ws-1',
        rootPath: input.rootPath,
        pathKey: input.pathKey,
        state: 'draft',
        revision: 0,
        stagingId: null,
        publishManifestHash: null,
        result: null,
        error: null,
        payload: input.payload,
      })
      const repeated = unwrap(repo.createOrGet({ ...input, token: testUuid(9002) }))
      expect(repeated.created).toBe(false)
      expect(repeated.record.token).toBe(input.token)
      const conflict = expectErrorCode(
        repo.createOrGet({ ...input, requestDigest: DIGEST_B }),
        'OPERATION_IDEMPOTENCY_CONFLICT'
      )
      expect(conflict.params).toEqual({ existingOperationId: input.workflowId })
      // A different idempotency key cannot reuse the same planned root/path key.
      const pathConflict = expectErrorCode(
        repo.createOrGet({
          ...createInput({
            token: testUuid(9003),
            idempotencyKey: 'other-key',
            workflowId: testId.workflow(2),
          }),
          rootPath: input.rootPath,
          pathKey: input.pathKey,
        }),
        'DESTINATION_EXISTS'
      )
      expect(pathConflict.params).toEqual({ targetPathKey: input.pathKey })

      expect(unwrap(repo.getByToken(input.token))?.workflowId).toBe(input.workflowId)
      expect(unwrap(repo.getByToken('not-a-uuid'))).toBeNull()
      expect(unwrap(repo.getByIdempotencyKey(input.idempotencyKey))?.token).toBe(input.token)
      expect(unwrap(repo.getByPathKey(input.pathKey))?.token).toBe(input.token)
      expect(unwrap(repo.list())).toHaveLength(1)
      // Draft intents are not recovery candidates: they have no files and are not workflows.
      expect(unwrap(repo.listRecoverable())).toEqual([])

      // Validation failures are rejected with safe field names.
      expectErrorCode(repo.createOrGet({ ...input, requestDigest: 'short' }), 'INVALID_REQUEST')
      expectErrorCode(repo.getByIdempotencyKey(''), 'INVALID_REQUEST')
      expectErrorCode(repo.getByPathKey(''), 'INVALID_REQUEST')
      expectErrorCode(
        repo.transition({
          token: 'not-a-uuid',
          expectedRevision: 0 as never,
          to: 'pending',
          updatedAt: clock.now(),
        }),
        'INVALID_REQUEST'
      )
    } finally {
      persistence.connection.close()
    }
  })

  it('enforces state transitions and CAS revisions, records staging/publish evidence and error/result payloads', async () => {
    const paths = testPaths(join(tempDir, 'dsh-home'))
    const persistence = unwrap(
      await openGlobalPersistence({ clock, pathsService: paths, busyTimeoutMs: 100 })
    )
    try {
      const repo = new SqliteWorkflowCreationRepository(persistence.connection)
      const input = createInput({
        idempotencyKey: 'transition-key',
        token: testUuid(9100),
        workflowId: testId.workflow(5),
      })
      const created = unwrap(repo.createOrGet(input)).record
      // draft -> publishing is not allowed.
      expectErrorCode(
        repo.transition({
          token: created.token,
          expectedRevision: created.revision,
          to: 'publishing',
          updatedAt: clock.now(),
        }),
        'INVALID_REQUEST'
      )
      // Invalid error shape is rejected before mutation.
      expectErrorCode(
        repo.transition({
          token: created.token,
          expectedRevision: created.revision,
          to: 'failed',
          updatedAt: clock.now(),
          error: { code: 'NOT_A_CODE', params: {} } as never,
        }),
        'INVALID_REQUEST'
      )
      const pending = unwrap(
        repo.transition({
          token: created.token,
          expectedRevision: 0 as never,
          to: 'pending',
          updatedAt: clock.now(),
        })
      )
      expect(pending.state).toBe('pending')
      expect(pending.revision).toBe(1)
      expectErrorCode(
        repo.transition({
          token: created.token,
          expectedRevision: 0 as never,
          to: 'pending',
          updatedAt: clock.now(),
        }),
        'CONFLICT_REVISION'
      )
      expect(unwrap(repo.listRecoverable()).map((record) => record.token)).toEqual([created.token])

      const withEvidence = unwrap(
        repo.updateEvidence({
          token: created.token,
          expectedRevision: pending.revision,
          stagingId: 'stg-0123456789abcdef0123456789abcdef',
          publishManifestHash: DIGEST_B,
          updatedAt: clock.now(),
        })
      )
      expect(withEvidence).toMatchObject({
        stagingId: 'stg-0123456789abcdef0123456789abcdef',
        publishManifestHash: DIGEST_B,
        revision: 2,
      })
      expectErrorCode(
        repo.updateEvidence({
          token: created.token,
          expectedRevision: pending.revision,
          stagingId: 'bad',
          updatedAt: clock.now(),
        }),
        'INVALID_REQUEST'
      )
      expectErrorCode(
        repo.updateEvidence({
          token: created.token,
          expectedRevision: withEvidence.revision,
          publishManifestHash: 'zz',
          updatedAt: clock.now(),
        }),
        'INVALID_REQUEST'
      )
      expectErrorCode(
        repo.updateEvidence({
          token: 'not-a-uuid',
          expectedRevision: 0 as never,
          updatedAt: clock.now(),
        }),
        'INVALID_REQUEST'
      )
      expectErrorCode(
        repo.updateEvidence({
          token: testUuid(9999),
          expectedRevision: 0 as never,
          updatedAt: clock.now(),
        }),
        'INVALID_REQUEST'
      )
      expectErrorCode(
        repo.updateEvidence({
          token: created.token,
          expectedRevision: 0 as never,
          updatedAt: clock.now(),
        }),
        'CONFLICT_REVISION'
      )

      const publishing = unwrap(
        repo.transition({
          token: created.token,
          expectedRevision: withEvidence.revision,
          to: 'publishing',
          updatedAt: clock.now(),
        })
      )
      const failed = unwrap(
        repo.transition({
          token: created.token,
          expectedRevision: publishing.revision,
          to: 'failed',
          updatedAt: clock.now(),
          error: {
            code: 'DATABASE_CORRUPT',
            params: { databaseKind: 'global', reason: 'unreadable' },
          },
        })
      )
      expect(failed.error).toEqual({
        code: 'DATABASE_CORRUPT',
        params: { databaseKind: 'global', reason: 'unreadable' },
      })
      expect(unwrap(repo.listRecoverable())).toEqual([])
      // Failed intents can be explicitly re-confirmed back to pending, clearing the error.
      const repending = unwrap(
        repo.transition({
          token: created.token,
          expectedRevision: failed.revision,
          to: 'pending',
          updatedAt: clock.now(),
        })
      )
      expect(repending.error).toBeNull()
      // pending -> recovery_required preserves the error when supplied.
      const recovery = unwrap(
        repo.transition({
          token: created.token,
          expectedRevision: repending.revision,
          to: 'recovery_required',
          updatedAt: clock.now(),
          error: {
            code: 'DATABASE_CORRUPT',
            params: { databaseKind: 'global', reason: 'unreadable' },
          },
        })
      )
      expect(recovery.error?.code).toBe('DATABASE_CORRUPT')
      expect(unwrap(repo.listRecoverable()).map((record) => record.token)).toEqual([created.token])
      const result = {
        workflowId: input.workflowId,
        workspaceId: input.workspaceId,
        rootPath: input.rootPath,
        title: input.payload.title,
      }
      const succeeded = unwrap(
        repo.transition({
          token: created.token,
          expectedRevision: recovery.revision,
          to: 'succeeded',
          updatedAt: clock.now(),
          result,
        })
      )
      expect(succeeded).toMatchObject({ state: 'succeeded', result, error: null })
      expect(unwrap(repo.listRecoverable())).toEqual([])
      // Terminal state rejects further transitions.
      expectErrorCode(
        repo.transition({
          token: created.token,
          expectedRevision: succeeded.revision,
          to: 'failed',
          updatedAt: clock.now(),
        }),
        'INVALID_REQUEST'
      )
      unwrap(repo.delete(created.token))
      expect(unwrap(repo.getByToken(created.token))).toBeNull()
      expectErrorCode(repo.delete('bad-token'), 'INVALID_REQUEST')
    } finally {
      persistence.connection.close()
    }
  })
})
