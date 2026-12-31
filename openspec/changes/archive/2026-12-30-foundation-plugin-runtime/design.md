# Design

## Context

- P2 的前置证据来自 P0 对 DSH Desktop `0.4.0-rc.1` 的实机探针；当前安装的 Host 通过运行时检查报告 `0.4.0-rc.2`，而本机的产品依赖仍指向 rc.1。rc.2 的公开服务与源码已经核对，但尚未在 rc.2 上执行行为探针。
- P1 是库级基础：领域模型、SQLite、SafeFileStore 与 fake HostAdapter 已实现，但架构测试禁止 `src/plugin`、Cordis 和除 home-paths 外的 DSH 依赖；产品还没有可安装 bundle、真实 HostAdapter、Remote API 或 Client 代码。
- rc.2 Client 通过 `window.__ModuleLoader__` 加载 bundle，共享模块表提供 `react`、`react/jsx-runtime`、`react-dom`、`react-dom/client`。`ui-react` 提供统一 React 实例；DSH 的主页 Slot 是 root-scoped，向面板注入 `useWorkspaces`、`useTheme` 等标准能力。主题使用 `--dsw-alias-*` 变量。
- DSH Client bundle 可注册 `meta()`，其中 `stylesheets` 描述由渲染器安装并随模块释放的样式。React Flow 官方文档要求显式加载样式、使用受控 `nodes`/`edges` 与 `ariaLabelConfig` 配置无障碍文本；npm 当前 `@xyflow/react@13.1.0` 为 MIT，peer React/React DOM `>=18`；其实际随 Client bundle 打包的传递依赖中 `@xyflow/system`、`classcat`、`react-compiler-runtime`、`zustand` 为 MIT，d3 系列为 ISC（`d3-ease` 为 BSD-3-Clause），另打包 `zod`（MIT）与 `@deepseek-ai/dsh-typert-protocol`（MIT），完整许可证清单见仓库 `THIRD-PARTY-NOTICES.md`。
- 本设计受 Q1～Q9 与 React Flow 选型约束；范围见 [proposal.md](proposal.md)，行为契约见 [plugin-runtime](specs/plugin-runtime/spec.md) 与 [platform-contracts](specs/platform-contracts/spec.md)。

## Goals / Non-Goals

**Goals:**

- 在 `0.4.0-rc.2` 上建立可重复、证据先行的插件运行时，先验证再声明支持。
- 以单根包交付官方可安装的 Host/Client bundle，同时保留清晰的库入口和浏览器安全边界。
- 固化真实 DSH 集成的端口、错误映射、Session 只读/工作目录准备和 Client-only 导航边界，为后续 provisioning 与看板提供稳定基础。
- 在实现业务 UI 前，验证 React Flow、宿主 React、样式元数据与主题在真实 Desktop 中可工作。

**Non-Goals:**

- 不创建或迁移任何产品业务数据库、不实现工作流/节点应用服务、不创建产品 Session、不发送 prompt。
- 不实现工作流列表/创建、节点卡、业务边、Root provisioning、决策、产物、复制、发布或完成后 guard。
- 不承诺内嵌会话或完整 Agent 写入隔离；不替代 P4 的权限/工具 guard。
- 不公开发布 npm 包或 GitHub Release；不修改 DSH 源码、私有数据库或用户数据。

## Decisions

### D1. 目标版本、证据与 fail-closed 重定基

- 将目标宿主固定为 `0.4.0-rc.2`，依赖、`engines.dsh`、构建与能力报告在复核后对齐该版本。不把 rc.1 的 P0 矩阵复制成 rc.2 结论；rc.1 报告与证据目录保持历史原样。
- 先做最小可安装 bundle，再执行 P2 依赖能力的 rc.2 实机复核：官方安装与启停、Host/Client 激活、Workspace 读取/创建、Session 只读模式与工作目录设置、Session 列表/状态、Client 原生跳转与目录刷新、Remote、React Flow 与 CSS。结果写入新的 P2 基础层记录，再由证据决定能力报告和后续功能是否可启用。
- 任一项核心复核失败即停止后续实现，保留精确失败证据并回到用户决策；不以 `danger-full-access`、降级 API、自建 HTTP 服务或直接写宿主数据绕过。
- 备选：保留 rc.1 为唯一目标或同时声明双版本支持。前者与正在运行的 Desktop 不一致；后者要求两套实机矩阵，不适合首个插件切片。

