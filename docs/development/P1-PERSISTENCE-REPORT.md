# P1 持久化、迁移与恢复实现记录（foundation-persistence）

记录日期：2026-12-29（Asia/Shanghai）。对应 OpenSpec 变更 `foundation-persistence`，前置 `foundation-domain-contracts` 已验证并归档。本记录只写实际执行过的检查与可复查输出；未在真实 DSH Desktop、Node 24.22.3 或远端 CI 执行的项目明确标注为未验证，不把临时库/fake 测试写成宿主实机证据。

## 环境

- OS：Microsoft Windows 11 专业版，Version 10.0.26300，64-bit。
- 本地开发运行时：Node `v26.8.2`、pnpm `12.29.0`、内置 `node:sqlite` 报告 SQLite `3.53.4`。
- 目标宿主静态事实（来自 P0 证据，不在本变更重新运行 Desktop）：DSH Desktop `0.4.0-rc.1`，Windows x64，Host Node `24.22.3`、Electron `44.11.5`、ABI `149`、SQLite `3.54.1`。本地 Node/SQLite 版本与 Host 不同，因此不能把本地结果当作 Host 内版本矩阵证据。
- Git 状态：实现位于未提交工作树；本流程未 commit、push、切换分支或改动 `probes/runtime/`、宿主或真实用户数据。
- 远端 CI：`.github/workflows/ci.yml` 仍覆盖 Windows/Ubuntu × Node `24.22.3`/`26.x`，但**未在远端执行**；本机未安装 Node `24.22.3`，**未在 Node 24.22.3 上本地运行**。

## 依赖与打包影响

| 依赖                          | 版本         | 变更/说明                                                                              |
| ----------------------------- | ------------ | -------------------------------------------------------------------------------------- |
| `@deepseek-ai/dsh-home-paths` | `0.4.0-rc.1` | 新增直接运行时依赖（MIT，官方 DSH 路径库）；仅在 `src/infrastructure/db/paths.ts` 导入 |
| `zod`                         | `4.6.6`      | 保持；用于 DTO 与持久化 JSON 列校验                                                    |
| `vite`                        | `8.4.6`      | 新增显式 devDependency（MIT）；关闭自动 peer 安装后作为 Vitest peer 显式固定           |

`pnpm-workspace.yaml` 增加 `autoInstallPeers: false`，`pnpm-lock.yaml` 记录 settings 与 `@deepseek-ai/dsh-home-paths@0.4.0-rc.1`。`dsh-home-paths` 声明 Cordis 为 peer，但其发布实现只导入 Node 内建模块；本仓库不安装、不导入 Cordis/Electron，源码静态边界测试检查其他 `@deepseek-ai/*` 与 Cordis 导入。根 `build` 脚本在 `tsc` 后执行 `scripts/copy-migrations.mjs`，把不可变迁移 SQL 复制到 `dist/`。`THIRD-PARTY-NOTICES.md` 已同步。

## 实现摘要

