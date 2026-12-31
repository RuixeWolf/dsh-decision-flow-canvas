# 持久化、迁移与恢复手册（P1）

本文档对应 OpenSpec 变更 `foundation-persistence`，记录 P1 已实现的 SQLite 拓扑、P1 schema/约束、错误码、迁移与备份、跨 Workflow Session 绑定、operation journal 与恢复边界。这里只描述库级基础设施，不把 fake 测试写成真实 DSH Desktop 证据。

## 1. 存储拓扑与路径

- 全局数据根由官方 `@deepseek-ai/dsh-home-paths@0.4.0-rc.1` 解析：显式配置优先，其次非空 `$DSH_HOME`，空白环境变量回退到 `~/.dsh`；最终目录为 `<DSH_HOME>/data/dsh-decision-flow-canvas/`。
- 全局库文件：`<全局目录>/global.sqlite`；全局备份目录：`<全局目录>/backups/`。
- 每个 Workflow 根由调用方显式传入**绝对路径**；根下固定为 `workflow.sqlite` 与 `backups/`。实现不扫描目录、不猜路径、不使用当前工作目录作为授权根。
- `path_key` 为规范化绝对路径：Windows 下统一小写，POSIX 保留大小写，只用于 locator 唯一性。
- 代码入口：[paths.ts](../../src/infrastructure/db/paths.ts)、[persistence.ts](../../src/infrastructure/db/persistence.ts)。

## 2. SQLite 连接与写入串行化

- 可写文件库连接设置并校验：`PRAGMA foreign_keys = ON`、`PRAGMA busy_timeout = 5000`（测试可缩短）、`PRAGMA journal_mode = WAL` 且返回 `wal`；保留 SQLite 默认 `synchronous`。
- 只读连接（迁移前校验、备份源、备份验证）设置 `foreign_keys` 与 `busy_timeout`，不请求 WAL。
- `application_id`：全局库 `0x44464347`（`DFCG`，1145455431）；Workflow 库 `0x44464357`（`DFCW`，1145455447）。`user_version` 必须等于 `schema_migrations` 最大版本。
- 同一路径在进程内共用单一写队列（`SqliteWriteQueue`）；重入/嵌套写返回 `PERSISTENCE_BUSY`（`writer_busy`）。跨进程由 SQLite 写锁与 `busy_timeout` 协调；`SQLITE_BUSY`/`SQLITE_LOCKED` 映射为可重试 `PERSISTENCE_BUSY`。
- 普通写事务是同步短事务：`BEGIN IMMEDIATE` → 工作 → `COMMIT`，失败回滚，不持有等待 I/O 的事务、行锁或写队列。唯一例外是迁移器专用的 `transactionAsync`：它在写锁内等待迁移前备份完成，然后执行迁移并提交；应用层不得用它等待宿主或文件 I/O。
- 代码入口：[connection.ts](../../src/infrastructure/db/connection.ts)、[errors.ts](../../src/infrastructure/db/errors.ts)。

## 3. 迁移账本与 P1 schema

迁移 SQL 位于 [migrations/global/001_init.sql](../../src/infrastructure/db/migrations/global/001_init.sql)、[migrations/workflow/001_core.sql](../../src/infrastructure/db/migrations/workflow/001_core.sql)、[migrations/workflow/002_integrity.sql](../../src/infrastructure/db/migrations/workflow/002_integrity.sql)，由 [migrations/index.ts](../../src/infrastructure/db/migrations/index.ts) 作为不可变静态资源加载并计算 UTF-8 SHA-256。`001_core` 建表、基础约束、主键/普通外键、基本 CHECK 与常用查询索引；`002_integrity` 只追加触发器、复合/部分唯一索引与查询索引。已发布迁移只允许通过新版本追加，不修改旧版本。冻结的 001 校验和记录在 [workflow-v1.provenance.json](../../tests/fixtures/db/workflow-v1.provenance.json)。

### 3.1 全局库 `001_init`

