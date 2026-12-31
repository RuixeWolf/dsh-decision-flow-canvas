# Design

## Context

- 本变更依赖 `foundation-plugin-runtime` 已通过并归档：可安装的 rc.2 插件运行时、公开 Host 适配器、类型化 Remote、Client 外壳、React Flow 13.1.0 与样式元数据通道、rc.2 能力证据。若基础层门禁失败，本变更不实现。
- P1 提供纯领域契约、SQLite 迁移/备份/operation journal、跨 Workflow 原生 Session 唯一绑定、SafeFileStore 与 fake 适配器；当前没有 Workflow/Node 应用服务、业务查询、根 provisioning 或 UI。P1 的 `001/002` 迁移已冻结。
- 用户确认的范围与决策已固定：P2 只交付根节点与原生跳转，不提前 P3/P4/P5；原生 Session 先只读且不自动 prompt；已有 Workspace 的工作根位于明确确认的 `.decision-flow/workflows/<workflow-id>`；专用 Workspace 从空目录经官方接口注册；两步创建，阶段仅录入名称；未知结果保守对账；列表跨 Workspace；自动布局、不可拖动；GUI 用 React Flow（Q1～Q9 与 React Flow 决策）。
- 本设计的行为契约见 [proposal.md](proposal.md) 与 [workflow-management](specs/workflow-management/spec.md)、[session-integration](specs/session-integration/spec.md)、[session-graph](specs/session-graph/spec.md)。

## Goals / Non-Goals

**Goals:**

- 让用户能安全地创建空白工作流、看到准确工作根和全局列表、创建唯一的初始根节点，并在 React Flow 看板与基础详情中理解工作流状态。
- 让工作流创建、节点目录、原生 Session 创建/只读准备/绑定在跨 SQLite、文件与宿主的失败下保持幂等、可恢复、无重复 Session、无越界写入。
- 在 P2 真实数据仅根节点的情况下保持图投影、卡片、布局、筛选、键盘与语言支持对后续真实分支仍然成立；分支边仅通过测试夹具验证。
- 诚实呈现未达能力：内嵌会话、完整 Agent 写隔离、真实复制/派发与偏好操作不属于本阶段通过条件。

**Non-Goals:**

- 不实现模板、阶段后续编辑、决策、实施/验收门禁、产物/交接/manifest、复制/Fork、派发、候选/首选操作、比较、归档/删除/恢复、发布、工作流完成/重开。
- 不实现内嵌聊天、自定义聊天、消息/流式同步或 P4 的 Agent 工具/写入 guard。P2 的只读不是完成节点 guard。
- 不把 `userspace` 的节点位置持久化为业务数据；不增加手动拖动或关系编辑。
- 不在本变更实现全局索引丢失后的完整工作流发现/重建产品流程；遵守 P1 的完整性拒绝与备份恢复边界，具体限制见 D6。

## Decisions

### D1. 交付边界与验收口径

- 真实生产数据只有每工作流一个根节点；图投影、布局和卡片以测试夹具覆盖分支/首选/归档以外的 AT-02 示例，但生产界面不提供演示数据或连接/创建关系入口。
- 原生 Session 仅准备到只读状态；P2 不发送任务。节点进入 `draft` 表示“业务记录+目录+只读 Session 绑定就绪”，不表示可实施，也不表示 P4 写保护已存在。
- 验收声明严格按 AT 层级：AT-01 走真实 Desktop；AT-02 为 U/I/UI fixture；AT-03 仅 P2 适用部分；AT-12 仅只读/越界准备断言，完整隔离留 P4；AT-16 仅原生跳转，内嵌未达；AT-26 仅本阶段双语/本地安装等适用检查。不得把真实分支、内嵌或 guard 写成通过。

### D2. Workspace、工作根与创建流程

