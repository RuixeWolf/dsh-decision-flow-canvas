/**
 * Bilingual zh-CN/en dictionaries of the Decision Flow Canvas Client shell and
 * P2 workflow workbench. Every visible string goes through these dictionaries;
 * user content (titles, goals, constraints, stage names) never does. Keys are
 * shared across both locales and checked by unit tests.
 */
export const CLIENT_LOCALE_NAMESPACE = 'decisionFlowCanvas'

export const zh = {
  panel: '决策流画布',
  title: '决策流画布',
  subtitle: '基础层自检：读取宿主运行时与能力状态，并挂载一个空的图形渲染器兼容性画布。',
  statusSection: '基础层状态',
  loading: '正在查询宿主状态…',
  refresh: '刷新状态',
  refreshing: '正在刷新…',
  failed: '状态查询失败',
  error_capability: '宿主能力不可用',
  error_invalid: '请求未通过校验',
  error_host_unavailable: '宿主服务不可用',
  error_host_error: '宿主操作失败',
  error_permission_denied: '宿主拒绝权限',
  error_stale: '宿主连接已更换，已拒绝陈旧响应',
  error_unavailable: 'Remote 尚未挂载',
  error_unexpected: '未知错误',
  runtimeHeading: '运行时',
  hostVersion: 'DSH 版本',
  targetHostVersion: '目标版本',
  hostMatchesTarget: '与目标一致',
  platformArch: '平台 / 架构',
  nodeVersion: 'Node 版本',
  electronVersion: 'Electron 版本',
  capabilitiesHeading: '能力报告',
  reportHostVersion: '报告宿主版本',
  reportBasis: '证据依据',
  capabilityKey: '能力',
  capabilityStatus: '状态',
  capabilityLimits: '限制',
  rendererHeading: '渲染器',
  graphRenderer: '图形渲染器',
  pinnedVersion: '固定版本',
  canvasMode: '画布模式',
  styleKeys: '样式键',
  canvasHeading: '兼容性画布',
  canvasHint: '空画布：不显示工作流节点或业务边，节点拖动与连接已禁用。',
  canvasAria: '空的 Decision Flow Canvas 兼容性画布',
  rendererUnavailable: '图形渲染器或样式不可用',
  rendererMissingStyles: '未安装的样式',
  rendererMountFailed: 'React Flow 画布挂载失败',
  emptyCanvas: '当前没有节点或边',
  controlsAria: '画布控制',
  zoomIn: '放大',
  zoomOut: '缩小',
  fitView: '适应视图',
  nodeDescription: '空画布中的节点。',
  edgeDescription: '空画布中的连线。',
  yes: '是',
  no: '否',
  none: '（无）',
  unknownValue: '未知',
  status_yes: '可用（已实测）',
  status_partial: '部分可用',
  status_no: '不可用',
  status_unknown: '未验证',
  // Common
  back: '返回',
  cancel: '取消',
  confirm: '确认',
  retry: '重试',
  refreshStatus: '刷新',
  close: '关闭',
  clearFilters: '清除筛选',
  loadingShort: '加载中…',
  // Error mapping (Remote and project codes)
  error_workflow_not_found: '工作流不存在或无法访问',
  error_node_not_found: '节点不存在或不属于该工作流',
  error_root_already_exists: '该工作流已存在初始根节点',
  error_workspace_not_found: 'Workspace 不存在或不可访问',
  error_workspace_not_empty: '所选目录不是空目录',
  error_operation_conflict: '幂等键已被另一个请求占用',
  error_recovery_required: '操作结果未知，需要核对或显式确认',
  error_binding_registry_incomplete: 'Session 绑定登记表不完整，已拒绝创建原生 Session',
  error_native_session_already_bound: '该原生 Session 已被其他节点占用',
  error_root_provisioning_failed: '根节点准备失败（{stage}）：{reason}',
  error_storage_error: '存储操作失败：{reason}',
  error_unsafe_path: '路径或 staging 归属不安全：{reason}',
  error_destination_exists: '目标位置已存在内容，未覆盖',
  error_conflict: '版本冲突：{reason}',
  error_persistence_busy: '持久化繁忙，请稍后重试：{reason}',
  // Workflow list
  workbenchTitle: '决策流画布',
  workbenchSubtitle:
    '在 DSH Workspace 中创建工作流、准备独立的只读原生 Session，并在只读看板中查看节点。',
  workflowsTitle: '工作流',
  workflowsSubtitle: '列出所有已登记 Workspace 中的工作流（来自全局索引缓存）。',
  createWorkflow: '创建工作流',
  loadingWorkflows: '正在加载工作流列表…',
  loadWorkflowsFailed: '加载工作流列表失败',
  noWorkflowsTitle: '还没有工作流',
  noWorkflowsHint: '创建一个空白工作流，然后为它创建唯一的初始根节点。',
  noMatchingWorkflows: '没有符合筛选条件的工作流',
  searchWorkflows: '搜索工作流',
  searchWorkflowsPlaceholder: '按名称搜索…',
  filterWorkspace: '按 Workspace 筛选',
  filterLifecycle: '按生命周期筛选',
  filterAll: '全部',
  lifecycle_active: '进行中',
  lifecycle_completed: '已完成',
  lifecycleLabel: '生命周期',
  sortBy: '排序',
  sortModifiedDesc: '最近修改在前',
  sortModifiedAsc: '最早修改在前',
  sortTitleAsc: '名称 A→Z',
  sortTitleDesc: '名称 Z→A',
  groupUnknownWorkspace: '未知 Workspace',
  workspaceLabel: 'Workspace',
  modifiedAt: '修改时间',
  lastOpened: '上次打开',
  neverOpened: '尚未打开',
  openWorkflowAria: '打开工作流 {title}',
  workflowUntitled: '（缓存中暂无标题）',
  // Workflow metadata
  workflowHeaderBack: '返回工作流列表',
  workRoot: '工作根',
  descriptionLabel: '说明',
  noDescription: '（无说明）',
  implementationDefault: '默认实施模式',
  acceptanceDefault: '默认验收模式',
  gate_manual: '手动',
  gate_automatic: '自动',
  stagesLabel: '阶段',
  noStages: '未定义阶段',
  created: '创建时间',
  updated: '更新时间',
  modified: '修改时间',
  descriptionPlaceholder: '可选：这个工作流的目标与范围',
  // Creation flow
  createTitle: '创建工作流',
  createSubtitle: '选择位置并填写最小元数据；确认前不会写入任何目录或数据库。',
  locationSection: '工作流位置',
  locationExisting: '使用已注册的 Workspace',
  locationDedicated: '选取空目录并注册为专用 Workspace',
  chooseWorkspace: '选择 Workspace',
  chooseFolder: '选取空目录…',
  pickingFolder: '正在等待目录选择…',
  folderRegistered: '已注册为专用 Workspace',
  dedicatedHint: '仅接受真实存在的空目录（或只包含本插件 .decision-flow 的专用目录）。',
  directoryPickerUnavailable: '宿主目录选择器不可用',
  workspaceSelectLabel: '工作流所在的 Workspace',
  titleLabel: '名称',
  titlePlaceholder: '例如：架构方案评估',
  implModeLabel: '默认实施模式',
  acceptanceModeLabel: '默认验收模式',
  stagesSection: '阶段（可选，按顺序）',
  stagePlaceholder: '阶段名称',
  addStage: '添加阶段',
  removeStage: '移除阶段 {index}',
  moveStageUp: '上移阶段 {index}',
  moveStageDown: '下移阶段 {index}',
  stageNumber: '阶段 {index}',
  nextPreview: '下一步：确认工作根',
  previewing: '正在计算工作根…',
  previewFailed: '无法生成创建预览',
  confirmTitle: '确认工作根',
  confirmHint: '请确认以下精确工作根。确认前没有创建任何文件或工作流。',
  confirmCreate: '确认并创建工作流',
  creating: '正在创建工作流…',
  creationFailed: '创建工作流失败',
  creationSucceeded: '工作流已创建',
  backToForm: '返回修改',
  workspaceRequired: '请先选择 Workspace 或注册专用空目录',
  noWorkspacesAvailable: '没有可用的已注册 Workspace；请先选取空目录注册专用 Workspace。',
  validationTitle: '名称不能为空',
  validationGoal: '目标不能为空',
  validationStageEmpty: '阶段名称不能为空',
  validationStageDuplicate: '阶段名称不能重复',
  // Board
  boardHeading: '工作流看板',
  boardAria: '工作流只读看板',
  boardLegend: '连线图例',
  legendDispatch: '派发（实线）',
  legendCopy: '复制（虚线）',
  fitAll: '适应全局',
  relayout: '重新自动布局',
  stageFilter: '按阶段筛选',
  phaseFilter: '按业务阶段筛选',
  allStages: '全部阶段',
  unassignedStage: '未分配阶段',
  allPhases: '全部业务阶段',
  searchNodes: '搜索节点',
  searchNodesPlaceholder: '按标题或目标搜索…',
  nodeListHeading: '节点列表',
  locateNodeAria: '定位节点 {title}',
  noSearchResults: '没有匹配的节点',
  noNodesMatch: '没有符合筛选条件的节点',
  createInitialNode: '创建初始节点',
  emptyWorkflowTitle: '这个工作流还没有节点',
  emptyWorkflowHint: '创建一个初始根节点来准备节点目录与只读原生 Session。',
  loadGraphFailed: '加载工作流看板失败',
  reload: '重新加载',
  selected: '已选中',
  stageNone: '未分配阶段',
  phaseLabel: '业务阶段',
  healthLabel: '健康状态',
  sessionLabel: '原生会话',
  sessionAvailabilityLabel: '可用性',
  futureDecisions: '必需决策进度',
  futureArtifacts: '产物数量',
  notEnabled: '尚未启用',
  preferredBadge: '首选',
  sessionAvailable: '可用',
  sessionUnavailable: '不可用',
  // Node detail
  detailHeading: '节点详情',
  detailGoal: '目标',
  detailConstraints: '约束',
  noConstraints: '（无约束）',
  detailStage: '阶段',
  detailSession: '原生 Session',
  detailReadOnly: '只读状态',
  detailNativeId: '原生 Session ID',
  detailTimestamps: '时间',
  detailClose: '关闭节点详情',
  detailLoadFailed: '加载节点详情失败',
  readonly_read_only: '只读（已确认）',
  readonly_not_read_only: '已不再是只读（漂移）',
  readonly_unverified: '未确认（冷存储或不可观察）',
  bindingLabel: '绑定状态',
  binding_unbound: '未绑定',
  binding_reserved: '已预留',
  binding_bound: '已绑定',
  binding_unverified: '未确认',
  guardNotice: 'P2 只把原生 Session 准备为只读状态；不提供 P4 的 Agent 工具/写入 guard 保护。',
  futureActionsUnavailable: '决策、产物、交接、复制、派发、首选与完成操作在 P2 尚未启用。',
  readOnlyDriftWarning: '警告：已准备好的根原生 Session 不再处于只读模式，P2 的只读保护不再生效。',
  nativeJump: '打开原生 Session',
  jumping: '正在打开原生 Session…',
  nativeJumpUnavailable_unbound: '节点尚未绑定原生 Session，无法跳转',
  nativeJumpUnavailable_missing: '原生 Session 已缺失，跳转已禁用',
  nativeJumpUnavailable_unknown: '原生 Session 状态未知，暂不能跳转',
  nativeJumpUnavailable_unavailable: '原生 Session 当前不可用，跳转已禁用',
  nativeJumpUnavailable_navigation: '宿主原生导航不可用',
  jumpFailedRefresh: '刷新会话目录失败，未执行跳转',
  jumpFailedTimeout: '刷新会话目录后仍未找到目标 Session，未执行跳转',
  jumpFailedNotCatalogued: '目标 Session 不在当前会话目录中，未执行跳转',
  jumpFailedOpen: '宿主拒绝打开原生 Session',
  jumpOpened: '已请求宿主打开同一原生 Session',
  // Native status
  nativeStatus_unbound: '未绑定',
  nativeStatus_cold: '冷存储（已保存）',
  nativeStatus_idle: '空闲',
  nativeStatus_running: '运行中',
  nativeStatus_waiting_input: '等待输入',
  nativeStatus_unknown: '未知',
  nativeStatus_missing: '缺失',
  sessionStatusRefresh: '刷新状态',
  sessionStatusError: '原生状态查询失败',
  // Node phases
  phase_provisioning: '准备中',
  phase_draft: '草稿',
  phase_analyzing: '分析中',
  phase_awaiting_decisions: '等待决策',
  phase_awaiting_implementation: '等待实施',
  phase_implementing: '实施中',
  phase_awaiting_acceptance: '等待验收',
  phase_completed: '已完成',
  phase_paused: '已暂停',
  phase_failed: '失败',
  // Node health
  health_ok: '正常',
  health_native_missing: '原生会话缺失',
  health_files_missing: '文件缺失',
  health_integrity_mismatch: '完整性不一致',
  health_recovery_required: '需要恢复对账',
  health_incompatible: '不兼容',
  // Root creation
  rootWizardTitle: '创建初始节点',
  rootWizardHint:
    '每个工作流只有一个初始根节点。提交后会先持久化意图，再准备节点目录、只读原生 Session 与唯一绑定。',
  rootTitleLabel: '标题',
  rootGoalLabel: '目标',
  rootConstraintsLabel: '约束（每行一条，可选）',
  rootStageLabel: '阶段（可选）',
  rootNoStage: '不指定阶段',
  rootSubmit: '创建初始节点',
  rootSubmitting: '正在准备根节点…',
  rootProgress: '正在准备节点目录与只读原生 Session…',
  rootFailed: '根节点准备未完成',
  rootReady: '初始节点已就绪（draft）',
  rootRecoveryRequired: '原生 Session 创建结果未知，需要核对',
  rootCheckCandidates: '查找候选 Session',
  rootLoadingCandidates: '正在查找候选 Session…',
  rootNoCandidates: '未发现可采纳的候选 Session',
  rootCandidatesHint: '候选只会列出，不会自动采纳；请显式选择并确认。',
  rootAdopt: '采纳所选候选',
  rootAdopting: '正在采纳所选候选…',
  rootRejectCandidates: '收起候选列表',
  rootRetryDirect: '重试',
  rootRetryNeedsConfirm: '我已核对原生会话列表，确认上次未创建 Session',
  rootRetryConfirm: '确认未创建并重试',
  rootRetrying: '正在重试…',
  rootReconcile: '对账状态',
  rootReconciling: '正在对账…',
  rootCandidateLabel: '候选 Session {id}',
  rootCandidateRunning: '运行中',
  rootCandidateBlank: '空白',
  rootCandidateAgent: 'Agent 可用',
  rootSessionEvidence: '已有已记录的 Session 证据；重试将继续同一原生 Session，不会再次创建。',
  rootConfirmHint: '未知结果不能直接重试；请先核对候选，或明确确认上次未创建。',
  rootOperationStage: '阶段',
  rootOperationState: '操作状态',
  rootLastError: '最近错误',
  opState_pending: '待执行',
  opState_in_progress: '执行中',
  opState_succeeded: '成功',
  opState_failed: '失败',
  opState_recovery_required: '需要恢复对账',
  opState_none: '（无操作）',
  // Provisioning stages / reasons (closed token labels)
  provisionStage_directory: '节点目录',
  provisionStage_create: '创建原生 Session',
  provisionStage_prepare: '只读与工作目录准备',
  provisionStage_bind: '唯一绑定',
  provisionStage_finalize: '收尾',
  'provisionReason_enclosure-invalid': '封闭目录无效',
  'provisionReason_enclosure-missing': '封闭目录不存在',
  'provisionReason_enclosure-link': '封闭目录包含链接',
  'provisionReason_enclosure-outside-root': '封闭目录越出授权根',
  'provisionReason_session-not-found': '宿主中找不到 Session',
  'provisionReason_read-only-unavailable': '宿主未提供只读预设',
  'provisionReason_read-only-not-applied': '只读模式未生效',
  'provisionReason_working-directory-not-applied': '工作目录设置失败',
  'provisionReason_working-directory-mismatch': '工作目录与预期不一致',
  'provisionReason_sandbox-root-mismatch': '沙箱根与预期不一致',
  'provisionReason_host-rejected': '宿主明确拒绝',
  'provisionReason_permission-denied': '宿主权限被拒绝',
  'provisionReason_capability-unavailable': '宿主能力不可用',
  'provisionReason_unknown-outcome': '宿主结果未知',
  'provisionReason_host-error': '宿主操作失败',
  'provisionReason_storage-error': '存储操作失败',
} as const

