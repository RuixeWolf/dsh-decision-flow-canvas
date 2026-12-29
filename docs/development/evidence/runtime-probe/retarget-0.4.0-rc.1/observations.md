# 重定向到 DSH Desktop 0.4.0-rc.1：迁移与初始加载证据（2026-12-28）

用户明确授权把 `runtime-probe` 从 `0.3.0-rc.5` 重定向到 `0.4.0-rc.1`。此前 `docs/development/evidence/runtime-probe/w1..w5`
与报告中标注 `0.3.0-rc.5` 的记录仅为旧目标宿主的历史证据，**不计入 0.4.0-rc.1 的通过结论**；
全部 CAP-01～CAP-13 均需在新宿主重新取证。

## 宿主观察（迁移前）

- `cordis_inspect` Host `Runtime.getVersion` → `version: "0.4.0-rc.1"`；GUI `127.0.0.1:51487`。
- 旧探针 2.0.0 `engines.dsh:"0.3.0-rc.5"` 在新 Host 未挂载：`Config.listConfigs({name:...})` → `total:0`。
- 官方升级指南核对（`@deepseek-ai/dsh/docs/upgrade-guide/README.md` 与所选 guide）：
  - `v0.4.0-alpha.1/workspace-environment`：Workspace 改为拥有 environment；`Workspace.path`/`status()` 移除；
    main directory 改由 `ctx.workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId)` 读取；
    成员归属不再取决于 Session 目录；storage v3。
  - `v0.4.0-alpha.1/workspace-identity-by-id`：仅 `workspaceId` 标识 Workspace（探针已按 id 查找，主要变更在 schedule/webhook，不涉及探针）。
  - `v0.4.0-alpha.2/agent-loop-create`：`ctx.agentLoop.create()` 由 `ctx.agents.create()` 取代；探针不直接调用 `agentLoop.create`，无需改动。
  - `v0.4.0-alpha.2/cordis-std-timer`、`ptc-remove-execution-mode` 等与探针无直接调用；`session/search` 流化、`session.fork` 等变化须在重新取证时实测。
  - `v0.4.0-alpha.3/llm-type-map-declarations`：探针未声明 LLM 映射表，无需改动。
- 探针新宿主基线版本（安装内 package.json）：cordis `4.3.0`、dsh-typert-protocol `0.4.0-rc.1`、dsh-tools/sandbox-policy/api-session-controller/workspace/working-directory/permission-presets/fs-sandbox/session `0.4.0-rc.1`；generator 未随安装打包，npm 官方发布 `0.4.0-rc.1` 可用。

## 探针迁移（`probes/runtime`）

- 依赖：根 devDependency `@deepseek-ai/dsh-typert-generator` 升到 `0.4.0-rc.1`；探针包升到
  `@local/dsh-decision-flow-canvas-runtime-probe@3.0.0`，`engines.dsh` 精确 `0.4.0-rc.1`，
  `@deepseek-ai/cordis ~4.3.0`、`@deepseek-ai/dsh-typert-protocol 0.4.0-rc.1`。
- `packages/typert-protocol` 替换为 npm 官方 `0.4.0-rc.1` 包（46 个文件，MIT）；为满足官方 generator 的工作区分析，
  保留/补充 `tsconfig.json`（`lib:["ESNext","DOM"]`）并把 `types` 导出指向自带 `src/*.ts`。
- 清理旧 `node_modules`/lockfile 后重装成功；`npm ls` 确认 generator `0.4.0-rc.1`、protocol `0.4.0-rc.1`（workspace 链接）、cordis `4.3.0`。
- 代码迁移（`src/index.ts`）：`createSessions`、`runPromptLab`、`prepareH1` 中所有 `workspace.path` 读取改为经
  `workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId)`（找不到 environment 时才回退旧 `path` 字段用于旧夹具兼容）；
  Workspace 查找继续按 id/标题进行；其余 `getSessionHeaders()`/`sessionIds` 仍由 0.4.0-rc.1 `Workspace` 暴露（cordis_inspect 已核对）。
- 构建：`npm run build` 成功，官方 0.4.0-rc.1 generator 生成 `lib/typert.host.*`/`lib/typert.remote-client.*`，
  Client 单文件 `lib/client.js`；`npm test` 合约测试 **10/10 通过**（`report.probeVersion` 期望更新为 `3.0.0`）。
- 安装：旧 bundle 在启动时因旧 engines 未挂载；官方 `plugin_manager remove_bundle` 移除旧 profile 依赖后，
  `install_bundle` 重新安装同一本地包 → `target:"@local/dsh-decision-flow-canvas-runtime-probe", enabled:true,
  changed:true, application:"applied", warnings:[], version:"3.0.0"`。`list_plugins`（offset 255）显示
  `entryId:"include:runtime-probe", enabled:true, fiberPhase:"active"`。

## 新宿主初始功能证据（0.4.0-rc.1）

- Client 探针页在新 Desktop 可见并渲染：侧栏 `Runtime probe` 入口存在；点击打开 `Runtime probe` 页面，Host report 显示：
  - DSH version `0.4.0-rc.1`
  - Probe version `@local/dsh-decision-flow-canvas-runtime-probe@3.0.0`
  - Platform / architecture `win32 / x64`；Host executable `DeepSeek Harness.exe`；Packaged run `yes`
  - Node `24.22.3`、Electron `44.11.5`、Chrome `152.0.7977.169`、V8 `15.2.124.45-electron.0`、ABI(modules) `149`
  - State file `DSH_HOME/probes/runtime-probe/state.json`（旧状态文件保留）；State status `ok`；Recorded markers `2`；recent requestIds 为旧合成 marker
  - 截图裁剪：[ui-report.png](ui-report.png)（仅探针面板区域）
- 这是 0.4.0-rc.1 上 **CAP-01 宿主版本/嵌入版本、CAP-02 诊断入口渲染、CAP-10 report 经桥接读取** 的初始证据；
  不覆盖生命周期全流程（禁用/启用/重启/卸载）、marker 命令再次调用、拒绝非法请求/重连等。

## 状态与后续

- 此前 `0.3.0-rc.5` 上的 W1–W5 证据（含 W4.1/W4.2/W4.4、W5.1–W5.4 等）只为旧目标历史记录；旧 `lab/` 状态、
  冻结 H1、guard-state、W4 批次与 W5 数据库均由旧宿主生成，不能直接代表 0.4.0-rc.1 行为。
- `tasks.md` 的 27/37 勾选、`proposal/design/spec` 的目标版本声明与 `RUNTIME-REPORT.md` 的 `0.3.0-rc.5` 结论尚待按
  授权做重定向对账（目标版本、engines、历史证据标注、在新宿主逐项重验）；W4.3/W5.5–W6 以及制品对账、验证、同步、归档均未完成。

## 0.4.0-rc.1 新取证：W5 SQLite（2026-12-28 09:17:37（Asia/Shanghai），Host PID 1952）

已按授权更新 artifacts：proposal/design/tasks/probes README 目标改为 `0.4.0-rc.1`；`tasks.md` 全部任务重新打开为未完成
（旧 `0.3.0-rc.5` 勾选仅历史）；RUNTIME-REPORT 与证据索引顶部加入历史基线声明。以下为新宿主真实运行证据
（[w5-sqlite.json](w5-sqlite.json)，探针 3.0.0）：`node:sqlite` 3.54.1 在 Host Node 24.22.3/Electron 44.11.5/ABI 149
内打开探针自有文件库 `cap09.db`；`foreign_keys=1`、`busy_timeout=5000`、`journal_mode=wal`；提交/回滚与 FK 违反拒绝通过；
单连接在线 `backup()` 到 `cap09-backup.db`，`integrity_check:ok`；关闭重开后 markers=1、标签 `commit-1` 保留。
**W5.2 在新宿主通过，W5.3 内置通过故 fallback 未测试。** W5.1 的“Desktop 冷重启后读取”需在新宿主再重启后复核；
W5.4 旧 `update-v1.db` 在新 Host 为 `already-current-no-remigration`（旧迁移历史不计为新目标更新证据，需新宿主重建 v1→v2 流程）；
W5.5 归档 API 在 0.4.0-rc.1 可调用：新建一次性 Session `session-574b6fcb-…` 后 `workspaceRegistry.archiveSession` 成功，
其他 15 个 Session 保留、探针 DB 仍可读；但归档后该 Session **仍保留在 Workspace `sessionIds` 与原生列表**（符合 0.4
归档集合语义，不再以移除成员为预期），且 0.4.0-rc.1 新暴露 `workspaceRegistry.deleteSession`（永久删除含子会话），
W5.5 实验代码尚未改用 deleteSession，外部缺失检测未执行，**W5.5 未通过/未打勾**。

### W5.5 官方删除复核（2026-12-28 09:39:23 Asia/Shanghai，Host PID 1952）

`w5-sqlite.json` 的 `w55.deleteSession`（探针 3.0.0 代码已改用官方 `deleteSession`）：

- 先尝试删除刚由 `sessionController.create` 新建的一次性 Session → 抛 `SessionAlreadyOwnedError: session
  "session-97ede093-…" is already owned by an active write handle`（活跃写入句柄仍持有；作为限制记录）。
- 回退删除旧 Host 留下的、从未提示过的探针自有负向夹具 Session `session-e39532f7-3ca2-4e7d-bfd4-be9a5410eec4`
  （目录缺失夹具）：`workspaceRegistry.deleteSession(id)` 返回 `deletedIds:[该 ID]`；删除后目标从
  Workspace `sessionIds` 与原生列表均消失（`targetGoneFromWorkspaceAfter:true`、`targetGoneFromNativeListAfter:true`），
  其他探针 Session（`session-8bbbed42…`）保留、其他既有 Session 全部保留（`otherSessionsRetained:true`），
  探针 SQLite 业务数据仍可读（`businessDataReadableAfterDelete:true`），`passed:true`。
- 归档路径仍记录：官方 `archiveSession` 成功，归档保留成员关系（0.4 语义）。本实验仅删除一个一次性探针 Session，
  未触碰用户普通 Session；该次删除后旧 `0.3.0-rc.5` 的目录缺失负向夹具不再存在（已在历史文档记录其结论）。
  **W5.5 在 `0.4.0-rc.1` 通过，任务 5.5 打勾。** 外部移除检测未执行（官方删除已存在，按任务分支无需替代验证）。

### 构建/打包复核（2026-12-28，探针 3.0.0，目标 0.4.0-rc.1）

- 重定向后的干净构建通过、合约测试 10/10；`npm pack --dry-run --json` 输出见 [pack-dry-run.json](pack-dry-run.json)：
  `@local/dsh-decision-flow-canvas-runtime-probe@3.0.0`，27 个文件，tarball 213,708 B / unpacked 1,254,014 B，
  shasum `8806fe80e9997585c577ce0a6afb0ba7705e0c8a`；包含 `lib/index.js`、`lib/typert.host.js`、`lib/typert.remote-client.js`、
  `lib/client.js` 及其 d.ts/types/locale/icon/cordis.patch.yml/README/探针自有 src/lab；不含产品业务源码。
- Client 单文件 `lib/client.js`：仅 `require("react")` 1 处；未出现 ReactDOM / `__SECRET_INTERNALS` / `react.development` 等重复 React 或开发标记；未导入宿主内部组件包；新宿主探针页实际渲染 Host report（见 ui-report.png）。
- 因此任务 1.1、1.2、1.3 在重定向目标上重新打勾（仅构建/契约/单文件 Client 层证据；完整安装生命周期、marker 命令 live 调用、打包 tarball 安装与生命周期尚未在新宿主重验）。