- **Workspace 目录**来自 DSH 注册表的真实主目录。已有 Workspace 直接从注册表选择；专用 Workspace 由官方目录选择器取得一个已存在空目录后经 `workspaceRegistry.create(path,title)` 注册。DSH 对同主目录的重复注册返回已有 Workspace，创建前仍检查专用目录为空并拒绝非空项目冒充专用 Workspace。
- **固定路径**：`<workspace-main>/.decision-flow/workflows/<workflow-id>`。插件只在用户确认后写 `.decision-flow`；不创建/删除 DSH Workspace，不改 `.gitignore`、项目配置或其他文件。`.decision-flow` 尚不存在时，通过受控目录创建建立；随后授权 `.decision-flow` 根供工作流 staging/publish。
- **两步创建**：先创建工作流元数据（名称、说明、默认实施/验收模式、可选有序阶段名称、Workspace），再在空看板/详情上创建根节点。P2 不提供阶段编辑或模板，阶段的 goal/suggestedTask/constraints 保持空；默认模式仅保存。实现中 `ConfirmWorkflowCreationRequest` 仅含 `token`，由草稿令牌本身承担确认幂等键与令牌（不再另传幂等键）。
- **路径精确确认**：`beginWorkflowCreation`（仅记录一个未发布的 draft intent 与服务器生成的候选 `workflowId`）返回完整计划根和关联令牌；确认页展示它，`confirmWorkflowCreation` 才进行写入。未确认 draft 不显示为工作流、不创建文件，可安全过期清理；确认操作仅携带草稿令牌作为确认幂等键（`ConfirmWorkflowCreationRequest` 只有 `token`）。这样既让用户确认确切路径，又不让浏览器生成业务 ID。
- **全局列表**从全局 locator 读取所有已知 Workspace 的工作流；服务端 `workspaceOptions({_view:'options'})` 返回已注册 Workspace 的 `workspaceId`/`title`/`mainDirectory`，客户端据此（而非 P2 的宿主 `useWorkspaces` hook）显示名称并分组/筛选；默认显示全部。创建时可显式选择已有 Workspace 或对专用空目录调用官方注册 Remote。服务端不扫描未登记目录。

### D3. 持久化与迁移

**全局数据库迁移 002（追加，不修改 001）**

- 新增工作流创建意图表（如 `workflow_creations`）：幂等键、请求摘要、workflowId、workspaceId、root_path/path_key、状态（draft/pending/publishing/recovery_required/failed/succeeded）、可恢复结果/错误摘要与时间戳。实现另持久化 `revision`（状态 CAS）、`staging_id` 与 `publish_manifest_hash` 作为发布/恢复证据；用于精确预览、幂等与崩溃恢复。draft 状态不是工作流。
- 为 `workflow_index` 增加 `modified_at_cache`（名称沿用可读的业务修改时间缓存）；已有 `label_cache`/`lifecycle_cache` 继续使用。索引仍只是 locator/cache，不是 Workflow 权威。
- 在全局数据目录增加仅表示“已初始化过插件数据”的持久标记，用于区分全新安装与全局库丢失：仅在全局库和标记都不存在、且无已知产品根时，才以空授权根显式 bootstrap 绑定登记表并写标记；若全局库丢失但标记存在，保持 `BINDING_REGISTRY_INCOMPLETE`，不自动把空索引当空产品。

**Workflow 数据库迁移 003（追加，不修改 001/002）**

- 增加部分唯一索引，保证每个 Workflow 至多一个 `parent_node_id IS NULL AND source_node_id IS NULL` 的初始根节点；冻结的 v1 fixture 已有一个根和一个复制节点，因此 v1→v3 可顺利升级。其它 P2 数据使用 P1 既有表，不新增决策/产物表。
- 实现按 P1 迁移器加入不可变迁移、校验和与备份；新迁移的 SQL、名称、版本与测试 fixture/版本断言同步更新。禁止改动已冻结 001/002。
- **按需打开**：插件启动只迁移全局库与处理全局创建意图（启动对账只扫描全局创建意图，不打开未打开的 Workflow 库）；不打开所有 Workflow 库。打开某工作流时才迁移它；Client 先调用 `openWorkflow` 读取投影，再调用 `reconcileRoot` 对账，若工作流已有根节点则再次读取投影（服务端 `openWorkflow` 本身只刷新权威元数据/缓存，不做根对账或重试）。列表使用缓存，打开详情刷新权威元数据与缓存；缓存过期/缺失不覆盖工作流数据。

