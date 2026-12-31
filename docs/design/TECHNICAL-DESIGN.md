# Decision Flow Canvas 技术设计文档

版本 v1.0 · 设计基线；不是对实际 Desktop API 的承诺。所有宿主接口必须由 docs/development/RUNTIME-COMPATIBILITY.md 的 P0 实验验证。

## 1. 架构

采用 **DSH 原生 Cordis 插件**，服务端（宿主扩展运行时，非独立 HTTP 服务）实现业务，客户端（DSH 原生 UI 扩展）渲染看板。Cordis 本身是 DSH 的扩展机制，利用依赖注入、生命周期、原生服务与 slot，而非绕开 DSH。用户不需要 CLI、Web 界面或独立后端。业务核心与宿主版本适配分离。

```mermaid
flowchart TB
  UI[DSH client: Workflow Board / Detail] --> API[插件 Remote API / DTO]
  UI --> CHAT[Native conversation view / navigation]
  API --> APP[Application services / commands]
  TOOL[Scoped DSH tools] --> APP
  APP --> DOMAIN[Domain: state / guards / graph / snapshots]
  APP --> STORE[(SQLite)]
  APP --> FS[Workspace file store]
  APP --> AD[DSH Runtime Adapter]
  AD --> SESSION[Native Session / Agent / events / permissions]
  SESSION --> AD
```

- UI 不直接读写 SQLite 或节点目录，不直接执行模型指令，所有操作走业务服务。宿主模型运行、历史、权限、Workspace 与原生跳转由 adapter 负责。
- Domain 层为纯 TypeScript，定义状态、规则、稳定 ID、输入输出 DTO、冲突错误。Application 层编排事务、I/O 和宿主事件。Infrastructure 实现 SQLite/FS/ZIP、宿主 adapter。Cordis apply 注册生命周期、服务、工具、slot/remote；dispose 取消订阅、清理本插件资源，不清理用户数据。
- 建议 TypeScript + React（以宿主规定 React 版本和依赖共享方式为准）+ React Flow（@xyflow/react）+ 布局器（可选 ELK/Dagre）+ Zod（或宿主兼容的 schema）；SQLite driver 优先经过 P0 无 native ABI 风险的方案。Vitest、TypeScript strict、lint；UI 实机验收。
- npm/pnpm 二选一，建议 npm（用户环境现有 npm），锁文件入库。构建器必须跟随目标 DSH 客户端 bundle 约束，不预设 Vite 或 tsdown 必定可加载。避免重复打包 React/Cordis 或把宿主服务放入前端包。
- 可先单包分目录，不强制 monorepo；DSH runtime compatibility matrix 与 GitHub Actions 跨平台测试。

```text
dsh-decision-flow-canvas/
  src/
    domain/              # pure types, guards, state, graph, diff
    application/         # workflow/node/decision/run/release services
    infrastructure/
      db/ migrations/    # DB, schema, repositories, durable operations
      fs/                # paths, snapshots, manifests, packaging
      dsh/               # host adapter, capability probes, event mapper
    plugin/              # apply, inject, tool and remote registration
    client/              # slots, board, detail, i18n, accessible UI
    shared/              # DTOs, error codes
  tests/                 # unit, integration, fixtures, real-host manual
  docs/
    design/              # PRD, technical design, decisions
    development/         # plan, acceptance, compatibility, P0 report
    guides/              # OpenSpec guide
    REFERENCES.md
  openspec/
  package.json           # bundle metadata per verified host
  cordis.patch.yml       # if required by host bundle mechanism
  AGENTS.md
```

## 2. 业务关系与不变量

字段 `parentNodeId` 与 `sourceNodeId` 独立；分别表示上一任务来源和本级复制来源。派发：parent=P, source=NULL；复制：parent=source.parent, source=S；初始根：parent/source=NULL。节点一经建立不可修改两个字段、所属 Workflow、候选组、nativeSessionId（缺失原生 Session 保留旧 ID，不自动绑定其他会话）。