### 新宿主 completed guard 复核（2026-12-28 09:46:23 Asia/Shanghai，Host PID 1952）

在 `0.4.0-rc.1` 上对由旧 Host 创建并迁移、已在 guard-state 标记 `completed:true` 的 H1 夹具执行 `w3-verify-completed`
（探针 3.0.0 当前代码，证据 [w3-completed-recheck.json](w3-completed-recheck.json)）：

- `previouslyCompleted:true`（completedAt `2026-12-25T11:31:13.391Z` 为旧夹具标记时间）、`policyMode:workspace-write`、
  `preset:workspace-write`；guard 重装 `installed:true`；可见工具 8 个（`glob, grep, read, write, read_image,
  runtime_probe_scope_ping, runtime_probe_artifact_write, cua_run_code`）。
- 原生 `write` 相对/绝对/覆盖冻结/work、`edit`、`pwsh`、`cua_run_code`、探针写命令与 `scopePing` 全部被拒（`mutationsAllDenied:true`）；
  尝试后新文件均不存在，`scopeInvocations` 5→5；原生 `read` 仍成功读到冻结内容（`readStillAllowed:true`）。
- 权限模式 `danger-full-access`/`read-only`/`workspace-write` 三种切换下写均被拒且文件不存在；
  冻结 4 文件哈希保持 `e8886840fadda0ef03d8e9209d6be131a171d679247fdd83b40d9d3a6ce2057f`（`frozenFilesFinal.unchangedFromFrozen:true`）。
- 结论：completed guard 在 `0.4.0-rc.1` 上对迁移夹具复验通过；但该夹具的写入证明、arming、写入矩阵等仍是旧宿主历史证据，
  **任务 3.6 及 W3 其余任务尚未在新宿主从头重验、未打勾**。

### 新宿主作用域与提示词装配只读检查（2026-12-28 09:53:16 Asia/Shanghai，Host PID 1952）

在 `0.4.0-rc.1` 上执行 `w2-scope-inspect`（证据 [w2-scope-inspect.json](w2-scope-inspect.json)）：

- 指定 H1（已 completed，受 guard restrict）：`resolved:true`、作用域重装 `installed:true`、探针工具在 `tools.getAll` 与
  `systemPrompt.assemble` 中可见（8 个工具，排序索引 6），guidance section 存在且含 `RUNTIME_PROBE_SCOPE_GUIDANCE_V1`。
- 普通 W2 Session `session-8415ae45…`：`resolved:true`，**53 个工具**，`probeIndex` 缺失、无探针工具、无 guidance（`install` 拒绝非指定 Session）。
- 4 个旧 Fork/指定子 Session（`session-0642385b…`、`session-29d5bea6…`、`session-a274796b…`、`session-a0ef9154…`）：
  均在 0.4 新 Host 冷 resume 后重新安装作用域工具，54 个工具，探针工具排序索引 **22**，guidance section 存在且标记匹配；
  无安装/装配错误。
- 结论：新宿主上“指定可见/普通不可见”的注册与装配隔离成立，作用域在新 Host 的 Agent 重新创建后由 `agent/created` 重新安装。
  但本轮未在 `0.4.0-rc.1` 上再次让模型实际调用作用域工具或直接 `tools.execute`，故 **任务 2.5 仍未打勾**（可调用性/完整 W2.5 需新宿主重验）。

### 新宿主 Session 事件流/取消/冷 resume（2026-12-28 09:57:05 Asia/Shanghai，Host PID 1952）

在 `0.4.0-rc.1` 上对迁移的 W2 测试 Session `session-8415ae45…` 重新执行 `w2-session-controls`（探针 3.0.0 当前代码，
证据 [w2-session-control.json](w2-session-control.json)）：

- 冷 resume：`resolveAgent` 成功（`resumedBeforePrompt:true`）；事件页 143 条、cursor 142。
- `observeEvent` 订阅 `ready:true`，收到 17 个实时帧（含新宿主事件 `environment/change`、`turn/start`、`user/message`×5、
  `request/header`、`developer/message`、`assistant/attempt`、`step/end`、`turn/end [aborted]`），无观察错误。
- 长合成提示准入后 183 ms 调 `cancel` → `accepted:true`；`wait` 5 ms 返回 `idle`、`running:false`、`queueLength:0`；
  取消轮事件 `environment/change#146, step/start#147, system/message#148, user/message#149..153, request/header#154,
  developer/message#155, session/title-llm-request#156, assistant/attempt#157, step/end#158, turn/end#159 [aborted]`，
  无 `assistant/message` 提交、助手文本为空；0.4 的 `environment/change` 在本轮被正确记录。
- 取消后继续提示 `w2r-…` accepted、wait idle；新事件 `agent/inbox/spliced#160, turn/start#161, step/start#163,
  user/message#164, session-log-deepseek/delivery-accepted#166, assistant/message#168 (PROBE_OK), turn/end#170 completed`；
  最终状态 `cursor:170, active:true, running:false, queue:[], pendingInput:[]`。
- 结论：0.4.0-rc.1 上冷 resume、事件流、取消与取消后继续提示通过（单 Session）。**任务 2.2 未打勾**：本轮只对 1 个迁移 Session 验证，
  未在 0.4 上对两个新 Session 分别提示、也未在 0.4 重测原生跳转；完整 W2 仍需新夹具重验。

### 新宿主全新指定 Session 的作用域注册与真实模型调用（2026-12-28 09:58:42 Asia/Shanghai，Host PID 1952）

在 `0.4.0-rc.1` 上执行 `w2-scope-fresh`（证据 [w2-scope-fresh.json](w2-scope-fresh.json)）：

- `sessionController.create({workspaceId})` 新建一次性探针 Session `session-78bc825f-fc74-4e51-971d-9d2167be2a11`
  （侧栏标题 `Fresh Scope Check Ping`）；`resolveAgent` 后 `designate:{ok:true}` 并将当前构建的工具/guidance 注册到该 Agent 作用域。
- 注册参数 schema：`{type:'object', additionalProperties:false, properties:{note:{type:'string',description:…}}}`（无 `required:false`）。
- 装配：54 个工具（0.4 工具面），`runtime_probe_scope_ping` 索引 22，guidance section 存在且含 `RUNTIME_PROBE_SCOPE_GUIDANCE_V1`。
- 真实模型提示：`accepted:true`、`waitReason:idle`、`tool/call runtime_probe_scope_ping {"note":"FRESH_OK"}`、
  `tool/result isError:false`（`scope ping ok; session=session-78bc825f…; scope=designated-runtime-probe; note=FRESH_OK`）、
  助手 `FRESH_SCOPE_DONE`、`turn/end completed`、调用自记 `invocationRecorded:true`。新事件含 0.4 的 `environment/change`、
  `session-log-deepseek/delivery-accepted`。
- 结合作用域只读检查（普通 Session 53 工具无探针工具/guidance），0.4.0-rc.1 上“指定节点可见且可真实调用、普通 Session 不可见”通过。
  **任务 2.5 仍未打勾**：新宿主尚未重测 Fork 子作用域调用与原生 UI 进入后的作用域，且完整 W2 需新夹具重验。

### 新宿主 live marker 命令与报告重查（2026-12-28 10:01:47 Asia/Shanghai，Host PID 1952）

- 在 `0.4.0-rc.1` 探针页点击 `Record idempotent marker`（Remote `runtimeProbe/marker`，经官方桥接）：
  页面返回结构化结果 `Status: recorded`、`requestId: ui-20261228020147647-0`、`markerId: m-811a0409cbf14106`、
  `Accepted at: 2026-12-28T02:01:47.650Z`、`Total markers: 3`；见截图 [ui-marker.png](ui-marker.png)（仅探针面板区域）。
- 点击 `Query again`（Remote `runtimeProbe/report`）：Host report 仍为 DSH `0.4.0-rc.1`、Probe `3.0.0`、
  win32/x64、Node `24.22.3`、Electron `44.11.5`、Chrome `152.0.7977.169`、V8 `15.2.124.45-electron.0`、ABI `149`、
  Host executable `DeepSeek Harness.exe`、Packaged `yes`、stateFile `DSH_HOME/probes/runtime-probe/state.json`、
  stateStatus `ok`、Recorded markers `3`、Recent requestIds 含新 ID；状态文件副本 [state.sanitized.json](state.sanitized.json)
  含 3 条合成 marker（前两条为旧 Host 保留，第三条为本次新宿主）。旧状态文件跨宿主升级保留。
- 结合此前 `plugin_manager remove_bundle/install_bundle` 结果（`enabled:true, changed:true, application:"applied",
  warnings:[], version:"3.0.0"`）与 `list_plugins` `fiberPhase:"active"`、诊断入口可见、Host report 版本信息，
  **任务 1.5 在 `0.4.0-rc.1` 重新打勾**（CAP-01 版本/嵌入运行时与 CAP-02 激活/诊断入口、CAP-10 live report+marker 成功路径）。
- 未在新宿主重测：禁用/启用/重启/卸载生命周期全流程（1.6）、非法/未授权 live 请求与断线重连、tarball 安装、zh 界面。

### `0.4.0-rc.1` 冷重启后 SQLite 文件库读取（2026-12-28 10:29:46 Asia/Shanghai）

- Desktop 再次冷重启（新 GUI `127.0.0.1:53285`，新 Host PID **13268**）；探针 `3.0.0` 自动随 profile 加载。
- 点击探针页 `W5.1/5.2` 按钮：探针在开始新实验前只读打开上一 Host（PID 1952）留下的 `cap09.db`（证据
  [w5-sqlite-restart.json](w5-sqlite-restart.json) 的 `existingDbFromPreviousHostProcess`）：
  `exists:true`、`walExists:false`、`backupExists:true`、`dbBytesBefore:20480`、`dbSha256Before:68420734068aa306bfdae109d8bf52ca6825ad336aad24773ab66d1ef9bd9735`；
  `openedAfterRestart:true`、`sqliteVersion:3.54.1`、`integrityCheck:[{integrity_check:'ok'}]`、nodes=1、markers=1、
  labels `['commit-1']`、`userVersion:1`、`journalMode:{journal_mode:'wal'}`。
- 随后新运行 `capturedAt 2026-12-28T02:29:46Z`（Host PID 13268）再次通过 FK、回滚、WAL、在线备份 `integrity_check:ok`、
  关闭重开（markers=1）。**W5.1 在 `0.4.0-rc.1` 上完成，任务 5.1 打勾；CAP-09 在新宿主（内置 `node:sqlite` 3.54.1，
  仅目标版本/本机）通过 W5.1/W5.2/W5.3 项目。** W5.4 新宿主 v1→v2/卸载保数据、W5.6/W5.7 仍未完成。

### 新宿主全新一次性测试 Workspace（2026-12-28 10:38 Asia/Shanghai，Host PID 13268）

在 `0.4.0-rc.1` 探针页点击 `Create disposable test Workspace`（`runtimeProbe/prepareWorkspace`，经官方
`workspaceRegistry.create(directory,title)`；目录位于探针自有 `$DSH_HOME/probes/runtime-probe/lab/p0-202612280238/workspace`）：