### D4. 持久化工作流创建与崩溃恢复

1. `beginWorkflowCreation` 校验 Workspace/工作根与输入，在全局库记录 draft intent，返回候选 ID、规范工作根与令牌；不写文件。
2. `confirmWorkflowCreation` 校验令牌/请求摘要，把 intent 原子推进为 pending；在受授权的 `.decision-flow` 根中通过 SafeFileStore 取得 staging，初始化 staging 内的 Workflow 数据库（空库经 P1 迁移到最新版），写入 Workflow 行与阶段，关闭连接并清点。
3. 将 staging 树同卷无覆盖发布到 `workflows/<workflow-id>`（目标为 `<workflow-root>`）；发布前记录意图/归属（含 `staging_id` 与 `publish_manifest_hash`）。成功后在一个全局事务中写入/刷新 `workflow_index` locator 并把 intent 标为 succeeded；发布已发生但结果未知时重新核对目标树/清单/Workflow 行以收养或报告 `recovery_required`。之后删除/回收到期 draft 不涉及已发布树。
4. **恢复**：启动时扫描非终态全局创建意图（仅全局库）；根据 intent、关联的 staging 与发布证据判断实际步骤。发布后但 locator 未写时，验证目标数据库中的 workflowId/归属后补登记，不重复发布；staging 完整但目标缺失时按证据恢复或明确要求重试；无法证明时保留 staging/目标，标为 recovery_required，不新建第二个目录。同键同摘要返回原结果，不同摘要冲突；任何恢复都不覆盖既有目标或把缺失数据库重建为空库。
5. 创建后列表缓存与工作根由权威库/索引共同支撑；自动重建只允许使用可证明归属的资源。工作流创建与根 provisioning 使用不同的 operation 范畴（见 D5）。

### D5. 根 provisioning 编排、目录与绑定

**目录布局**（适配 P0 已验证的 H1 封闭边界）：

```text
<workflow-root>/
  workflow.sqlite
  backups/
  .staging/                     # SafeFileStore 控制的内部区域，Agent 禁止访问
  nodes/<node-id>/
    agent/
      artifacts/                # 后续 Agent 输出；P2 只建空目录
      work/                     # 后续可写工作目录；P2 只建空目录
    inputs/                     # 受保护；后续继承输入
    handoff/                    # 受保护；后续交接
  snapshots/ releases/          # 后续阶段；P2 不预建/不写入
```

- P2 需给文件安全层补一个受控目录树创建/发布端口（扩展 P2 基础设施或在应用边界复用 SafeFileStore 原语），保持逐级身份、拒绝链接/重解析点、NFC/大小写碰撞、归属记录、staging 外清理规则。不能以普通 `mkdir` 或裸 `rename` 绕过。`.staging` 与受保护目录不向 Agent 暴露。

**操作分层（避免 P1 的单节点活动操作冲突）**

- `provision_root` 是**工作流级**持久操作（`operations.node_id = NULL`，payload 记录 root nodeId 与关联 UUID），负责目录发布、调用宿主、记录已返回 Session ID 证据、调用绑定协调器并最终将节点转 `draft`。
- P1 `SessionBindingCoordinator` 保持其**节点级** `bind_native_session` 操作；两者并存不触发单节点活动操作限制。`provision_root` 通过 nodeId 关联目标，但不以 node_id 占用节点槽。
- 节点/根候选组与 `provision_root` 意图在同一 Workflow SQLite 短事务中记录；根唯一性同时由领域、服务事务与迁移 003 索引保证。根节点创建前若绑定登记表不完整，必须在任何宿主调用与节点文件副作用前拒绝（`BINDING_REGISTRY_INCOMPLETE`）。
- **顺序**：
  1. 校验工作流 active、无初始根、输入与登记表；事务写入根候选组、provisioning 节点与工作流级操作，提交。
  2. 通过受控目录端口创建/发布节点目录树，记录 staging/发布归属；验证发布后的目录结构与真实路径。失败时节点不进入 draft，只清理当前操作可证明拥有的 staging。
  3. 调用基础层公开适配器的原生创建，取得宿主实际返回 ID（或错误中携带的已创建 ID）；**一取得 ID 就**通过 `recordNativeEvidence` 持久化为工作流级操作的归属证据，随后立即应用只读沙箱模式、将工作目录设为已验证的 `nodes/<node-id>/agent`、核对真实路径与模式。P2 不发送 prompt；`sessionController.create` 的返回值才是权威，不把 host 创建时的建议 ID 当幂等键。
  4. 通过 P1 绑定协调器对该实际 ID 进行全局唯一预留、节点绑定与全局 committed；绑定操作自己持久化其结果与审计。若节点绑定成功而全局提交或后续步骤失败，保留恢复状态，不重复创建 Session 或改绑。
  5. 全部成功后把节点从 `provisioning` 转 `draft`、标记 health 正常、完成工作流级操作、更新 Workflow 修改时间缓存并写审计。节点尚未完成以上步骤时绝不显示为可用根节点。实际成功路径节点目录顶层为 `agent`、`handoff`、`inputs`（`agent` 下为 `artifacts`、`work`）；新工作流根不预建 `backups/`/`snapshots/`/`releases/`。
