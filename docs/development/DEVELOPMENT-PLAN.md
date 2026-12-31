# 开发任务列表与分阶段实施方案

按 P0→P7 的顺序实现。每组任务是 OpenSpec change 的候选边界，可拆更小但不可跳过前置。任务 ID 用于关联规范及验收测试；状态全部为 TODO（未开发）。不预估未经实机探测的工期。

## 里程碑

| 阶段 | 目标/建议 change slug                                                        | 前置 | 验收出口                                      |
| ---- | ---------------------------------------------------------------------------- | ---- | --------------------------------------------- |
| P0   | runtime-probe                                                                | 无   | 真机能力报告、最小插件安装、核心 CAP 通过     |
| P1   | foundation-domain-contracts / foundation-persistence / foundation-safe-files | P0   | 领域/SQLite/迁移/文件/adapter 基础、测试夹具  |
| P2   | workflow-board-sessions                                                      | P1   | Workflows、原生 Session 创建、画布与详情/导航 |
| P3   | structured-decisions                                                         | P2   | 自研结构化决策、批次、恢复、继承模型          |
| P4   | implementation-acceptance                                                    | P3   | 双门禁、独立产物、交接、冻结及恢复            |
| P5   | branch-inherit-compare                                                       | P4   | 两类复制、严格子级、候选组、决策/产物对比     |
| P6   | templates-lifecycle-release                                                  | P5   | 模板、归档安全删除、发布及重开                |
| P7   | desktop-release-hardening                                                    | P6   | 完整实机测试、跨平台设计、安装更新、发布准备  |

## P0：运行时验证，不先做大型 UI

- [x] T0-01 建空仓库，整理设计、AGENTS、OpenSpec，记录 Node/npm/Windows/Desktop 版本。产出 docs/development/RUNTIME-REPORT.md（CAP-01）。
- [x] T0-02 Cordis hello probe + UI slot + remote DTO，验证 bundle、打包、安装、重启、卸载（CAP-02/10）。
- [x] T0-03 验证原生 Workspace、Session create/resume/read/list、native jump、event/idle、cancel，测试独立 ID（CAP-03/07）。
- [x] T0-04 验证 scoped tool/prompt、决策 durable wait、单次恢复（CAP-04/05）。
- [x] T0-05 验证完整 Fork 一致切点、内嵌会话组件/服务（CAP-06/07）。
- [x] T0-06 验证 node output 授权、跨节点/输入/项目拒写、completed 保护、shell/MCP 风险（CAP-08），确定安全实现或核心阻断。
- [x] T0-07 SQLite driver 实机加载、事务、backup、重启与安装更新，文件打开/导出能力（CAP-09/12/13）。
- [x] T0-08 编写支持矩阵、adapter contract、API 证据、已知限制；对必要 CAP 未通过明确停止/提出范围变更，交用户审阅。

门禁：CAP-02/03/04/05/08/09/10 通过；CAP-06/07 限制明示且保留确认需求；不改宿主源码。清理仅测试资源。关联 AT-01、AT-08、AT-12、AT-16、AT-25。

## P1：领域、存储及安全基础

P1 为库级基础：交付纯领域契约、SQLite/迁移/恢复与文件安全库，不包含可安装 Cordis 插件、Remote API 或 UI。用户接受 P0 残余限制后，P0 已重评为带明示限制的 GO（见 [RUNTIME-REPORT.md](RUNTIME-REPORT.md)），并授权以该库级基础推进 P1。本阶段按依赖顺序拆分为 `foundation-domain-contracts`（领域契约、DTO、HostAdapter 端口/fake/skeleton、日志）、`foundation-persistence`（SQLite、迁移与恢复）、`foundation-safe-files`（SafeFileStore 与文件安全）；后两者依赖前者验证并归档后再应用。