| 表                       | 关键列与约束                                                                                                                                                                                                         |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schema_migrations`      | `version` PK、`name`、`checksum`（SHA-256）、`applied_at`                                                                                                                                                            |
| `workflow_index`         | `workflow_id` PK、`workspace_id`、`root_path` UNIQUE、`path_key` UNIQUE、`label_cache`、`lifecycle_cache`（`active/completed` 或 NULL）、`last_opened_at`、`updated_at`；仅作可重建定位/缓存，不改 Workflow 权威数据 |
| `session_bindings`       | `native_session_id` PK、`workflow_id`、`node_id`、`operation_id`、`state`（`reserved/committed`）、`revision`（CAS）、`created_at`、`updated_at`、UNIQUE(`workflow_id`,`node_id`)                                    |
| `binding_registry_state` | 单行 `id=1`，`complete`（0/1）、`missing_roots`、`updated_at`；新建全局库初始为 `complete=0`，显式 bootstrap/rebuild 覆盖全部已知授权根后才置为完整；不完整时拒绝新绑定                                              |

### 3.2 Workflow 库 `001_core` + `002_integrity`

| 表                  | 关键列与约束                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schema_migrations` | 同上                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `workflows`         | `id` PK、`workspace_id`、`title`、`description`、`template_snapshot_json`、`implementation_mode`/`acceptance_mode`（`manual/automatic`）、`lifecycle`（`active/completed`）、`archived_at`、`revision`、时间戳                                                                                                                                                                                                                                                                                     |
| `stages`            | `id` PK、`workflow_id`、`name`、`order_index`、`goal`、`suggested_task`、`constraints_json`；UNIQUE(`workflow_id`,`id`)                                                                                                                                                                                                                                                                                                                                                                            |
| `candidate_groups`  | `id` PK、`workflow_id`、`parent_node_id`、`stage_id`、`task_title`、`preferred_node_id`、`revision`、时间戳；UNIQUE(`workflow_id`,`id`)；复合外键指向同 Workflow 的 parent node 与 stage                                                                                                                                                                                                                                                                                                           |
| `nodes`             | `id` PK、`workflow_id`、`group_id`、`stage_id`、`parent_node_id`、`source_node_id`、`native_session_id`、`native_fork_ref_json`、`title`、`goal`、`constraints_json`、`copy_mode`（`root/dispatch/compact/native_fork`）、`phase`、`health`、`archived_at`、`revision`、`resume_phase`、`failed_from`、实施/验收模式覆盖、时间戳；复合外键 `(workflow_id,parent_node_id)`、`(workflow_id,source_node_id)`、`(workflow_id,group_id)`、`(workflow_id,stage_id)`；`CHECK` 拒绝 parent/source 指向自身 |
| `snapshots`         | `id` PK、`node_id`、`type`（`copy/inheritance/completed/checkpoint`）、`node_revision`、`payload_json`、`hash`（SHA-256 hex）、`created_at`；只追加                                                                                                                                                                                                                                                                                                                                                |
| `operations`        | `id` PK、`idempotency_key` UNIQUE、`kind`、`workflow_id`、`node_id`、`state`（`pending/in_progress/succeeded/failed/recovery_required`）、`revision`、`request_digest`、`payload_json`、`result_json`、`owned_resources_json`、`native_ref`、`last_error_code`、`last_error_json`、时间戳                                                                                                                                                                                                          |
| `audit_events`      | `id` PK、`workflow_id`、`node_id`、`operation_id`、`actor`、`action`、`before_ref`、`after_ref`、`details_json`、`timestamp`；只追加                                                                                                                                                                                                                                                                                                                                                               |

`002_integrity` 的触发器与索引：

- 不可变关系：`nodes` 更新时拒绝修改 `workflow_id`、`parent_node_id`、`source_node_id`、`group_id`、`stage_id`；`native_session_id` 只能在 provisioning 阶段由 NULL 首次绑定一次，非空后拒绝替换或清空。错误标记映射到 `RELATION_IMMUTABLE`。
- 复制上下文：插入带 `source_node_id` 的节点时，要求 source 存在且同 Workflow，并要求 source 的 parent/group/stage 与 NEW 完全一致，否则 `LINEAGE_INVALID`（`source_not_found` / `copy_context_mismatch`）。
- 候选组：`preferred_node_id` 必须属于同组同 Workflow 的成员；组更新要求 `revision` 恰好加一（CAS），非成员首选映射为 `CANDIDATE_GROUP_INVALID`。
- 只追加：`snapshots` 与 `audit_events` 的 UPDATE/DELETE 被触发器拒绝（`INVALID_REQUEST`，`reason=append_only`）。
- 唯一性：`nodes(native_session_id) WHERE native_session_id IS NOT NULL` 部分唯一索引；`operations(node_id) WHERE node_id IS NOT NULL AND state IN ('pending','in_progress','recovery_required')` 部分唯一索引保证每节点至多一个活动 operation；另有 lineage/查询索引。
- 结构上，节点只能引用已存在节点且关系不可变，排除直接 SQL 建立环；领域层仍执行显式无环校验以返回领域错误。

