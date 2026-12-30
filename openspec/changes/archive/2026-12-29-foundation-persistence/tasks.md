# Tasks

## 1. SQLite 基础、Schema 与 Repository

- [x] 1.1 将 `@deepseek-ai/dsh-home-paths@0.4.0-rc.1` 加入产品依赖并实现数据库路径服务：解析 `<DSH_HOME>/data/dsh-decision-flow-canvas/`、`global.sqlite` 与 `backups/`，Workflow 根由调用方显式传入；验证显式路径优先于 `DSH_HOME`、空白 `DSH_HOME` 回退、临时目录测试不触碰真实用户目录，且包版本与锁文件一致（T1-03/Q6）。
- [x] 1.2 实现 SQLite 连接工厂：正确设置并校验 `application_id`、`user_version`、`foreign_keys=ON`、`busy_timeout`、文件库 WAL，提供进程内单写队列、短事务 `BEGIN IMMEDIATE`/回滚与 `SQLITE_BUSY/LOCKED` 到 `PERSISTENCE_BUSY` 的映射；集成测试验证 PRAGMA 生效、FK 拒绝、回滚无部分写入、并发 busy 为可重试错误（T1-03/Q8）。
- [x] 1.3 实现全局库 `001_init` 迁移与全局 repository：`schema_migrations`、`workflow_index`、`session_bindings`；验证新库初始化、`root_path`/`path_key` 唯一、缓存字段可更新且不覆盖 Workflow 权威数据（T1-03）。
- [x] 1.4 实现 Workflow 库 `001_core` 与 `002_integrity` 迁移和校验：复合 lineage 外键、自引用/跨 Workflow 拒绝、不可变字段触发器、复制上下文触发器、候选组首选成员与组 revision、部分唯一 Session 索引、快照/审计追加写触发器与查询索引；添加直接 SQL 约束测试逐项验证并确认 001 冻结后 002 只追加完整性对象（T1-03/T1-04）。
- [x] 1.5 实现 Workflow repository 层（workflows、stages、candidate_groups、nodes、snapshots、audit_events）：领域/DTO 映射、JSON 列 Zod 校验、revision CAS、候选组首选 CAS、快照/审计只追加接口；验证过期 revision 不写入、非成员首选被拒、同组首选竞争仅一个成功、复制关系约束与事务回滚正确（T1-03/AT-03 I/AT-17 I）。
- [x] 1.6 在 `docs/development/PERSISTENCE.md` 记录存储拓扑、P1 表/列与约束、错误码、后续 schema 扩展边界；验证文档中表名/路径/命令与实际代码/测试一致（T1-03）。

## 2. 迁移、备份与失败恢复

- [x] 2.1 实现不可变迁移清单与校验和（global 001；Workflow 001、002），校验 `schema_migrations` 与 `PRAGMA user_version` 一致、未知应用标识、错误 DB 类型、校验和不符、未来版本和账本不一致并返回稳定错误；验证非法/未来库在所有分支都未被修改，且正常库可读打开（T1-04/AT-14）。
- [x] 2.2 实现迁移前在线备份服务：取得写锁后另开只读连接备份到 `backups/` 唯一文件，写 sidecar 元数据并验证备份 `integrity_check`、旧 `user_version`/账本及 SHA-256；验证备份源连接与写连接分离、WAL 已提交数据包含在备份中、备份失败不执行迁移（T1-04）。
- [x] 2.3 实现按需迁移器：新库单事务顺序初始化，已有库写锁内重读版本后备份、逐项迁移、校验 `foreign_key_check`/`integrity_check` 再提交，当前版本 no-op，未来版本拒写；集成测试覆盖旧库升级、当前库再次打开、空库 0→2、单目标 Workflow 升级且另一 Workflow 文件字节不变（T1-04/AT-14）。
- [x] 2.4 用 `001_core` 生成并冻结真实 v1 Workflow fixture（合成 workflow/stage/group/node/native session/snapshot/operation/audit 行与账本），记录生成脚本、001 校验和、数据摘要和文件 SHA-256；验证 fixture 可复制后被 002 升级、所有 v1 行保留、副本升级不修改仓库 fixture（T1-04/AT-14）。
- [x] 2.5 实现测试侧故障注入并验证备份前/备份中/备份验证、DDL 前/中、迁移后校验、COMMIT 前后的失败：原库保持旧版本或明确恢复状态、不生成空替换库、备份保留、错误码稳定、无部分 schema 提交（T1-04/AT-15）。
- [x] 2.6 添加多连接、双进程同开 v1 库、迁移锁超时/并发竞争测试；验证恰一个迁移者执行备份与升级、另一个等待后重读并成功打开或收到可重试错误、迁移只执行一次（T1-04/AT-15）。
- [x] 2.7 为缺失/不可读的已知 Workflow 库、`integrity_check` 失败、空文件与 existing-only 打开添加集成测试；验证不重建空库、不删除 WAL/SHM/备份、写操作被 `DATABASE_MISSING`/`DATABASE_CORRUPT` 或恢复错误阻止、仅授权根可访问（T1-04/AT-14）。
- [x] 2.8 在 `docs/development/PERSISTENCE.md` 补充迁移执行顺序、备份命名/位置/保留策略、恢复步骤、锁超时和失败诊断；按文档用临时库实际演练备份与失败恢复并验证可复现（T1-04）。

