# platform-contracts Specification

## Purpose

定义宿主集成、能力声明、边界 DTO、错误本地化与结构化日志的共享契约，使 P1 后续的持久化、文件安全和 P2 宿主接入使用同一套可验证的边界语义。

## Requirements

### Requirement: Evidence-based capability reporting

能力报告 SHALL 记录被实际验证的 DSH Desktop 版本，并将每项能力标为 yes、partial、no 或 unknown。`yes` MUST 只用于已在报告所指目标版本实际执行、且在该报告声明的已测试范围内成立的能力，并 MUST 在 `limits` 保留验证范围与限制。未在目标版本执行的能力 MUST 保持 unknown 或 partial；历史 rc.1 证据 MUST NOT 被表述为 rc.2 证据。

#### Scenario: Capability report records the tested host and limitations

- **WHEN** the rc.2 capability report is produced after the required revalidation
- **THEN** it identifies DSH 0.4.0-rc.2 and marks safe-boundary Fork as partial with its limitation recorded

#### Scenario: Untested capability is not promoted

- **WHEN** a capability has no executed evidence on the recorded target version
- **THEN** its status remains unknown or partial and the report makes no compatibility claim for it

#### Scenario: Limited capability is not reported as yes

- **WHEN** only native jump is verified for conversation integration and embedding is not
- **THEN** native jump may be yes within its recorded scope while embedded conversation is not reported as yes

#### Scenario: Historical evidence stays scoped

- **WHEN** the capability report cites the earlier rc.1 runtime probe
- **THEN** that evidence is labelled as historical rc.1 evidence and is not used alone to claim rc.2 support

### Requirement: Capability-gated host operations

每个 HostAdapter 操作 SHALL 检查其所需能力。未支持或尚未接入的操作 MUST 以 CAPABILITY_UNAVAILABLE 失败；受限能力 MUST 暴露限制原因，MUST NOT 静默按完整能力执行。

#### Scenario: Unwired skeleton operation fails explicitly

- **WHEN** a caller invokes session creation on the P1 real driver skeleton before host wiring exists
- **THEN** the operation fails with CAPABILITY_UNAVAILABLE and no Session is created

#### Scenario: Partial Fork is restricted to its verified boundary

- **WHEN** a Fork request requires a cut point outside the verified quiet committed boundary
- **THEN** the adapter rejects it with CAPABILITY_UNAVAILABLE instead of attempting a best-effort Fork

### Requirement: Stable HostAdapter session and run semantics

HostAdapter 契约 SHALL 覆盖会话创建、Fork、读取、运行状态、事件订阅、follow-up、取消、等待 idle 与原生跳转，并使用项目自有类型。取消被接受 MUST NOT 等同于 idle；未知运行状态 MUST NOT 映射为 idle；订阅 MUST 返回可重复调用且释放资源的 disposer。

#### Scenario: Accepted cancellation is not idle

- **WHEN** the host accepts a cancel request but has not confirmed idle and closed writes
- **THEN** the adapter does not report idle and copy or snapshot guards remain closed

#### Scenario: Unknown run state is not idle

- **WHEN** the host query yields no recognized run state
- **THEN** the adapter reports an unknown state rather than idle

#### Scenario: Subscription disposal is idempotent

- **WHEN** a subscription disposer is called more than once
- **THEN** the subscription is removed once and no error or duplicate event delivery results

### Requirement: Explicit host and permission failures

宿主失败 SHALL 映射到稳定错误：权限拒绝→PERMISSION_DENIED，缺失会话→MISSING_NATIVE_SESSION，无法确认的外部结果→NATIVE_OUTCOME_UNKNOWN。缺失会话查询 `readSession` MAY 返回 `null`；其余需要已存在会话的操作 MUST 以 `MISSING_NATIVE_SESSION` 失败。对未知结果，adapter MUST NOT 自动重试、重发、重建或报告成功。

#### Scenario: Permission denial has a stable code

- **WHEN** the host denies a requested operation for permission reasons
- **THEN** the adapter returns PERMISSION_DENIED without leaking raw host exceptions

#### Scenario: Unknown follow-up outcome is not resent

- **WHEN** a follow-up send result cannot be confirmed
- **THEN** the adapter returns NATIVE_OUTCOME_UNKNOWN and performs no automatic resend or Session creation

### Requirement: Navigation and embedding are independent capabilities

原生会话跳转与内嵌会话 SHALL 作为独立能力报告和约定。原生跳转成功 MUST NOT 被解释为内嵌历史、流式或权限同步已验证；P1 adapter MUST NOT 声称或提供受支持的内嵌会话操作。

#### Scenario: Native jump does not imply embedding

- **WHEN** the capability report marks native jump as yes
- **THEN** embedded conversation remains unverified/unknown and no embedded-conversation operation is exposed as supported

### Requirement: Strict boundary DTO validation

UI/API 与宿主边界 DTO SHALL 使用运行时 schema 校验，拒绝未知字段和非法形状后再进入领域逻辑。被接受的 DTO SHALL 是 JSON 安全且独立于数据库行；校验失败 MUST 返回 INVALID_REQUEST 且不得调用领域变更。

#### Scenario: Unknown fields are rejected

- **WHEN** a caller supplies a DTO with an undeclared field
- **THEN** validation fails with INVALID_REQUEST and no domain mutation runs

#### Scenario: Invalid shapes and stale rows do not leak through DTOs

- **WHEN** a DTO carries a non-string ID or a database-shaped row object
- **THEN** validation rejects it and the accepted DTO type remains JSON-safe

### Requirement: Stable errors with bilingual messages

每个 P1 错误码 SHALL 具有稳定机器标识、安全类型化参数，以及 zh-CN 与 en 的消息键。本地化 MUST NOT 翻译用户提供的内容或改变错误码；缺少任一语言目录条目或重复键 MUST 使测试失败。

#### Scenario: Every error code is localized twice

- **WHEN** the error catalog is validated
- **THEN** every P1 code has exactly one zh-CN entry and one en entry and machine codes are unchanged across locales

#### Scenario: User content is preserved

- **WHEN** an error message references a user-supplied title or file name
- **THEN** localization leaves that user content untranslated

### Requirement: Privacy-preserving structured logging

结构化日志 SHALL 仅包含 allowlist 元数据，例如 operationId、聚合 ID、phase、health、相对路径键和错误码。日志 MUST NOT 包含 prompt、answer、note、goal、文件内容、凭证或绝对用户路径；日志输出失败 MUST NOT 改变业务操作结果。

#### Scenario: Logs exclude sensitive content

- **WHEN** a domain or adapter operation logs a failure
- **THEN** the captured record contains allowlisted identifiers and error codes but no prompts, answers, notes, file contents or absolute user paths

#### Scenario: Logging failure does not alter the operation result

- **WHEN** the configured log sink throws while recording an event
- **THEN** the business operation returns its original success or failure result and the logging failure is isolated

### Requirement: Deterministic fake HostAdapter

测试用 fake HostAdapter SHALL 支持注入能力报告、ID、时钟、脚本化结果与故障，且 MUST NOT 修改真实宿主或用户文件。Fake 的失败和未知结果 MUST 使用与正式契约相同的稳定错误映射。

#### Scenario: Fake produces deterministic outcomes

- **WHEN** a test injects a fixed capability report, IDs, clock and scripted unknown follow-up result
- **THEN** repeated runs produce identical IDs, timestamps, states and NATIVE_OUTCOME_UNKNOWN errors

#### Scenario: Fake never touches real host state

- **WHEN** a test exercises fake session creation, fork, cancel or follow-up
- **THEN** only in-memory fake state changes and no real Session or user file is modified