- **状态映射**：确认失败时节点可为 `failed`（`failedFrom=provisioning`，health `recovery_required` 或对应的显式错误状态），操作终态为 failed；结果未知时节点保持 `provisioning` 且 health `recovery_required`，操作保持 `recovery_required`。成功重试复用同一根节点（`failed → provisioning` 由领域转换表允许），绝不新建第二个初始根。错误映射使用稳定错误码，新增的 P2 业务错误需加入共享错误目录、双语条目与安全参数校验，不复用含义不同的旧码。

### D6. 对账、候选采纳与绑定登记表

- **证据优先**：打开工作流时执行 P1 迁移；Client 先读取 `openWorkflow` 投影，再调用 `reconcileRoot` 对账 `provision_root`/绑定/非终态操作，若已有根节点则重新读取投影（服务端 `openWorkflow` 不主动对账或重试）。对账先看已保存 Session ID、操作拥有的资源、节点实际绑定、SafeFileStore staging/发布证据，再必要时查询宿主列表/状态。恢复不重复已确认步骤，不调用会恢复 Agent 的扫描入口。读取失败保持未知，不当作“未创建”。对账过程与动作写 append-only 审计。
- **候选采纳**：只有无法确认创建结果且未记录 ID 时，才允许列出同一 Workspace、在创建意图之后出现且未被全局绑定的 Session 候选（ID、标题、时间等非内容元数据）。即使只有一个候选也不自动采纳；用户显式选择后，才将实际 ID 作为操作证据并继续同一节点的只读/cwd/绑定流程。候选查询是只读且有范围限制，不展示普通用户 Session 内容。
- **确认未创建与重试**：只有宿主明确失败证据或用户在核对候选/原生列表后显式确认未创建，才把该次尝试标为“确认未创建”。用户随后执行显式重试（新幂等操作、同一根节点）：先验证既有绑定/目录/操作证据，不创建新根；仅在确认无 Session 时才调用一次原生创建。无法确认的结果不能通过“重试”按钮绕过。
- **不删除**：孤立 Session、无法证明归属的文件、已绑定原生 ID 均保留并报告。P2 不提供原生删除/归档；完整缺失/归档策略与全局索引丢失恢复留给后续生命周期变更。
- **绑定登记表**：全新安装首次初始化时，若全局库与初始化标记均不存在，执行空授权根 bootstrap 并写入标记，随后允许绑定。若标记存在但全局库丢失/不完整，保持 incomplete，工作流创建仍可进行，但根 provisioning 在宿主调用前拒绝并提示恢复/重建；P2 不静默扫描所有工作区或迁移所有 Workflow 来自动修复。只读查看已有数据库仍按 P1 原则可行（需有授权根/恢复入口，P2 桌面列表只使用 index；缺失索引的完整产品恢复不在本阶段）。

### D7. 查询、Remote 与状态刷新

