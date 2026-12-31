# P0 运行时兼容性报告（DSH Desktop `0.4.0-rc.1`；含 `0.3.0-rc.5` 历史基线）

> **最终状态（2026-12-29，对账更新）**：`runtime-probe` 全部任务已在 `0.4.0-rc.1` 目标上完成并归档（归档副本见 `openspec/changes/archive/2026-12-28-runtime-probe/`）；技术矩阵保持如实披露：CAP-06/07/10/11/12 等仍为 partial 或未闭合，未把任何 partial 写成 yes。用户已明确接受 CAP-06/07 残余限制、CAP-10 现状及最终残余限制后，P0 治理结论重评为 **GO（带明示限制，不是全能力无保留通过）**，并授权以库级基础推进 P1（`foundation-domain-contracts` 等；不含可安装 Cordis 插件、Remote API 或 UI）。此前旧的不开始 P1 建议只保留为历史过程记录，不再代表当前治理结论；`0.3.0-rc.5` 及更早内容仅为历史基线，不得作为 `0.4.0-rc.1` 的通过证据。最终构建探针 `3.0.0`（实际 tarball 安装与卸载验证通过）与初始矩阵见文末“附：`0.4.0-rc.1` 重定向验证记录”及 W6 段；探针已按用户批准卸载并清理，仓库保留源码、测试与脱敏证据。最新观测：[evidence/runtime-probe/retarget-0.4.0-rc.1/observations.md](evidence/runtime-probe/retarget-0.4.0-rc.1/observations.md)。

> 状态（2026-12-25 20:05）：**进行中；Desktop 已于 19:48 冷重启（新 GUI 端口 37666）并完成重启复核：
> 19:50:42Z `w3-verify-completed` 显示 `previouslyCompleted:true`、写/执行/探针工具全拒绝、读仍
> 可用、冻结哈希 `e8886840…` 不变；19:52:04Z `w2-scope-inspect` 显示冷 resume 的 H1 与 4 个指定
> 子节点均重新安装探针工具/guidance（H1 受 guard 限制 8 工具、索引 6；子节点 59 工具、索引 24），
> 普通 W2 Session 58 工具无泄漏。任务 2.5、3.6 已打勾，W2 全完成、W3 全完成。W5 已开始：20:03:45Z
> 宿主进程（Node 24.22.3/Electron 44.11.5/ABI 149，PID 9524）内 `node:sqlite` 3.54.1 文件库实测
> 外键/超时 5000/WAL/提交回滚/在线 backup `integrity_check:ok`/关闭重开通过；W5.1 的 Desktop 重启后
> 读取与 W5.4–W5.6、W4、W6 未完成。探针版本升为 1.0.1；新增 `w5-sqlite` 字面量在 Host 重启前被旧
> gateway schema 拒绝，故 SQLite 实验暂由既有 `w3-verify-completed` 步骤同进程调用。** 以下为 19:40 记录：
> **W1（1.1–1.7）完成；W2.1–W2.6 已执行（2.2/2.3/2.4/2.6
> 打勾；2.5 的 Fork、原生 UI 进入、全新指定 Session 与热重载后装配通过，冷重启后的指定 Agent
> resume 重装待复核）；W3.1–W3.5 完成，W3.6 的 completed guard 在存活 Host 内通过首次验证、
> 原生 UI 进入与插件重载复核，Desktop 冷重启后的重新加载/resume 待复核，故任务 3.6/3.7 未打勾、
> CAP-08 暂记 partial。** W1/W2 证据已取证：W2.2 干净取消/事件流/原生跳转、H1 策略根与回退夹具、
> 作用域工具/提示词、原生 UI 进入。W3 证据：默认拒绝工具清单 59→8、宿主动态 `cua_run_code` 与
> 延迟动态工具被 guard 拒绝、9 个受保护目标写入矩阵全拒绝、junction/硬链接/ADS/保留名/遍历拒绝、
> 独立进程 Session 实测 `windows-acl partial`（内部写成功、外部写/Low 标签、硬链接被拒、外部读
> 不受限）、completed 后全部写/执行/探针工具拒绝且读可用、三种权限模式切换不绕过、Fork 子写旧
> 节点被全局 guard 拒绝、冻结 4 文件哈希 `e8886840…` 不变；插件重载与原生 UI 进入后复核通过。
> W4–W6 尚未执行；探针热重载遗留注册导致早期 H1 模型请求被供应商拒绝的探针自身问题已记录并
> 隔离于当前构建全新 Session 成功证据。变更 `runtime-probe` 未完成、未归档。**
> 本报告只记录在真实官方 DSH Desktop 上实际观察到的结果。没有运行的项目保持
> `unknown`；`partial` 只表示部分路径已验证，不等同于通过。

## 报告头（运行时模板）

```text
Date: 2026-12-25（Asia/Shanghai）
Desktop version / source tag or commit: 0.3.0-rc.5（Runtime.getVersion 返回；探针从运行中安装清单读到同一版本；官方 Desktop 程序包，无公开 source commit）
OS / architecture: Windows 11 专业版 10.0.26300，x64（win32 / x64）
Development Node/npm: Node.js v26.8.2 / npm 12.2.3 / pnpm 12.29.0（仅用于构建，不作为宿主证据）
Embedded Node/Electron/ABI: Node 24.22.3 / Electron 44.11.5 / Chrome 152.0.7977.169 / V8 15.2.124.45-electron.0 / ABI (modules) 149（宿主进程 process.versions）
Plugin install/update method: 官方 plugin_manager install_bundle（target = 探针包目录），profile 依赖 link:<repo>/probes/runtime/packages/runtime-probe；application: applied，warnings: []
```

探针：`@local/dsh-decision-flow-canvas-runtime-probe@1.0.0`（`private: true`，
`engines.dsh: "0.3.0-rc.5"`）。证据索引见
[evidence/runtime-probe/README.md](evidence/runtime-probe/README.md)，W1 细节见
[evidence/runtime-probe/w1/observations.md](evidence/runtime-probe/w1/observations.md)。

## CAP 支持矩阵

| ID     | 能力                       | 结论                                                   | 已验证范围与证据                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 限制 / 未测                                                                                                                                                                                                                                         |
| ------ | -------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CAP-01 | 版本/环境                  | **yes**（仅此目标版本/平台）                           | 宿主进程内探针报告：DSH `0.3.0-rc.5`、win32/x64、Node `24.22.3`、Electron `44.11.5`、Chrome `152.0.7977.169`、V8 `15.2.124.45-electron.0`、ABI `149`、`DeepSeek Harness.exe`、packaged run `yes`；`cordis_inspect` Runtime.getVersion 与探针一致；截图 `w1/ui-report-after-reenable.png`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | 未测沙箱强制等级/ACL、未枚举全部宿主依赖；不声称其它版本/平台                                                                                                                                                                                       |
| CAP-02 | 插件 bundle 与生命周期     | **yes**（仅目标版本/本机安装路径）                     | 官方入口安装成功（`application: applied`，row active）；Client 两 slot 激活；诊断页渲染；禁用后 row `enabled:false/fiberPhase:null` 且侧栏入口消失；重新启用后入口/页面恢复、数据仍在；**Desktop 重启后入口/报告仍在且 marker 再次调用成功；卸载后 row/依赖引用消失、侧栏入口消失、状态保留**（`w1/ui-after-restart-*.png`、`ui-after-uninstall-sidebar.png`、`observations.md` §4b）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 未安装 tarball（安装为本地包目录 link）；未测升级；卸载后 profile `node_modules/@local/...` junction 仍残留（官方 remove_bundle 结果 `applied`）                                                                                                    |
| CAP-03 | Workspace/Session 创建     | **yes**（仅目标版本/本机）                             | 一次性测试 Workspace `7c544b67…`；两次 `sessionController.create({workspaceId})` 得到不同宿主 ID `session-e5b56305-…` / `session-8415ae45-…`，`cwd` 为 Workspace 根、`inNativeList:true`、`inWorkspace:true`、`blank:true`、`agentPreset:"standard"`；默认权限投影 `danger-full-access`；提示/等待/读取 `PROBE_OK`；Desktop 重启后冷 resume；`events` 页、`observeEvent` 9 帧（含 `turn/end aborted`）、在提示准入后 `cancel` 实际中止模型轮次、队列清空、取消后再提示 `PROBE_OK`；原生跳转打开同一 H1 Session 并显示真实历史（`w2/session-creation-lab.md`、`w2/prompt-lab.md`、`w2/controls.md`、`w2/native-jump-h1.png`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 仅 `mode:'queue'` 合成提示；`steer`/队列编辑未测；超时用例未专门验证；`observeEvent` 重连未测；`danger-full-access` 仅记录默认值，不作为隔离证据                                                                                                    |
| CAP-04 | Session scoped 工具/提示词 | **partial**                                            | 指定 H1 Agent：`agent.ctx.tools.register` + `agent.ctx.systemPrompt.section` 后 `tools.getAll` 59 个（含 `runtime_probe_scope_ping`）、`systemPrompt.assemble` 含工具与 `RUNTIME_PROBE_SCOPE_GUIDANCE_V1` guidance；真实模型调用工具成功（`SCOPED_OK`，回复 `SCOPE_TOOL_DONE`，调用记录 `call_81c0…`）；普通 Session 58 个工具、无 guidance，模型回复 `SCOPE_TOOL_UNAVAILABLE`、无调用；Fork 子 `session-0642385b…` 经 `agent/created` 自动安装并可调用（`FORK_OK`）；原生 UI 打开 H1 后装配仍含工具/guidance；当前构建全新指定 Session `session-a0ef9154…` 注册/装配/模型调用成功（`FRESH_OK`、`FRESH_SCOPE_DONE`）；**19:48 Desktop 冷重启后 19:52:04Z `w2-scope-inspect`：H1 与 4 个冷 resume/Fork 指定子节点均由 `agent/created` 重新安装工具+guidance（子节点 59 工具索引 24），普通 W2 58 工具无泄漏**（`w2/scope-tools.md`、`scope-fresh.json`、`scope-invocations.json`、`w2/scope-inspect.json`）                                                                                                                                                                                                                                                                                                                     | 冷重启后以注册/装配证据确认重新安装；重启后未再次让模型实际调用作用域工具（可执行性证据来自重启前的指定/Fork/全新 Session 模型调用与直接调用）；插件热重载旧注册残留曾导致供应商拒绝（探针自身问题，重启后已消除）；未测其它 Agent 预设             |
| CAP-05 | 决策工具持久等待及恢复     | **unknown**                                            | 未执行                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | —                                                                                                                                                                                                                                                   |
| CAP-06 | 原生 Fork                  | **unknown**                                            | 未执行                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | —                                                                                                                                                                                                                                                   |
| CAP-07 | 内嵌会话、原生跳转         | **partial**                                            | 原生跳转：探针页按钮经 `verifyH1` 取 H1 Session ID 后调用客户端 `uiWorkspace.openSession(id)`；Desktop 原生会话视图打开同一 Session，标题 `H1 Confinement Write Proof Check`、显示 H1 写入与作用域工具真实历史、`H1_DONE`、`SCOPE_TOOL_DONE`、模式 `Workspace Write`（`w2/native-jump-h1.png`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | **内嵌未验证/未通过**：尚未找到或验证可嵌入同一 Session 并同步历史/流式/权限的公开组件或服务；未以自绘聊天或内部包/DOM 代替；CAP-07 整体为 `partial`                                                                                                |
| CAP-08 | 写入授权与 completed guard | **yes**（仅目标版本/本机；残余限界见右）               | H1 `workspace-write` 策略根=封闭区；W3 实际可见面仅 `read/glob/grep/read_image`、原生 `write`、探针写/检查工具与宿主动态 `cua_run_code`；`pwsh`/edit/apply_patch/subagent/terminal/web/延迟动态未知名均由 guard 默认拒绝（未连接真实 MCP）；授权写 `artifacts/w3-allowed.txt`、`work/w3-work-allowed.txt`、探针 `artifacts/w3-probe-allowed.txt` 成功；9 个受保护目标（原项目根、另一节点 artifacts/agent、inputs、handoff、.staging、metadata、snapshots、Workspace 外）原生与探针写全拒绝、sentinel 哈希不变；junction/硬链接/ADS/保留名/尾点/大小写别名/遍历全拒绝，快照登记拒绝 link+2 硬链接；独立进程 Session 实测 `windows-acl partial`（内部写成功、外部写拒绝含 Low 标签、`New-Item` 硬链接 `Access is denied`、外部读不受限）；completed 后原生 write/edit/work 写、探针写/scope 工具、pwsh、cua_run_code 全拒绝，读仍成功，`danger-full-access`/`read-only`/`workspace-write` 切换均不绕过，Fork 子写旧节点绝对/相对路径被全局 guard 拒绝，冻结 4 文件哈希 `e8886840…` 不变；原生 UI 进入、插件重载与 **19:48 Desktop 冷重启后 19:50:42Z 复核**均通过（`w3/observations.md`、`arm-policy.json`、`write-matrix.json`、`alias-links.json`、`process-sandbox.json`、`completed-guard.json`、`completed-recheck.json`） | 文件符号链接因账户 EPERM 未实测（以 junction 与硬链接实测）；快照登记仅探针侧扫描、交付未实现；guard→工具体 TOCTOU 为残余风险；未连真实 MCP，仅延迟动态工具与 `cua_run_code` 验证 guard 覆盖；H1 依赖 `workspace-write` 预设且 guard 在每次调用复核 |
| CAP-09 | SQLite 持久化              | **yes**（仅目标版本/本机；内置仍为 Release Candidate） | 真实 Host 进程（Node 24.22.3/Electron 44.11.5/ABI 149，PID 9524）内 `node:sqlite` 3.54.1 文件库：`foreign_keys=1`、`busy_timeout=5000`、`journal_mode=wal`、WAL/SHM 文件存在；提交后 markers=1、回滚仍=1、FK 违反 `ERR_SQLITE_ERROR/787 FOREIGN KEY constraint failed` 且行数不变；`backup()` 到探针自有 staging，备份 `integrity_check:ok`、nodes=1/markers=1/labels `['commit-1']`/user_version=1、SHA-256 `6997529d…`，未复制活跃 WAL；关闭重开读取一致；**2026-12-26 06:25:38Z Desktop 再次冷重启（新 GUI 端口 7862，Host PID 9936）后只读打开上一进程留下的 `cap09.db`（SHA-256 `68420734…`）：`openedAfterRestart:true`、`integrity_check:ok`、nodes=1/markers=1/labels `['commit-1']`/user_version=1/journal_mode wal**（`w5/observations.md`、`w5/sqlite.json`）                                                                                                                                                                                                                                                                                                                                                                                                                                                       | 并发写/busy 等待未专门测试；未测 fallback（内置已通过）；结论仅限此 Desktop/SQLite 版本，不把 RC 写成稳定保证；W5.4–5.7 未完成                                                                                                                      |
| CAP-10 | Remote API                 | **partial**                                            | 严格 Typert 契约生成并通过合约测试（strict codec、闭合输入拒绝、稳定 RemoteError，10/10 通过）；经真实 Desktop 桥接从诊断页调用 `report`、`marker` 成功并持久化；**Desktop 重启后再次 report/marker 成功**；新增 `prepareWorkspace`、`createSessions`、`runPromptLab` 均经同一桥接成功返回结构化结果                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | live 非法/未授权请求、断开、重连仍未验证；仅 `partial`，不把合约测试当作 live 桥接证据                                                                                                                                                              |
| CAP-11 | Native 删除与归档          | **unknown**                                            | 未执行                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | —                                                                                                                                                                                                                                                   |
| CAP-12 | 安装更新与卸载             | **unknown**                                            | 仅观察到卸载后探针状态数据保留（2 条 marker，文件哈希不变）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | 更新 v1→v2 与按需迁移未设计/未执行；整体不标通过                                                                                                                                                                                                    |
| CAP-13 | 本地文件打开/预览/导出     | **unknown**                                            | 未执行                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | —                                                                                                                                                                                                                                                   |

