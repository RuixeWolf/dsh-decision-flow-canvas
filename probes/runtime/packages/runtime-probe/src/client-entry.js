/**
 * Client half of the disposable P0 runtime probe.
 *
 * Mounts this package's generated Typert Remote contribution through
 * `ctx.remote.$mount()` and registers one original sidebar icon plus the
 * matching `main` page with the same custom panel id.
 */
import * as React from 'react'
import TYPERT_REMOTE from '../lib/typert.remote-client.js'

const h = React.createElement
const NS = 'runtimeProbe'
const PANEL_ID = 'runtime-probe'

const zh = {
  panel: '运行时探针',
  title: '运行时探针',
  subtitle: 'P0 一次性探针：仅显示宿主运行时报告并触发幂等标记命令。',
  loading: '正在查询宿主报告…',
  refresh: '重新查询',
  report: '宿主报告',
  hostVersion: 'DSH 版本',
  probeVersion: '探针版本',
  platform: '平台 / 架构',
  executable: '宿主可执行名',
  packaged: '打包运行',
  versions: '嵌入运行时版本',
  node: 'Node',
  electron: 'Electron',
  chrome: 'Chrome',
  v8: 'V8',
  abi: 'ABI（modules）',
  storage: '探针存储',
  stateFile: '状态文件位置',
  stateStatus: '状态文件状态',
  markers: '已记录标记数',
  lastIds: '最近 requestId',
  markerSection: '幂等标记命令',
  markerHint: '同一个 requestId 重复提交只会返回原结果。',
  trigger: '记录幂等标记',
  triggering: '正在记录…',
  markerResult: '标记命令结果',
  requestId: 'requestId',
  markerStatus: '状态',
  markerId: 'markerId',
  acceptedAt: '接受时间',
  total: '累计标记数',
  none: '（无）',
  error: '错误',
  recorded: '已记录',
  replayed: '重放（幂等）',
  ok: '正常',
  missing: '尚无状态',
  unreadable: '不可读',
  yes: '是',
  no: '否',
  notes: '说明',
  workspaceSection: '测试 Workspace 夹具',
  prepareWorkspace: '创建一次性测试 Workspace',
  preparingWorkspace: '正在创建…',
  workspaceId: 'workspaceId',
  workspaceTitle: '标题',
  workspacePath: '路径（脱敏）',
  workspaceTotal: 'Workspace 总数',
  sessionsSection: 'W2.1 原生 Session 创建实验',
  createSessions: '创建两个原生 Session',
  creatingSessions: '正在创建 Session…',
  promptSection: 'W2.2 合成提示与等待实验',
  runPromptLab: '向两个 Session 发送合成提示并等待',
  runningPromptLab: '正在运行提示与等待实验…',
  h1Section: 'W2.3 H1 工作目录封闭区（准备）',
  prepareH1: '创建 H1 Session 并把 cwd 移入 nodes/node-h1/agent',
  preparingH1: '正在准备 H1…',
  verifyH1: '重启后验证 H1 与冷 resume',
  verifyingH1: '正在验证 H1…',
  labSection: '探针实验步骤（Lab）',
  labHint:
    '每个步骤只在探针自有的一次性夹具上运行，结果写入探针实验室目录；输入只包含闭合的步骤名。',
  labControls: 'W2.2：事件流 / 取消 / 取消后继续提示',
  labH1Boundary: 'W2.3：H1 边界解析、缺失/链接回退与提示写入证据',
  labInspect: 'P0 补测：探针 Session 外部移除检测（首次创建并提示，再次物理移出日志并查询检测）',
  labScope: 'W2.5：Agent 作用域工具与提示词（指定 / 普通 / Fork）',
  labScopeInspect:
    'W5.6：本地产物安全预览/元数据与选择目录导出（Unicode/空格/长路径/锁定/不支持格式）',
  labScopeFresh: 'W2.5 新 Session：当前构建的全新作用域注册与模型调用',
  labW3Arm: 'W3.1/3.2：武装默认拒绝工具策略并尝试动态工具绕过',
  labW3Matrix: 'W3.3：授权写入与被拒写入矩阵（原生 write + 探针写命令）',
  labW3Links: 'W3.4：路径别名、junction/符号链接/硬链接、ADS、保留名与快照登记拒绝',
  labW3Proc: 'W4：持久决策等待（首次调用准备，Desktop 重启后同按钮完成单次恢复验证）',
  labW3Complete: 'W3.6：标记 completed 并验证冻结、模式切换与 Fork 子尝试',
  labW3Recheck: 'W3.6 复核：重载/原生 UI 后的 completed guard 检查',
  labW5Sqlite: 'W5.1/5.2：宿主内内置 SQLite、事务/外键/WAL/在线备份/重开',
  labJump: 'W2.2 / CAP-07：原生跳转到指定的 H1 Session',
  labJumping: '正在打开原生 Session…',
  labRunning: '正在运行实验…',
  labResult: '实验步骤结果',
}