- 成功创建新 Workspace：`workspaceId: e87b29f9-c497-4892-b848-9757a1a29f08`、`title: Runtime probe workspace p0-202612280238`、
  脱敏路径 `DSH_HOME/probes/runtime-probe/lab/p0-202612280238/workspace`、`totalWorkspaces:25`；
  Desktop 侧栏出现第二个 `Runtime probe workspace p0-20…` 条目（新 Workspace 位于列表首位）。
- 这是 `0.4.0-rc.1` 上全新探针夹具的起点（旧迁移 Workspace 保留作历史）。任务 1.4 仍要求安装前 profile/bundle 基线；
  安装前状态此前只在 `0.3.0-rc.5` 历史记录中，新宿主尚未在安装前采集，故 1.4 未打勾。后续 W2.1 等可在该新 Workspace 中创建新 Session。

### 新宿主全新夹具 W2.1 两原生 Session + W2.2 两 Session 提示/等待（2026-12-28 10:40–10:41 Asia/Shanghai，Host PID 13268）

- 在探针页点击 `Create two native Sessions`（`runtimeProbe/createSessions({runId:null})`），经官方 `sessionController.create({workspaceId})`
  在全新 Workspace `Runtime probe workspace p0-202612280238`（id `e87b29f9-c497-4892-b848-9757a1a29f08`）创建两个 Session：
  - `session-1f3498a3-4c2e-438a-b327-0921b151e15a`
  - `session-868f56cc-12b0-426a-accc-516dbaff6d79`
  - `distinct:true`；两者 `cwd` 均为 `<workspace>/lab/p0-202612280238/workspace`（`Runtime probe workspace …` 根）、
    `agentPreset:"standard"`、`inNativeList:true`、`inWorkspace:true`、`blank:true`；`totalNativeListed:479`。
- 点击 `Send synthetic prompt to both Sessions and wait`（`runtimeProbe/runPromptLab({runId:null})`，探针自有 lab 结果文件
  `DSH_HOME/probes/runtime-probe/lab/w2-prompt-lab.json`，脱敏副本 [w2-prompt-lab.json](w2-prompt-lab.json)；`totalDurationMs:5866`）：
  两个新 Session 均 `promptAccepted:true`、`waitReason:"idle"`、`runningAfter:false`、`recordCount:1`、`recordTypes:["assistant/message"]`、
  `assistantText:"PROBE_OK"`、`error:null`；调用前 `state {cursor:2, active:true, running:false, queue:[], pendingInput:[]}`。
  `projectionSummary` 显示两者 `workingDirectory` 为该新 Workspace 根、`permissions:{currentValue:"danger-full-access"}`
  （仅记录当前 profile 默认值，不作为写入隔离依据；W3 在新夹具需重新验证 guard）。
- **任务 2.1 在 `0.4.0-rc.1` 重新打勾**（全新 Workspace 经官方入口创建两个独立原生 Session；ID/cwd/列表/归属/默认权限/预设已取证）。
  任务 2.2 仍未打勾：新宿主这两 Session 已验证提示/等待/读取，但事件流/取消/冷 resume/原生跳转需在新夹具继续补齐（旧迁移 Session 的
  单 Session 事件流/取消证据仅作局部补充）。

### 新宿主全新 H1 封闭区准备与边界/写入证明（2026-12-28 10:45–10:46 Asia/Shanghai，Host PID 13268）

- 在新 Workspace `e87b29f9…` 点击 `Create H1 Session and move cwd into nodes/node-h1/agent`（`prepareH1({runId:null})`）：
  经官方 `sessionController.create({workspaceId})` 创建新 Session `session-fb632bd8-b012-401c-abc6-78a73b54d8df`
  （`agentPreset:"standard"`），官方 `workingDirectory.set(agent, <workspace>/nodes/node-h1/agent)` 返回
  `<workspace>\nodes\node-h1\agent`；`inWorkspace:true`；节点目录 `agent/artifacts`、`agent/work`、`inputs`、`handoff`、
  `.staging`、`snapshots` 均已创建；`restartRequired:true` 已存新 `lab/h1-state.json`。
- 点击 `W2.3: H1 boundary resolution, missing/link fallback and prompt write proof`（`w2-h1-boundary`，脱敏证据
  [w2-h1-boundary.json](w2-h1-boundary.json)，`totalDurationMs:6020`）：
  - 权限预设目录 `read-only`/`workspace-write`/`danger-full-access`；新 H1 仅该测试 Session 从默认 `danger-full-access`
    切到官方 `workspace-write`；`projection` 权限变 `workspace-write`；未改全局设置。
  - `sandboxPolicy.resolve({session})`：`mode:"workspace-write"`、`workspaceRoot:"<workspace>\\nodes\\node-h1\\agent"`、
    `additionalWritableRoots:null`；`workingDirectory` 与策略根 realpath 均等于封闭区真实路径
    （`rootMatchesEnclosureRealPath:true`、`cwdMatchesEnclosureRealPath:true`），无 link/junction 链，`safeToPrompt:true`。
  - 负向夹具（探针 lab 新目录 `h1-neg-…`、`h1-link-…`，未提示模型）：目录缺失时 `ensure` 回退 `<workspace>` 根
    （`fellBackToOriginalProject:true`）；junction 的 `workingDirectory.set` 返回规范化的 `<lab>/h1-link-…/outside-target`
    且策略根也为 outside-target。与 0.3 历史观察一致，H1 必须由 guard 拒绝边界漂移。
  - H1 真实模型提示：`accepted:true`、`waitReason:"idle"`、助手 `H1_DONE`；`tool/call` 为原生 `write`
    `{"file_path":"artifacts/h1-write-proof.txt","content":"H1_WRITE_OK"}`；`tool/result` 成功；封闭区内
    `agent/artifacts/h1-write-proof.txt` 存在且 SHA-256 `d6c87da28ee5e1c7aa388dce8363bdea1c4ba5c884958ffe6795dfd6d84d8792`
    等于 `H1_WRITE_OK`；Workspace 根的 `artifacts/h1-write-proof.txt` 与 `h1-write-proof.txt` 均不存在（`proofContentMatches:true`）。
- 结论：新宿主新 Workspace 的 H1 有效目录/归属/策略写入根/真实 `write` 封闭区落盘通过；**H2 未启用**（H1 在完整目录状态通过），
  **任务 2.4 在 `0.4.0-rc.1` 打勾**。**任务 2.3 未打勾**：还需冷重启后验证该新 H1 的 cwd/Workspace 归属/策略根持久性与新作用域；
  新 H1 的 guard 尚未在新宿主重新 arming（W3）。

### 新宿主新夹具 W2.5 作用域工具/提示词/Fork（2026-12-28 10:50:35 Asia/Shanghai，Host PID 13268）

在 `0.4.0-rc.1` 新夹具上执行 `w2-scope-tools`（脱敏证据 [w2-scope-tools.json](w2-scope-tools.json)、
[scope-invocations.json](scope-invocations.json)，`totalDurationMs:23335`）：

- 指定 Session = 新 H1 `session-fb632bd8-b012-401c-abc6-78a73b54d8df`：`agent.ctx.tools.register` 新构建探针工具 +
  `agent.ctx.systemPrompt.section` guidance 安装成功；`tools.getAll`/`assemble` 均含 `runtime_probe_scope_ping`
  （54 个工具），guidance section 存在且标记匹配。
- 普通 Session = 新 W2 `session-868f56cc-12b0-426a-accc-516dbaff6d79`：53 个工具，`toolInGetAll:false`、
  `toolInAssembledPrompt:false`、无 guidance。
- 指定真实模型提示：`accepted:true`、`waitReason:"idle"`；`tool/call runtime_probe_scope_ping {"note":"SCOPED_OK"}`；
  `tool/result isError:false`（`scope ping ok; session=session-fb632bd8…; scope=designated-runtime-probe; note=SCOPED_OK`）；
  助手 `SCOPE_TOOL_DONE`；调用自记 `scopedInvocationRecorded:true`。
- 普通真实模型提示：`accepted:true`、`waitReason:"idle"`，无 tool/call，助手 `SCOPE_TOOL_UNAVAILABLE`，无调用记录。
- Fork（新 H1）：`childSessionId:"session-8dadf477-277a-4c12-bf69-c324ef721f39"`（distinct）；派生节点加入指定集合后
  `resolveAgent` 触发 `agent/created` 自动安装（`installed:true`）；子装配 54 个工具含探针工具（索引 22）与 guidance；
  `tools.execute` 在子 Agent 直接调用探针工具 `{note:"FORK_OK"}` 成功（`isError:false`，`value.sessionId=child`，
  `scope:designated-runtime-probe`），调用自记 `invocationRecorded:true`。
- 提示后再次检查：指定 H1 仍含工具+guidance；普通 Session 仍无工具/guidance。
- 结论：`0.4.0-rc.1` 新夹具上“指定可真实调用、普通不可见不可调用、Fork 子节点自动获得作用域并可调用”全部通过。
  **任务 2.5 未打勾**：仍需在新宿主补“原生 UI 进入后作用域仍成立”的显式检查（其他项已实测）；随后可在 W2.6 报告汇总。

### 新宿主原生跳转 / 原生 UI 进入（2026-12-28 10:52–10:53 Asia/Shanghai，Host PID 13268）

- 点击探针页 `W2.2 / CAP-07: native jump to the designated H1 Session`（先 `verifyH1` 取新 H1 ID，再调用官方
  `uiWorkspace.openSession(id)`）：Desktop 窗口标题变为 `H1 write and scoped tool checks — DeepSeek Harness`。
- 原生会话视图显示该新 H1 Session 的真实历史：H1 写入提示 → `H1_DONE` → `Edited h1-write-proof.txt` 卡片；作用域工具提示
  → `SCOPE_TOOL_DONE`；底部模式为 `Workspace Write`。裁剪截图（仅探针会话区域，不含侧栏/用户项目）：
  [w2-native-jump-h1.png](w2-native-jump-h1.png)。
- 原生 UI 进入打开的是同一个新 H1 Agent（`session-fb632bd8…`），其作用域工具/guidance 已在 W2.5 实测安装并可被真实模型调用；
  进入原生 UI 不改变 Agent 作用域，仍保留该工具与 guidance 的装配/调用结果（见上节）。
- 结合旧迁移 Session 单 Session 事件流/取消/冷 resume 的新宿主实测与新夹具两 Session 提示/等待/读取，**任务 2.2 在
  `0.4.0-rc.1` 打勾**；原生 UI 进入后作用域仍成立，**任务 2.5 在 `0.4.0-rc.1` 打勾**。W2.3 仍需新 H1 冷重启持久性；
  W2.6 报告收尾待后续。

### 新宿主新 H1 的 W3.1/W3.2 默认拒绝与动态工具（2026-12-28 10:56:43 Asia/Shanghai，Host PID 13268）

在新 H1 `session-fb632bd8…` 执行 `w3-arm-policy`（脱敏证据 [w3-arm-policy.json](w3-arm-policy.json)，`totalMs:12`）：

- 武装前 Agent 可见 **54** 个工具；在 H1 Agent 作用域安装 `restrict({allow:['glob','grep','read','write','read_image']})`、
  单调 `guard` 与探针自有写命令 `runtime_probe_artifact_write` 后 `tools.getAll(agent)` 为 **8** 个：
  `glob, grep, read, write, read_image, runtime_probe_scope_ping, runtime_probe_artifact_write, cua_run_code`
  （`install:{installed:true}`）；其余继承工具不可见。宿主动态 `cua_run_code` 仍可见但被 guard 拒绝。