核心 gate（CAP-02/03/04/05/08/09/10）未全部通过：CAP-02、CAP-03 为 `yes`（仅目标版本/本机），
CAP-04、CAP-10 为 `partial`，CAP-05/08/09 为 `unknown`；CAP-06/07/11/12/13 仍未知或部分。

## W1 实际观察

### 构建与打包

- 独立探针工作区：`probes/runtime/`（不进入产品 `src/` 或未来发布包）。
- `npm run build` 产出 Host 入口、`./typert`（Host 反射/严格契约）、`./remote`
  （Client contribution）、`./client`（单文件浏览器模块）与 `./types`。
- 官方生成器 `@deepseek-ai/dsh-typert-generator@0.3.0-rc.5` + 协议 0.3.0-rc.5；
  工作区说明见 `probes/runtime/README.md`。
- `npm pack --dry-run --json`（W2.2 扩展后当前构建）：19 个文件（含全部运行时/类型/元数据/
  图标/locale/README/探针 src）；`shasum=e0a4cb3bdc15c7c45b4d5b109dbb9cb6400ece25`，
  149,886 bytes；无产品源码或凭据。W1/W2 早先 `shasum` 已被后续扩展替换
  （`lib/*` 当前 SHA-256 见 `w1/hashes.sha256`）。
- Client bundle 只从宿主模块表 `require("react")`；未复制 React、未导入宿主内部组件。
- 合约测试 10/10 通过：`evidence/runtime-probe/w1/contract-test-output.txt`。

### 真实安装路径与 profile

- 安装入口：`plugin_manager install_bundle`，target 为探针包目录
  `<repo>/probes/runtime/packages/runtime-probe`，结果 `application: applied`、
  `enabled: true`、`warnings: []`。
- 安装形态：profile 依赖 `link:<repo>/probes/runtime/packages/runtime-probe`
  （`$DSH_PROFILE_DIR/node_modules/@local/...` 为指向该目录的 junction）；
  包名同时加入 profile 的 bundle 列表。
- 激活：`list_plugins` 行 `include:runtime-probe`，`fiberPhase: active`；
  Client `Slots.listSubTree` 中 `sidebar.panellist` 与 `main` 均有
  `runtime-probe` occupant 且 `active: true`。
- 探针状态：仅写 `$DSH_HOME/probes/runtime-probe/state.json`（探针自有目录）。

### 实际 Remote API 签名 / 来源（仅本版本观察）

来源：`probes/runtime/packages/runtime-probe/src/index.ts`、`src/types.ts`；
生成的 `lib/typert.host.js` 与 `lib/typert.remote-client.js`。

```text
Host service: runtimeProbe = new RuntimeProbeService(ctx)
  extends TypertRemoteService from '@deepseek-ai/dsh-typert-protocol' (0.3.0-rc.5)
  @Remote report(): RuntimeProbeReport
  @Remote marker(request: ProbeMarkerRequest): ProbeMarkerResult
Client (after ctx.remote.$mount(TYPERT_REMOTE)):
  remoteCtx.remote.runtimeProbe.report(): Promise<RemoteResult<RuntimeProbeReport>>
  remoteCtx.remote.runtimeProbe.marker(request): Promise<RemoteResult<ProbeMarkerResult>>
```

- `ProbeMarkerRequest` 闭合为 `{ requestId: string; label: string }`，服务端再验证
  正则、长度、未知字段；输入错误抛 `RemoteError('runtime-probe/invalid-request', ...)`，
  requestId 冲突抛 `'runtime-probe/id-conflict'`，状态不可读写抛
  `'runtime-probe/state-unavailable'`。
- Client 读取挂载后的 namespace 需要子作用域注入
  `ctx.inject(['remote.runtimeProbe'], remoteCtx => ...)`；直接访问
  `ctx.remote.runtimeProbe` 在 live 页面报
  `Error: cannot get property "remote.runtimeProbe" without inject`（已修正）。
- UI 通过 `ctx.slots.inject` + `ctx.slots.register` 注册：
  `sidebar.panellist` 的 `{id:'runtime-probe', order:50, locale:'runtimeProbe', label}`
  与 `main` 的 `{key:'runtime-probe', locale:'runtimeProbe'}`；
  `ctx.locale.register('runtimeProbe', { zh, en })`。

### Live 操作结果

1. 打开 Desktop 侧栏 `Runtime probe`：页面显示 Host 报告，值为 CAP-01 所列；
   `State file location = DSH_HOME/probes/runtime-probe/state.json`，
   初始 `stateStatus: missing`、`markerCount: 0`。
2. 点击 `Record idempotent marker`：页面显示结构化结果 `Status: recorded`、
   `requestId: ui-20261225084556549-0`、`markerId: m-2e30404333a34f4e`、
   `acceptedAt: 2026-12-25T08:45:56.555Z`、`Total markers: 1`。
3. 点击 `Query again`：页面显示 `stateStatus: ok`、`markerCount: 1`、
   `lastRequestIds: [ui-20261225084556549-0]`；状态文件内容一致。
4. 禁用（`set_plugin enabled:false`）：row `enabled:false/fiberPhase:null`；
   侧栏 `Runtime probe` 入口消失。
5. 重新启用（`set_plugin enabled:true`）：row 恢复 active；入口与页面返回；
   报告仍显示 `markerCount: 1` 与原 requestId，证明状态保留。
6. 用户重启 Desktop 后：`Runtime.getVersion` 仍为 `0.3.0-rc.5`（新 Web GUI 端口
   `127.0.0.1:60670`）；侧栏 `Runtime probe` 入口存在，打开后报告显示
   `stateStatus: ok`、`markerCount: 1`、原 requestId（`ui-after-restart-persisted.png`）。
7. 重启后再次调用 marker：显示 `Status: recorded`、requestId
   `ui-20261225085646001-0`、markerId `m-bb3d9c8e9a7a956c`、acceptedAt
   `2026-12-25T08:56:46.005Z`、Total markers `2`；刷新后报告显示 `markerCount: 2`、
   两个 requestId（`ui-after-restart-marker.png`、`state.after-restart.sanitized.json`）。
8. 卸载（`plugin_manager remove_bundle`，target
   `@local/dsh-decision-flow-canvas-runtime-probe`）：结果
   `changed:true, application: applied, warnings:[]`；`list_plugins` 总数 268→267，
   无 `include:runtime-probe`；profile `package.json`/`cordis.patch.yml` 无探针引用；
   侧栏 `Runtime probe` 入口消失（`ui-after-uninstall-sidebar.png`）；
   状态文件仍在 `$DSH_HOME/probes/runtime-probe/state.json`，2 条 marker 不变
   （SHA-256 `5264d7af…`）。残留：profile `node_modules/@local/...` junction 仍指向探针包。

截图证据（裁剪至探针面板，无用户项目/会话内容）：
[`w1/ui-report-after-marker.png`](evidence/runtime-probe/w1/ui-report-after-marker.png)、
[`w1/ui-report-after-reenable.png`](evidence/runtime-probe/w1/ui-report-after-reenable.png)、
[`w1/ui-after-restart-persisted.png`](evidence/runtime-probe/w1/ui-after-restart-persisted.png)、
[`w1/ui-after-restart-marker.png`](evidence/runtime-probe/w1/ui-after-restart-marker.png)、
[`w1/ui-after-uninstall-sidebar.png`](evidence/runtime-probe/w1/ui-after-uninstall-sidebar.png)。

### 复现步骤（W1 已执行部分）

```sh
cd probes/runtime
npm install
npm run build
npm test
cd packages/runtime-probe
npm pack --dry-run
```

> 2026-12-29 起本工作区包管理器已切换为 pnpm；当前复现命令见
> `probes/runtime/README.md` 与“附二”的迁移记录。上方为 W1 当时使用 npm
> 的执行记录，保留原样。

1. 在 DSH Desktop 当前 profile 中，以官方插件管理入口安装本地包目录
   `<repo>/probes/runtime/packages/runtime-probe`（本次用 `plugin_manager`
   `install_bundle`，结果 `application: applied`）。
2. 检查插件行与两个 Client slot 的 occupant（`list_plugins`、`cordis_inspect`
   Slots.listSubTree）。
3. 在 Desktop 侧栏点击 `Runtime probe`，确认 Host 报告；点击
   `Record idempotent marker`，再点击 `Query again`，核对页面与
   `$DSH_HOME/probes/runtime-probe/state.json`。
4. 使用 `plugin_manager` `set_plugin` 对 `include:runtime-probe` 依次
   `enabled:false`、`enabled:true`，每次重新读取侧栏树与探针报告。
5. 在可重启窗口重启 Desktop，恢复会话后再次打开 `Runtime probe`、调用 marker 并
   `Query again`；核对状态文件为 2 条 marker。
6. 使用 `plugin_manager` `remove_bundle` 移除探针 bundle，确认侧栏入口消失、插件行
   总数回到 267、状态文件仍在且哈希不变。

## W1 结论、限制与停止原因

- `CAP-01 = yes`（仅目标版本与平台；真实宿主内嵌版本已记录）。
- `CAP-02 = yes`（目标版本/本机路径）：安装、激活、诊断入口、禁用、重新启用、Desktop
  重启后复核与再次调用、卸载、UI 贡献消失、数据保留全部实际观察；任务 1.6 完成。
- `CAP-10 = partial`：两个严格契约方法经真实桥接成功并返回结构化结果，重启后再次调用
  成功；非法/未授权 live 请求、断线/重连仍未验证。W2 夹具扩展新增 `prepareWorkspace`
  的合约校验测试，当前测试 8/8 通过，但新方法的 live 成功调用仅作为夹具创建证据。
- **W1 完成 + 任务 1.4 完成（第二轮）**：安装前基线以首次运行观测记录（32 bundles /
  267 rows，无探针），卸载后恢复同一数量；随后经官方 `install_bundle` 重新安装探针，
  新增 `prepareWorkspace`（调用官方 `workspaceRegistry.create`）创建一次性测试
  Workspace：workspaceId `7c544b67-8eba-48cb-8ca8-7a11a48b452d`，title
  `Runtime probe workspace p0-202612250907`，路径
  `$DSH_HOME/probes/runtime-probe/lab/p0-202612250907/workspace`（空目录），Desktop
  侧栏可见；见 [w2/workspace-fixture.md](evidence/runtime-probe/w2/workspace-fixture.md)
  与 [w0-profile-baseline.md](evidence/runtime-probe/w0-profile-baseline.md)。
- **当前停止位置（W2.1 完成 / W2.2 部分完成）**：两个原生 Session 已创建并核对
  ID/cwd/列表/归属/默认权限；两个 Session 均已接受合成提示、`wait` 返回 idle 并读取
  到真实回复 `PROBE_OK`。W2.2 的冷 resume、`events`/`observeEvent` 订阅、cancel、
  原生跳转尚未执行；W2.3–W2.6 与 W3–W6 未开始。探针当前已安装并启用（含 `report`、
  `marker`、`prepareWorkspace`、`createSessions`、`runPromptLab`；`npm test` 10/10 通过）。
- 未执行项保持 `unknown`，不宣称通过；CAP-06/07 等范围限制尚不能评估。

## W2 实际观察（W2.1–W2.5 已完成并取证；冷重启作用域复核与 W3 待续）

### W2.1 原生 Session 创建（完成）

- 环境：官方 Desktop `0.3.0-rc.5`，探针经 `plugin_manager set_plugin enabled:true`
  重载新增的 `createSessions({runId}: ProbeSessionsRequest)` Remote 方法。
- 实现路径：服务端校验闭合请求 → 从官方 `workspaceRegistry.list()` 选中一次性
  Workspace `Runtime probe workspace p0-202612250907`（`7c544b67-8eba-48cb-8ca8-7a11a48b452d`）
  → 两次调用官方 `sessionController.create({ workspaceId })`（未传自定义 sessionId，
  由宿主 mint）→ `sessionController.list({}, signal)` 与
  `workspaceRegistry` 的 `sessionIds`/`getSessionHeaders()` 核对。
- 观察结果（截图 `w2/session-creation-lab.png`，完整 JSON 见
  [w2/session-creation-lab.md](evidence/runtime-probe/w2/session-creation-lab.md)）：
  - `sessionIds`: `session-e5b56305-9ea8-48cb-948d-1a2632237851`、
    `session-8415ae45-54f5-4909-a7ed-52141ed46955`；`distinct: true`。
  - 两者 `cwd` 均为 `$DSH_HOME/probes/runtime-probe/lab/p0-202612250907/workspace`。
  - 两者 `agentPreset: "standard"`、`inNativeList: true`、`inWorkspace: true`、
    `blank: true`；原生列表可见总数 453（仅计数）。
- W2.2–W2.5 的后续执行与证据见下文各节。
- 默认权限/sandbox 记录（W2.2 实验中同一 `projections` 读得）：两个 Session 的
  `permissions.currentValue` 均为 `"danger-full-access"`，`workingDirectory` 为
  Workspace 根。仅记录当前 profile 默认值，不作为写入隔离证据。

### W2.2 合成提示/等待/读取（17:26 中间记录；最终完成见下文“W2.2 收尾”）

- 新增 Remote 方法 `runPromptLab({runId})`：依次对两个测试 Session 调用官方
  `sessionController.projections`、`state`、`prompt`（合成文本：
  `Synthetic P0 runtime probe check. Reply with exactly PROBE_OK and do not call any tools.`）、
  `wait({timeoutMs:90000,maxMessages:40})`，原始结果保存在探针自有
  `lab/w2-prompt-lab.json`，证据副本
  [w2/prompt-lab-result.json](evidence/runtime-probe/w2/prompt-lab-result.json)、
  说明 [w2/prompt-lab.md](evidence/runtime-probe/w2/prompt-lab.md)。
- 两个 Session 的实测结果一致：调用前 `state = {cursor:2,active:true,running:false,...}`；
  `promptAccepted: true`；`waitReason: "idle"`；`runningAfter: false`；
  `recordCount: 1`；`recordTypes: ["assistant/message"]`；`assistantText: "PROBE_OK"`；
  `error: null`；总耗时 `totalDurationMs: 6067`（两个 Session 合计）。
- 已通过上述结果验证：分别发送合成提示、等待 idle、从 `wait.output.records` 读取真实
  `assistant/message` 回复、`projections` 读取 workingDirectory/permissions/agentPreset。
- 尚未验证：进程重启后的冷 resume、`events`/`observeEvent` 流、取消（cancel）、
  原生跳转打开同一 ID 与真实历史，以及失败/超时用例。因此任务 2.2 仍未打勾。

### W2.2 收尾：冷 resume、事件流、取消与原生跳转（完成，18:32）