export type ClientMessageKey = keyof typeof zh

export const en: Readonly<Record<ClientMessageKey, string>> = Object.freeze({
  panel: 'Decision Flow Canvas',
  title: 'Decision Flow Canvas',
  subtitle:
    'Foundation self-check: reads the host runtime and capability status and mounts an empty graph renderer compatibility canvas.',
  statusSection: 'Foundation status',
  loading: 'Querying host status…',
  refresh: 'Refresh status',
  refreshing: 'Refreshing…',
  failed: 'Status query failed',
  error_capability: 'A host capability is unavailable',
  error_invalid: 'The request was rejected',
  error_host_unavailable: 'The host service is unavailable',
  error_host_error: 'The host operation failed',
  error_permission_denied: 'The host denied permission',
  error_stale: 'The host connection changed; a stale response was rejected',
  error_unavailable: 'The Remote namespace is not mounted yet',
  error_unexpected: 'Unexpected error',
  runtimeHeading: 'Runtime',
  hostVersion: 'DSH version',
  targetHostVersion: 'Target version',
  hostMatchesTarget: 'Matches target',
  platformArch: 'Platform / architecture',
  nodeVersion: 'Node version',
  electronVersion: 'Electron version',
  capabilitiesHeading: 'Capability report',
  reportHostVersion: 'Report host version',
  reportBasis: 'Evidence basis',
  capabilityKey: 'Capability',
  capabilityStatus: 'Status',
  capabilityLimits: 'Limits',
  rendererHeading: 'Renderer',
  graphRenderer: 'Graph renderer',
  pinnedVersion: 'Pinned version',
  canvasMode: 'Canvas mode',
  styleKeys: 'Style keys',
  canvasHeading: 'Compatibility canvas',
  canvasHint:
    'Empty canvas: no workflow nodes or business edges; dragging and connecting are disabled.',
  canvasAria: 'Empty Decision Flow Canvas compatibility canvas',
  rendererUnavailable: 'The graph renderer or its styles are unavailable',
  rendererMissingStyles: 'Missing styles',
  rendererMountFailed: 'The React Flow canvas failed to mount',
  emptyCanvas: 'There are no nodes or edges',
  controlsAria: 'Canvas controls',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  fitView: 'Fit view',
  nodeDescription: 'A node on the empty canvas.',
  edgeDescription: 'An edge on the empty canvas.',
  yes: 'Yes',
  no: 'No',
  none: '(none)',
  unknownValue: 'Unknown',
  status_yes: 'Available (verified)',
  status_partial: 'Partially available',
  status_no: 'Unavailable',
  status_unknown: 'Unverified',
  back: 'Back',
  cancel: 'Cancel',
  confirm: 'Confirm',
  retry: 'Retry',
  refreshStatus: 'Refresh',
  close: 'Close',
  clearFilters: 'Clear filters',
  loadingShort: 'Loading…',
  error_workflow_not_found: 'The workflow does not exist or is not accessible',
  error_node_not_found: 'The node does not exist or does not belong to this workflow',
  error_root_already_exists: 'This workflow already has an initial root node',
  error_workspace_not_found: 'The workspace does not exist or is not accessible',
  error_workspace_not_empty: 'The selected folder is not empty',
  error_operation_conflict: 'The idempotency key is already used by another request',
  error_recovery_required:
    'The outcome is unknown and needs reconciliation or explicit confirmation',
  error_binding_registry_incomplete:
    'The Session binding registry is incomplete; native Session creation was refused',
  error_native_session_already_bound: 'That native Session is already occupied by another node',
  error_root_provisioning_failed: 'Root node preparation failed ({stage}): {reason}',
  error_storage_error: 'Storage operation failed: {reason}',
  error_unsafe_path: 'Unsafe path or staging ownership: {reason}',
  error_destination_exists: 'The destination already exists and was not overwritten',
  error_conflict: 'Revision conflict: {reason}',
  error_persistence_busy: 'Persistence is busy; try again later: {reason}',
  workbenchTitle: 'Decision Flow Canvas',
  workbenchSubtitle:
    'Create workflows in DSH Workspaces, prepare independent read-only native Sessions, and inspect nodes on a read-only board.',
  workflowsTitle: 'Workflows',
  workflowsSubtitle: 'Workflows across all registered Workspaces (from the global index cache).',
  createWorkflow: 'Create workflow',
  loadingWorkflows: 'Loading workflows…',
  loadWorkflowsFailed: 'Failed to load workflows',
  noWorkflowsTitle: 'No workflows yet',
  noWorkflowsHint: 'Create a blank workflow, then create its single initial root node.',
  noMatchingWorkflows: 'No workflows match the current filters',
  searchWorkflows: 'Search workflows',
  searchWorkflowsPlaceholder: 'Search by name…',
  filterWorkspace: 'Filter by Workspace',
  filterLifecycle: 'Filter by lifecycle',
  filterAll: 'All',
  lifecycle_active: 'Active',
  lifecycle_completed: 'Completed',
  lifecycleLabel: 'Lifecycle',
  sortBy: 'Sort',
  sortModifiedDesc: 'Recently modified first',
  sortModifiedAsc: 'Earliest modified first',
  sortTitleAsc: 'Name A→Z',
  sortTitleDesc: 'Name Z→A',
  groupUnknownWorkspace: 'Unknown Workspace',
  workspaceLabel: 'Workspace',
  modifiedAt: 'Modified',
  lastOpened: 'Last opened',
  neverOpened: 'Never opened',
  openWorkflowAria: 'Open workflow {title}',
  workflowUntitled: '(no cached title)',
  workflowHeaderBack: 'Back to workflow list',
  workRoot: 'Work root',
  descriptionLabel: 'Description',
  noDescription: '(no description)',
  implementationDefault: 'Default implementation mode',
  acceptanceDefault: 'Default acceptance mode',
  gate_manual: 'Manual',
  gate_automatic: 'Automatic',
  stagesLabel: 'Stages',
  noStages: 'No stages defined',
  created: 'Created',
  updated: 'Updated',
  modified: 'Modified',
  descriptionPlaceholder: 'Optional: goal and scope of this workflow',
  createTitle: 'Create workflow',
  createSubtitle: 'Choose a location and minimal metadata; nothing is written before confirmation.',
  locationSection: 'Workflow location',
  locationExisting: 'Use a registered Workspace',
  locationDedicated: 'Pick an empty folder and register it as a dedicated Workspace',
  chooseWorkspace: 'Choose Workspace',
  chooseFolder: 'Pick an empty folder…',
  pickingFolder: 'Waiting for the directory picker…',
  folderRegistered: 'Registered as a dedicated Workspace',
  dedicatedHint:
    "Only a real existing empty folder (or a dedicated folder containing only this plugin's .decision-flow) is accepted.",
  directoryPickerUnavailable: 'The host directory picker is unavailable',
  workspaceSelectLabel: 'Workspace for this workflow',
  titleLabel: 'Name',
  titlePlaceholder: 'e.g. Architecture options review',
  implModeLabel: 'Default implementation mode',
  acceptanceModeLabel: 'Default acceptance mode',
  stagesSection: 'Stages (optional, ordered)',
  stagePlaceholder: 'Stage name',
  addStage: 'Add stage',
  removeStage: 'Remove stage {index}',
  moveStageUp: 'Move stage {index} up',
  moveStageDown: 'Move stage {index} down',
  stageNumber: 'Stage {index}',
  nextPreview: 'Next: confirm work root',
  previewing: 'Computing work root…',
  previewFailed: 'Could not create the preview',
  confirmTitle: 'Confirm work root',
  confirmHint: 'Confirm this exact work root. Nothing has been created before confirmation.',
  confirmCreate: 'Confirm and create workflow',
  creating: 'Creating workflow…',
  creationFailed: 'Workflow creation failed',
  creationSucceeded: 'Workflow created',
  backToForm: 'Back to edit',
  workspaceRequired: 'Choose a Workspace or register a dedicated empty folder first',
  noWorkspacesAvailable:
    'No registered Workspace is available; pick an empty folder to register a dedicated Workspace.',
  validationTitle: 'The name is required',
  validationGoal: 'The goal is required',
  validationStageEmpty: 'Stage names cannot be empty',
  validationStageDuplicate: 'Stage names must be distinct',
  boardHeading: 'Workflow board',
  boardAria: 'Read-only workflow board',
  boardLegend: 'Edge legend',
  legendDispatch: 'Dispatch (solid)',
  legendCopy: 'Copy (dashed)',
  fitAll: 'Fit all',
  relayout: 'Re-run auto layout',
  stageFilter: 'Filter by stage',
  phaseFilter: 'Filter by business phase',
  allStages: 'All stages',
  unassignedStage: 'Unassigned stage',
  allPhases: 'All business phases',
  searchNodes: 'Search nodes',
  searchNodesPlaceholder: 'Search by title or goal…',
  nodeListHeading: 'Node list',
  locateNodeAria: 'Locate node {title}',
  noSearchResults: 'No matching nodes',
  noNodesMatch: 'No nodes match the active filters',
  createInitialNode: 'Create initial node',
  emptyWorkflowTitle: 'This workflow has no nodes yet',
  emptyWorkflowHint:
    'Create an initial root node to prepare its node directory and read-only native Session.',
  loadGraphFailed: 'Failed to load the workflow board',
  reload: 'Reload',
  selected: 'Selected',
  stageNone: 'Unassigned stage',
  phaseLabel: 'Business phase',
  healthLabel: 'Health',
  sessionLabel: 'Native Session',
  sessionAvailabilityLabel: 'Availability',
  futureDecisions: 'Required-decision progress',
  futureArtifacts: 'Artifact count',
  notEnabled: 'Not yet enabled',
  preferredBadge: 'Preferred',
  sessionAvailable: 'Available',
  sessionUnavailable: 'Unavailable',
  detailHeading: 'Node detail',
  detailGoal: 'Goal',
  detailConstraints: 'Constraints',
  noConstraints: '(no constraints)',
  detailStage: 'Stage',
  detailSession: 'Native Session',
  detailReadOnly: 'Read-only posture',
  detailNativeId: 'Native Session ID',
  detailTimestamps: 'Timestamps',
  detailClose: 'Close node detail',
  detailLoadFailed: 'Failed to load node detail',
  readonly_read_only: 'Read-only (confirmed)',
  readonly_not_read_only: 'No longer read-only (drift)',
  readonly_unverified: 'Unconfirmed (cold storage or unobservable)',
  bindingLabel: 'Binding',
  binding_unbound: 'Unbound',
  binding_reserved: 'Reserved',
  binding_bound: 'Bound',
  binding_unverified: 'Unverified',
  guardNotice:
    'P2 only prepares the native Session as read-only; it does not provide P4 Agent tool/write guard protection.',
  futureActionsUnavailable:
    'Decisions, artifacts, handoff, copy, dispatch, preferred and completion actions are not enabled in P2.',
  readOnlyDriftWarning:
    "Warning: the prepared root native Session is no longer in read-only mode; P2's read-only posture is no longer in effect.",
  nativeJump: 'Open native Session',
  jumping: 'Opening native Session…',
  nativeJumpUnavailable_unbound: 'This node has no bound native Session to open',
  nativeJumpUnavailable_missing: 'The native Session is missing; native jump is disabled',
  nativeJumpUnavailable_unknown:
    'The native Session state is unknown; native jump is unavailable for now',
  nativeJumpUnavailable_unavailable:
    'The native Session is currently unavailable; native jump is disabled',
  nativeJumpUnavailable_navigation: 'Host native navigation is unavailable',
  jumpFailedRefresh: 'Refreshing the Session catalogue failed; navigation was not performed',
  jumpFailedTimeout:
    'The target Session did not appear after refreshing the catalogue; navigation was not performed',
  jumpFailedNotCatalogued:
    'The target Session is not in the current catalogue; navigation was not performed',
  jumpFailedOpen: 'The host refused to open the native Session',
  jumpOpened: 'Requested the host to open the same native Session',
  nativeStatus_unbound: 'Unbound',
  nativeStatus_cold: 'Cold storage (stored)',
  nativeStatus_idle: 'Idle',
  nativeStatus_running: 'Running',
  nativeStatus_waiting_input: 'Waiting for input',
  nativeStatus_unknown: 'Unknown',
  nativeStatus_missing: 'Missing',
  sessionStatusRefresh: 'Refresh status',
  sessionStatusError: 'Native status query failed',
  phase_provisioning: 'Provisioning',
  phase_draft: 'Draft',
  phase_analyzing: 'Analyzing',
  phase_awaiting_decisions: 'Awaiting decisions',
  phase_awaiting_implementation: 'Awaiting implementation',
  phase_implementing: 'Implementing',
  phase_awaiting_acceptance: 'Awaiting acceptance',
  phase_completed: 'Completed',
  phase_paused: 'Paused',
  phase_failed: 'Failed',
  health_ok: 'OK',
  health_native_missing: 'Native Session missing',
  health_files_missing: 'Files missing',
  health_integrity_mismatch: 'Integrity mismatch',
  health_recovery_required: 'Recovery required',
  health_incompatible: 'Incompatible',
  rootWizardTitle: 'Create initial node',
  rootWizardHint:
    'Each workflow has a single initial root node. Submitting persists the intent before preparing the node directory, read-only native Session and unique binding.',
  rootTitleLabel: 'Title',
  rootGoalLabel: 'Goal',
  rootConstraintsLabel: 'Constraints (one per line, optional)',
  rootStageLabel: 'Stage (optional)',
  rootNoStage: 'No stage',
  rootSubmit: 'Create initial node',
  rootSubmitting: 'Preparing root node…',
  rootProgress: 'Preparing the node directory and read-only native Session…',
  rootFailed: 'Root node preparation did not complete',
  rootReady: 'The initial node is ready (draft)',
  rootRecoveryRequired: 'The native Session creation outcome is unknown and needs review',
  rootCheckCandidates: 'Find candidate Sessions',
  rootLoadingCandidates: 'Loading candidate Sessions…',
  rootNoCandidates: 'No adoptable candidate Session was found',
  rootCandidatesHint:
    'Candidates are only listed and never adopted automatically; select and confirm explicitly.',
  rootAdopt: 'Adopt selected candidate',
  rootAdopting: 'Adopting selected candidate…',
  rootRejectCandidates: 'Hide candidates',
  rootRetryDirect: 'Retry',
  rootRetryNeedsConfirm: 'I checked the native Session list and confirm no Session was created',
  rootRetryConfirm: 'Confirm not created and retry',
  rootRetrying: 'Retrying…',
  rootReconcile: 'Reconcile state',
  rootReconciling: 'Reconciling…',
  rootCandidateLabel: 'Candidate Session {id}',
  rootCandidateRunning: 'Running',
  rootCandidateBlank: 'Blank',
  rootCandidateAgent: 'Agent available',
  rootSessionEvidence:
    'Recorded Session evidence exists; retry continues the same native Session and never creates another one.',
  rootConfirmHint:
    'An unknown outcome cannot be retried directly; review candidates first or explicitly confirm that nothing was created.',
  rootOperationStage: 'Stage',
  rootOperationState: 'Operation state',
  rootLastError: 'Last error',
  opState_pending: 'Pending',
  opState_in_progress: 'In progress',
  opState_succeeded: 'Succeeded',
  opState_failed: 'Failed',
  opState_recovery_required: 'Recovery required',
  opState_none: '(no operation)',
  provisionStage_directory: 'Node directory',
  provisionStage_create: 'Create native Session',
  provisionStage_prepare: 'Read-only and working-directory preparation',
  provisionStage_bind: 'Unique binding',
  provisionStage_finalize: 'Finalization',
  'provisionReason_enclosure-invalid': 'Invalid enclosure',
  'provisionReason_enclosure-missing': 'Enclosure missing',
  'provisionReason_enclosure-link': 'Enclosure contains a link',
  'provisionReason_enclosure-outside-root': 'Enclosure escapes the authorized root',
  'provisionReason_session-not-found': 'Session not found in the host',
  'provisionReason_read-only-unavailable': 'Host has no read-only preset',
  'provisionReason_read-only-not-applied': 'Read-only mode was not applied',
  'provisionReason_working-directory-not-applied': 'Working directory could not be set',
  'provisionReason_working-directory-mismatch':
    'Working directory differs from the expected enclosure',
  'provisionReason_sandbox-root-mismatch': 'Sandbox root differs from the expected enclosure',
  'provisionReason_host-rejected': 'Host explicitly rejected',
  'provisionReason_permission-denied': 'Host permission denied',
  'provisionReason_capability-unavailable': 'Host capability unavailable',
  'provisionReason_unknown-outcome': 'Host outcome unknown',
  'provisionReason_host-error': 'Host operation failed',
  'provisionReason_storage-error': 'Storage operation failed',
})