- 新增显式 Remote 查询/命令，不采用通用代理：工作流列表/详情/创建预览与确认、Workspace 目录/目录选择与注册、图投影、节点详情、根创建/重试/对账、候选列表与采纳、Session 状态查询。封闭请求使用 `_view` 选择器（`workspaceOptions({_view:'options'})`、`listWorkflows({_view:'all'})`）。所有写命令带幂等键（创建/重试/采纳）与必要期望 revision；服务端校验 workflowId、nodeId、workspaceId、阶段归属与文件根，客户端输入不可信。
- **DTO**：列表项只提供展示所需的封闭字段（id、标题、workspaceId、lifecycle、缓存修改时间、健康/待恢复标记可选）；图投影只需 {workflow 元数据, stages, nodes, edges}。节点卡不传整段聊天/产物内容。业务 ID 不暴露绝对任意路径；用户需要确认时只返回经过服务端解析的 Workspace/工作根显示路径。通过项目自有错误码映射到稳定 Remote 错误，原始宿主异常/栈不进入 UI。
- **状态**：Remote 查询不驱动工作流 phase；原生状态由单独查询返回。Client 在页面可见/聚焦时以单请求轮询或显式刷新更新被展示节点，不使用未验证的插件自定义流；状态查询失败显示未知/错误，不把状态写成 missing/idle。只有权威“已不存在”证据才把 health 持久化为 `native_missing`；冷存储（无 live Agent）是独立状态。只读状态漂移只告警，P4 前不声称写保护；不自动替用户改回其手动选择。
- **Native jump**：Client 侧保存宿主公开的 `uiWorkspace`/会话目录服务引用；点击时先确认节点绑定，再调用目录刷新（`ctx.sessions.refresh()` 或实际验证的同类公开方法），等待/确认该 ID 在 Client 目录中可见后调用 `uiWorkspace.openSession(id)`。新建 Session 可能尚未进入目录；刷新失败/超时给出可重试错误，不调用任何会创建/发送内容的接口。跳转不自动发送消息。

### D8. 看板、布局与详情

- React Flow 只负责视口、节点/边呈现与命中/选择；业务节点位置由纯布局函数从投影计算，不写入数据库。布局为水平分层：`dispatchDepth`（根 0，派发子节点 parent 深度+1，复制保留源的派发深度）与阶段顺序共同确定列，`column = max(stageIndex + 1 (有阶段时), depth)`；同列按候选组/阶段/稳定 ID 排序。无阶段时退化为按派发深度分列。映射与排序目标是可重复、无阶段/仅根节点可用、视觉上由阶段/深度组织；不引入额外布局依赖。
- 节点组件为自定义 React Flow 节点，禁用拖拽（`nodesDraggable=false`）、连接（`nodesConnectable=false`）和无 `onConnect`；不留任何业务关系修改入口。边由服务端派生并经组件映射 lineStyle/标签/aria；实现中禁止用颜色作为唯一信息。
- 交互：`Controls`/缩放、平移、适应全局；重新布局只更新 UI 状态；阶段/phase 筛选在客户端对投影做纯过滤，隐藏节点相应移除边且不修改源数据；搜索/节点列表定位使用 React Flow 实例的居中/聚焦与选中，关闭详情恢复焦点。键盘：节点 focusable，Enter/Space 选中、Escape 取消，列表/搜索/控制具可访问名称和可见焦点；无障碍文案按 `ariaLabelConfig` 本地化。状态同时用文本与图标/形状。
- 节点卡：标题、阶段（无则空态）、业务 phase、Session 可用性与原生状态。决策进度和产物数量没有 P3/P4 数据源，显示“尚未启用/不可用”，不能显示 0 或推断完成；首选徽标仅当候选组确有首选时显示，P2 无设置首选操作。为后续字段保留位置但不提交假数据。
- 基础详情：标题、目标、约束、阶段、phase、Session 状态/可用性、时间戳与原生 Session 区（状态、只读漂移警告、跳转/恢复所需信息）。未来决策/产物/交接等不启用（可省略或明确不可用）；不实现复制/派发/完成门禁/首选按钮。PC 用侧栏，窄宽用独立区域/全宽面板，保持可访问焦点管理。
- 空态/错误：空工作流显示创建初始节点入口；筛选无结果显示清除筛选；加载失败显示本地化错误+重试，永不显示为空图；空图不自动创建节点。视图状态（选中/筛选）在打开详情/返回时尽量保留，但非业务持久化。
- 基础层已提供稳定样式通道；本变更不重复注入第二套 React 或样式。主题变量使用宿主的 `--dsw-*` tokens，不引入独立设计系统依赖。实现主按钮使用 rc.2 已验证存在的 `--dsw-alias-state-business-primary` 与 `--dsw-alias-label-on-color`（`--dsw-alias-label-inverse` 在 rc.2 不存在，不能在深色主题用作主按钮前景）。

