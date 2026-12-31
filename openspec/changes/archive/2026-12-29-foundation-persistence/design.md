# Design

## Context

动机和范围见 [proposal.md](proposal.md)，规范见 [persistence-migration](specs/persistence-migration/spec.md) 与 [durable-operations](specs/durable-operations/spec.md)。本变更依赖 `foundation-domain-contracts` 的类型、错误码和 fake 适配器；在该变更归档前不开始实现。

约束与事实：

- 目标宿主为 DSH Desktop `0.4.0-rc.1`（Windows x64）。P0 已在真实 Host 进程中验证 `node:sqlite` 3.54.1：外键、`busy_timeout=5000`、WAL、提交/回滚、在线 `backup()`、关闭重开和冷重启读取。P0 未证明产品 schema 或 LTS 承诺；产品仍只使用宿主内置驱动。本机实现/测试运行时为 Node 26.8.2、SQLite 3.53.4，不等于 Host 版本。
- P0 探针的在线备份发生在 `BEGIN IMMEDIATE` 之前。因此不能假设“同一连接在打开的写事务内调用 backup”已受验证，需要按设计中的锁/备份顺序处理。
- 用户已确认 Q2 增量 schema、Q3 全局 `session_bindings`、Q4 真实两段迁移与冻结 v1 fixture、Q6 官方 `@deepseek-ai/dsh-home-paths` 数据根、Q8 单写队列与跨进程 SQLite 锁。
- 数据根来自官方 `@deepseek-ai/dsh-home-paths@0.4.0-rc.1`：它优先采用显式配置，其次非空 `$DSH_HOME`，否则 `~/.dsh`；`data` 类别用于用户工作数据。该包是 MIT 的纯 Node 库，已在当前宿主安装中核对。产品作为直接依赖使用，不在 P1 把它塞进宿主插件；其 Cordis 只是未使用的 peer 声明，本仓库设置 `autoInstallPeers: false` 并显式固定 Vite devDependency，确保不安装/导入 Cordis。
- 外部资料：[Node.js v24 `node:sqlite`](https://nodejs.org/docs/latest-v24.x/api/sqlite.html)、[SQLite Write-Ahead Logging](https://sqlite.org/wal.html)、[SQLite Online Backup API](https://sqlite.org/backup.html) 与 [sqlite3_backup API](https://sqlite.org/c3ref/backup_finish.html)。

## Goals / Non-Goals

**Goals:**

- 建立可验证的全局索引/Workflow 数据库职责、P1 最小 schema、不可变关系与只追加历史记录。
- 提供按需迁移、校验和、在线备份、写锁迁移、未来版本拒写、失败恢复和真实 v1 fixture。
- 提供跨工作流原生 Session 绑定协调、幂等 operation journal、revision CAS、启动恢复/对账及审计。
- 用临时数据库/目录、真实文件数据库、多进程和故障注入测试证明上述行为；P1 不替换真实 Desktop 证据。

**Non-Goals:**

- 不实现插件、Remote API、真实 DSH Session/Fork/工具作用域或插件打包。
- 不实现 Workflow/Node 的完整业务服务，不实现 P3 的 decisions、P4 的 manifests/handoffs/runs/gates、P6 的 templates/releases/lifecycle。
- 不实现 SafeFileStore 或真实文件 staging；journal 对文件只定义资源引用和所有权边界，真实文件系统实现留给 `foundation-safe-files`。
- 不清理用户数据、不自动删除 Session/文件/备份，不对已存在的 P0 探针数据库做产品迁移。

## Decisions

### D1. 存储拓扑与路径

- 全局数据根由 `dsh-home-paths` 的 `resolveDshHome` / `dshPath` 计算：`<DSH_HOME>/data/dsh-decision-flow-canvas/`。全局文件为 `global.sqlite`，其备份在 `backups/`。路径解析与创建目录只发生在基础设施边界；领域层不见绝对路径。
- 每个 Workflow 根由上层服务显式授权/传入，P1 不自行把 Workspace 目录当作 Workflow 根，也不扫描目录猜测 Workflow。Workflow 根下使用 `workflow.sqlite` 与 `backups/`；后续 `foundation-safe-files` 将接管整个根的受控写入与目录布局。
- `workflow_index` 仅保存定位与可重建缓存：`workflow_id`、`workspace_id`、`root_path`、`path_key`（规范/大小写处理后的唯一键）、`label_cache`、`lifecycle_cache`、`last_opened_at`、`updated_at`。它是定位索引，不是 Workflow 标题、状态或归属的权威；缓存更新失败不回滚业务库。
- `global.sqlite` 使用独立的 `application_id` 与 `user_version`，Workflow 库使用另一 `application_id`；打开时若应用标识不符、数据库缺失或用错类型，拒绝按产品库处理，避免把其他 SQLite 文件当产品库迁移。

### D2. P1 schema 与完整性

**全局库（`001_init`）**：`schema_migrations`、`workflow_index`、`session_bindings`。

- `schema_migrations(version INTEGER PRIMARY KEY, name TEXT NOT NULL, checksum TEXT NOT NULL, applied_at TEXT NOT NULL)`。
- `session_bindings(native_session_id TEXT PRIMARY KEY, workflow_id TEXT NOT NULL, node_id TEXT NOT NULL, operation_id TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('reserved','committed')), revision INTEGER NOT NULL CHECK(revision >= 0), created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(workflow_id, node_id))`。全局表没有指向各 Workflow 库的外键，因此由 operation/journal 协调；`revision` 为 reserved→committed 提供 CAS（实现中补充的字段）。
- `binding_registry_state(id INTEGER PRIMARY KEY CHECK(id=1), complete INTEGER NOT NULL CHECK(complete IN (0,1)), missing_roots INTEGER NOT NULL DEFAULT 0 CHECK(missing_roots>=0), updated_at TEXT NOT NULL)`。持久化“登记表是否已覆盖全部已知授权根且无冲突”的状态；新建全局库初始 `complete=0`，必须经显式 rebuild（全新安装可用空授权根 bootstrap）将状态置为完整后才允许新绑定，因此全局库丢失/重建后不会在 rebuild 前放行新绑定，重启后也保持不完整拒绝状态。这是为落实 D5 显式 rebuild/incomplete 要求补充的全局表。

**Workflow 库（`001_core` + `002_integrity`）**：`schema_migrations`、`workflows`、`stages`、`candidate_groups`、`nodes`、`snapshots`、`operations`、`audit_events`。

| 表                 | P1 关键内容                                                                                                                                                                                                                                                |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workflows`        | id、workspace_id、title、description、template_snapshot_json、implementation_mode、acceptance_mode、lifecycle、archived_at、revision、时间戳                                                                                                               |
| `stages`           | id、workflow_id、name、order_index、goal、suggested_task、constraints_json                                                                                                                                                                                 |
| `candidate_groups` | id、workflow_id、parent_node_id、stage_id、task_title、preferred_node_id、**revision**、时间戳                                                                                                                                                             |
| `nodes`            | id、workflow_id、group_id、stage_id、parent_node_id、source_node_id、native_session_id（可空）、native_fork_ref_json、title、goal、constraints_json、copy_mode、phase、health、archived_at、revision、resume_phase、failed_from、实施/验收覆盖模式、时间戳 |
| `snapshots`        | id、node_id、type、node_revision、payload_json、hash、created_at；manifest/handoff/native checkpoint 等引用在对应实体存在后由新迁移加入                                                                                                                    |
| `operations`       | id、idempotency_key UNIQUE、kind、workflow_id、node_id、state、revision、request_digest、payload_json（封装 `{request, callMarker}`）、result_json、owned_resources_json、native_ref、last_error_code、last_error_json、时间戳                             |
| `audit_events`     | id、workflow_id、node_id、operation_id、actor、action、before_ref、after_ref、details_json、timestamp                                                                                                                                                      |

所有业务主键为应用生成 UUID TEXT；时间为 UTC ISO-8601 TEXT；JSON 经应用 schema 校验后写入 TEXT（不依赖 SQLite JSON 扩展做业务校验）。`001_core` 建表、主键、普通外键、基本 CHECK 与常用查询索引；`002_integrity` 增加完整性与不可变触发器、必要的复合/部分唯一索引；不得在 001 已冻结后修改它。没有 decision/批次、manifest/handoff、release、template 表，这些留待后续迁移。

**约束设计：**

- 同 Workflow 的 lineage：`nodes` 用复合外键 `(workflow_id, parent_node_id)`、`(workflow_id, source_node_id)` 指向 `(workflow_id, id)` 并拒绝自身；`UNIQUE(workflow_id, id)` 支撑复合外键。`parent_node_id`/`source_node_id` 只在插入时写入，`002_integrity` 触发器拒绝后续修改。因为新节点只能引用已存在节点且关系不可变，结构上排除环；应用层另做显式无环校验以便返回领域错误。
- 复制一致性：`BEFORE INSERT` 触发器要求当 `source_node_id` 非空时，source 的 `parent_node_id`、`group_id`、`stage_id` 与 NEW 相同（同 Workflow 由外键保证）。
- 候选组：`preferred_node_id` 不设跨表 hard FK 以避开 group↔node 循环；插入/更新 group 的触发器检查 preferred 不为空时存在一个 `nodes.id = preferred_node_id AND group_id = group.id` 的成员；`nodes.group_id` 的更新触发器拒绝改动组。首选切换由组 revision CAS 串行化。
- 历史不可变：`snapshots` 与 `audit_events` 的 UPDATE/DELETE 触发器拒绝修改；历史表只追加。`audit_events` 保留按 node/workflow/time 查询索引。
- `operations.idempotency_key` 唯一；`nodes(native_session_id) WHERE native_session_id IS NOT NULL` 部分唯一索引。跨 Workflow 的唯一性由全局 `session_bindings` 保证。
- 外键默认 `RESTRICT`；除 P1 明确允许的不可变操作外，禁止 cascade 删除迭代历史。P1 repository 不提供删除历史业务记录的 API；安全删除属于后续阶段。

### D3. 连接、事务与写入串行化

- 使用宿主内置 `node:sqlite` 的 `DatabaseSync`（文件数据库，不用 `:memory:` 代替持久化测试）；每个可写连接显式设置 `PRAGMA foreign_keys=ON`、`PRAGMA busy_timeout=5000`，在文件库上请求 `PRAGMA journal_mode=WAL` 并确认返回 `wal`；保留 SQLite 默认同步级别，不在 P1 降低 `synchronous`。
- 每个数据库在一个进程内由一个写队列独占；事务是短同步块（`BEGIN IMMEDIATE`/`COMMIT`/`ROLLBACK`），不把异步 I/O、`backup()` 的等待或宿主调用放在事务内等待。跨进程安全由 SQLite 写锁与 `busy_timeout` 提供；遇到 `SQLITE_BUSY/LOCKED` 返回可重试的稳定错误（如 `PERSISTENCE_BUSY`），不自动重放到产生重复副作用。
- 所有聚合更新带 expected revision 并在同一写事务中 `UPDATE ... WHERE id=? AND revision=?`；受影响行数为 0 回滚并返回 `CONFLICT_REVISION`。数据库约束/触发器错误映射为稳定领域/持久化错误，原始 SQLite 文本仅作为内部 cause。
- WAL 下读写可并行，但写仍单连接；P1 不承诺多进程并行写吞吐。Host 3.54.1 的 SQLite 已高于官方修复 WAL-reset bug 的 3.51.3；代码/测试记录实际 `sqlite_version()`，未来宿主升级后复验，不在 P1 写死版本声明。

### D4. 迁移、备份与恢复

**迁移模型**

- 每个数据库维护不可变迁移列表（全局：`001_init`；Workflow：`001_core`、`002_integrity`），每项有版本、名称、SQL/步骤与 SHA-256 校验和。已发布版本不可改；未来变更只追加新版本。
- `schema_migrations` 由迁移器在新建数据库时创建；`PRAGMA user_version` 必须等于账本最大版本。已存在业务表但缺少账本、版本不一致、应用标识错误或校验和不符 → 拒绝可写打开；不猜测版本。
- 打开旧版本进入迁移；当前版本时只校验并直接打开；未来版本或未知 schema 拒绝写入，保留文件；若需要读取诊断，后续可单独提供经授权的只读路径，P1 不隐式降级。

**迁移流程**

1. 在同一 DB 的进程内写队列取得所有权；打开连接并设置连接 pragmas。
2. 读取 `application_id`、`user_version` 与账本；根据 DB 类型判断新建、当前、可升级、拒绝。
3. 新建且为空：在单个事务内按顺序执行所有迁移、写账本和 `user_version`，验证 `foreign_key_check`/`integrity_check` 后提交；无数据可备份。空文件但目标路径已存在为已知 Workflow（existing-only 模式）时不重建。
4. 可升级的已有库：在写连接上 `BEGIN IMMEDIATE` 取得写锁；在锁内重新读取版本/账本，确认仍需升级；然后另开一条**只读连接**，用 `backup()` 把该只读连接备份到 `backups/` 下的唯一目标文件。此时写连接尚未执行任何写入，所以备份看到旧 schema 的一致已提交快照，同时写锁阻止其他进程写入。
5. 关闭备份源连接，打开备份文件做只读验证：`integrity_check=ok`、`user_version`/账本为旧版本；写 sidecar JSON 元数据（来源、目标版本、时间、SHA-256、备份校验结果）。备份失败/校验失败 → 回滚写连接、返回恢复错误，不执行迁移。
6. 沿顺序执行每个中间迁移（DDL/DML 与账本插入、`user_version` 更新在同一事务）；然后执行 `PRAGMA foreign_key_check` 与 `integrity_check`。任何失败或验证失败 → ROLLBACK，保留备份并报告；不删库、不自动用备份覆盖正在使用的库。
7. COMMIT 成功才标记升级完成；关闭连接。备份不自动删除（V1 至少保留最后一份可恢复备份；实现保留所有 P1 备份以便测试/审计）。

**并发**：因为写锁在备份前已取得，另一进程同时迁移时只能在 `BEGIN IMMEDIATE` 等待；其超时返回 retryable error；获得锁后重读版本，若已是当前版本则无需备份/迁移并继续打开。实现必须用双进程 + 故障注入测试证明只有一个迁移者。

**恢复策略**：事务内 DDL 与账本更新可回滚。若 COMMIT 结果未知（如 I/O 崩溃），启动时通过 `integrity_check`、`user_version`/账本一致性判断实际状态并报告；绝不把不完整/空库当成功。若必须从备份恢复，只在用户确认后由单独恢复流程复制到新文件并验证，不自动覆盖可能包含更新数据的数据库。

**真实旧 fixture**：提交一个由迁移 `001_core` 生成、插入合成数据后冻结的 SQLite 文件（v1，含 workflow/stage/group/node/native session id/snapshot/operation/audit 行及完整账本），配套 provenance（生成脚本、001 校验和、种子内容、文件 SHA-256）。测试只复制 fixture 到临时目录再升级，不修改 fixture。测试覆盖空库、v1→v2、0→2 顺序执行、再次打开 no-op、旧行保留、未来版本和校验和篡改。

### D5. 跨 Workflow Session 绑定协议

- 绑定 native Session 通过应用服务/operation 执行，不直接由 UI 写两个数据库：
  1. 在 Workflow 库写 operation（预期绑定 node/native id，记录请求摘要与 call marker）并提交；
  2. 在全局库事务中插入 `session_bindings`（state=`reserved`、revision=0，唯一键）；冲突立即以 `NATIVE_SESSION_ALREADY_BOUND` 拒绝，不回写 Workflow 库；
  3. 在 Workflow 库短事务中写入 `nodes.native_session_id` 与操作结果，提交；
  4. 在全局库以 revision CAS 把绑定标为 `committed`（revision+1）并关联 operation；失败则保持 reserved、workflow operation 置 `recovery_required` 供对账。
- 恢复时，Workflow DB 的节点绑定是权威：若节点已有同一 native id，则补记全局 binding 为 committed（若同一 id 已被另一 workflow/node 占用则报告冲突，不自动改绑），并将匹配且仍为非终态的绑定 operation 补记 succeeded；若节点未绑定，保留/确认 reserved 并交由操作恢复或用户确认。缺失的原生 Session 标记节点 health=`native_missing`，保留原 ID 与全局预留、不自动改绑或分配。
- 全局索引丢失或损坏：可读取仍有授权根的 Workflow 库并重建 `workflow_index` locator；`session_bindings` 需要显式 rebuild，仅接受调用方列出的授权根并报告跨根重复 native id 冲突；新建或重新创建的全库初始不完整，已知根未被授权根完全覆盖、或存在重复冲突时，`binding_registry_state` 持久化为不完整并拒绝新绑定返回 `BINDING_REGISTRY_INCOMPLETE`（重启后仍保持）。正常重建事务替换 `session_bindings`（state=`committed`，重建 operation 标记使用零 UUID 哨兵）并更新 locator。全新安装由调用方以空授权根显式 bootstrap `complete=1` 后启用绑定。P1 不声称能在没有全部 Workflow 根清单时证明全局唯一。
- 新错误码（持久化层）：`PERSISTENCE_BUSY`、`OPERATION_IDEMPOTENCY_CONFLICT`、`OPERATION_STATE_INVALID`、`RECOVERY_REQUIRED`、`SCHEMA_VERSION_UNSUPPORTED`、`MIGRATION_FAILED`、`MIGRATION_CHECKSUM_MISMATCH`、`MIGRATION_LOCK_TIMEOUT`、`DATABASE_MISSING`、`DATABASE_CORRUPT`、`NATIVE_SESSION_ALREADY_BOUND`、`BINDING_REGISTRY_INCOMPLETE`。新增码加入 `platform-contracts` 的共享目录与 zh-CN/en 条目，不复用含义不同的旧码。

### D6. Operation journal 与对账

- `operations` 字段由 D2 给出；`idempotency_key` 唯一，`request_digest` 为绑定目标与请求的规范化 JSON 信封 `{kind, workflowId, nodeId, request}` 的 SHA-256，repository 同时核对已有键的 kind/workflow/node。相同键 + 相同目标/摘要 → 返回已存 `state/result_json`，不调用外部步骤；相同键 + 不同摘要/目标 → `OPERATION_IDEMPOTENCY_CONFLICT`。首次创建和后续状态更新都带 revision CAS。
- 通用状态：`pending`（意图已存） → `in_progress`（已开始/可能已发出） → `succeeded | failed | recovery_required`；`failed` 只表示已确认无副作用的终态失败；`recovery_required` 用于未知结果，可经对账变为 `succeeded`/`failed`/`pending`（仅在证据证明未执行后），绝不自动重发原动作。状态转换与 revision 在领域/数据库层校验。
- 执行协议：写操作意图（pending）并提交 → 短事务 CAS 到 in_progress 并写入 call marker/已尝试标志 → 在无 DB 事务/无写锁持有时调用宿主或文件端口 → 返回后写结果（成功/已知失败）或 recovery_required → 需要下一步时在下一短事务中记录并再次持久化意图。外部调用的稳定关联标识（requestId/marker）在调用前保存，供后续查证。
- 端口注入：`Clock`、`IdGenerator`、`HostAdapter`、`OperationFilePort`（仅资源引用/所有权和后续 staging 集成接口）均可替换；P1 测试提供 fake/故障注入版本。生产代码不包含“故障开关”；故障在测试侧通过包装真实实现或 fake 注入。
- 恢复器按注册的 operation kind 处理非终态记录；`reconcile` 先检查本地/外部证据（例如 fake host 以 requestId 返回 evidence），证据证明已执行 → 写 succeeded 而不重发；证明未执行且动作安全 → 可回到可重试起点（是否重试由后续业务操作显式决定，不由恢复器自动重发）；无法判断 → 保持 recovery_required/等待确认。完成步骤不重复。
- 资源所有权：`owned_resources_json` 只存由服务生成、已校验属于当前 operation 的资源引用（P1 测试用临时 staging 路径）；清理仅在 operation 为 `failed`/`recovery_required` 时进行，清理前重新验证引用仍在授权 staging 根、归属标记匹配、类型一致且目录无额外内容。清理器通过只读 `listRoot` 枚举受授权 staging 根，把没有该 operation 归属记录的直接子项列入报告 `unowned` 供复核；未记录或无法证明的资源以及原生 Session 一律保留并报告。清理成功后移除记录中的已清理引用并写 append-only `audit_events`；P1 `NodeStagingFilePort` 只是最小归属/清理适配，完整路径安全留给 `foundation-safe-files`。
- 恢复是幂等的；同一 operation 重复扫描不会重复副作用或重复终态审计（每次实际状态变化才追加，或使用唯一恢复事件键）。
- 对账/清理的状态变更与对应 audit 追加在各自 Workflow SQLite 短事务内原子提交（`transitionWithAudit`、`updateOwnedResourcesWithAudit`、`updateNodeWithAudit`）；审计写入失败回滚状态并返回错误。跨库的全局 binding commit 无法与 Workflow 审计同事务，因此协调器/对账器检查审计结果，且对账器按 nativeSessionId 幂等补写缺失的 binding commit 审计。
- 每节点活动 operation guard 由 repository 的活动状态查询与部分唯一索引共同保证；`cancel` accepted 不释放 guard，只有 `IdleConfirmation` 同时 confirmed、writesClosed 且 runState 确认 idle 才将 in-progress operation 转 failed（`result={cancelled:true}`）并释放；`recovery_required` 不释放。

### D7. 目录与代码边界

```text
src/application/ports/      Clock, IdGenerator, Digest, HostAdapter, OperationFilePort, Logger
src/application/persistence/ models/repository interfaces, binding coordinator/reconciler/rebuilder, durable operation executor/reconciler/resource cleaner/node guard
src/infrastructure/db/      paths, connection factory, schema metadata, migrator, backup, ledger, workflow-root reader, repositories
src/infrastructure/db/migrations/global/001_init.sql
src/infrastructure/db/migrations/workflow/001_core.sql, 002_integrity.sql
src/infrastructure/fs/      minimal staging ownership/cleanup port adapter (not SafeFileStore)
src/infrastructure/crypto/  SHA-256 digest adapter
scripts/                    copy-migrations.mjs, generate-workflow-v1-fixture.mjs, rehearse-persistence-recovery.mjs
tests/integration/db/       path/connection/schema/repository, migrations, backup, faults, dual-process, global index, docs consistency
tests/integration/recovery/ session binding, operation journal/CAS/reconciliation/cleanup/guard tests
tests/workers/              independent plain-Node child process scripts for dual-process migration and aggregate CAS tests (source transpiled to a temp dir)
tests/fixtures/db/          frozen v1 workflow fixture + provenance
```

- 领域/共享契约来自第一个变更；存储层只做持久化和端口实现，不复制领域 guard。迁移 SQL 作为不可变静态资源打包进库；校验和基于提交的字节内容。
- repository 返回领域对象/DTO，不把 SQLite 行对象直接交给应用层；JSON 列读取时经 Zod 校验，写入前经校验和 canonical serialization（后续跨库/payload 哈希统一用稳定 JSON 序列化）。
- 日志仅使用第一个变更的白名单字段；数据库错误作为内部 cause，不把 SQL 文本、绝对路径或用户内容写入日志。

### D8. 测试与验证

- 使用真实临时文件数据库（非 `:memory:`）覆盖连接/迁移/备份；纯领域 fake 仅用于 operation 逻辑中的宿主与文件端口。测试数据全部合成。
- 多进程并发：用独立 Node 子进程打开同一临时 DB，测试同时迁移、同 revision 更新、锁超时；用多个连接模拟多窗口。比较迁移后备份/账本/用户版本与行计数。
- 故障注入点：备份前/备份中、备份验证、每个迁移步骤前后、DDL 执行、迁移后验证、COMMIT 前后、operation 意图后/外部调用前/调用后落盘前、对账重复运行、清理保护。每项验证数据、账本、备份、错误码与无重复副作用。
- 真实 fixture 验证：将 `tests/fixtures/db/workflow-v1.sqlite` 复制到临时目录后迁移，不以当前 schema 生成的“伪旧库”替代；记录 fixture 生成来源和被跳过的旧版本。
- 本次实现本地执行使用 Node 26.8.2/SQLite 3.53.4、Windows 11；实际结果与未执行项记录在 `docs/development/P1-PERSISTENCE-REPORT.md`。CI 定义在 Node 24.22.3/26.x、Windows/Ubuntu 上运行测试，但本变更未在远端执行，不宣称这些测试等于插件在 DSH Host 内加载；真实宿主加载与扩展仍由后续阶段验证。P0 已提供内置 SQLite 的 Host 事实，P1 只实现产品层。

| 交付                                                   | 任务                 | 验收/测试                                     |
| ------------------------------------------------------ | -------------------- | --------------------------------------------- |
| 全局/Workflow schema、约束、revision、Session 绑定协调 | T1-03、T1-08 DB 部分 | AT-03 I；表/触发器/FK、首选竞争、绑定冲突测试 |
| 迁移、备份、版本拒绝、失败恢复、旧 fixture             | T1-04                | AT-14；AT-15 备份/迁移/并发故障注入           |
| operation journal、幂等、CAS、恢复/对账                | T1-06                | AT-15 fake 宿主/文件故障；AT-17 I 部分        |
| 文档与恢复 runbook                                     | T1-04/T1-06          | 运行命令可复现、备份/恢复位置与错误码记录     |

## Risks / Trade-offs

- **全局索引丢失后无法证明全量唯一** → 保留备份/恢复指引；`session_bindings` 仅能对显式提供的全部已知 Workflow 根重建，未完成重建前拒绝新绑定（`BINDING_REGISTRY_INCOMPLETE`），不把局部扫描当全局证据。
- **备份与写锁并存引发 SQLite 行为差异** → 使用独立只读备份连接并在写连接执行任何写入前完成；双进程集成测试验证。若实测仍不成立，改用受控锁方案并重新评审，不降低“先备份后迁移”规范。
- **跨 SQLite/文件/宿主的恢复复杂度** → 只把已知幂等步骤自动确认；未知结果保持 recovery_required 并需用户确认，所有清理受所有权约束；P1 用 fake 宿主覆盖语义，P2 才接真实会话历史查证。
- **迁移期间磁盘不足/文件占用** → 在备份阶段即失败并保留旧库；迁移前检查备份完整性和可用空间（可检查的后备容量），不删除备份、不切到 `:memory:`，返回可操作的恢复错误。
- **WAL/备份在开发 Node 与 Host 版本差异** → 测试记录实际 Node/SQLite 版本；宿主已有 P0 3.54.1 证据，P1 不声明其他版本；升级宿主后重跑迁移/备份验证。
- **P1 schema 与后续阶段不匹配** → 仅建本阶段需要的表/列；以后只新增迁移，不在已发布迁移中修改；每个后续阶段在提案中说明来源字段及迁移。

## Migration Plan

本变更交付前没有真实用户数据或已存在的产品数据库；P0 探针数据库属于一次性资源，不在产品路径下，也不迁移。

1. 先完成 `foundation-domain-contracts` 并归档；其错误码/能力/DTO 作为本变更边界。
2. 实现全局/Workflow schema 与迁移器；在临时目录生成 v1 fixture，冻结并记录 provenance，再实现 v2 与应用测试。
3. 迁移只在对应的 DB 被打开时执行；成功升级后旧备份保留。新版本发布后不得修改旧迁移定义；数据库降级不自动执行。
4. 若需回退到本变更之前的代码，删除测试生成的临时库即可；不得在真实用户根上手工清空库或删备份。

## References

- [Node.js v24 SQLite](https://nodejs.org/docs/latest-v24.x/api/sqlite.html)
- [SQLite Write-Ahead Logging](https://sqlite.org/wal.html)
- [SQLite Online Backup API](https://sqlite.org/backup.html)
- [sqlite3_backup API](https://sqlite.org/c3ref/backup_finish.html)
- 已安装的 `@deepseek-ai/dsh-home-paths@0.4.0-rc.1` README（`$DSH_INSTALL_DIR/node_modules`，核对 `dshPath` 类别与 `$DSH_HOME` 优先级）