/** Returns dictionary keys missing from either locale (empty when balanced). */
export function missingDictionaryKeys(
  left: Readonly<Record<string, string>>,
  right: Readonly<Record<string, string>>
): readonly string[] {
  const missing: string[] = []
  for (const key of Object.keys(left).sort()) {
    if (!Object.hasOwn(right, key)) missing.push(key)
  }
  for (const key of Object.keys(right).sort()) {
    if (!Object.hasOwn(left, key)) missing.push(key)
  }
  return missing
}

/** Splits a host locale snapshot id (`zh`, `zh-CN`, `en`, `en-US`) into a dictionary locale. */
export function resolveClientLocale(locale: string | null | undefined): 'zh' | 'en' {
  return typeof locale === 'string' && locale.toLowerCase().startsWith('zh') ? 'zh' : 'en'
}

/** Looks up a shell message, substituting `{name}` parameters verbatim. */
export function translateClient(
  locale: string | null | undefined,
  key: ClientMessageKey,
  params: Readonly<Record<string, string | number>> = {}
): string {
  const dictionary = resolveClientLocale(locale) === 'zh' ? zh : en
  const template = dictionary[key]
  return template.replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g, (match: string, name: string) => {
    if (!Object.hasOwn(params, name)) return match
    const value = params[name]
    return value === undefined ? '' : String(value)
  })
}