- parent、source 必须指向同一 Workflow 存在的节点，不能等于本节点，联合关系图无环（MVP 只从已有节点新建，所以构造上保证）。source 与目标 parent、candidateGroup、stage 相同。stage 可选且不作为 lineage 的校验替代。
- 根节点及其 root-copy 的 parent 为空，只有虚线归属；独立根组为未来扩展。
- 候选组建议持久化 ID：同一个上游、同一目标任务的一组候选，直接派发时用户选择已有合适组或新建组；复制自动复用组。不以阶段名作为唯一依据（同阶段可能不同任务），避免错误归组。每组允许 0/1 个 preferredNodeId；仅成员可被选中。
- 视觉投影 `drawSolid = parent != null && source == null`，`drawDashed = source != null`。两类边都按来源→目标；虚线不是所有同级节点间相连。排序可按阶段模板顺序、派发深度与候选组稳定布局。
- 阶段为组织标签：模板快照与节点阶段独立。建议 V1 建立后不改 stageId（标题可修正），已有下游时不允许重新分组/改 lineage。不是用户明示限制，是降低歧义的实现默认。
- 继承 lineage 沿 parent 链（复制节点继续保留相同上游），变更追溯沿 source 链；两者不可混用。完整 Fork 的宿主 lineage 另存 nativeForkRef，不用于业务边。

## 3. SQLite 模型

推荐全局索引 DB 只保存定位/模板与用户设置，每个 Workflow 独立 SQLite DB。事务内使用 foreign_keys=ON（每连接）、WAL 若实机验证适用、busy_timeout、合理索引；每个 DB 单写队列，无共享连接跨线程。ID 用 UUID，时间 UTC ISO8601，显示本地时区；hash SHA-256。索引 DB 不是业务权威；文件移动后指针修复，不按名称猜测。

