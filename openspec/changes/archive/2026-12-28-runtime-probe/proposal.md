# Proposal

## Why

Decision Flow Canvas 将作为官方 DSH Desktop 的原生 Cordis 插件交付，但现有 README、PRD 与技术设计只是设计基线，没有源码、已接受规范或实机验证报告。产品依赖原生 Session、作用域工具、持久等待、Fork、受控文件写入、SQLite、强类型 Remote API 与插件生命周期；若在这些能力上基于错误假设进入实现，可能造成越权写入、重复运行、数据不可恢复或大量 UI 返工，因此必须先完成 P0 运行时验证。

## What Changes

- 新增一个一次性 `runtime-probe` 探针 bundle，仅用于当前官方 DSH Desktop `0.4.0-rc.1` 的能力验证；探针源码与未来产品源码分离，不进入产品发布包。
- 按 fail-fast 波次验证 CAP-01～CAP-13：宿主版本与公开扩展面、bundle 打包/安装/启停/重启/卸载、原生 Workspace 与 Session、Session 作用域工具与提示词、决策工具等待与单次恢复、原生 Fork、内嵌/原生跳转、写入授权与 completed guard、SQLite 持久化、Remote API、原生删除/归档、安装更新与卸载保数据、本地文件打开/预览/导出。
- 提供一个最小的用户可达诊断入口和强类型 Remote 查询/命令，只展示探针报告与触发验证；不构建看板、节点卡、决策卡或产品业务模型。
- 将真实观测、公开 API 签名、复现步骤、脱敏证据、`yes | partial | no | unknown` 结论、限制与回退写入 `docs/development/RUNTIME-REPORT.md`，并形成支持矩阵、adapter contract 与 P0 门禁建议。
- 所有写权限验证在全新的专用测试 Workspace 与一次性 Session 中进行；不读取或修改用户现有项目文件、普通 Session、宿主源码或私有数据库。
- 对必要能力未通过的结论明确停止或提出范围变更交用户审阅；不得用 mock、开发者 Node、提示词或 UI 隐藏代替真实 Desktop 证据，也不得自动进入 P1。

## Capabilities

### New Capabilities

- `runtime-compatibility`: 以真实 DSH Desktop 为依据验证插件可交付性、原生集成与安全门禁，并产生可审计、可复现且不夸大结论的兼容性报告。

### Modified Capabilities

None. No accepted capability specifications exist yet.

## Impact

- 新增非产品探针资产与验证证据；新增 `docs/development/RUNTIME-REPORT.md`。不新增产品 `src/`、业务 schema、迁移、看板或发布产物。
- 在验证期间通过官方插件管理入口临时安装并卸载专用探针 bundle；仅在新建的一次性测试 Workspace、Session 与临时 SQLite/文件中产生测试数据。当前目标宿主为官方 DSH Desktop `0.4.0-rc.1`、Windows x64；macOS/Linux 本轮不声称实机支持。
- 可能新增仅用于探针构建的官方 `@deepseek-ai/dsh-typert-*`、Zod 与类型工具依赖；不以开发机 Node 26 代替嵌入运行时测试。SQLite driver、bundle 构建器与宿主兼容范围以实机结果冻结，不在本变更中选定产品最终依赖。
- 不改 DSH 宿主源码、不调用私有数据库或 IPC、不发布 npm/GitHub、不要求 DSH CLI 或 Web 版作为运行环境。
- 受影响的已确认约束：Q-001～Q-023、FR-01～FR-11、NFR-01～NFR-07；重点门禁为 CAP-02/03/04/05/08/09/10，CAP-06/07 的限制必须明示且不得静默降级。追踪 T0-01～T0-08 及 AT-01、AT-08、AT-12、AT-16、AT-25。

## Outcome（2026-12-28 实施后对账）

- 在用户授权将目标从 `0.3.0-rc.5` 重定向到 `0.4.0-rc.1` 后，探针最终交付为 `@local/dsh-decision-flow-canvas-runtime-probe@3.0.0`：修复只读验证发现的 tarball 缺少 `lib/lab` 后，最终构建 46 文件、打包 276,128 B、`shasum f10d96993b649979010dc494657c9ceedd3824d1`、合约测试 10/10，并由官方 `install_bundle` 从实际 `.tgz` 安装、live report/marker、卸载验证，所有 37 项任务已在最终构建或明确标注的历史/合成夹具限制下完成并勾选。
- 最终矩阵与证据：CAP-01/02/03/04/05/08/09 与 CAP-13（探针安全预览/元数据/导出子集）在本机目标版本通过；CAP-06（仅静默边界 Fork）、CAP-07（仅原生跳转，无公开嵌入验证）、CAP-10（基本桥接通过，异常/鉴权/重连未测）、CAP-11（活跃句柄删除限制/外部删除检测未测）、CAP-12（同身份合成 2.0.0→3.0.0 更新机制）为 `partial`。因此最终建议为 **NO-GO，不自动开始 P1**；详见 `docs/development/RUNTIME-REPORT.md`。
- **最终限制接受决定**：用户明确接受 CAP-10/CAP-12/CAP-11 三项 `partial` 作为最终 P0 限制（2026-12-28）；该决定不改变各能力结论与 P1 NO-GO，仅为 P0 探针工件归档关闭限制决策。
- 用户批准并已执行探针清理：官方卸载、移除三个探针自有 Workspace 注册项与 65 个探针 Session 日志/缓存、删除 `$DSH_HOME/probes/runtime-probe` 与残留 profile junction；仓库探针源码、测试、证据及报告保留。未修改产品业务源码、未发布/提交。