- 路径与连接：基于 `resolveDshHome`/`dshPath` 的全局数据根 `<DSH_HOME>/data/dsh-decision-flow-canvas/`；显式绝对 Workflow 根；`foreign_keys=ON`、有限 `busy_timeout`、WAL 及校验；进程内单写队列与 `PERSISTENCE_BUSY` 映射。
- Schema 与迁移：全局 `001_init`、Workflow `001_core`/`002_integrity`；复合 lineage 外键、不可变关系/原生 Session 触发器、复制上下文触发器、候选组首选成员与 revision 触发器、部分唯一 Session/活动 operation 索引、快照/审计追加写触发器；迁移校验和、未来版本/账本/应用标识拒绝、只读预检不改字节。
- 备份与恢复：写锁内重读后由独立只读连接在线 `backup()`；唯一文件名与 `.json` sidecar；校验 `integrity_check`、旧 `user_version`/账本、SHA-256；备份调用中途失败时保留部分备份与 `verified=false/reason=backup` 诊断 sidecar 且不迁移；DDL 中途失败（部分 002 对象已执行）完整回滚；COMMIT 结果未知归入 `MIGRATION_FAILED`（`unknown_outcome`）并按实际版本/账本重新判定。
- 真实 v1 fixture：由实际 `001_core.sql` 生成并冻结的 [workflow-v1.sqlite](../../tests/fixtures/db/workflow-v1.sqlite) 与 [workflow-v1.provenance.json](../../tests/fixtures/db/workflow-v1.provenance.json)；生成脚本 [generate-workflow-v1-fixture.mjs](../../scripts/generate-workflow-v1-fixture.mjs)。001 校验和 `1244fc3549a7f8be89d02f9083927a7ea11b9a81381bbf924034d6fd8f9e4c9f`，fixture SHA-256 `93b67592da06ad59f31fb7c71ba4eb7bfe7c99b358c09294f24150e2f71cb204`，数据摘要 `383918a03160acf00efac055d78928c58305a411aa863325bf0448ec50b290ff`，合成行数：`schema_migrations=1`、`workflows=1`、`stages=1`、`candidate_groups=1`、`nodes=2`、`snapshots=1`、`operations=1`、`audit_events=1`。provenance 的 `seeded` 由实际冻结行导出，测试逐表核对与 fixture 实际行一致（含 `candidate_groups.preferred_node_id`）。
- Session 绑定：Workflow operation 意图 → 全局 `session_bindings` 预留 → 节点 provisioning 绑定 → 全局 committed → operation succeeded；对账以 Workflow 节点为权威，不自动改绑缺失 Session；新建/丢失后重建的全局库 `binding_registry_state` 初始 `complete=0`，在显式 rebuild/空根 bootstrap 前拒绝新绑定；显式 rebuild 仅接受调用方列出的授权根，未覆盖已知根或重复绑定冲突时持久化不完整并拒绝新绑定。
- Operation journal：幂等键 + 绑定目标与请求的规范化摘要信封 `{kind, workflowId, nodeId, request}`（repository 同时核对已有键 kind/workflow/node）、call marker 先持久化、revision CAS、状态机、外部调用不持 DB 锁/队列、结果先落盘、未知结果 `recovery_required` 不自动重发；并发同键同载荷只产生一个 operation/一次外部调用；按 kind evidence 对账并幂等写审计；状态转换/清理元数据/节点 health 更新与对应审计在同一 SQLite 事务内原子提交（审计失败回滚并可重试），跨库绑定 commit 后审计失败会返回错误并由对账补写；资源清理只处理证明归属的 staging 路径，原生 Session/未知文件不删除，并通过 `listRoot` 只读枚举把无归属 staging 内容报告到 `unowned`；每节点活动 operation guard 在取消 accepted 后仍保持，直到确认 `idle` 且 `writesClosed`。
- 实现中记录的两项 schema/记录细化（已同步到持久化手册、design、proposal 与 tasks）：`session_bindings` 增加 `revision` 支持 committed CAS；全局库 `001_init` 增加单行 `binding_registry_state` 持久化重建完整性状态（新全局库初始 `complete=0`，需显式 rebuild/bootstrap），避免重启后丢失“拒绝新绑定”的依据。
- 边界：P1 的 `NodeStagingFilePort` 只是最小归属/清理适配（拒绝绝对路径、遍历、冒号、符号链接；目录非递归且拒绝额外内容），**不是**完整 SafeFileStore；文件路径/ACL/junction/硬链接等安全由 `foundation-safe-files` 实现。

## 本地执行记录

以下命令均在仓库根目录 `D:\Codes\RuixeWolf\dsh-decision-flow-canvas` 执行；本地 Node 为 `v26.8.2`、SQLite `3.53.4`。