| 表                         | 关键字段/约束                                                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| workflow_index（全局）     | workflow_id PK, workspace_id, root_path, label_cache, lifecycle_cache, last_opened_at; 路径唯一；缓存可重建                                                                                                                                                                                                                                                                                                                  |
| templates（全局）          | template_id PK, revision, name, schema_version, payload_json, timestamps; JSON schema validate                                                                                                                                                                                                                                                                                                                               |
| schema_migrations（每 DB） | version PK, name, checksum, applied_at                                                                                                                                                                                                                                                                                                                                                                                       |
| workflows                  | id PK, workspace_id, title, description, template_snapshot_json, implementation_mode, acceptance_mode, lifecycle(active/completed), archived_at nullable, revision, created_at, updated_at                                                                                                                                                                                                                                   |
| stages                     | id PK, workflow_id FK, name, order_index, goal, suggested_task, constraints_json                                                                                                                                                                                                                                                                                                                                             |
| candidate_groups           | id PK, workflow_id FK, parent_node_id nullable, stage_id nullable, task_title, preferred_node_id nullable（事务验证成员）                                                                                                                                                                                                                                                                                                    |
| nodes                      | id PK, workflow_id FK, group_id FK, stage_id nullable FK, parent_node_id nullable FK, source_node_id nullable FK, native_session_id UNIQUE nullable（限 provisioning），native_fork_ref_json, title, goal, constraints, copy_mode, phase, health, archive_at, revision, current_decision_revision, active_manifest_id, completed_snapshot_id, implementation_mode_override, acceptance_mode_override, created_at, updated_at |
| decisions                  | id PK, node_id FK, logical_key, source_decision_snapshot_id nullable, requirement(required/optional), blocking, status, title, context, options_json, recommended_option_id, answer_json, note, dependencies_json, revision, removed_at; unique(node_id,logical_key)                                                                                                                                                         |
| decision_versions          | id PK, decision_id FK, revision, payload_json, actor, reason, timestamp; append-only unique(decision_id,revision)                                                                                                                                                                                                                                                                                                            |
| decision_batches           | id PK, node_id FK, request_id UNIQUE, decision_ids_json, state(open/submitted/cancelled), created_at, submitted_at, response_hash                                                                                                                                                                                                                                                                                            |
| snapshots                  | id PK, node_id FK, type (copy/inheritance/completed/checkpoint), node_revision, decision_payload_json, manifest_id, handoff_id nullable, native_checkpoint_ref nullable, hash, created_at; append-only                                                                                                                                                                                                                       |
| inherited_decisions        | node_id FK, source_snapshot_id FK, origin_node_id FK, logical_key, payload_json; read-only copies                                                                                                                                                                                                                                                                                                                            |
| manifests                  | id PK, node_id FK, version, status(current/stale/frozen), root_kind, hash, created_at                                                                                                                                                                                                                                                                                                                                        |
| manifest_entries           | manifest_id FK, path_key, display_path, artifact_id, size, sha256, mime, source_entry_ref nullable; unique(manifest_id,path_key)                                                                                                                                                                                                                                                                                             |
| handoffs                   | id PK, node_id FK, revision, source_snapshot_id nullable, summary_json, manifest_id FK, state(draft/valid/frozen), md_path, hash                                                                                                                                                                                                                                                                                             |
| inherit_items              | id PK, child_node_id FK, parent_snapshot_id FK, parent_manifest_id FK, source_entry_key, destination_path, required, selected, reason, sha256; selected list frozen after provisioning                                                                                                                                                                                                                                       |
| runs                       | id PK, node_id FK, kind(analysis/implementation/review), native_run_ref nullable, state, attempt, based_on_revision, checkpoint_json, error_code, created_at, ended_at                                                                                                                                                                                                                                                       |
| gate_requests              | id PK, node_id FK, run_id nullable, kind(implementation/acceptance), decision_revision, manifest_id nullable, payload_json, status, acted_by, acted_at                                                                                                                                                                                                                                                                       |
| releases                   | id PK, workflow_id FK, number UNIQUE, label, export_manifest_json, export_path, sha256, status, created_at; published versions immutable                                                                                                                                                                                                                                                                                     |
| release_nodes              | release_id FK, node_id FK, snapshot_id FK, role(final/ancestor), export_entry_json                                                                                                                                                                                                                                                                                                                                           |
| operations                 | id PK, idempotency_key UNIQUE, kind, workflow_id, node_id nullable, stage, payload_json, native_ref nullable, last_error, created_at, updated_at                                                                                                                                                                                                                                                                             |
| audit_events               | id PK, node_id nullable, actor, action, before_ref, after_ref, details_json, timestamp; append-only                                                                                                                                                                                                                                                                                                                          |
| event_cursor               | native_session_id PK, cursor nullable, last_seen_at; only if host offers stable cursor                                                                                                                                                                                                                                                                                                                                       |

实际 migration 根据验证选择 SQL 或轻量查询层（不要求 ORM）。FK 默认 RESTRICT；候选组与 nodes 的循环外键可用延迟约束/事务验证；禁止 cascade 删除历史发布。索引 nodes(workflow_id,stage_id), nodes(parent_node_id), nodes(source_node_id), decisions(node_id,status), runs(node_id,state), inherit_items(parent_snapshot_id), release_nodes(node_id), native_session_id。JSON 中需要校验的引用同样建立业务反向索引/查询，不因无 FK 而忽略。决策 logical_key 跨复制保留，不按标题猜匹配；新决策独立生成，需要人工/AI 提示后显式关联（不自动合并）。

## 4. 生命周期和状态机

节点 `phase` 与运行状态、health、归档标志互相独立，避免状态组合膨胀。