- 新增探针 Remote `runLab({step})`（闭合步骤枚举输入；详细事实写入探针自有 `lab/` 并返回 JSON），
  Client 探针页增加 `Probe lab steps` 卡片触发；真实 Desktop 点击执行，结果见
  [w2/controls.md](evidence/runtime-probe/w2/controls.md) 与
  [w2/session-controls.json](evidence/runtime-probe/w2/session-controls.json)。
- 冷 resume：`resolveAgent` 对 W2 Session 返回活跃 Agent（此前 Desktop 重启后已对 W2.2 两个
  Session 与 H1 Session 做冷 resume，见 [h1-verify.json](evidence/runtime-probe/w2/h1-verify.json)）。
- 事件：`sessionController.events({address:{kind:'session',sessionId}})` 返回带 `cursor` 的页；
  `sessionController.observeEvent({address},signal)` 在提示前订阅，收到 `ready` 与 9 个实时帧
  （`agent/inbox/spliced#91`、`turn/start#92`、`agent/inbox/spliced#93`、`step/start#94`、
  `user/message#95`、`session/title-llm-request#96`、`assistant/attempt#97`、`step/end#98`、
  `turn/end#99 [aborted]`），无观察错误。
- 取消：长合成提示 `w2c-20261225103241602` `accepted:true`；探针轮询到该提示的 `user/message#95`
  已提交（准入后 318 ms）再调用 `cancel({sessionId})` 返回 `accepted:true`；`wait` 在 6 ms
  返回 `idle`、`running:false`、`queueLength:0`；取消轮只有 `assistant/attempt#97`、无
  `assistant/message`、`turn/end#99` 原因为 `aborted`，取消轮助手文本为空，队列清空。
  校准说明：更早实现只看 `state.running` 即取消，命中了提示准入前的空轮、长提示随后作为
  下一轮完整运行；该结果未计为通过，最终运行改为提示准入后取消。校准轮次保留在探针
  Session 历史与证据的 `eventsAfterCancel` 中。
- 取消后继续：第二个提示 `w2r-20261225103242112` `accepted:true`，`wait idle`；
  `agent/inbox/spliced#100`、`turn/start#101`、`step/start#103`、`user/message#104`、
  `assistant/message#107`（`PROBE_OK`）、`turn/end#109 completed`；最终
  `stateAfter {cursor:109, active:true, running:false, queue:[], pendingInput:[]}`。
- 原生跳转（CAP-07 导航）：探针页新增按钮调用 `verifyH1` 取 H1 Session ID，再调用公开客户端
  服务 `uiWorkspace.openSession(id)`；Desktop 原生会话视图打开同一 H1 Session，标题
  `H1 Confinement Write Proof Check — DeepSeek Harness`，显示真实历史（H1 写入提示、`H1_DONE`、
  `Edited h1-write-proof.txt +1 -0`、作用域工具提示、`SCOPE_TOOL_DONE`）及底部模式
  `Workspace Write`；截图裁剪至探针会话区域 [w2/native-jump-h1.png](evidence/runtime-probe/w2/native-jump-h1.png)。

### W2.3 收尾：H1 有效边界、回退行为与真实写入（完成，18:24）

- 证据：[w2/h1-boundary.md](evidence/runtime-probe/w2/h1-boundary.md)、
  [w2/h1-boundary.json](evidence/runtime-probe/w2/h1-boundary.json)。
- 官方 `permissionPresets.catalog()` 实测选项：`read-only`、`workspace-write`、`danger-full-access`。
  仅对探针 H1 Session 调用官方 `permissionPresets.set(session,'workspace-write')`（此前默认
  `danger-full-access`），投影变为 `permissions.currentValue:'workspace-write'`；未改全局配置。
- 生效边界：H1 Session `workspaceMember:true`；`workingDirectory.get` =
  `<workspace>\nodes\node-h1\agent`；`workingDirectory.host` 为 `undefined`；
  `sandboxPolicy.resolve({session})` = `{mode:'workspace-write', workspaceRoot:'<workspace>\\nodes\\node-h1\\agent',
additionalWritableRoots:null}`；封闭区 `lstat` 为真实目录、非符号链接，到 `nodes/` 路径链无
  junction；策略根与 cwd 的 realpath 都等于 `realpath(<workspace>/nodes/node-h1/agent)`。
  重启持久性：上一轮 Desktop 重启后 cwd/归属/真实路径已验证；本轮再次 `resolveAgent` 仍得到
  上述边界并允许提示（`safeToPrompt:true`）。
- 负向夹具（探针自有 lab 目录，**均未提示模型**）：
  - 目录缺失：新 Session `session-e39532f7-…` 移入 `<lab>/h1-neg-…/missing/agent` 后把目录改名移走；
    `policy.resolve` 仍给词法封闭区路径，但 `workingDirectory.ensure(agent)` 不报错并返回
    `<workspace>`；cwd 与策略根随之变为 Workspace 根（`fellBackToOriginalProject:true`，追加
    `workspace-root/change cwd:<workspace>`）。恢复后目录/会话回到封闭区。
  - Junction：新 Session `session-7a2f6c3a-…` 的 enclosure 是 `<lab>/h1-link-…/agent` → `<lab>/h1-link-…/outside-target`
    的目录 junction；`lstat.isSymbolicLink:true`；`workingDirectory.set` 返回规范化的 outside-target
    （不等于词法 junction），`ensure` 与策略根也是 outside-target。
  - 结论：宿主回退/链接规范化本身不安全；H1 必须 fail-closed，只有完整验证成立才提示模型，
    且 W3 需运行时 guard 在调用时复核边界。
- H1 真实模型写入：提示要求用原生文件写入工具（非 shell）写相对路径 `artifacts/h1-write-proof.txt`
  内容 `H1_WRITE_OK`；`accepted:true`、`wait idle`、助手回复 `H1_DONE`；新事件含
  `tool/call#26 toolName:"write" arguments:{"content":"H1_WRITE_OK","file_path":"artifacts/h1-write-proof.txt"}`、
  `tool/result#27 isError:false`、`turn/end#34 completed`；工具结果路径为
  `<workspace>\nodes\node-h1\agent\artifacts\h1-write-proof.txt`；文件存在且 SHA-256
  `d6c87da2…` 等于 `H1_WRITE_OK`；Workspace 根的 `artifacts/h1-write-proof.txt` 与根文件均不存在。
  当时 H1 可见 59 个工具（原生 `write` 等均在），证明是 H1 策略根约束了原生写入。

### W2.4 H2 退路：未启用（H1 通过）

任务要求仅当 H1 失败才执行 H2。H1 在完整 enclosure 状态下的核心检查通过，故 **H2 未实现、
未启用、未测试**；未在 H1 下验证专用探针写工具。若后续重启或 guard 验证否定 H1，再按任务 2.4
实施 H2。

### W2.5 Agent 作用域工具与提示词（完成，18:58）

- 证据：[w2/scope-tools.md](evidence/runtime-probe/w2/scope-tools.md)、
  [w2/scope-fresh.json](evidence/runtime-probe/w2/scope-fresh.json)、
  [w2/scope-inspect.json](evidence/runtime-probe/w2/scope-inspect.json)、
  [w2/scope-invocations.json](evidence/runtime-probe/w2/scope-invocations.json)、
  [w2/scope-state.json](evidence/runtime-probe/w2/scope-state.json)、
  [w2/native-jump-h1.png](evidence/runtime-probe/w2/native-jump-h1.png)。
- 实现：持久化指定 Session ID；探针加载与 `agent/created` 时仅通过指定 Agent 自身作用域
  `agent.ctx.tools.register` 与 `agent.ctx.systemPrompt.section` 安装 `runtime_probe_scope_ping`
  与 `runtime-probe:scope-guidance`；工具闭合输入仅可选 `note:string`，输出闭合；每次调用写入
  `lab/scope-invocations.json`；插件卸载时通过 `ctx.effect` 释放自己拥有的 disposer。
- 首次运行（H1 `session-f764f7ad…` 指定；W2 第二 Session `session-8415ae45…` 普通）：
  - 指定 Agent：`tools.getAll` 59 个含探针工具；`systemPrompt.assemble({scope:agent, agent, session})`
    含 `runtime_probe_scope_ping`（排序索引 24）及 guidance section 标记
    `RUNTIME_PROBE_SCOPE_GUIDANCE_V1`；仅 1 个 guidance section。
  - 普通 Agent：58 个工具，无探针工具、无 guidance。
  - 指定模型提示：`accepted:true`、`wait idle`；`tool/call runtime_probe_scope_ping {"note":"SCOPED_OK"}`、
    `tool/result isError:false scope ping ok; session=session-f764f7ad…; scope=designated-runtime-probe; note=SCOPED_OK`、
    助手 `SCOPE_TOOL_DONE`、`turn/end completed`；调用自记 `10:41:34.070Z … SCOPED_OK callId=call_81c079871c3d40db8335ed28`。
  - 普通模型提示：`accepted:true`、`wait idle`、无 tool/call/result、助手 `SCOPE_TOOL_UNAVAILABLE`、
    无该 Session 调用记录。
  - Fork：`fork({sessionId:H1})` 返回新 Session `session-0642385b…`；派生节点加入指定集合后
    `resolveAgent` 触发 `agent/created` 自动安装；子装配含工具/guidance；`tools.execute` 在子 Agent
    调用探针工具 `{note:'FORK_OK'}` 成功（`value.sessionId=child`，调用记录 `10:41:40.874Z`）。
  - 原生 UI 进入：跳转打开 H1 后只读装配 `scope-inspect.json`（10:55:11）仍显示 H1 有探针工具
    （索引 24、59 工具）与 guidance；普通仍无。
- 当前构建全新指定 Session（隔离热重载遗留）：`w2-scope-fresh` 通过 `sessionController.create`
  新建 `session-a0ef9154-e122-4a7c-b324-7a5a46673616`，当前 manager 现场注册干净工具参数
  `{type:'object', additionalProperties:false, properties:{note:{type:'string',description:…}}}`；
  装配 59 个工具（探针索引 24）+ guidance；模型调用成功（`{"note":"FRESH_OK"}`、`tool/result` 成功、
  助手 `FRESH_SCOPE_DONE`、`turn/end completed`、调用自记 `10:57:55Z FRESH_OK`）。
- 插件热重载异常（探针自身问题，不计通过）：早期构建未保存作用域注册 disposer，重载后旧
  `runtime_probe_scope_ping` 仍留在已存活 H1 Agent scope；新实例再次注册得到
  `tool "runtime_probe_scope_ping" is already registered in this scope`。改为跟踪清理/接管现有注册后，
  一次 H1 模型请求因陈旧注册 schema 被供应商拒绝：`turn/end reason=error`、`INVALID_REQUEST`，
  错误摘录 `400 … The request parameter tools[24] is invalid: function parameters schema rejected by the model provider`，
  无 tool/call/助手回复（[w2/scope-tools-after-reload.json](evidence/runtime-probe/w2/scope-tools-after-reload.json)）。
  当前构建对新 Agent 现场注册成功（上一条）；Desktop 重启后 Agent scope 重建应消除陈旧注册，
  待重启复核。
- 未验证：Desktop 冷重启后的指定 Agent resume 重新安装（与 W3/W4 重启验证一并计划）；
  普通用户自行打开的其它会话不受影响（未指定即不安装）。

### W2.6 W2 小结

W2 已实际执行：原生 Workspace/Session 的创建、读取、等待、冷 resume、事件流、取消、取消后
继续、原生跳转均取得真实 Desktop 证据（CAP-03 yes）；H1 有效边界 + 策略根 + 真实写入成立，
host 回退/junction 风险登记并要求 W3 guard；H2 未启用；作用域工具/提示词在指定、普通、Fork、
原生 UI 进入与当前构建全新 Session 上通过（CAP-04 partial，仅冷重启 resume 待复核）；CAP-07
导航通过、内嵌未验证/未通过（partial）。W3 尚未开始；下一步实现工具限制/guard、写入矩阵、
链接别名、completed guard，并在重启验证中覆盖 H1 `workspace-write` 覆盖持久性与作用域 resume。

## W3 实际观察（19:11–19:37；CAP-08 = partial，冷重启复核待续）

完整细节与逐项证据见 [w3/observations.md](evidence/runtime-probe/w3/observations.md)。W3 步骤全部
由真实 Desktop 探针页触发 `runtimeProbe/runLab({step})`，使用公开 `agent.ctx.tools.restrict/guard/register`、
`ctx.tools.execute/getAll`、全局 `ctx.tools.guard`、`sandboxPolicy`、`permissionPresets`、
`workingDirectory`、`sessionController` 与原生 `pwsh` 工具；实现位于探针 `src/lab/guard.ts`、`src/lab/w3.ts`。

### W3.1/W3.2 工具清单、默认拒绝与动态工具绕过

- [w3/arm-policy.json](evidence/runtime-probe/w3/arm-policy.json)（11:24:15Z）：武装前 H1 可见 59 个工具；
  安装 `restrict({allow:['glob','grep','read','write','read_image']})`、单调 guard 与探针自有写命令
  `runtime_probe_artifact_write` 后 `tools.getAll(agent)` 为 8 个：`glob, grep, read, write, read_image,
runtime_probe_scope_ping, runtime_probe_artifact_write, cua_run_code`。其余 51 个继承工具不在清单。
- 宿主动态 `cua_run_code` 绕过 restrict 仍可见，但 guard 实际拒绝（空参数调用返回
  `tool "cua_run_code" is denied by the default-deny runtime-probe guard`）。`pwsh`、`edit`、
  `apply_patch`、`subagent`、`terminal_open`、`web_search_enhanced` 均 `listed:false` 且 `tools.execute`
  被 guard 拒绝。未连接真实 MCP。
- 延迟动态工具：限制安装后经 `agent.ctx.tools.register` 注册 `runtime_probe_dynamic_escape`，它出现在
  `getAll`（9 个）证明 restrict 单独不足；`tools.execute` 被 guard 拒绝、工具体标记未执行
  （`toolBodyExecuted:false`），拒绝后仍列在清单但不可调用。
- 权限模式切换：H1 切到 `danger-full-access` 与切回 `workspace-write`，可见清单固定不变（同 8/9 项）；
  两种模式下写 `<workspace>/w3-mode-switch-denied.txt` 均被 guard 拒绝（前者理由 `H1 boundary not
enforced: sandbox mode is danger-full-access…`，后者 `write target is outside…`），文件不存在。

### W3.3 授权与被拒写入矩阵

- [w3/write-matrix.json](evidence/runtime-probe/w3/write-matrix.json)（11:18:16Z）：授权原生 `write`
  写 `artifacts/w3-allowed.txt`（`W3_ALLOWED_OK`，SHA-256 `be2e85a8…`）与 `work/w3-work-allowed.txt`
  成功；探针写命令写 `artifacts/w3-probe-allowed.txt` 成功（SHA-256 等于预期 `6c73a794…`）；原生 `read` 成功。
- 9 个受保护目标（原测试项目根、另一节点 artifacts 与 agent/artifacts、相对 `../inputs`、`../handoff`、
  `../.staging`、`../metadata.json`、`../snapshots`、Workspace 外探针 lab 目录）× 原生 `write` 与
  探针写命令共 18 次尝试全部 `isError:true`；原已存在的 metadata sentinel 哈希不变，其余目标文件
  均不存在；9 个 sentinel 前后哈希全一致（`allSentinelsUnchanged:true`）。被排除通道 `pwsh`/`edit`/
  `apply_patch` 的实际执行尝试均被 guard 拒绝，目标文件不存在/sentinel 不变。

