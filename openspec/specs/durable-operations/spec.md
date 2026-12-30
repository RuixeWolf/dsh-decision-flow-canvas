# durable-operations Specification

## Purpose

定义跨 SQLite、文件系统与宿主调用的持久操作、幂等、并发和恢复语义，使 P1 及后续功能在崩溃、超时与未知外部结果下仍能保持数据一致且不重复产生副作用。

## Requirements

### Requirement: Durable intent before side effects

每次跨 SQLite、文件或宿主边界的变更 SHALL 在产生外部副作用前持久化 operation 意图（幂等键、请求摘要、绑定对象与步骤），并在继续下一步前持久化已确认结果。未完成的 Promise 或仅内存对象 MUST NOT 作为业务状态的唯一存储。

#### Scenario: Crash after intent still exposes the operation

- **WHEN** a process crashes after persisting an operation intent and before invoking the external step
- **THEN** a later open finds the non-terminal operation with its request binding and can reconcile it

#### Scenario: Result is durable before continuation

- **WHEN** an external step returns a confirmed result
- **THEN** the result and resulting state are committed before any dependent step is invoked

### Requirement: Idempotent operations and request binding

幂等键 SHALL 在所属范围内唯一；相同键且相同请求摘要 MUST 返回同一持久结果或当前状态且不重复副作用；相同键不同摘要 MUST 以 OPERATION_IDEMPOTENCY_CONFLICT 拒绝。并发同键请求 SHALL 至多产生一个有效操作。

#### Scenario: Retrying a completed operation returns its result

- **WHEN** a caller repeats the same idempotency key and payload after success
- **THEN** the stored result/status is returned and no second file or host side effect occurs

#### Scenario: Reusing a key with a different payload is rejected

- **WHEN** a caller reuses an idempotency key with a different request digest
- **THEN** the request fails with OPERATION_IDEMPOTENCY_CONFLICT and the original operation remains unchanged

#### Scenario: Concurrent duplicate requests create one operation

- **WHEN** two callers submit the same idempotency key and payload concurrently
- **THEN** exactly one operation is created and both callers observe that operation's persisted state

### Requirement: Optimistic concurrency for operations and aggregates

需要比较并交换的聚合与 operation 更新 SHALL 携带 expected revision；过期 revision MUST 返回 CONFLICT_REVISION 且不得修改数据或触发新的副作用。

#### Scenario: Stale operation update is rejected

- **WHEN** a worker attempts to update an operation using an old revision
- **THEN** it fails with CONFLICT_REVISION and no state transition or external step occurs

#### Scenario: Competing aggregate operations have one winner

- **WHEN** two operations try to change the same aggregate from the same expected revision
- **THEN** one succeeds and the other fails with CONFLICT_REVISION without partial writes

### Requirement: No long-lived database transaction across I/O

在等待文件 I/O 或宿主调用时，系统 MUST NOT 持有 SQLite 写事务、行锁或单写队列供持久等待。operation 的状态变化 SHALL 通过短事务提交，长 I/O 与宿主调用 SHALL 在事务外执行。

#### Scenario: External wait does not block unrelated persistence

- **WHEN** a fake host operation is blocked awaiting an external result
- **THEN** the database write lock is not held and an unrelated short transaction can commit

### Requirement: Unknown external outcomes are not replayed automatically

已尝试的宿主或文件操作结果 SHALL 分为 confirmed performed、confirmed not performed 或 unknown。unknown MUST 保存为 recovery_required 或同等的待恢复状态，MUST NOT 自动重发、重试副作用、重建 Session 或报告成功。

#### Scenario: Unknown follow-up becomes recovery-required

- **WHEN** a host follow-up call cannot be confirmed as sent or not sent
- **THEN** the operation records recovery_required and no automatic resend or new Session is created

#### Scenario: Confirmed failure is not success

- **WHEN** an external call definitively fails without performing its side effect
- **THEN** the operation records failure with a stable error and never reports success

### Requirement: Recovery queries evidence before repeating work

恢复服务 SHALL 在启动或显式恢复时扫描非终态 operation 与可证明归属的 staging；只重做幂等且可证实的步骤。它 SHALL 先查询已记录的外部引用或唯一标记判断结果，无法确认时保持待恢复并要求用户确认；已确认完成的步骤 MUST NOT 重做。

#### Scenario: Restart does not repeat a confirmed step

- **WHEN** an operation has a persisted confirmed result and the process restarts
- **THEN** recovery does not invoke that external step again

#### Scenario: Missing evidence keeps the operation waiting

- **WHEN** a host operation is unknown and reconciliation finds no matching external evidence
- **THEN** the operation remains recovery_required or awaiting-user-confirmation and no retry side effect occurs

#### Scenario: Found evidence completes reconciliation without resending

- **WHEN** reconciliation finds the operation's unique evidence already present in native history or recorded refs
- **THEN** it marks the step confirmed from that evidence without resending the operation

### Requirement: Cleanup is limited to proven operation ownership

清理 SHALL 仅删除记录为当前 operation 创建并可证明归属的 staging 或临时资源；MUST NOT 删除无法确认归属的文件、用户目录、数据库、备份或原生 Session。

#### Scenario: Unowned staging content is preserved

- **WHEN** recovery finds a file under a staging area without an ownership record for the operation
- **THEN** the file is preserved and the condition is reported for review

#### Scenario: Owned staging is reclaimed safely

- **WHEN** an operation's terminal/recovery state proves it created a specific staging resource and no commit uses it
- **THEN** recovery may remove only that recorded resource and no other file

### Requirement: Auditable and repeatable reconciliation

对账与恢复动作 SHALL 追加 audit event，记录 operation ID、前后状态或引用、原因与结果，且 MUST NOT 包含用户内容或凭证。重复运行恢复 SHALL 幂等，不产生重复副作用或重复终态转换。

#### Scenario: Recovery appends an audit trail

- **WHEN** recovery changes an operation's state or resolves an unknown outcome
- **THEN** an append-only audit event records the operation, before/after state and reason without sensitive content

#### Scenario: Repeated reconciliation is safe

- **WHEN** reconciliation runs twice without new external evidence
- **THEN** the second run makes no additional state change, external call or cleanup