| Phase                   | 进入/允许转换                                                                  |
| ----------------------- | ------------------------------------------------------------------------------ |
| provisioning            | 创建/复制开始；资源就绪→draft；失败保留恢复记录                                |
| draft                   | 尚未运行；显式开始→analyzing                                                   |
| analyzing               | AI 处理需求；工具提出问题→awaiting_decisions；就绪→awaiting_implementation     |
| awaiting_decisions      | 持久化批次等待；完整提交→analyzing 或返回既定 implementation 继续点            |
| awaiting_implementation | AI 计划及摘要冻结绑定 revision；人工批准/自动门禁→implementing；拒绝→analyzing |
| implementing            | AI 执行；新问题→awaiting_decisions；输出提交→awaiting_acceptance               |
| awaiting_acceptance     | 检查产物/交接；通过→completed；驳回→analyzing/implementing                     |
| completed               | 快照冻结；仅查看/导出/派发/复制/标首选/归档，不原地改业务内容                  |
| paused                  | 用户请求停止且已确认 idle；保存 resumePhase，再显式恢复；可安全复制            |
| failed                  | 记录原阶段、失败、恢复点；人工恢复/重做/归档；确认已静止时可复制               |

```mermaid
stateDiagram-v2
  [*] --> provisioning
  provisioning --> draft
  draft --> analyzing
  analyzing --> awaiting_decisions
  awaiting_decisions --> analyzing
  analyzing --> awaiting_implementation
  awaiting_implementation --> implementing
  awaiting_implementation --> analyzing: rejected
  implementing --> awaiting_decisions
  awaiting_decisions --> implementing: resume checkpoint
  implementing --> awaiting_acceptance
  awaiting_acceptance --> completed
  awaiting_acceptance --> analyzing: revise decisions
  awaiting_acceptance --> implementing: redo output
```

- active run 单节点唯一（状态 queued/running/stopping/settled/error/interrupted）；节点 phase 不是 DSH agent status。仅宿主已 idle + 文件写事务关闭 + 无未完成 operation 才准快照/复制。等待用户是业务状态，不保持长驻 tool Promise。
- 停止请求不是停止完成，需等待原生确认。未结束或状态未知的 run 不可自动再次启动；启动时重建 native state，对账后可由用户恢复。
- 修改本地决策 revision++，所有旧 gate 作废、manifest 标 stale、交接失效；保存历史，回到分析。正在运行时先停止；任何确认命令带 expectedRevision/gateId，旧页面不能误批准。
- 完成瞬间事务检查 required/blocking resolved、最新实施基于当前决策版本、有效验收、严格产物/交接校验、无活跃写入，然后创建 completed snapshot，将输出冻结，状态完成；过程由 journal 保证可恢复。
- health = ok/native_missing/files_missing/integrity_mismatch/recovery_required/incompatible 等，独立于 phase。非 ok 禁止需要完整性的新操作；归档独立时间戳，不覆盖 phase。
- workflow lifecycle active/completed；归档独立；完成前明确确认暂停其他活动（等已静止），完成后不接受新的业务写入；reopen 仅改变 workflow 生命周期，节点锁定规则不变。

## 5. 结构化决策 Tool 协议

内部工具名为建议，实际命名、注册、schema API 以 P0 验证。工具只为 workflow node Session 注册/启用，Agent 主动调用；对普通 DSH Session 不产生全局提示词和工具污染。服务器根据调用上下文解析 session ID→node，不信任模型传入任意 nodeId。权限/阶段/版本在 application 层每次校验，UI 也使用同一 guard。工具无 UI 直连、无任意 SQL/文件操作。

| 逻辑工具                             | 输入/效果                                                                                                              |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| decision_flow_request_decisions      | requestId, expectedRevision, questions[]（见下）；验证依赖、原子新增/修订、建立批次、停止本轮并等待人类                |
| decision_flow_get_context            | 分页读取本节点确认决策、只读继承、当前目标、可用产物与待解决批次                                                       |
| decision_flow_request_implementation | expectedRevision, summary, plan[], expectedArtifacts[]；检查阻塞题、进入实施门禁，自动模式亦经过同一门禁               |
| decision_flow_submit_deliverables    | expectedRevision, artifacts[], complianceEvidence[], handoffDraft；验证文件，登记 manifest，生成 handoff，进入验收门禁 |
| decision_flow_request_review         | 可单独提交检查项与结果/证据，使验收报告完整（可合并到上一个工具，P0 后确定）                                           |
| decision_flow_report_blocker         | reason, checkpoint, questions[]；安全暂停实施、持久化新问题，待用户处理                                                |

