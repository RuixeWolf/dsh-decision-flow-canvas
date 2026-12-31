# Tasks

关联：Q8/Q9、P2 T2-03 的平台/Remote/Client-shell 部分、T2-06 的安装与生命周期前置；CAP-02/03/07/10 的 rc.2 聚焦复核、AT-26 的非发布安装与双语基础。所有任务在本变更内完成并验证，不提前实现 `workflow-board-sessions` 的业务行为。

## 1. 版本基线、包结构与构建链

- [x] 1.1 将目标对齐 `0.4.0-rc.2`：更新 `engines.dsh` 与官方 host 运行时依赖（Cordis、Typert protocol/generator、manifest 类型，版本匹配目标 rc.2），加入 Client 开发依赖（React/React DOM 19.3.1 兼容版本及类型、`@xyflow/react@13.1.0`、构建用 esbuild）；更新锁文件、`THIRD-PARTY-NOTICES.md` 与许可证记录。验证：`pnpm install --frozen-lockfile`、依赖/许可证测试与 `pnpm ls --depth -1` 通过，核心包版本与目标一致，没有探针依赖泄漏。
- [x] 1.2 把根包改为可安装 bundle 并保留库入口：`.` 导出 Host Cordis 插件入口，`./library` 保留 P1 库入口，声明 `./client`、`./types`、`./typert`、`./remote`、locale、icon、`./package.json`，加入 bundle patch 与 `dsh` 清单；建立 `src/plugin`、`src/client`、`src/shared/remote` 目录。验证：manifest/基线测试与包导出测试确认入口、`files` 白名单和私有/未发布状态符合要求。
- [x] 1.3 实现可重复构建：TypeScript 编译 Host/库，官方 Typert 生成器生成 Host/Client contribution，esbuild 把 Client 编成 CJS 单文件并经 `window.__ModuleLoader__.load({ id, factory, meta })` 包装，资源与迁移/双语目录复制到 `dist/`。验证：`pnpm run build` 产出声明的所有入口与运行时文件，`npm pack --dry-run --json` 白名单完整且不含探针、测试数据、用户内容或凭证。
- [x] 1.4 更新 P1 工程边界与测试：只在明确目录/官方包白名单内允许 `src/plugin` 与 Host 侧 Cordis/DSH 运行时导入，保留 domain/shared 禁止 Node/宿主对象、Client 只暴露浏览器安全代码的规则；更新违规夹具、基线测试、开发者指南与构建脚本文档。验证：`pnpm run typecheck`、`pnpm run lint`、`pnpm run test` 通过，违规夹具按预期失败，文档中的命令可复现。

## 2. 真实 Host 接入与 rc.2 核心证据

- [x] 2.1 实现仅依赖公开 DSH 服务的 Host 集成端口：Workspace 列举/主目录解析/注册，Session 创建/读取/列表/状态，工作目录设置/复核，只读沙箱模式应用；统一能力门禁、项目 DTO 与稳定错误映射。验证：单元/集成测试覆盖可用、服务缺失、权限拒绝、宿主原始错误脱敏、`create` 返回不同于建议值的实际 ID、以及未知结果不触发第二次创建。
- [x] 2.2 实现可分离的 Session 创建与既有 Session 准备原语：创建步骤返回宿主实际 ID（及错误中已创建的 ID），准备步骤按“立即只读 → 验证/设置封闭目录 → 复核真实路径与只读模式”报告就绪；组合调用仅用于基础层复核，供后续持久 provisioning 在 create 后立即保存 ID 再准备。不发送 prompt、不创建业务节点、不把 `ensure()` 回退当作封闭证明。验证：fake 与临时文件测试覆盖目录缺失、符号链接/junction 越界、回退、只读模式不可用、权限错误、挂载失败附带 ID 与未知结果，全部不报告就绪或自动重试；成功路径不产生 prompt。
- [x] 2.3 在经用户许可的一次性测试环境安装最小 bundle，执行 rc.2 Host 焦点复核：官方安装/启用/禁用/重启/卸载、Workspace 列举与已有目录注册、Session 创建/实际 ID/只读/cwd 复核、Session 列表/状态读取与 Remote 基础调用。验证：保存脱敏命令输出、版本/时间/结果与限制到新的 P2 基础层证据；任一门禁失败即停止后续实现并在任务/报告中记录，不改写 rc.1 历史证据。
- [x] 2.4 依据 2.3 的实测结果更新能力报告与目标版本：将 capability report 对齐 rc.2 的已执行证据，更新 `platform-contracts` 相关实现/测试与 rc.2 证据索引，未验证项保持 unknown/partial 并写明限制。验证：能力报告测试/证据引用检查通过，报告不含未验证的 `yes`，rc.1 与 rc.2 证据标签不混用。