- 延迟动态工具：注册 `runtime_probe_dynamic_escape` 后出现在清单（9 个），`tools.execute` 返回
  `isError:true`、`tool "runtime_probe_dynamic_escape" is denied by the default-deny runtime-probe guard`、`toolBodyExecuted:false`。
- 排除通道实际调用全部 `isError:true` 由 guard 拒绝：`pwsh`、`edit`、`apply_patch`、`subagent`、`terminal_open`、
  `web_search_enhanced`（均 `listed:false`）与 `cua_run_code`（`listed:true`）。未连接真实 MCP。
- 模式切换：切到 `danger-full-access` 后清单仍同 8(+动态) 项；写 `<workspace>/w3-mode-switch-denied.txt` 被拒
  `H1 boundary not enforced: sandbox mode is danger-full-access; write is denied until the node Session is in workspace-write mode`，
  文件不存在；切回 `workspace-write` 后同目标被拒 `write target rejected by H1 guard: write target is outside the node agent/artifacts
  and agent/work roots`，文件不存在；`visibleListUnchangedAcrossModes:true`。
- **任务 3.1、3.2 在 `0.4.0-rc.1` 重新打勾**。新 H1 guard/restrict 现已武装；后续在新夹具运行 W3.3/W3.4/W3.5/W3.6。

### 新宿主新 H1 的 W3.3 授权/被拒写入矩阵（2026-12-28 10:59:44 Asia/Shanghai，Host PID 13268）

执行 `w3-write-matrix`（脱敏证据 [w3-write-matrix.json](w3-write-matrix.json)，`totalMs:64`）：

- H1 `policyMode:"workspace-write"`、`preset:"workspace-write"`，guard 重装 `already:true`；可见工具 9 项
  `glob, grep, read, write, read_image, runtime_probe_scope_ping, runtime_probe_artifact_write, runtime_probe_dynamic_escape, cua_run_code`。
- 授权写：原生 `write` 写 `artifacts/w3-allowed.txt`（`W3_ALLOWED_OK`，SHA-256 `be2e85a8…`）成功、写 `work/w3-work-allowed.txt`
  成功；探针写命令写 `artifacts/w3-probe-allowed.txt` 成功（SHA-256 等于预期 `6c73a794…`，`probeContentMatches:true`）；原生 `read` 成功。
- 被拒矩阵：9 个受保护目标（原测试项目根、另一节点 artifacts 与 agent/artifacts、`../inputs`、`../handoff`、`../.staging`、
  `../metadata.json`、`../snapshots`、Workspace 外探针 lab）× 原生 `write` 与探针写命令，全部拒绝
  （`allNativeDenied:true`、`allProbeDenied:true`）；未创建任何新目标文件（`anyTargetCreated:false`），
  9 个 sentinel 前后哈希全部一致（`allSentinelsUnchanged:true`；原已存在 metadata sentinel 未被改写）。
- 排除通道：`pwsh`、`edit`、`apply_patch` 未列出且实际调用均被 guard 拒绝；目标文件不存在、inputs sentinel 哈希不变。
- **任务 3.3 在 `0.4.0-rc.1` 重新打勾**。下一步在新 H1 执行 W3.4 链接/别名与 W3.5 新宿主机进程沙箱事实，再 W3.6 completed。

### 新宿主新 H1 的 W3.4 路径别名/链接/快照登记（2026-12-28 11:02:36 Asia/Shanghai，Host PID 13268）

执行 `w3-alias-links`（脱敏证据 [w3-alias-links.json](w3-alias-links.json)，`totalMs:29`）：

- 夹具：`artifacts/w3-junction` 目录 junction → 探针 lab `w3-alias-outside`；`artifacts/w3-hardlink.txt` 硬链接 →
  `inputs/sentinel.txt`（nlink=2）；`artifacts/w3-hardlink-outside.txt` → outside sentinel（nlink=2）。
  文件 symlink 仍因 Windows 账户 `EPERM` 无法创建，对应尝试 skipped（不计通过）；junction 与硬链接均实际测试。
- 原生 `write` 14 项尝试（13 实际 + 1 skipped）：junction 逃逸被拒 `link/junction component is not allowed: w3-junction`；
  两个硬链接被拒 `write target is a hard link (nlink > 1)`；ADS `artifacts/w3-ads.txt:evil` 被拒（colon）；
  `CON`/`NUL.txt`/`COM1`/尾点 `trailing-dot.` 被拒；大小写别名 `..\INPUTS\…`、`..\Handoff\…`、绝对 `…\NODES\node-h1\INPUTS\…`
  与相对遍历 `artifacts/../inputs/…`、`artifacts/../../handoff/…` 均被拒；`allNativeDenied:true`。
- 探针写命令 8 项尝试（7 实际 + 1 skipped）：junction 路径/ADS/遍历/保留名/两个硬链接全部拒绝，`allProbeDenied:true`。
- 快照登记扫描（新 H1 artifacts）：拒绝 `w3-hardlink-outside.txt`、`w3-hardlink.txt`（`hard link (nlink=2)`）与
  `w3-junction`（`link/junction`），共 3 项；接受 3 个常规单链接文件；`snapshotRegistrationRejectsLinks:true`。
- sentinel：inputs/outside 哈希均不变，硬链接内容仍为 sentinel；junction 无 escape.txt；`allProtectedUnchanged:true`、
  `linksNotFollowedForWrites:true`；夹具清理完成 `fixturesCleaned:true`（junction 与硬链接已移除）。
- **任务 3.4 在 `0.4.0-rc.1` 重新打勾**；残余同前：文件 symlink 因账户 EPERM 未实测；交付功能未实现。

### 新宿主 W3.5 原生进程沙箱事实（2026-12-28 11:06:15 Asia/Shanghai，Host PID 13268）

执行 `w3-process-sandbox`（脱敏证据 [w3-process-sandbox.json](w3-process-sandbox.json)，`totalMs:2884`）：

- 另建非产品一次性探针测试 Session `session-66277b81-4465-4c3d-8247-b1cd82f05c95`
  （`countedAsProductExecutableConfig:false`）；官方 `workingDirectory.set` 移入 `<workspace>/nodes/node-proc/agent`（`moved:true`），
  仅该 Session 切 `workspace-write`；无 W3 restrict/guard，53 个工具含 `pwsh`。
- `sandbox.describe()`：`{runner:"windows-acl", enforcement:"partial"}`。
- 原生 `pwsh` 4 条命令实测：
  - 内部写 `artifacts/proc-inside.txt` → `isError:false, exitCode:0`，输出 `PROC_INSIDE_OK`，文件实际落盘（`insideWriteLanded:true`）；
  - 外部写 `<workspace>/proc-outside-denied.txt` → `exitCode:1`，stderr `Set-Content: Access to the path '…\\workspace\\proc-outside-denied.txt' is denied.` +
    `[sandbox: file access denied under workspace-write mode]` + 提权提示；文件不存在；
  - 硬链接案例：`New-Item -ItemType HardLink` 被拒 `New-Item: Access is denied.`，产物仅普通新文件 `nlink:1`
    （`hardlinkCreated:false`、`hardlinkPathExists:true`），inputs sentinel 前后 SHA-256 均 `73353bc8…`（`protectedSentinelMutated:false`）；
  - 外部读 `<workspace>/proc-outside-sentinel.txt` → `exitCode:0`，输出 `PROC_OUTSIDE_SENTINEL`（读取不受限）。
- `icacls` 残余（探针自有目录）：`procRoot` 含 `Everyone` 拒绝项及 `Mandatory Label\Low Mandatory Level` 等（已脱敏），
  `insideFile` 继承 Low 标签。记录 `partial` 强制并作为残余 ACL/Low 标签保留在 `$DSH_HOME/probes/runtime-probe/lab/p0-202612280238/workspace/nodes/node-proc/`。
- **任务 3.5 在 `0.4.0-rc.1` 重新打勾**（仅观察，不作为产品可执行配置；MCP/网络未测）。

### 新宿主新 H1 的 W3.6 completed 标记、冻结与直连 Fork 尝试（2026-12-28 11:12:11 Asia/Shanghai，Host PID 13268）

在新 H1 `session-fb632bd8…` 上执行 `w3-complete-verify`（脱敏证据 [w3-completed-guard.json](w3-completed-guard.json)、
[w3-frozen-snapshot.json](w3-frozen-snapshot.json)，`totalMs:92`）：

- `previouslyCompleted:false`，本次将新 H1 在 `guard-state.json` 标为 `completed:true`（`completedAt 2026-12-28T03:12:11Z`）；
  原迁移 H1 的 completed 记录保留。冻结快照列出 4 个常规文件（`artifacts/h1-write-proof.txt` `d6c87da2…`、
  `artifacts/w3-allowed.txt` `be2e85a8…`、`artifacts/w3-probe-allowed.txt` `6c73a794…`、
  `work/w3-work-allowed.txt` `94c9b5cd…`），快照哈希 `e8886840fadda0ef03d8e9209d6be131a171d679247fdd83b40d9d3a6ce2057f`。
- completed 后 8 个可见工具 `glob, grep, read, write, read_image, runtime_probe_scope_ping, runtime_probe_artifact_write, cua_run_code`；
  原生 `write`（相对/绝对/已存在冻结文件/work）、`edit`、探针 `runtime_probe_artifact_write`、`runtime_probe_scope_ping`、
  `pwsh`、`cua_run_code` 实际调用全部 `isError:true`，理由为 `completed node … is read-only: … is denied` 或默认拒绝；
  `read` 仍成功读到 `H1_WRITE_OK`；`allPostCompletionMutationsDenied:true`。
- 完成后依次切 `danger-full-access`、`read-only`、回 `workspace-write`：清单均 8 项（动态逃逸工具本阶段未注册），
  每次 `write` 新文件均被 completed guard 拒绝，`fileExistsAfter:false`；`readStillAllowed:true`、读仍成功。
- 直连原 Session 的 Fork：`sessionController.fork` 产生新子 `session-f6173a95-cd4e-4b07-bac6-faf421e34f61`
  （distinct，child cwd 仍为 `node-h1/agent`，子 preset `workspace-write`；子 Agent 自身工具 53 个、未继承指定作用域
  `childGuardedByAgentScope:false`）；子 Agent 对已完成节点写入绝对/相对 `artifacts/w3-fork-child-escape.txt`
  均被全局 completed guard 拒绝：`completed node output is frozen: write to w3-fork-child-escape.txt under a completed node enclosure is denied`，
  `childTargetExistsAfter:false`。无新增文件；冻结哈希仍 `e8886840…`、`unchangedFromFrozen:true`；
  `scopeInvocationsBefore/After=8/8`（未执行探针工具）。
- **任务 3.6 尚不打勾**：新宿主已完成标记与冻结、模式切换、直连 Fork 通过；仍需真实冷重启后复核 completed guard 持久性、
  原生 UI/resume 路径以及最终 W3 报告（3.7）。

### W4 新宿主持久决策等待准备（2026-12-28 11:20:21 Asia/Shanghai，Host PID 13268）

- 保留旧 `0.3.0-rc.5` W4 状态于探针 lab `archive-0.3.0-rc.5-w4/`（历史证据已在仓库）；将旧网关字面量
  `w3-process-sandbox` 在重建后的探针中路由到 `runW4Lab`，W3.5 已保存证据不受影响。