示意 DTO（只作协议示例，不能直接作为 DSH 工具签名）：

```json
{
  "requestId": "r-001",
  "expectedRevision": 12,
  "questions": [
    {
      "logicalKey": "deployment-mode",
      "title": "采用何种部署架构？",
      "context": "需要兼顾现有运维成本。",
      "requirement": "required",
      "blocking": true,
      "options": [
        { "id": "a", "label": "单体", "description": "维护简单" },
        { "id": "b", "label": "模块化", "description": "便于扩展" }
      ],
      "recommendedOptionId": "a",
      "recommendationReason": "当前规模较小",
      "allowCustom": true,
      "dependsOn": []
    }
  ]
}
```

回答建议格式：`{kind: "option"|"custom"|"skip"|"defer", optionId?, customText?, note?, reason?}`。note 与答案独立；只允许一个主要选择（多选需求未来扩展，可用自定义描述）；选项 ID 必须存在，自定义非空；跳过/延后附原因。题目依赖无环、必须引用已知逻辑 key；批次内不一次提交依赖未解决的决策。更改问题语义时保留 logicalKey 的修订历史，不在已提交批次暗改含义。工具重复 requestId 同 payload 返回原结果，不同 payload 冲突。限制批次数、JSON 深度、长度，防止性能耗尽；不能将模型输出当可信 HTML。

### 5.1 一轮决策流程

1. AI 调用 request，插件在事务中写 batch+decisions+event，返回持久化确认及等待标志。若宿主支持结束本轮机制（候选 `ToolExecution.concludeTurn()`），使用，经 P0 验证；否则采用验证过的 idle + 用户触发继续协议；不让模型不停输出或自行回答。
2. UI 获取持久化开放批次，逐项保存草稿（或回答，但标记未提交）；依赖不足/阻塞未解决时拒绝提交。可选非阻塞题须明确回答、跳过或延后；不能默认选择推荐。
3. submitBatch(expectedRevision, batchId, answers, operationKey) 原子提交、增加 revision、写待唤醒 operation；宿主 idle 后注入一次结构化结果摘要/显式 followup。若原生发送和本地确认不原子，保留发送意图和 native ref，重启时查原生历史或提示确认，不盲重发。
4. AI 再分析。自动模式仅自动审批已有请求且通过 guard，不自动产生人类选择、跳过、继承选择或子任务。
5. 在 nativeSession 直接操作时也需受 session scoped tools/权限与状态限制，禁止 completed node 再执行；若 P0 无法施加可靠 guard，只读跳转或禁用不安全入口，不以提示词代替安全隔离。

## 6. Adapter 和 API

以下是项目自定义逻辑接口，不是 DSH 已有 SDK：

```ts
interface HostAdapter {
  capabilities(): Promise<CapabilityReport>
  createSession(input: ScopedSessionInput): Promise<NativeSessionRef>
  forkSession(input: ConsistentForkInput): Promise<NativeSessionRef>
  readSession(ref: NativeSessionRef): Promise<SessionView | null>
  getRunState(ref: NativeSessionRef): Promise<NativeRunState>
  subscribe(ref: NativeSessionRef, handler: (e: HostEvent) => void): () => void
  followup(ref: NativeSessionRef, payload: ResumeEnvelope): Promise<NativeRunRef>
  cancel(ref: NativeSessionRef): Promise<void>
  awaitIdle(ref: NativeSessionRef): Promise<void>
  navigate(ref: NativeSessionRef): Promise<void>
}
```

