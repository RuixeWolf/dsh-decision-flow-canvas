# workflow-domain Specification

## Purpose

定义与宿主无关的工作流领域契约，使节点身份、状态、lineage、候选组及决策/门禁规则在 UI、SQLite 与 DSH 集成出现之前即可独立验证并保持一致。

## Requirements

### Requirement: Stable identity and opaque native references

业务 ID SHALL 由注入的生成器产生并在系统内唯一；原生 Session ID SHALL 作为宿主签发的不透明值保存。原生 Session 缺失时 MUST 保留原 ID，MUST NOT 自动绑定到其他 Session。

#### Scenario: Business identifiers are distinct

- **WHEN** two aggregates are created through the injected generator
- **THEN** each receives a distinct UUID business identifier

#### Scenario: Missing native Session keeps its reference

- **WHEN** a node's native Session is reported missing
- **THEN** the node retains its original native reference and no automatic replacement binding is produced

### Requirement: Optimistic aggregate revisions

可变的领域聚合 SHALL 持有非负 revision。一次成功变更 SHALL 使 revision 恰好增加 1；携带过期 expectedRevision 的变更 MUST 以 CONFLICT_REVISION 拒绝，且不得应用该变更的任何部分。

#### Scenario: Successful mutation advances the revision

- **WHEN** a mutation succeeds with the current expected revision
- **THEN** the aggregate revision increases by exactly one

#### Scenario: Stale mutation is rejected atomically

- **WHEN** a mutation supplies an expected revision older than the stored revision
- **THEN** it fails with CONFLICT_REVISION and no field of the aggregate changes

### Requirement: Controlled node phase transitions

节点 phase SHALL 仅按设计中发布的 P1 转换表变化，非法转换 MUST 以 INVALID_TRANSITION 拒绝。paused SHALL 保存 resumePhase，failed SHALL 保存失败前 phase；completed MUST NOT 原地转回可编辑 phase。

#### Scenario: Allowed phase transition succeeds

- **WHEN** an analyzing node moves to awaiting_decisions
- **THEN** the transition is accepted and the node stores awaiting_decisions

#### Scenario: Completed node cannot be reopened in place

- **WHEN** a completed node attempts to transition to analyzing
- **THEN** the transition fails with INVALID_TRANSITION

#### Scenario: Paused and failed states retain their origin

- **WHEN** a node enters paused or failed from an active phase
- **THEN** it records the phase to resume or the phase that failed

### Requirement: Independent state dimensions

节点 phase、health、archive 标志和 workflow lifecycle SHALL 独立表示与判断，归档 MUST NOT 覆盖 phase 或 health。活动运行、非 ok health 或未关闭写入 SHALL 使需要静止或完整性的操作不可通过。

#### Scenario: Archiving preserves node state

- **WHEN** a completed node is archived
- **THEN** its phase remains completed and its health is unchanged

#### Scenario: Unhealthy node blocks integrity-dependent work

- **WHEN** a node has health integrity_mismatch or recovery_required
- **THEN** operations requiring an intact node are rejected with NODE_UNHEALTHY

### Requirement: Immutable and acyclic lineage

workflowId、parentNodeId、sourceNodeId、candidateGroupId、stageId 在节点创建后 SHALL 不可变。nativeSessionId 在 provisioning 阶段 MAY 从空值首次绑定一次；一旦非空 MUST 不可替换或清空；原生 Session 缺失时 MUST 保留原引用。parent 与 source SHALL 指向同一 workflow 中已存在的节点、MUST NOT 指向自身，组合 lineage MUST 无环。

#### Scenario: Cross-workflow lineage is rejected

- **WHEN** a node references a parent or source from another workflow
- **THEN** the operation fails with LINEAGE_INVALID

#### Scenario: Lineage mutation is rejected

- **WHEN** an attempt changes a node's parent, source, workflow, group or stage, or replaces or clears an already-bound native Session reference
- **THEN** it fails with RELATION_IMMUTABLE