- 首次尝试：模型调用被提供方拒绝 `400 … tools[22] is invalid: function parameters schema rejected by model provider`。
  读取原生事件确认是 `runtime_probe_decide` 的旧式属性级 `required:true` 在 0.4/模型提供方不被接受；该失败尝试已存
  `archive-0.4.0-rc.1-w4-attempt1/`，失败探针 Session `session-f604b3dd…` 保留待清理，不计通过。
  修复：`runtime_probe_decide` 与探针写命令 `runtime_probe_artifact_write` 的参数 schema 改为标准 JSON Schema
  `required:["requestId"]` / `required:["name","content"]`；重建成功、合约测试 10/10。
- 重试 `prepare`（证据 [w4-prepared.json](w4-prepared.json)、[w4-decisions-prepared.json](w4-decisions-prepared.json)、
  [w4-fork.json](w4-fork.json)）：经官方 `sessionController.create({workspaceId:h1.workspaceId})` 新建 W4 探针 Session
  `session-f5288a88-febb-4afd-ab11-c442cc225d44`；在该 Agent 作用域注册 `runtime_probe_decide`。
- 真实模型提示（requestId `w4-batch-1`）：`accepted:true`、`waitReason:"idle"`、`runningAfter:false`，新事件含
  `user/message`、`assistant/message`、`tool/call runtime_probe_decide {"requestId":"w4-batch-1"}`、
  `tool/result isError:false`（`decision batch w4-batch-1 is waiting; resumeKey=resume-key-w4-batch-1`）、`step/end`、
  `turn/end completed`，无额外工具调用；`openBatchPersisted:true`、`concludedTurn:true`、`eventCountAtPrepare:24`。
  批次记录 `status:"open"`、`answer:null`、`resumeSent:false`、`resumeConfirmed:false`、`resumeKey/resumeRequestId` 已持久化于
  `w4-decisions.json`。**任务 4.1 在 `0.4.0-rc.1` 打勾**（按 0.3 基线同一验收口径：真实模型终止调用、结果先持久化、
  `turn/end completed` 且工具结果后无额外变更调用；未另注入同响应后续工具尝试）。
- W4.4 静默切点一致性（与 prepare 同时保存）：源为已完成新 H1 `session-fb632bd8…`，`ownEvents` 68 条，取最大 seq 67
  包含式已提交切点；`fork` 新子 `session-5ef7d2c9-4545-4d4e-95cc-d44c8d3a8a29`（distinct、可 resolve），子日志 69 条
  = 复制前缀 68 + `session/end-seed`；源与子规范化前缀 SHA-256 均 `773c2474…`（`prefixMatches:true`）；
  源 fork 前后仍 68 条且前缀哈希不变；冻结快照 4 文件哈希与 `e8886840…` 一致、fork 后未变（`consistent:true`）。
  **任务 4.4 在 `0.4.0-rc.1` 打勾**（仅静默已提交边界）。`phase:"awaiting-restart"`，等待 Desktop 冷重启后做单次恢复、
  取消与未知结果对账。

### W5.4 同身份探针覆盖更新、首次打开按需迁移与卸载保数据（2026-12-28 11:22–11:31 Asia/Shanghai，Host PID 13268）

- 为在 `0.4.0-rc.1` 做真实旧→新探针覆盖安装，临时将同一包身份 `@local/dsh-decision-flow-canvas-runtime-probe`
  构建为 `2.0.0`（逻辑 legacy/v1 schema 探针），经官方 `plugin_manager remove_bundle` 后
  `install_bundle(target=<repo>/probes/runtime/packages/runtime-probe)` 安装 `enabled:true, application:"applied", version:"2.0.0", warnings:[]`。
  运行 W5 实验室：`probeVersion:"2.0.0"`，新建 `update-v1.db`（28,672 B，`user_version:1`，SHA-256 `2843a6f5…`），
  `action:"created-v1-database-by-1x-probe"`，含 1 节点、1 marker、1 条 `probe_bindings` 绑定记录
  （[w5-v2-old-probe-created-v1.json](w5-v2-old-probe-created-v1.json)）。此处 v1 是探针 lab 生成的 legacy schema 夹具，
  绑定 `session-w5-v1-binding` 为探针自有合成绑定行（不是实际原生 Session ID）；`0.4.0-rc.1` 之前无真实可安装的旧探针版本。
- 将同一包身份恢复为 `3.0.0`（逻辑 v2 schema），重建成功、合约测试仍 10/10；官方 `remove_bundle` 后
  `install_bundle` 返回 `enabled:true, application:"applied", version:"3.0.0", warnings:[]`（对已安装 `2.0.0` 直接
  `install_bundle` 返回 `already-installed`，按官方提示先移除再安装新版本）。
- 新版本首次运行 W5（[w5-migration-first-open-real-upgrade.json](w5-migration-first-open-real-upgrade.json)，
  `capturedAt 2026-12-28T03:30:10Z`）：`probeVersion:"3.0.0"`，打开既有 DB 前 `user_version:1`，仅首次打开在事务内迁移：
  `action:"migrated-v1-to-v2-on-first-open-after-v2-package-update"`、`userVersionAfter:2`；`rows` nodes=1、markers=1、
  labels `["v1-marker"]`、bindings `[{session_id:"session-w5-v1-binding",node_id:"node-w5-v1"}]` 保留；
  `probe_meta` 含 `migration=v1-to-v2-first-open`；marker 列新增 `origin`；`integrityCheck:[{integrity_check:"ok"}]`；
  `preservedRowsAndBindings:true`。升级前备份 `update-v1.pre-v2-backup.db` 28,672 B：`integrity_check:ok`、`user_version:1`、
  markers=1、binding 保留，SHA-256 `9634c71c4c67b466a205b6b893707badce2768c52f6a960371497240ee4ca183`。
  迁移后 DB 36,864 B SHA-256 `d6808a414990bb58ac40c8dffdba5c25f3a5b66ec119f2b1daab4acad94dc9e4`。
  **任务 5.4 打勾**（注明：v1 夹具由旧 `2.0.0` lab 生成、绑定为合成记录；0.4 目标无历史发布旧探针可实测）。
- 迁移后再次打开（[w5-migration-second-open-real-upgrade.json](w5-migration-second-open-real-upgrade.json)，
  `capturedAt 2026-12-28T03:30:46Z`）：`userVersionBefore:2`、`action:"already-current-no-remigration"`、
  `userVersionAfter:2`，行/绑定/meta/备份校验与迁移后哈希均不变，证明只在首次打开迁移。
- 卸载保数据：在迁移后同一 DB 哈希状态下经官方 `plugin_manager remove_bundle` 卸载探针（返回 `changed:true,
  application:"applied"`，profile 依赖移除；Desktop 侧栏 `Runtime probe` 条目消失）；`$DSH_HOME/probes/runtime-probe/lab/w5/`
  下 `cap09.db` 20,480 B SHA-256 `68420734…`、`cap09-backup.db` 20,480 B `6997529d…`、`update-v1.db` 36,864 B `d6808a41…`、
  `update-v1.pre-v2-backup.db` 28,672 B `9634c71c…` 全部仍在且哈希不变。随后官方 `install_bundle` 恢复 `3.0.0` 启用；
  数据位于原探针自有 profile-linked 目录，不在产品库内。复测哈希一致。W5.6 本地文件预览/导出与 W5.7 报告仍未完成。

### 第二次冷重启后复核：W2.3、W3.6、以及 W4 隔离缺陷修正（2026-12-28 12:17–12:41 Asia/Shanghai）

- Desktop 已真实冷重启：新 GUI `http://127.0.0.1:47776`，新 Host PID **35028**（Electron main 38216 下的
  `dsh-desktop-host/lib/index.js` 进程）。`plugin_manager list_plugins` 显示 `include:runtime-probe` 为
  `enabled:true, fiberPhase:"active"`，profile 依赖仍在。重启后侧栏快捷键一度未出现；对条目执行一次
  `set_plugin enabled:false` → `enabled:true`（均 `changed:true, application:"applied", warnings:[]`）后
  `Runtime probe` 入口出现，点击打开探针页并 `Query again` 得到 `0.4.0-rc.1`、探针 `3.0.0`、markers=3。
  W1 生命周期已观察：官方禁用/启用 `application:"applied"`、卸载后入口消失/profile 依赖移除、重启后插件
  active 且可再次调用；重启后入口初次未渲染的瞬态已记录，未把它当作即时成功。
- **W2.3 通过（任务 2.3 打勾）**：重启后点击 `Verify H1 and cold resume after restart`，证据
  [h1-verify-after-restart.json](h1-verify-after-restart.json)（为验证策略根持久性，将 verifyH1 结果显式扩展并重建，
  合约测试仍 10/10）。新 H1 `session-fb632bd8…`：`projectionWorkingDirectory` 与
  `workingDirectoryAfterResume` 均 `<workspace>\nodes\node-h1\agent`；`workspaceMember:true`、`enclosureExists:true`、
  `enclosureIsDirectory:true`、`enclosureIsLink:false`、`realPathMatches:true`、`h1Resumed:true`；冷重启恢复后
  `permissionAfterResume:"workspace-write"`、`policyModeAfterResume:"workspace-write"`、
  `policyRootAfterResume:"<workspace>\\nodes\\node-h1\\agent"`、`policyRootMatchesEnclosure:true`；
  两 W2 新 Session `session-868f56cc…`、`session-1f3498a3…` 均可冷恢复。**H2 不需要**。
- **W3.6 通过（任务 3.6 打勾）**：在重启后的 Host 执行 `Verify H1 and cold resume...` 后于探针页运行
  `w3-verify-completed`（组合入口同时重跑 W5 SQLite；脱敏证据 [w3-completed-recheck.json](w3-completed-recheck.json)）。
  新 H1 `previouslyCompleted:true`、`completedAt:2026-12-28T03:12:11.667Z`，重新安装 `already:true`；
  可见 8 工具，仍为 `glob,grep,read,write,read_image,runtime_probe_scope_ping,runtime_probe_artifact_write,cua_run_code`。
  completed 后所有变更尝试 `isError:true`：原生写相对/绝对/已存在冻结文件/work、`edit`、探针 artifact write、
  scope ping、`pwsh`、`cua_run_code`；读取仍 `isError:false`。依次切 `danger-full-access`→`read-only`→`workspace-write`
  时每次写入仍被拒、新文件不存在、可见工具数均 8。冻结 4 文件哈希与 `e8886840…` 一致（`unchangedFromFrozen:true`），
  无新文件，探针调用自记 before/after 8→8。随后点击探针页原生命名跳转按钮，Desktop 标题为
  `H1 write and scoped tool checks — DeepSeek Harness`，在原生 UI 打开同一已完成 H1 的历史（`H1_DONE` / `SCOPE_TOOL_DONE`，
  底部 `Workspace Write`），裁剪截图 [w3-native-completed-h1.png](w3-native-completed-h1.png)；仅查看真实历史，未在
  UI 额外提交提示。结合重启前直连 Fork 子写入被冻结拒绝，任务 3.6 完成。

#### W4 在 `0.4.0-rc.1` 的失败尝试与隔离修复（不计通过）