- [x] T1-01 TS strict、npm scripts、测试/lint、锁文件、MIT/LICENSE、目录及 i18n 骨架；host runtime 依赖按 P0。
- [x] T1-02 Domain IDs、模型与状态 guard、两类边计算、候选组约束、revision、错误码（FR-02/03/04/05）。
- [x] T1-03 Global index、per-workflow SQLite repositories、唯一约束/索引、schema_migrations、初始化 SQL（FR-08）。
- [x] T1-04 按需迁移、WAL-aware backup、版本拒绝、失败恢复与真实旧 schema fixture（FR-08）。
- [x] T1-05 SafeFileStore：归属根、path validation、junction/link/大小写、manifest/hash、staging/rename、限额、快照（FR-06）。
- [x] T1-06 Operation journal、idempotency、optimistic compare-and-swap、故障注入、恢复/对账服务（FR-08）。
- [x] T1-07 HostAdapter interface、fake 及真实 driver skeleton；结构化日志（最小敏感内容）、权限错误（FR-07）。
- [x] T1-08 UI/API DTO schema 与 capability flags，单元/集成 CI；验收迁移与文件隔离检查。

门禁：AT-02、AT-03、AT-13、AT-14、AT-15、AT-17、AT-26。基础 I/O 单元测试使用临时隔离目录。

P1 门禁说明（2026-12-29 对账）：AT-26 在 P1 仅执行非 Desktop 检查（本地包元数据、双语字典、测试/CI、无敏感文件）；完整 Desktop 安装、禁用、启用、升级、重启、卸载与 ZIP 验证在 P1 未执行，顺延至后续阶段（P7 等），P1 不声称 AT-26 全通过。P1 的领域/契约检查以库级单元测试与静态边界测试为准，不把桌面实机结果或尚未运行的远端 CI 写成通过。

## P2：工作流、看板与原生会话

P2 拆为两步：先以 `foundation-plugin-runtime` 变更交付可安装的 `0.4.0-rc.2` Host/Client bundle、只读 Remote、公开 Host 集成端口、Client 外壳与 React Flow 兼容性画布并完成实机复核；该变更通过并归档后，再由 `workflow-board-sessions` 实现下列工作流/节点/Session 业务。基础层不声称 P2 产品验收通过；`foundation-plugin-runtime` 的 rc.2 证据与限制见 [P2-FOUNDATION-REPORT.md](P2-FOUNDATION-REPORT.md)。`workflow-board-sessions` 已实现 T2-01～T2-06 的代码、自动测试与真实 rc.2 Desktop 实机验收（用户真实重启 Desktop 后完成 UI 新建、根创建、列表/筛选、故障→Retry、键盘/缩放、详情、原生跳转、zh-CN/浅色切换；修复 Remote 服务代理私有成员、主按钮 token、重启后 Host 服务过早捕获问题）；边界：最终 lazy 修复后未做第二次 Desktop 重启、packed tarball 未激活、远端 CI/macOS/Linux 未验证，详见 [P2-WORKFLOW-BOARD-REPORT.md](P2-WORKFLOW-BOARD-REPORT.md)。

- [x] T2-01 Workspace 选择（独立/已有）、工作流创建/列表/详情、工作根确认、空白创建（FR-01）。（逻辑与 UI 已实现；真实 Host 创建/注册与 UI 表单渲染已验证，UI 内完整新建流程未实机端到端执行，见报告。）
- [x] T2-02 createRoot command + provisioning saga，建立 Session 与节点目录绑定，重复命令/失败可恢复（FR-03）。（真实 rc.2 成功路径/幂等/唯一根拒绝已验证；失败/未知/候选/重试由故障注入测试覆盖。）
- [x] T2-03 DSH client slot/sidebar/main、remote API、列表/画布查询，不在客户端访问 DB（FR-02/07）。（真实 Desktop 列表面板/看板加载/详情已验证；Remote 代理调用问题已修复并回归。）
- [x] T2-04 图布局与边图例、节点卡、缩放/过滤/定位/键盘选中，节点详情基础（FR-02）。（已实现并由纯函数/组件测试覆盖；实机确认看板/节点卡/详情/图例/控件渲染与点击选中，键盘/筛选/缩放操作未实机逐项执行。）
- [x] T2-05 原生跳转、Session 状态映射、缺失提示；内嵌会话 P0 支持时接入真实原生视图（FR-07）。（真实 Desktop 原生跳转同一只读 Session 已验证；状态映射/缺失/漂移由测试覆盖；P0 不支持内嵌，AT-16 内嵌保持未达。）
- [x] T2-06 实机创建/重启/连续操作，zh-CN/en 字典覆盖当前界面。（已在真实 rc.2 Desktop（含用户真实重启）完成：Host/Client 实机创建、已有/专用 Workspace UI 新建、根创建进度与失败→Retry、跨 Workspace 列表/搜索/筛选、键盘/缩放/重新布局、详情、原生跳转、中文+浅色与英文+深色切换（恢复原设置）；双语字典测试通过。边界：最终 lazy 修复后未做第二次 Desktop 重启、packed tarball 未激活、远端 CI/macOS/Linux 未验证；见 [P2-WORKFLOW-BOARD-REPORT.md](P2-WORKFLOW-BOARD-REPORT.md)。）