### D9. 应用边界、测试与验收

- 应用层负责命令/查询、事务边界与恢复编排；UI 不访问 SQLite/文件，不计算权威关系/状态；原生关系由 P1 领域/DB 约束与投影派生；远程 DTO 经过严格校验。Host 侧使用 foundation 的适配器，不新增另一个 DSH 驱动或 Cordis service 命名。
- 测试：新增纯领域/应用单测（阶段/输入/幂等/根唯一/状态映射/布局函数/筛选），SQLite+临时文件+SafeFileStore 集成测试（创建 intent 恢复、v1→v3 迁移/新索引、根目录发布、staging 清理、操作/绑定竞争），Remote 合约测试，Client 组件/可访问性测试（React 19 + 测试环境；React Flow 可能需要 DOM/ResizeObserver mock），以及真实 Desktop 的安装/创建/重启/恢复/跳转验证。
- **真实验收矩阵**：
  - AT-01：已安装插件；专用/已有 Workspace 各创建流程；独立目录/DB/Session；原项目不修改；Desktop 重启后仍可访问；跨 Workspace 列表。
  - AT-02：领域/UI fixture 的 R/A/B/C/D/E 实线/虚线、根复制；真实分支不实现、不声称。
  - AT-03：P2 适用约束（跨 Workflow、循环、根唯一、重复 Session 绑定由 P1/P2 集成测试验证；未实现复制/首选操作不声称通过相关部分）。
  - AT-12：基础层只读准备 + 节点目录/越界/链接的测试；不实现也不声称完整 Agent/shell/MCP 隔离。
  - AT-15/AT-17（适用部分）：工作流/根创建阶段注入崩溃、并发创建根、重复 operation、对账/采纳、启动重建不透明；测试用临时 DB/FS。
  - AT-16：真实原生跳转同一 Session；内嵌未实现，保持不通过。
  - 真实 Desktop 步骤需用户许可；清理仅限已证明由测试创建的临时资源，不删除用户 Session/Workspace。未执行的测试/平台在报告里明确标注。

### D10. 实施对账与实机结果（2026-12-31）