const ERROR_KEY_BY_CODE: Readonly<Record<string, ClientMessageKey>> = {
  'decision-flow/capability-unavailable': 'error_capability',
  'decision-flow/invalid-request': 'error_invalid',
  'decision-flow/host-unavailable': 'error_host_unavailable',
  'decision-flow/host-error': 'error_host_error',
  'decision-flow/stale-response': 'error_stale',
  'decision-flow/unavailable': 'error_unavailable',
  'decision-flow/workflow-not-found': 'error_workflow_not_found',
  'decision-flow/node-not-found': 'error_node_not_found',
  'decision-flow/root-already-exists': 'error_root_already_exists',
  'decision-flow/workspace-not-found': 'error_workspace_not_found',
  'decision-flow/workspace-not-empty': 'error_workspace_not_empty',
  'decision-flow/operation-conflict': 'error_operation_conflict',
  'decision-flow/recovery-required': 'error_recovery_required',
  'decision-flow/binding-registry-incomplete': 'error_binding_registry_incomplete',
  'decision-flow/native-session-already-bound': 'error_native_session_already_bound',
  'decision-flow/root-provisioning-failed': 'error_root_provisioning_failed',
  'decision-flow/storage-error': 'error_storage_error',
  'decision-flow/unsafe-path': 'error_unsafe_path',
  'decision-flow/destination-exists': 'error_destination_exists',
  'decision-flow/conflict': 'error_conflict',
  'decision-flow/persistence-busy': 'error_persistence_busy',
  CAPABILITY_UNAVAILABLE: 'error_capability',
  PERMISSION_DENIED: 'error_permission_denied',
  NATIVE_OUTCOME_UNKNOWN: 'error_recovery_required',
  RECOVERY_REQUIRED: 'error_recovery_required',
  INVALID_REQUEST: 'error_invalid',
  WORKFLOW_NOT_FOUND: 'error_workflow_not_found',
  NODE_NOT_FOUND: 'error_node_not_found',
  ROOT_ALREADY_EXISTS: 'error_root_already_exists',
  WORKSPACE_NOT_FOUND: 'error_workspace_not_found',
  WORKSPACE_NOT_EMPTY: 'error_workspace_not_empty',
  OPERATION_IDEMPOTENCY_CONFLICT: 'error_operation_conflict',
  BINDING_REGISTRY_INCOMPLETE: 'error_binding_registry_incomplete',
  NATIVE_SESSION_ALREADY_BOUND: 'error_native_session_already_bound',
  ROOT_PROVISIONING_FAILED: 'error_root_provisioning_failed',
  DESTINATION_EXISTS: 'error_destination_exists',
  CONFLICT_REVISION: 'error_conflict',
  PATH_UNSAFE: 'error_unsafe_path',
  FILE_LINK_UNSAFE: 'error_unsafe_path',
  STAGING_OWNERSHIP_INVALID: 'error_unsafe_path',
  FILE_CHANGED: 'error_storage_error',
  FILE_INTEGRITY_MISMATCH: 'error_storage_error',
  FILE_LOCKED: 'error_storage_error',
  FILE_LIMIT_EXCEEDED: 'error_storage_error',
  FILE_IO_FAILED: 'error_storage_error',
  CROSS_VOLUME_UNSUPPORTED: 'error_storage_error',
  DATABASE_CORRUPT: 'error_storage_error',
  DATABASE_MISSING: 'error_storage_error',
  MIGRATION_FAILED: 'error_storage_error',
  SCHEMA_VERSION_UNSUPPORTED: 'error_storage_error',
  PERSISTENCE_BUSY: 'error_persistence_busy',
  INVALID_TRANSITION: 'error_invalid',
  RELATION_IMMUTABLE: 'error_invalid',
  NODE_BUSY: 'error_persistence_busy',
}

