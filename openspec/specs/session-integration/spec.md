# session-integration Specification

## Purpose

定义 P2 根节点从目录准备、只读原生 Session 唯一绑定、未知结果恢复到状态呈现与原生跳转的用户可见行为和安全边界。

## Requirements

### Requirement: Single initial root with durable intent

每个工作流 SHALL 至多有一个 parentNodeId 与 sourceNodeId 都为空的初始根节点。创建根节点 SHALL 在目录或宿主副作用前持久化节点意图与幂等操作；重复请求 MUST 返回同一持久状态，并发或再次创建 MUST NOT 产生第二个根节点或 Session。

#### Scenario: First root enters provisioning once

- **WHEN** the user submits the initial node from an empty workflow
- **THEN** one root candidate group, one root node in provisioning and one durable operation are recorded before host or file side effects

#### Scenario: Repeating the same request is idempotent

- **WHEN** the same create-root idempotency key and payload are submitted again
- **THEN** the existing operation/root state is returned and no second root node or native Session is created

#### Scenario: Concurrent or additional root creation is rejected

- **WHEN** two create-root requests race or a root already exists
- **THEN** at most one initial root exists and the other request fails with the stable single-root/conflict error without creating another node or Session

#### Scenario: Root metadata is captured

- **WHEN** the root is created with a title, goal, optional constraints and optional stage
- **THEN** those fields are stored on the root node and the chosen stage must be one of the workflow's stages when present

### Requirement: Safe node directory layout and publication

根节点准备 SHALL 在节点私有目录 `nodes/<node-id>/` 下创建 `agent/artifacts`、`agent/work` 及受保护的同级 `inputs/`、`handoff/` 等目录。创建与发布 MUST 使用 SafeFileStore 的归属、路径、链接和同卷无覆盖约束，MUST NOT 写入其他节点、工作流根之外或向 Agent 暴露 staging。

#### Scenario: Node directory tree has the verified enclosure layout

- **WHEN** a root node is prepared successfully
- **THEN** its node directory contains the `agent/artifacts` and `agent/work` enclosure plus protected sibling directories, initially empty, and no file outside the workflow root is created

#### Scenario: Unsafe path or collision fails closed

- **WHEN** a target path escapes the authorized workflow root, encounters a link/junction, or already exists or collides by normalized name
- **THEN** preparation fails with a stable safe-path or conflict error, preserves existing content and marks nothing ready

#### Scenario: Only proven owned staging is cleaned

- **WHEN** preparation fails or is interrupted with a staging tree
- **THEN** recovery may remove only staging proven owned by that operation and preserves unowned content, snapshots and unknown items with a report

### Requirement: Read-only native Session preparation and unique binding

根节点 SHALL 仅通过公开宿主接口取得原生 Session，并以宿主实际返回的 ID 为准。在节点就绪前 MUST 立即应用只读沙箱模式、将工作目录设为已验证的 `agent/` 目录并复核真实路径与模式，再通过唯一绑定协议登记；P2 MUST NOT 发送任务/prompt 或启动运行。

#### Scenario: Session is bound only after read-only and directory verification

- **WHEN** the host returns a Session ID, read-only mode is applied and confirmed, and the node-directory binding verifies
- **THEN** the actual ID is uniquely bound and the node may enter draft, with no prompt sent and no run started

#### Scenario: Host-returned identity is authoritative

- **WHEN** the host returns an ID different from any suggested value
- **THEN** only the returned ID is recorded, verified and bound, never the suggested ID

#### Scenario: Incomplete preparation never becomes ready

- **WHEN** read-only mode cannot be applied, the working directory is unsafe or unverified, or unique binding fails
- **THEN** the node remains non-draft in an explicit failure/recovery state, no second Session is created by that attempt, and no prompt is sent

#### Scenario: Conflicting native identity is rejected

- **WHEN** the returned Session ID is already bound to another workflow or node
- **THEN** the binding is rejected with NATIVE_SESSION_ALREADY_BOUND and no existing binding is overwritten or silently reassigned

### Requirement: Preflight and evidence-based recovery of unknown outcomes

产生宿主副作用前 SHALL 确认全局 Session 绑定登记表完整。创建结果或 `sessionId` 未知时 MUST 保持 recovery_required，MUST NOT 自动重发或新建 Session。恢复 MUST 先使用已记录 ID 与本地/宿主安全证据；无法确认时 MUST 等待用户明确确认候选或确认未创建后的显式重试。

#### Scenario: Incomplete binding registry blocks before native creation