### D2. 包入口与构建拓扑

根包成为可安装插件包（仍为 private，0.1.0）：

| 导出                                          | 内容                                        |
| --------------------------------------------- | ------------------------------------------- |
| `.`                                           | Host Cordis 插件入口（service/Remote 注册） |
| `./library`                                   | P1 现有库入口，保留内部/程序化使用          |
| `./client`                                    | 单文件 Client bundle（模块加载器包装）      |
| `./types`                                     | 浏览器安全边界类型                          |
| `./typert`                                    | 官方生成器生成的 Host 契约                  |
| `./remote`                                    | 生成的 Client Remote contribution           |
| `./locale/*.json`、`./icon`、`./package.json` | 插件元数据与静态资源                        |

- **Host 构建**：TypeScript 编译库与插件入口到 `dist/`，由 `@deepseek-ai/dsh-typert-generator` 生成 Host/Client contribution。生成器要求可解析、版本匹配的协议包，沿用 P0 验证过的工作区链接方式，不复制协议源码到产品。
- **Client 构建**：esbuild 把 `src/client` 打成单个 CJS bundle，再包入官方 `window.__ModuleLoader__.load({ id, factory, meta })` 形式。React/React DOM/JSX runtime 设为外部依赖，运行时只从宿主模块表取得；React Flow 及其余依赖打进 bundle。CSS 不输出为独立文件，而是作为字符串交给注册的 `meta()` 样式描述，使 DSH 渲染器按插件生命周期安装/移除。
- **包清单**：`dsh.bundle.patch` 注入 Host 行，`dsh.client` 声明 web/immediately 与必要 inject；`files`/tarball 只包含运行时文件、语言、图标、bundle patch 与文档，不包含探针、测试源码、用户数据或凭证。
- **兼容的库入口**：根包此前只服务 P1 库与测试；改为插件入口是有意的内部入口迁移。库通过 `./library` 继续可导入，现有测试与后续应用服务从源码路径导入的逻辑不变；更新静态基线测试，使“根包成为 bundle”成为被测试的事实。
- 备选：另建第二个 npm 包作为插件、保留根库包。这样会形成两套版本、构建和发布边界；对私有单包项目成本过高，后续发布也复杂，因此不采用。

### D3. 公开集成边界与安全 Session 准备原语