JSON 列写入前与读取后均通过 Zod schema 校验；行形状/JSON 损坏映射为 `DATABASE_CORRUPT`（`unreadable`），不把 SQLite 行对象直接暴露给应用层。Repository 位于 [repositories/](../../src/infrastructure/db/repositories/)。

### 3.3 后续 schema 边界

P1 不创建 `decisions`、决策版本/批次、`manifests`、`handoffs`、继承项、`runs`、门禁、模板、发布、归档删除等表；这些只允许在后续变更中通过新增迁移追加。`workflow_index` 是可重建缓存，任何权威业务字段仍只在 Workflow 库。

## 4. 持久化错误码

`foundation-persistence` 在既有 19 个错误码上追加 12 个（当时共 31 个）；随后 `foundation-safe-files` 再追加 10 个文件安全码，当前目录共 41 个，均有 zh-CN/en 消息与安全类型化参数。以下为持久化/迁移/绑定/恢复码：

| 错误码                           | 参数（仅安全原语）                                                                                                                                                   | 触发场景                                   |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `PERSISTENCE_BUSY`               | `reason`（`sqlite_busy/sqlite_locked/writer_busy`）                                                                                                                  | SQLite 锁忙或进程内写队列重入，可重试      |
| `OPERATION_IDEMPOTENCY_CONFLICT` | `existingOperationId`                                                                                                                                                | 同幂等键不同请求摘要                       |
| `OPERATION_STATE_INVALID`        | `from`、`to`                                                                                                                                                         | 非法 operation 状态转换                    |
| `RECOVERY_REQUIRED`              | `operationId`、`reason`（`unknown_outcome`）                                                                                                                         | 操作结果未知，等待对账/用户确认            |
| `SCHEMA_VERSION_UNSUPPORTED`     | `databaseKind`、`found`、`supported`                                                                                                                                 | 未来 schema 版本                           |
| `MIGRATION_FAILED`               | `databaseKind`、`reason`（`prepare/backup/backup_verify/apply/validate/commit/unknown_outcome`）                                                                     | 迁移组合失败或提交结果未知                 |
| `MIGRATION_CHECKSUM_MISMATCH`    | `databaseKind`、`version`                                                                                                                                            | 已应用迁移校验和不符                       |
| `MIGRATION_LOCK_TIMEOUT`         | `databaseKind`                                                                                                                                                       | 迁移写锁获取超时                           |
| `DATABASE_MISSING`               | `databaseKind`                                                                                                                                                       | existing-only 打开缺失/空文件，不重建      |
| `DATABASE_CORRUPT`               | `databaseKind`、`reason`（`application_id_mismatch/wrong_database_kind/unreadable/integrity_check_failed/ledger_inconsistent/empty_file/missing_schema_migrations`） | 非法应用标识、错误库类型、损坏或账本不一致 |
| `NATIVE_SESSION_ALREADY_BOUND`   | `nativeSessionId`                                                                                                                                                    | 跨 Workflow/节点重复绑定或同节点重复绑定   |
| `BINDING_REGISTRY_INCOMPLETE`    | `missingRoots`                                                                                                                                                       | 重建未覆盖已知根或存在重复冲突，拒绝新绑定 |

错误目录与校验见 [error-codes.ts](../../src/shared/errors/error-codes.ts)；新增错误码及参数已同步到中英文目录。

## 5. 按需迁移、备份与恢复

### 5.1 迁移执行顺序

入口：`openDatabaseWithMigrations`（[migrator.ts](../../src/infrastructure/db/migrator.ts)）。