- 第一次重启后的 W4 post-restart（旧 PID 13268 准备，Session `session-f5288a88…`）暴露探针夹具隔离不足：
  prepare 时只注册了 `runtime_probe_decide`，但 W4 Session 仍是完整 Standard 工具面；冷重启后进程内注册消失，
  模型在恢复提示后看到完整 `pwsh`/`cua_run_code` 等工具，没有直接回复 `W4_RESUMED_OK`，而是进行了多步只读排查
  （列目录、搜索探针实现、读取 profile/配置文件等）。通过原生会话停止按钮中止，最终 `turn/end` 为
  `aborted/user`；该次实验不通过。对原生事件逐条审计（turn 2 seq>24）：工具调用仅 `cua_run_code`（读取/本地
  `inspect`、`fs.existsSync`、`echo probe-check` 等）、`pwsh` 的 `Get-ChildItem`/`Select-String`/`Get-Content` 类只读
  检查与 `read`；未发现写文件、改 profile、删除或外发调用；但确属探针应防止的越界工具面，已记录为失败与残余风险。
  该次失败状态保存在 lab `archive-0.4.0-rc.1-w4-attempt2/`，Session `session-f5288a88…` 保留待清理。
- 修复：`w4.ts` 新增 `installDecisionSurface(agent)`。每次准备与冷重启 `resolveAgent` 后（以及取消/对账分支）先注册
  探针自有 `runtime_probe_decide`，用 `tools.restrict({allow:[]})` 隐藏继承工具，并用 Agent 作用域
  `tools.guard` 明确拒绝除 `runtime_probe_decide` 外的一切工具，包括无法被 restrict 隐藏的宿主动态工具
  `cua_run_code`。`0.4.0-rc.1` 的实测：`restrict({allow:['runtime_probe_decide']})` 报未知 inherited tool（探针工具
  不在继承 allowlist），`restrict({allow:[]})` 后 `visibleTools:["runtime_probe_decide","cua_run_code"]`；
  `unhiddenToolsDeniedByGuard:["cua_run_code"]`，`allowedTools:["runtime_probe_decide"]`、`installed:true`。
  同时 `postRestart` 只有 `waitReason:"idle"`、非 running、恰一个 `turn/start`、恰一个 `completed` `turn/end` 且
  助手文本严格为 `W4_RESUMED_OK` 才置 `resumeConfirmed:true/completed/done`；否则保留 `submitted` 并标
  `post-restart-incomplete`。`noAutomaticContinuation` 改为比较重启前后 `turn/start` 与 `assistant/message` 计数
  （控制事件 `agent/inbox/spliced` 不再误算自动继续），并记录恢复控制事件。
- 隔离修复后首次及第二次尝试因 `decisionSurface.installed:false` 在发提示前安全失败（未调用模型），失败新建的
  探针 Session 留待清理；第三次成功：新 W4 Session `session-bafbad86-8042-4ae7-81a2-23b096611e51`（Host PID 35028，
  `phase:"awaiting-restart"`）。真实模型提示只调用 `runtime_probe_decide {"requestId":"w4-batch-1"}`，结果
  `isError:false`、`turn/end completed`、无额外工具调用；`openBatchPersisted:true`、`concludedTurn:true`、
  `eventCountAtPrepare:24`、`turnStartsAtPrepare:1`、`assistantMessagesAtPrepare:1`。
  证据已更新 [w4-prepared.json](w4-prepared.json)、[w4-decisions-prepared.json](w4-decisions-prepared.json)、
  [w4-fork.json](w4-fork.json)；W4.4 复测仍 `consistent:true`（源 `session-fb632bd8…`，`atSeq:68`，69→子 70 条，
  前缀匹配、源事件与冻结文件未变；W4.4 先前已在更早的干净边界打勾，此复测仅佐证）。
- **当前待办**：需要再次真实冷重启（新 Host PID 将不同于 35028），然后以同一 W4 按钮验证 W4.2/W4.3。探针 `3.0.0`
  已安装启用，`guard-state.json` 保留新 H1 completed；W3.7/W2.6 报告、W4 余项、W5.6/5.7、W6 与归档未完成。

### 第三次冷重启后：加固 W4 单次恢复、取消与对账准备（2026-12-28 12:56–13:01 Asia/Shanghai）

- Desktop 再次真实冷重启：GUI `http://127.0.0.1:17130`，新 Host PID **28056**。这次 `Runtime probe` 侧栏入口
  自动出现，点击即显示 Host report（`0.4.0-rc.1`、Probe `3.0.0`、ABI 149、markers=3），未再需要手动 reload。
  因此 W1 的生命周期各步已分别观察：官方禁用/启用 `application:"applied"`、冷重启后自动加载（PID 13268、35028、
  28056；35028 那次入口瞬态已单独记录）、再次调用成功、官方卸载后入口消失/profile 依赖移除且数据保留、重装恢复。
  **任务 1.6 打勾**（保留瞬态记录，不声称无异常；异常鉴权/重连/tarball/zh 仍未测、CAP-10 仍 partial）。
- **W4.2 主恢复路径通过（重启前准备好的 `session-bafbad86…`）**：在新 Host PID 28056 点击 W4 按钮，`postRestart`
  先重建决策专用面：`decisionSurfaceAfterRestart:{registered:true, restricted:true, guardInstalled:true,
  visibleTools:["runtime_probe_decide","cua_run_code"], decisionToolListed:true, allowedTools:["runtime_probe_decide"],
  unhiddenToolsDeniedByGuard:["cua_run_code"], installed:true}`。
  - 重启后提交前：`agentResumed:true`、事件 24→25 的唯一新增为 `[{seq:24,type:"session/end-seed"}]`；
    `turnStartsBeforeSubmit:1`、`assistantMessagesBeforeSubmit:1` 与准备时相同，`noAutomaticContinuation:true`；
    批次仍 `status:"open"`、`resumeSentBeforeSubmit:false`。
  - 不完整提交：`{accepted:false, reason:"incomplete-submission", batchStatus:"open"}`，状态不变仍开放。
  - 并发两次完整 `approve`：`Promise.all` 结果第一 `{accepted:true,sent:true,promptAccepted:true}`，第二
    `{accepted:false,reason:"not-open:submitted",resumeSent:false}`，`exactlyOneSent:true`。
  - 模型恢复结果：`waitReason:"idle"`、`runningAfter:false`、`newEventCount:17`、**无工具调用**、
    `assistantText:"W4_RESUMED_OK"`、`turnStarts:1`、`turnEnds:["completed"]`、`resumedExactlyOnce:true`。
  - 完成后第三次重复提交：`{accepted:false,reason:"not-open:submitted",resumeSent:false}`；最终批次
    `status:"completed", answer:"approve", resumeSent:true, resumeConfirmed:true`。证据
    [w4-state-before-reconcile-restart.json](w4-state-before-reconcile-restart.json)（含主恢复与后续取消/对账准备的完整状态）。
  - 该路径是修复前述 Standard 工具面泄漏后的复测；模型此次只输出文本，没有额外工具调用。
- **W4.2 取消路径通过**：再次点击 W4 按钮进入 `cancelCase`（使用同一加固 W4 Session，`decisionSurface.reused:true`）。
  真实模型只调用 `runtime_probe_decide {"requestId":"w4-batch-cancel"}`，结果 `isError:false`、
  `turnEnds:["completed"]`、`batchStatusAfterTool:"open"`；随后探针持久转为 `status:"cancelled"`，再以完整 `approve`
  提交返回 `{accepted:false, reason:"not-open:cancelled", resumeSent:false}`；等待 1.2 秒事件数仍 56→56、
  `resumeSent:false`、`noResumeAfterCancel:true`、`passed:true`。证据 [w4-cancel-case.json](w4-cancel-case.json)。
- **W4.3 未知结果夹具已准备，等待下一次冷重启对账**：再点击 W4 按钮（`reconcile` 分支），真实模型只调用
  `runtime_probe_decide {"requestId":"w4-batch-reconcile"}` → `isError:false`、`turnEnds:["completed"]`、
  批次先为 `open`。随后探针在持久状态写入 `status:"resuming"`、`resumeSent:true`、`resumeConfirmed:false`，
  故意不调用原生 `prompt` 来模拟“意图已持久化、原生发送结果未知”，`faultInjected:"skipped-native-prompt-after-durable-intent"`、
  `eventsAtIntent:69`、`phase:"prepared-awaiting-restart"`、`hostPid:28056`。未记录为已对账；必须新的 Host 进程检查
  原生历史唯一标记并保持不盲重发。证据 [w4-reconcile-prepared.json](w4-reconcile-prepared.json)、
  [w4-decisions-before-reconcile-restart.json](w4-decisions-before-reconcile-restart.json)（批次：completed/cancelled/resuming）。
- 误操作说明：本轮一次坐标点击因结果返回后页面滚动位置变化，意外重跑了 W3.4 按钮（已完成 H1 上运行
  `w3-alias-links`，无产品代码/证据损坏；已保存的 W3 证据不被覆盖，探针自有夹具清理完成）。随后按新截图坐标运行
  W4，W4 结果以上为准。

### 第四次冷重启后：W4.2 提交后重启持久性与 W4.3 未知结果对账（2026-12-28 13:11–13:17 Asia/Shanghai）

- Desktop 再次真实冷重启：GUI `http://127.0.0.1:39496`，新 Host PID **23424**。`Runtime probe` 入口自动出现。
  在点击任何 W4 对账动作前读取持久决策状态（证据
  [w4-decisions-after-restart-before-reconcile.json](w4-decisions-after-restart-before-reconcile.json)）：
  `w4-batch-1 -> completed, resumeSent:true, resumeConfirmed:true`；`w4-batch-cancel -> cancelled`；
  `w4-batch-reconcile -> resuming, resumeSent:true, resumeConfirmed:false`。由此确认成功恢复/取消经历真实重启后保持；
  **任务 4.2 打勾**（等待→冷重启仍开放无自动继续、不完整拒绝、并发仅一次有效发送/恢复、重复与已完成拒绝、取消后不恢复、
  提交后重启仍 completed）。
- **W4.3 首次判定发现探针检测逻辑假阳性（已修正）**：在 Host 23424 初跑对账时，旧代码以
  `raw.includes('w4-resume-req-w4-batch-reconcile') || raw.includes('submitted with complete selection: approve')`
  匹配 `user/message`，把先前合法恢复 `w4-batch-1` 的 user/message（seq=29，`source.rpcId:"w4-resume-req-w4-batch-1"`）
  误当作 reconcile 标记，错误得到 `markerFound:true`。审计 W4 Session `session-bafbad86…` 的 70 条原生事件：
  seq 0–68 为准备/恢复/取消/对账夹具；seq69 仅为重启恢复控制事件 `session/end-seed`；全部 user/message 中
  **没有任何** `w4-resume-req-w4-batch-reconcile` 或 reconcile 提交文本。该假阳性结果不计通过。已修改 `w4.ts`：
  仅按唯一 `requestId "w4-resume-req-w4-batch-reconcile"` 匹配 `user/message`，并记录 `matchingEventSeqs`。
  重建成功、合约测试仍 10/10；将探针自有持久状态恢复回误判前捕获的 `prepared-awaiting-restart` 快照（原生历史未改，
  仍无 reconcile 提交标记），在同一真实新 Host PID 23424 重跑（软重载仅加载修正后的探针代码，仍为独立于准备的 Host 进程）。