## 3. 跨 Workflow Session 绑定协调

- [x] 3.1 实现全局 `session_bindings` repository 与绑定协调服务：先在 Workflow operation 记录意图，再全局唯一预留，再更新 Workflow 节点，最后标记 committed；验证跨 Workflow 重复 native Session 以 `NATIVE_SESSION_ALREADY_BOUND` 拒绝、同节点重复绑定冲突、同一 Workflow 节点唯一、reserved/committed 状态与 revision 正确（T1-03/AT-03 I）。
- [x] 3.2 实现绑定中断的对账：覆盖全局预留后崩溃、节点绑定后全局未提交、节点未绑定但预留存在、缺失原生 Session 等夹具；验证以 Workflow 节点绑定为权威补记/报告冲突、不自动改绑缺失 Session、恢复动作写审计且重复执行幂等（T1-03/T1-06/AT-15）。
- [x] 3.3 实现全局索引 locator 与 `session_bindings` 的显式 rebuild 流程（输入仅限调用方列出的已授权 Workflow 根）；验证重建列出重复绑定冲突、未完成/未覆盖全部根时拒绝新绑定并返回 `BINDING_REGISTRY_INCOMPLETE`、正常重建后唯一性恢复，且全局库丢失不阻止读取 Workflow 业务数据（T1-03/T1-04）。
- [x] 3.4 在 `docs/development/PERSISTENCE.md` 记录跨库绑定步骤、状态与失败恢复、全局索引重建/备份恢复限制；验证文档场景与集成测试用例对应（T1-03）。

## 4. Operation Journal、CAS 与恢复/对账

- [x] 4.1 实现 operation repository 与状态机：`pending → in_progress → succeeded/failed/recovery_required`、revision CAS、canonical 请求摘要、`idempotency_key` 唯一与结果读取；验证相同键同载荷不重复副作用并返回原状态、不同载荷返回 `OPERATION_IDEMPOTENCY_CONFLICT`、并发同键仅一个操作、过期 revision 不转换状态（T1-06/AT-17 I）。
- [x] 4.2 实现带注入端口的持久操作执行器：外部调用前持久化意图与匹配标识，调用期间不持有 DB 写事务/锁，返回后先持久化结果再继续；用阻塞的 fake 验证等待期间另一短事务可提交、结果落盘先于下一步、确认失败不写成功（T1-06）。
- [x] 4.3 实现恢复/对账服务及 evidence 端口：扫描非终态 operation，按 kind 处理；未知宿主结果保存 `RECOVERY_REQUIRED`/等待用户确认，不自动重发/重建；fake evidence 覆盖已执行、未执行、无法判断；验证已确认步骤不重做、证据存在时不重发、重复运行幂等（T1-06/AT-15）。
- [x] 4.4 实现 operation 资源所有权与清理：`owned_resources_json` 记录测试使用的临时 staging 引用，恢复前验证资源位于授权 staging 根且归属匹配；验证仅清理本 operation 可证明拥有的资源、未知/外部/用户文件与原生 Session 永不删除、清理动作写审计（T1-06/AT-15）。
- [x] 4.5 实现并测试每节点活动 operation guard：同一节点已有活动 operation 时拒绝新的冲突写操作（`NODE_BUSY`），宿主 accepted cancellation 在收到 idle/写关闭确认前不得释放该 guard；验证并发 copy 风格操作仅一个进入活动态、取消 accepted 后仍受阻、确认 idle 后释放（T1-06/AT-17 I）。
- [x] 4.6 在 `docs/development/PERSISTENCE.md` 补充 operation journal 字段/状态、幂等键规则、恢复/对账操作、审计与清理边界；验证文档错误码与对应集成测试名称一致（T1-06）。