- 新增真实 Host 适配器，仅使用 rc.2 官方 Cordis 服务和官方包导出：`workspaceRegistry`（list/get/mainDirectory/create/resolveByPath）、`sessionController`（create/list/state/projections 等）、`workingDirectory`、沙箱/权限相关服务。禁止读取宿主数据库/日志、拼接 Session ID、导入宿主内部 UI 或私下实现状态镜像。
- 在 P1 的 `HostAdapter` 语义旁增加适合基础层的项目自有端口：Workspace 目录解析/注册、Session 生命周期与状态读取、工作目录设置/读取、只读模式应用。所有端口返回项目自有结果并经过能力门禁；宿主原始异常只作为内部 cause，对外为稳定错误码与安全参数。未验证的能力保持 `CAPABILITY_UNAVAILABLE`，不尝试 best-effort。
- **原生身份**：`sessionController.create` 在 rc.2 可能返回与建议值不同的 ID；以返回值作为唯一权威。若错误携带已创建的 Session ID 或挂载失败信息，纳入待恢复/核对证据，不当作“未创建”。任何未知结果都不触发第二次创建。
- **只读准备顺序**：创建/取得 ID → 立即应用并确认只读沙箱模式 → 将工作目录设为已验证的节点封闭目录 → 复核真实路径与模式。路径核对应比较规范真实路径，拒绝符号链接/junction/重解析点、缺失目录或宿主回退。`ensure()` 的兜底不作为封闭证明，不使用 `danger-full-access` 作为中间成功状态。适配器 MUST 同时暴露可分离的“创建并返回实际 ID”与“准备既有 Session（只读+cwd+复核）”步骤；组合原语只用于基础层复核，后续持久 provisioning 在 create 后立即持久化实际 ID，再执行硬化，避免把 ID 持久化拖到整段准备完成之后。
- **只读机制**：rc.2 的默认权限预设目录可能只列出 `workspace-write`/`danger-full-access`；若预设表没有只读项，必须在复核阶段验证官方公开的会话沙箱模式设置路径，并将其封装在适配器中。未验证机制成立前，不实现依赖它的 Session 创建功能。
- **状态读取**：使用列表与公开状态/投影读取，不在扫描时调用会恢复 Agent 的入口；冷存储 Session 不等于缺失，查询失败不等于缺失。用户若在 P2 中原生 UI 手动改权限或 MCP/外部入口越权，基础层不声称已阻止；真正的执行 guard 属于 P4。
- **原生跳转**：跳转是 Client 行为。Host 只提供目标 Session ID/可用性；Client 刷新目录并确认目标可见后调用官方 `uiWorkspace.openSession`。本变更不实现节点跳转 UI；只固化“Host 不暴露假导航 Remote、Client 不伪造聊天视图”的边界。
- 备选：在 P2 提前实现最小 Agent 工具/写入 guard 以允许写入。这会跨入 P3/P4，且不能消除宿主创建到配置之间的原生窗口；本变更只交付只读准备原语，P4 再武装完整 guard。

### D4. Remote 与 DTO 边界

- Host 插件导出 `TypertRemoteService` 命名空间（建议 `decisionFlow`）；本变更新增最小只读查询（运行时/能力/渲染器状态），不开放通用代理、任意 SQL、文件读取、路径写入或 Session 控制面给 Client。
- 浏览器安全 DTO 只含字符串/布尔/数字/null/数组/封闭对象，放 `src/shared/remote` 或等价共享目录，不含 Node 类型、类实例、宿主对象、原始异常或绝对用户路径。字段、长度、unknown-field 与状态枚举被严格校验；客户端不能借错误参数触发副作用。
- 领域/持久化错误在 Remote 边界映射为稳定的命名空间错误（例如 `decision-flow/capability-unavailable`），需要携带项目错误码时只放校验过的枚举/参数；不把宿主栈、SQL、绝对路径或用户内容放入错误或日志。
- Client 先 `ctx.remote.$mount(TYPERT_REMOTE)`，再在依赖 `remote.decisionFlow` 的子作用域读取生成方法；未挂载或注入前不直接访问命名空间。只使用经实测可用的单请求/单响应调用；不新增匿名 HTTP 端点。断线/重载后只接受当前代的结果或显式不可用，不返回陈旧成功。

### D5. Client 外壳、React Flow 与样式

- 仅在 `sidebar.panellist` 注册一个带独立 id 的入口，在 root-scoped `main` 注册同 key 面板；不覆盖原生 conversation 或其他条目。locale 通过 `ctx.locale` 注册，元数据通过包内 locale JSON 提供；字符串全部走字典。
- 基础面板是运行时自检页：显示目标/运行版本、能力与渲染器状态，并挂载一个**空的**交互画布验证渲染器；不显示虚构工作流节点/边或假业务数据。`nodesDraggable`、`nodesConnectable` 与自动连接均禁用；不提供业务节点/边创建代码。React Flow 的受控节点数据只从空集合开始。
- 使用固定的 `@xyflow/react@13.1.0`，其 React/React DOM 依赖保持为宿主模块；其余依赖进 Client bundle。样式由模块 `meta()` 提供：基础渲染器样式与产品样式全部作为已校验字符串注入，根容器使用独立类名/作用域，优先使用宿主主题变量并兼容浅/深色；不依赖无人引用的 CSS 文件。控制按钮使用本地化 `ariaLabelConfig`/可访问名称，键盘焦点可见。
- 本变更验证渲染器与样式的加载、卸载和宿主 React 复用。真实看板的数据投影、自动分层布局、节点卡、业务边/图例、筛选与跳转交互归 `workflow-board-sessions`；不把基础自检画布当产品看板。
- 备选：自行实现画布或改用手写 SVG。已由用户明确选择 React Flow；基础层只需证明兼容并封装样式，不另造一套视口实现。