/** Maps a stable namespaced Remote error or project error code to a localized message key. */
export function errorMessageKey(code: string): ClientMessageKey {
  return ERROR_KEY_BY_CODE[code] ?? 'error_unexpected'
}

const STAGE_KEYS: Readonly<Record<string, ClientMessageKey>> = {
  directory: 'provisionStage_directory',
  create: 'provisionStage_create',
  prepare: 'provisionStage_prepare',
  bind: 'provisionStage_bind',
  finalize: 'provisionStage_finalize',
}

const REASON_KEYS: Readonly<Record<string, ClientMessageKey>> = {
  'enclosure-invalid': 'provisionReason_enclosure-invalid',
  'enclosure-missing': 'provisionReason_enclosure-missing',
  'enclosure-link': 'provisionReason_enclosure-link',
  'enclosure-outside-root': 'provisionReason_enclosure-outside-root',
  'session-not-found': 'provisionReason_session-not-found',
  'read-only-unavailable': 'provisionReason_read-only-unavailable',
  'read-only-not-applied': 'provisionReason_read-only-not-applied',
  'working-directory-not-applied': 'provisionReason_working-directory-not-applied',
  'working-directory-mismatch': 'provisionReason_working-directory-mismatch',
  'sandbox-root-mismatch': 'provisionReason_sandbox-root-mismatch',
  'host-rejected': 'provisionReason_host-rejected',
  'permission-denied': 'provisionReason_permission-denied',
  'capability-unavailable': 'provisionReason_capability-unavailable',
  'unknown-outcome': 'provisionReason_unknown-outcome',
  'host-error': 'provisionReason_host-error',
  'storage-error': 'provisionReason_storage-error',
}

