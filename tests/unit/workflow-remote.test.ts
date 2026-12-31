import { describe, expect, it, vi } from 'vitest'
import {
  en,
  errorMessageKey,
  localizedErrorText,
  missingDictionaryKeys,
  translateClient,
  translateErrorMessage,
  zh,
} from '../../src/client/i18n.js'
import {
  createWorkflowClientApi,
  WorkflowClientError,
  workflowErrorOf,
  type WorkflowRemoteNamespace,
} from '../../src/client/workflow-api.js'
import {
  errorInfo,
  errorText,
  formatEpochMillis,
  formatTimestamp,
  localText,
  makeIdempotencyKey,
} from '../../src/client/workflow/ui-utils.js'
import { toAnyRemoteError } from '../../src/plugin/remote-errors.js'
import { appError } from '../../src/shared/errors/index.js'
import { mapAppErrorToRemote } from '../../src/shared/remote/errors.js'
import {
  validateAdoptRootCandidateRequest,
  validateBeginWorkflowCreationRequest,
  validateConfirmWorkflowCreationRequest,
  validateConstraints,
  validateCreateRootRequest,
  validateGetNodeDetailRequest,
  validateGetSessionStatusesRequest,
  validateListRootCandidatesRequest,
  validateListWorkflowsRequest,
  validateOpenWorkflowRequest,
  validateReconcileRootRequest,
  validateRegisterWorkspaceFolderRequest,
  validateRetryRootRequest,
  validateWorkflowMetadata,
  validateWorkspaceOptionsRequest,
} from '../../src/shared/remote/workflow.js'
import { testUuid } from '../helpers/fixtures.js'

const WORKFLOW_ID = testUuid(1001)
const WORKSPACE_ID = 'workspace-1'
const NODE_ID = testUuid(1002)
const STAGE_ID = testUuid(1003)
const SESSION_ID = 'session-real-42'

const BASE_BEGIN = {
  idempotencyKey: 'create-1',
  workspaceId: WORKSPACE_ID,
  title: 'Architecture review',
  description: 'Pick an approach',
  implementationMode: 'manual',
  acceptanceMode: 'automatic',
  stages: ['Discovery', 'Decision'],
}

const BASE_ROOT = {
  workflowId: WORKFLOW_ID,
  workspaceId: WORKSPACE_ID,
  idempotencyKey: 'root-1',
  title: 'Root node',
  goal: 'Design the system',
  constraints: ['Keep it small'],
  stageId: STAGE_ID,
}

