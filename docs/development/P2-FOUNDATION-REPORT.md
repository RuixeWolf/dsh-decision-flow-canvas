# P2 基础层实现记录：`foundation-plugin-runtime`

本记录对应 OpenSpec 变更 `foundation-plugin-runtime`（P2 基础层），目标宿主为
DeepSeek Harness Desktop `0.4.0-rc.2`（Windows 11 x64）。它把根包从 P1 库改为
可安装的 Host/Client bundle，并在真实 Desktop 上复核 Host 集成端口、只读
Remote、Client 外壳、React Flow 兼容性画布与生命周期。本变更不实现工作流/看板
业务、原生 Session provisioning、业务数据库或写入型 Agent 执行。

## 环境与版本

| 项                   | 值                                                                                                                                                                                                                                           |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 记录日期             | 2026-12-30（Asia/Shanghai）                                                                                                                                                                                                                  |
| 运行中的 DSH Desktop | `0.4.0-rc.2`（`cordis_inspect` Runtime.getVersion），Desktop release `0.4.0-rc.2` / commit `327753d`                                                                                                                                         |
| Host 进程运行时      | Node `24.22.3`，Electron `44.11.5`（从 Host 进程内读取，非开发机 Node）                                                                                                                                                                      |
| 平台                 | `win32` / `x64`                                                                                                                                                                                                                              |
| 开发机 Node / pnpm   | Node `v26.8.2`，pnpm `12.29.0`                                                                                                                                                                                                               |
| 目标依赖             | `@deepseek-ai/cordis@4.3.0`、`@deepseek-ai/dsh-home-paths@0.4.0-rc.2`、`@deepseek-ai/dsh-typert-protocol@0.4.0-rc.2`、`@deepseek-ai/dsh-typert-generator@0.4.0-rc.2`、`@xyflow/react@13.1.0`、React/React DOM `19.3.1`（宿主提供运行时实例） |
| 安装方式             | 官方 `plugin_manager`：`install_bundle`（本地目录链接）安装 `dsh-decision-flow-canvas@0.1.0`（私有未发布）；未手改 profile 的 `package.json`/`cordis.patch.yml`                                                                              |

rc.1 的 P0 证据（`docs/development/evidence/runtime-probe/retarget-0.4.0-rc.1/` 与 `RUNTIME-REPORT.md`）保持原样，
仅作为历史 rc.1 证据引用；本记录不把它写成 rc.2 结果，也不是 rc.2 的兼容性声明。

## 构建与检查记录

（下列命令在本机项目根目录实际执行，结果在最终验证后回填；未执行项明确列出。）