const en = {
  panel: 'Runtime probe',
  title: 'Runtime probe',
  subtitle:
    'Disposable P0 probe: shows the host runtime report and triggers an idempotent marker command.',
  loading: 'Querying the host report…',
  refresh: 'Query again',
  report: 'Host report',
  hostVersion: 'DSH version',
  probeVersion: 'Probe version',
  platform: 'Platform / architecture',
  executable: 'Host executable name',
  packaged: 'Packaged run',
  versions: 'Embedded runtime versions',
  node: 'Node',
  electron: 'Electron',
  chrome: 'Chrome',
  v8: 'V8',
  abi: 'ABI (modules)',
  storage: 'Probe storage',
  stateFile: 'State file location',
  stateStatus: 'State file status',
  markers: 'Recorded markers',
  lastIds: 'Recent requestIds',
  markerSection: 'Idempotent marker command',
  markerHint: 'Submitting the same requestId again only replays the original result.',
  trigger: 'Record idempotent marker',
  triggering: 'Recording…',
  markerResult: 'Marker command result',
  requestId: 'requestId',
  markerStatus: 'Status',
  markerId: 'markerId',
  acceptedAt: 'Accepted at',
  total: 'Total markers',
  none: '(none)',
  error: 'Error',
  recorded: 'recorded',
  replayed: 'replayed (idempotent)',
  ok: 'ok',
  missing: 'missing',
  unreadable: 'unreadable',
  yes: 'yes',
  no: 'no',
  notes: 'Notes',
  workspaceSection: 'Test Workspace fixture',
  prepareWorkspace: 'Create disposable test Workspace',
  preparingWorkspace: 'Creating…',
  workspaceId: 'workspaceId',
  workspaceTitle: 'Title',
  workspacePath: 'Path (sanitized)',
  workspaceTotal: 'Total workspaces',
  sessionsSection: 'W2.1 native Session creation lab',
  createSessions: 'Create two native Sessions',
  creatingSessions: 'Creating Sessions…',
  promptSection: 'W2.2 synthetic prompt and wait lab',
  runPromptLab: 'Send synthetic prompt to both Sessions and wait',
  runningPromptLab: 'Running prompt and wait lab…',
  h1Section: 'W2.3 H1 working-directory enclosure (prepare)',
  prepareH1: 'Create H1 Session and move cwd into nodes/node-h1/agent',
  preparingH1: 'Preparing H1…',
  verifyH1: 'Verify H1 and cold resume after restart',
  verifyingH1: 'Verifying H1…',
  labSection: 'Probe lab steps',
  labHint:
    'Each step runs only on probe-owned disposable fixtures and persists its evidence under the probe lab directory; its input is a closed step name.',
  labControls: 'W2.2: event stream / cancel / post-cancel prompt',
  labH1Boundary: 'W2.3: H1 boundary resolution, missing/link fallback and prompt write proof',
  labInspect:
    'P0 follow-up: external removal detection for a probe-owned Session (first click prepares, second click detaches log and queries)',
  labScope: 'W2.5: agent-scoped tool and guidance (designated / ordinary / Fork)',
  labScopeInspect:
    'W5.6: local artifact safe preview/metadata and export to a chosen directory (Unicode/spaces/long path/locked/unsupported)',
  labScopeFresh: 'W2.5 fresh Session: current-build scope registration and model call',
  labW3Arm: 'W3.1/3.2: arm default-deny tool policy and attempt dynamic-tool bypass',
  labW3Matrix: 'W3.3: authorized and denied write matrix (native write + probe write command)',
  labW3Links:
    'W3.4: path aliases, junction/symlink/hard link, ADS, reserved names and snapshot registration rejection',
  labW3Proc:
    'W4: durable decision wait (first call prepares; after Desktop restart the same button verifies single resume)',
  labW3Complete:
    'W3.6: mark completed and verify frozen state, mode switches and Fork-child attempts',
  labW3Recheck: 'W3.6 recheck: completed guard after reload / native UI',
  labW5Sqlite: 'W5.1/5.2: in-Host built-in SQLite, transactions/FK/WAL/online backup/reopen',
  labJump: 'W2.2 / CAP-07: native jump to the designated H1 Session',
  labJumping: 'Opening the native Session…',
  labRunning: 'Running lab step…',
  labResult: 'Lab step result',
}