1. 先做只读预检：应用标识、未来版本、账本与 `PRAGMA user_version` 一致性、迁移校验和、`foreign_key_check`、`integrity_check`。非法/未来/损坏库在任何写入前返回错误并保持文件字节不变。
2. existing-only 打开缺失文件或空文件 → `DATABASE_MISSING`，不创建目录/文件。create 模式仅对不存在或零字节文件初始化新库。
3. 新库：在单事务中设置 `application_id`，顺序执行全部迁移、写账本、设置 `user_version`，校验 FK/完整性与账本后提交；无数据可备份。
4. 已有库升级：先通过只读预检，再打开可写连接并在 `BEGIN IMMEDIATE` 写锁内**重读**版本与账本。若已被其他进程升级到当前版本则无操作；若是未来版本则拒绝。
5. 仍为旧版本时，在写锁内由独立只读连接执行在线 `backup()` 到 `backups/` 唯一新文件（迁移器不依赖同一连接内备份）；验证备份 `integrity_check`、旧 `user_version`/账本及 SHA-256，写 sidecar JSON；备份失败或校验失败不执行迁移。
6. 顺序执行待应用迁移（SQL + 账本行 + `user_version` 在同一事务），随后 `foreign_key_check`/`integrity_check` 与账本一致性校验；任何失败回滚并保留已生成备份。
7. 只有一个进程能在写锁内升级；其他进程等待后重读并直接打开当前版本，或收到 `MIGRATION_LOCK_TIMEOUT`/`PERSISTENCE_BUSY` 可重试错误。提交后若结果无法确认，重新读取时报告 `MIGRATION_FAILED`（`unknown_outcome`），数据库要么仍是完整旧版本，要么是完整一致的新版本，不会出现部分 schema。

### 5.2 备份命名、位置与保留

- 位置：全局库 `backups/`，Workflow 根 `backups/`。
- 文件名：`<global|workflow>-v<旧版本>-to-v<新版本>-<UTC时间戳>-<8位随机>.sqlite`，同目录同名 `.sqlite.json` sidecar。
- sidecar 记录：`schemaVersion`、`databaseKind`、`sourceDbFileName`（仅文件名，不写绝对路径）、`fromVersion`、`toVersion`、`createdAt`、`sha256`、`integrityCheck`、`verified`、旧账本；失败时写 `verified:false` 与 `failureReason` 供诊断。
- 保留策略：P1 不自动删除任何迁移备份；成功升级后备份保留。备份验证打开只读 WAL 备份产生的空 `-wal/-shm` 伴生文件会被清理，保留独立 `.sqlite` 与 `.json`。

### 5.3 锁超时与失败诊断

- `MIGRATION_LOCK_TIMEOUT`：取得迁移写锁超时（或打开可写连接时被锁），原库保持旧版本，不产生部分写入。
- `MIGRATION_FAILED` 的 `reason` 区分 `prepare`、`backup`、`backup_verify`、`apply`、`validate`、`commit`、`unknown_outcome`。
- `PERSISTENCE_BUSY` 可重试；不得用重放产生重复外部副作用。
- 原始 SQLite 错误只保留在 `AppError` 私有 `cause`，不进入 DTO、日志或本地化文本。

### 5.4 备份恢复演练步骤（人工）

1. 停止插件/宿主对该库的写入；**不要覆盖正在使用的数据库**，不要自动降级。
2. 在 `backups/` 找到目标 `.sqlite` 与 `.sqlite.json`，核对 sidecar 的 `verified`、SHA-256、版本和账本。
3. 用只读 SQLite 打开备份执行 `PRAGMA integrity_check`、`PRAGMA user_version` 与行数核对。
4. 用户确认后，把备份**复制到新文件/新目录**并再次验证；将已验证的新文件作为恢复目标交给应用打开（按需迁移到当前版本），原库与旧备份全部保留以便审计。
5. 若上次迁移提交结果未知，先检查当前库的 `user_version`、账本与 `integrity_check`；只有确认无法修复且用户确认后才使用备份，不静默替换。

本仓库提供可复现演练脚本（先构建，使用临时目录和合成 fixture，不触碰真实用户数据）：

```powershell
pnpm run build
pnpm run rehearse:persistence
```

脚本位置：[rehearse-persistence-recovery.mjs](../../scripts/rehearse-persistence-recovery.mjs)；实际演练输出摘要见 [P1-PERSISTENCE-REPORT.md](P1-PERSISTENCE-REPORT.md)。

## 6. 跨 Workflow Session 绑定

协调器：[session-binding-coordinator.ts](../../src/application/persistence/session-binding-coordinator.ts)；对账：[session-binding-reconciler.ts](../../src/application/persistence/session-binding-reconciler.ts)；显式重建：[binding-registry-rebuilder.ts](../../src/application/persistence/binding-registry-rebuilder.ts)。

### 6.1 正常步骤