describe('P2 workflow request validation', () => {
  it('accepts closed valid requests and returns normalized copies', () => {
    expect(validateWorkspaceOptionsRequest({ _view: 'options' })).toEqual({
      ok: true,
      value: { _view: 'options' },
    })
    expect(
      validateRegisterWorkspaceFolderRequest({ directory: 'C:\\work\\empty', title: null })
    ).toEqual({
      ok: true,
      value: { directory: 'C:\\work\\empty', title: null },
    })
    expect(
      validateRegisterWorkspaceFolderRequest({ directory: '/home/user/empty', title: 'Dedicated' })
    ).toEqual({
      ok: true,
      value: { directory: '/home/user/empty', title: 'Dedicated' },
    })
    expect(validateListWorkflowsRequest({ _view: 'all' })).toEqual({
      ok: true,
      value: { _view: 'all' },
    })
    expect(
      validateOpenWorkflowRequest({ workflowId: WORKFLOW_ID, workspaceId: WORKSPACE_ID }).ok
    ).toBe(true)
    expect(validateBeginWorkflowCreationRequest(BASE_BEGIN)).toEqual({
      ok: true,
      value: BASE_BEGIN,
    })
    expect(validateConfirmWorkflowCreationRequest({ token: testUuid(1004) }).ok).toBe(true)
    expect(validateCreateRootRequest(BASE_ROOT)).toEqual({
      ok: true,
      value: { ...BASE_ROOT, stageId: STAGE_ID },
    })
    expect(validateCreateRootRequest({ ...BASE_ROOT, stageId: null }).ok).toBe(true)
    expect(
      validateRetryRootRequest({
        workflowId: WORKFLOW_ID,
        workspaceId: WORKSPACE_ID,
        nodeId: NODE_ID,
        idempotencyKey: 'retry-1',
        confirmNotCreated: true,
      }).ok
    ).toBe(true)
    expect(
      validateReconcileRootRequest({ workflowId: WORKFLOW_ID, workspaceId: WORKSPACE_ID }).ok
    ).toBe(true)
    expect(
      validateListRootCandidatesRequest({ workflowId: WORKFLOW_ID, workspaceId: WORKSPACE_ID }).ok
    ).toBe(true)
    expect(
      validateAdoptRootCandidateRequest({
        workflowId: WORKFLOW_ID,
        workspaceId: WORKSPACE_ID,
        nodeId: NODE_ID,
        candidateSessionId: SESSION_ID,
        idempotencyKey: 'adopt-1',
      }).ok
    ).toBe(true)
    expect(
      validateGetSessionStatusesRequest({
        workflowId: WORKFLOW_ID,
        workspaceId: WORKSPACE_ID,
        nodeIds: [NODE_ID],
      }).ok
    ).toBe(true)
    expect(
      validateGetNodeDetailRequest({
        workflowId: WORKFLOW_ID,
        workspaceId: WORKSPACE_ID,
        nodeId: NODE_ID,
      }).ok
    ).toBe(true)
    expect(validateWorkflowMetadata(BASE_BEGIN)).toEqual({ ok: true })
    expect(validateConstraints([])).toEqual({ ok: true })
  })

  it('rejects malformed, unknown and missing fields with safe field names and never echoes secrets', () => {
    const secret = 'sk-secret-value'
    const cases: readonly [
      string,
      () => { readonly ok: boolean; readonly field?: string; readonly reason?: string },
    ][] = [
      ['not-object', () => validateWorkspaceOptionsRequest(['options'])],
      ['unknown', () => validateBeginWorkflowCreationRequest({ ...BASE_BEGIN, token: secret })],
      ['missing', () => validateBeginWorkflowCreationRequest({ ...BASE_BEGIN, title: undefined })],
      ['bad-view', () => validateWorkspaceOptionsRequest({ _view: 'other' })],
      ['bad-list-view', () => validateListWorkflowsRequest({ _view: 'some' })],
      [
        'relative-dir',
        () => validateRegisterWorkspaceFolderRequest({ directory: 'relative/path', title: null }),
      ],
      [
        'bad-title',
        () =>
          validateRegisterWorkspaceFolderRequest({
            directory: '/tmp/empty',
            title: 'x'.repeat(201),
          }),
      ],
      ['title-empty', () => validateBeginWorkflowCreationRequest({ ...BASE_BEGIN, title: '   ' })],
      [
        'title-long',
        () => validateBeginWorkflowCreationRequest({ ...BASE_BEGIN, title: 'x'.repeat(201) }),
      ],
      [
        'desc-long',
        () =>
          validateBeginWorkflowCreationRequest({ ...BASE_BEGIN, description: 'x'.repeat(4001) }),
      ],
      [
        'gate',
        () => validateBeginWorkflowCreationRequest({ ...BASE_BEGIN, acceptanceMode: 'auto' }),
      ],
      [
        'stage-empty-name',
        () => validateBeginWorkflowCreationRequest({ ...BASE_BEGIN, stages: ['  '] }),
      ],
      [
        'stage-duplicate-nfc',
        () => validateBeginWorkflowCreationRequest({ ...BASE_BEGIN, stages: ['Step', ' step '] }),
      ],
      [
        'stage-count',
        () =>
          validateBeginWorkflowCreationRequest({
            ...BASE_BEGIN,
            stages: Array.from({ length: 21 }, (_v, i) => `S${i}`),
          }),
      ],
      [
        'key-long',
        () =>
          validateBeginWorkflowCreationRequest({ ...BASE_BEGIN, idempotencyKey: 'k'.repeat(201) }),
      ],
      [
        'key-control',
        () => validateBeginWorkflowCreationRequest({ ...BASE_BEGIN, idempotencyKey: 'k\n1' }),
      ],
      [
        'open-workflow-id',
        () => validateOpenWorkflowRequest({ workflowId: 'not-uuid', workspaceId: WORKSPACE_ID }),
      ],
      [
        'open-workspace',
        () => validateOpenWorkflowRequest({ workflowId: WORKFLOW_ID, workspaceId: '' }),
      ],
      ['confirm-token', () => validateConfirmWorkflowCreationRequest({ token: secret })],
      [
        'confirm-extra',
        () => validateConfirmWorkflowCreationRequest({ token: testUuid(1), extra: 1 }),
      ],
      ['root-title', () => validateCreateRootRequest({ ...BASE_ROOT, title: '' })],
      ['root-goal', () => validateCreateRootRequest({ ...BASE_ROOT, goal: '  ' })],
      [
        'root-constraints-type',
        () => validateCreateRootRequest({ ...BASE_ROOT, constraints: 'nope' }),
      ],
      [
        'root-constraints-count',
        () =>
          validateCreateRootRequest({
            ...BASE_ROOT,
            constraints: Array.from({ length: 21 }, () => 'c'),
          }),
      ],
      [
        'root-constraints-item',
        () => validateCreateRootRequest({ ...BASE_ROOT, constraints: [''] }),
      ],
      ['root-stage', () => validateCreateRootRequest({ ...BASE_ROOT, stageId: 'bad' })],
      [
        'retry-missing',
        () =>
          validateRetryRootRequest({
            workflowId: WORKFLOW_ID,
            workspaceId: WORKSPACE_ID,
            nodeId: NODE_ID,
            idempotencyKey: 'r',
          }),
      ],
      [
        'retry-confirm-type',
        () =>
          validateRetryRootRequest({
            workflowId: WORKFLOW_ID,
            workspaceId: WORKSPACE_ID,
            nodeId: NODE_ID,
            idempotencyKey: 'r',
            confirmNotCreated: 'yes',
          }),
      ],
      [
        'retry-node',
        () =>
          validateRetryRootRequest({
            workflowId: WORKFLOW_ID,
            workspaceId: WORKSPACE_ID,
            nodeId: 'nope',
            idempotencyKey: 'r',
            confirmNotCreated: false,
          }),
      ],
      [
        'reconcile-extra',
        () =>
          validateReconcileRootRequest({
            workflowId: WORKFLOW_ID,
            workspaceId: WORKSPACE_ID,
            extra: secret,
          }),
      ],
      [
        'adopt-candidate',
        () =>
          validateAdoptRootCandidateRequest({
            workflowId: WORKFLOW_ID,
            workspaceId: WORKSPACE_ID,
            nodeId: NODE_ID,
            candidateSessionId: 'bad id',
            idempotencyKey: 'a',
          }),
      ],
      [
        'adopt-key',
        () =>
          validateAdoptRootCandidateRequest({
            workflowId: WORKFLOW_ID,
            workspaceId: WORKSPACE_ID,
            nodeId: NODE_ID,
            candidateSessionId: SESSION_ID,
            idempotencyKey: '',
          }),
      ],
      [
        'statuses-count',
        () =>
          validateGetSessionStatusesRequest({
            workflowId: WORKFLOW_ID,
            workspaceId: WORKSPACE_ID,
            nodeIds: Array.from({ length: 201 }, () => NODE_ID),
          }),
      ],
      [
        'statuses-ids',
        () =>
          validateGetSessionStatusesRequest({
            workflowId: WORKFLOW_ID,
            workspaceId: WORKSPACE_ID,
            nodeIds: ['nope'],
          }),
      ],
      [
        'statuses-type',
        () =>
          validateGetSessionStatusesRequest({
            workflowId: WORKFLOW_ID,
            workspaceId: WORKSPACE_ID,
            nodeIds: 'nope',
          }),
      ],
      [
        'detail-node',
        () =>
          validateGetNodeDetailRequest({
            workflowId: WORKFLOW_ID,
            workspaceId: WORKSPACE_ID,
            nodeId: 'nope',
          }),
      ],
      [
        'detail-missing',
        () => validateGetNodeDetailRequest({ workflowId: WORKFLOW_ID, workspaceId: WORKSPACE_ID }),
      ],
    ]
    for (const [name, run] of cases) {
      const result = run()
      expect(result.ok, name).toBe(false)
      if (result.ok) continue
      expect(typeof result.field, name).toBe('string')
      expect(String(result.field).length, name).toBeLessThanOrEqual(60)
      expect(String(result.field), name).not.toContain(secret)
      expect(result.reason, name).toBeTruthy()
    }
  })

  it('applies the same closed-object rules to every validator: not-object, every missing field and unknown fields', () => {
    const valid: readonly [
      string,
      (input: unknown) => { readonly ok: boolean },
      Record<string, unknown>,
    ][] = [
      ['workspaceOptions', validateWorkspaceOptionsRequest, { _view: 'options' }],
      [
        'registerWorkspaceFolder',
        validateRegisterWorkspaceFolderRequest,
        { directory: '/tmp/empty', title: 'Named' },
      ],
      ['listWorkflows', validateListWorkflowsRequest, { _view: 'all' }],
      [
        'openWorkflow',
        validateOpenWorkflowRequest,
        { workflowId: WORKFLOW_ID, workspaceId: WORKSPACE_ID },
      ],
      ['begin', validateBeginWorkflowCreationRequest, { ...BASE_BEGIN }],
      ['confirm', validateConfirmWorkflowCreationRequest, { token: testUuid(3001) }],
      ['createRoot', validateCreateRootRequest, { ...BASE_ROOT }],
      [
        'retryRoot',
        validateRetryRootRequest,
        {
          workflowId: WORKFLOW_ID,
          workspaceId: WORKSPACE_ID,
          nodeId: NODE_ID,
          idempotencyKey: 'retry',
          confirmNotCreated: false,
        },
      ],
      [
        'reconcile',
        validateReconcileRootRequest,
        { workflowId: WORKFLOW_ID, workspaceId: WORKSPACE_ID },
      ],
      [
        'candidates',
        validateListRootCandidatesRequest,
        { workflowId: WORKFLOW_ID, workspaceId: WORKSPACE_ID },
      ],
      [
        'adopt',
        validateAdoptRootCandidateRequest,
        {
          workflowId: WORKFLOW_ID,
          workspaceId: WORKSPACE_ID,
          nodeId: NODE_ID,
          candidateSessionId: SESSION_ID,
          idempotencyKey: 'adopt',
        },
      ],
      [
        'statuses',
        validateGetSessionStatusesRequest,
        { workflowId: WORKFLOW_ID, workspaceId: WORKSPACE_ID, nodeIds: [] },
      ],
      [
        'detail',
        validateGetNodeDetailRequest,
        { workflowId: WORKFLOW_ID, workspaceId: WORKSPACE_ID, nodeId: NODE_ID },
      ],
    ]
    for (const [name, validate, sample] of valid) {
      expect(validate(sample).ok, `${name}:valid`).toBe(true)
      expect(validate(42), `${name}:not-object`).toMatchObject({
        ok: false,
        field: '$',
        reason: 'not-object',
      })
      expect(validate([]), `${name}:array`).toMatchObject({
        ok: false,
        field: '$',
        reason: 'not-object',
      })
      expect(validate({ ...sample, extra: 'x' }), `${name}:unknown`).toMatchObject({
        ok: false,
        field: 'extra',
        reason: 'unknown-field',
      })
      for (const key of Object.keys(sample)) {
        const missing: Record<string, unknown> = { ...sample }
        delete missing[key]
        expect(validate(missing), `${name}:missing:${key}`).toMatchObject({
          ok: false,
          field: key,
          reason: 'missing-field',
        })
      }
      // Invalid workflowId / workspaceId reference branches shared by six validators.
      if ('workflowId' in sample) {
        expect(validate({ ...sample, workflowId: 'bad' }), `${name}:workflowId`).toMatchObject({
          ok: false,
          field: 'workflowId',
          reason: 'invalid-value',
        })
        expect(validate({ ...sample, workspaceId: '' }), `${name}:workspaceId`).toMatchObject({
          ok: false,
          field: 'workspaceId',
          reason: 'invalid-value',
        })
      }
    }
    // Optional title: string accepted, overlong rejected; non-absolute / control-character paths rejected.
    expect(
      validateRegisterWorkspaceFolderRequest({ directory: '/tmp/empty', title: undefined })
    ).toEqual({
      ok: true,
      value: { directory: '/tmp/empty', title: null },
    })
    expect(
      validateRegisterWorkspaceFolderRequest({ directory: '/tmp/empty', title: 'x'.repeat(201) })
    ).toMatchObject({
      ok: false,
      field: 'title',
    })
    expect(
      validateRegisterWorkspaceFolderRequest({ directory: 'relative', title: null })
    ).toMatchObject({
      ok: false,
      field: 'directory',
    })
    expect(
      validateRegisterWorkspaceFolderRequest({ directory: '/tmp/bad\u0001path', title: null })
    ).toMatchObject({
      ok: false,
      field: 'directory',
    })
    expect(
      validateRegisterWorkspaceFolderRequest({ directory: '/tmp/empty', title: 'bad\u0001title' })
    ).toMatchObject({
      ok: false,
      field: 'title',
    })
    expect(validateCreateRootRequest({ ...BASE_ROOT, title: 'bad\u0001title' })).toMatchObject({
      ok: false,
      field: 'title',
    })
    expect(validateCreateRootRequest({ ...BASE_ROOT, constraints: ['ok', 7] })).toMatchObject({
      ok: false,
      field: 'constraints',
    })
    expect(
      validateCreateRootRequest({ ...BASE_ROOT, constraints: ['x'.repeat(501)] })
    ).toMatchObject({
      ok: false,
      field: 'constraints',
    })
    expect(validateCreateRootRequest({ ...BASE_ROOT, workflowId: 'bad' })).toMatchObject({
      ok: false,
      field: 'workflowId',
    })
    expect(validateCreateRootRequest({ ...BASE_ROOT, workspaceId: '' })).toMatchObject({
      ok: false,
      field: 'workspaceId',
    })
    expect(validateCreateRootRequest({ ...BASE_ROOT, idempotencyKey: '' })).toMatchObject({
      ok: false,
      field: 'idempotencyKey',
    })
    expect(validateCreateRootRequest({ ...BASE_ROOT, goal: '' })).toMatchObject({
      ok: false,
      field: 'goal',
    })
    expect(validateConfirmWorkflowCreationRequest({ token: 7 })).toMatchObject({
      ok: false,
      field: 'token',
    })
  })
})