export const inject = ['remote', 'slots', 'locale']

const mono = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
const labelColor = 'var(--dsw-alias-label-secondary)'
const primaryColor = 'var(--dsw-alias-label-primary)'
const borderColor = 'var(--dsw-alias-border-l1)'

function show(value) {
  return value === null || value === undefined || value === '' ? '—' : String(value)
}

function PanelIcon({ size }) {
  return h(
    'svg',
    {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: 'none',
      'aria-hidden': true,
      style: { display: 'block' },
    },
    h('circle', { cx: 12, cy: 12, r: 7, stroke: 'currentColor', strokeWidth: 1.6 }),
    h('circle', { cx: 12, cy: 12, r: 2.4, fill: 'currentColor' }),
    h('path', {
      d: 'M12 2.6v3M12 18.4v3M2.6 12h3M18.4 12h3',
      stroke: 'currentColor',
      strokeWidth: 1.6,
      strokeLinecap: 'round',
    })
  )
}

function Row({ label, value, monoFont }) {
  return h(
    'div',
    {
      style: {
        display: 'grid',
        gridTemplateColumns: 'minmax(140px, 34%) 1fr',
        gap: 12,
        padding: '6px 0',
        borderBottom: `1px solid ${borderColor}`,
        fontSize: 13,
        lineHeight: 1.5,
        overflowWrap: 'anywhere',
      },
    },
    h('span', { style: { color: labelColor } }, label),
    h(
      'span',
      { style: monoFont ? { fontFamily: mono, color: primaryColor } : { color: primaryColor } },
      value
    )
  )
}

function Card({ title, children }) {
  return h(
    'section',
    {
      style: {
        background: 'var(--dsw-alias-bg-layer-1)',
        border: `1px solid ${borderColor}`,
        borderRadius: 12,
        padding: '14px 18px',
        marginTop: 16,
      },
    },
    title === undefined
      ? null
      : h(
          'h2',
          { style: { margin: '0 0 8px', fontSize: 14, fontWeight: 600, color: primaryColor } },
          title
        ),
    children
  )
}

function buttonStyle(primary, disabled) {
  return {
    appearance: 'none',
    border: primary ? '1px solid transparent' : `1px solid ${borderColor}`,
    borderRadius: 8,
    padding: '7px 14px',
    fontSize: 13,
    fontWeight: 500,
    cursor: disabled ? 'default' : 'pointer',
    opacity: disabled ? 0.55 : 1,
    background: primary ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-bg-layer-2)',
    color: primary ? 'var(--dsw-alias-bg-base)' : primaryColor,
  }
}

function formatError(result, fallback) {
  if (result && result.ok === false && result.error) {
    return `${result.error.code || 'error'}: ${result.error.message || ''}`
  }
  return fallback
}

