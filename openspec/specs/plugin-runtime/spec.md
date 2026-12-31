# plugin-runtime Specification

## Purpose

定义 Decision Flow Canvas 在官方 DSH Desktop 中作为可安装 Host/Client 插件运行所需的版本证据、公开集成、受限 Remote 边界与基础客户端能力。

## Requirements

### Requirement: Installable version-matched plugin bundle

插件 SHALL 以官方 DSH Desktop bundle 形式安装和运行，目标版本 MUST 与报告中已实际测试的宿主版本一致。打包产物 MUST 包含 Host 入口、生成的 Remote 贡献、Client bundle、bundle patch、图标、双语元数据与运行时依赖，且 MUST NOT 包含探针、测试数据、用户内容或凭证。

#### Scenario: Packed build installs and activates

- **WHEN** a packed build is installed through the official plugin manager on the tested Desktop release
- **THEN** its Host service and Client contributions activate, and the install result is recorded separately from build success

#### Scenario: Packed artifact is self-contained

- **WHEN** the publishable tarball or pack dry-run is inspected
- **THEN** every required runtime file is present and probes, tests, user content and credentials are absent

### Requirement: Lifecycle cleanup without user data loss

禁用或卸载插件 SHALL 移除其 Host 监听、Client slot、样式和 Remote 贡献；重新启用或重启 MUST 恢复贡献。资源释放 MUST NOT 删除产品数据目录、用户文件或原生 Session。

#### Scenario: Disable and uninstall remove contributions

- **WHEN** the plugin is disabled or uninstalled
- **THEN** its sidebar entry, main panel, injected styles, Host listeners and Remote contributions are no longer present

#### Scenario: Re-enable and restart restore contributions

- **WHEN** the plugin is re-enabled or Desktop is restarted with it enabled
- **THEN** the Host service and Client contributions return without leaving duplicate entries or style nodes

#### Scenario: Data survives lifecycle changes

- **WHEN** the plugin is disabled, uninstalled or reinstalled
- **THEN** existing product data and native Sessions remain untouched

### Requirement: Evidence-bounded host capability gating

运行时 SHALL 只对在报告所指目标宿主版本上实际执行通过的能力报告可用；rc.1 证据 MUST NOT 被当作 rc.2 结果。依赖未验证或失败能力的功能 MUST 禁用并返回稳定原因，不得降级到默认权限或盲目重试。

#### Scenario: Capability report reflects the tested host

- **WHEN** the foundation runs on DSH Desktop 0.4.0-rc.2
- **THEN** its capability report identifies that version and does not mark an rc.2-untested capability as yes

#### Scenario: Unavailable capability disables dependent behavior

- **WHEN** a required host capability is unverified or fails on rc.2
- **THEN** the dependent surface is disabled with a stable reason and performs no fallback write or Session creation

### Requirement: Public host integration boundary

Host 集成 SHALL 只调用目标版本公开的 Cordis 服务或官方包接口，覆盖 Workspace 发现、Session 创建/读取/状态、工作目录、沙箱模式与可导航目标。所有调用 MUST 经过能力检查与稳定错误映射，并 MUST NOT 修改宿主源码、数据库、历史或私有数据。

#### Scenario: Public workspace and Session calls produce project results

- **WHEN** the adapter invokes supported Workspace or Session operations on rc.2
- **THEN** the result is mapped to project-owned DTOs using host-issued identities and observed state

#### Scenario: Absent public service fails explicitly

- **WHEN** a required public service is missing or unavailable
- **THEN** the operation returns an explicit capability error and does not fall back to private host files, databases or internal imports

#### Scenario: Host failures are sanitized

- **WHEN** a host call throws or rejects
- **THEN** the adapter returns a stable error code and safe parameters without raw host stacks, credentials or user content

### Requirement: Native Session read-only directory preparation

Session 准备原语 SHALL 使用宿主实际返回的 Session ID，并在报告就绪前应用只读沙箱模式、将工作目录设为已验证的节点封闭目录，再复核真实路径与模式。任何一步未确认时 MUST 保持未就绪；未知结果 MUST NOT 重试创建或发送任务。

