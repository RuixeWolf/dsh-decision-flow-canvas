# workflow-management Specification

## Purpose

定义 P2 中 DSH Workspace 内工作流的选择、确认、创建、列表与详情行为，以及工作根的授权位置和持久化创建/恢复边界。

## Requirements

### Requirement: Authorized workspace and work-root selection

创建工作流前，用户 SHALL 明确选择已有已注册 DSH Workspace，或通过官方目录选择器选取空目录并注册为专用 Workspace。两种方式都 MUST 在写入前显示并确认工作根 `<workspace>/.decision-flow/workflows/<workflow-id>`；插件 MUST NOT 修改项目配置、`.gitignore` 或其他跟踪文件，也 MUST NOT 扫描未授权目录。

#### Scenario: Existing workspace is confirmed before writing

- **WHEN** the user chooses a registered workspace as the workflow location
- **THEN** the UI shows that workspace and the exact planned work root, and no workflow directory or database is written before confirmation

#### Scenario: Dedicated workspace uses an empty registered folder

- **WHEN** the user selects an existing empty directory through the official directory picker and confirms
- **THEN** that directory is registered through the official Workspace API and the same `.decision-flow/workflows/<workflow-id>` layout is used inside it, without deleting or creating Workspace registrations implicitly

#### Scenario: Existing project content is not modified

- **WHEN** a workflow is created in an existing Workspace
- **THEN** only the confirmed workflow root under `.decision-flow/workflows/<workflow-id>` is created; project configuration, `.gitignore`, tracked files and unrelated directories remain unchanged

#### Scenario: Unsafe work root fails closed

- **WHEN** the workspace directory is missing, the workflow path escapes it, a link/junction is encountered, or the planned root collides with existing content
- **THEN** creation fails with a stable safe-path or conflict error and nothing outside the authorized workspace is written

### Requirement: Blank workflow creation with minimal metadata

用户 SHALL 能创建无模板的空白工作流，包含名称、可选说明、默认实施/验收模式与零个或多个有序阶段名称；阶段只是可选标签，不强制执行顺序。P2 的阶段仅可在创建时录入名称，MUST NOT 提供模板或阶段后续编辑；默认实施/验收模式在 P4 前只持久化，不执行门禁。

#### Scenario: Blank workflow without stages is created

- **WHEN** the user creates a workflow with a valid title, optional description, gate defaults and no stages
- **THEN** an active blank workflow exists with no template applied, no stages, no root node and no native Session

#### Scenario: Optional ordered stages are recorded

- **WHEN** the user supplies distinct stage names in a specific order
- **THEN** the stages are stored and returned in that order, and a later root node may select one of them or remain unassigned

#### Scenario: Invalid metadata is rejected

- **WHEN** the title is empty or overlong, a stage name is empty or duplicated, or a gate mode is invalid
- **THEN** creation fails with a stable validation error and no workflow is written

#### Scenario: Templates and later stage editing are unavailable

- **WHEN** the user remains inside P2 workflow management
- **THEN** no template selection, template import/export, stage rename, reorder or deletion is offered as an available action

### Requirement: Durable idempotent workflow creation and recovery

创建工作流 SHALL 按幂等键持久化意图，在受控 staging 中建立目录与权威 Workflow 数据库，再以同卷且不覆盖的发布登记 locator。同键重复请求 MUST 返回同一结果且不产生第二个工作流；崩溃或结果未知 MUST 可恢复或明确报告，MUST NOT 让半成品显示为可用，也 MUST NOT 静默覆盖或重建缺失数据库。

#### Scenario: Repeating a successful create is idempotent

- **WHEN** the same idempotency key and payload are submitted again after a workflow was created
- **THEN** the same workflow id and work root are returned and no second directory or database is created

#### Scenario: Reusing a key with another payload conflicts

- **WHEN** the same idempotency key is submitted with a different payload
- **THEN** the request fails with OPERATION_IDEMPOTENCY_CONFLICT and the original workflow and intent remain unchanged

#### Scenario: Concurrent creation commits at most once

- **WHEN** two requests race to create the same key or the same work root
- **THEN** at most one workflow is published and the other observes the same result or a stable conflict without duplicate database or locator

#### Scenario: Interrupted creation is reconciled without false readiness

- **WHEN** the process stops before or after staging publication, after directory rename, or before the locator is finalized
- **THEN** recovery uses persisted intent and owned-resource evidence to complete or report an explicit non-ready state, and never publishes a second copy or reports success from a missing database

### Requirement: Workflow list, search and detail across workspaces

工作流列表 SHALL 覆盖所有已记录 Workspace 中的工作流，显示所属 Workspace，并可按 Workspace、名称、生命周期和最近修改检索/排序。列表 MUST 使用可刷新但非权威的缓存，MUST NOT 为列举而打开或迁移所有 Workflow 数据库；打开详情 MUST 只打开并迁移该目标 Workflow 数据库。

#### Scenario: All known workspaces can be browsed

- **WHEN** workflows exist in more than one known Workspace
- **THEN** the default list shows workflows from all known Workspaces with their Workspace names and allows filtering or grouping by Workspace

#### Scenario: Listing does not migrate unopened workflows

- **WHEN** a workflow list is loaded while some workflow databases use an older schema
- **THEN** those databases remain unchanged until each workflow is actually opened

#### Scenario: Opening detail refreshes authoritative metadata

- **WHEN** the user opens one workflow
- **THEN** only that workflow database is opened/migrated and its title, description, work root, stages, gate defaults and timestamps are read from the authoritative database and reflected into list caches

#### Scenario: Missing or corrupt workflow database is reported

- **WHEN** an indexed workflow's database is missing, corrupt or has an unsupported schema
- **THEN** the UI reports the recovery error and preserves the locator and files instead of creating an empty replacement or deleting the workflow

#### Scenario: Cache never overrides authoritative detail

- **WHEN** a cached list label, lifecycle or modified time differs from the opened workflow database
- **THEN** detail displays the database values and refreshes the cache without rewriting business state

### Requirement: Truthful empty, error and unavailable states

列表、创建与详情界面 SHALL 区分加载中、空、失败与未启用状态，并给出可执行的重试或下一步；P2 未实现的模板、阶段编辑、复制、派发、决策、产物、发布等动作 MUST NOT 作为可用操作显示。所有错误 MUST 本地化并说明可否重试。

#### Scenario: Empty states suggest the next valid step

- **WHEN** no workflow exists or an open workflow has no root node
- **THEN** the UI distinguishes these empty states and offers create-workflow or create-initial-node respectively, without fabricating a workflow or node

#### Scenario: Load failure is not shown as empty

- **WHEN** loading the workflow list or a workflow detail fails
- **THEN** the UI shows a localized error with retry where safe and does not present the failure as an empty repository

#### Scenario: Future capabilities are not actionable

- **WHEN** P2 screens mention or reserve space for later capabilities
- **THEN** those actions are not enabled or clickable, and a user-visible reason states that the capability is not available in this phase