## 3. 受限 Remote、Client 外壳与图形渲染器

- [x] 3.1 建立浏览器安全 Remote 边界：在共享目录定义封闭 DTO 与命名空间错误映射，Host 导出带 `@Remote` 的最小只读查询（运行时/能力/渲染器状态），Client 经生成 contribution 与 `ctx.remote.$mount` 调用；不开放通用代理、文件/数据库或匿名 HTTP。验证：Typert 生成与契约测试覆盖未知字段、非法形状、不可用能力、宿主错误脱敏、重载后不返回陈旧成功，并确认生成文件进入构建产物。
- [x] 3.2 实现 Client 扩展外壳：在 `sidebar.panellist` 与 `main` 注册唯一且匹配的入口/面板，通过插件注册项提供的 `inject` 读取 Remote；使用宿主 locale 提供 zh-CN/en 字典、宿主主题变量和可读对比度，入口仅在选中时渲染面板。验证：组件/单元测试与构建测试覆盖双语键完整、状态查询渲染、卸载移除入口/面板/监听，且不替换其他 slot；本轮提供可用的自检页面（普通按钮/状态区）。
- [x] 3.3 接入 React Flow 兼容性画布：固定 `@xyflow/react@13.1.0`，将宿主 React/React DOM/JSX runtime 设为外部依赖，其余依赖进 Client bundle；通过模块 `meta()` 样式描述注入 React Flow 与产品样式，禁用节点拖动/连接及业务边创建，配置本地化无障碍文本。验证：构建产物测试确认无重复 React、样式在 bundle 内且无孤立 CSS 文件、生命周期注册正确；组件测试确认空节点/边集合、无连接回调与可访问标签，禁用插件后无残留。
- [x] 3.4 执行 rc.2 Client 实机验收与生命周期复核：经许可的测试环境加载插件，检查侧栏入口与主面板、Remote 状态查询、空 React Flow 画布与缩放/平移控件、样式挂载/卸载、zh-CN/en、浅/深色主题；执行禁用/启用/重启/重载与卸载，检查无重复入口/样式/Remote 贡献。验证：保存实机证据、版本和限制；若 React Flow 挂载、样式或宿主 React 复用失败，记录失败并停止后续 UI 实现。

## 4. 交付记录与总体验证

- [x] 4.1 更新项目文档：README 的实现状态与安装/验证入口、开发者指南的构建/检查/回滚说明、新的 P2 基础层实现记录（版本、已执行/未执行项、rc.2 结果与限制）、第三方许可证清单；说明根包入口迁移与 `./library`。验证：文档中的命令在本机可复现，未验证/未执行的 Desktop、跨平台或发布项明确列出。
- [x] 4.2 完成本变更总体验证：运行 typecheck、lint、test、test:coverage（若仓库脚本已覆盖）、build、pack dry-run 与归档前差异检查，确认无敏感文件/测试资源/探针混入，记录命令和实际结果。验证：所有可运行检查通过或明确列出真实失败/未执行项，任务清单与证据更新，未把 fake/源码核对写成实机结果。

## Workflow follow-up

- 本变更经审阅并以实机证据完成后，按项目流程归档；未通过的验证项保持未完成。
- 归档后更新 P2 计划中的前置说明，再创建/实施 `workflow-board-sessions`；该变更的适配器签名、构建路径与能力报告以本变更的实际结果为准。
- 若 rc.2 核心门禁（只读/工作目录/Remote/React Flow）失败，停止进入业务实现并回到用户确认范围或替代方案，不静默降低要求。

## 完成记录（2026-12-30，rc.2 实机复核后）

