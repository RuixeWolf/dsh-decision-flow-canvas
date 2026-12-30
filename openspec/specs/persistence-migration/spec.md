# persistence-migration Specification

## Purpose

定义 Decision Flow Canvas 的本地 SQLite 权威边界、P1 数据结构完整性和可恢复的按需 schema 迁移，确保后续业务功能不会建立在不可信或不可恢复的存储之上。

## Requirements

### Requirement: Workflow databases are the business authority

每个 Workflow SHALL 在自身根目录的 `workflow.sqlite` 中保存业务权威记录；全局索引 SHALL 仅保存可重建的定位/缓存与跨 Workflow 唯一性协调。全局索引丢失或过期 MUST NOT 删除、覆盖或阻止按已授权根恢复读取 Workflow 业务数据。

#### Scenario: Workflow data survives loss of the global index

- **WHEN** the global index database is deleted while workflow databases remain intact
- **THEN** opening a workflow through its already authorized root reads its business data and can rebuild the index locator

#### Scenario: Stale cache does not override workflow data

- **WHEN** the global index has an outdated lifecycle or label cache for a workflow
- **THEN** the workflow database remains authoritative and the cache is refreshed without rewriting business state

### Requirement: Cross-workflow native Session uniqueness

系统 SHALL 在节点接受宿主签发的 native Session ID 前，在全局 `session_bindings` 中按 native_session_id 唯一预留；重复绑定 MUST 以 NATIVE_SESSION_ALREADY_BOUND 拒绝。Workflow 库仍是节点绑定权威；预留 SHALL 记录 operation_id 并可在中断后核对、修复或人工确认，MUST NOT 自动移除或改绑缺失 Session。

#### Scenario: Duplicate binding across workflows is rejected

- **WHEN** a second workflow or node attempts to bind a native Session identifier already reserved by another binding
- **THEN** the operation fails with NATIVE_SESSION_ALREADY_BOUND and neither workflow nor global binding changes

#### Scenario: Interrupted reservation is reconciled

- **WHEN** a process stops after recording a reservation but before the workflow node is bound
- **THEN** recovery checks the operation and workflow database, completes or reports the binding for confirmation, and performs no blind rebind or Session creation

#### Scenario: Missing native Session keeps its reservation

- **WHEN** a bound native Session is externally removed or reported missing
- **THEN** the node retains its original identifier and reservation, and no other node can take over that identifier automatically

### Requirement: Explicit binding registry rebuild

全局 `session_bindings` 的显式重建 SHALL 仅接受调用方明确列出的已授权 Workflow 根；当未覆盖调用方声明的全部已知根，或跨根发现重复原生 Session 绑定时，重建 MUST 报告冲突/缺口，持久化登记表不完整状态，并拒绝新绑定返回 `BINDING_REGISTRY_INCOMPLETE`，直到对全部已授权已知根完成无冲突重建。全局索引丢失或损坏 MUST NOT 阻止按已授权根读取 Workflow 业务数据。

#### Scenario: Incomplete rebuild refuses new bindings

- **WHEN** a rebuild is requested with an authorized-root list that omits a known Workflow root, or a rebuild finds duplicate native Session IDs across roots
- **THEN** the rebuild reports the missing roots or duplicate occurrences, leaves the registry marked incomplete, and new binding attempts fail with `BINDING_REGISTRY_INCOMPLETE`

#### Scenario: Recreated global index requires explicit rebuild before binding

- **WHEN** the global index database is missing and a new global database is created, before any explicit rebuild/bootstrap marks the registry complete
- **THEN** a new binding attempt fails with `BINDING_REGISTRY_INCOMPLETE` and no global or workflow binding is written

#### Scenario: Complete rebuild restores uniqueness

- **WHEN** the caller supplies complete non-conflicting authorized roots for an explicit rebuild while the global index is absent
- **THEN** workflow business data remains readable, locators and committed bindings are rebuilt from the authorized workflow databases, and new bindings are allowed again

### Requirement: Workflow schema enforces core invariants

Workflow schema SHALL 拒绝跨 Workflow 的 parent/source、自引用、循环 lineage、对不可变关系字段的修改、与源节点 group/stage/parent 不一致的复制，以及不存在的必要引用。候选组 SHALL 至多有一个当前成员为首选，并 SHALL 提供组 revision 供 compare-and-swap。

#### Scenario: Database rejects cross-workflow lineage

- **WHEN** a direct SQL write inserts a node whose parent or source belongs to another workflow
- **THEN** the database rejects the write and no node row is partially stored

#### Scenario: Database rejects cyclic or self lineage

- **WHEN** a write attempts to make a node its own ancestor or creates a cycle through parent/source references
- **THEN** the constraint or trigger rejects the write

#### Scenario: Immutable relationship updates are rejected

- **WHEN** an update attempts to change a node's workflow, parent, source, group, stage or native Session reference
- **THEN** the trigger rejects the update and the original values remain

#### Scenario: Copy context must match the source

- **WHEN** an insert records a sourceNodeId whose parent, group or stage differs from the new node
- **THEN** the database rejects the insert as invalid lineage

### Requirement: Append-only snapshots and audit trail

快照记录与 audit events SHALL 追加写；正常受支持的写入 MUST NOT 改写或删除已存在的快照或审计事件。可变业务行 SHALL 分别保存创建/更新时间与 revision，以便审计和并发控制。

#### Scenario: Existing snapshot cannot be rewritten

- **WHEN** a caller attempts to update or delete an existing snapshot row
- **THEN** the database rejects the operation and the original snapshot remains intact

