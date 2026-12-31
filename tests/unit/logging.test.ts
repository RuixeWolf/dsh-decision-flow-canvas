import { describe, expect, it } from 'vitest'
import {
  buildLogRecord,
  createFakeHostAdapter,
  createJsonLogSink,
  createLogger,
  evaluateGate,
  isSafeLogPathKey,
  serializeLogRecord,
  type ImplementationGateRequest,
  type LogRecord,
  type NativeSessionId,
  type NativeWorkspaceId,
  type Revision,
  type StructuredLogFields,
} from '../../src/index.js'
import { deepFreeze, FIXED_TIMESTAMP, fixedClock, testId, testUuid } from '../helpers/fixtures.js'

const OPERATION_ID = testId.operation(1)
const WORKFLOW_ID = testId.workflow(1)
const NODE_ID = testId.node(1)

const ALLOWED_FIELDS: StructuredLogFields = {
  level: 'error',
  event: 'gate.rejected',
  code: 'GATE_STALE',
  operationId: OPERATION_ID,
  workflowId: WORKFLOW_ID,
  nodeId: NODE_ID,
  nativeSessionId: 'session-abc_1' as NativeSessionId,
  phase: 'awaiting_acceptance',
  health: 'ok',
  revision: 3 as Revision,
  pathKey: 'artifacts/report.md',
  result: 'failed',
}

function loggedJson(record: LogRecord | undefined): Record<string, unknown> {
  if (record === undefined) throw new Error('expected a log record')
  return JSON.parse(serializeLogRecord(record)) as Record<string, unknown>
}