#### Scenario: Native Session reference binds once during provisioning

- **WHEN** a node in provisioning binds its native Session reference for the first time
- **THEN** the binding succeeds and is retained by the node
- **AND** any later replacement or clearing, or a first binding outside provisioning, fails with RELATION_IMMUTABLE

#### Scenario: Cyclic lineage is rejected

- **WHEN** a proposed parent or source reference would make the lineage cyclic
- **THEN** the operation fails with LINEAGE_INVALID

### Requirement: Derived dispatch and copy edges

系统 SHALL 在读取时从节点字段派生边：parentNodeId 存在且 sourceNodeId 为空时产生实线，sourceNodeId 存在时产生指向目标的虚线。边 MUST NOT 持久化；复制节点保留 parentNodeId 但 MUST NOT 额外产生来自 parent 的实线，无关同级节点之间 MUST NOT 产生边。

#### Scenario: Dispatch and copy edges follow lineage

- **WHEN** R dispatches A, A copies to B, B copies to C, R dispatches D, and B dispatches E
- **THEN** R→A, R→D and B→E are solid, A⇢B and B⇢C are dashed, and R→B and R→C are absent

#### Scenario: Unrelated siblings have no edge

- **WHEN** two nodes share a parent but have no source relation
- **THEN** no edge is projected between them

### Requirement: Quiescent copy and strict dispatch eligibility

复制 SHALL 仅在源节点静止、无活动运行、写入已关闭且无完整性异常时允许；派发子级 SHALL 仅在源节点 completed 且交接有效时允许。非完成或无效交接 MUST 分别以 NODE_NOT_COMPLETED 或 HANDOFF_INVALID 拒绝，首选标记 MUST NOT 成为派发前提。

#### Scenario: Active node cannot be copied

- **WHEN** a node has an active run or an open file write
- **THEN** copying it fails with NODE_BUSY

#### Scenario: Invalid handoff blocks dispatch

- **WHEN** a completed node has an invalid or stale handoff
- **THEN** dispatching a child fails with HANDOFF_INVALID

#### Scenario: Non-preferred completed node can dispatch

- **WHEN** a completed node with a valid handoff is not the preferred member of its group
- **THEN** dispatching a child from it is permitted

### Requirement: Copy preserves lineage context

复制节点 SHALL 保留源的 parent、候选组和 stage，并使新节点的 sourceNodeId 等于源 ID、parentNodeId 等于源的 parent。若目标组、stage 或 parent 与源不一致，操作 MUST 以 LINEAGE_INVALID 拒绝。

#### Scenario: Copy of a dispatched node retains its parent

- **WHEN** dispatched node A is copied to B
- **THEN** B keeps A's parentNodeId and records A as sourceNodeId

#### Scenario: Mismatched copy context is rejected

- **WHEN** a copy supplies a candidate group, stage or parent different from its source
- **THEN** the operation fails with LINEAGE_INVALID

### Requirement: Candidate group membership and single preferred member

每个节点 SHALL 属于一个持久候选组。每组 SHALL 有 0 或 1 个首选节点；首选 MUST 是当前成员，切换首选 SHALL 增加组 revision，且 MUST NOT 改变验收、历史或其他成员继续推进的资格。

#### Scenario: Non-member cannot become preferred

- **WHEN** a group attempts to mark a node from another group as its preferred node
- **THEN** the operation fails with CANDIDATE_GROUP_INVALID

#### Scenario: Concurrent preferred changes have one winner

- **WHEN** two callers change a group's preferred node using the same expected group revision
- **THEN** one change succeeds and the other fails with CONFLICT_REVISION

#### Scenario: Preferred changes do not grant acceptance

- **WHEN** the preferred flag moves to another member
- **THEN** node acceptance, history and completed state remain unchanged

### Requirement: Valid structured decision answers

选项回答 MUST 引用存在的选项，自定义回答 MUST 非空，且一条决策仅支持一个主要选择。跳过和延后 SHALL 仅允许用于可选且非阻塞的问题，并 MUST 附带原因；必需阻塞问题 MUST NOT 被跳过或延后。