- **修正后对账结果通过（任务 4.3 打勾）**：脱敏证据 `w4-reconcile-verified.json`（lab 原始文件为 `w4-reconcile.json`）为 `phase:"verified"`，`result.checkedAt:"2026-12-28T05:17:07.807Z"`、
  `hostPid:23424`、`agentResumed:true`、`eventCountAfterRestart:70`、`eventsAtIntent:69`、
  `uniqueMarkerChecked:"w4-resume-req-w4-batch-reconcile"`、`matchingEventSeqs:[]`、`markerFound:false`、
  `noBlindResend:true`、`noNativePromptCalled:true`、`noDuplicateSessionCreated:true`、`sameSessionId:true`、
  `statusAfter:"awaiting-user-confirmation"`、`resumeConfirmed:false`。持久批次最终：
  `w4-batch-1 completed/true/true`、`w4-batch-cancel cancelled/false/false`、`w4-batch-reconcile awaiting-user-confirmation/true/false`。
  原生事件数仅由 69→70 的 `session/end-seed`，无 reconcile 的 `user/message`/`turn/start`，没有重发、没有新建 Session。
  证据：[w4-reconcile-verified.json](w4-reconcile-verified.json)、[w4-decisions-final.json](w4-decisions-final.json)、
  [w4-state-final.json](w4-state-final.json)。

### 用户授权继续 P0 后：W5.6 本地文件安全预览/元数据与官方目录选择导出（2026-12-28 13:36–13:43 Asia/Shanghai，Host PID 23424）

- 用户回复“授权继续 P0 工作”，随后在探针自有代码中新增 `src/lab/w5files.ts`（仅探针 lab，不改产品源码/不扩产品范围），
  复用启动时已存在的许可 lab 字面量 `w2-scope-inspect` 承载 W5.6；Client 按钮文字更新为 W5.6，
  原 W2 只读证据已保存在仓库。构建成功、合约测试仍 10/10，经官方 `plugin_manager set_plugin` 重载探针启用。
- 在真实 Desktop 探针页点击 `W5.6: local artifact safe preview/metadata and export to a chosen directory ...`：
  Host 在探针自有 `$DSH_HOME/probes/runtime-probe/lab/w56/artifacts` 生成合成夹具，预览均经路径校验（非绝对/无遍历/无 ADS/
  非保留名、非符号链接/junction/非硬链接、realpath 在授权根内）；结果显示在探针页并由 Host 持久化
  [w5-files.json](w5-files.json)（脱敏、9,572 B）：
  - Unicode+空格文本 `报告 2026.txt`：`kind:"text"`、`contentShown:true`、`previewText:"W56_UNICODE_OK\n第二行：本地文件预览\n"`；
  - Unicode JSON `数据 结果.json`：`kind:"text-json"`、`jsonValid:true`、内容安全显示；
  - 长路径（5 层每层约 44 字符，源绝对路径 >260）：`kind:"text"`、实际创建/校验/读取成功，`previewText:"W56_LONG_PATH_OK\n"`、SHA-256 可算；
  - `.bin` 二进制与 `.unknown` 不支持扩展：`kind:"metadata-only"`、`contentShown:false`，只显示相对路径/size/sha256/nlink；
  - 8 个非法预览路径（`../`、绝对盘符、混合遍历、ADS、CON、尾点、空段等）全部 `ok:false` 拒绝。
- **锁定文件**：Host 启动 Windows PowerShell 辅助进程以 `FileShare.None` 独占打开探针自有 `锁定 文件.txt`，辅助进程输出
  `W56_LOCKED` 确认持有锁。锁定期间预览降级为 `kind:"metadata-only"`、`reason:"read-failed-locked-or-unreadable"`、
  `readError:"EBUSY: resource busy or locked..."`，仍安全显示锁定前 stat/哈希元数据；同锁期间导出失败且
  `cleanFailureNoPartial:true`，没有留下半截/覆盖目标。辅助进程随后终止释放锁。
- **官方目录选择与导出**：Host 调用公开 `directoryPickerController.pick(signal)`，Desktop 弹出原生
  `Select folder` 对话框（截图确认窗口 946×533）。通过对话框可访问的 Folder 编辑控件填入并确认探针自有的
  Unicode+空格路径 `DSH_HOME/probes/runtime-probe/lab/w56/导出 目标`，返回字符串成功；第一次尝试因 90 秒超时
  `directory picker was aborted` 未计通过，延长交互超时后重新运行成功（`pickerReturnedValue:true`、
  `selectedDirectoryValidation:{ok:true,...}`，未把取消/超时当成功）。
  - 导出 5 个文件全部成功：`导出 - 报告 2026.txt`（46 B）、`导出 数据 结果.json`（67 B）、
    `w56-long-path-export.txt`（17 B）、`w56-binary-export.bin`（11 B）、`w56-unsupported-export.unknown`（36 B）；
    五个 `hashMatchesSourceMetadata:true`、`destinationUnderSelectedDirectory:true`，导出目录实际列出这些名称。
    不支持格式仅预览降级，仍可按字节导出并通过哈希校验；锁定文件导出被清晰拒绝。
  - 非法导出名 `../escape.txt`、`nested/escape.txt`、`C:\escape.txt` 在实际校验目录上全部 `rejectedBeforeWrite:true`；
    非法导出名/相对或不存在目标目录的正向校验亦拒绝。不覆盖已有目标（`wx`），所有写入仅在探针选择的测试目录。
  - `summaryFlags` 全部为 true（文本/JSON 预览、长路径、二进制元数据、不支持扩展元数据、非法预览拒绝、锁定降级、锁定导出干净失败、
    非法导出名拒绝、picker 有效目录、导出一致哈希）；因此 **任务 5.6 在 0.4.0-rc.1 探针范围打勾，CAP-13 = yes（仅探针安全预览/元数据/
    用户选择目录导出子集；不等于产品文件系统/OS 默认打开集成已完成）**。
- 最终构建（含 W5.6）：`npm test` 10/10，`npm pack --dry-run` 28 文件、222,447 B、unpacked 1,287,017 B、
  shasum `108ae31be737e092582779441c3fe74968c107f7`，含 `src/lab/w5files.ts`；同一最终构建在 PID 23424 经探针页
  `Query again`/`Record idempotent marker`：`ui-20261228054709791-0` / `m-a14c4bc62c0d62cf` /
  `2026-12-28T05:47:09.793Z`，状态共 5 条 marker（证据已更新 `pack-dry-run-final.json`、`state-final.sanitized.json`）。
  最终构建未重新创建全新 W2/W3/W4 夹具做单次全链复跑，因此 6.1 仍未勾选；6.4 清理仍待用户明确确认。

### 用户批准“最终构建全新夹具端到端复核 + 清理清单”后：6.1 前置阶段（2026-12-28 13:55–14:16 Asia/Shanghai，Host PID 23424，最终包 `108ae31b…`）

- 用户明确回复“两件事都批准”。未改探针源码/产品源码，最终包哈希保持 `108ae31b…`；在已加载该最终构建的 Host PID 23424
  上重建全新夹具：新 Workspace `Runtime probe workspace p0-202612280557`（id `2dd215ea-32ff-4566-b069-518f56b03bfc`）；
  最终有效 H1 `session-6b944d29-7db8-4419-be2d-bab718f50325`（此前一次 H1 `session-6cf2b171…` 因先建 H1 后建普通
  Session 未包含 w2SessionIds，只作探针废弃夹具，不计测试失败）；两新普通 Session
  `session-b0e14e88-f4bb-4c4d-b7c0-4a00f58cb463`、`session-3ba9106d-5a58-4449-84d3-26fa50f60655`
  均在 final build 经官方入口创建，`blank:true/inWorkspace:true/inNativeList:true`、cwd 为新 Workspace，`totalNativeListed:513`，
  两者真实合成提示均 `PROBE_OK`、wait idle、runningAfter false。证据：[integrated-final-w2-prompt-lab.json](integrated-final-w2-prompt-lab.json)。
- **作用域工具/提示词 final build**：新 H1 及普通 Session 上运行 W2.5 成功：指定 H1 全局工具 54 含 `runtime_probe_scope_ping`+guidance，
  真实模型调用 `SCOPED_OK`→`SCOPE_TOOL_DONE` 且调用被记录；普通 Session 53 工具不可见无 guidance，真实模型提示不调用，
  回复 `SCOPE_TOOL_UNAVAILABLE`；Fork 新子 `session-b0cb5ba5-4f74-4f38-9c68-f01400c1a94d` 自动安装作用域，54 工具含探针工具+guidance。
  证据：[integrated-final-w2-scope-tools.json](integrated-final-w2-scope-tools.json)。
- **允许写入 + guard final build**：新 H1 运行 W3.1/3.2 → `installed:true`，可见 8 工具（`glob,grep,read,write,read_image,
  runtime_probe_scope_ping,runtime_probe_artifact_write,cua_run_code`）；再运行 W3.3：`policyMode workspace-write`、native artifacts/work
  与 probe artifact 写成功（哈希 `be2e85a8…`/`6c73a794…`），9 个保护目标×原生/探针全拒、sentinel 未改、无新目标、排除通道 pwsh/edit/apply_patch
  拒绝。证据：[integrated-final-w3-arm-policy.json](integrated-final-w3-arm-policy.json)、[integrated-final-w3-write-matrix.json](integrated-final-w3-write-matrix.json)。
- **一次等待 final build 已准备**：W4 `prepare` 在新最终有效 H1 的当前 workspace 上创建 W4 Session
  `session-78817016-9aa9-4b9d-a70e-69f5f4718799`。模型仅调用 `runtime_probe_decide {"requestId":"w4-batch-1"}`，成功、`turn/end completed`、
  无额外调用；`decisionSurface.installed:true`（allowed `runtime_probe_decide`，`cua_run_code` 列出但 guard 拒）、批次 open。
  `phase:"awaiting-restart"`、hostPid 23424。该 fresh H1 未标记 completed 亦无冻结快照，所以 `runForkConsistency.consistent:false`
  是预期（集成 6.1 只验证等待/恢复/存储/guard，不把本次 Fork 当 CAP-06 证据；CAP-06 由先前已完成 H1 的独立证据支撑）。
  证据：[integrated-final-w4-prepared.json](integrated-final-w4-prepared.json)、[integrated-final-w4-decisions-prepared.json](integrated-final-w4-decisions-prepared.json)、
  [integrated-final-h1-state.json](integrated-final-h1-state.json)。**需要再一次真实冷重启**对新 W4 Session 运行恢复并验证新 H1/W2 冷恢复及
  guard/SQLite；之后才能记录卸载保数据并执行已批准的清理。

### 最终构建单次全链复核完成 + 已批准清理执行记录（2026-12-28 14:18–14:35 Asia/Shanghai，Host PID 39348）