describe('allowlisted structured log records', () => {
  it('constructs only allowlisted fields and preserves error code and operation metadata', () => {
    const record = buildLogRecord(deepFreeze(ALLOWED_FIELDS), FIXED_TIMESTAMP)
    expect(record).toBeDefined()
    if (record === undefined) return
    expect(Object.keys(record).sort()).toEqual(
      [
        'code',
        'event',
        'health',
        'level',
        'nativeSessionId',
        'nodeId',
        'operationId',
        'pathKey',
        'phase',
        'result',
        'revision',
        'timestamp',
        'workflowId',
      ].sort()
    )
    expect(Object.isFrozen(record)).toBe(true)
    expect(record.timestamp).toBe(FIXED_TIMESTAMP)
    expect(record.code).toBe('GATE_STALE')
    expect(record.operationId).toBe(OPERATION_ID)
    expect(loggedJson(record)).toEqual({ ...ALLOWED_FIELDS, timestamp: FIXED_TIMESTAMP })
  })

  it('drops user content, prompts, answers, notes, file contents, credentials and absolute paths', () => {
    const sentinels = [
      'SECRET_TITLE_客户方案',
      'SECRET_GOAL',
      'SECRET_TASK_TEXT',
      'SECRET_PROMPT',
      'SECRET_QUESTION',
      'SECRET_ANSWER',
      'SECRET_NOTE',
      'SECRET_FILE_CONTENT',
      'SECRET_TOKEN',
      'SECRET_CAUSE',
      'C:\\Users\\alice\\private.txt',
      'D:/project/.env',
      '/home/alice/secret.txt',
      '\\\\server\\share\\secret',
      '../../outside/secret.txt',
    ]
    const hostileFields = {
      level: 'error',
      event: 'operation.failed',
      code: 'GATE_STALE',
      operationId: OPERATION_ID,
      title: 'SECRET_TITLE_客户方案',
      goal: 'SECRET_GOAL',
      taskText: 'SECRET_TASK_TEXT',
      prompt: 'SECRET_PROMPT',
      question: 'SECRET_QUESTION',
      answer: 'SECRET_ANSWER',
      note: 'SECRET_NOTE',
      fileContent: 'SECRET_FILE_CONTENT',
      token: 'SECRET_TOKEN',
      cause: 'SECRET_CAUSE',
      absolutePath: 'C:\\Users\\alice\\private.txt',
      pathKey: 'C:\\Users\\alice\\private.txt',
      nested: { answer: 'SECRET_ANSWER' },
      result: 'failed',
    } as unknown as StructuredLogFields
    const record = buildLogRecord(hostileFields, FIXED_TIMESTAMP)
    expect(record).toBeDefined()
    if (record === undefined) return
    const serialized = serializeLogRecord(record)
    for (const sentinel of sentinels) {
      expect(serialized, sentinel).not.toContain(sentinel.replaceAll('\\', '\\\\'))
      expect(serialized, sentinel).not.toContain(sentinel)
    }
    expect(record.code).toBe('GATE_STALE')
    expect(record.operationId).toBe(OPERATION_ID)
    expect(record.pathKey).toBeUndefined()
    expect(Object.keys(record).sort()).toEqual(
      ['code', 'event', 'level', 'operationId', 'result', 'timestamp'].sort()
    )
  })

  it('drops invalid values smuggled into allowlisted fields and drops records with invalid event/level', () => {
    const smuggled = {
      level: 'info',
      event: 'node.checked',
      code: 'SECRET_CODE' as StructuredLogFields['code'],
      operationId: 'SECRET_OP' as StructuredLogFields['operationId'],
      workflowId: WORKFLOW_ID,
      nodeId: 'SECRET_NODE' as StructuredLogFields['nodeId'],
      nativeSessionId: 'bad id SECRET' as StructuredLogFields['nativeSessionId'],
      phase: 'SECRET_PHASE' as StructuredLogFields['phase'],
      health: 'SECRET_HEALTH' as StructuredLogFields['health'],
      revision: -1 as Revision,
      pathKey: '/home/alice/secret.txt',
      result: 'SECRET_RESULT' as StructuredLogFields['result'],
    }
    const record = buildLogRecord(smuggled as unknown as StructuredLogFields, FIXED_TIMESTAMP)
    expect(record).toBeDefined()
    if (record === undefined) return
    expect(record).toEqual({
      timestamp: FIXED_TIMESTAMP,
      level: 'info',
      event: 'node.checked',
      workflowId: WORKFLOW_ID,
    })
    expect(serializeLogRecord(record)).not.toContain('SECRET')

    expect(
      buildLogRecord(
        { level: 'fatal' as StructuredLogFields['level'], event: 'x' },
        FIXED_TIMESTAMP
      )
    ).toBeUndefined()
    expect(
      buildLogRecord({ level: 'info', event: 'Bad Event Name' }, FIXED_TIMESTAMP)
    ).toBeUndefined()
    expect(
      buildLogRecord(
        { level: 'info', event: 'x', prompt: 'secret' } as unknown as StructuredLogFields,
        FIXED_TIMESTAMP
      )
    ).toEqual({
      timestamp: FIXED_TIMESTAMP,
      level: 'info',
      event: 'x',
    })
    expect(
      buildLogRecord({ level: 'info', event: 'x' }, 'not-a-timestamp' as typeof FIXED_TIMESTAMP)
    ).toBeUndefined()
  })

  it('accepts only portable relative path keys and rejects absolute/traversal keys', () => {
    for (const safe of ['artifacts/report.md', 'handoff/交接.json', 'a/b/c-1_2.txt', 'file.md']) {
      expect(isSafeLogPathKey(safe), safe).toBe(true)
    }
    const unsafe = [
      '',
      '/etc/passwd',
      '\\Windows\\System32',
      'C:\\Users\\alice\\a.txt',
      'C:/Users/alice/a.txt',
      'c:relative',
      '\\\\server\\share\\file',
      '../secret.txt',
      'artifacts/../../secret.txt',
      'artifacts//report.md',
      'artifacts/./report.md',
      'artifacts/report.md:ads',
      'artifacts\\report.md',
      'artifacts/report\u0000.md',
      'x'.repeat(201),
      null,
      42,
    ]
    for (const candidate of unsafe) {
      expect(isSafeLogPathKey(candidate), JSON.stringify(candidate)).toBe(false)
    }
  })

  it('rebuilds the allowlist before serializing tampered records', () => {
    const record = buildLogRecord(ALLOWED_FIELDS, FIXED_TIMESTAMP)
    if (record === undefined) throw new Error('expected record')
    const tampered = {
      ...record,
      prompt: 'SECRET_PROMPT',
      answer: 'SECRET_ANSWER',
    } as unknown as LogRecord
    const serialized = serializeLogRecord(tampered)
    expect(serialized).not.toContain('SECRET')
    expect(serialized).not.toContain('prompt')
    expect(JSON.parse(serialized)).toEqual(loggedJson(record))
    expect(serializeLogRecord({ bad: true } as unknown as LogRecord)).toBe('{}')
  })
})