分别验证 Workspace 操作、session-scoped tool 和 permission、原生会话视图、原生删除；能力缺失返回显式 CAPABILITY_UNAVAILABLE。原生创建/fork 走宿主公共 controller/service 优先，避免自己拼 Session ID、JSONL、事件流。实际 native ID 由宿主或其公共 API 生成，随后登记。DSH events 按 durable vs transient 分类：原生 durable 历史/可用 cursor 用于恢复，assistant streaming 仅用于显示，不当作业务提交；监听清理与断线重读快照均必需。

插件 Remote API 建议为类型化受限 command/query，通过宿主正规 remote 服务暴露：

- queries: listWorkflows, getWorkflow, getGraph, getNode, listDecisionHistory, getOpenBatch, getManifest, compareNodes, getRelease, getCapabilities。
- commands: createWorkflow, createRoot, copyNode(mode, expectedRevision), dispatchChild(parentSnapshot, selection), saveDraftAnswer, submitBatch, reviseDecision, approveGate, rejectGate, pauseNode, resumeNode, setPreferred, archive/restore, prepareDelete/confirmDelete, createRelease, completeWorkflow, reopenWorkflow, template CRUD/import/export。
- 所有可重试 mutation 请求包含 operationId/idempotencyKey，涉及更新的包含 expectedRevision；请求用户授权、所属 Workspace/Workflow、ID 和路径校验；错误返回稳定 code + 可本地化参数，例如 CONFLICT_REVISION、UNRESOLVED_DECISIONS、NODE_LOCKED、NODE_BUSY、HANDOFF_INVALID、MISSING_NATIVE_SESSION、PATH_UNSAFE、MIGRATION_FAILED。查询分页；事件仅作 invalidation，UI 拉最新版本，不直接用 event 串重建 DB。

## 7. 文件目录、快照、隔离

示例，具体配置需检查是否能被 DSH workspace 授权。独立 Workspace 可使用独立项目根；已有 Workspace 默认在明确用户同意的 `.decision-flow/workflows/<id>` 下（可自定义授权根），不自动修改原仓库配置或跟踪文件。全局索引与模板使用宿主提供的插件持久数据路径；不要猜测 AppData 具体目录。

```text
<workflow-root>/
  workflow.sqlite
  nodes/
    <node-id>/
      inputs/                 # immutable inherited copies
      artifacts/              # current owned outputs, agent allowed writes
      handoff/                # JSON and MD generated by service
      work/                   # explicitly scoped temporary workspace if needed
      .staging/               # host-controlled I/O staging; agent excluded
  snapshots/<snapshot-id>/    # frozen artifacts + manifests + handoff
  releases/<release-id>/      # immutable export ZIP / manifest
  backups/                    # schema/db backups with metadata, restricted
```