| 命令                                              | 结果                                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install --frozen-lockfile`                  | 通过（lockfile 与 supply-chain 策略校验通过，无变更）                                                                                                                                                                                                                                                          |
| `pnpm run build`                                  | 通过：生成 `lib/typert.host.{js,d.ts}` 与 `lib/typert.remote-client.{js,d.ts,d.ts.map}`，`tsc -p tsconfig.build.json` 产出 Host/库入口与迁移/双语资源，esbuild Client bundle `dist/client/client.js`（1,263,914 字节）                                                                                         |
| `pnpm run check`（`typecheck` + `lint` + `test`） | 通过：49 个测试文件、348 passed / 1 skipped；`typecheck` 先运行 Typert 生成再 `tsc --noEmit`；ESLint 0 问题                                                                                                                                                                                                    |
| `pnpm run test:coverage`                          | 通过阈值：statements 87.69%、branches 80.23%、functions 97.67%、lines 90.68%（阈值 85/80/85/85）                                                                                                                                                                                                               |
| `npm pack --dry-run --json`                       | 445 个文件，packed 506,522 字节 / unpacked 2,650,840 字节；仅包含 `dist/`、`lib/`、`locale/`、`icon.svg`、`cordis.patch.yml`、`docs/DETAIL.md`、`LICENSE`、`THIRD-PARTY-NOTICES.md`、`README.md`、`package.json`；`probes/`、`tests/`、`openspec/`、`scripts/`、`src/`、`.github/` 与凭证/数据库文件均未进入包 |
| `pnpm ls --depth -1`                              | 仅列出产品包 `dsh-decision-flow-canvas@0.1.0`（PRIVATE），探针与验证包依赖未进入产品依赖树                                                                                                                                                                                                                     |

新增测试覆盖：`tests/unit/remote-boundary.test.ts`（封闭 DTO/校验/命名空间错误/脱敏/generation）、
`tests/unit/plugin-service.test.ts`（Host `status` Remote 处理器与 RemoteError）、
`tests/unit/client-shell.test.tsx`（双语字典、Client API 陈旧/卸载/错误保护、slot 注册与清理、
空画布属性与本地化无障碍标签、面板状态/错误渲染）、`tests/integration/plugin/host-adapter.test.ts`
（能力门禁/版本门禁/服务缺失、Workspace、Session 真实 ID/错误附带 ID/未知结果不重试、只读与封闭目录
准备、路径/链接/回退/权限失败、原始错误脱敏）、`tests/integration/plugin/session-primitives.test.ts`
（可分离 create → prepare 组合、失败不重试）、`tests/integration/plugin/build.test.ts`（构建产物、
无重复 React、`meta()` 样式、生成契约）。架构边界测试更新为允许 `src/plugin` 使用白名单官方
Host 包与 Node 内建模块，`src/client` 仅浏览器安全导入，并继续禁止 domain/shared 使用 Node/宿主对象。

### 未执行/未在当前环境执行的检查

- 未在远端 CI（GitHub Actions）运行；仅在 Windows 11 本机 Node v26.8.2 执行。
- 未在 macOS/Linux 实机或 Desktop 上验证。
- 未执行 npm 公开发布、GitHub Release 或远端推送（包保持 private）。
- 未执行 Desktop 进程重启后的加载验证（见"生命周期与限制"）。

构建链说明：`scripts/generate-typert.mjs` 用官方 `@deepseek-ai/dsh-typert-generator@0.4.0-rc.2`
在临时工作区 `.typert-work/` 生成 Host 契约 `lib/typert.host.*` 与 Client Remote
contribution `lib/typert.remote-client.*`（回写后删除暂存）；`scripts/build.mjs` 执行
`tsc -p tsconfig.build.json`（Host/库到 `dist/`）、复制迁移 SQL 与双语 JSON，再用
esbuild 将 Client 打成单一 CJS 文件并包装为
`window.__ModuleLoader__.load({ id, factory, meta })`。React、React DOM、JSX runtime
为外部依赖（宿主模块表）；React Flow 13.1.0 及其依赖进入 bundle；React Flow 与产品
样式作为 `meta().stylesheets` 文本内嵌，`dist/` 中没有任何独立 `.css` 文件。

`npm pack --dry-run --json` 白名单只包含 `package.json#files` 声明的
`dist`、`lib`、`locale`、`icon.svg`、`cordis.patch.yml`、`docs/DETAIL.md`、`LICENSE`、
`THIRD-PARTY-NOTICES.md`、`README.md`；不含 `probes/`、`tests/`、凭证或用户内容。

## rc.2 Host 实机证据

来源：一次性验证 bundle `probes/p2-foundation-check/`（`@local/dsh-p2-foundation-check@0.1.0`，
`engines.dsh: 0.4.0-rc.2`，不属于产品包）通过官方 `plugin_manager` 安装并在 Host 激活。
它在激活时调用产品编译产物 `dist/plugin/host/*` 的真实 rc.2 适配器，对运行中的 Host
执行以下步骤，并把脱敏结果写到 `$DSH_HOME/probes/p2-foundation/host-check-latest.json`；
脱敏副本保存在 [host-check.json](evidence/p2-foundation/host-check.json)（无绝对路径、
无用户内容）。实测结果：

- 运行时事实：DSH `0.4.0-rc.2`，`win32`/`x64`，Node `24.22.3`，Electron `44.11.5`。
- 公开 Cordis 服务均可解析（`ctx.get(name)`）：`workspaceRegistry`、`sessionController`、
  `workingDirectory`、`permissionPresets`、`sandboxPolicy`。
- Workspace：列举 23 个既有 Workspace；在 `$DSH_HOME/probes/p2-foundation/workspace`
  注册一次性测试 Workspace（`created: true`，`hasMainDirectory: true`），
  `workspaceMainDirectory()` 返回的真实路径与该目录一致。
- 封闭目录：在测试 Workspace 中创建指向外部的 junction，`verifyEnclosure()` 拒绝并返回
  `enclosure-link`。
- Session 准备原语（`provisionFoundationSession`：create 一次 → 立即只读 → 绑定并复核
  封闭目录）：`status: ready`，Host 返回实际 ID `session-60c5be2b-835b-4f8f-9cbe-00e8a71e5b82`，
  `enclosureLabel: nodes/node-p2-foundation-check/agent`，`readOnlyApplied: true`、
  `readOnlyVerified: true`、`workingDirectoryVerified: true`、`sandboxRootVerified: true`、
  `promptSent: false`。没有发送 prompt、没有创建业务节点、没有调用 `ensure()` 作为证明。
