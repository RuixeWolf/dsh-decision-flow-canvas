# Proposal

## Why

P1 的领域、存储与安全基础需要一个与宿主无关、可独立测试的契约核心；否则 SQLite、文件库和 DSH adapter 会各自复制节点关系、状态与权限规则，并逐渐偏离 Q-001～Q-023 及已接受的 P0 限制。本变更提供 P1 的领域模型、DTO/错误契约、HostAdapter 端口和工程基线，供后续两个 P1 变更实现持久化与文件安全。

## What Changes

- 建立根产品包与 `pnpm@12.29.0` 锁文件、TypeScript strict / ESM / NodeNext、Vitest、ESLint、MIT LICENSE、zh-CN/en 消息目录和 GitHub Actions CI；产品代码与 `probes/runtime/` 保持隔离，P1 不添加可安装的 Cordis 插件。
- 增加纯领域模型：稳定业务 ID 与不透明原生 Session ID、revision/CAS、节点 phase / health / archive / workflow lifecycle、不可变 lineage、只读派生边、复制与派发 guard、候选组首选约束、决策与门禁的纯 guard。
- 增加边界 DTO 运行时校验、稳定错误码与本地化消息键；错误和 DTO 不泄漏数据库行结构或宿主内部异常。
- 定义 HostAdapter 端口、P0 能力标志、可注入故障的 fake 及真实 driver skeleton；skeleton 对未接入能力返回明确不可用，不伪装成功。
- 增加最小结构化日志 allowlist 与敏感内容最小化测试；不记录用户问答、文件内容或绝对路径。
- 在实现阶段对账 [RUNTIME-REPORT.md](../../../docs/development/RUNTIME-REPORT.md) 的最终 GO 状态与 [DEVELOPMENT-PLAN.md](../../../docs/development/DEVELOPMENT-PLAN.md) 中 P1 的 AT-26 表述，记录 P1 只执行可本地验证的部分。
- 保留并披露已接受限制：CAP-06 仅安全静默边界 Fork、CAP-07 无完整内嵌、CAP-10 仍有未测残余；本变更不实现或宣称这些能力完整。
- 不实现：SQLite、迁移、SafeFileStore、操作日志、Remote API、UI、真实 Session/Fork、插件打包安装。

## Capabilities

### New Capabilities

- `workflow-domain`: 与宿主无关的工作流领域身份、状态、lineage、候选组、决策/门禁 guard，以及复制和派发资格规则。
- `platform-contracts`: HostAdapter 边界、能力声明、DTO/错误/本地化与结构化日志契约。

### Modified Capabilities

None.

## Impact

- 配置与代码：根 `package.json`、pnpm 锁文件、`src/domain/`、`src/shared/` 以及 `src/application/` 的端口契约；不修改 `probes/runtime/` 的运行实现。
- 依赖：pnpm、TypeScript、Vitest、ESLint、Zod 及相应许可证；不新增 Cordis/DSH 运行时依赖。
- 追踪：T1-01、T1-02、T1-07、T1-08 的 DTO/契约/CI 部分；AT-02/03/17 的 U 检查与 AT-26 的非 Desktop 检查；FR-02/03/04/05/07，NFR-01/05/06/07。
- 后续：`foundation-persistence` 与 `foundation-safe-files` 依赖本变更冻结的领域类型、错误码和契约；本变更验证并归档后再应用它们。
