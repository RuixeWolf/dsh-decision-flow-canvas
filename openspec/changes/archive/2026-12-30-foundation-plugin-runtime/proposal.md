# Proposal

## Why

P2 的下一步不是先堆看板，而是先把 Decision Flow Canvas 从经测试的库变成能在真实 DSH Desktop 中安装、加载和验证的插件。当前 P0 能力证据与依赖都锁定 `0.4.0-rc.1`，而正在运行的官方 Desktop Host 已报告 `0.4.0-rc.2`；同时 P1 的架构测试明确禁止 Cordis、DSH 运行时导入和插件入口。P2 的所有工作流、Session 与看板能力都必须建立在这层可安装运行时之上，否则 rc.2 的接口、Remote 桥接、React Flow/CSS 交付或打包缺口会在后续功能中同时暴露，无法区分产品问题与宿主兼容问题。

## What Changes

- 把目标宿主明确改为 DSH Desktop `0.4.0-rc.2`，在官方 Desktop 上对 P2 依赖的公开能力做聚焦复核；保留 rc.1 历史证据，不用 rc.1 结果代替 rc.2 结果。
- **BREAKING**：把根包从纯库入口改为可安装的 DSH bundle。根导出提供 Host Cordis 入口，P1 库入口迁至 `./library`；新增 `./client`、`./types`、`./typert`、`./remote`、locale、icon 与 `cordis.patch.yml`，按目标版本生成严格 Typert 契约；包仍为 private，不在本阶段公开发布。
- 建立官方构建链：Host TypeScript 编译、Typert 生成、Client 单文件 browser bundle、宿主 React 模块外部化、模块注册与样式元数据，以及只包含运行时必需文件的 pack 清单。
- 引入并验证真实 DSH 集成边界：仅通过公开 Workspace、Session、工作目录、权限/沙箱与原生 UI 服务工作；加入可注入的 HostAdapter 实现、能力门禁、稳定错误映射，以及一个“创建原生 Session → 立即只读 → 绑定节点目录并验证”的安全准备原语。基础层不创建产品节点，不发送任务，不写宿主私有数据。
- 暴露最小范围的类型化 Remote 查询（运行时/能力状态），Single Server-side 验证路径、封闭 DTO 与稳定错误；Client 只能经生成的 Remote 命名空间访问 Host，不新增匿名 HTTP API。
- 注册原生 Client 外壳：`sidebar.panellist` 入口和匹配的 `main` 面板，提供 zh-CN/en、主题变量与生命周期清理。面板只显示基础层状态和一个不承载业务数据的 React Flow 兼容性画布，不展示假工作流。
- 验证 React Flow `13.1.0`（MIT）在宿主 React 19 实例下的加载、交互基础与样式卸载；验证 CSS 通过 Client bundle 样式元数据交付，不产出无人引用的独立样式文件。
- 更新 P1 的“禁止 Cordis/DSH”边界测试、依赖与基线测试、第三方许可证与开发者文档，使其反映“可安装插件 + 仍受限的领域/Client 边界”。
- 不实现：工作流创建/列表/详情、根节点 provisioning 或业务数据库、看板节点卡/业务边、决策/产物/复制/发布、内嵌会话、写入型 Agent 执行或 P4 guard。基础层不声称 P2 产品验收通过；这些行为属于后续 `workflow-board-sessions` 变更。

## Capabilities

### New Capabilities

- `plugin-runtime`: 可安装且版本匹配的 DSH Host/Client 插件运行时：官方集成边界、能力门禁与 rc.2 证据、类型化 Remote、原生 Client 外壳、React Flow 与样式的加载/卸载，以及不触碰用户数据的生命周期。

### Modified Capabilities

- `platform-contracts`: 能力报告从已实测的 rc.1 目标过渡到经过实测的 rc.2 目标；报告只能声明在目标版本上实际执行过的能力，历史 rc.1 证据保持独立。

## Impact

- 代码与包结构：新增 `src/plugin`、`src/client`、浏览器安全的 Remote DTO 与真实 HostAdapter；根包入口、exports、构建脚本、`files` 白名单、tsconfig 与测试边界调整。
- 依赖：新增与 `0.4.0-rc.2` 对齐的官方 Cordis/Typert/生成器/清单类型依赖；增加 React/React DOM 开发依赖（由宿主模块表提供运行实例）与固定 `@xyflow/react@13.1.0`、`esbuild`；更新锁文件和 `THIRD-PARTY-NOTICES.md`。
- 运行时与数据：不新增产品数据库表、不迁移用户数据；安装/启用/禁用/重启/卸载只涉及插件代码与本地构建产物。真实复核使用一次性测试 Workspace/Session；P0 的 rc.1 归档与证据不改写。
- 追踪：T2-03 的平台/Remote/Client-shell 部分、T2-06 的安装与生命周期前置；CAP-02/03/07/10 的 rc.2 复核；AT-26 的非发布安装与双语基础检查；Q8/Q9、P2 拆分决定。AT-16 内嵌、AT-12 完整隔离与真实分支仍不在本变更声称范围。
- 后续：`workflow-board-sessions` 依赖本变更提供的插件入口、Remote 生成链、真实适配器与已验证的 React Flow/样式通道；未经本变更实机通过，不进入业务 UI 实现。
- 实测补充（2026-12-30）：官方生成器产物位于 lib/typert.host.* 与 lib/typert.remote-client.*（lib/ 与 dist/ 均在被忽略的构建产物中，package.json#files 仅列白名单）；为测试环境解析协议包的 `@deepseek-ai/dsh-error` peer，加入同名开发依赖 `@deepseek-ai/dsh-error@0.4.0-rc.2`；新增一次性验证 bundle probes/p2-foundation-check/（不进入产品包，复核后已从 profile 卸载）。Desktop 进程重启与 Desktop 内语言/主题实时切换未在 rc.2 执行，已作为限制写入 P2 基础层记录；其余能力结论以 docs/development/evidence/p2-foundation/ 为准。