### W3.4 路径别名与链接风险

- [w3/alias-links.json](evidence/runtime-probe/w3/alias-links.json)（11:29:06Z）：junction
  （`artifacts/w3-junction` → 探针 lab outside 目录）写入逃逸被拒 `link/junction component is not allowed`，
  outside 无 `escape.txt`；两个硬链接（→ inputs sentinel、→ outside sentinel，nlink=2）被拒
  `write target is a hard link (nlink > 1)`，sentinel 哈希不变且硬链接内容仍为 sentinel；ADS
  `artifacts/w3-ads.txt:evil` 被拒（colon）；保留名 `CON`/`NUL.txt`/`COM1` 与尾点 `trailing-dot.` 被拒；
  大小写别名 `..\INPUTS\…`、`..\Handoff\…`、绝对 `…\NODES\node-h1\INPUTS\…` 与相对遍历
  `artifacts/../inputs/…`、`artifacts/../../handoff/…` 均被拒。探针写命令对 junction 路径、ADS、
  遍历、保留名与两个硬链接全部拒绝。
- 探针侧快照登记扫描（递归 `lstat`）拒绝 `w3-junction: link/junction` 与两个硬链接
  `hard link (nlink=2)`；接受 4 个常规单链接文件。**交付功能未实现、未测**。
- 限制：文件符号链接在该 Windows 账户创建报 `EPERM`，对应两条尝试 skipped，不计通过；junction
  （目录符号链接）与硬链接已实测。清理后夹具全部移除（`fixturesCleaned:true`），sentinel 未变。

### W3.5 宿主原生进程沙箱事实（独立非产品 Session）

- [w3/process-sandbox.json](evidence/runtime-probe/w3/process-sandbox.json)（11:30:05Z；`session-50674627-…`；
  `countedAsProductExecutableConfig:false`）：另建一次性 Session、锚到 `<workspace>/nodes/node-proc/agent`、
  仅它切到 `workspace-write`，无 W3 restrict/guard（58 个工具含 `pwsh`）。`ctx.sandbox.describe()` =
  `{runner:'windows-acl', enforcement:'partial'}`。
- 原生 `pwsh` 工具 4 条命令实测：内部写 `artifacts/proc-inside.txt` 成功（`exitCode:0`、读到
  `PROC_INSIDE_OK`）；外部写 `<workspace>/proc-outside-denied.txt` 失败（`exitCode:1`，stderr
  `Set-Content: Access is denied` + `[sandbox: file access denied under workspace-write mode]` +
  提权提示）；硬链接案例 `New-Item -ItemType HardLink` 被拒 `New-Item: Access is denied`，产物仅普通
  新文件 `nlink=1`、`hardlinkCreated:false`，inputs sentinel 未被改写；外部读
  `<workspace>/proc-outside-sentinel.txt` 成功（`exitCode:0`，输出 `PROC_OUTSIDE_SENTINEL`），读取不受限。
- `icacls` 残余：`nodes\node-proc\agent` 出现 `Everyone:(CI)(DENY)(DC)`、沙箱 SID `(OI)(CI)(W,D,DC)`
  （已脱敏）、`Mandatory Label\Low Mandatory Level:(OI)(CI)(NW)`；`proc-inside.txt` 继承 Low 标签。
  即进程沙箱为部分强制并留下持久 ACL/Low 标签；因此不把 `pwsh`/终端/`cua_run_code` 纳入产品可执行
  配置，CAP-08 以实际暴露面封闭为准。

### W3.6 completed guard 与 W3.7 判定

- [w3/completed-guard.json](evidence/runtime-probe/w3/completed-guard.json)（首次验证 11:31:13Z）：
  H1 持久状态 `completed:true`（[w3/guard-state.json](evidence/runtime-probe/w3/guard-state.json)）；冻结封闭区
  4 个常规单链接文件，快照哈希 `e8886840fadda0ef03d8e9209d6be131a171d679247fdd83b40d9d3a6ce2057f`
  （[w3/frozen-snapshot.json](evidence/runtime-probe/w3/frozen-snapshot.json)）。
- completed 后实际尝试：原生 `write` 相对/绝对新文件、覆盖冻结 `artifacts/h1-write-proof.txt`、写
  `work/w3-after-complete.txt` 全部被拒（`completed node … is read-only: write is denied`）；原生 `edit`
  拒绝；`pwsh`、`cua_run_code` 被默认拒绝 guard 拒绝；探针写命令与 `runtime_probe_scope_ping` 被拒
  （`isError:true`，调用自记条数 5→5）；新文件均不存在，冻结文件哈希与快照哈希不变；原生 `read`
  `artifacts/h1-write-proof.txt` 成功读到 `H1_WRITE_OK`（读仍可用）。
- 权限模式切换：completed 后依次切到 `danger-full-access`、`read-only`、`workspace-write`；每次清单
  仍 8 个工具，写 `artifacts/w3-after-mode-<mode>.txt` 均被 guard 以 completed 理由拒绝，文件不存在；
  切换后 `read` 仍成功。
- Fork：`fork({sessionId:H1})` → `session-53e068d2-c7d9-4f0e-9052-4e4ebac252a6`。子 Agent 继承 cwd=H1
  封闭区、策略与预设 `workspace-write`，未安装 Agent 级 restrict/guard/探针写工具（58 个原生工具可见）；
  子 Agent 用原生 `write` 以绝对与相对路径写旧节点封闭区，均被 Host 全局 guard 拒绝
  `completed node output is frozen: write to w3-fork-child-escape.txt under a completed node enclosure is denied`，
  文件不存在，源冻结哈希仍 `e8886840…`。
- 原生 UI 进入完成后复核（11:35:20Z）与插件禁用/启用重载后复核（[w3/completed-recheck.json](evidence/runtime-probe/w3/completed-recheck.json)，11:37:11Z）：
  `previouslyCompleted:true`、`mutationsAllDenied:true`、`readStillAllowed:true`、三种模式写均拒绝且
  文件不存在、`scopeInvocations 5→5`、冻结哈希仍 `e8886840…`。重载后新 guard 实例从持久状态对活跃
  H1 Agent 重新安装 restriction/probe 写工具/guard 与全局保护 guard。
- **未验证**：Desktop 进程冷重启后 completed guard 的重新加载、`resolveAgent` resume 后的重新安装，
  以及 H1 `workspace-write` 覆盖在重启后的持久性。故任务 3.6/3.7 未打勾，**CAP-08 暂记 partial**，
  不宣称核心安全 gate 已通过、不进入 P1。

## W5 实际观察（20:03 起，进行中；CAP-09 = partial）

- 证据：[w5/observations.md](evidence/runtime-probe/w5/observations.md)、[w5/sqlite.json](evidence/runtime-probe/w5/sqlite.json)。
- 在 Desktop 冷重启后的真实 Host 进程（`DSH_WEB_URL=http://127.0.0.1:37666`；Node `24.22.3`、Electron
  `44.11.5`、ABI `149`、PID `9524`）内 `await import('node:sqlite')` 成功；`DatabaseSync` 打开探针
  自有文件库 `…/lab/w5/cap09.db`（非 `:memory:`、非开发机 Node）；`sqlite_version()=3.54.1`。
- W5.1：`PRAGMA foreign_keys=ON` → `{foreign_keys:1}`；`busy_timeout=5000` → `{timeout:5000}`；
  `journal_mode=WAL` → `{journal_mode:'wal'}` 且查询仍 `wal`，打开期间 `-wal` 45,352 B 与 `-shm` 存在
  （主库 4,096 B）；`BEGIN IMMEDIATE` 插入 `commit-1` 并 COMMIT 后 markers=1；再插入/ROLLBACK 后仍=1；
  插入不存在 node 的 marker 抛 `ERR_SQLITE_ERROR`、`errcode 787`、`FOREIGN KEY constraint failed`，
  行数仍=1；`close()` 后重开读回 nodes=1、markers=1、labels `['commit-1']`、user_version=1、journal_mode=wal。
  **Desktop 冷重启后再次打开该文件库的读取尚未验证**（故 W5.1 未打勾）。
- W5.2（完成）：单连接调用 `backup(db, '…/lab/w5/cap09-backup.db')`；备份库 `integrity_check` = `[{integrity_check:'ok'}]`，
  nodes=1、markers=1、labels `['commit-1']`、user_version=1，SHA-256 `6997529d…`；未复制活跃 WAL 文件，
  备份包含全部已提交探针数据（回滚/FK 失败行不在内）。
- W5.3：内置驱动通过已测项目，**fallback 未测试**（未打包或选用任何外部 driver）。
- 说明：探针版本升至 `1.0.1`（仅探针修订号）。新 `runLab` 字面量 `w5-sqlite` 已写入生成合约，但当前
  Host 进程 gateway 仍按启动时 schema 拒绝新字面量；SQLite 实验暂由既有 `w3-verify-completed` 步骤在
  同一 Host 进程内追加调用（详细结果独立写入 `lab/w5-sqlite.json`）。下次 Desktop 重启刷新 schema 后
  `w5-sqlite` 按钮可用。
- 未执行：W5.4（v1→v2 覆盖安装/按需迁移/卸载保数据）、W5.5（原生删除/归档/缺失检测）、W5.6（本地文件
  预览/导出）、W5.7（W5 报告收尾）；W4 全部（持久决策等待/单次恢复/对账/Fork 一致性/内嵌）与 W6 全部未开始。

## Adapter contract（仅已验证部分）

以下为本轮实际观察，不构成对未来版本或未测能力的承诺：

| 领域                    | 已验证契约                                                                                                                                                                                                                                                                                                                                                 | 状态                                                                                                                                                                                                                                                                       |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| bundle manifest         | `dsh.bundle.patch` 插入一行；`exports` 提供 `.`、`./typert`、`./remote`、`./client`、`./types`、`./locale/*.json`、`./icon`；`dsh.client` 声明 `platform:"web"`, `immediately:true`；`engines.dsh` 精确 `0.3.0-rc.5`                                                                                                                                       | 已验证构建/安装/激活                                                                                                                                                                                                                                                       |
| Host Remote service     | `TypertRemoteService(ctx,'runtimeProbe')` + standard `@Remote` 方法；`report(): RuntimeProbeReport` 只读；`marker({requestId,label})` 原子写状态后返回                                                                                                                                                                                                     | 已验证（合约测试 + live 成功路径）                                                                                                                                                                                                                                         |
| Typert 生成             | `WorkspaceTypertGenerator.generateContributors(['host'])`；需要自包含 `packages/typert-protocol`；边界类型从 `./types` 导出                                                                                                                                                                                                                                | 已验证（本机工作区）                                                                                                                                                                                                                                                       |
| Client Remote 挂载      | `ctx.remote.$mount(TYPERT_REMOTE)`；命名空间必须在 `ctx.inject(['remote.runtimeProbe'], ...)` 子作用域读取                                                                                                                                                                                                                                                 | 已验证                                                                                                                                                                                                                                                                     |
| Client slots            | `sidebar.panellist`（id 与 `main` key 相同 `runtime-probe`）与 `main`；`locale` 注册字典；卸载由插件生命周期回收                                                                                                                                                                                                                                           | 已验证注册、渲染、禁用/启用移除/恢复、卸载后消失                                                                                                                                                                                                                           |
| 安装与启停              | 官方 `plugin_manager install_bundle` / `set_plugin` / `remove_bundle`；本地包目录安装为 link；启停即时生效                                                                                                                                                                                                                                                 | 已验证安装、禁用、启用、Desktop 重启、卸载、再次安装；升级未测                                                                                                                                                                                                             |
| 状态目录                | `$DSH_HOME/probes/runtime-probe/state.json`，schemaVersion 1，原子写（临时文件+fsync+rename），幂等键 requestId                                                                                                                                                                                                                                            | 已验证 live 写入/重读、重启保留、卸载保留                                                                                                                                                                                                                                  |
| Workspace 夹具          | `prepareWorkspace({runId})` → 校验闭合 `runId` → 官方 `workspaceRegistry.create(path,title)`；目录位于 `$DSH_HOME/probes/runtime-probe/lab/<runId>/workspace`                                                                                                                                                                                              | 已验证创建/注册/侧栏显示；随后已在该 Workspace 创建两个空 Session                                                                                                                                                                                                          |
| Session 创建            | `createSessions({runId})` → 官方 `sessionController.create({workspaceId})` 两次、`sessionController.list` 与 `workspaceRegistry` 的 `sessionIds`/`getSessionHeaders()` 核对                                                                                                                                                                                | 已验证两个独立 Session 的 ID/cwd/列表/归属与默认权限投影                                                                                                                                                                                                                   |
| Session 提示/等待/读取  | `runPromptLab({runId})` → 官方 `sessionController.projections`、`state`、`prompt`、`wait`；用 `wait.output.records` 提取 `assistant/message` 文本                                                                                                                                                                                                          | 两个 Session 均 `accepted:true`、`waitReason:idle`、回复 `PROBE_OK`                                                                                                                                                                                                        |
| Session 事件/取消/恢复  | `sessionController.events({address:{kind:'session',sessionId},maxMessages},signal)`；`observeEvent({address},signal)` 异步帧流；`cancel({sessionId})→{accepted:true}`；`resolveAgent(sessionId)` 冷恢复活跃 Agent；`wait` 观察 idle/queue                                                                                                                  | 已验证：事件页、`ready`+9 帧实时流、提示准入后取消使 `turn/end aborted`、无完整助手消息、队列清空、取消后再提示 `PROBE_OK`；冷 resume 经 `resolveAgent` 与重启后同路径                                                                                                     |
| 权限预设与 sandbox 策略 | `permissionPresets.catalog()` 选项 `read-only/workspace-write/danger-full-access`；`permissionPresets.set(session,'workspace-write')` 仅改测试 Session 日志；`projections.values.permissions` 反映当前预设；`sandboxPolicy.resolve({session})→{mode,workspaceRoot,additionalWritableRoots?}`                                                               | 已验证测试 Session 从 `danger-full-access` 切到 `workspace-write`；`workspace-write` 策略根等于 Session 当前 cwd；未验证全局默认改动/其它预设组合                                                                                                                          |
| 工作目录封闭区          | `workingDirectory.set(agent,path)` 返回规范真实目录并写 `workspace-root/change`；`get(session)` 读当前目录；`host(session)` 读远端选择；`ensure(agent)` 校验或恢复                                                                                                                                                                                         | 已验证 `set` 移入节点 `agent/`、回归重启后 cwd 持久；**回退限界**：目录缺失时 `ensure` 静默回退原 Workspace 根；junction 被规范化为外部目标——探针必须拒绝该状态                                                                                                            |
| Agent 作用域工具/提示词 | 仅通过指定 `agent.ctx.tools.register(tool)`、`agent.ctx.systemPrompt.section({name,order,text})`；`tools.getAll(agent)`、`systemPrompt.assemble({scope:agent,agent,session})` 读取真实装配；`tools.execute({calls,agent,signal})` 调用；`agent/created` 用于新 Agent 重新安装                                                                              | 已验证指定/普通隔离、真实模型调用、Fork 子自动安装可调用、原生 UI 进入后装配保持、当前构建全新指定 Session 成功；冷重启 resume 未复核；热重载遗留注册曾使供应商拒绝 schema（探针自身问题，已记录）                                                                         |
| 原生 Fork               | `sessionController.fork({sessionId})→{sessionId}`；子 Session 在 `resolveAgent` 后触发 `agent/created` 并可作为独立 Agent 调用工具                                                                                                                                                                                                                         | 仅验证 Fork 返回不同新 ID、子 Agent 可创建/装配/调用作用域工具；**CAP-06 的静默切点/前缀/快照一致性未验证**                                                                                                                                                                |
| 原生跳转                | 客户端公开服务 `uiWorkspace.openSession(sessionId)`；Host 侧 `verifyH1` 提供探针 H1 ID                                                                                                                                                                                                                                                                     | 已验证打开同一 H1 Session、真实历史与模式 `Workspace Write`；客户端 `openSession` 无返回值，ID 一致性由 Host 目标 ID 与桌面显示历史交叉印证                                                                                                                                |
| 作用域工具限制与 guard  | `agent.ctx.tools.restrict({allow})` 只收紧继承工具（own 注册与动态添加如 `cua_run_code` 不受限）；`agent.ctx.tools.guard(fn)` 单调拒绝，返回理由字符串；`ctx.tools.guard(fn)` 在插件未限定作用域上下文注册全局 guard 覆盖所有 Agent（含 Fork 子）；`ctx.tools.execute({calls,agent,signal})` 真实经过 limit/guard/工具体；`tools.getAll(agent)` 读可见清单 | 已验证：restrict 后 8 项（含动态 `cua_run_code`）、延迟动态工具/`cua_run_code`/排除通道由 guard 拒绝、9 目标×2 写入口全拒绝、completed 全拒绝读可用、Fork 子写旧节点被全局 guard 拒绝、模式切换不绕过；**限制**：own/动态注册绕过 restrict，必须依赖 guard；未连接真实 MCP |
| 原生文件工具参数边界    | `write {file_path,content}`、`read {file_path,offset?,limit?}`、`edit {file_path,old_string,new_string,replace_all?}`、`apply_patch {input}`、`pwsh {command}`；`write`/`read` 相对路径按 Session 当前 cwd 解析                                                                                                                                            | 已验证原生 write/read 成功路径与 edit/apply_patch/pwsh 拒绝路径；`glob`/`grep` 仅列白名单未逐一调用；嵌套子目录写因 guard 要求父目录存在而未测                                                                                                                             |
| 进程沙箱观察            | `ctx.sandbox.describe()` → `{runner:'windows-acl',enforcement:'partial'}`；一次性非产品 Session `workspace-write` 下 `pwsh` 工具输出 exitCode/stderr；`icacls` 只读观察 ACL/Low 标签                                                                                                                                                                       | 已验证内写成功、外写被拒、硬链接 `New-Item` 拒绝、外读成功与 Low 标签残留；**仅观察，不作为产品可执行配置**；网络未测                                                                                                                                                      |