1. Workflow 库记录 `bind_native_session` operation 意图（pending，含请求摘要与 call marker）并短事务转为 in_progress；
2. 全局库事务预留 `session_bindings`（`state=reserved`，`revision=0`），按 `native_session_id` 与 `(workflow_id,node_id)` 唯一；冲突立即返回 `NATIVE_SESSION_ALREADY_BOUND`，节点与全局绑定不变，operation 记录为 failed；
3. Workflow 库在 provisioning 节点上首次绑定 `native_session_id`（revision CAS）；
4. 全局库将绑定 CAS 为 `committed`（revision+1）；
5. Workflow operation 转 succeeded，并在同一 Workflow SQLite 事务内追加 `native_session_bound` 审计；审计写入失败会回滚 operation 状态并返回错误，由对账补全。

若第 4 步失败，节点绑定作为权威保留，operation 进入 `recovery_required`，等待对账。

### 6.2 中断对账

- 节点已绑定 + 全局缺失：按节点权威补记全局 committed；同 native ID 已属其他 Workflow/节点时报告 `binding_conflict`，不改绑。
- 节点已绑定 + 全局 reserved：提交 reserved；若对应 operation 仍为非终态则补记为 succeeded。
- 节点未绑定 + 预留存在：保留 reserved 并报告 `reservation_without_node_binding`，不自动释放或改绑。
- 原生 Session 缺失：节点保留原 ID，健康字段改为 `native_missing`，全局预约保留；不自动重建或分配。
- 每次实际状态变化追加一次审计；operation 补记与 `binding_committed_from_node`/`binding_operation_completed` 审计在同一 Workflow 事务内原子提交；节点 health 更新与 `native_session_marked_missing` 审计也同事务提交。全局 binding commit 与 Workflow 审计不能跨库同事务，因此全局 commit 后审计失败会返回错误，后续对账检查缺失的 `binding_committed_from_node` 审计并按 nativeSessionId 幂等补写；重复对账不产生新状态变化或重复审计。

### 6.3 显式重建与限制

- 输入仅限调用方明确列出的授权 Workflow 根；`knownRoots` 与 `authorizedRoots` 不一致时标记 `binding_registry_state` 不完整并返回 `BINDING_REGISTRY_INCOMPLETE`。
- 新建全局库（包括删除/丢失全局库后重建）初始 `complete=0`，在显式 rebuild 之前所有新绑定都返回 `BINDING_REGISTRY_INCOMPLETE`；全新安装没有已知 Workflow 根时，用空授权根调用 rebuild 完成显式 bootstrap 后才允许绑定。
- 扫描各授权根读取节点绑定；发现跨 Workflow 重复 native ID 时在报告中列出 `conflicts`，不替换全局绑定，登记表保持不完整，后续绑定返回 `BINDING_REGISTRY_INCOMPLETE`。
- 覆盖全部已知根且无冲突时，事务重建 `session_bindings`（`state=committed`，重建 operation 标记使用零 UUID 哨兵）与 `workflow_index` locator，并标记完整。
- 全局库丢失不阻止按已授权根读取 Workflow 业务数据；P1 不声称在没有全部已知根清单时能证明全局唯一，因此重建前/不完整时必须显式提示并拒绝新绑定。

## 7. Operation Journal、恢复与节点 Guard

### 7.1 字段与状态

- `operations` 保存 `idempotency_key`、`kind`、`workflow_id`/`node_id`、`state`、`revision`、`request_digest`、`payload_json`（保存 `{request, callMarker}`）、`result_json`、`owned_resources_json`、`native_ref`、`last_error_code/json` 与时间戳。
- 状态机：`pending → in_progress → succeeded | failed | recovery_required`；仅对账证据证明未执行时 `recovery_required → pending`（不自动重发）；`succeeded | failed` 为终态，无出边。领域层与数据库写入均校验，更新带 revision CAS，过期返回 `CONFLICT_REVISION`。
- 请求摘要：对绑定目标与请求的规范化 JSON 信封 `{kind, workflowId, nodeId, request}`（对象键排序、数组保序）计算 SHA-256；相同幂等键 + 相同目标/摘要返回原 operation/状态且不重复副作用；相同键但不同摘要、kind、workflow 或 node 返回 `OPERATION_IDEMPOTENCY_CONFLICT`。
- 同一节点存在 `pending/in_progress/recovery_required` operation 时，新操作以 `NODE_BUSY`（`pending_operations`）拒绝；部分唯一索引作为兜底。