- 被动读取：`sessionController.list` 返回 517 个可见 Session，其中包含上述 Session
  （`running: false`、`blank: true`、`agentAvailable: true`）；`state` 读取返回
  `active: true`、`running: false`、`pendingInput: []`。
- 只读复核：对已就绪 Session 再次 `applyReadOnly()` 返回已验证；`prepareExistingSession()`
  重复执行仍为 `ready: true`（幂等）。

限制：仅创建了一个一次性空白测试 Session；未发送 prompt、未触发 Agent turn/流式输出；
未在 rc.2 重测 fork、删除、冷 resume、非 Windows 平台。"只读"是宿主公开预设
（`read-only` 沙箱）的复核结果，完整写入 guard 属于 P4。

## rc.2 Client 实机证据

来源：DSH Desktop 主窗口（`dsh-app://app/`）经 CUA/winapp UI Automation 观察与
Developer Tools 控制台 DOM 查询；记录保存为
[client-dom-check.json](evidence/p2-foundation/client-dom-check.json)，面板截图为
[panel-en-dark.png](evidence/p2-foundation/panel-en-dark.png)（已裁剪为仅主面板区域，
去除侧栏 Workspace/Session 列表与账户信息；截图为运行时与能力报告部分，空画布/控件/
缩放 DOM 结果记录在 client-dom-check.json）。

- 侧栏出现唯一入口“Decision Flow Canvas”（当前 locale 为 en），选中后打开匹配的
  `main` 面板，不替换其他侧栏/主面板条目。
- 面板调用生成的 `remote.decisionFlow.status` 查询成功，显示运行时（DSH `0.4.0-rc.2`、
  目标一致、win32/x64、Node 24.22.3、Electron 44.11.5）、能力报告（rc.2 目标）、
  渲染器状态与空画布。
- 注入样式：`<style data-plugin="dsh-decision-flow-canvas" data-path="node_modules/@xyflow/react/dist/style.css">`
  与 `data-path="src/client/styles/panel.css"` 同时存在，由模块 `meta()` 安装。
- 画布：React Flow 实例挂载 1 个，`.react-flow__node` 0 个、`.react-flow__edge` 0 个；
  控件可访问名称为本地化的 “Zoom in / Zoom out / Fit view”；视口初始
  `translate(0px, 0px) scale(1)`，点击 Zoom in 后变为 `translate(-95.8px, -32px) scale(1.2)`。
  未设置 `onConnect`/`onNodesChange`/`onEdgesChange`，拖动、连接、选择均禁用。
- 禁用（`set_plugin enabled: false`）：DOM 中注入样式 0 个、React Flow 实例 0 个、
  面板与侧栏入口均消失。
- 启用（`set_plugin enabled: true`）：注入样式恢复为 2 个（无重复）、React Flow 恢复
  1 个、面板与侧栏入口各 1 个，`status.generation` 从
  `d644788d-f7ce-490d-a6c6-710757f0c249` 变为 `1fd5633e-b586-45dc-8436-3ccf389ad0c5`。
- 渲染器/样式失败报告：Client 侧在运行期探测 `meta().stylesheets` 安装的
  `style[data-plugin="dsh-decision-flow-canvas"][data-path=...]` 节点与 `.react-flow`
  挂载；样式缺失或 React Flow 渲染抛错时显示本地化“渲染器或样式不可用”警报（不再呈现空白
  成功），jsdom 组件测试覆盖缺样式、迟到样式恢复与挂载抛错路径；rc.2 实机中两份样式均存在，
  正常显示画布。

限制：未在 Desktop 中实操切换 zh-CN/en 与浅/深主题（当前 en + 宿主深色主题已实机验证；
双语字典完整性与宿主 `--dsw-alias-*` 令牌使用由单元测试/静态检查覆盖；切换语言时
slot 注册带 `locale` 命名空间、`t` 在调用时读取当前 locale）。页面重载（`location.reload()`）
已实机执行；Desktop 进程重启未执行（见下节）。

## 生命周期与限制

- 已执行：官方 `install_bundle`（连接本地目录）→ `application: applied`、无 warnings、
  `list_plugins` 中 `include:decision-flow-canvas` 为 active；`set_plugin` 禁用 → 贡献移除；
  `set_plugin` 启用 → 恢复一份且 Host generation 更新；页面重载后 Client 模块重新注册；
  `remove_bundle` 卸载产品 bundle `dsh-decision-flow-canvas` → 侧栏入口、面板与 Zoom 控件
  均消失、profile 依赖不再列出该包，随后以 `install_bundle`（本地目录）重装 → 入口、状态
  按钮与 Zoom 控件恢复；一次性验证 bundle `@local/dsh-p2-foundation-check` 的
  `remove_bundle` 亦成功。详细步骤见
  [lifecycle-check.json](evidence/p2-foundation/lifecycle-check.json)。