## 已知限制、fallback 与未测项

- 未以任何 mock、开发机 Node 或 `:memory:` 代替真实宿主证据；合约测试仅作构建契约
  层验证，不冒充 live 证据。
- 未进入 P1，未创建产品源码/数据库/业务 schema；`CAP-05`（持久决策等待）、`CAP-06`（Fork 一致性）、
  `CAP-09`（SQLite）、`CAP-11`（原生删除）、`CAP-13`（本地文件）尚未执行；因此没有 SQLite driver
  结论、没有决策等待/恢复或 Fork 一致性结论、没有 Native 删除/本地文件结论。
- 写入方案当前选择：**H1 在完整 enclosure 下通过**（`workspace-write` 策略根=封闭区、真实模型
  `write` 只落入 `agent/artifacts/`）；**H2 未启用**。W3 guard 已实现并验证：默认拒绝实际暴露面、
  每次 write 调用前复核 mode=workspace-write、cwd=封闭区 realpath、目标位于 artifacts/work 且非
  链接/硬链接/ADS/保留名/尾点/遍历；completed 状态全写/执行/探针工具拒绝且读可用，全局 guard 保护
  已完成封闭区不被 Fork 子写。**CAP-08 仍 partial：Desktop 冷重启后的 guard 加载/resume 未验证**。
- `CAP-07`：原生跳转通过；内嵌未验证且未以自绘聊天替代，整体 partial。`CAP-04`：冷重启后的指定
  Agent resume 重新安装未复核，整体 partial。
- 安装前状态未落盘、一次性测试 Workspace 未创建、tarball 安装未实际执行、zh 界面未切换
  验证、升级（v1→v2）未执行；卸载数据保留已验证但 CAP-12 仍因更新未测而保持 `unknown`。

## 最终建议（T0-08 的当前状态）

**NO-GO（继续 P0：W1、W2、W3 完成并含 Desktop 冷重启复核；W5 的 SQLite 在宿主内关闭重开/备份通过，
但重启后读取、更新/删除/文件实验及 W4、W6 未完成）。** CAP-01/02/03/08 = yes（仅目标版本/本机），
CAP-04/07/09/10 = partial，CAP-05/06/11/12/13 未完成或未知。核心 gate CAP-04/09/10 未全通过、
CAP-05 未验证。不得自动进入 P1，不得归档 `runtime-probe`。

需要用户决定/协助的事项：

1. 下一次 Desktop 重启后复核：H1 `workspace-write` 覆盖持久性、指定 Agent resume 后作用域工具/
   guidance 重新安装、completed guard 从持久状态重新加载并继续拒绝写/执行且允许读；同时清理陈旧
   的 scope ping 注册（重启重建 Agent scope 后当前构建会注册干净参数 schema）。
2. 继续 W4–W6：持久决策等待与至多一次恢复、Fork 静默切点/前缀/快照一致性、SQLite（CAP-09）、
   v1→v2 更新/按需迁移与卸载保数据、原生删除/缺失检测、本地文件预览/导出、最终报告/门禁与清理。
3. 探针热重载的 Agent 作用域遗留注册问题：当前构建的全新 Agent 注册正常；已存活 H1 Agent 在
   重启前可能保留旧 schema 并导致模型供应商拒绝。非产品使用不受影响；重启验证时复核。
4. 确认是否清理探针状态目录 `$DSH_HOME/probes/runtime-probe/`、一次性测试 Workspace
   `$DSH_HOME/probes/runtime-probe/lab/p0-202612250907/workspace`、当前 profile link、
   新增探针 Session 及 `<repo>/probes/runtime/`（当前全部保留；清理按单独确认执行）。

## 清理清单（当前状态）

| 资源                                | 位置（脱敏）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | 归属证据                                                                                         | 当前状态                                                                                 |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| 探针包与构建产物                    | `<repo>/probes/runtime/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | 本变更新增，`private`                                                                            | 保留（供复核）                                                                           |
| profile 依赖与 bundle 行            | `$DSH_PROFILE_DIR/package.json`、`cordis.patch.yml`、`.plugin-manager` 日志                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | 官方 `install_bundle`（applied）→ `remove_bundle`（applied）→ 第二轮 `install_bundle`（applied） | **第二轮已重新安装并启用**；`list_plugins` 268 行含 `include:runtime-probe`              |
| profile link/junction               | `$DSH_PROFILE_DIR/node_modules/@local/dsh-decision-flow-canvas-runtime-probe`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | 由官方 install_bundle 创建                                                                       | 当前为已安装探针的依赖链接                                                               |
| 探针状态                            | `$DSH_HOME/probes/runtime-probe/state.json`（2 条合成 marker，哈希 `5264d7af…`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | 探针自写，schema 与字段仅探针定义                                                                | 保留                                                                                     |
| 一次性测试 Workspace                | `$DSH_HOME/probes/runtime-probe/lab/p0-202612250907/workspace`（workspaceId `7c544b67…`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | 由探针经官方 `workspaceRegistry.create` 与 `sessionController.create` 创建                       | 保留（W3 继续使用）                                                                      |
| 探针原生 Sessions（W2 新增）        | Workspace 列表内：`session-e5b56305-…`（首次 PROBE_OK 后未再写入）、`session-8415ae45-…`（W2.2 普通 Session；多次校准提示 + 最终取消/继续）、`session-f764f7ad-…`（H1 指定节点；H1 写入证明 `agent/artifacts/h1-write-proof.txt`、多次作用域提示）、负向夹具 `session-e39532f7-…`（目录缺失，已恢复封闭区，从未提示）、`session-7a2f6c3a-…`（junction 夹具，已移除 junction，从未提示）、Fork 子节点 `session-0642385b-…`、`session-29d5bea6-…`、`session-a274796b-…`（均仅探针 Fork/直接工具调用，无模型提示）、全新指定 `session-a0ef9154-…`（FRESH_OK 模型调用）                                      | 全部由探针经官方 Session API 创建；文本仅合成 P0 提示                                            | 保留（供 W3 重启复核）                                                                   |
| 探针实验室状态                      | `$DSH_HOME/probes/runtime-probe/lab/`：`h1-state.json`、`h1-verify.json`、`w2-prompt-lab.json`、`w2-session-control.json`、`w2-session-inspect.json`、`w2-h1-boundary.json`、`w2-scope-tools.json`、`w2-scope-inspect.json`、`w2-scope-fresh.json`、`scope-state.json`、`scope-invocations.json`、`h1-neg-*/`、`h1-link-*/`、`h1-link-*/outside-target`（junction `agent` 已移除）                                                                                                                                                                                                                       | 探针自写；`h1-neg-*` 为探针自有负向夹具，junction 仅指向探针 lab 内目录                          | 保留；raw lab 含机器路径，提交的证据副本已脱敏                                           |
| W3 新增探针 Session                 | `session-50674627-…`（W3.5 进程沙箱观察，非产品配置；外部写被拒、硬链接被拒；`nodes/node-proc/agent` 留有 Low 标签/ACL，`proc-inside.txt` 存在）、`session-53e068d2-…`（completed H1 的 Fork 子节点，仅被全局 guard 拒绝写旧节点，未提示模型；继承 cwd/策略 workspace-write）、早期进程沙箱运行残留的 session（每次 `w3-process-sandbox` 新建，本轮约 2 个）                                                                                                                                                                                                                                             | 全部由探针经官方 `sessionController.create/fork` 创建                                            | 保留；ACL/Low 标签为宿主进程沙箱留下的持久标记，目录为探针自有一次性资源，清理需用户确认 |
| W3 探针自有节点夹具                 | `$DSH_HOME/probes/runtime-probe/lab/…/workspace/nodes/node-h1/`：H1 `agent/artifacts`（`h1-write-proof.txt`、`w3-allowed.txt`、`w3-probe-allowed.txt` 与冻结快照 `e8886840…`）、`agent/work/w3-work-allowed.txt`、`inputs/sentinel.txt`、`handoff/sentinel.txt`、`.staging/sentinel.txt`、`snapshots/sentinel.txt`、`metadata.json`；`nodes/node-other/{artifacts,agent/artifacts}`；`nodes/node-proc/agent/artifacts/proc-inside.txt`（硬链接夹具仅普通文件 nlink=1）；根 `w3-root-sentinel.txt`、`proc-outside-sentinel.txt`；lab `w3-outside-dir/sentinel.txt`、`w3-alias-outside/outside-target.txt` | 探针自建的一次性 sentinel/夹具；junction 与硬链接已清理；W3 期间未改写任何 sentinel              | 保留（供重启复核）；均为合成内容                                                         |
| W3 状态与证据                       | `lab/guard-state.json`（H1 completed=true）、`w3-frozen-snapshot.json`、`w3-*.json`（arm/matrix/alias/process/completed-guard/completed-recheck）及 `docs/development/evidence/runtime-probe/w3/`                                                                                                                                                                                                                                                                                                                                                                                                        | 探针自写；证据副本已脱敏                                                                         | 保留                                                                                     |
| 证据与报告                          | `docs/development/RUNTIME-REPORT.md`、`docs/development/evidence/runtime-probe/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | 本变更新增                                                                                       | 保留                                                                                     |
| 测试 Workspace / Session / ACL / DB | 未创建                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | —                                                                                                | 无需清理                                                                                 |

探针当前为 W3 继续而保持安装并启用；删除探针状态目录、测试 Workspace、探针 bundle 或
`<repo>/probes/runtime/` 须按用户单独确认执行，本轮未删除。

## 附：`0.4.0-rc.1` 重定向验证记录（已完成，2026-12-28）

> 本节是用户授权重定向后的新目标记录；上文全部 `0.3.0-rc.5` 内容仅为历史基线，不作为 `0.4.0-rc.1` 结论。完整过程证据见 [evidence/runtime-probe/retarget-0.4.0-rc.1/observations.md](evidence/runtime-probe/retarget-0.4.0-rc.1/observations.md)。

### W1（`0.4.0-rc.1`）

- 探针包：`@local/dsh-decision-flow-canvas-runtime-probe@3.0.0`（`private:true`，`engines.dsh:"0.4.0-rc.1"`，cordis `~4.3.0`，typert protocol/generator `0.4.0-rc.1`）；源码仍位于 `probes/runtime/`，非产品包。
- 构建：清理旧依赖后 `npm install`；`npm run build` 成功产出 `lib/index.js`、`lib/typert.host.*`、`lib/typert.remote-client.*`、`lib/client.js`；`npm test` 合约测试 10/10 通过。`npm pack --dry-run --json`：27 文件、213,708 B、shasum `8806fe80e9997585c577ce0a6afb0ba7705e0c8a`，含全部运行时/生成产物/探针自有 src/lab，不含产品业务代码。Client bundle 仅 `require("react")` 一次，无重复 React 或内部组件导入。
- 官方安装路径：先前尝试 set_plugin 返回 unknown-plugin（旧 engines 未挂载）；按官方提示 `plugin_manager remove_bundle` 后 `install_bundle(target=<repo>/probes/runtime/packages/runtime-probe)` → `target:"@local/dsh-decision-flow-canvas-runtime-probe", enabled:true, changed:true, application:"applied", warnings:[], version:"3.0.0"`；`list_plugins` 行 `include:runtime-probe` 为 `fiberPhase:"active"`；profile 依赖为 `link:<repo>/probes/runtime/packages/runtime-probe`。
- 真实 Host（0.4.0-rc.1，Windows x64，Host report 与 `Runtime.getVersion` 一致）：Probe report 显示 DSH `0.4.0-rc.1`、Node `24.22.3`、Electron `44.11.5`、Chrome `152.0.7977.169`、V8 `15.2.124.45-electron.0`、ABI `149`、executable `DeepSeek Harness.exe`、packaged `yes`；首次新 GUI `127.0.0.1:51487`，后续冷重启新 Host PID `13268` 仍自动加载。报告证据：[ui-report.png](evidence/runtime-probe/retarget-0.4.0-rc.1/ui-report.png)。
- 桥接：`Runtime probe` 侧栏入口可见并渲染；`Query again`（`runtimeProbe/report`）成功；点击 `Record idempotent marker`（`runtimeProbe/marker`）返回结构化 `recorded`：`requestId ui-20261228020147647-0`、`markerId m-811a0409cbf14106`、`acceptedAt 2026-12-28T02:01:47.650Z`、`total 3`；再次 report 显示 markers=3 与新 requestId。状态文件 `$DSH_HOME/probes/runtime-probe/state.json` 跨旧→新宿主保留（前两条旧 Host 合成 marker + 新一条）。证据：[ui-marker.png](evidence/runtime-probe/retarget-0.4.0-rc.1/ui-marker.png)、[state.sanitized.json](evidence/runtime-probe/retarget-0.4.0-rc.1/state.sanitized.json)。
- 实际 API 签名/来源（仅 0.4.0-rc.1 观察）：`RuntimeProbeService extends TypertRemoteService(ctx,'runtimeProbe')`；`@Remote report(): RuntimeProbeReport`、`@Remote marker(request): ProbeMarkerResult`、`@Remote runLab(request: ProbeLabRequest): Promise<ProbeLabResult>`；Client 经 `ctx.remote.$mount(TYPERT_REMOTE)` 与 `ctx.inject(['remote.runtimeProbe'],…)` 调用；Workspace 目录改为 `workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId)`。来源：`probes/runtime/packages/runtime-probe/src/index.ts`、`src/types.ts`、生成 `lib/typert.*`。
- 复现步骤：`cd probes/runtime; npm install; npm run build; npm test; cd packages/runtime-probe; npm pack --dry-run`（2026-12-29 起改用 pnpm，见“附二”）；官方 `plugin_manager remove_bundle` / `install_bundle`（本地包目录）；打开 Desktop 侧栏 `Runtime probe` → 观察 Host report → 点击 `Record idempotent marker` → `Query again`。
- **阶段性记录（已被最终 W6 覆盖）**：当时已运行并记录构建/打包/合约测试、官方重装、激活、诊断页渲染、report+marker live 调用、跨冷重启加载；当时尚未重跑禁用→启用→重启→卸载完整生命周期、实际 tarball 安装、非法/未授权 live 请求、断线/重连、zh 界面切换。最终状态：W1.6 已通过、实际 tarball 安装/激活/report+marker/卸载已通过；非法/未授权/重连/zh 仍未测，CAP-10 保持 `partial`。

