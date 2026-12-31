/**
 * Build-contract tests for the disposable runtime probe Host service.
 *
 * These run against the compiled service with a plain Cordis Context and a
 * temporary DSH_HOME; they verify the generated strict contract and the
 * service's structured results and stable errors without claiming Desktop
 * runtime evidence.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import RuntimeProbeService from '../lib/index.js'
import { TYPERT } from '../lib/typert.host.js'
import TYPERT_REMOTE from '../lib/typert.remote-client.js'

const PACKAGE = '@local/dsh-decision-flow-canvas-runtime-probe'

let home
let previousHome
let previousInstallDir
let ctx
let service

beforeEach(() => {
  previousHome = process.env.DSH_HOME
  previousInstallDir = process.env.DSH_INSTALL_DIR
  home = mkdtempSync(join(tmpdir(), 'runtime-probe-test-'))
  process.env.DSH_HOME = home
  delete process.env.DSH_INSTALL_DIR
  ctx = new Context()
  service = new RuntimeProbeService(ctx)
})

afterEach(() => {
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  if (previousInstallDir !== undefined) process.env.DSH_INSTALL_DIR = previousInstallDir
  rmSync(home, { recursive: true, force: true })
})

test('generated Host contract is strict and names both Remote methods', () => {
  assert.equal(TYPERT.package, PACKAGE)
  assert.equal(TYPERT.face, 'host')
  const invocations = new Map(
    TYPERT.invocations.map((item) => [`${item.namespace}/${item.method}`, item])
  )
  const report = invocations.get('runtimeProbe/report')
  const marker = invocations.get('runtimeProbe/marker')
  assert.ok(report, 'runtimeProbe/report descriptor exists')
  assert.ok(marker, 'runtimeProbe/marker descriptor exists')
  assert.equal(report.parameters.length, 0)
  assert.equal(report.result.mode, 'strict')
  assert.equal(marker.parameters.length, 1)
  assert.equal(marker.parameters[0].name, 'request')
  assert.equal(marker.parameters[0].wire, 'request')
  assert.equal(marker.parameters[0].codec.mode, 'strict')
  assert.equal(marker.result.mode, 'strict')
  assert.equal(marker.invocation.kind, 'direct')
  assert.equal(typeof marker.input, 'function')
  assert.equal(typeof marker.invoke, 'function')
})

test('generated Client contribution exposes both methods and rejects open input', () => {
  assert.equal(TYPERT_REMOTE.package, PACKAGE)
  assert.deepEqual(Object.keys(TYPERT_REMOTE.methods).sort(), [
    'runtimeProbe/createSessions',
    'runtimeProbe/marker',
    'runtimeProbe/prepareH1',
    'runtimeProbe/prepareWorkspace',
    'runtimeProbe/report',
    'runtimeProbe/runLab',
    'runtimeProbe/runPromptLab',
    'runtimeProbe/verifyH1',
  ])
  const marker = TYPERT_REMOTE.methods['runtimeProbe/marker']
  const strict = marker.input({ strict: true }).create()
  assert.deepEqual(strict.parse({ request: { requestId: 'unit-1', label: 'unit smoke' } }), {
    request: { requestId: 'unit-1', label: 'unit smoke' },
  })
  assert.throws(
    () => strict.parse({ request: { requestId: 'unit-1', label: 'unit smoke', extra: true } }),
    (error) =>
      Array.isArray(error.issues) &&
      error.issues.some((issue) => issue.code === 'unrecognized_keys')
  )
  assert.throws(
    () => strict.parse({ request: { requestId: 'unit-1', label: 'unit smoke' }, extra: 1 }),
    (error) =>
      Array.isArray(error.issues) &&
      error.issues.some((issue) => issue.code === 'unrecognized_keys')
  )
  const report = marker.input ? TYPERT_REMOTE.methods['runtimeProbe/report'] : undefined
  assert.deepEqual(report.input({ strict: true }).create().parse({}), {})
})

test('report is read-only, structured, and does not create probe state', () => {
  const report = service.report()
  assert.equal(report.schemaVersion, 1)
  assert.equal(report.packageName, PACKAGE)
  assert.equal(report.probeVersion, '3.0.0')
  assert.equal(typeof report.capturedAt, 'string')
  assert.equal(report.host.dshVersion, null)
  assert.equal(report.host.platform, process.platform)
  assert.equal(report.host.arch, process.arch)
  assert.equal(report.versions.node, process.versions.node)
  assert.equal(report.storage.stateFile, 'DSH_HOME/probes/runtime-probe/state.json')
  assert.equal(report.storage.stateStatus, 'missing')
  assert.equal(report.storage.markerCount, 0)
  assert.deepEqual(report.storage.lastRequestIds, [])
  assert.ok(Array.isArray(report.notes) && report.notes.length > 0)
  assert.equal(existsSync(join(home, 'probes', 'runtime-probe', 'state.json')), false)
})

test('marker is durable and idempotent by requestId', () => {
  const first = service.marker({ requestId: 'unit-1', label: 'unit smoke' })
  assert.equal(first.status, 'recorded')
  assert.equal(first.requestId, 'unit-1')
  assert.equal(first.total, 1)
  assert.match(first.markerId, /^m-[0-9a-f]{16}$/)
  assert.ok(!Number.isNaN(Date.parse(first.acceptedAt)))
  const stateFile = join(home, 'probes', 'runtime-probe', 'state.json')
  assert.equal(existsSync(stateFile), true)
  const persisted = JSON.parse(readFileSync(stateFile, 'utf8'))
  assert.equal(persisted.schemaVersion, 1)
  assert.equal(persisted.markers.length, 1)
  assert.equal(persisted.markers[0].requestId, 'unit-1')
  assert.equal(persisted.markers[0].label, 'unit smoke')

  const replay = service.marker({ requestId: 'unit-1', label: 'unit smoke' })
  assert.equal(replay.status, 'replayed')
  assert.equal(replay.markerId, first.markerId)
  assert.equal(replay.acceptedAt, first.acceptedAt)
  assert.equal(replay.total, 1)
  assert.equal(JSON.parse(readFileSync(stateFile, 'utf8')).markers.length, 1)

  const report = service.report()
  assert.equal(report.storage.stateStatus, 'ok')
  assert.equal(report.storage.markerCount, 1)
  assert.deepEqual(report.storage.lastRequestIds, ['unit-1'])
})

test('invalid inputs fail with stable structured RemoteError details', () => {
  const cases = [
    [null, 'request', 'not-object'],
    [[], 'request', 'not-object'],
    [{ requestId: 'ok-1', label: 'unit smoke', extra: 1 }, 'request', 'unknown-field'],
    [{ label: 'unit smoke' }, 'requestId', 'missing'],
    [{ requestId: '', label: 'unit smoke' }, 'requestId', 'missing'],
    [{ requestId: 'bad id', label: 'unit smoke' }, 'requestId', 'pattern'],
    [{ requestId: 'x'.repeat(81), label: 'unit smoke' }, 'requestId', 'too-long'],
    [{ requestId: 'ok-1', label: '' }, 'label', 'missing'],
    [{ requestId: 'ok-1', label: 'bad\u0000label' }, 'label', 'pattern'],
  ]
  for (const [input, field, reason] of cases) {
    assert.throws(
      () => service.marker(input),
      (error) =>
        error.name === 'RemoteError' &&
        error.code === 'runtime-probe/invalid-request' &&
        error.details.field === field &&
        error.details.reason === reason,
      `expected ${field}/${reason} for ${JSON.stringify(input)}`
    )
  }
  assert.equal(existsSync(join(home, 'probes', 'runtime-probe', 'state.json')), false)
})

test('conflicting label for an existing requestId is rejected without mutating state', () => {
  service.marker({ requestId: 'unit-1', label: 'first' })
  const before = readFileSync(join(home, 'probes', 'runtime-probe', 'state.json'), 'utf8')
  assert.throws(
    () => service.marker({ requestId: 'unit-1', label: 'second' }),
    (error) =>
      error.name === 'RemoteError' &&
      error.code === 'runtime-probe/id-conflict' &&
      error.details.requestId === 'unit-1'
  )
  assert.equal(readFileSync(join(home, 'probes', 'runtime-probe', 'state.json'), 'utf8'), before)
})

test('unreadable state fails closed for marker while report records the condition', () => {
  const dir = join(home, 'probes', 'runtime-probe')
  mkdirSync(dir, { recursive: true })
  const stateFile = join(dir, 'state.json')
  writeFileSync(stateFile, '{not-json', 'utf8')
  const report = service.report()
  assert.equal(report.storage.stateStatus, 'unreadable')
  assert.equal(report.storage.markerCount, 0)
  assert.throws(
    () => service.marker({ requestId: 'unit-2', label: 'unit smoke' }),
    (error) =>
      error.name === 'RemoteError' &&
      error.code === 'runtime-probe/state-unavailable' &&
      error.details.reason === 'unreadable'
  )
  assert.equal(readFileSync(stateFile, 'utf8'), '{not-json')
})

test('prepareWorkspace validates its closed request before touching the registry', async () => {
  await assert.rejects(
    () => service.prepareWorkspace({ runId: 'BAD ID!' }),
    (error) =>
      error.name === 'RemoteError' &&
      error.code === 'runtime-probe/workspace-unavailable' &&
      error.details.reason === 'invalid-run-id'
  )
  await assert.rejects(
    () => service.prepareWorkspace({ runId: 'run-1', extra: true }),
    (error) =>
      error.name === 'RemoteError' &&
      error.code === 'runtime-probe/invalid-request' &&
      error.details.reason === 'unknown-field'
  )
})

test('createSessions validates its closed request and fails closed without host services', async () => {
  await assert.rejects(
    () => service.createSessions({ runId: 'BAD ID!' }),
    (error) =>
      error.name === 'RemoteError' &&
      error.code === 'runtime-probe/workspace-unavailable' &&
      error.details.reason === 'invalid-run-id'
  )
  await assert.rejects(
    () => service.createSessions({ runId: null, extra: true }),
    (error) =>
      error.name === 'RemoteError' &&
      error.code === 'runtime-probe/invalid-request' &&
      error.details.reason === 'unknown-field'
  )
  await assert.rejects(
    () => service.createSessions({ runId: null }),
    (error) =>
      error.name === 'RemoteError' &&
      error.code === 'runtime-probe/workspace-unavailable' &&
      error.details.reason === 'service-missing'
  )
})

test('runPromptLab validates its closed request and fails closed without host services', async () => {
  await assert.rejects(
    () => service.runPromptLab({ runId: 'BAD ID!' }),
    (error) =>
      error.name === 'RemoteError' &&
      error.code === 'runtime-probe/workspace-unavailable' &&
      error.details.reason === 'invalid-run-id'
  )
  await assert.rejects(
    () => service.runPromptLab({ runId: null, extra: true }),
    (error) =>
      error.name === 'RemoteError' &&
      error.code === 'runtime-probe/invalid-request' &&
      error.details.reason === 'unknown-field'
  )
  await assert.rejects(
    () => service.runPromptLab({ runId: null }),
    (error) =>
      error.name === 'RemoteError' &&
      error.code === 'runtime-probe/workspace-unavailable' &&
      error.details.reason === 'service-missing'
  )
})