### 7.2 执行协议

1. 生成 operation ID 与 call marker，持久化 pending 意图（无副作用）。
2. 短事务 CAS 到 in_progress；事务结束后才调用外部端口（HostAdapter/文件端口）。
3. 外部调用期间不持有写事务、行锁或写队列；返回后先持久化 succeeded/failed/recovery_required（含 result/native_ref/error）再继续。
4. 异常或无法确认的结果写 `recovery_required`；绝不自动重发、重建 Session 或报告成功。

### 7.3 恢复/对账与清理边界

- `OperationReconciler` 扫描非终态 operation，按注册的 kind 查询 evidence：`performed → succeeded`（不重发）、`not_performed → failed`（in_progress）或 `pending`（recovery_required 且证据证明未执行）、`unknown → recovery_required`；未注册 kind 不处理并列入 unhandled。
- 有效状态变化写 `operation_reconciled` 审计（只含 operation ID、前后状态、evidence 状态，不含请求/结果内容）；状态转换与审计追加在同一 SQLite 事务内原子提交，审计失败则回滚状态并返回错误；重复运行无变化、无新审计。
- `OperationResourceCleaner` 只清理状态为 `failed`/`recovery_required` 且记录在 `owned_resources_json` 的 staging 路径：先验证授权 staging 根、归属 marker、类型且无额外内容，再仅删除该资源；未知/外部/用户文件与原生 Session 永不删除。清理器通过 `OperationFilePort.listRoot` 只读枚举 operation 涉及（或配置 `auditRootIds` 指定）的授权 staging 根，把没有当前 operation 归属记录的直接子项列入报告 `unowned` 供复核而不删除。清理后移除 operation 中的已清理引用并与 `operation_resources_cleaned` 审计在同一 SQLite 事务内原子提交；审计失败回滚元数据更新；重复清理幂等。`foundation-safe-files` 为该 cleaner 增加 `ownershipIssues` 报告（`STAGING_OWNERSHIP_INVALID`）与安全 `expectedMarker`/`expectedOperationId` 检查；`SafeFileStoreOperationFilePort` 将三重归属验证接入同一清理器，无法验证的 sidecar/staging 树一律保留并报告 `staging_ownership_invalid`。
- `NodeStagingFilePort` 保留为 P1 的最小测试/兼容适配（拒绝绝对路径、遍历、冒号/ADS、符号链接，非递归删除目录），**不是**完整 SafeFileStore；完整文件路径安全、sidecar、无覆盖发布与快照由 `foundation-safe-files` 的 `SafeFileStore`/`SafeFileJournal`/`SafeFileRecovery` 提供。owned resource 的 `staging_path` 可选 `publishIntent: { destination, manifestHash }` 持久化在既有 `owned_resources_json` 中（无新增迁移），由 `SafeFileRecovery` 在未知发布结果/冲突恢复中核对；详见 [FILE-SAFETY.md](FILE-SAFETY.md)。

### 7.4 每节点活动 operation guard 与取消

- `NodeOperationGuard.assertNodeAvailable` 与 operation 创建均拒绝已有活动 operation 的节点（`NODE_BUSY`）。
- `requestHostCancel` 只调用宿主 `cancel`；accepted cancellation **不释放** guard，operation 保持 in_progress。
- 只有 `IdleConfirmation` 同时满足 `confirmed=true`、`writesClosed=true`、runState 为已确认 `idle` 时，`confirmIdleAndRelease` 才把 in_progress operation 转为 failed（`result={cancelled:true}`）并释放 guard；未知状态、writing 未关闭或 recovery_required 均不释放。

## 8. 测试、Fixture 与命令

- 冻结 v1 fixture：[workflow-v1.sqlite](../../tests/fixtures/db/workflow-v1.sqlite)，由 [generate-workflow-v1-fixture.mjs](../../scripts/generate-workflow-v1-fixture.mjs) 用 001 真实 SQL 和合成数据生成；provenance 记录脚本、001 校验和、数据摘要、文件 SHA-256 与行数。
- 运行：

```powershell
pnpm install --frozen-lockfile
pnpm run check
pnpm run test:coverage
pnpm run build
pnpm run rehearse:persistence
```