| 命令                                  | 退出状态 | 实际结果摘要                                                                                                                                                                                                    |
| ------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install --frozen-lockfile`      | 0        | 锁文件最新（`resolution step is skipped`），仅根产品包；`pnpm-workspace.yaml` 与锁文件 settings 一致                                                                                                            |
| `pnpm run check`                      | 0        | `tsc --noEmit` 与 `eslint .` 通过；**30 个测试文件通过、192 个测试通过**（无跳过）                                                                                                                              |
| `pnpm run test:coverage`              | 0        | 30 个测试文件、192 个测试全部通过；v8 覆盖率 statements `88.12%`、branches `80.03%`、functions `97.44%`、lines `91.74%`（阈值 85/80/85/85 全部通过）                                                            |
| `pnpm run build`                      | 0        | `tsc -p tsconfig.build.json` + `node scripts/copy-migrations.mjs`；`dist/` 含 ESM、`.d.ts`、source map、i18n JSON 与迁移 SQL                                                                                    |
| `node -e "import('./dist/index.js')"` | 0        | 库入口加载成功，导出项见最终记录                                                                                                                                                                                |
| `pnpm run rehearse:persistence`       | 0        | 按 [PERSISTENCE.md](PERSISTENCE.md) 演练：v1→v2 备份校验（v1、integrity ok、nodes=2、SHA-256 校验）、备份复制恢复只读验证、当前版本重开 no-op 且不新增备份、损坏库字节不变且 WAL/SHM/备份哨兵保留、缺失库不创建 |

### 最终执行记录

2026-12-29 15:40（Asia/Shanghai）在第二轮验证 WARNING 修复与文档定稿后复跑核对：

- `pnpm install --frozen-lockfile`：退出 0；`Lockfile is up to date, resolution step is skipped`；`autoInstallPeers: false` 与锁文件 settings 一致。
- `pnpm run check`：退出 0；typecheck、lint 无错误；`Test Files 30 passed (30)`、`Tests 192 passed (192)`；`migrations.test.ts` 与双进程测试含显式超时（故障注入组合在本地 Vitest 执行中约需 28–30s，见“未执行/未验证项”）。
- `pnpm run test:coverage`：退出 0；30 个测试文件、192 个测试全部通过；v8：statements `88.12%`、branches `80.03%`、functions `97.44%`、lines `91.74%`，满足配置阈值（statements/functions/lines 85%、branches 80%）。
- `pnpm run build`：退出 0；生成 `dist/index.js`/声明/source map 与复制 `dist/shared/i18n/{zh-CN,en}.json`、`dist/infrastructure/db/migrations/**/*.sql`。
- `node -e "import('./dist/index.js')"`：退出 0；库入口加载成功，导出 268 项。
- `pnpm run rehearse:persistence`：退出 0；`ok: true`；v1→v2 备份校验通过（`backupIntegrity=true`、`backupVersion=1`、`backupNodes=2`）、恢复副本校验通过（`integrityOk=true`、`userVersion=1`、`nodes=2`）、当前版本重开 `migrated=false` 且 `backupCount=1`、损坏库 `DATABASE_CORRUPT(integrity_check_failed)` 且字节/哨兵文件保留、缺失库 `DATABASE_MISSING` 且未创建文件。
- 未执行：GitHub Actions 远端矩阵、本地 Node `24.22.3`、真实 DSH Desktop 实机插件/会话/Fork/SQLite Host 内复跑；见下节。

### 备份演练摘要（临时目录，固定时钟）

- 升级：`previousVersion=1`、`version=2`、`migrated=true`；生成唯一 `workflow-v1-to-v2-20261229T031928910Z-*.sqlite` 与 `.sqlite.json`；`verified=true`、`backupIntegrity=true`、`backupVersion=1`、`backupNodes=2`；备份 SHA-256 `98bcf268657870925e58445285c9bf95e0a3c9e4256e1dda92aea25ee1899f23`（固定时钟与合成 fixture）。
- 恢复副本：复制备份到独立 `restored/workflow.sqlite` 只读打开，`integrityOk=true`、`userVersion=1`、`nodes=2`。
- 当前版本重开：`migrated=false`、`backup=null`、备份数仍为 1。
- 损坏/缺失：损坏页触发 `DATABASE_CORRUPT`（`integrity_check_failed`），数据库字节未变，原库/哨兵 WAL/SHM/备份文件均在；缺失 existing-only 触发 `DATABASE_MISSING` 且未创建数据库文件。

## 验收追踪

| 验收/任务              | 覆盖类型                    | 实际测试/操作                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | 边界与结果                                                                                   |
| ---------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| T1-03 / AT-03 I        | SQLite 集成                 | `tests/integration/db/connection-schema.test.ts`（路径/PRAGMA/FK/回滚/busy/不可变关系/复制上下文/首选成员与 revision/部分唯一 Session/追加写/JSON 校验）；`global-index.test.ts`（root/path 唯一、缓存刷新不改 Workflow 权威数据、revision CAS）；`tests/integration/recovery/session-bindings.test.ts`（跨 Workflow 重复绑定拒绝、节点/全局状态与 revision、全局丢失/重建前拒绝新绑定、显式 rebuild/bootstrap 与冲突）                                                                                                                                             | 通过；使用临时文件库和合成数据                                                               |
| T1-04 / AT-14          | SQLite 集成                 | `tests/integration/db/migrations.test.ts`（真实冻结 v1 fixture 复制升级、备份与 provenance/实际行逐表核对、空库/顺序 0→2、当前版本 no-op、只开 A 不改 B、未来版本/校验和/账本/应用标识/损坏/缺失/空文件、WAL 已提交数据备份）；`tests/integration/db/migration-process.test.ts`（双 OS 进程同时打开同一 v1 库，恰一个迁移者和一个备份）；`cas-process.test.ts`（双 OS 进程同 revision 更新同一 node，仅一个提交成功、另一个 `CONFLICT_REVISION`，无部分写入且重试成功）；`rehearse-persistence-recovery.mjs`                                                        | 通过；不声明真实 Desktop 或 Node 24.22.3 结果                                                |
| T1-04 / AT-15          | 故障注入（测试侧包装）      | `migrations.test.ts`：备份前失败不迁移、真实 `backup()` 中途失败保留部分备份与失败 sidecar、备份校验失败写失败 sidecar 并保留诊断备份、DDL 中途失败（部分 002 对象已执行后注入）回滚、迁移后校验失败回滚、COMMIT 前失败回滚、COMMIT 后未知结果显式 `unknown_outcome` 且库保持一致完整                                                                                                                                                                                                                                                                               | 通过；故障由测试包装 backup/connection 注入（`OnlineBackupPort` 可注入），生产代码无故障开关 |
| T1-06 / AT-15、AT-17 I | SQLite + fake 宿主/临时文件 | `tests/integration/recovery/operations.test.ts`：幂等同键同载荷/不同载荷、规范化信封摘要绑定 kind/workflow/node、revision CAS、状态机、并发同键仅一行 operation 且外部调用一次、同节点活动冲突、执行期间短事务可提交、结果先落盘、确认失败不成功、未知/异常 `recovery_required`、按 kind evidence 对账（performed/not_performed/unknown、重复运行幂等且不重复审计、审计写入失败回滚状态并可重试）、资源所有权与清理保护（无归属 staging 项报告到 `unowned`）、节点 guard/取消 accepted 后仍受阻、idle+writesClosed 后释放；`cas-process.test.ts` 覆盖双进程聚合 CAS | 通过；Host 使用 fake，文件端口仅临时 staging 最小适配，不等同真实 DSH/Session/Fork           |
| T1-08 数据库/CI 收尾   | 静态/单元/集成              | 错误目录 31 码与双语目录、架构边界允许 `home-paths` 仅路径模块、依赖/锁文件/第三方清单、build 复制迁移、CI 脚本定义；`pnpm install --frozen-lockfile`、`check`、`test:coverage`、`build`                                                                                                                                                                                                                                                                                                                                                                            | 本地通过；远端 CI 未执行                                                                     |

## 未执行/未验证项与已知残余

- **真实 DSH Desktop 实机未执行**：本变更不加载插件、不创建真实 Session/Fork、不调用真实 HostAdapter 或原生写入；`fake` 结果不提升任何 CAP 能力声明。Host 内 SQLite 3.54.1 只有 P0 既有探针证据，产品 schema/迁移尚未在 Host 内重跑。
- **远端 CI 与 Node 24.22.3 未验证**：本机只有 Node `v26.8.2`；目标矩阵（Windows/Ubuntu × 24.22.3/26.x）需由实际 Actions 结果证明。
- **完整文件安全未实现**：SafeFileStore、路径规范化/ACL/junction/硬链接/保留名/大小写/ADS 全面拒绝与真实 staging 故障注入属于 `foundation-safe-files`；P1 清理适配只处理测试临时 staging，不应当作生产文件隔离。
- **原生结果对账为注入端口**：`OperationRecoveryHandler`/evidence 在 P1 由测试 fake 提供，尚未接真实宿主历史或工具调用；没有证据时不自动重发/重建。
- **全局绑定重建限制**：没有调用方给出的全部已知 Workflow 根清单时无法证明全局唯一；新建或丢失后重建的全局库初始不完整，显式 rebuild/空根 bootstrap 前以及登记表不完整时拒绝新绑定，这是 P1 明示限制，不是自动扫描回退。
- **迁移恢复为人工流程**：恢复需用户确认把备份复制到独立文件并验证，不自动覆盖活动库；COMMIT 结果未知时报告 `MIGRATION_FAILED(unknown_outcome)`，需要重新打开核对 `user_version`/账本/`integrity_check`。
- **大库性能/分页未测**：P1 repository 提供列表读取用于测试和后续服务，未做 200+ 节点或大快照性能基线，也未做分页/流式读取。
- **迁移冻结边界**：`001_core` 已被冻结 fixture 引用；`002_integrity` 已随 P1 发布账本校验和写入数据库，后续 schema 变化只能追加 `003+`，不得修改 001/002，否则现有库会触发 `MIGRATION_CHECKSUM_MISMATCH`。
- **备份/操作测试的 Windows 文件锁与 Vitest 现象**：双进程测试使用 TypeScript API 把真实源码临时转译到系统临时目录后，以独立 Node 子进程运行 `tests/workers/migration-worker.mjs` 与 `cas-worker.mjs`，不依赖嵌套 Vitest；`migrations.test.ts` 的故障注入组合在本地 Vitest 执行中观察到约 28–30s 耗时并设置了显式超时；未定位到生产逻辑错误，也未在无 Vitest 环境独立复现该耗时，不作已证实根因声明；真实文件占用/磁盘耗尽/长路径未作为产品测试矩阵执行（由 `foundation-safe-files`/后续阶段覆盖）。

## 备份位置与操作手册

- 全局备份：`<DSH_HOME>/data/dsh-decision-flow-canvas/backups/`；Workflow 备份：`<显式授权 workflow-root>/backups/`。不自动删除备份；备份文件为唯一命名的 `.sqlite` 与 `.sqlite.json` sidecar，sidecar 记录来源文件名、版本、时间、SHA-256、完整性结果与旧账本。
- 运维、迁移顺序、失败诊断、恢复演练和绑定/operation 边界见 [PERSISTENCE.md](PERSISTENCE.md)；构造与 schema 的变更记录需在归档前同步到 OpenSpec design/specs。
- 证据生成脚本：[generate-workflow-v1-fixture.mjs](../../scripts/generate-workflow-v1-fixture.mjs)；恢复演练脚本：[rehearse-persistence-recovery.mjs](../../scripts/rehearse-persistence-recovery.mjs)。所有演练使用临时目录，不触碰 `probes/runtime/`、宿主或真实用户数据。