- **WHEN** the binding registry is incomplete at root-creation time
- **THEN** creation fails before calling native Session creation, reports BINDING_REGISTRY_INCOMPLETE, and creates no native Session or unpaired node files

#### Scenario: Unknown outcome is not retried automatically

- **WHEN** native creation times out, the process crashes before the ID is persisted, or the host reports an unresolved outcome
- **THEN** the operation and node remain in an explicit recovery-required state, no automatic create retry or prompt occurs, and the workflow does not present the root as ready

#### Scenario: Recorded identity or host evidence resumes safely

- **WHEN** recovery finds a persisted native ID, binding evidence, or a structured error containing a created Session ID
- **THEN** it verifies and continues preparation/binding on that same Session without calling create again and records the reconciliation

#### Scenario: Unidentified Sessions require explicit user adoption

- **WHEN** no ID was persisted and the same Workspace contains unbound Sessions created after the intent
- **THEN** they may be listed as candidates, none is adopted automatically, and only explicit user confirmation binds the chosen actual ID

#### Scenario: Retry requires evidence and reuses the root

- **WHEN** host evidence or the user's explicit post-check confirmation establishes that no Session was created
- **THEN** only that confirmed not-created case permits an explicit retry, which reuses the same root node and never creates a second initial root

#### Scenario: Orphan resources are preserved

- **WHEN** a Session, directory or staging item cannot be proven owned or resolved
- **THEN** it is retained and reported, not deleted or rebound automatically

### Requirement: Native status, read-only drift and missing-Session handling

节点界面 SHALL 分开显示业务 phase 与原生状态，区分冷存储、空闲、运行中、等待输入、未知和缺失；MUST NOT 把冷存储当缺失、把未知当空闲或把运行中当可操作。缺失时 MUST 保留原 ID 与占用、标记 native_missing、保留业务数据、禁用跳转且不得重建或改绑。若已准备好的根 Session 不再处于只读模式，MUST 明确警示且不得声称 P2 提供执行保护。

#### Scenario: Cold storage is not missing

- **WHEN** a recorded Session is stored but not loaded into a live Agent
- **THEN** the UI shows an explicit cold/stored status rather than missing, and keeps the recorded binding

#### Scenario: Live native states are distinct

- **WHEN** native state reports idle, running, waiting for native input, or an unrecognized state
- **THEN** the UI maps each to its own label and never maps an unknown/query-failed state to idle

#### Scenario: Missing Session preserves business data

- **WHEN** the recorded Session is authoritatively reported missing
- **THEN** the node keeps its original native ID and reservation, shows native_missing, disables native jump, preserves business data and does not create or bind a replacement

#### Scenario: Read-only drift is disclosed

- **WHEN** a prepared root Session's effective sandbox mode is observed to be no longer read-only
- **THEN** the node shows an explicit warning that P2's read-only posture is no longer in effect and makes no claim of P4-grade write protection

#### Scenario: Native write protection is not overstated

- **WHEN** a P2 root Session is shown as prepared or draft
- **THEN** the UI does not claim that Agent execution has completed P4 tool/guard isolation or that native Session content is immutable

### Requirement: Client-only native Session navigation

节点原生跳转 SHALL 只在已绑定且当前可用的 Session 上可用，由 Client 在刷新自身会话目录并确认目标 ID 可见后调用官方原生导航服务。跳转 MUST 打开同一原生 Session ID，MUST NOT 创建/修改 Session、发送消息或以内嵌/自绘聊天替代；不可用或失败 MUST 明示。

#### Scenario: Native jump opens the same available Session

- **WHEN** the user requests native jump for a node whose Session is confirmed available
- **THEN** the Client refreshes its catalogue, confirms the target ID, and calls the official native navigation service to open that same Session without sending a prompt or creating another Session

#### Scenario: Freshly created Session is refreshed into the Client catalogue

- **WHEN** a newly bound Session is not yet present in the Client's session catalogue
- **THEN** the Client refreshes/waits for that exact ID before navigating and reports an explicit error if it still cannot be opened, without duplicating the Session

#### Scenario: Missing or unavailable navigation is disabled explicitly

- **WHEN** the Session is missing, the node has no bound ID, or native navigation is unavailable
- **THEN** the jump action is disabled or fails with a localized reason and the plugin never falls back to a custom chat or embedded imitation

#### Scenario: Embedded conversation is not claimed

- **WHEN** node detail presents Session integration in P2
- **THEN** it provides only native navigation/status and does not render or claim an embedded conversation with synchronized history, streaming and permission state