- 测试位置：`tests/integration/db/`（路径/连接/schema/迁移/备份/故障注入/双进程/global index/fixture）、`tests/integration/recovery/`（绑定/operation/恢复/清理/guard）、`tests/fixtures/db/`。所有测试使用系统临时目录和合成数据，不读写真实用户目录或原生 Session。
- 验收追踪、实际环境版本、失败/未验证项见 [P1-PERSISTENCE-REPORT.md](P1-PERSISTENCE-REPORT.md)。

### 8.1 错误码与测试对应（节选）

| 错误码                                                                                                                                            | 主要集成测试                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `PERSISTENCE_BUSY`                                                                                                                                | `connection-schema.test.ts`（busy/重入）、`connection-edges.test.ts`（映射）                            |
| `OPERATION_IDEMPOTENCY_CONFLICT`、`OPERATION_STATE_INVALID`、`CONFLICT_REVISION`                                                                  | `operations.test.ts`、`session-bindings.test.ts`、`global-index.test.ts`                                |
| `RECOVERY_REQUIRED`                                                                                                                               | `operations.test.ts`（未知结果与 evidence）、`session-bindings.test.ts`（commit 未知）                  |
| `SCHEMA_VERSION_UNSUPPORTED`、`MIGRATION_CHECKSUM_MISMATCH`、`MIGRATION_FAILED`、`MIGRATION_LOCK_TIMEOUT`、`DATABASE_MISSING`、`DATABASE_CORRUPT` | `migrations.test.ts`、`migration-process.test.ts`、`connection-edges.test.ts`                           |
| `NATIVE_SESSION_ALREADY_BOUND`、`BINDING_REGISTRY_INCOMPLETE`                                                                                     | `session-bindings.test.ts`（重复绑定、对账、显式重建）                                                  |
| `NODE_BUSY`                                                                                                                                       | `operations.test.ts`（活动 operation guard 与取消 accepted/idle）、`copy-dispatch.test.ts`（领域 U 层） |

## 9. P2 工作流创建、根 provisioning 与恢复边界（`workflow-board-sessions`）

### 9.1 新迁移与拓扑

- 全局库不可变追加 `002_workflow_creation.sql`：`workflow_index` 增加 `modified_at_cache`；新增 `workflow_creations`（`token` 主键、`idempotency_key` 唯一、`request_digest`、`workflow_id` 唯一、`workspace_id`、`root_path`、`path_key` 唯一、`payload_json`、`state` ∈ `draft|pending|publishing|succeeded|failed|recovery_required`、`revision`、`staging_id`、`publish_manifest_hash`、`result_json`、`error_json`、`created_at`、`updated_at`）。`001_init` 保持冻结。
- Workflow 库不可变追加 `003_single_root.sql`：部分唯一索引 `idx_nodes_single_initial_root (workflow_id) WHERE parent_node_id IS NULL AND source_node_id IS NULL`，保证每个工作流至多一个初始根。`001_core`/`002_integrity` 保持冻结；仍按需只迁移被打开/创建的目标 Workflow 库，迁移前备份与校验沿用 P1 流程。
- 全局库首次初始化由 `openAndBootstrapGlobalPersistence` 创建 `$DSH_HOME/data/dsh-decision-flow-canvas/global.sqlite` 与 `.initialized.json` 标记，并在 fresh-install 时建立空但完整的绑定登记表；若标记存在而全局库丢失/不可读，不把它当全新安装，保持 `binding_registry_state.complete = 0`（`BINDING_REGISTRY_INCOMPLETE`），直到按 P1 显式重建补齐全部已知根证据。绑定登记表不会因丢失全局库而被静默视为空且完整。
- P2 创建/根 provisioning 的全局和 Workflow 测试见 `tests/integration/db/{p2-schema,p2-repositories,workflow-creation-repository}.test.ts`；真实 rc.2 产品全局目录含 `.initialized.json`、`backups/`、`global.sqlite`（及 `-wal`/`-shm`）。

### 9.2 工作流创建意图与发布恢复