### D6. 生命周期与工程边界

- `apply(ctx)` 用 `ctx.effect` 管理服务/监听器、Client slot、locale 与样式资源，dispose 幂等；禁用/卸载后不残留 CPU 任务、事件监听、slot、Remote 贡献或 style 节点。数据目录释放不在本阶段发生，未来数据释放不得删除用户数据。
- 更新架构边界测试：允许 `src/plugin` 导入 Host 侧官方 Cordis/DSH 运行时，允许 `src/client` 使用浏览器 API 与 React，共享 Remote 类型不得泄漏 Node 对象；领域/共享层仍不允许 Node/宿主对象。新增违规夹具，保证不是简单取消所有边界测试。
- 测试分层：DTO/错误与适配器 fake 单测；临时 DB/FS 或真实目录的适配器集成测试；Typert 生成与 Client bundle 静态/合约测试；临时授权根和一次性测试 Workspace/Session 的 rc.2 实机记录。Desktop 安装/卸载会改变用户 profile，实施前取得明确许可，仅清理可证明由本次测试创建的资源。
- 验证以命令输出、测试结果和实机证据为准；未执行的 rc.2、macOS、Linux 或发布检查保持未验证。不要用开发机 Node 或 fake 结果提升 capability report。

## Risks / Trade-offs

- **[rc.2 仅做过源码/接口核对，行为未跑]** → 第一组任务就是最小 bundle 安装与核心能力复核；失败即停，不继续建业务层。
- **[只读预设或 cwd 机制在 rc.2 不成立]** → 通过公开设置路径先验证；不成立则停止根 Session 相关实现，不降级到默认权限，不先写后续变更代码。
- **[宿主创建与插件配置不原子，且无最终 guard]** → 接受 Q1/Q2 明示的残余窗口；不自动 prompt，立即只读，界面/文档标为仅准备态；完整隔离留 P4。
- **[React Flow 样式/React 19 复用风险]** → 固定版本、外部化宿主 React、用 `meta()` 交付样式，最小空画布实机挂载/卸载验证；失败则暂停 UI 实现，不静默降级自建聊天或改库。
- **[根包入口迁移破坏 P1 脚本/测试假设]** → 私有未发布阶段一次性迁移，提供 `./library`，同步更新基线/架构测试与文档；tarball 白名单测试防漏文件。
- **[HMR/重载后重复 Remote 或样式]** → 所有注册与样式走 effect/meta 生命周期；覆盖禁用/启用、页面重载与重启检查。

## Verification Gates

在进入 `workflow-board-sessions` 的实现前，必须实际取得以下证据；这些是实现前验证，不是留待产品阶段的开放问题：

1. rc.2 官方安装/启用/禁用/重启/卸载及 Host/Client 激活；打包文件完整。
2. rc.2 的 Workspace、Session 只读模式、工作目录验证、Session 列表/状态与 Client 原生跳转/目录刷新。
3. Remote 调用、错误映射、重载/断线后不返回陈旧成功。
4. React Flow 在宿主 React 下挂载、交互基础、样式安装/卸载与 zh-CN/en、浅/深色主题表现。

## Migration Plan