- **Desktop 重启未执行**：当前 Desktop 进程正在承载本次实现会话，重启宿主会终止本次
  自主运行，因此没有在 rc.2 上验证"重启后仍加载"；该限制保持显式，不把禁用/启用或页面
  重载等同于重启。历史 rc.1 P0 证据有重启记录，但那是 rc.1 证据，不是 rc.2 结果。
- **packed tarball 实机安装未通过**：`npm pack` 产出 445 文件 tarball 后，经
  `plugin_manager install_bundle` 以绝对 `.tgz` 路径安装，在 Desktop profile 的
  `node_modules` 符号链接步骤失败（`ERR_PNPM_EPERM`），profile 的 `package.json` 已回滚；
  实机安装/卸载/重装证据来自官方链接本地目录方式，不声称 packed tarball 已激活。
- 未验证：真实断网/自动重连下的 Remote 行为（无效请求拒绝、陈旧 generation 拒绝由
  单元/契约测试覆盖）；完整 Agent 写入隔离（P4）；内嵌会话（后续阶段）；macOS/Linux
  实机；npm 公开发布（包仍为 private，未执行任何远端推送或发布）。
- 测试资源：一次性 Workspace 目录位于 `$DSH_HOME/probes/p2-foundation/`，测试 Session
  `session-60c5be2b-835b-4f8f-9cbe-00e8a71e5b82` 是本次验证创建的原生空白 Session；
  未自动删除用户数据或原生 Session，用户可按需在 Desktop 中清理。验证 bundle 已从
  profile 卸载；产品 bundle `dsh-decision-flow-canvas@0.1.0` 仍以本地链接安装并启用，
  便于用户在 Desktop 中查看自检面板，可通过 `plugin_manager` 禁用或卸载。

## 能力报告与证据索引

`src/shared/capability-report.ts` 现在提供：

- `createCapabilityReport()` → 冻结的 rc.2 目标报告（`basis: 'p2-foundation'`）。只有
  在 rc.2 实际执行的 `host.environment` 与 `host.sessions` 为 `yes`；`host.bundleLifecycle`
  与 `host.remoteApi` 为 `partial` 并记录限制；`host.safeBoundaryFork` 为 `partial`，
  其限制明确写出"未在 rc.2 重测，引用的是历史 rc.1 证据，不是 rc.2 兼容性声明"；
  其余未在 rc.2 执行的能力保持 `unknown`，不引用 rc.1 证据作为 rc.2 支持。
- `createRc1HistoricalCapabilityReport()` / `createP0CapabilityReport()` → 历史 rc.1 快照，仅供
  历史作用域与 P1 既有测试使用，不返回为当前目标报告。

证据索引（均在 `docs/development/evidence/p2-foundation/`）：

- `host-check.json`：rc.2 Host 适配器实机结果（见上）。
- `client-dom-check.json`：rc.2 Client 面板/画布/样式/启停 DOM 结果（见上）。
- `lifecycle-check.json`：安装/禁用/启用/重载/产品卸载与重装，以及 packed tarball
  安装尝试失败与 Desktop 重启未执行的记录。
- `panel-en-dark.png`：rc.2 Desktop 面板截图（裁剪至主面板区域，去除侧栏 Workspace/Session
  列表与账户信息；运行时/能力报告部分可见，空画布与控件数据见 `client-dom-check.json`）。
- `README.md`：证据目录说明与限制。

## 回滚说明

- 通过 `plugin_manager` 的 `remove_bundle`（目标 `dsh-decision-flow-canvas`）卸载，或
  `set_plugin`（`include:decision-flow-canvas`, `enabled: false`）禁用。卸载/禁用只移除
  插件代码、入口、面板、样式与 Remote 贡献，不删除任何用户文件或原生 Session。
- 本变更不创建产品数据库、不迁移用户数据；回滚不需要数据库操作。P1 库入口 `./library`
  与 P1 数据/迁移不受影响；如需回退依赖与锁文件，恢复 `package.json`、`pnpm-lock.yaml`
  并重新 `pnpm install --frozen-lockfile` 即可。
- 历史 rc.1 P0 证据与探针 `probes/runtime/` 未改写；新验证 bundle `probes/p2-foundation-check/`
  仅用于复核，不进入产品 `files`。