- `beginWorkflowCreation` 仅写全局库 `draft` 意图（幂等键 + 规范请求摘要），返回服务器计算的精确 `workRoot = <workspaceMainDir>/.decision-flow/workflows/<workflowId>`；确认前不创建目录、数据库或索引。相同键/相同载荷返回原意图；不同载荷/路径/归属冲突以稳定错误拒绝。
- `confirmWorkflowCreation` 把意图 CAS 为 `pending`/`publishing`，在 `.decision-flow/.staging/<stagingId>` 初始化 Workflow 数据库（含阶段）并记录 staging 证据/清单哈希，然后同卷无覆盖发布到目标目录，核对发布后数据库/清单，最后在全局事务登记 `workflow_index` locator、刷新 `modified_at_cache` 并标记 `succeeded` 与 `result_json`。重复确认幂等（`alreadyExisted: true`）；不会覆盖、重建或把缺失/损坏目标当成功。
- 崩溃/失败恢复：发布前崩溃保留归属 staging 证据；进程重启后（无内存句柄）从已验证的 ownership sidecar 重新附着并校验/发布已有 staging（`SafeFileStore.recoverStagingHandle` 经 `DirectoryTreeService` 使用）。若 staging 存在但尚无任何发布意图（sidecar 与意图均无 destination/manifest hash），先持久清除意图的 staging 证据，再仅清理该归属 staging 并从头重建，避免把初始化中断的半成品数据库发布为目标；证据清除或清理失败保持保守恢复，不报告成功。发布已发生但结果未落盘时，重新核对目标树/清单/Workflow 行与意图，匹配则收养登记且不重复发布，不匹配/未知进入 `recovery_required` 并报告；可验证失败转 `failed`。`expireDrafts` 只清理过期且未发布、归属明确的 `draft` 与其 staging 证据，不触碰已发布工作流或未知文件。
- 创建过程仍存在非原子窗口：Host 创建原生 Session 后、实际 ID 持久化前可能中断（根 provisioning，见 9.3）；工作流目录发布与全局索引登记之间也有窗口，但由上述证据核对/收养/`recovery_required` 处理，不自动覆盖或新建。

### 9.3 根 provisioning、原生证据与只读状态

- 根意图在一个 Workflow 事务中建立根候选组、`provisioning` 节点（无 `parent_node_id`/`source_node_id`）与工作流级 `provision_root` operation（`node_id = null`）；唯一索引保证并发下至多一个初始根。执行顺序：发布节点目录树（`agent/artifacts`、`agent/work`、`handoff`、`inputs` 等受控布局）→ 调宿主创建原生 Session → **收到实际 ID 后立即持久化为 operation 证据**（`recordNativeEvidence`）→ 通过宿主公开权限预设应用只读并准备/核验工作目录与封闭目录 → 经 P1 `SessionBindingCoordinator` 完成节点级 `bind_native_session` 唯一绑定 → 节点转 `draft`、写审计、刷新修改时间缓存。
- 宿主已创建但结果未知/挂载错误携带 ID/只读或目录准备失败/绑定提交失败时，节点保持非 `draft`：未知创建与绑定提交未知为 `health: recovery_required`、operation 非终态；可继续在**同一已记录 Session ID** 上恢复准备/绑定，绝不自动重试创建或新建 Session。仅当用户明确确认“未创建”（`confirmNotCreated`）或证据证明未执行时才允许对同一根节点显式重试；候选列表只列同 Workspace、意图之后、未被绑定占用的原生 Session 元数据，只有显式选择才采纳，不自动采纳。
- Client 打开工作流时先调用 `openWorkflow` 读取投影，再调用 `reconcileRoot` 对账非终态 operation，若工作流已有根节点（首次投影 `rootNodeId !== null`）则再次调用 `openWorkflow` 读取更新后的投影（服务端 `openWorkflow` 本身只读取/刷新权威元数据与缓存，不做根对账或重试）。根失败写入 `ROOT_PROVISIONING_FAILED` 的 stage（`directory|create|prepare|bind|finalize`）/reason 与 `recovery_required`；其他阶段错误保留原错误码，恢复建议由证据决定。
- Session 状态查询只经基础层同一 Host 适配器：冷存储（列在宿主但无可用 Agent）、空闲、运行中、等待输入、未知、缺失；查询失败只报 `unknown`，不落盘为缺失；只有宿主权威列表缺失才持久化 `health: native_missing` 并写审计。`readOnly` posture 只对存活 Agent Session 观察（`read_only`/`not_read_only`/`unverified`），`not_read_only` 报告 drift；这是只读预设观察，不是 P4 写入 guard。
- 恢复/对账/清理测试见 `tests/integration/workflows/root-provisioning.test.ts` 与 `tests/integration/workflows/workflow-query.test.ts`；真实 rc.2 证据与未执行项见 [P2-WORKFLOW-BOARD-REPORT.md](P2-WORKFLOW-BOARD-REPORT.md)。