- 自动验证（全部实机/两轮验证修复后的最终工作树重新执行）：`pnpm run check`（62 个测试文件、513 passed / 1 skipped）、`pnpm run test:coverage`（statements 87.75% / branches 80.10% / functions 97.71% / lines 91.34%）、`pnpm run build`（Client bundle 1,489,838 字节）与 `npm pack --dry-run --json`（503 文件，635,616 packed / 3,536,698 unpacked，无 tests/src/openspec/scripts/probes/.sqlite/凭证）通过；详见 [P2-WORKFLOW-BOARD-REPORT.md](../../../docs/development/P2-WORKFLOW-BOARD-REPORT.md)。
- rc.2 实机：Host 级探针在真实 Desktop Host 中通过官方 Workspace 注册测试 Workspace，真实创建测试工作流并创建根节点，真实原生 Session `session-f8541cb7-f955-4660-8dec-a3e388baaa0b` 被只读准备并唯一绑定（`draft`/`ok`/`bound`，状态 `idle`、`available: true`、`readOnly: read_only`、`drift: false`），幂等重放与安全拒绝分支通过；用户真实重启 Desktop 后探针重跑全部成功。真实 Client UI 在重启后及重载后完成：逐项打开列表/看板/详情/原生跳转；经真实表单在已有 Workspace B 与经官方目录选择器注册的专用 Workspace C 各新建一个工作流；UI 提交创建根节点并观察真实进度、节点目录、只读绑定；通过隔离 junction 在工作流 C 触发目录准备失败并显示 Failed/Recovery required，移除测试链接后 Retry 成功；验证阶段/业务状态筛选、未分配阶段、搜索/节点列表选中、Enter/Space/Escape、缩放/Fit all/重新布局、跨 3 个 Workspace 列表/搜索/Workspace 筛选；在 Settings 切换中文+浅色（随后恢复 English+System）并截图。证据见 [evidence/p2-workflow-board/](../../../docs/development/evidence/p2-workflow-board/)。
- 实机修复：① P2 Remote handler 经 Cordis 服务代理调用 JS `#private` 方法触发 brand check 失败，改为 TypeScript `private` 普通方法并新增 Proxy 回归测试 `tests/unit/plugin-service-proxy.test.ts`；② 主按钮改用 rc.2 实际存在的主题 token 并新增 `tests/unit/panel-css-tokens.test.ts`；③ 真实 Desktop 重启后插件在 Host 服务就绪前构造并缓存缺失服务的 adapter，改为首次 P2 调用时惰性解析 Host 服务与创建 runtime（创建失败可重试），经插件重载后的真实面板与惰性/Proxy 单测验证；最终构建后未做第二次 Desktop 进程重启。
- 第二轮验证后修复：① 节点卡阶段标签后增加 `: ` 分隔并补中英文 UI 断言；② 报告补充首轮探针证据副本 `host-check-first-run.json`，澄清全通过重跑/重启后证据及重启后 `cold/unverified` 的真实状态；③ README 约束段改为只列剩余边界；④ 节点详情可用性行使用独立 `Availability`/`可用性` 标签、设计 D2 明确确认仅以 token 为幂等键、计数统一为最终 513。历史实机截图保留录制时状态。
- 第一次只读验证后的修复：① `SafeFileStore.recoverStagingHandle` + `DirectoryTreeService.#take` 支持进程重启后从已验证 sidecar 重新附着 staging（覆盖工作流/节点发布与最终化）；工作流创建对无发布意图的未完成 staging 先清证据再清理重建，避免发布半成品，失败保持保守恢复；② README 恢复 `./library` 说明并重新执行全套自动检查；③ `__none__` 未分配阶段筛选修正；④ 创建表单在 Workspace/专用目录变化时轮换幂等键；⑤ 候选 Session 时间窗改用根节点原始 `createdAt`；⑥ 对账顺序文档与实现一致。详见实现记录“验证报告后修复的问题”。
- 未在真实 Desktop 执行（不写成通过）：修复后的最终构建上的第二次 Desktop 进程重启；packed tarball 激活（经官方链接安装）；页面不可见停止轮询；候选采纳 UI 界面与真实 Host createSession 未知结果注入（由 fake Host/组件测试覆盖）；远端 CI 与 macOS/Linux 实机。
- 验收边界：任务 5.2 列出的实机步骤已在真实 rc.2 Desktop（含用户触发的进程重启）执行并保存证据，AT-01 在本阶段范围通过（边界：最终 lazy 修复后未做第二次进程重启、packed tarball 未激活）；AT-02 只读看板/详情/筛选/键盘/视图/图例实机 + fixture 边/布局覆盖（真实分支 P5，实机仅根节点）；AT-03 真实成功/安全拒绝/隔离目录失败→Retry 实机，其余故障分支由测试覆盖；AT-12 仅只读预设复核（完整隔离 P4）；AT-16 仅原生跳转（两次实机），内嵌未达；AT-17/AT-26 适用部分有实机与自动证据，未执行项保留。已知残余（非原子创建窗口、只读漂移/无 P4 guard、全局库丢失恢复边界、失败操作孤儿 staging、无真实分支 UI）写入实现记录。
- 任务状态对账（2026-12-31 重启后）：用户重启 Desktop 后 5.2 的实机步骤已补齐并记录证据，5.2 与 5.3 文档/验收完成，可重新进入只读验证、同步与归档流程。
- 第三轮验证（2026-12-31）：无 CRITICAL，仅 2 个文档内部不一致 WARNING（D2 旧措辞、开发指南开头旧说明）；两处文档已修正。三轮验证上限已到，未再发起第四轮，未执行同步/归档。
- 第四轮验证（2026-12-31，用户明确授权放宽验证门禁轮次）：无 CRITICAL、无 WARNING，5 条 SUGGESTION 不阻塞；任务 21/21、需求 18/18、场景 68/68；独立重跑 tsc/eslint/vitest（62 文件、513 passed / 1 skipped）与 pack dry-run 通过，现有构建/覆盖率产物一致。验证干净，进入同步与归档。