门禁：AT-01、AT-02、AT-03、AT-12、AT-16。此阶段可用空白/fixture 展示分支边，真实分支 P5。`workflow-board-sessions` 的验收追踪（真实重启后补齐实机矩阵）：AT-01 本阶段实机通过（真实重启后数据/UI 重开、已有/专用 Workspace UI 新建、跨 Workspace 列表/筛选、根创建；边界：最终 lazy 修复后未做第二次 Desktop 重启、packed tarball 未激活）；AT-02 只读看板/详情/筛选/键盘/缩放布局/图例实机 + fixture 边与布局覆盖（真实分支 P5，实机仅根节点）；AT-03 成功路径、安全拒绝、隔离 junction 目录失败→Retry 实机，其余故障由 fake Host 测试覆盖；AT-12 仅只读预设复核（完整写入隔离 P4）；AT-16 仅原生跳转两次实机（内嵌未达）；AT-17/AT-26 适用部分有实机/自动证据（中文+浅色、英文+深色实机并恢复），未执行项（packed tarball、远端 CI、macOS/Linux）见报告。

## P3：自定义结构化决策

- [ ] T3-01 决策/版本/批次/继承 DTO 与 repository，schema 验证、稳定 logicalKey、依赖、分类与状态（FR-04）。
- [ ] T3-02 scoped request_decisions/use context tools、prompt、tool execution 结束/idle、守卫普通 Session（FR-04/07）。
- [ ] T3-03 决策卡：推荐、选项、自定义、note、必需与可选、skip/defer、草稿、批量提交（FR-04）。
- [ ] T3-04 submit batch、durable wakeup、native event reconciliation、重复与断线测试（FR-04/08）。
- [ ] T3-05 本地修订/删除/新增，审计与版本作废、只读继承呈现、冲突指引（FR-04）。
- [ ] T3-06 重启后恢复等待、依赖问题、分批分析，验证无自动替用户决定。

门禁：AT-04～AT-08、AT-15、AT-16。未实施前决策可独立体验。

## P4：实施、验收、可冻结交接

- [ ] T4-01 workflow/node 双门禁模式、默认人工、request implementation、计划/决策 revision、批准/拒绝（FR-05）。
- [ ] T4-02 执行状态、cancel/idle、blocking 回退与 checkpoint、失败和手动重做（FR-05）。
- [ ] T4-03 Agent scope 实际生效、artifacts/work/inputs 访问限制、文件安全管理与预览（FR-06）。
- [ ] T4-04 submit deliverables、manifest 校验、stale 标记、交接 JSON+MD、继承候选清单（FR-05/06）。
- [ ] T4-05 自动/人工验收，证据报告、拒绝、完整性审查，原子冻结 completed snapshot、native 写入 guard（FR-05）。
- [ ] T4-06 完成节点详情和导出、revision 竞态、重启恢复 operation；Windows 写权限/链接/文件锁实机。

门禁：AT-09～AT-14、AT-16、AT-17。此阶段单节点完整循环达到可用。

## P5：复制派发、继承与比较