- `node.working cwd` 只是默认目录而非隔离。使用宿主经验证的 Session 权限/sandbox，并约束文件工具、shell、MCP/外部工具等可写能力。禁止把宿主可无限制 shell 权限当默认。无法可靠收敛写入时明确禁用实施或限制到经过验证的专用写文件工具（安全能力与发布限制要明确）；不声称 OS 级隔离已存在。
- 目录根由后端可信配置解析，文件仅接受相对路径，经 normalize、realpath（或逐级已存在祖先检查）等校验在授权根内，拒绝绝对路径、..、NUL、UNC/drive、Windows alternate data streams、保留名、大小写冲突、符号链接/junction/reparse point、未授权硬链接。不要跟随不可信链接；避免检查与执行间竞态，执行时安全打开并验证身份；无法确保则拒绝。ZIP entry 同规则；不导出 staging、sqlite、logs、secrets、未选择文件，限制大小/数量，流式哈希。
- 产物 manifest 使用相对路径、大小、sha256、类型、版本；非当前有效产物不自动进入 handoff。扫描实际文件，防止静默遗漏；用户能看出未登记/过时文件。冻结阶段从产物工作目录复制到服务保护的 immutable snapshot，验证哈希；快照目录不可被 Agent 写入。只读权限 + 应用 guard + 哈希检测并非防具有 OS 管理权限的用户篡改。
- 平级 copy 取静止时的业务版本与独立文件副本，继承决策仍只读，自己的决策为新记录且复用 logical key；source 快照不可变。旧产物可复制为参考/待验收，不能沿用旧通过状态。精简上下文包含任务、现有决策、问题和产物摘要，不复制消息。完整 Fork 要有宿主稳定 checkpoint + 对应同一业务 revision/manifest；原生能力只支持某些切点就限制可选切点，不随意向历史某条消息回退。
- 派发：只从 completed snapshot，确定 inherit candidate + 实际 selection；原始来源/文件哈希写入 child inputs manifest，递归上游已确定决策快照去重（origin + logical key + revision），延后项链接下游。复制后的 child 保留原 parent/继承快照，不重新读取上游当前文件。
- handoff JSON 是结构化内容，Markdown 是生成视图；包含 schemaVersion, nodeId, goal, decisionsRefs, deferred[], deliverables[], inheritanceCandidates[], nextTasks[], acceptance, limitations。用户改动经业务 API 重新生成，不直接把 Markdown 改写反向当真相。所有快照/导出可用 JSON canonical serialization + SHA256 做完整性检查。

## 8. 跨 SQLite、文件与 DSH 一致性

三者无法一个 ACID 事务。采用 durable operation journal + 幂等步骤 + 补偿/对账，禁止持 DB transaction 等候原生 AI/I/O。

创建/copy/dispatch:

1. DB 校验 revision/health/invariants，记录 operation、provisioning node、确定 staging UUID；事务提交。
2. 建目录、拷贝/验证快照，记录阶段；调用宿主 create/fork（使用已验证关联标记/idempotency 若可用），尽早保存 native ID 与 checkpoint。若返回前崩溃且无法可靠查找，标 recovery_required，请用户对账孤立 Session，禁止盲重试。
3. 将 staging 原子重命名到同卷目标目录（Windows 文件占用时可重试并明确状态），检查 hash；DB 提交 native binding、manifest/继承数据及 phase=draft；未就绪不可运行。
4. 失败只删除本操作确认拥有的 staging（保留必要诊断），不自动删除无法确认归属的会话或用户文件。

完成/发布：

1. 事务记录当前 revision、manifest/选中快照与 operation（锁定业务写）；等待 idle。
2. 文件冻结/导出在 staging，验证 hash 与内容，最终同卷 rename；DB 将 operation 标成功并登记快照或 release。失败留可重试状态，完成/发布未成功不改变 lifecycle。
3. 重启扫描未终结 operations、staging、manifest、native availability；做安全可重复的确认/续做，无法确认标人工恢复。任何恢复动作均写审计。

并发：每 Workflow 单写队列 + DB 唯一约束/乐观 revision（不跨长 I/O 持锁），每节点 run mutex（宿主另需 guard），多窗口同一命令幂等。比较/发布以确定 snapshot/manifest 为输入，不读取变化中的文件；未完成节点比较需安全快照或提示暂不可比。

## 9. 发布、比较、删除