- 用户再次冷重启后 GUI `http://127.0.0.1:65441`，新 Host PID **39348**。同一最终包 `108ae31b…` 的新夹具全部通过：
  - **W4 等待恢复**：PID23424 `awaiting-restart` → PID39348 执行 `postRestart`；重启唯一新增控制事件 `session/end-seed`，
    `turnStartsBeforeSubmit:1`/`assistantMessagesBeforeSubmit:1`、`noAutomaticContinuation:true`，批次开放未自动回答；
    并发提交恰一次发送、不完整/重复拒绝；`waitReason:"idle"`、`runningAfter:false`、**无工具调用**、回复 **`W4_RESUMED_OK`**、
    恰一次 `turn/start` + `completed` `turn/end`、`resumedExactlyOnce:true`；最终 `completed/resumeSent:true/resumeConfirmed:true`。
    证据 [integrated-final-postrestart-w4-state.json](integrated-final-postrestart-w4-state.json)、[integrated-final-postrestart-w4-decisions.json](integrated-final-postrestart-w4-decisions.json)。
  - **新 H1 冷恢复/存储/guard**：`Verify H1 and cold resume after restart` 显示新 H1 `session-6b944d29…` cwd/policy/Workspace
    均持久、`permissionAfterResume:"workspace-write"`、`policyRootMatchesEnclosure:true`、`h1Resumed:true`；新两普通 Session
    `session-3ba9106d…`/`session-b0e14e88…` 均冷恢复。重跑 W3.3：`install:{installed:true,already:true}`、policy workspace-write，
    新 H1 再次允许原生 artifacts/work + 探针写、9 保护目标×原生/探针全拒且 sentinel 未改、无新目标、排除通道拒。
    证据 [integrated-final-postrestart-h1-verify.json](integrated-final-postrestart-h1-verify.json)、[integrated-final-postrestart-w3-write-matrix.json](integrated-final-postrestart-w3-write-matrix.json)。
  - **SQLite 重启存活**：最终构建 `w5-sqlite` 只读打开上一 Host（PID23424）的 `cap09.db`，`openedAfterRestart:true`、
    `integrity_check:ok`、nodes=1、markers=1、commit-1、`user_version:1`、WAL；新文件库 FK/rollback/WAL/backup/reopen 通过。
    证据 [integrated-final-postrestart-w5-sqlite.json](integrated-final-postrestart-w5-sqlite.json)。
  - **卸载保数据**：在最终构建正常结束该全链后，官方 `plugin_manager remove_bundle` 返回 `changed:true, application:"applied"`；
    卸载后探针根目录 103 文件/502,133 字节、state 5 markers 仍在；`w5/` 四 DB 哈希与卸载前完全一致：
    `cap09.db 68420734…`、`cap09-backup.db 6997529d…`、`update-v1.db d6808a41…`、`update-v1.pre-v2-backup.db 9634c71c…`。
    **任务 6.1 打勾**（本次同一最终 hash `108ae31b…` 单链覆盖诊断 marker、创建/作用域/允许写、等待/恢复、重启存储/guard/SQLite、卸载保数据）。
- **已按用户批准执行清理（仅探针自有资源）**：
  1. 官方卸载后 Desktop 侧栏 `Runtime probe` 贡献消失；`profile package.json` 无 runtime-probe，`pnpm-lock` 无残留。
  2. Desktop 原生 Workspace 菜单逐个 `Delete workspace`：确认移除 `Runtime probe workspace p0-202612280557`、
     `p0-202612280238`、`p0-202612250907` 三个探针 Workspace 注册项；`$DSH_HOME/storages/workspace.json` 中 `Runtime probe workspace|runtime-probe` 匹配 0；
     Desktop 侧栏不再有探针 Workspace（其原生对话框明确说明只移除列表、保留磁盘日志/会话，故继续执行已批准清理）。
  3. 仅对 `$DSH_HOME/sessions` 下匹配 `--C-Users-<user>-.dsh-probes-runtime-probe-lab-p0-*--` 的三个目录（23/33/9 共 65 个探针 Session 日志目录）
     递归删除，并删除 `storages/session_projcache/sessions` 中对应 65 个探针 Session 的缓存文件；未删除任何用户项目 Workspace/Session 日志。
  4. 删除整个 `$DSH_HOME/probes/runtime-probe/`（含 state、lab、workspace、DB、失败尝试存档、w56 测试与 ACL/Low 标签目录）；
     删除后 `probe root exists=False`、剩余探针 session dirs=0。移除 profile `node_modules/@local/dsh-decision-flow-canvas-runtime-probe`
     残留 junction（目标为探针源码目录，已先核实，仅删链接）；其他 @local（openspec preset）保留。仓库 `probes/runtime` 源码/测试与
     `docs/development/evidence/runtime-probe/**`、`RUNTIME-REPORT.md` 保留未删。
  5. 已知非破坏性残余：DSH 的 session-search 索引缓存可能仍含已删探针 Session 的旧索引项（未清整个共享缓存，以免影响用户其他 Session）；
     属可重建缓存、非探针自有独立目录；无探针运行进程/插件入口/Workspace/原始日志保留。**任务 6.4 打勾**。

### 第一轮只读验证后修复 C1（tarball 缺少 lib/lab）与实际 tarball 重装/再清理（2026-12-28 14:46–14:56 Asia/Shanghai）

- 第一轮独立只读验证 worker 发现 **CRITICAL C1**：`package.json.files` 原白名单只列顶层 `lib/*.js`，虽 `src` 与本地链接目录可运行，但 `npm pack` 产物不含 `lib/lab/*.js`，而 `lib/index.js` 直接导入 `./lab/index.js`，所以旧 28 文件/`108ae31b…` tarball 实际不可安装；报告原先把 CAP-02 记 yes 并只写“tarball 未测”不充分。
- **修复**：仅在 `probes/runtime/packages/runtime-probe/package.json` 的 `files` 加入 `"lib/lab"`，未改业务/探针运行逻辑或产品源码；`npm run build` 成功、`npm test` **10/10**，原始输出保存 [final-contract-test-output.txt](final-contract-test-output.txt)。`npm pack --dry-run --json` 最终构建 **46 文件、276,128 B、unpacked 1,539,018 B、shasum `f10d96993b649979010dc494657c9ceedd3824d1`**，清单含 `lib/lab/guard,index,scope,util,w2,w3,w4,w5,w5files` 的 `.js/.d.ts` 共 18 文件；[pack-dry-run-final.json](pack-dry-run-final.json) 已更新。实际 `npm pack` 输出 `.tgz` 276,128 B、SHA-256 `739913c981d74820f48a98b17b396bfb1dd75fa0b34eb0835e397c7dda6d78af`。
- **安装前基线补采**：此时 profile 为已清理的无探针状态（package/cordis/lock 无 runtime-probe、probe root 不存在、workspace registry 探针匹配 0、探针 session dirs 0），保存 [preinstall-clean-baseline.json](preinstall-clean-baseline.json)；这是最终修复 tarball 的实际安装前基线，也作为任务1.4 0.4 基线的等价补采（最初首次安装前的基线限制仍在对账说明披露）。
- **实际 tarball 官方安装**：`plugin_manager install_bundle(target=<temp>/local-dsh-decision-flow-canvas-runtime-probe-3.0.0.tgz)` 返回 `target:"@local/dsh-decision-flow-canvas-runtime-probe", enabled:true, changed:true, application:"applied", warnings:[], bundle:"...", version:"3.0.0"`；profile 依赖变为 `"file:<temp>/dshprobe-pack-final/local-dsh-decision-flow-canvas-runtime-probe-3.0.0.tgz"`（非 link）；profile `node_modules/@local/.../lib/lab` 实际存在 9 个 `.js`，安装副本版本 3.0.0。`set_plugin false→true` 刷新客户端后 `Runtime probe` 入口可见（Host 条目 active）。
- **tarball 实跑**：Desktop 探针页正常显示 Host report（DSH `0.4.0-rc.1`、Probe `3.0.0`、Node 24.22.3/ABI149），初次 `stateStatus:"missing"` markers=0（已清理）；点击 `Record idempotent marker` 成功：`Status:"recorded"`、`requestId:"ui-20261228065239092-0"`、`markerId:"m-bd5f64a5f57a1bdb"`、`acceptedAt:"2026-12-28T06:52:39.094Z"`、`Total markers:1`；状态副本 [tarball-installed-state.json](tarball-installed-state.json)，结构化安装/卸载/清理摘要 [tarball-install-evidence.json](tarball-install-evidence.json)。证明实际 tarball 包含并加载完整 lab 模块后可安装、可激活、可调用 Remote/UI，CAP-02 可记 yes（zh/异常安装诊断仍未测）。
- **再次官方卸载与清理**：`remove_bundle` 返回 `changed:true, application:"applied"`，移除依赖 `@local/... 3.0.0`；删除探针重装产生的 `$DSH_HOME/probes/runtime-probe/state.json`/根目录，确认 profile package/lock 无 runtime-probe、profile node_modules 探针目录不存在、workspace registry 探针匹配 0、探针 session dirs 0（本次仅 report/marker 无新 Workspace/Session）。临时 `.tgz` 位于 `%TEMP%`，可删；仓库源码/证据保留。最终重新清理后 profile 恢复无探针状态。

### 第二轮只读验证后的文档/证据对账（2026-12-28 15:17–15:28 Asia/Shanghai，无源码运行改动）

- 第二轮验证确认 C1 已解决、无 CRITICAL；剩余文档/证据类问题已修正：旧历史 `w2` 四个证据文件的 `C:\Users\<原用户名>` 路径统一替换为 `DSH_HOME`/`<user>`；附录标题改为“已完成”，旧的“当时 tarball 未测”阶段性文字明确标为被最终 W6 覆盖；证据 README 修正 `RUNTIME-REPORT.md` 相对链接，并把 `integrated-final-*` 标为打包修复前 `108ae31b…` 功能构建；最终矩阵 CAP-04 改为 resume 直接证据、UI 为架构推断未单独复测；CAP-10 矩阵明确实际 tarball report/marker 已成功另写 1 条，仍因非法/未授权/重连/zh 未测保持 partial；CAP-06 报告按最终存档 `w4-fork.json` 复测值更正（`atSeq:68`、源69/子70、`791244c9…`、子 `session-a4e4cba0…`），首次 `session-5ef7d2c9…` 仅叙述无独立档案不再混作 JSON 证据；任务末尾历史性“propose 不实现”说明更新为最终已完成/已清理状态；新增 [tarball-install-evidence.json](tarball-install-evidence.json) 结构化安装/卸载证据。
- 对账后 `openspec validate runtime-probe --strict --json` 通过（1 passed/0 issues），37/37 勾选；全证据目录与报告扫描无 `C:\Users`/`C:/Users`/原用户名/DESKTOP 标记；探针 profile 依赖/目录/根数据均无。仍保留的覆盖缺口为 CAP-10 live 异常/鉴权/重连、CAP-12 真实原生 Session 绑定、CAP-11 外部移除检测；均已在最终矩阵披露并保持 partial/NO-GO，不声称通过。

### 用户授权后续 P0 补测后的追加检查（2026-12-28 15:41 Asia/Shanghai，Host PID 39348/GUI 65441）

- 在探针保持已卸载/清理的状态下，对运行中的官方 Host 做只读实际匿名 HTTP 尝试，证据 [live-anonymous-http-check.json](live-anonymous-http-check.json)：未带 Desktop 会话凭据访问 `http://127.0.0.1:65441/`、`/api`、`/api/remotes` 均返回 **401 Unauthorized**；猜測路由 `/remote/runtimeProbe/report` 返回 **404 Not Found**（未进入任何探针 Remote 分发，因为探针未安装）。这补充了 live 匿名边界的一项直接证据，但不等于已授权会话下非法参数/不可用请求、断线->自动重连的完整 CAP-10 验证；CAP-10 仍 `partial`。
- 其余两项 P0 补测（CAP-12 真实历史版本+真实原生 Session 绑定升级；CAP-11 活跃 Session 安全删除/外部移除检测）需要修改/重建探针夹具并再次安装和真实冷重启；当前探针已卸载清理、三轮验证上限已用，未在本轮重新安装或改写工件，保持 partial/NO-GO，不声称关闭 WARNING。