## Risks / Trade-offs

- **P1 单节点活动操作与绑定协调器冲突** → 用工作流级 `provision_root` + 节点级 `bind_native_session`；不在节点槽位再建第二个等待操作，并用集成测试校验。
- **崩溃窗口在宿主 create 与其结果持久化之间** → 尽快记录任何返回/错误携带的 ID；未知保持恢复；候选采纳需用户确认；绝不盲重试新建。候选筛选只覆盖同 Workspace，跨 Workspace/被改名/被删除的真实孤立仍可能无法定位，必须由用户检查原生列表。
- **共享 staging/目录创建的链接竞态** → 复用 P1 SafeFileStore 身份/独占创建/复核策略；不在 P2 发明弱校验的 `mkdir` 路径；失败保留不可证明资源。
- **只读不是完整 guard** → 仅作为 P2 安全准备态；对权限漂移告警；P4 前不接受“可实施/已隔离”的声明；用户手动改写原生权限不在插件可阻止范围。
- **列表缓存与权威数据短暂不一致** → 打开详情/写操作刷新；缓存只用于发现和排序，不用于覆盖数据；缺失/损坏库明确报错、不重建。
- **全局库丢失/登记表不完整** → 初始化标记阻止把丢失当成全新安装；根创建拒绝并提示恢复，不静默扫描/迁移全部 Workflow；完整恢复流程留后续，但这会限制该异常后的新建能力并需明示。
- **长时间运行状态轮询开销** → 只针对当前可见/打开节点，页面不可见停止或降频；不加载完整聊天/文件。
- **大量节点/无障碍与 React Flow 自定义布局** → 纯布局/过滤函数进行单测和基准友好设计；组件测试覆盖键盘/焦点/空错状态；不声称 200 节点性能通过，性能基线归后续质量阶段。

## Migration Plan

- 前置：`foundation-plugin-runtime` 已归档；rc.2 插件可安装、真实适配器/Remote/React Flow 已验证。
- 数据库：在 `global.sqlite` 追加 `002`（创建意图与修改时间缓存），在 Workflow 数据库追加 `003`（唯一初始根索引）；P1 的 001/002 不变。打开旧 Workflow 时按 P1 备份→迁移→校验流程 v2→v3；新 Workflow 在 staging 中初始化到 v3。保留所有迁移前备份，不自动删除。
- 数据流：本阶段一次交付；实施顺序建议为迁移/仓储→工作流创建→根 provisioning/恢复→Remote→Client/React Flow UI→实机验收。任何 schema/迁移失败回滚事务并保留备份，不启动不完整环境。
- 回滚：部署前关闭插件，不删除用户文件；旧版本不支持 v3 Workflow schema，必须保留当前构建或按 P1 恢复备份到新文件并明确确认，不把降级作为支持路径。没有旧产品数据需要迁移；P1 归档证据与 rc.1/rc.2 测试证据均保留。
- 归档后更新 P2 计划、实现报告与能力/限制说明；若任何根/权限/恢复门禁失败，则保持任务未完成并报告，不进入 P6 或发布。

## References

- React Flow 官方资料（经 Context7 `/xyflow/xyflow` 核对）：受控节点/边、显式样式、`ariaLabelConfig`、`nodesDraggable`/`nodesConnectable`；<https://reactflow.dev/>。
- 已安装 DSH `0.4.0-rc.2` 的公开源码/类型与文档（Client Modules、Slots、UI Renderer、Workspaces、Session Controller、Working Directory、Sandbox Policy、P0 报告），以及 P1 持久化/文件安全/operation 规格；这些是设计依据，实际 rc.2 行为以基础层实机证据为准。