- 继承导出算法：对每个 final 沿 parent 追溯；对复制节点使用其保留的实际 inherit_items。用户选祖先时收集该路径下来自此祖先快照、在对应子级实际 selected 的 artifact entries（包括其被保留的传递来源；明确 provenance），而非当前目录或 handoff 全量推荐列表。只允许真实父链；source-only 节点不包含。多个 final 聚合时按 nodeId + snapshotId + path + hash 去重，版本冲突分文件夹并列出。
- ZIP 建议 `release.json`, `README.md`, `decisions.json`, `decisions.md`, `nodes/<safe-node-id>/<snapshot-id>/artifacts/...`, 同节点目录 handoff/manifest/decision snapshot（按允许范围）。manifest 记录 final/ancestor、相对路径、来源、哈希、选择记录、native Session 引用（仅 ID），不含敏感绝对路径/凭证。祖先只导出选中继承产物；决策链/元信息可包含父链来源，预览明确范围。发布为本地 ZIP，不自动发往 GitHub 或外部。
- 对比以 logical_key + 继承来源区分，并展示 revision、选项及答案、note、状态。文件以稳定 artifact identity 或规范相对路径对齐，哈希相同=内容相同；纯文本限制大小/行数，二进制仅元信息/安全浏览。双方 stale 明示。不要执行 HTML/script。
- archive 保留 DB/文件引用，active run 必须停止。删除计划列出所有关系、继承、release 依赖及文件/原生 Session 管理范围。confirmDelete 带计划版本防止竞态，删除前重新检查引用，journal 记录。默认仅移除未引用业务记录，文件/原生会话分别 opt-in，保留则标记归属为保留数据；若宿主无安全删除 API 只提供原生手动管理提示。Workflow 删除需检查子节点与发布；不 `rm -rf` Workspace 或链接目标，用户数据优先。

## 10. Schema 版本迁移

每个 DB 独立 `PRAGMA user_version` + schema_migrations 清单版本，跟插件 semver 无绑定。插件启动迁移小型全局 DB；打开 Workflow 时才迁移其 DB，不扫描或强制迁移所有工作流。

1. 打开前锁定该 DB migration mutex（跨窗口/进程防并发，必要时使用宿主单实例约束 + SQLite 锁），停止相关写入；读版本；新版 schema 超过支持范围时拒绝写、提供只读信息/导出（若能安全读取）。
2. 迁移之前用 SQLite backup API 或关闭所有写入后完整一致的备份（WAL-aware；不裸拷贝活跃数据库）。备份含版本、时间、完整性校验，若空间不足/无法备份即不迁移。保留策略 V1 不自动删除最后一份可恢复备份。
3. 顺序执行不可修改的已发布 migration (001_init, 002_..., 含 checksum)；优先事务 SQL，变更版本与 audit 在事务内。复杂跨文件改动用 durable staging + journal；删除/不可逆数据转换必须用户明确确认，提供备份与说明。
4. 校验 foreign_key_check、integrity_check、关键计数/引用、应用读写 smoke test，再标版本成功。中断则 rollback 或通过安全恢复流程还原备份，保留错误报告；不抹库、不自动降级。
5. 测试空 DB、连续升级、跳版本升级、旧真实 fixture、失败注入、重复打开与并发、更新后仍保留现有 Session 绑定及文件。备份恢复不自动覆盖用户近期变更，须核对版本和确认。
6. 导出 JSON/template schemaVersion 独立于 DB schema，未知未来格式明确拒绝或只读，不做动态执行。

## 11. 安全、性能和维护

- 禁止把模型生成的命令直接执行于服务端；所有 tool 输入视为不可信。结构化数据 schema 校验、长度、数组计数、路径、role/权限；仅绑定 session & workflow 作用域，原生操作优先宿主授权。交接/外部文档可含 prompt injection，视为数据不视为系统指令。
- 不把用户问题/答案/完整聊天/文件内容写入默认日志；记录 error code、operation ID、状态，敏感诊断由用户选择。Preview 禁执行，HTML/Markdown 清理危险链接与内容。
- UI 通过分页、按需读取 manifest 和 diff、事件合并减少开销；布局基准 50/200/500 节点实测，支持缩放、图例、键盘。图只读派生 edges，无任意拖线创建关系；允许用户调节点布局作为纯 UI metadata。
- 本地化字典 zh-CN/en，默认跟随 DSH（可用）或用户设置，fallback en；主业务状态码不存翻译文案。INTL 本地日期显示。
- 单元测试 domain invariants，集成测试 SQLite+真实临时 FS、host adapter contract fake，Windows 真机 P0/P7 检查原生扩展、Fork、权限、安装与更新。详细场景见 docs/development/ACCEPTANCE-TESTS.md。