## 5. 集成验证与交付记录

- [x] 5.1 在更新的测试夹具上运行完整迁移/备份/绑定/恢复套件（T1-03/04/06/08）：记录实际 Node、OS、SQLite 版本和命令输出摘要；至少验证空库、v1 fixture、顺序升级、未来版本拒写、并发迁移/写、故障注入、绑定竞争、幂等/未知结果对账；未运行的 CI/Desktop 项明确标未验证（AT-03/AT-14/AT-15/AT-17）。
- [x] 5.2 更新 P1/OpenSpec 交接记录：列出测试用例到 AT-14/15/17 的映射、已知残余、备份位置与操作手册入口；验证交接中没有将 fake 测试写成真实 DSH 实机证据，且不触碰 `probes/runtime/`、宿主或真实用户数据（T1-08）。

## Workflow follow-up

- 本变更必须在 `foundation-domain-contracts` 实现并归档后开始 Apply；先审阅新错误码/能力变更是否已被前一变更接纳。
- 测试通过并向用户展示证据后再归档；归档后进入 `foundation-safe-files`，复用本变更的迁移、journal、CAS 与恢复接口。
- 若迁移/备份实现需要改变本设计中的锁顺序、schema 范围或数据根，先更新本变更并征得用户确认，不静默更改已接受决策。

## 实现记录与范围内的细化（2026-12-29）

- 全局 `001_init` 在原有三张表外增加单行 `binding_registry_state` 持久化显式 rebuild 的完整性状态（新全局库初始 `complete=0`，必须显式 rebuild 或空授权根 bootstrap 后才允许绑定），并为 `session_bindings` 增加 `revision` 支持 reserved→committed CAS；两项均为落实本变更 D5/task 3.1/3.3 所需的持久化细化，已同步到 design.md、PERSISTENCE.md 与 P1-PERSISTENCE-REPORT.md，不改变 Q-001～Q-023 或数据根/锁顺序。
- 因 `@deepseek-ai/dsh-home-paths@0.4.0-rc.1` 声明未使用的 Cordis peer，`pnpm-workspace.yaml`/锁文件设置 `autoInstallPeers: false`，并把 Vitest 所需 Vite 显式固定为 devDependency；源码只允许 `paths.ts` 导入该 home-paths 库，不安装或导入 Cordis。
- P1 的 `NodeStagingFilePort` 仅为最小归属/清理适配（非完整 SafeFileStore），清理仅针对 `failed`/`recovery_required` operation 的可证明 staging 引用；完整路径安全与真实 staging 故障注入仍由 `foundation-safe-files` 负责。
- 任务中的所有测试/演练已实际执行；本地环境、覆盖率、备份演练结果与未验证的 Desktop/Node 24.22.3/远端 CI 项见 `docs/development/P1-PERSISTENCE-REPORT.md`。
- 第二轮验证收口：request_digest 使用 `{kind, workflowId, nodeId, request}` 规范化信封并由 repository 同时核对目标；operation 转换、资源清理元数据更新、节点 health 更新与对应审计在同一 SQLite 事务原子提交，绑定协调器/对账器检查审计结果并支持幂等补写；故障注入覆盖真实 `backup()` 中途失败与部分 002 DDL 后失败回滚，相关测试与报告已同步。