export interface LocalizedErrorText {
  readonly key: ClientMessageKey
  readonly params: Readonly<Record<string, string | number>>
}

const ERROR_WITH_PARAMS: ReadonlySet<string> = new Set([
  'error_root_provisioning_failed',
  'error_storage_error',
  'error_unsafe_path',
  'error_conflict',
  'error_persistence_busy',
])

/**
 * Builds a localized error template + safe params for a Remote/client error.
 * Provisioning stage and reason tokens are mapped to localized labels; other
 * params are inserted verbatim and never treated as translated content.
 */
export function localizedErrorText(
  code: string,
  params: Readonly<Record<string, unknown>> = {}
): LocalizedErrorText {
  const key = errorMessageKey(code)
  if (!ERROR_WITH_PARAMS.has(key)) return { key, params: {} }
  const output: Record<string, string | number> = {}
  if (typeof params['reason'] === 'string') {
    const reason = params['reason']
    const reasonKey = REASON_KEYS[reason]
    output['reason'] = reasonKey ?? safeTokenText(reason)
  }
  if (typeof params['stage'] === 'string') {
    const stage = params['stage']
    const stageKey = STAGE_KEYS[stage]
    output['stage'] = stageKey ?? safeTokenText(stage)
  }
  return { key, params: output }
}