- 不迁移用户业务数据：本变更不创建产品数据库或节点。包入口从库入口切换到插件入口，库 API 经 `./library` 保持；在私有阶段完成构建/文档迁移。已有 P1 归档、rc.1 P0 证据和探针源码不改写。
- 实施顺序：依赖/包骨架 → 真实适配器与 rc.2 复核 → Remote → Client 外壳与 React Flow 门禁 → 打包/实机生命周期与文档。任一门禁失败即停并记录。
- 回滚：卸载/禁用本插件或回退包与锁文件，不删除任何用户文件或 Session；不声称可从旧库入口热切换产品数据（本阶段无产品数据）。

## References

- React Flow 官方文档（经 Context7 `/xyflow/xyflow` 核对）：受控节点与边、显式样式加载、`ariaLabelConfig`、`nodesDraggable`/`nodesConnectable` 等属性；<https://reactflow.dev/>，包元数据 <https://www.npmjs.com/package/@xyflow/react>。
- DSH Desktop `0.4.0-rc.2` 安装包内官方文档与类型：Client Modules、Slots、UI Renderer、UI React、Workspace、Working Directory、Sandbox Policy 与 Permission Presets。它们描述目标版本；实际行为证据仍以本变更实机复核为准。

## 实施后核对（As-built notes，2026-12-30）

以下为实现与实测后的补充说明；原决策 D1–D6 的意图不变，本变更不扩大产品范围。