#### Scenario: Audit events are append-only

- **WHEN** code inserts a new audit event and later attempts to update or delete it
- **THEN** the insert succeeds and both modification attempts are rejected

### Requirement: Safe SQLite connection and writer configuration

每个可写文件数据库连接 SHALL 启用 foreign keys 和有限 busy timeout，并在宿主支持时使用 WAL。单进程内同一数据库的写操作 SHALL 经单一写队列串行；跨进程写入 SHALL 通过 SQLite 写锁与 compare-and-swap 协调。锁超时 MUST 返回可重试的稳定错误，MUST NOT 产生部分写入或损坏。

#### Scenario: Required PRAGMAs are effective

- **WHEN** a file database connection is opened through the product factory
- **THEN** `foreign_keys` is ON, `busy_timeout` is finite, and a WAL request reports WAL on supported hosts

#### Scenario: Concurrent processes do not corrupt or partially apply writes

- **WHEN** two processes update the same aggregate with the same expected revision
- **THEN** one commit succeeds, the other fails with CONFLICT_REVISION or a retryable busy error, and no partial row changes remain

### Requirement: Immutable migration ledger

每个数据库 SHALL 用版本、名称、校验和与应用时间记录已执行的迁移，并与 `PRAGMA user_version` 保持一致。已发布迁移定义 MUST 不可变；已应用迁移校验和不符、未来 schema 版本或账本不一致 MUST 使写操作被拒绝，且不修改数据或自动重建数据库。

#### Scenario: New database is initialized to the current version

- **WHEN** a new workflow or global database is opened in create mode
- **THEN** the supported migrations are recorded once and user_version equals the latest supported version

#### Scenario: Future schema version refuses writes

- **WHEN** a database reports a schema version newer than this build supports
- **THEN** writes are refused with a migration/schema error and the file is not downgraded or modified

#### Scenario: Checksum mismatch refuses writes

- **WHEN** an applied migration's recorded checksum does not match the immutable migration definition
- **THEN** opening refuses writable access and reports the inconsistency without altering the database

### Requirement: On-demand per-database migration

只有插件启动时打开的全局索引和本次被打开的特定 Workflow 数据库 SHALL 执行迁移；其他 Workflow 数据库 MUST 保持原版本直到被打开。数据库 SHALL 从记录的版本按顺序经过每个中间迁移，已是最新版本时 MUST NOT 重写迁移或创建备份。

#### Scenario: Opening one workflow leaves others untouched

- **WHEN** two workflow databases are at v1 and only workflow A is opened by the current build
- **THEN** A is upgraded to v2 and B remains at v1 with unchanged bytes

#### Scenario: Sequential upgrade reaches the latest schema

- **WHEN** a v1 fixture is opened by a build supporting v2
- **THEN** migration 002 is applied after 001's recorded state, user_version becomes 2, and all v1 rows survive

#### Scenario: Already-current database is a no-op

- **WHEN** a database at the latest version is opened again
- **THEN** no migration is re-applied, no new backup is created, and the database content is unchanged

### Requirement: Consistent backup before schema change

对既有数据库执行迁移前，迁移器 SHALL 使用 SQLite 在线备份 API 生成一致备份，校验备份完整性与版本，并保留备份。备份、迁移、校验或提交任一失败 MUST 保持业务数据可恢复，MUST NOT 以空库替换数据库或自动降级 schema。

#### Scenario: v1 fixture is backed up before upgrade

- **WHEN** the v1 fixture with session, node and snapshot rows is upgraded to v2
- **THEN** a restorable backup is written with integrity_check ok and v1 version, and the upgraded database preserves all seeded rows

#### Scenario: Failure leaves the original recoverable

- **WHEN** a fault is injected before or during backup, DDL or commit
- **THEN** the original database remains at v1 or is reported with an explicit recovery state, no empty replacement is created, and any verified backup already produced is retained

#### Scenario: Migration success retains the backup

- **WHEN** migration completes successfully
- **THEN** the pre-migration backup remains available and is not automatically deleted

### Requirement: Concurrent opens have one migration winner

多个连接或进程同时打开同一过期数据库时，至多一个 SHALL 执行迁移；其余 SHALL 等待或重新读取新版本后成功打开，MUST NOT 重复执行迁移。迁移器 MUST NOT 在取得数据库写锁前依据旧版本读取结果执行升级。

#### Scenario: Two concurrent openers upgrade once

- **WHEN** two processes open the same v1 database concurrently with the current build
- **THEN** exactly one set of migration steps executes, the other observes v2 after the write lock and opens without re-running migrations

#### Scenario: Lock timeout is explicit

- **WHEN** the migration lock cannot be acquired within the configured timeout
- **THEN** the opener returns a retryable busy/migration error without applying DDL or changing the schema version

### Requirement: Missing or corrupt databases are not silently recreated

对已存在的 Workflow 或全局记录，如果预期数据库缺失、不可读或 `integrity_check` 失败，打开 SHALL 报告缺失/损坏/恢复错误并保留仍有价值的文件；MUST NOT 静默创建新的空业务数据库或删除 WAL/SHM/备份文件。

#### Scenario: Missing expected workflow database is reported

- **WHEN** a known workflow is opened in existing-only mode but its workflow.sqlite is missing
- **THEN** opening fails with a missing-database recovery error and no new workflow.sqlite is created

#### Scenario: Corrupt database is isolated without cleanup

- **WHEN** integrity_check fails on an existing database
- **THEN** writes are blocked with an integrity/recovery error and existing database, WAL/SHM and backup files are left in place for diagnosis