function ProbePage({
  t,
  loadReport,
  runMarker,
  runWorkspace,
  runSessions,
  runPromptLab,
  runH1,
  runH1Verify,
  runLab,
  jumpToSession,
}) {
  const [report, setReport] = React.useState(null)
  const [reportError, setReportError] = React.useState(null)
  const [reportBusy, setReportBusy] = React.useState(false)
  const [marker, setMarker] = React.useState(null)
  const [markerError, setMarkerError] = React.useState(null)
  const [markerBusy, setMarkerBusy] = React.useState(false)
  const [workspace, setWorkspace] = React.useState(null)
  const [workspaceError, setWorkspaceError] = React.useState(null)
  const [workspaceBusy, setWorkspaceBusy] = React.useState(false)
  const [sessions, setSessions] = React.useState(null)
  const [sessionsError, setSessionsError] = React.useState(null)
  const [sessionsBusy, setSessionsBusy] = React.useState(false)
  const [promptLab, setPromptLab] = React.useState(null)
  const [promptLabError, setPromptLabError] = React.useState(null)
  const [promptLabBusy, setPromptLabBusy] = React.useState(false)
  const [h1, setH1] = React.useState(null)
  const [h1Error, setH1Error] = React.useState(null)
  const [h1Busy, setH1Busy] = React.useState(false)
  const [h1Verify, setH1Verify] = React.useState(null)
  const [h1VerifyError, setH1VerifyError] = React.useState(null)
  const [h1VerifyBusy, setH1VerifyBusy] = React.useState(false)
  const [lab, setLab] = React.useState(null)
  const [labError, setLabError] = React.useState(null)
  const [labBusy, setLabBusy] = React.useState(false)
  const [labStep, setLabStep] = React.useState(null)
  const [jump, setJump] = React.useState(null)
  const [jumpError, setJumpError] = React.useState(null)
  const [jumpBusy, setJumpBusy] = React.useState(false)
  const counter = React.useRef(0)
  const alive = React.useRef(true)

  React.useEffect(
    () => () => {
      alive.current = false
    },
    []
  )

  const load = React.useCallback(() => {
    setReportBusy(true)
    setReportError(null)
    Promise.resolve()
      .then(() => loadReport())
      .then((result) => {
        if (!alive.current) return
        if (result && result.ok) setReport(result.value)
        else setReportError(formatError(result, 'report query failed'))
      })
      .catch((error) => {
        if (alive.current) setReportError(error && error.message ? error.message : String(error))
      })
      .finally(() => {
        if (alive.current) setReportBusy(false)
      })
  }, [loadReport])

  React.useEffect(() => {
    load()
  }, [load])

  const trigger = () => {
    const stamp = new Date()
      .toISOString()
      .replace(/[^0-9]/g, '')
      .slice(0, 17)
    const requestId = `ui-${stamp}-${counter.current++}`
    setMarkerBusy(true)
    setMarkerError(null)
    Promise.resolve()
      .then(() => runMarker({ requestId, label: 'ui-smoke' }))
      .then((result) => {
        if (!alive.current) return
        if (result && result.ok) setMarker(result.value)
        else setMarkerError(formatError(result, 'marker command failed'))
      })
      .catch((error) => {
        if (alive.current) setMarkerError(error && error.message ? error.message : String(error))
      })
      .finally(() => {
        if (alive.current) setMarkerBusy(false)
      })
  }

  const prepareWorkspace = () => {
    const stamp = new Date()
      .toISOString()
      .replace(/[^0-9]/g, '')
      .slice(0, 12)
    const runId = `p0-${stamp}`
    setWorkspaceBusy(true)
    setWorkspaceError(null)
    Promise.resolve()
      .then(() => runWorkspace({ runId }))
      .then((result) => {
        if (!alive.current) return
        if (result && result.ok) setWorkspace(result.value)
        else setWorkspaceError(formatError(result, 'workspace fixture failed'))
      })
      .catch((error) => {
        if (alive.current) setWorkspaceError(error && error.message ? error.message : String(error))
      })
      .finally(() => {
        if (alive.current) setWorkspaceBusy(false)
      })
  }

  const createSessions = () => {
    setSessionsBusy(true)
    setSessionsError(null)
    Promise.resolve()
      .then(() => runSessions({ runId: null }))
      .then((result) => {
        if (!alive.current) return
        if (result && result.ok) setSessions(result.value)
        else setSessionsError(formatError(result, 'session lab failed'))
      })
      .catch((error) => {
        if (alive.current) setSessionsError(error && error.message ? error.message : String(error))
      })
      .finally(() => {
        if (alive.current) setSessionsBusy(false)
      })
  }

  const startPromptLab = () => {
    setPromptLabBusy(true)
    setPromptLabError(null)
    Promise.resolve()
      .then(() => runPromptLab({ runId: null }))
      .then((result) => {
        if (!alive.current) return
        if (result && result.ok) setPromptLab(result.value)
        else setPromptLabError(formatError(result, 'prompt lab failed'))
      })
      .catch((error) => {
        if (alive.current) setPromptLabError(error && error.message ? error.message : String(error))
      })
      .finally(() => {
        if (alive.current) setPromptLabBusy(false)
      })
  }

  const startH1 = () => {
    setH1Busy(true)
    setH1Error(null)
    Promise.resolve()
      .then(() => runH1({ runId: null }))
      .then((result) => {
        if (!alive.current) return
        if (result && result.ok) setH1(result.value)
        else setH1Error(formatError(result, 'H1 preparation failed'))
      })
      .catch((error) => {
        if (alive.current) setH1Error(error && error.message ? error.message : String(error))
      })
      .finally(() => {
        if (alive.current) setH1Busy(false)
      })
  }

  const startH1Verify = () => {
    setH1VerifyBusy(true)
    setH1VerifyError(null)
    Promise.resolve()
      .then(() => runH1Verify({ runId: null }))
      .then((result) => {
        if (!alive.current) return
        if (result && result.ok) setH1Verify(result.value)
        else setH1VerifyError(formatError(result, 'H1 verification failed'))
      })
      .catch((error) => {
        if (alive.current) setH1VerifyError(error && error.message ? error.message : String(error))
      })
      .finally(() => {
        if (alive.current) setH1VerifyBusy(false)
      })
  }

  const startLab = (step) => {
    setLabBusy(true)
    setLabStep(step)
    setLabError(null)
    Promise.resolve()
      .then(() => runLab({ step }))
      .then((result) => {
        if (!alive.current) return
        if (result && result.ok) setLab(result.value)
        else setLabError(formatError(result, 'lab step failed'))
      })
      .catch((error) => {
        if (alive.current) setLabError(error && error.message ? error.message : String(error))
      })
      .finally(() => {
        if (alive.current) setLabBusy(false)
      })
  }

  const startJump = () => {
    setJumpBusy(true)
    setJumpError(null)
    Promise.resolve()
      .then(() => jumpToSession())
      .then((result) => {
        if (!alive.current) return
        if (result && result.ok) setJump(result.value)
        else setJumpError(formatError(result, 'native jump failed'))
      })
      .catch((error) => {
        if (alive.current) setJumpError(error && error.message ? error.message : String(error))
      })
      .finally(() => {
        if (alive.current) setJumpBusy(false)
      })
  }

  const stateLabel = (status) => {
    if (status === 'ok') return t('ok')
    if (status === 'missing') return t('missing')
    return t('unreadable')
  }

  const header = h(
    'div',
    {
      style: {
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        gap: 16,
      },
    },
    h(
      'div',
      null,
      h(
        'h1',
        { style: { margin: '0 0 4px', fontSize: 20, fontWeight: 600, color: primaryColor } },
        t('title')
      ),
      h(
        'p',
        { style: { margin: 0, fontSize: 13, lineHeight: 1.6, color: labelColor } },
        t('subtitle')
      )
    ),
    h(
      'button',
      {
        type: 'button',
        style: buttonStyle(false, reportBusy),
        disabled: reportBusy,
        onClick: load,
      },
      t('refresh')
    )
  )

  let reportBody
  if (reportBusy && report === null) {
    reportBody = h('p', { style: { margin: 0, fontSize: 13, color: labelColor } }, t('loading'))
  } else if (reportError !== null) {
    reportBody = h(
      'p',
      {
        role: 'alert',
        style: { margin: 0, fontSize: 13, color: 'var(--dsw-alias-state-error-primary)' },
      },
      `${t('error')}: ${reportError}`
    )
  } else if (report !== null) {
    const host = report.host
    const versions = report.versions
    const storage = report.storage
    reportBody = h(
      React.Fragment,
      null,
      h(Row, { label: t('hostVersion'), value: show(host.dshVersion) }),
      h(Row, {
        label: t('probeVersion'),
        value: `${report.packageName}@${report.probeVersion}`,
        monoFont: true,
      }),
      h(Row, { label: t('platform'), value: `${host.platform} / ${host.arch}` }),
      h(Row, { label: t('executable'), value: host.executableName, monoFont: true }),
      h(Row, { label: t('packaged'), value: host.isPackaged ? t('yes') : t('no') }),
      h(Row, { label: t('node'), value: versions.node, monoFont: true }),
      h(Row, { label: t('electron'), value: show(versions.electron), monoFont: true }),
      h(Row, { label: t('chrome'), value: show(versions.chrome), monoFont: true }),
      h(Row, { label: t('v8'), value: versions.v8, monoFont: true }),
      h(Row, { label: t('abi'), value: versions.modules, monoFont: true }),
      h(Row, { label: t('stateFile'), value: storage.stateFile, monoFont: true }),
      h(Row, { label: t('stateStatus'), value: stateLabel(storage.stateStatus) }),
      h(Row, { label: t('markers'), value: String(storage.markerCount) }),
      h(Row, {
        label: t('lastIds'),
        value: storage.lastRequestIds.length === 0 ? t('none') : storage.lastRequestIds.join(', '),
        monoFont: true,
      }),
      report.notes && report.notes.length > 0
        ? h(
            'ul',
            {
              style: {
                margin: '10px 0 0',
                paddingLeft: 18,
                fontSize: 12,
                lineHeight: 1.6,
                color: labelColor,
              },
            },
            report.notes.map((note, index) => h('li', { key: index }, note))
          )
        : null
    )
  } else {
    reportBody = null
  }

  let markerBody = h(
    'p',
    { style: { margin: '0 0 10px', fontSize: 13, color: labelColor } },
    t('markerHint')
  )
  if (markerError !== null) {
    markerBody = h(
      React.Fragment,
      null,
      markerBody,
      h(
        'p',
        {
          role: 'alert',
          style: {
            margin: '0 0 10px',
            fontSize: 13,
            color: 'var(--dsw-alias-state-error-primary)',
          },
        },
        `${t('error')}: ${markerError}`
      )
    )
  } else if (marker !== null) {
    markerBody = h(
      React.Fragment,
      null,
      markerBody,
      h(Row, {
        label: t('markerStatus'),
        value: marker.status === 'recorded' ? t('recorded') : t('replayed'),
      }),
      h(Row, { label: t('requestId'), value: marker.requestId, monoFont: true }),
      h(Row, { label: t('markerId'), value: marker.markerId, monoFont: true }),
      h(Row, { label: t('acceptedAt'), value: marker.acceptedAt, monoFont: true }),
      h(Row, { label: t('total'), value: String(marker.total) })
    )
  }

  let workspaceBody = h(
    'p',
    { style: { margin: '0 0 10px', fontSize: 13, color: labelColor } },
    t('workspaceSection')
  )
  if (workspaceError !== null) {
    workspaceBody = h(
      React.Fragment,
      null,
      workspaceBody,
      h(
        'p',
        {
          role: 'alert',
          style: {
            margin: '0 0 10px',
            fontSize: 13,
            color: 'var(--dsw-alias-state-error-primary)',
          },
        },
        `${t('error')}: ${workspaceError}`
      )
    )
  } else if (workspace !== null) {
    workspaceBody = h(
      React.Fragment,
      null,
      workspaceBody,
      h(Row, { label: t('workspaceId'), value: workspace.workspaceId, monoFont: true }),
      h(Row, { label: t('workspaceTitle'), value: workspace.title }),
      h(Row, { label: t('workspacePath'), value: workspace.pathLabel, monoFont: true }),
      h(Row, { label: t('workspaceTotal'), value: String(workspace.totalWorkspaces) })
    )
  }

  let sessionsBody = null
  if (sessionsError !== null) {
    sessionsBody = h(
      'p',
      {
        role: 'alert',
        style: { margin: '0 0 10px', fontSize: 13, color: 'var(--dsw-alias-state-error-primary)' },
      },
      `${t('error')}: ${sessionsError}`
    )
  } else if (sessions !== null) {
    sessionsBody = h(
      'pre',
      {
        style: {
          margin: '0 0 10px',
          padding: 12,
          borderRadius: 8,
          background: 'var(--dsw-alias-bg-layer-2)',
          color: primaryColor,
          fontSize: 12,
          lineHeight: 1.5,
          overflowX: 'auto',
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
          fontFamily: mono,
        },
      },
      JSON.stringify(sessions, null, 2)
    )
  }

  let promptLabBody = null
  if (promptLabError !== null) {
    promptLabBody = h(
      'p',
      {
        role: 'alert',
        style: { margin: '0 0 10px', fontSize: 13, color: 'var(--dsw-alias-state-error-primary)' },
      },
      `${t('error')}: ${promptLabError}`
    )
  } else if (promptLab !== null) {
    promptLabBody = h(
      'pre',
      {
        style: {
          margin: '0 0 10px',
          padding: 12,
          borderRadius: 8,
          background: 'var(--dsw-alias-bg-layer-2)',
          color: primaryColor,
          fontSize: 12,
          lineHeight: 1.5,
          overflowX: 'auto',
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
          fontFamily: mono,
        },
      },
      JSON.stringify(promptLab, null, 2)
    )
  }

  let h1Body = null
  if (h1Error !== null) {
    h1Body = h(
      'p',
      {
        role: 'alert',
        style: { margin: '0 0 10px', fontSize: 13, color: 'var(--dsw-alias-state-error-primary)' },
      },
      `${t('error')}: ${h1Error}`
    )
  } else if (h1 !== null) {
    h1Body = h(
      'pre',
      {
        style: {
          margin: '0 0 10px',
          padding: 12,
          borderRadius: 8,
          background: 'var(--dsw-alias-bg-layer-2)',
          color: primaryColor,
          fontSize: 12,
          lineHeight: 1.5,
          overflowX: 'auto',
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
          fontFamily: mono,
        },
      },
      JSON.stringify(h1, null, 2)
    )
  }
  const h1VerifyText =
    h1VerifyError !== null
      ? h(
          'p',
          {
            role: 'alert',
            style: {
              margin: '0 0 10px',
              fontSize: 13,
              color: 'var(--dsw-alias-state-error-primary)',
            },
          },
          `${t('error')}: ${h1VerifyError}`
        )
      : h1Verify !== null
        ? h(
            'pre',
            {
              style: {
                margin: '10px 0',
                padding: 12,
                borderRadius: 8,
                background: 'var(--dsw-alias-bg-layer-2)',
                color: primaryColor,
                fontSize: 12,
                lineHeight: 1.5,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                fontFamily: mono,
              },
            },
            JSON.stringify(h1Verify, null, 2)
          )
        : null

  const labSteps = [
    ['w2-session-controls', 'labControls'],
    ['w2-h1-boundary', 'labH1Boundary'],
    ['w2-session-inspect', 'labInspect'],
    ['w2-scope-tools', 'labScope'],
    ['w2-scope-inspect', 'labScopeInspect'],
    ['w2-scope-fresh', 'labScopeFresh'],
    ['w3-arm-policy', 'labW3Arm'],
    ['w3-write-matrix', 'labW3Matrix'],
    ['w3-alias-links', 'labW3Links'],
    ['w3-process-sandbox', 'labW3Proc'],
    ['w3-complete-verify', 'labW3Complete'],
    ['w3-verify-completed', 'labW3Recheck'],
    ['w5-sqlite', 'labW5Sqlite'],
  ]
  const labBody = h(
    React.Fragment,
    null,
    h('p', { style: { margin: '0 0 10px', fontSize: 13, color: labelColor } }, t('labHint')),
    h(
      'div',
      { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 10 } },
      ...labSteps.map(([step, labelKey]) =>
        h(
          'button',
          {
            key: step,
            type: 'button',
            style: buttonStyle(false, labBusy),
            disabled: labBusy,
            onClick: () => startLab(step),
          },
          labBusy && labStep === step ? t('labRunning') : t(labelKey)
        )
      )
    ),
    labError !== null
      ? h(
          'p',
          {
            role: 'alert',
            style: { margin: 0, fontSize: 13, color: 'var(--dsw-alias-state-error-primary)' },
          },
          `${t('error')}: ${labError}`
        )
      : null,
    lab !== null
      ? h(
          React.Fragment,
          null,
          h(Row, { label: 'step', value: lab.step, monoFont: true }),
          h(Row, { label: 'status', value: lab.status }),
          h(Row, { label: 'summary', value: lab.summary, monoFont: true }),
          h(Row, { label: 'resultFile', value: lab.resultFile, monoFont: true }),
          h(Row, { label: 'durationMs', value: String(lab.durationMs) }),
          h(
            'pre',
            {
              style: {
                margin: '10px 0 0',
                padding: 12,
                borderRadius: 8,
                background: 'var(--dsw-alias-bg-layer-2)',
                color: primaryColor,
                fontSize: 12,
                lineHeight: 1.5,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                fontFamily: mono,
                maxHeight: 360,
                overflow: 'auto',
              },
            },
            lab.resultJson
          )
        )
      : null,
    h(
      'div',
      { style: { marginTop: 12, paddingTop: 12, borderTop: `1px solid ${borderColor}` } },
      h(
        'button',
        {
          type: 'button',
          style: buttonStyle(false, jumpBusy),
          disabled: jumpBusy,
          onClick: startJump,
        },
        jumpBusy ? t('labJumping') : t('labJump')
      ),
      jumpError !== null
        ? h(
            'p',
            {
              role: 'alert',
              style: {
                margin: '8px 0 0',
                fontSize: 13,
                color: 'var(--dsw-alias-state-error-primary)',
              },
            },
            `${t('error')}: ${jumpError}`
          )
        : null,
      jump !== null
        ? h(
            'p',
            { style: { margin: '8px 0 0', fontSize: 12, fontFamily: mono, color: labelColor } },
            `opened ${jump.sessionId} via ${jump.openedVia}`
          )
        : null
    )
  )

  return h(
    'div',
    {
      style: {
        height: '100%',
        overflow: 'auto',
        boxSizing: 'border-box',
        padding: '24px 28px 40px',
        background: 'var(--dsw-alias-bg-base)',
        color: primaryColor,
        fontFamily: 'inherit',
      },
    },
    h(
      'div',
      { style: { maxWidth: 920, margin: '0 auto' } },
      header,
      h(Card, { title: t('report') }, reportBody),
      h(
        Card,
        { title: t('markerSection') },
        markerBody,
        h(
          'button',
          {
            type: 'button',
            style: buttonStyle(true, markerBusy),
            disabled: markerBusy,
            onClick: trigger,
          },
          markerBusy ? t('triggering') : t('trigger')
        )
      ),
      h(
        Card,
        { title: t('workspaceSection') },
        workspaceBody,
        h(
          'button',
          {
            type: 'button',
            style: buttonStyle(false, workspaceBusy),
            disabled: workspaceBusy,
            onClick: prepareWorkspace,
          },
          workspaceBusy ? t('preparingWorkspace') : t('prepareWorkspace')
        )
      ),
      h(
        Card,
        { title: t('sessionsSection') },
        sessionsBody,
        h(
          'button',
          {
            type: 'button',
            style: buttonStyle(false, sessionsBusy),
            disabled: sessionsBusy,
            onClick: createSessions,
          },
          sessionsBusy ? t('creatingSessions') : t('createSessions')
        )
      ),
      h(
        Card,
        { title: t('promptSection') },
        promptLabBody,
        h(
          'button',
          {
            type: 'button',
            style: buttonStyle(false, promptLabBusy),
            disabled: promptLabBusy,
            onClick: startPromptLab,
          },
          promptLabBusy ? t('runningPromptLab') : t('runPromptLab')
        )
      ),
      h(
        Card,
        { title: t('h1Section') },
        h1Body,
        h(
          'button',
          { type: 'button', style: buttonStyle(false, h1Busy), disabled: h1Busy, onClick: startH1 },
          h1Busy ? t('preparingH1') : t('prepareH1')
        ),
        h(
          'div',
          { style: { marginTop: 8 } },
          h(
            'button',
            {
              type: 'button',
              style: buttonStyle(false, h1VerifyBusy),
              disabled: h1VerifyBusy,
              onClick: startH1Verify,
            },
            h1VerifyBusy ? t('verifyingH1') : t('verifyH1')
          )
        ),
        h1VerifyText
      ),
      h(Card, { title: t('labSection') }, labBody)
    )
  )
}