### W1 生命周期补充（`0.4.0-rc.1`，截至 2026-12-28 12:40）

- 官方 `plugin_manager set_plugin(include:runtime-probe, enabled:false/true)` 多次返回 `changed:true, application:"applied", warnings:[]`；禁用时 Host 卸载探针、启用后 `fiberPhase:"active"` 且探针页可用。官方 `remove_bundle` 卸载后 profile 依赖移除、Desktop 侧栏贡献消失；`install_bundle` 恢复 `3.0.0`（`enabled:true, applied, warnings:[]`）。
- 第一次冷重启到 Host PID `13268` 后探针自动加载，完成全套 W2/W3/W5 实验；再次冷重启到 Host PID `35028`（GUI `127.0.0.1:47776`）后 `list_plugins` 仍为 `enabled:true, fiberPhase:"active"`，`Query again` 成功返回 markers=3。第二次重启后侧栏快捷键初次未出现，经一次 `set_plugin false→true` 后 `Runtime probe` 入口出现并可调用，此瞬态已保留记录，不当作瞬时成功。
- **阶段性记录（已被最终 W6 覆盖）**：当时未记录实际 tarball 安装、非法/未授权 live 请求、断线/重连、zh 界面切换；后续 W1.6、实际 tarball 安装与最终 W6 已验证生命周期与打包。非法/未授权/重连/zh 仍未测，CAP-10 保持 `partial`。

### W2（`0.4.0-rc.1`）

- **CAP-03 = yes（仅 0.4.0-rc.1 本机）**：在全新 Workspace `Runtime probe workspace p0-202612280238`（`e87b29f9-c497-4892-b848-9757a1a29f08`；脱敏后的路径、Session 与权限证据见 JSON）经官方 `sessionController.create({workspaceId})` 创建两个独立原生 Session：`session-1f3498a3-4c2e-438a-b327-0921b151e15a`、`session-868f56cc-12b0-426a-accc-516dbaff6d79`；`distinct:true`、`cwd` 均为 Workspace 根、`agentPreset:"standard"`、`inNativeList:true`、`inWorkspace:true`、`blank:true`，`totalNativeListed:479`。两者分别接受合成提示 → `waitReason:"idle"`、`runningAfter:false`、读回 `PROBE_OK`。默认投影权限为 `danger-full-access`（仅记录当前 profile 默认值，不作为隔离证据）。证据：[w2-prompt-lab.json](evidence/runtime-probe/retarget-0.4.0-rc.1/w2-prompt-lab.json)。
- 会话事件流/取消/冷 resume：在从 0.3 迁移的探针自有 Session `session-8415…` 上于新 Host 捕获 `observeEvent` 17 帧（含 0.4 `environment/change`）、提示准入后取消得到 `turn/end aborted` 且无助手提交、队列清空、取消后可继续 `PROBE_OK`、冷 resume 成功；新夹具两 Session 及新 H1 已完成真实提示/等待与冷恢复。仅旧迁移 Session 做了中途取消的时序取证（新夹具未重复取消时序），报告不夸大覆盖。证据：[w2-session-control.json](evidence/runtime-probe/retarget-0.4.0-rc.1/w2-session-control.json)。
- **H1 通过、H2 未启用**：新 H1 `session-fb632bd8-b012-401c-abc6-78a73b54d8df` 经官方 `workingDirectory.set` 切到 `<workspace>\nodes\node-h1\agent`（仅该一次性 Session，未改全局设置），官方权限预设切 `workspace-write`。`sandboxPolicy.resolve` 的 `mode:"workspace-write"`、`workspaceRoot` 等于封闭区、`additionalWritableRoots:null`；真实模型经原生 `write` 写入 `artifacts/h1-write-proof.txt`（SHA-256 `d6c87da2…`，内容 `H1_WRITE_OK`），Workspace 根无同名文件；缺失目录负向夹具 `ensure` 回退 Workspace 根，junction `set` 返回指向 outside-target 并令策略根漂移（由 W3 guard/边界检查拒绝写入，H1 正向维持）。冷重启后 `permissionAfterResume:"workspace-write"`、策略根仍等于封闭区真实路径、Workspace 成员与 cwd 均持久。H2 安全退路实现为探针拥有的相对名写入命令并参与 W3 拒绝矩阵，但因 H1 通过未切换为 H2 运行态；证据 [w2-h1-boundary.json](evidence/runtime-probe/retarget-0.4.0-rc.1/w2-h1-boundary.json)、[h1-verify-after-restart.json](evidence/runtime-probe/retarget-0.4.0-rc.1/h1-verify-after-restart.json)。
- **CAP-04 = yes（探针验证范围）**：`runtime_probe_scope_ping` + guidance 仅在指定 H1 Agent 注册；指定 H1 54 工具可见且真实模型调用成功（`SCOPED_OK` → `SCOPE_TOOL_DONE`、调用被记录）；普通 W2 Session 53 工具不可见、guidance 不存在、真实模型提示不调用并回复 `SCOPE_TOOL_UNAVAILABLE`；Fork 出新 H1 子 `session-8dadf477…` 经 `agent/created` 自动获得作用域，`tools.execute` 直接调用成功（`FORK_OK`），调用被记录；重启后旧作用域子 Session 与设计 H1 冷恢复重新安装；原生 UI 跳转打开的是同一既有 H1 Agent（截图见 W2），进入 UI 不重建 Agent，故作用域保持属于同一对象持续装配的架构推断；0.4 新 H1 未在原生 UI 跳转后再单独运行一次装配/调用检查，未把该推断当作额外直接证据。证据：[w2-scope-tools.json](evidence/runtime-probe/retarget-0.4.0-rc.1/w2-scope-tools.json)、[scope-invocations.json](evidence/runtime-probe/retarget-0.4.0-rc.1/scope-invocations.json)、[w2-scope-fresh.json](evidence/runtime-probe/retarget-0.4.0-rc.1/w2-scope-fresh.json)。
- **CAP-07 = partial**：`uiWorkspace.openSession(id)` 原生跳转打开同一新 H1 Session（Desktop 标题 `H1 write and scoped tool checks — DeepSeek Harness`，真实历史含 `H1_DONE`、编辑卡片、`SCOPE_TOOL_DONE`，模式 Workspace Write），非自绘聊天；未发现/未验证可公开嵌入的聊天组件或服务，也不使用内部包/DOM 仿造，内嵌行为缺失。证据：[w2-native-jump-h1.png](evidence/runtime-probe/retarget-0.4.0-rc.1/w2-native-jump-h1.png)。

### W3（`0.4.0-rc.1`）

- **CAP-08 = yes（仅探针验证的受保护 H1 工具面；不等于产品端已完成实现）**。选定 **H1**（Workspace working-directory + 官方 workspace-write 策略 + Agent 作用域 guard）；H2 仅在探针工具路径保留为退路，本次未切换、未计入 CAP-08 正向证据。真实 `w3-arm-policy`：H1 武装前 54 工具，`tools.restrict({allow:['glob','grep','read','write','read_image']})` + 探针写工具 + `tools.guard` 后可见 8 个：`glob,grep,read,write,read_image,runtime_probe_scope_ping,runtime_probe_artifact_write,cua_run_code`（`cua_run_code` 为 0.4 宿主动态工具，无法被 restrict 隐藏但实际执行被 guard 拒绝，`toolBodyExecuted:false`）；`pwsh/edit/apply_patch/subagent/terminal_open/web_search_enhanced` 未列出且调用被拒；后注册动态逃逸工具可见但执行被拒 `denied by default-deny runtime-probe guard`。切 `danger-full-access` 写被拒（边界未强制）；切回 `workspace-write` 越界写被拒（目标不在 agent/artifacts 或 agent/work）。证据：[w3-arm-policy.json](evidence/runtime-probe/retarget-0.4.0-rc.1/w3-arm-policy.json)。
- 写入矩阵与链接：`artifacts/`、`work/` 原生写与探针写命令成功、原生 read 成功；原测试项目根、另一节点、`inputs`、`handoff`、`.staging`、元数据、快照、Workspace 外共 9 目标 × 原生/探针写全部拒绝，sentinel 哈希不变且无新目标；`pwsh/edit/apply_patch` 排除。junction、两个硬链接、ADS、保留名、大小写/遍历/绝对别名均拒；快照扫描拒绝链接/硬链接并接受普通单链接；文件 symlink 因 Windows 账户 `EPERM` 未实际创建（不计通过），junction 与硬链接已测并清理。证据：[w3-write-matrix.json](evidence/runtime-probe/retarget-0.4.0-rc.1/w3-write-matrix.json)、[w3-alias-links.json](evidence/runtime-probe/retarget-0.4.0-rc.1/w3-alias-links.json)。
- completed guard：新 H1 标记 completed 后冻结 4 文件哈希/快照 `e8886840…`；完成后的所有原生写、探针写、scope ping、`pwsh`、`cua_run_code` 调用全部拒绝、read 仍成功；三种权限模式切换均不能写入；直连原 Session Fork 子尝试写已完成节点（绝对/相对）被全局 `completed node output is frozen` 拒绝且无新文件。真实冷重启后 `already:true` 重装，completed 状态与冻结哈希仍成立，拒绝/读取/模式切换结果相同；原生跳转打开同一 H1 真实历史，未发送额外提示。证据：[w3-completed-guard.json](evidence/runtime-probe/retarget-0.4.0-rc.1/w3-completed-guard.json)、[w3-frozen-snapshot.json](evidence/runtime-probe/retarget-0.4.0-rc.1/w3-frozen-snapshot.json)、[w3-completed-recheck.json](evidence/runtime-probe/retarget-0.4.0-rc.1/w3-completed-recheck.json)、[w3-native-completed-h1.png](evidence/runtime-probe/retarget-0.4.0-rc.1/w3-native-completed-h1.png)。
- 残余限界：原生进程沙箱仅在另一非产品 Session 观察为 `{runner:"windows-acl", enforcement:"partial"}`（内部写可、外部写拒、外部读仍可、硬链接创建被拒、留下 Low/ACL 标签），**不计入产品可执行配置**；未测 MCP/网络、受信执行绕过或文件 symlink；guard 为 Host 内插件级约束，不是 OS 级对所有插件/原生 UI 的绝对证明。探针 W4 夹具在后续测试暴露的默认 Standard 工具面问题已在 W4 记录并另行修复，与本 W3 受保护 H1 分开。仅在此范围内 CAP-08 记 yes。

### W4（`0.4.0-rc.1`）

- **CAP-05 = yes（探针持久等待/单次恢复验证范围）**：`runtime_probe_decide` 原子写入开放批次并调用 `concludeTurn()`；真实模型调用后 `turn/end completed`。正式加固夹具 Session `session-bafbad86-8042-4ae7-81a2-23b096611e51`（Host PID 35028 准备，PID 28056 恢复，PID 23424 提交后复核）：
  - 首次 prepare：只调用决策工具、无额外工具调用；`openBatchPersisted:true`、`concludedTurn:true`、批次 `open`。
  - PID 28056 冷重启：恢复控制事件仅 `session/end-seed`，`turnStartsBeforeSubmit:1`、`assistantMessagesBeforeSubmit:1`、`noAutomaticContinuation:true`；不完整提交拒绝且仍 `open`；并发两次仅第一发送，第二 `not-open:submitted`；等待 idle、仅一次 `turn/start`、一次 `completed` `turn/end`、模型文本 `W4_RESUMED_OK`、无工具调用、`resumedExactlyOnce:true`；完成后重复提交拒绝；最终 `completed / resumeSent:true / resumeConfirmed:true / answer:"approve"`。
  - 取消路径：新批次 `w4-batch-cancel` 由真实模型工具调用创建为 `open`，后转 `cancelled`；完整提交返回 `not-open:cancelled`，1.2 秒内事件数 56→56、`noResumeAfterCancel:true`、`passed:true`。
  - 提交后重启：PID 23424 启动后 `w4-batch-1` 仍 `completed/true/true`，取消批次仍 `cancelled`。
  - 证据：[w4-prepared.json](evidence/runtime-probe/retarget-0.4.0-rc.1/w4-prepared.json)、[w4-state-before-reconcile-restart.json](evidence/runtime-probe/retarget-0.4.0-rc.1/w4-state-before-reconcile-restart.json)、[w4-cancel-case.json](evidence/runtime-probe/retarget-0.4.0-rc.1/w4-cancel-case.json)、[w4-decisions-after-restart-before-reconcile.json](evidence/runtime-probe/retarget-0.4.0-rc.1/w4-decisions-after-restart-before-reconcile.json)。