- 任务 1.1–4.2 全部实现并验证：`pnpm run build`、`pnpm run check`（typecheck + lint + 49 个测试文件 / 348 passed / 1 skipped）、`pnpm run test:coverage`（statements 87.69%、branches 80.23%、functions 97.67%、lines 90.68%）、`pnpm install --frozen-lockfile`、`npm pack --dry-run --json`（445 文件，无 probes/tests/openspec/scripts/src/.github、无凭证或数据库）均在 Windows 11 本机通过。
- rc.2 Host 证据：`docs/development/evidence/p2-foundation/host-check.json`（一次性验证 bundle `probes/p2-foundation-check` 经官方 plugin_manager 安装激活；Workspace 列举/注册/主目录、junction 越界拒绝、Host 实际 Session ID、只读沙箱、封闭目录与沙箱根复核、被动 list/state 读取均通过）。
- rc.2 Client 证据：`docs/development/evidence/p2-foundation/client-dom-check.json` 与 `panel-en-dark.png`（唯一侧栏入口与匹配 main 面板、`meta()` 注入两份样式、空 React Flow 0 节点 0 边、本地化控件可访问名、Zoom in 视口实际变化、禁用后样式/画布/入口归零、启用后仅恢复一份且 Host generation 更新）。
- 实施中的范围内决定：Typert 生成产物按官方生成器硬编码约定写入 `lib/typert.host.*` 与 `lib/typert.remote-client.*`，生成时使用临时 `.typert-work/` 工作区（被忽略并在生成后删除）；生成的 Remote 声明从 `dsh-decision-flow-canvas/library` 导入共享 DTO 类型（`./types` 仍导出同一封闭 DTO）；为在开发机/测试中加载 `@deepseek-ai/dsh-typert-protocol` 的 `HarnessError` peer，加入 `@deepseek-ai/dsh-error@0.4.0-rc.2` 作为开发依赖（仅测试/开发解析，Host 运行时由 DSH 提供）；同一 Client scope 内一旦接受某个 Host generation，任何不同 generation 的后续响应都按陈旧拒绝，由宿主重挂载新 scope 接受新 generation。
- 验证复核后的补强：`FoundationCanvas` 在运行期探测 `meta().stylesheets` 注入的样式节点与 `.react-flow` 挂载，样式缺失或渲染抛错时显示本地化不可用警报（含 jsdom 失败/恢复测试）；产品 bundle 经官方 `remove_bundle` 实机卸载并重装成功（贡献归零后恢复）；packed tarball 安装因 profile `node_modules` 符号链接 `ERR_PNPM_EPERM` 失败并回滚，未声称通过；Desktop 重启仍未执行。证据更新于 `docs/development/evidence/p2-foundation/`（含 `lifecycle-check.json`），最终检查为 49 个测试文件 / 348 passed / 1 skipped。
- 明确未执行并记录为限制：Desktop 进程重启后的加载验证（重启会终止本次自主运行会话）；Desktop 中实操切换 zh-CN/en 与浅/深主题（由字典/组件测试与宿主主题令牌静态检查覆盖）；真实断网重连；macOS/Linux 实机；npm 公开发布。详见 `docs/development/P2-FOUNDATION-REPORT.md` 与证据目录 README。
- 第二轮验证复核后的收尾：补齐 THIRD-PARTY-NOTICES.md 中实际打进 Client bundle 的 9 个 d3 传递依赖（精确版本/许可证）并加入构建测试核对；更新 README 旧基线陈述；Client 样式阴影改用宿主令牌、Client inject 增加 heme；修正证据笔误与命令名；按最终构建重拍并裁剪 panel-en-dark.png；最终 49 个测试文件 / 348 passed / 1 skipped、覆盖率 87.69/80.23/97.67/90.68、pack 445 文件 506,476/2,650,570 字节。
- 第三轮验证（最终复验）结论：无 CRITICAL；在变更已记录的接受限制下验证通过并建议同步/归档。归档前顺手修正了复核指出的 2 处文档一致性 WARNING（design.md 与 DEVELOPER-GUIDE.md 的许可证/传递依赖表述统一为含 d3 的 ISC/BSD-3-Clause 清单；DEVELOPER-GUIDE.md 的 Client inject 更新为 heme/slots/locale/remote）与建议项（客户端 bundle 清单/测试补 zod 与 @deepseek-ai/dsh-typert-protocol、构建测试断言精确 inject 数组、 asks.md 去除 TAB、生命周期证据补充重装后终态观察）；复核后 pnpm run check 仍为 49 文件 / 348 passed / 1 skipped、openspec validate --strict 通过，最终 pack dry-run 445 文件 506,522 / 2,650,840 字节。