describe('minimal JSON logger and sink isolation', () => {
  it('writes one JSON line per record through the minimal JSON sink', () => {
    const lines: string[] = []
    let clockCalls = 0
    const logger = createLogger({
      clock: {
        now: () => {
          clockCalls += 1
          return FIXED_TIMESTAMP
        },
      },
      sink: createJsonLogSink((line) => lines.push(line)),
    })
    const first = logger.log(ALLOWED_FIELDS)
    const second = logger.log({ level: 'info', event: 'workflow.loaded', result: 'ok' })
    expect(first).toBeDefined()
    expect(second).toBeDefined()
    expect(clockCalls).toBe(2)
    expect(lines).toHaveLength(2)
    expect(lines[0]?.endsWith('\n')).toBe(true)
    expect(lines[1]?.endsWith('\n')).toBe(true)
    expect(JSON.parse(lines[0]?.trimEnd() ?? '')).toEqual({
      ...ALLOWED_FIELDS,
      timestamp: FIXED_TIMESTAMP,
    })
    expect(JSON.parse(lines[1]?.trimEnd() ?? '')).toEqual({
      timestamp: FIXED_TIMESTAMP,
      level: 'info',
      event: 'workflow.loaded',
      result: 'ok',
    })
    expect(lines.join('')).not.toContain('SECRET')
  })

  it('does not call the sink for invalid records', () => {
    let writes = 0
    const logger = createLogger({
      clock: fixedClock(),
      sink: createJsonLogSink(() => {
        writes += 1
      }),
    })
    expect(logger.log({ level: 'info', event: 'Invalid Event' })).toBeUndefined()
    expect(
      logger.log({ level: 'verbose' as StructuredLogFields['level'], event: 'valid.event' })
    ).toBeUndefined()
    expect(writes).toBe(0)
  })

  it('isolates sink failures and leaves business results unchanged', async () => {
    const loggerWithErrorSink = createLogger({
      clock: fixedClock(),
      sink: {
        write: () => {
          throw new Error('disk full SECRET_PATH')
        },
      },
    })
    const loggerWithStringSink = createLogger({
      clock: fixedClock(),
      sink: createJsonLogSink(() => {
        throw 'sink exploded' as unknown as Error
      }),
    })
    const fake = createFakeHostAdapter({ clock: fixedClock() })
    const request: ImplementationGateRequest = {
      kind: 'implementation',
      mode: 'manual',
      nodeId: NODE_ID,
      nodePhase: 'awaiting_implementation',
      expectedRevision: 1 as Revision,
      currentRevision: 1 as Revision,
      currentDecisionRevision: 1 as Revision,
      decisions: [],
      plan: { summary: 'Plan', decisionRevision: 1 as Revision },
    }
    const gateBefore = evaluateGate(request)
    const businessResult = await fake.createSession({
      workspaceId: 'workspace-1' as NativeWorkspaceId,
      title: 'Business title',
      initialPrompt: null,
      scope: { workflowId: WORKFLOW_ID, nodeId: NODE_ID },
    })
    expect(loggerWithErrorSink.log(ALLOWED_FIELDS)).toBeUndefined()
    expect(loggerWithStringSink.log(ALLOWED_FIELDS)).toBeUndefined()
    expect(gateBefore.ok).toBe(true)
    expect(evaluateGate(request)).toEqual(gateBefore)
    expect(businessResult.ok).toBe(true)
    expect(fake.sessionCount()).toBe(1)
  })

  it('isolates clock failures and never throws out of the logger', () => {
    let writes = 0
    const logger = createLogger({
      clock: {
        now: () => {
          throw new Error('clock unavailable')
        },
      },
      sink: createJsonLogSink(() => {
        writes += 1
      }),
    })
    expect(logger.log({ level: 'error', event: 'operation.failed' })).toBeUndefined()
    expect(writes).toBe(0)
    expect(testUuid(1)).toBe('00000000-0000-4000-8000-000000000001')
  })
})