- **构建拓扑（D2）落地**：根包入口按设计迁移：`.` → `dist/plugin/index.js`（Host Cordis 插件入口，`DecisionFlowService extends TypertRemoteService`，服务键 `decisionFlow`），`./library` → `dist/index.js`，`./client` → `dist/client/client.js`，`./types` → `dist/shared/remote/types.*`，`./typert`/`./remote` → 官方生成器硬编码的 `lib/typert.host.*` 与 `lib/typert.remote-client.*`（生成器校验导出目标与 `files` 条目，故生成产物位于 `lib/` 而非 `dist/`），`./locale/*.json`、`./icon`、`./package.json` 与 `cordis.patch.yml` 齐备。官方生成器只扫描 `<root>/packages` 下的注册包，因此 `scripts/generate-typert.mjs` 将包源码/清单与安装的 `@deepseek-ai/dsh-typert-protocol` 源码暂存到被 `.gitignore` 忽略的 `.typert-work/`（协议以工作区链接方式指向暂存源码，不复制到产品源码树），生成后回写 `lib/` 并删除暂存目录。生成的 `lib/typert.remote-client.d.ts` 从 `dsh-decision-flow-canvas/library` 导入共享 DTO 类型（`./types` 导出同一封闭 DTO 模块）。
- **依赖补充**：`@deepseek-ai/dsh-error@0.4.0-rc.2` 作为开发依赖加入，仅用于开发机/测试解析协议包的 `HarnessError` peer；Host 运行时由 DSH 安装提供同名 peer。
- **Host 适配器与端口（D3）落地**：`src/plugin/host/` 使用 `ctx.get(name)` 读取公开服务 `workspaceRegistry`、`sessionController`、`workingDirectory`、`permissionPresets`、`sandboxPolicy`；所有端口先经过能力报告与运行版本门禁（`CAPABILITY_UNAVAILABLE` 的 `capability_not_verified` / `host_version_unverified` / `service_unavailable`），宿主原始异常只作为私有 cause，对外为 `PERMISSION_DENIED` / `MISSING_NATIVE_SESSION` / `NATIVE_OUTCOME_UNKNOWN`。`createSession` 使用宿主返回的实际 ID（不同于建议 ID 时记录实际值），错误携带 Session ID 时返回 `created-with-error` 并保留 ID、不再创建，未知结果返回 `unknown` 且不重试；`prepareExistingSession` 依次执行立即只读预设 → 封闭目录校验（拒绝缺失、链接/junction、越界、非法段）→ `workingDirectory.set` → 复核真实路径、只读预设与沙箱策略模式/根；从不调用 `ensure()` 作为证明，从不发送 prompt。基础层无写入/删除/销毁 API。
- **Remote（D4）落地**：命名空间 `decisionFlow` 仅暴露一个只读 `status(request: { view })` 查询，返回封闭 DTO `FoundationStatus`（`schemaVersion`、每次激活生成的 `generation`、运行时/能力/渲染器三段）；未知字段、缺失字段、非法 view、非对象请求均返回 `decision-flow/invalid-request`（安全字段名 + 关闭枚举理由）；宿主/能力错误映射为 `decision-flow/capability-unavailable` 或 `decision-flow/host-error`（仅关闭枚举参数）；Client 在同一 scope 内拒绝 generation 变化或 dispose 后的迟到响应为 `decision-flow/stale-response`，不把陈旧成功展示为新结果；未新增任何匿名 HTTP 端点或通用代理。
- **Client 外壳与画布（D5）落地**：`src/client/index.ts` 以 `export const inject = ['theme', 'slots', 'locale', 'remote']` 声明 Cordis 服务依赖（`theme` 确保使用宿主 `useTheme` 时主题服务先就绪）；`apply` 先 `await ctx.remote.$mount(TYPERT_REMOTE)`，再在 `ctx.inject(['remote:decisionFlow'], …)` 子作用域注册唯一 `sidebar.panellist` 入口（`id: decision-flow-canvas`，order 60）与匹配 `main` 面板（`key: decision-flow-canvas`，`inject: () => ({ foundation: api })`），并返回异步 disposer 清理字典、slot、API 状态与 Remote 贡献。rc.2 生成命名空间以 `remote:<namespace>` 服务注入（使用 `remote:decisionFlow`，不是 rc.1 试用的 `remote.decisionFlow` 点号形式）。React Flow 13.1.0 为空画布：受控 `nodes=[]`/`edges=[]`，`nodesDraggable`、`nodesConnectable`、`edgesReconnectable`、`elementsSelectable`、`connectOnClick` 均禁用，不传 `onConnect`/`onNodesChange`/`onEdgesChange`；`ariaLabelConfig` 与 Controls `aria-label` 全部经双语字典本地化；`forceColorMode` 取宿主 `useTheme` 的 `active.colorScheme`。样式通过模块 `meta().stylesheets` 以字符串交付（键 `node_modules/@xyflow/react/dist/style.css` 与 `src/client/styles/panel.css`），bundle 中无独立 CSS 文件；产品样式只使用宿主 `--dsw-alias-*` 令牌。
- **证据与限制（D1/D6）**：能力报告 `createCapabilityReport()` 现指向已实测的 `0.4.0-rc.2`（`basis: 'p2-foundation'`）：仅 rc.2 实际执行的 `host.environment` 与 `host.sessions` 为 `yes`；`host.bundleLifecycle` 与 `host.remoteApi` 为 `partial` 并写明限制；`host.safeBoundaryFork` 保持 `partial` 且明确引用的是历史 rc.1 证据、不是 rc.2 兼容性声明；其余未在 rc.2 执行的能力保持 `unknown` 且不引用 rc.1 证据作为支持。历史 rc.1 快照以 `createRc1HistoricalCapabilityReport()`/`createP0CapabilityReport()` 保留。**Desktop 进程重启在 rc.2 上未执行**（重启会终止承载本次实现的运行中会话），禁用/启用、页面重载、产品 bundle 实机卸载与重装、验证 bundle 卸载已实测（`evidence/p2-foundation/lifecycle-check.json`）；packed tarball 实机安装尝试因 profile `node_modules` 符号链接 `ERR_PNPM_EPERM` 失败并回滚，不作为通过项；Desktop 中 zh-CN/en 与浅/深主题的实时切换未实操（由字典完整性、组件测试与主题令牌静态检查覆盖）；真实断网重连未验证。**运行期渲染器失败报告已实现**：`FoundationCanvas` 通过错误边界与 `meta()` 样式节点/`.react-flow` 挂载探测，在样式缺失或渲染抛错时显示本地化不可用警报，jsdom 测试覆盖缺样式、迟到恢复与抛错路径。测试证据见 `docs/development/evidence/p2-foundation/` 与 `docs/development/P2-FOUNDATION-REPORT.md`。