- [ ] T5-01 精简复制（静止 guard、独立目录和 Session、快照、新 decision IDs/逻辑 key）（FR-03）。
- [ ] T5-02 完整 native Fork adapter + 安全切点绑定业务快照、文件复制，失败恢复（FR-03）。
- [ ] T5-03 child creation wizard：目标/阶段/建议任务、继承候选、必需项、用户确认、快照复制（FR-03/06）。
- [ ] T5-04 继承只读、上游冲突引导、延后题链接、候选组/首选规则（FR-02/03/04）。
- [ ] T5-05 正式关系图投影、复制虚线 vs 派发实线；候选组导航、非首选自由推进（FR-02）。
- [ ] T5-06 Compare service + UI，逻辑 key 及文件 hash/文本 diff、二进制、stale 提示（FR-10）。
- [ ] T5-07 实机端到端：原始→两粗案→详案→最终；分别验证精简和完整 Fork、复制链和根复制。

门禁：AT-02、AT-03、AT-06、AT-18～AT-21。若 CAP-06 不通过，完整 Fork 标阻断，需用户确认是否接受范围变更。

## P6：模板、归档、安全删除、发布

- [ ] T6-01 Template CRUD、版本/schema、导入导出、自定义阶段、工作流配置快照（FR-01）。
- [ ] T6-02 归档恢复、引用校验、预览删除计划及二次确认、可选原生删除/文件保留、缺失状态（FR-09）。
- [ ] T6-03 导出 Markdown/JSON（可复现、无原生私有数据），发布选择 final + 实际 parent inherit entries、逐节点独立目录、manifest（FR-08/11）。
- [ ] T6-04 ZIP 流式构建、路径/哈希/错误检查、release journal 与不可变版本、多路径冲突（FR-11）。
- [ ] T6-05 生命周期 complete/reopen、只读 UI 及服务端 guard、活动节点提示、旧发布可复查（FR-11）。
- [ ] T6-06 全量 E2E 与恢复验证，模板独立、父级未选/多选、多个最终方案、删除依赖。

门禁：AT-22～AT-26、AT-15、AT-17。

## P7：首发质量与发布

- [ ] T7-01 完成 i18n、可访问性、加载/错误/空状态、200 节点性能基线、敏感日志检查。
- [ ] T7-02 跑 lint/typecheck/test、故障注入、schema 升级 fixture、Windows 真机完整回归；macOS/Linux 若可使用只做已验证声明，不声称实机支持。
- [ ] T7-03 检查 npm 包名和 GitHub 仓库名可用性（未经用户授权不注册）；整理 README 中英安装、使用、更新、卸载（保留数据）、兼容矩阵、已知限制；MIT 与第三方许可证清单。
- [ ] T7-04 确认实际 DSH bundle metadata、共享依赖、`engines.dsh` 适用范围、构建产物清单；npm pack --dry-run 检查，无源码敏感配置、凭证、开发 DB；生成可安装包。
- [ ] T7-05 在干净 Desktop 测试安装 tarball、禁用/启用、重启、从上一个测试版本升级、按需迁移与保留数据；卸载不误删。
- [ ] T7-06 准备建议版本 0.1.0、CHANGELOG、Git tag、GitHub Release、npm publish 权限和步骤；实际推送/发布前用户确认目标账号、包名及不可逆公开动作。CI 不嵌入凭证，发布授权按当时官方 npm/GitHub 机制。
- [ ] T7-07 全部阻断验收打勾，记录实际 Desktop 版本、commit、package hash、未通过项；不把 mock 当实机测试。

门禁：所有首发阻断 AT；完整复制/内嵌若未实现必须主动披露并有明确范围变更。用户确认后才公开发布。

## OpenSpec 需求追踪

每个 change 的 proposal 指明 FR/Q/NFR 与阶段；design 记录技术边界、失败路径和 P0 报告引用；specs 用可观察行为写 MUST/SHALL 与 WHEN/THEN；tasks 纳入上表对应 T IDs 和验收 AT IDs。只归档通过的 change，失败用例保持未完成。跨阶段变更优先更新规范与设计，Q 决策改变需用户确认。