describe('P2 Remote error mapping (safe params only)', () => {
  it('maps each new project error to a closed namespaced descriptor', () => {
    const cases: readonly [ReturnType<typeof appError>, string, Record<string, unknown>][] = [
      [
        appError('WORKFLOW_NOT_FOUND', { workflowId: WORKFLOW_ID }),
        'decision-flow/workflow-not-found',
        { workflowId: WORKFLOW_ID },
      ],
      [
        appError('NODE_NOT_FOUND', { nodeId: NODE_ID }),
        'decision-flow/node-not-found',
        { nodeId: NODE_ID },
      ],
      [
        appError('ROOT_ALREADY_EXISTS', { workflowId: WORKFLOW_ID }),
        'decision-flow/root-already-exists',
        { workflowId: WORKFLOW_ID },
      ],
      [
        appError('WORKSPACE_NOT_FOUND', { workspaceId: WORKSPACE_ID }),
        'decision-flow/workspace-not-found',
        { workspaceId: WORKSPACE_ID },
      ],
      [appError('WORKSPACE_NOT_EMPTY', {}), 'decision-flow/workspace-not-empty', {}],
      [
        appError('OPERATION_IDEMPOTENCY_CONFLICT', { existingOperationId: testUuid(1005) }),
        'decision-flow/operation-conflict',
        { existingOperationId: testUuid(1005) },
      ],
      [
        appError('RECOVERY_REQUIRED', { operationId: testUuid(1006), reason: 'unknown_outcome' }),
        'decision-flow/recovery-required',
        { reason: 'unknown_outcome' },
      ],
      [
        appError('BINDING_REGISTRY_INCOMPLETE', { missingRoots: 2 }),
        'decision-flow/binding-registry-incomplete',
        { missingRoots: 2 },
      ],
      [
        appError('NATIVE_SESSION_ALREADY_BOUND', { nativeSessionId: 'session-secret-id' }),
        'decision-flow/native-session-already-bound',
        {},
      ],
      [
        appError('ROOT_PROVISIONING_FAILED', { stage: 'prepare', reason: 'read-only-not-applied' }),
        'decision-flow/root-provisioning-failed',
        { stage: 'prepare', reason: 'read-only-not-applied' },
      ],
      [
        appError('PATH_UNSAFE', { reason: 'collision' }),
        'decision-flow/unsafe-path',
        { reason: 'collision' },
      ],
      [
        appError('FILE_LINK_UNSAFE', { reason: 'hard_link' }),
        'decision-flow/unsafe-path',
        { reason: 'hard_link' },
      ],
      [
        appError('STAGING_OWNERSHIP_INVALID', { reason: 'sidecar_mismatch' }),
        'decision-flow/unsafe-path',
        { reason: 'sidecar_mismatch' },
      ],
      [
        appError('DESTINATION_EXISTS', { targetPathKey: 'C:/secret/path' }),
        'decision-flow/destination-exists',
        {},
      ],
      [
        appError('CONFLICT_REVISION', { entity: 'node', expected: 1, actual: 2 }),
        'decision-flow/conflict',
        { reason: 'revision_conflict' },
      ],
      [
        appError('PERSISTENCE_BUSY', { reason: 'sqlite_busy' }),
        'decision-flow/persistence-busy',
        { reason: 'sqlite_busy' },
      ],
      [
        appError('INVALID_REQUEST', { field: 'title', reason: 'empty_value' }),
        'decision-flow/invalid-request',
        { field: 'title', reason: 'empty_value' },
      ],
      [
        appError('INVALID_TRANSITION', { from: 'workflow:completed', to: 'create_node' }),
        'decision-flow/invalid-request',
        { field: 'transition', reason: 'invalid_transition' },
      ],
      [
        appError('DATABASE_CORRUPT', { databaseKind: 'workflow', reason: 'unreadable' }),
        'decision-flow/storage-error',
        { reason: 'database_corrupt' },
      ],
      [
        appError('DATABASE_MISSING', { databaseKind: 'workflow' }),
        'decision-flow/storage-error',
        { reason: 'database_missing' },
      ],
      [
        appError('MIGRATION_FAILED', { databaseKind: 'workflow', reason: 'apply' }),
        'decision-flow/storage-error',
        { reason: 'migration_failed' },
      ],
      [
        appError('FILE_CHANGED', { reason: 'identity_changed' }),
        'decision-flow/storage-error',
        { reason: 'file_changed' },
      ],
    ]
    for (const [error, code, params] of cases) {
      const mapped = mapAppErrorToRemote(error)
      expect(mapped).toEqual({ code, params })
      expect(JSON.stringify(mapped)).not.toContain('secret')
      const remote = toAnyRemoteError(mapped)
      expect(remote.code).toBe(code)
      expect(remote.details).toEqual(params)
      expect(remote.isDSHRemoteError).toBe(true)
      expect(typeof remote.message).toBe('string')
    }
    // Unknown errors collapse to the foundation host-error/unavailable descriptor.
    const unknown = mapAppErrorToRemote(
      appError('INVALID_TRANSITION', { from: 'draft', to: 'completed' })
    )
    expect(unknown.code).toBe('decision-flow/invalid-request')
    const host = mapAppErrorToRemote(
      appError('NATIVE_OUTCOME_UNKNOWN', { operation: 'createSession', sessionRef: null })
    )
    expect(host.code).toBe('decision-flow/host-error')
  })

  it('localizes P2 error codes and nested provisioning stage/reason tokens in both locales', () => {
    expect(errorMessageKey('decision-flow/workflow-not-found')).toBe('error_workflow_not_found')
    expect(errorMessageKey('ROOT_PROVISIONING_FAILED')).toBe('error_root_provisioning_failed')
    expect(errorMessageKey('SOMETHING_ELSE')).toBe('error_unexpected')
    const zhText = translateErrorMessage('zh-CN', 'decision-flow/root-provisioning-failed', {
      stage: 'prepare',
      reason: 'read-only-not-applied',
    })
    expect(zhText).toContain('只读与工作目录准备')
    expect(zhText).toContain('只读模式未生效')
    const enText = translateErrorMessage('en', 'ROOT_PROVISIONING_FAILED', {
      stage: 'bind',
      reason: 'native-session-already-bound-unknown-token',
    })
    expect(enText).toContain('Unique binding')
    expect(enText).toContain('native-session-already-bound-unknown-token')
    expect(
      translateErrorMessage('en', 'decision-flow/storage-error', { reason: 'database_corrupt' })
    ).toContain('database_corrupt')
    expect(
      localizedErrorText('decision-flow/invalid-request', { field: 'title', reason: 'bad' })
    ).toEqual({
      key: 'error_invalid',
      params: {},
    })
    expect(zh['error_workflow_not_found']).toContain('工作流')
    expect(en['error_workflow_not_found']).toContain('workflow')
  })

  it('keeps the client dictionaries balanced and every error key renderable', () => {
    expect(missingDictionaryKeys(zh, en)).toEqual([])
    const codes = [
      'decision-flow/workflow-not-found',
      'decision-flow/node-not-found',
      'decision-flow/root-already-exists',
      'decision-flow/workspace-not-found',
      'decision-flow/workspace-not-empty',
      'decision-flow/operation-conflict',
      'decision-flow/recovery-required',
      'decision-flow/binding-registry-incomplete',
      'decision-flow/native-session-already-bound',
      'decision-flow/root-provisioning-failed',
      'decision-flow/storage-error',
      'decision-flow/unsafe-path',
      'decision-flow/destination-exists',
      'decision-flow/conflict',
      'decision-flow/persistence-busy',
      'decision-flow/invalid-request',
      'decision-flow/host-error',
      'decision-flow/host-unavailable',
      'decision-flow/unavailable',
      'decision-flow/capability-unavailable',
      'decision-flow/stale-response',
      'PERMISSION_DENIED',
      'NATIVE_OUTCOME_UNKNOWN',
      'ROOT_ALREADY_EXISTS',
    ]
    for (const code of codes) {
      for (const locale of ['zh-CN', 'en'] as const) {
        const rendered = translateErrorMessage(locale, code, {
          workflowId: WORKFLOW_ID,
          nodeId: NODE_ID,
          workspaceId: WORKSPACE_ID,
          existingOperationId: testUuid(1007),
          missingRoots: 2,
          stage: 'directory',
          reason: 'enclosure-link',
          field: 'title',
          op: 'x',
        })
        expect(rendered.length, `${locale}:${code}`).toBeGreaterThan(0)
        expect(rendered, `${locale}:${code}`).not.toContain('error_')
      }
    }
    expect(translateClient('zh', 'validationTitle')).toBe('名称不能为空')
    expect(translateClient('en', 'validationTitle')).toBe('The name is required')
    expect(translateClient('en', 'openWorkflowAria', { title: 'User Title' })).toContain(
      'User Title'
    )
    expect(missingDictionaryKeys(zh, { ...en, extra: 'x' })).toEqual(['extra'])
  })
})