function safeTokenText(value: string): string {
  return /^[A-Za-z0-9._-]{1,64}$/.test(value) ? value : '?'
}

/** Translates a localized error template: stage/reason values may be message keys. */
export function translateErrorMessage(
  locale: string | null | undefined,
  code: string,
  params: Readonly<Record<string, unknown>> = {}
): string {
  const text = localizedErrorText(code, params)
  const resolved: Record<string, string | number> = {}
  for (const [name, value] of Object.entries(text.params)) {
    if (typeof value === 'string' && Object.hasOwn(zh, value)) {
      resolved[name] = translateClient(locale, value as ClientMessageKey)
    } else {
      resolved[name] = value
    }
  }
  return translateClient(locale, text.key, resolved)
}

/** Maps a capability status value to its localized label key. */
export function capabilityStatusKey(status: string): ClientMessageKey {
  switch (status) {
    case 'yes':
      return 'status_yes'
    case 'partial':
      return 'status_partial'
    case 'no':
      return 'status_no'
    default:
      return 'status_unknown'
  }
}

export function nativeStatusKey(status: string): ClientMessageKey {
  const key = `nativeStatus_${status}` as ClientMessageKey
  return Object.hasOwn(zh, key) ? key : 'nativeStatus_unknown'
}

export function phaseKey(phase: string): ClientMessageKey {
  const key = `phase_${phase}` as ClientMessageKey
  return Object.hasOwn(zh, key) ? key : 'unknownValue'
}

export function healthKey(health: string): ClientMessageKey {
  const key = `health_${health}` as ClientMessageKey
  return Object.hasOwn(zh, key) ? key : 'unknownValue'
}

export function gateModeKey(mode: string): ClientMessageKey {
  return mode === 'automatic' ? 'gate_automatic' : 'gate_manual'
}

export function lifecycleKey(lifecycle: string | null): ClientMessageKey {
  if (lifecycle === 'completed') return 'lifecycle_completed'
  if (lifecycle === 'active') return 'lifecycle_active'
  return 'unknownValue'
}

export function operationStateKey(state: string | null): ClientMessageKey {
  const key = `opState_${state ?? 'none'}` as ClientMessageKey
  return Object.hasOwn(zh, key) ? key : 'unknownValue'
}

export function readonlyKey(posture: string): ClientMessageKey {
  const key = `readonly_${posture}` as ClientMessageKey
  return Object.hasOwn(zh, key) ? key : 'readonly_unverified'
}

export function bindingKey(binding: string): ClientMessageKey {
  const key = `binding_${binding}` as ClientMessageKey
  return Object.hasOwn(zh, key) ? key : 'binding_unverified'
}