export function apply(ctx) {
  const t = ctx.locale.bind(NS)
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'runtime-probe: dictionaries')
  const mounted = Promise.resolve(ctx.remote.$mount(TYPERT_REMOTE))
  // The generated namespace service appears only after the contribution mounts.
  // Declare the dependency in a child scope so this plugin may read
  // `remote.runtimeProbe` without a global inject and its UI is owned by it.
  ctx.inject(['remote.runtimeProbe'], (remoteCtx) => {
    const api = {
      loadReport: async () => {
        await mounted
        return remoteCtx.remote.runtimeProbe.report()
      },
      runMarker: async (request) => {
        await mounted
        return remoteCtx.remote.runtimeProbe.marker(request)
      },
      runWorkspace: async (request) => {
        await mounted
        return remoteCtx.remote.runtimeProbe.prepareWorkspace(request)
      },
      runSessions: async (request) => {
        await mounted
        return remoteCtx.remote.runtimeProbe.createSessions(request)
      },
      runPromptLab: async (request) => {
        await mounted
        return remoteCtx.remote.runtimeProbe.runPromptLab(request)
      },
      runH1: async (request) => {
        await mounted
        return remoteCtx.remote.runtimeProbe.prepareH1(request)
      },
      runH1Verify: async (request) => {
        await mounted
        return remoteCtx.remote.runtimeProbe.verifyH1(request)
      },
      runLab: async (request) => {
        await mounted
        return remoteCtx.remote.runtimeProbe.runLab(request)
      },
      jumpToSession: async () => {
        await mounted
        const result = await remoteCtx.remote.runtimeProbe.verifyH1({ runId: null })
        if (!result || !result.ok) return result
        const id = result.value.h1SessionId
        const ui =
          (typeof ctx.get === 'function' ? ctx.get('uiWorkspace') : undefined) || ctx.uiWorkspace
        if (!ui || typeof ui.openSession !== 'function') {
          return {
            ok: false,
            error: {
              code: 'runtime-probe/ui-unavailable',
              message: 'uiWorkspace.openSession is unavailable',
            },
          }
        }
        ui.openSession(id)
        return { ok: true, value: { sessionId: id, openedVia: 'uiWorkspace.openSession' } }
      },
    }
    remoteCtx.slots.inject('sidebar.panellist', () =>
      remoteCtx.slots.register(
        {
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 50,
          locale: NS,
          label: () => t('panel'),
        },
        PanelIcon
      )
    )
    remoteCtx.slots.inject('main', () =>
      remoteCtx.slots.register(
        {
          name: 'main',
          key: PANEL_ID,
          locale: NS,
          inject: () => api,
        },
        ProbePage
      )
    )
  })
  return mounted
}