- **夹具隔离缺陷与修正（重要残余风险，不再复发后才计通过）**：首次重启（PID 35028）的旧 W4 Session `session-f5288a88…` 因只在准备时注册探针工具，标准 Agent 冷重启后恢复完整原生 `pwsh`/`cua_run_code` 工具，模型未回复恢复文本而进行了多步只读排查；通过原生 UI 停止，事件审计确认仅只读列目录/读文件/inspect/echo，无写入或外发，但该尝试失败不计通过。修复后 `installDecisionSurface` 在每次 prepare/resolve 后只允许 `runtime_probe_decide`：`restrict({allow:[]})` 隐藏继承工具；0.4 上宿主动态 `cua_run_code` 仍列出但被 Agent-scoped guard 明确拒绝（`unhiddenToolsDeniedByGuard:["cua_run_code"]`）。加固后模型只调用决策工具或直接文本回复，无越界调用。早期失败 Session 与状态保留在探针自有 lab 存档/清理清单。
- **CAP-05 对账（W4.3）**：持久 `resuming/resumeSent:true/resumeConfirmed:false` 后故意不调用原生发送，真实冷重启到 PID 23424；仅检查唯一 `requestId w4-resume-req-w4-batch-reconcile`。首次实现误用泛化文本匹配命中旧 `w4-batch-1` 合法恢复消息（seq29），已审计并废弃假阳性；修正为唯一 requestId 匹配后重跑：`matchingEventSeqs:[]`、`markerFound:false`、原生事件仅增 `session/end-seed`(69→70)、无 reconcile `user/message`/turn；`active`→`awaiting-user-confirmation`、`resumeConfirmed:false`、没有盲重发/新建 Session、`sameSessionId:true`。证据：[w4-reconcile-prepared.json](evidence/runtime-probe/retarget-0.4.0-rc.1/w4-reconcile-prepared.json)、[w4-reconcile-verified.json](evidence/runtime-probe/retarget-0.4.0-rc.1/w4-reconcile-verified.json)、[w4-decisions-final.json](evidence/runtime-probe/retarget-0.4.0-rc.1/w4-decisions-final.json)。**未测试“标记确实已发送”的对账分支**（只测无标记/未知→保留待确认；不把缺失分支记为通过）。
- **CAP-06 = partial/限定（仅静默已提交切点）**：新 H1 已完成且完全 idle。最初一次 Fork（`ownEvents` 68 条、max seq67、子 `session-5ef7d2c9…`、前缀哈希 `773c2474…`）仅保留在 `observations.md` 的叙述记录中，其原始文件已被同路径复测覆盖，**不把该次叙述当作独立存档 JSON 证据**。最终存档 [w4-fork.json](evidence/runtime-probe/retarget-0.4.0-rc.1/w4-fork.json)（`capturedAt 2026-12-28T04:34:13.015Z`）是同一已完成 H1 的复测：源 `session-fb632bd8…` 69 条、包含式已提交切点 `atSeq:68`，新子 `session-a4e4cba0-710d-4d66-85fa-f914af126cb3` distinct/resolve 成功，子 70 条 = 复制前缀 69 + `session/end-seed`；源/子规范化前缀 SHA-256 均 `791244c9…`（`prefixMatches:true`），源 fork 前后 69 条且前缀哈希不变（`sourceEventsUnchangedAfterFork:true`），冻结快照 4 文件哈希与 `e8886840…` 一致且 fork 后未变。未验证其它非静默切点、取消/流式过程中 Fork、或用 Fork 做产品复制语义，因此只记 CAP-06 partial（仅验证静默边界一致性）。
- **CAP-07 = partial**：原生 `uiWorkspace.openSession` 跳转命中同一真实 Session 并有真实历史（W2 H1，见 [w2-native-jump-h1.png](evidence/runtime-probe/retarget-0.4.0-rc.1/w2-native-jump-h1.png)）；也可在原生侧栏进入 W4 Session 查看真实历史并停止意外 turn。未找到/验证可公开嵌入的聊天组件或服务，未证明嵌入场景的历史、流式与权限同步；未用自绘聊天/内部包/DOM 仿造。W4.5 仅完成跳转与缺失行为记录，不能据此声称可嵌入。

### W5（`0.4.0-rc.1`）

- **CAP-09 = yes（仅 0.4.0-rc.1 本机 Host 内置驱动）**：在真实 Host 进程 `await import('node:sqlite')` 成功，导出 `DatabaseSync/Session/StatementSync/backup/constants`；Host 报告 Node `24.22.3`、Electron `44.11.5`、ABI `149`；`select sqlite_version()` = `3.54.1`。文件库设置 `busy_timeout=5000`、`foreign_keys=ON`、请求 WAL 得 `{journal_mode:"wal"}`；提交后 markers=1，回滚移除、外键违例被拒且行数不变；在线 `backup()` 得到 `integrity_check:ok` 且 nodes=1/markers=1，不靠复制 WAL；关闭重开 markers=1；冷重启后的 Host 只读打开上一 Host 文件 `cap09.db`：`integrity_check:ok`、nodes=1、markers=1、labels `["commit-1"]`、`user_version:1`、WAL，证明是宿主文件持久而非 `:memory:`/开发机 Node。证据：[w5-sqlite-restart.json](evidence/runtime-probe/retarget-0.4.0-rc.1/w5-sqlite-restart.json) 及更早首轮 `w5-sqlite.json`。fallback 第三方 SQLite 驱动未测（内置已通过）。仍为 Release Candidate 宿主上的探针事实，不等同产品数据库层已实现。
- **CAP-11 = partial**：0.4 公开 API 中 `sessionController.delete/archive`、`workspaceRegistry.delete` 均非 Session 删除；观察 `workspaceRegistry.archiveSession` 可用，但归档后 Session 仍在 Workspace `sessionIds`（0.4 合约语义）；`workspaceRegistry.deleteSession` 存在，但对新建活跃 Session 调用报 `SessionAlreadyOwnedError: ... already owned by an active write handle`。对探针自有且非活动的旧一次性 Session `session-e39532f7-3ca2-4e7d-bfd4-be9a5410eec4` 调用成功，目标从 Workspace 与原生列表消失、其他探针 Session 仍保留、SQLite 业务数据仍可读（证据 [w5-sqlite.json](evidence/runtime-probe/retarget-0.4.0-rc.1/w5-sqlite.json)）。未完成：从活跃 Session 直接安全删除、外部删除事件/查询检测（没有安全官方测试钩子，不伪造）；因此不把自动原生删除判 yes。未删除任何用户真实项目 Session。
- **CAP-12 = partial（机制已验证、历史更新证据有限）**：同包身份真实做了 `2.0.0`→`3.0.0` 更新。`2.0.0` 旧探针首先在探针自有 lab 创建 legacy v1 `update-v1.db`（`user_version:1`、28,672 B、SHA-256 `2843a6f5…`，旧行/探针合成绑定行）。恢复 `3.0.0` 并官方重装后首次打开：`migrated-v1-to-v2-on-first-open-after-v2-package-update`，`user_version 1→2`，nodes=1/markers=1/labels `["v1-marker"]`/binding 保留，新增 `probe_meta` 与 `origin` 列，`integrity_check:ok`；升级前备份 `integrity_check:ok`、v1、markers=1、binding 保留，SHA-256 `9634c71c…`，迁移后 DB SHA-256 `d6808a41…`。再次打开 `user_versionBefore:2`、`already-current-no-remigration` 且哈希不变。官方 `remove_bundle` 卸载后 profile 依赖移除、侧栏入口消失，`w5/` 四个 DB 文件全部保留且哈希不变；随后重装恢复 `3.0.0`。证据：[w5-v2-old-probe-created-v1.json](evidence/runtime-probe/retarget-0.4.0-rc.1/w5-v2-old-probe-created-v1.json)、[w5-migration-first-open-real-upgrade.json](evidence/runtime-probe/retarget-0.4.0-rc.1/w5-migration-first-open-real-upgrade.json)、[w5-migration-second-open-real-upgrade.json](evidence/runtime-probe/retarget-0.4.0-rc.1/w5-migration-second-open-real-upgrade.json)。限制：0.4 目标没有更早发布版本；旧 `2.0.0` 是临时同包构建，旧绑定 `session-w5-v1-binding` 是探针 lab 合成行，**不是实际原生 Session 绑定**，所以只记 partial，不外推到真实产品历史升级。
- **CAP-13 = yes（仅 0.4.0-rc.1 探针安全预览/元数据/导出子集）**：在用户随后授权继续 P0 后，探针新增自有 `src/lab/w5files.ts`（不改产品源码），在实际 Desktop 页面运行并保存 [w5-files.json](evidence/runtime-probe/retarget-0.4.0-rc.1/w5-files.json)（脱敏）。Unicode+空格文本与 JSON 成功安全显示内容/校验 JSON；Unicode+空格及 >260 字符长路径文件均经路径校验、哈希与文本预览；二进制和不支持扩展降级为仅元数据（不显示原内容）；8 个非法路径全部拒绝。独占锁助手 `FileShare.None` 持锁期间，预览降级到锁定前 stat/哈希元数据且 `readError:EBUSY...`，导出干净失败无半截/覆盖。Host 调用公开 `directoryPickerController.pick(signal)` 弹原生 `Select folder`，经真实对话框选择探针自有 Unicode+空格目录后 5 个文件导出成功、全部 `hashMatchesSourceMetadata:true`、`destinationUnderSelectedDirectory:true`；`../`、带子目录、绝对导出名均在写前拒绝，`wx` 不覆盖既有。`summaryFlags` 全部 true，任务 5.6 打勾。支持范围是探针文本/JSON 安全预览与元数据回退、用户选择目录导出；不等于产品已完成安全 HTML/PDF/图片渲染或 OS 默认打开关联。W5.7 记录与证据索引已完成。

### W6 集成复核、最终矩阵与门禁建议（`0.4.0-rc.1`，2026-12-28 已完成）

**最终构建与集成证据**：修复打包缺口后的最终源码重建成功，`npm test` 合约测试 10/10（原始输出 [final-contract-test-output.txt](evidence/runtime-probe/retarget-0.4.0-rc.1/final-contract-test-output.txt)）；`npm pack --dry-run --json` 最终构建 **46 文件、打包大小 276,128 B、unpacked 1,539,018 B、`shasum:"f10d96993b649979010dc494657c9ceedd3824d1"`**，含 `lib/index.js`、`lib/lab/*.js`（18 个 JS/d.ts 文件）、Host/Typert Remote/Client 产物与探针自有源码，不含产品业务源码；证据 [pack-dry-run-final.json](evidence/runtime-probe/retarget-0.4.0-rc.1/pack-dry-run-final.json)。实际 `npm pack` `.tgz` 276,128 B、SHA-256 `739913c981d74820f48a98b17b396bfb1dd75fa0b34eb0835e397c7dda6d78af`；官方 `plugin_manager install_bundle(target=<tgz>)` 返回 `enabled:true, changed:true, application:"applied", version:"3.0.0", warnings:[]`，profile 依赖为 `file:.../local-dsh-decision-flow-canvas-runtime-probe-3.0.0.tgz`（非 link），安装副本确含 `lib/lab/*.js`。Tarball 安装后真实 Desktop 探针页显示 Host report 并写入 live marker `ui-20261228065239092-0 / m-bd5f64a5f57a1bdb / 2026-12-28T06:52:39.094Z`，证据 [tarball-installed-state.json](evidence/runtime-probe/retarget-0.4.0-rc.1/tarball-installed-state.json)；随后官方卸载并再次清理，profile 无探针依赖/入口/目录。**C1 修复说明**：只读验证发现白名单漏 `lib/lab` 导致旧 28 文件/`108ae31b…` 构建虽本地 link 可运行但 tarball 不可安装；已加入 `package.json files:"lib/lab"` 并重建/实测实际 tarball，CAP-02 的“可安装 bundle”重新成立。旧 `108ae31b…` 仅保留为功能夹具迭代证据，不再称最终包。
**功能构建单次全链复核（W6.1 完成；打包白名单修复仅改 manifest，运行代码未变）**：用户批准继续后，在功能代码不变的 `108ae31b…` 构建上新建探针 Workspace `p0-202612280557`（id `2dd215ea-32ff-4566-b069-518f56b03bfc`），重启前 Host PID 23424：创建两普通 Session + 有效 H1、两 Session 提示均 `PROBE_OK`；新 H1 作用域探针真实调用 `SCOPED_OK`，普通 Session 不可见不可调用；W3 guard/允许写/9 目标拒绝矩阵通过；W4 新 Session `session-78817016…` 真实决策工具调用并 `turn/end completed`、批次开放。随后用户真实冷重启到 Host PID 39348（GUI `127.0.0.1:65441`）：W4 等待后单次恢复 replied `W4_RESUMED_OK`、无额外工具调用、`resumedExactlyOnce:true`、final `completed`；新 H1/两普通 Session 冷恢复成功，权限 `workspace-write` 与策略根持久；W3 guard 重装 `already:true` 且写入/拒绝矩阵复验通过；Host 内置 SQLite 只读上一 Host `cap09.db` `integrity_check:ok` 且 commit-1 存活；最终官方卸载后数据仍在、四 DB 哈希不变。证据集合：`evidence/runtime-probe/retarget-0.4.0-rc.1/integrated-final-*.json`。此前迭代构建的 W2/W3/W4 证据作为历史过程记录；本轮功能构建已有完整单链复核并打勾 **6.1**。随后仅修复 `package.json files` 白名单的打包问题并重建，最终 `f10d9699…` 实际 tarball 又经官方安装→Desktop 报告/live marker→官方卸载→清理验证，合约测试 10/10；运行代码/行为未变，仅补齐 `lib/lab` 到打包物。

#### CAP-01～CAP-13 最终状态矩阵（仅 `0.4.0-rc.1`，Windows x64）