function makeNamespace() {
  const namespace: WorkflowRemoteNamespace = {
    workspaceOptions: vi.fn(async () => ({ ok: true as const, value: { options: [] } })),
    registerWorkspaceFolder: vi.fn(async () => ({
      ok: true as const,
      value: { workspaceId: WORKSPACE_ID, title: null, mainDirectory: '/tmp/empty', created: true },
    })),
    listWorkflows: vi.fn(async () => ({ ok: true as const, value: { workflows: [] } })),
    openWorkflow: vi.fn(async () => ({
      ok: false as const,
      error: { code: 'decision-flow/workflow-not-found', details: { workflowId: WORKFLOW_ID } },
    })),
    beginWorkflowCreation: vi.fn(async () => ({ ok: true as const, value: {} as never })),
    confirmWorkflowCreation: vi.fn(async () => ({
      ok: false as const,
      error: { code: 'decision-flow/recovery-required', details: { reason: 'unknown_outcome' } },
    })),
    createRoot: vi.fn(async () => ({ ok: true as const, value: {} as never })),
    retryRoot: vi.fn(async () => ({ ok: true as const, value: {} as never })),
    reconcileRoot: vi.fn(async () => ({ ok: true as const, value: {} as never })),
    listRootCandidates: vi.fn(async () => ({ ok: true as const, value: { candidates: [] } })),
    adoptRootCandidate: vi.fn(async () => ({ ok: true as const, value: {} as never })),
    getSessionStatuses: vi.fn(async () => ({ ok: true as const, value: { statuses: [] } })),
    getNodeDetail: vi.fn(async () => ({ ok: true as const, value: {} as never })),
  }
  return namespace
}

