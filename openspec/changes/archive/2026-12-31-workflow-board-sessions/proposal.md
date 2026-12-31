# Proposal

## Why

`foundation-plugin-runtime` 只让插件可在 DSH Desktop `0.4.0-rc.2` 上安装、通信并验证图形渲染器，用户还不能创建工作流或看见自己的 Session 结构。P2 的用户价值在于：在不污染既有项目的前提下创建工作流和根节点，让每个节点对应独立原生 Session，并在看板上查看、定位和理解这些节点。此变更在这些能力之上完成可实际使用的 P2 切片，同时把需要 P3/P4/P5 或宿主不具备的能力如实留在范围外。

## What Changes

- 新增工作流管理：在全局入口按 DSH Workspace 分组列出工作流，支持名称/生命周期/修改时间检索；创建空白工作流（无模板），填写名称、说明、默认实施/验收模式与可选有序阶段名称。
- 工作区与工作根：选择已有已注册 Workspace，或通过官方目录选择器选取空目录并注册为专用 Workspace；确认前后显示真实工作根，固定位于 `<workspace>/.decision-flow/workflows/<workflow-id>`，不修改项目配置、`.gitignore` 或跟踪文件。[Q3]
- 持久化工作流创建：全局创建意图按幂等键记录，受控 staging 创建 Workflow 数据库与目录、同卷无覆盖发布、登记全局 locator 并可恢复；列表使用可刷新缓存，未打开的 Workflow 数据库不被迁移或改写。
- 根节点 provisioning：每个工作流最多一个初始根节点，使用工作流级持久操作编排节点目录、原生 Session 创建、实际返回 ID 的绑定与恢复；节点目录采用 `nodes/<node-id>/agent/{artifacts,work}` 加受保护同级目录；宿主 Session 以只读沙箱模式和已验证的 `agent/` 工作目录准备，不发送 prompt、不启动任务。[Q2/Q4/Q5]
- 安全恢复：未知原生结果保持 `recovery_required`；列出同 Workspace、创建意图之后的未绑定 Session 候选，必须由用户确认后才能采纳；只有证据确认未创建才能在同一根节点上显式重试；不自动重发、不自动绑定、不删除任何孤立 Session/文件。
- 原生 Session 联动：节点详情显示真实 Session 可用性、业务 phase 与原生状态（冷存储、空闲、运行、等待输入、未知、缺失分别呈现）；缺失时保留旧 ID 与占用、禁用跳转，不重建或改绑。原生跳转仅由 Client 在刷新目录并确认目标存在后调用官方 `uiWorkspace.openSession`，不实现假聊天。[Q1/Q6]
- React Flow 看板：固定版本渲染器与自动分层布局，展示节点卡、可选阶段、业务状态、Session 可用性与明确的“尚未启用”占位；派生实线/虚线、文字+线型图例、缩放/平移/适应全局、阶段/业务状态筛选、定位/搜索/选中与键盘可达操作。P2 真实数据只有根节点；复制/派发边通过测试夹具验证，生产界面不显示演示数据。
- 节点详情基础：标题、目标、约束、阶段、业务 phase、Session 状态与原生跳转；不启用决策/产物/交接等后续功能入口。
- 更新实现文档、P2 执行记录、双语字典与可访问性检查，并记录未达成项。
- 明确不实现：模板 CRUD/导入导出、阶段后续编辑、结构化决策、实施/验收门禁、产物/交接、复制/裁剪 Fork/派发、候选首选操作、归档/删除、发布、工作流完成/重开、内嵌会话或 P4 Agent 写入 guard。P2 接受 Q2 的非原子创建/配置原生窗口；完整 AT-16 内嵌、AT-12 完整隔离与 AT-02/03 真实分支仍不算通过。

## Capabilities

### New Capabilities

- `workflow-management`: DSH Workspace 内工作流的选择/创建/列表/详情、可选阶段、工作根约束、持久化创建与恢复。
- `session-integration`: 根节点目录准备、只读原生 Session 的创建与唯一绑定、未知结果恢复/采纳、状态与缺失呈现、Client 原生跳转。
- `session-graph`: 只读派生图投影、节点卡、自动布局、边图例、筛选/导航/键盘交互与基础节点详情。

### Modified Capabilities

None. 既有能力契约由 P1 与 `foundation-plugin-runtime` 提供；本变更不重写它们，只在自身能力中声明新的用户可见行为。

## Impact

- 代码与数据：新增工作流应用服务、根 provisioning/recovery 服务、图查询与视图模型、Remote 查询/命令、React Flow 看板与创建/详情/恢复界面；全局数据库新增持久化创建意图与列表缓存迁移，Workflow 数据库新增初始根唯一性迁移；必须遵守已有迁移不可变、备份、事务与恢复规则。
- 前置：必须先完成并归档 `foundation-plugin-runtime`；若其 rc.2 安装、只读/工作目录、Remote 或 React Flow 门禁失败，本变更不能进入实现。前置已满足；实现、自动验证、rc.2 实机核心路径与未执行项见 [P2-WORKFLOW-BOARD-REPORT.md](../../../docs/development/P2-WORKFLOW-BOARD-REPORT.md)。
- 追踪：T2-01、T2-02、T2-03、T2-04、T2-05、T2-06；AT-01、AT-02（U/I/UI fixture；真实分支归 P5）、AT-03（P2 适用部分）、AT-12（仅只读准备部分；完整隔离归 P4）、AT-16（仅原生跳转；内嵌未达）；AT-26（P2 UI 双语与真实 Desktop 安装验证部分）；Q1～Q9，其中 Q1/Q2 决定验收口径与安全边界、Q3 工作根、Q4 创建/阶段范围、Q5 恢复策略、Q6 列表范围、Q7 无手动布局。
- 验收真实性：完成本变更不声称 FR-07 内嵌、完整安全隔离或真实复制/派发已通过；这些限制保留在规范、设计、任务和实现记录中。
- 实施对账（2026-12-31）：列表面板使用服务端 `workspaceOptions` 提供的 Workspace 名称/主目录，客户端不在 P2 使用宿主 `useWorkspaces` hook；Client 打开工作流时先调用 `openWorkflow` 读取投影，再调用 `reconcileRoot` 对账，若工作流已有根节点则再次读取投影；创建意图持久化额外保存 `revision`、`staging_id`、`publish_manifest_hash` 作为发布恢复证据；Remote 封闭选择器为 `{_view:'options'}`/`{_view:'all'}`。真实 Desktop 实机发现并修复了 P2 handler 经 Cordis 服务代理调用 JS 私有成员失败、主按钮使用不存在主题 token、以及真实 Desktop 重启后插件过早捕获 Host 服务（改为首次 P2 调用时惰性解析并创建 runtime）的问题。用户重启 Desktop 后已完成 5.2 的实机矩阵：重启前后持久化、真实 UI 在已有/专用 Workspace 创建、根创建进度/节点目录/只读绑定、跨 Workspace 列表/搜索/筛选、故障→显式 Retry 成功、看板/详情/键盘/缩放布局、zh-CN/浅色与 en/深色、原生跳转，并保存脱敏证据。验收边界：最终 lazy 修复后未做第二次 Desktop 进程重启；packed tarball 激活与远端 CI/macOS 未执行；真实分支/内嵌/完整隔离保持未达，不写成通过。