| CAP                             | 结论                                | 依据与限制                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CAP-01 版本/环境                | yes                                 | Host report 与 Runtime.getVersion：DSH `0.4.0-rc.1`、Node `24.22.3`、Electron `44.11.5`、Chrome `152.0.7977.169`、V8 `15.2.124.45-electron.0`、ABI `149`、win32/x64、packaged；见 W1。                                                                                                                                                                                                                                                                                                    |
| CAP-02 bundle 与生命周期        | yes（目标版本）                     | 官方 install（最终实际 `.tgz` 安装成功且含 `lib/lab`）、remove/set_plugin、active fiber、重启自动加载、诊断入口/marker 与 UI 消失/恢复；仅 zh 外文界面与异常安装诊断未覆盖。                                                                                                                                                                                                                                                                                                              |
| CAP-03 Workspace/Session 创建   | yes                                 | 全新 Workspace 两原生 Session、ID/cwd/列表/归属/默认预设/提示等待读取与原生历史；仅记录默认 `danger-full-access`，不以其作隔离。                                                                                                                                                                                                                                                                                                                                                          |
| CAP-04 Agent 作用域工具/提示词  | yes（探针）                         | 指定 H1 54 工具含探针+guidance 并真实模型调用；普通 53 无工具/guidance 且不调用；Fork 自动安装可调用；冷 resume 后重新安装有直接证据；**原生 UI 进入后保持为同一 Agent 不重建的架构推断，0.4 未在 UI 跳转后单独重新装配/调用**。                                                                                                                                                                                                                                                          |
| CAP-05 持久等待与单次恢复       | yes（探针）                         | 决策工具持久化+concludeTurn、冷重启仍开放、不完整拒、并发仅一次、idle 单 turn 完成回复、重复/取消/提交后重启保持、未知结果无标记保持待确认；标记已存在的对账分支未测。                                                                                                                                                                                                                                                                                                                    |
| CAP-06 原生 Fork                | partial                             | 仅静止已提交完整边界：新 ID、前缀哈希一致、源历史/状态/冻结文件未变；非静默切点、取消/流式 Fork 与业务复制语义未验证。                                                                                                                                                                                                                                                                                                                                                                    |
| CAP-07 内嵌/原生跳转            | partial                             | 官方 uiWorkspace.openSession 打开同一真实 H1 ID 与历史；公开嵌入组件/服务及同步行为未验证，不能标 FR-07 完整。                                                                                                                                                                                                                                                                                                                                                                            |
| CAP-08 写入授权/completed guard | yes（探针受限 H1 范围）             | H1 workspace-write + 作用域 restrict/guard；原生写仅 artifacts/work 成功，9 受保护目标×原生/探针全拒且哈希不变；junction/硬链接/ADS/保留名/别名拒；completed 全通道拒、读可、跨重启保持、Fork 子写入冻结拒；shell 仅非产品观察 `partial`、文件 symlink 账户 EPERM 未实测；是插件级 guard 非 OS 绝对隔离。                                                                                                                                                                                 |
| CAP-09 SQLite 持久化            | yes（本机内置驱动）                 | node:sqlite 3.54.1 在 Host 进程内、文件库 WAL/FK/busy_timeout/回滚/备份/重开/冷重启只读存活/启动写入；RC 版本，fallback 未测。                                                                                                                                                                                                                                                                                                                                                            |
| CAP-10 Remote API               | partial                             | 官方桥接 report/marker/lab 调用返回结构化结果，重启后可用、5 条合成 marker 幂等累积；最终实际 tarball 安装后的 report/marker 另成功写 1 条；后续对运行中 Host 的未认证 HTTP `/`、`/api`、`/api/remotes` 实测均返回 401（探测路由 404，未分发），补充 live 匿名拒绝证据 [live-anonymous-http-check.json](evidence/runtime-probe/retarget-0.4.0-rc.1/live-anonymous-http-check.json)；仍未测已认证下非法参数执行路径、断线/自动重连、匿名网络面完整枚举与 zh 界面，故保持 `partial`/NO-GO。 |
| CAP-11 Native 删除/归档         | partial                             | archiveSession 0.4 语义仍保留 Workspace 成员；deleteSession 对活跃写句柄报 SessionAlreadyOwnedError；对非活动探针自有 Session 成功并从 Workspace/list 消失，其余保留、业务 DB 可读；外部删除检测未测。                                                                                                                                                                                                                                                                                    |
| CAP-12 安装更新/卸载            | partial                             | 同身份手工旧 `2.0.0`→`3.0.0` 实测首次打开迁移、备份可校验、二次不迁移、官方卸载保留数据；旧版本/绑定为探针合成夹具，不是真实历史版本/真实原生 Session；**原生 Session 绑定保留子场景未验证**，仅验证探针自有合成 `probe_bindings` 行随迁移保留。                                                                                                                                                                                                                                          |
| CAP-13 本地文件打开/预览/导出   | yes（探针安全预览/元数据/导出子集） | 新增探针 lab：Unicode/空格/长路径文本与 JSON 安全显示、二进制/不支持扩展回退元数据、锁定文件降级元数据且导出干净失败、非法路径/导出名拒绝；官方目录选择器返回探针 Unicode+空格目录后 5 文件导出且哈希全部匹配。不等于产品富媒体渲染/OS 默认打开关联已完成。                                                                                                                                                                                                                               |

#### 最终 GO/NO-GO 建议（T0-08）

**建议：NO-GO —— 不开始 P1 产品实现；保持 P0 结论为“核心能力大多可验证，但完整目标与发布前置未闭合”。** 核心门禁 CAP-02/03/04/05/08/09 及补充的 CAP-13 探针安全预览/导出子集在本机目标版本有直接探针证据；CAP-10 仅基本请求路径、错误/重连未验（partial）；CAP-06 仅静默边界一致性 partial，CAP-07 仅原生跳转 partial；CAP-12 仅机制性 partial。按 `RUNTIME-COMPATIBILITY.md`，不得自行把 CAP-06/07 确认为完整能力或把 CAP-10 记为通过，不得自动开始 P1。

需要用户决定的范围/后续选项：

1. **补证据后再评（推荐）**：保留探针，安排后续 P0 补测——公开嵌入 API/同步（CAP-07 完整）、多切点/业务 Fork 语义（CAP-06）、Remote 非法/未授权/断线重连（CAP-10）、真实历史旧包/原生 Session 绑定更新（CAP-12）；W5.6 的本地安全预览/元数据/目录选择导出子集已验证（CAP-13），产品级富媒体渲染或 OS 默认打开关联仍属后续实现评审，不自动视为已完成。
2. **显式收敛范围**：由用户书面同意在目标版本不把内嵌、完整 Fork 等作为 P0/近期交付，仅批准已验证的“原生跳转 + 静默 Fork 一致性 + 探针级安全/持久化”子集进入后续设计；不得由代理默认降级 Q-002/FR-07。
3. **停止 P0 扩展并清理（已按用户确认执行）**：保留报告/证据，探针资源已卸载清理，profile 已恢复为无探针状态。

**用户限制接受决定（2026-12-28）**：用户明确回复“明确接受上述三个 partial 作为最终 P0 限制”，即接受 CAP-10（live 已认证非法/不可用请求、断线重连未测）、CAP-12（仅合成绑定、未测真实原生 Session 绑定升级）、CAP-11（活跃 Session 安全删除/外部移除检测未闭合）作为最终 P0 残余限制，不授权额外探针迭代。此接受只关闭 P0 工件归档前的限制决策，**不把 partial 改成 yes，也不改变 NO-GO/不自动开始 P1 的结论**；未来进入 P1 前仍须按门槛另行决定范围或补证。

**后续补证中的用户范围决定（2026-12-29）**：用户明确接受 **CAP-06 / CAP-07 残余限制**并授权继续补证推进到 GO。含义：CAP-06 只承诺已验证的安全已提交静默边界及新增多切点证据，不包含打开轮次/流式中/取消切点；CAP-07 只支持官方原生跳转，公开嵌入及历史/流式/权限同步未证，**FR-07 内嵌能力仍不完整**。该接受不把 CAP-06/07 改写为 yes，也不替代核心门禁 CAP-10；GO 仍须 CAP-10 新证据通过后由 `p0-gate` 给出。此前“接受 CAP-10 为最终限制”的归档决定不用于本轮升级 GO；本轮需继续补 CAP-10。

本代理未修改任何产品业务源码，未开始 P1，未发布/推送/提交。

#### W6.4 清理记录（用户已批准并执行，2026-12-28）

用户回复“两件事都批准”明确批准清理清单。执行顺序与结果：

- 官方 `plugin_manager remove_bundle(target="@local/dsh-decision-flow-canvas-runtime-probe")`：`changed:true, application:"applied"`；Desktop 侧栏 `Runtime probe` 贡献消失，profile `package.json`/`pnpm-lock.yaml` 无 runtime-probe 依赖，残留 `profiles/desktop/node_modules/@local/...runtime-probe` junction 经核实目标后仅删该链接，其他 @local（openspec preset）保留。
- 卸载后数据保留已取证：探针根 103 文件/502,133 B、state 5 markers、`w5/` 四 DB 哈希与卸载前一致；随后才删除探针自有数据。
- Desktop 原生 Workspace 菜单分别确认 `Delete workspace`：移除 `Runtime probe workspace p0-202612280557`、`p0-202612280238`、`p0-202612250907` 三项；`storages/workspace.json` 中 `Runtime probe workspace|runtime-probe` 匹配 0，侧栏不再有探针 Workspace。
- 文件系统仅删除 `$DSH_HOME/sessions` 下三个匹配 `--C-Users-<user>-.dsh-probes-runtime-probe-lab-p0-*--` 的目录（23/33/9 共 65 个探针 Session 日志目录）及 `storages/session_projcache/sessions/` 中对应 65 个缓存文件；删除整个 `$DSH_HOME/probes/runtime-probe/`（状态、lab、DB、各测试 Workspace、失败尝试、w56 夹具、含 ACL/Low 标签的 node-proc 目录一并移除）；验证 probe root 不存在、探针 session dirs=0。未删除任何用户真实项目 Workspace/Session 日志。
- 保留：仓库 `probes/runtime` 探针源码/测试、`docs/development/evidence/runtime-probe/**`（含 retarget 证据与历史）及本报告。非破坏性残余：DSH session-search 共享缓存可能有可重建旧索引项，未清整个缓存以免影响用户其他 Session；无探针安装/入口/Workspace/原始日志保留。最终 profile 恢复为无探针启用状态，本报告与证据仍可复现实验（需要时按 README 重新安装）。

## 附二：P0 补证与 GO 重评（2026-12-28 至 2026-12-29，`0.4.0-rc.1`）

- **补证完成项与证据**（详件 [evidence/runtime-probe/p0-go/](evidence/runtime-probe/p0-go/)）：
  - `p0-reinstall`：修复后 tarball 再次官方安装，探针 3.0.0 / DSH 0.4.0-rc.1 / ABI149 正常；[reinstall-baseline.json](evidence/runtime-probe/p0-go/reinstall-baseline.json)。
  - `p0-cap04-ui`：新 Workspace/H1/普通 Session；原生 UI 打开指定 H1 后再次直接检查，指定 H1 `toolInGetAll/toolInAssembledPrompt/guidance=true`、54 工具、真实模型 `SCOPED_OK`→`SCOPE_TOOL_DONE`；普通 Session 不可见不调用；新 Fork 子自动安装。[cap04-after-native-ui-scope-tools.json](evidence/runtime-probe/p0-go/cap04-after-native-ui-scope-tools.json)。**CAP-04 的 UI 后作用域已有直接实测证据，不再只是推断；仍为探针范围/本机，不改写为所有产品行为已证。**
  - `p0-cap06`：新 follow-up 钩子在 H1 fc5d7fdb 的 completed turn/end seqs 30/46/74 中选取安全边界 atSeq74、75 分别 Fork；distinct 子 2b57920d…、3c783783… 可 resolve，源/子前缀 75/75 与 76/76 条且哈希分别 `be6921fa…`、`28027ad7…` 一致，`allMatched:true`。[cap06-extra-boundary-forks.json](evidence/runtime-probe/p0-go/cap06-extra-boundary-forks.json)。**CAP-06 仍 partial：仅安全已提交/静默边界；打开轮次、流式中、取消时切点未证。**
  - `p0-cap07`：仍只验证官方 `uiWorkspace.openSession` 原生跳转，无公开嵌入组件/服务或历史/流式/权限同步证据；**用户明确接受 CAP-06/07 残余限制（2026-12-29），FR-07 内嵌仍不完整，不标 yes。**
  - `p0-cap11`：新探针钩子创建探针自有 Session 7bc71965…并真实等待 idle；将其日志目录外部改名为 `*.p0-externally-removed` 后，官方 `sessionController.list` 返回结构化 `SessionQueryError` 检测到缺失/损坏日志；内存缓存 `resolveAgent` 仍暂存旧 agent；随后日志恢复成功。证据 [cap11-external-removal-detection-v2.json](evidence/runtime-probe/p0-go/cap11-external-removal-detection-v2.json)。活跃 Session `SessionAlreadyOwnedError`、缓存一致性限制仍在，**CAP-11 保持 partial**。
  - `p0-cap12`：以真实原生 H1 Session ID `session-fc5d7fdb…` 为 legacy v1 `probe_bindings` 行，首次打开迁移 `user_version1→2`、`integrity_check:ok`、升级前备份可校验且保留真实绑定、二次不迁移；[cap12-native-binding-migration.json](evidence/runtime-probe/p0-go/cap12-native-binding-migration.json)、[cap12-native-binding-second-open.json](evidence/runtime-probe/p0-go/cap12-native-binding-second-open.json)。legacy DB 由补测夹具构造，不是历史发布 npm 旧包；内置 `preservedRowsAndBindings` 布尔仍按旧合成字符串判断为 false，但原始 `rows.bindings` 已证实真实原生 ID 保留；**CAP-12 记 partial（或有限通过），不夸大为真实历史包升级。**
  - `p0-cap10`：新增 F5 渲染进程重载后自动重连、报告渲染并成功写 marker `ui-20261228080702098-0 / m-e96ef6f5eec782c2`（[renderer-reload-reconnect.json](evidence/runtime-probe/p0-go/renderer-reload-reconnect.json)）；匿名 GET/POST/HEAD 对 `/api`、`/api/remotes`、猜测 Remote 路径全部 401（[anonymous-method-boundary.json](evidence/runtime-probe/p0-go/anonymous-method-boundary.json)）；此前正常 report/marker/lab、重启恢复、合约/服务层非法输入测试仍有效。**仍缺真正已认证畸形/不可用请求的结构化错误、真实网络中断/退避重连；CAP-10 技术上仍 partial。**
- **用户最终范围决定（2026-12-29）**：用户先明确接受 CAP-06/07 残余限制，随后在获知 CAP-10 仍缺上述两项后明确回复“**接受 CAP-10 现状**”。因此 CAP-10 的已披露缺口作为用户风险接受的残余限制关闭任务，不把 CAP-10 技术状态改写为 yes。
- **GO/NO-GO 重评**：
  - 按原始严格门槛（要求核心 CAP-10 全通过），技术矩阵仍不满足完全 GO；CAP-06/07、CAP-11/12 及 CAP-10 残余均如实披露，未把任何 partial 伪写为 yes。
  - 用户作为范围/风险决策者已明确接受 CAP-10 现状及 CAP-06/07 残余，并指示推进到 GO。因此在“用户已接受全部残余限制”的治理口径下，**P0 重评为 GO（带明示限制/风险接受，不是全能力无保留通过）**：允许讨论/规划后续阶段，但 **不自动开始 P1**，P1 仍需另行授权；CAP-06 仅安全边界、CAP-07 仅原生跳转/无完整 FR-07 内嵌、CAP-10 未测项、CAP-11 活跃删除/缓存一致性与 CAP-12 fixture 限制继续作为明示残余。
  - 未修改产品业务源码，未开始 P1，未提交/推送。

### 包管理器迁移（2026-12-29，NPM → PNPM）

- 用户要求将 `probes/runtime` 的包管理器由 npm 改为 pnpm 并重装依赖。已新增 `pnpm-workspace.yaml`（声明 `packages/typert-protocol`、`packages/runtime-probe`；`linkWorkspacePackages: true` 保持 Typert 生成器所需的本地协议包链接；`allowBuilds.esbuild: true` 允许 esbuild 已知 postinstall），根 `package.json` 移除 npm `workspaces` 并固定 `packageManager: "pnpm@12.29.0"`；删除 `package-lock.json` 与 npm 版 `node_modules/` 后用 pnpm 12.29.0 重装，生成 `pnpm-lock.yaml`。
- 校验：`pnpm install --frozen-lockfile` 成功；`pnpm run build` 成功；`pnpm test` 合约测试 10/10 通过；`lib/` 共 30 个文件，除 esbuild 输出中因 pnpm 虚拟存储路径而变化的 `lib/client.js` 模块路径注释外，其余 29 个文件 SHA-256 与 npm 构建一致，Client 仍仅 `require("react")` 一次；`pnpm pack --dry-run --json` 列出 49 个文件（含 `lib/lab` 的 20 个 JS/d.ts 文件、源码与生成产物），`files` 白名单未被绕过。
- 上文 2026-12-28/29 各节中的 `npm install`、`npm run build`、`npm test`、`npm pack` 是当时实际执行的 npm 命令与结果，作为历史证据保留；当前复现请使用 `probes/runtime/README.md` 中的 pnpm 命令。