describe('client workflow API wrapper', () => {
  it('sends closed requests and returns values; failures become sanitized WorkflowClientError', async () => {
    const namespace = makeNamespace()
    const api = createWorkflowClientApi(() => namespace)
    expect(await api.workspaceOptions()).toEqual({ options: [] })
    expect(namespace.workspaceOptions).toHaveBeenCalledWith({ _view: 'options' })
    await api.listWorkflows()
    expect(namespace.listWorkflows).toHaveBeenCalledWith({ _view: 'all' })

    const notFound = await api
      .openWorkflow({ workflowId: WORKFLOW_ID, workspaceId: WORKSPACE_ID })
      .catch((error: unknown) => error)
    expect(notFound).toBeInstanceOf(WorkflowClientError)
    expect(notFound).toMatchObject({
      code: 'decision-flow/workflow-not-found',
      details: { workflowId: WORKFLOW_ID },
    })
    const recovery = await api
      .confirmWorkflowCreation({ token: testUuid(1) })
      .catch((error: unknown) => error)
    expect(recovery).toBeInstanceOf(WorkflowClientError)
    expect(recovery).toMatchObject({
      code: 'decision-flow/recovery-required',
      details: { reason: 'unknown_outcome' },
    })
    expect(recovery).toMatchObject({ code: 'decision-flow/recovery-required' })
  })

  it('fails closed when the namespace is unavailable or a call throws, without leaking raw messages', async () => {
    const missing = createWorkflowClientApi(() => undefined)
    const unavailable = await missing.listWorkflows().catch((error: unknown) => error)
    expect(unavailable).toBeInstanceOf(WorkflowClientError)
    expect((unavailable as WorkflowClientError).code).toBe('decision-flow/unavailable')

    const namespace = makeNamespace()
    namespace.listWorkflows = vi.fn(async () => {
      throw new Error('raw secret C:\\Users\\secret')
    })
    const throwing = createWorkflowClientApi(() => namespace)
    const caught = await throwing.listWorkflows().catch((error: unknown) => error)
    expect(caught).toBeInstanceOf(WorkflowClientError)
    expect((caught as WorkflowClientError).code).toBe('decision-flow/host-error')
    expect(String((caught as Error).message)).not.toContain('secret')

    namespace.openWorkflow = vi.fn(async () => ({ ok: true as const, value: null as never }))
    const malformed = await throwing
      .openWorkflow({ workflowId: WORKFLOW_ID, workspaceId: WORKSPACE_ID })
      .catch((error: unknown) => error)
    expect((malformed as WorkflowClientError).code).toBe('decision-flow/host-error')

    expect(
      workflowErrorOf(
        new WorkflowClientError('decision-flow/conflict', { reason: 'revision_conflict' })
      ).code
    ).toBe('decision-flow/conflict')
    expect(workflowErrorOf(new Error('raw secret')).code).toBe('decision-flow/host-error')
    expect(
      workflowErrorOf({ code: 'custom/code', details: { nested: { a: 1 }, ok: 1 } }).details
    ).toEqual({ ok: 1 })
    // All wrapper methods exist and route through the namespace.
    const fresh = createWorkflowClientApi(() => namespace)
    for (const method of [
      'registerWorkspaceFolder',
      'beginWorkflowCreation',
      'createRoot',
      'retryRoot',
      'reconcileRoot',
      'listRootCandidates',
      'adoptRootCandidate',
      'getSessionStatuses',
      'getNodeDetail',
    ] as const) {
      expect(typeof fresh[method]).toBe('function')
    }
  })
})