#### Scenario: Invalid answer values are rejected

- **WHEN** an answer selects a missing option or supplies an empty custom answer
- **THEN** it fails with DECISION_ANSWER_INVALID

#### Scenario: Required blocking decision cannot be skipped

- **WHEN** a required blocking decision is submitted as skip or defer
- **THEN** the submission fails with DECISION_ANSWER_INVALID

#### Scenario: Optional decision can be deferred with a reason

- **WHEN** an optional non-blocking decision is deferred with a non-empty reason
- **THEN** the deferral is accepted and the reason is retained

### Requirement: Blocking decisions cannot be bypassed

存在未解决的阻塞决策时，实施与验收门禁 MUST 以 UNRESOLVED_DECISIONS 拒绝；自动模式 MUST NOT 自动选择推荐项、跳过或替用户回答。

#### Scenario: Automatic implementation does not bypass unresolved decisions

- **WHEN** automatic implementation is requested while a required blocking decision remains unresolved
- **THEN** the request fails with UNRESOLVED_DECISIONS

#### Scenario: Recommendation is never selected automatically

- **WHEN** a blocking decision has a recommended option and no explicit answer
- **THEN** no answer is recorded and the decision remains unresolved

### Requirement: Inherited decisions and revision invalidation

继承决策 SHALL 只读；尝试修改 MUST 以 DECISION_READONLY 拒绝。修改本地决策 SHALL 递增决策 revision，并使依赖旧 revision 的实施门禁、验收门禁、manifest 与 handoff 失效，同时保留历史版本与既有快照。

#### Scenario: Inherited decision cannot be modified

- **WHEN** a caller attempts to edit an inherited decision
- **THEN** the operation fails with DECISION_READONLY and the source snapshot is unchanged

#### Scenario: Local decision edit invalidates dependent artifacts

- **WHEN** a local decision is modified before completion
- **THEN** its revision increases, prior gates become stale and current manifest and handoff are marked stale

#### Scenario: Historical versions remain available

- **WHEN** a decision edit invalidates current artifacts
- **THEN** the previous decision versions and completed snapshots remain readable and unchanged

### Requirement: Independent implementation and acceptance gates

实施模式和验收模式 SHALL 分别独立为 manual 或 automatic，且默认 manual。两种模式 MUST 经过同一组 guard：实施要求无未解决阻塞决策且计划绑定当前决策 revision；验收要求当前有效 manifest、handoff 与验收证据。

#### Scenario: Automatic acceptance still requires evidence

- **WHEN** automatic acceptance is requested without current acceptance evidence
- **THEN** the gate rejects the request and no completed snapshot is produced

#### Scenario: Stale decision revision cannot pass a gate

- **WHEN** an implementation or acceptance request binds an older decision revision
- **THEN** the gate rejects it with GATE_STALE

#### Scenario: Modes are independent

- **WHEN** a node uses manual implementation and automatic acceptance
- **THEN** both settings are accepted independently and each still passes all mandatory guards

### Requirement: Completed node lock and workflow completion

completed 节点 SHALL 拒绝原地业务修改（决策、实施、产物、交接），仅允许查看、导出、派发、复制、修改组首选与归档等不改变节点内容的动作。workflow completed SHALL 拒绝新增业务写入；reopen MUST NOT 解锁 completed 节点。

#### Scenario: Completed node rejects in-place edits

- **WHEN** a caller attempts to change a completed node's decisions, implementation, artifacts or handoff
- **THEN** the operation fails with NODE_LOCKED and the completed snapshot is unchanged

#### Scenario: Copy is the route to further modification

- **WHEN** a user needs to change a completed node's content
- **THEN** a new copy can be created while the source remains completed and unchanged

#### Scenario: Workflow reopen does not unlock completed nodes

- **WHEN** a completed workflow is reopened
- **THEN** new workflow work is allowed but previously completed nodes remain locked
