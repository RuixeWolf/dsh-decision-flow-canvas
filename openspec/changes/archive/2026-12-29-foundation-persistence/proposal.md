# Proposal

## Why

工作流的业务权威必须落在可恢复的 SQLite 中，才能让节点关系、候选组竞争、完成快照和跨宿主调用保持一致。P0 已在目标 Desktop `0.4.0-rc.1` 的 Host 进程中验证内置 `node:sqlite` 3.54.1 的外键、WAL、事务、在线备份和重启持久化能力；本变更把这些能力落实为 P1 的持久化、迁移与恢复基础，不等待 UI 或插件打包。

## What Changes

- 新增 `node:sqlite` 持久化基础设施：全局索引库位于官方 `@deepseek-ai/dsh-home-paths@0.4.0-rc.1` 解析的 `$DSH_HOME/data/dsh-decision-flow-canvas/`，每 Workflow 根持有独立 `workflow.sqlite`；不猜 AppData、不扫描未授权 Workspace、不向宿主私有数据库写入。
- 建立 P1 增量 schema。全局库包含 `schema_migrations`、`workflow_index`、仅负责唯一性协调的 `session_bindings`（增加 `revision` 支持 reserved→committed CAS）与持久化重建完整性状态的 `binding_registry_state`；Workflow 库包含 `schema_migrations`、`workflows`、`stages`、`candidate_groups`（含组 revision）、`nodes`、`snapshots`、`operations` 与 `audit_events`。决策、manifest/handoff、release、template 等表留待后续阶段的新迁移。
- 实现严格约束与数据库触发器：同 Workflow lineage、非自身、无环、不可变关系字段、复制时 group/stage/parent 一致、候选组首选成员与单一首选、组 revision、可空唯一的原生 Session 绑定、快照/审计追加写；候选组竞争通过 CAS 表达。
- 实现可恢复迁移器：`schema_migrations` 清单与 `PRAGMA user_version` 一致校验、不可修改迁移校验和、顺序升级与跳版本、按需只迁移被打开的 Workflow、全局库启动时迁移、未来 schema 与校验和不符拒写。
- 迁移前通过 SQLite 在线备份 API 生成一致性备份，校验备份完整性与版本并保留；迁移流程取得写锁后重读版本、备份、在事务中升级并校验，失败回滚或进入显式恢复状态，不删除数据库、不自动降级、不重建空库。
- 为 Workflow 库提供真实的 `001` 基础表与 `002` 完整性与不可变触发器两段迁移；冻结由 `001` 生成并含合成数据的 v1 SQLite fixture，用于真实 v1→v2、空库、跳版本、失败注入和未来版本探测。
- 增加跨 Workflow 原生 Session 绑定协调：`session_bindings` 在全局库以 `native_session_id` 唯一预留，Workflow 库仍是节点绑定权威；通过持久 operation 与对账处理预留后崩溃、节点已绑定但全局记录未更新、缺失原生 Session 不自动重绑等状态；新建/丢失后重建的全局库初始为不完整，必须显式 rebuild（全新安装以空授权根 bootstrap）后才允许新绑定；显式 rebuild 仅接受调用方列出的授权根，未覆盖全部已知根或发现重复冲突时持久化不完整状态并拒绝新绑定（`BINDING_REGISTRY_INCOMPLETE`）。
- 实现通用 Operation journal、幂等键/请求摘要、revision CAS、步骤结果持久化、恢复/对账服务与审计。跨 SQLite/文件/宿主调用不使用分布式事务；外部结果未知时保留 `recovery_required`，不盲目重发、重建或删除无法证明归属的资源。
- 增加数据库集成测试、真实旧 schema fixture、故障注入、多连接/多进程并发测试；所有测试使用临时目录和合成数据。CI 在 Node 24.22.3 与 26.x、Windows 与 Linux 上运行；不把这些结果声称为 Desktop 实机加载证据。
- 不实现：可安装插件、Remote API、UI、真实 Session/Fork 调用、Workflow 创建 UI、决策/产物/发布业务服务、文件路径安全或 SafeFileStore。真实宿主协作留给 P2/P3，文件持久化在 `foundation-safe-files`。

## Capabilities

### New Capabilities

- `persistence-migration`: 权威数据库与索引的职责边界、P1 schema 约束、按需迁移、备份、版本拒绝与恢复。
- `durable-operations`: 跨数据库、文件与宿主边界的持久操作日志、幂等、revision CAS、未知结果不重发与启动对账。

### Modified Capabilities

None.

## Impact

- 配置与代码：根包新增 `@deepseek-ai/dsh-home-paths@0.4.0-rc.1`，使用宿主内置 `node:sqlite`；因该包的 Cordis peer 声明，`pnpm-workspace.yaml`/锁文件设置 `autoInstallPeers: false`，并把 Vitest 所需 Vite 显式固定为 devDependency，避免安装或导入 Cordis。新增 `src/infrastructure/db/`、`src/infrastructure/fs/` 最小 staging 归属适配、迁移 SQL/脚本、SQLite repository/迁移器/备份/绑定与 operation 协调/恢复服务，以及对应测试与测试 fixture。
- 数据位置：`$DSH_HOME/data/dsh-decision-flow-canvas/global.sqlite` 与其 `backups/`；每个被授权的 Workflow 根下 `workflow.sqlite` 与 `backups/`。不触碰真实用户项目，不修改 `probes/runtime/` 或宿主数据。
- 追踪：T1-03、T1-04、T1-06、T1-08 的数据库测试部分；AT-03 的 I 部分、AT-14、AT-15 的数据库/fake 宿主部分、AT-17 的 I 部分；FR-08、NFR-02/03/06/07；Q-016/017、Q2/Q3/Q8 及已接受 P0 限制。
- 前置：实现和归档前必须先完成并应用 `foundation-domain-contracts`；本变更复用其 DTO、错误码、领域 guard 与 fake 适配语义，不重新定义冲突类型。
- 后续：`foundation-safe-files` 复用本变更的迁移、journal、CAS 与恢复框架，再补真实文件 staging 故障注入；P3/P4 业务表只通过新增迁移加入。