describe('client workflow API full surface and UI utilities', () => {
  it('routes every P2 method through the generated namespace and normalizes malformed failures', async () => {
    const namespace = makeNamespace()
    const okValue = { ok: true as const, value: {} as never }
    for (const method of [
      'registerWorkspaceFolder',
      'beginWorkflowCreation',
      'confirmWorkflowCreation',
      'createRoot',
      'retryRoot',
      'reconcileRoot',
      'listRootCandidates',
      'adoptRootCandidate',
      'getSessionStatuses',
      'getNodeDetail',
    ] as const) {
      ;(namespace[method] as unknown as ReturnType<typeof vi.fn>) = vi.fn(async () => okValue)
    }
    const api = createWorkflowClientApi(() => namespace)
    const folder = { directory: '/tmp/empty', title: null }
    await api.registerWorkspaceFolder(folder)
    expect(namespace.registerWorkspaceFolder).toHaveBeenCalledWith(folder)
    const begin = {
      idempotencyKey: 'create-1',
      workspaceId: WORKSPACE_ID,
      title: 'Title',
      description: '',
      implementationMode: 'manual' as const,
      acceptanceMode: 'automatic' as const,
      stages: [],
    }
    await api.beginWorkflowCreation(begin)
    expect(namespace.beginWorkflowCreation).toHaveBeenCalledWith(begin)
    const confirm = { token: testUuid(2001) }
    await api.confirmWorkflowCreation(confirm)
    expect(namespace.confirmWorkflowCreation).toHaveBeenCalledWith(confirm)
    const root = {
      workflowId: WORKFLOW_ID,
      workspaceId: WORKSPACE_ID,
      idempotencyKey: 'root-1',
      title: 'Root',
      goal: 'Goal',
      constraints: [],
      stageId: null,
    }
    await api.createRoot(root)
    expect(namespace.createRoot).toHaveBeenCalledWith(root)
    const retry = {
      workflowId: WORKFLOW_ID,
      workspaceId: WORKSPACE_ID,
      nodeId: NODE_ID,
      idempotencyKey: 'retry-1',
      confirmNotCreated: true,
    }
    await api.retryRoot(retry)
    expect(namespace.retryRoot).toHaveBeenCalledWith(retry)
    const ref = { workflowId: WORKFLOW_ID, workspaceId: WORKSPACE_ID }
    await api.reconcileRoot(ref)
    expect(namespace.reconcileRoot).toHaveBeenCalledWith(ref)
    await api.listRootCandidates(ref)
    expect(namespace.listRootCandidates).toHaveBeenCalledWith(ref)
    const adopt = {
      ...ref,
      nodeId: NODE_ID,
      candidateSessionId: SESSION_ID,
      idempotencyKey: 'adopt-1',
    }
    await api.adoptRootCandidate(adopt)
    expect(namespace.adoptRootCandidate).toHaveBeenCalledWith(adopt)
    const statuses = { ...ref, nodeIds: [NODE_ID] }
    await api.getSessionStatuses(statuses)
    expect(namespace.getSessionStatuses).toHaveBeenCalledWith(statuses)
    const detail = { ...ref, nodeId: NODE_ID }
    await api.getNodeDetail(detail)
    expect(namespace.getNodeDetail).toHaveBeenCalledWith(detail)

    // A failure branch without a usable error object collapses to host-error.
    namespace.openWorkflow = vi.fn(async () => ({ ok: false as const }) as never)
    const malformed = await api
      .openWorkflow({ workflowId: WORKFLOW_ID, workspaceId: WORKSPACE_ID })
      .catch((error: unknown) => error)
    expect((malformed as WorkflowClientError).code).toBe('decision-flow/host-error')
    // A nested WorkflowClientError thrown by a custom transport is preserved; anything else is sanitized.
    namespace.listWorkflows = vi.fn(async () => {
      throw new WorkflowClientError('decision-flow/conflict', { reason: 'revision_conflict' })
    })
    const rethrown = await api.listWorkflows().catch((error: unknown) => error)
    expect((rethrown as WorkflowClientError).code).toBe('decision-flow/conflict')
    namespace.listRootCandidates = vi.fn(async () => {
      throw 'raw'
    })
    const sanitized = await api.listRootCandidates(ref).catch((error: unknown) => error)
    expect((sanitized as WorkflowClientError).code).toBe('decision-flow/host-error')
    namespace.getNodeDetail = vi.fn(async () => ({ ok: true as const, value: {} as never }))
    expect(await api.getNodeDetail(detail)).toEqual({})
  })

  it('formats errors and timestamps without ever throwing on unknown shapes', () => {
    expect(
      errorInfo(new WorkflowClientError('decision-flow/conflict', { reason: 'revision_conflict' }))
    ).toEqual({
      code: 'decision-flow/conflict',
      params: { reason: 'revision_conflict' },
    })
    expect(errorInfo({ code: 'custom', details: { reason: 'x' } })).toEqual({
      code: 'custom',
      params: { reason: 'x' },
    })
    expect(errorInfo({ code: 'custom', details: 'nope' })).toEqual({ code: 'custom', params: {} })
    expect(errorInfo(new Error('secret'))).toEqual({ code: 'decision-flow/host-error', params: {} })
    expect(errorInfo(null)).toEqual({ code: 'decision-flow/host-error', params: {} })
    const t = (key: string, params?: Record<string, unknown>) =>
      translateClient('en', key as never, params as Record<string, string | number>)
    expect(
      errorText(t, { code: 'decision-flow/storage-error', params: { reason: 'database_corrupt' } })
    ).toContain('database_corrupt')
    expect(errorText(t, 'decision-flow/workspace-not-empty')).toContain('not empty')
    expect(
      errorText(t, {
        code: 'decision-flow/root-provisioning-failed',
        params: { stage: 'create', reason: 'host-rejected' },
      })
    ).toContain('Create native Session')
    expect(localText(t, 'validationTitle')).toBe('The name is required')
    expect(formatTimestamp(null)).toBe('—')
    expect(formatTimestamp('not-a-date')).toBe('not-a-date')
    expect(formatTimestamp('2026-12-30T10:00:00.000Z')).toBe('2026-12-30 10:00 UTC')
    expect(formatEpochMillis(0)).toBe('—')
    expect(formatEpochMillis(Number.NaN)).toBe('—')
    expect(formatEpochMillis(Date.parse('2026-12-30T10:00:00.000Z'))).toBe('2026-12-30 10:00 UTC')
    const keyA = makeIdempotencyKey('create-workflow')
    const keyB = makeIdempotencyKey('create-workflow')
    expect(keyA).toMatch(/^create-workflow-/)
    expect(keyA).not.toBe(keyB)
    expect(keyA.length).toBeLessThanOrEqual(200)
  })
})