#### Scenario: Prepared Session remains read-only in its enclosure

- **WHEN** create returns a Session ID and read-only mode, node-directory binding and verification all succeed
- **THEN** the primitive reports that actual ID as prepared and sends no prompt

#### Scenario: Actual host identity is authoritative

- **WHEN** the host returns an ID different from a suggested ID
- **THEN** the adapter records the returned ID and never binds or reports the suggested ID as created

#### Scenario: Unsafe or missing directory fails closed

- **WHEN** the directory is missing, resolves through a link/junction, falls back outside the authorized node enclosure, or cannot be verified
- **THEN** preparation is not reported ready and no task is sent

#### Scenario: Unknown outcome or read-only failure never becomes ready

- **WHEN** creation outcome is unknown or read-only mode cannot be applied or verified
- **THEN** the primitive retains an explicit incomplete/recovery state, does not call create again through a fallback, and never uses the profile default as success

### Requirement: Restricted typed Remote bridge

Client SHALL 仅通过宿主生成的类型化 Remote 命名空间调用插件 Host；请求与响应 MUST 是封闭且 JSON 安全的 DTO，服务端 MUST 校验输入和边界。失败 MUST 返回稳定的命名空间错误；MUST NOT 暴露匿名 HTTP 端点、数据库、文件系统、宿主内部对象或原始异常。

#### Scenario: Valid query returns structured data

- **WHEN** the Client invokes the foundation status query through the official host bridge
- **THEN** it receives validated structured data from the plugin Host service

#### Scenario: Invalid or unavailable requests fail explicitly

- **WHEN** a request has an unknown field, invalid shape, or names unavailable behavior
- **THEN** it returns an explicit Remote failure and causes no business mutation

#### Scenario: Reconnect never yields stale success

- **WHEN** the renderer reloads or the Host connection is replaced
- **THEN** a later call either succeeds on the current generation or returns an explicit unavailable error, never a stale success

#### Scenario: No anonymous network surface

- **WHEN** the built package and plugin routes are inspected
- **THEN** no anonymous HTTP API or Client-side database/filesystem access is introduced

### Requirement: Localized Client shell through public slots

Client SHALL 通过公开 slot 贡献一个侧栏入口和匹配的主面板，仅在用户选中时加载面板内容，并使用宿主 locale 与主题变量提供 zh-CN/en 文本和可读对比度。MUST NOT 替换其他 slot；卸载 MUST 移除入口、面板与样式。

#### Scenario: Sidebar entry opens only this plugin panel

- **WHEN** the enabled plugin is selected from the sidebar
- **THEN** its localized entry label is visible and the matching main panel opens without replacing unrelated sidebar or main entries

#### Scenario: Locale and theme changes apply

- **WHEN** the user switches between zh-CN and English or between provided light and dark themes
- **THEN** foundation strings and panel surfaces update while user content stays untranslated

#### Scenario: Unload removes the shell

- **WHEN** the plugin is disabled or unloaded
- **THEN** its sidebar entry, main panel, event listeners and injected styles are removed

### Requirement: Graph renderer and style integration gate

Client 外壳 SHALL 在不承载业务流程数据的空画布中挂载固定版本的图形渲染器，验证视口平移/缩放控件、宿主 React 实例复用与样式安装。该画布 MUST 禁用节点拖动、连接和业务边创建，且 MUST NOT 伪造工作流节点或边；挂载或样式失败 MUST 报告不可用。

#### Scenario: Empty interactive canvas mounts with host React

- **WHEN** the foundation panel opens on the tested Desktop
- **THEN** the pinned graph renderer mounts using the host-provided React instance, viewport controls have localized accessible names, and no workflow nodes or edges are fabricated

#### Scenario: Style lifecycle follows the plugin

- **WHEN** the panel loads, reloads or the plugin is unloaded
- **THEN** renderer styles are present while loaded and removed on unload, and missing styles are reported as a failure instead of a blank success

#### Scenario: No business relationship can be created from the shell

- **WHEN** the foundation canvas is used
- **THEN** no connect handler, node creation or edge mutation persists business relationships
