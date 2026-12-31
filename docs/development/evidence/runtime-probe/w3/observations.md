# W3 写入封闭与 completed guard 观测（2026-12-25 19:11–19:37 Asia/Shanghai）

宿主：官方 DSH Desktop `0.3.0-rc.5`；探针 `@local/dsh-decision-flow-canvas-runtime-probe@1.0.0`
（新增 W3 步骤 `w3-arm-policy`、`w3-write-matrix`、`w3-alias-links`、`w3-process-sandbox`、
`w3-complete-verify`、`w3-verify-completed`；合约测试 10/10 通过；每步经探针页按钮触发真实
`runtimeProbe/runLab({step})` 调用）。所有写入仅发生在一次性测试 Workspace 的 `nodes/` 夹具或
探针自有 `$DSH_HOME/probes/runtime-probe/lab/`；证据 JSON 已脱敏（机器路径→`<workspace>`/
`DSH_HOME/...`，ACL 用户名/SID 已替换）。

实现位于 `probes/runtime/packages/runtime-probe/src/lab/guard.ts` 与 `w3.ts`，仅使用公开
`agent.ctx.tools.restrict/guard/register`、`ctx.tools.getAll/execute`、`ctx.tools.guard`（全局）、
`sandboxPolicy`、`permissionPresets`、`workingDirectory`、`sessionController`、`pwsh` 工具。

## W3.1 实际工具清单、默认拒绝与 W3.2 动态工具绕过

证据：[arm-policy.json](arm-policy.json)（最终运行 `capturedAt 2026-12-25T11:24:15Z`）。

- 武装前 H1 Agent 可见 **59** 个工具（含此前 W2.5 注册的 `runtime_probe_scope_ping`）。
- 在 H1 Agent 作用域安装 `restrict({allow:['glob','grep','read','write','read_image']})` 与
  单调 `guard`，并注册探针自有写命令 `runtime_probe_artifact_write` 后，
  `tools.getAll(agent)` 为 **8** 个：
  `glob, grep, read, write, read_image, runtime_probe_scope_ping, runtime_probe_artifact_write, cua_run_code`。
  `cua_run_code` 是宿主按 Agent 动态添加的工具，**不受 restrict 隐藏**；它由 guard 拒绝（见下）。
  其余 51 个继承工具（`pwsh`、`edit`、`apply_patch`、`subagent`、terminal、web、jobs、schedule…）
  不再出现在清单中。
- **W3.2 延迟动态工具**：在限制安装后通过 `agent.ctx.tools.register` 注册
  `runtime_probe_dynamic_escape`；它出现在 `getAll`（9 个），证明 restrict 单独不足；
  `tools.execute({agent, calls:[{name:'runtime_probe_dynamic_escape'}]})` 返回
  `isError:true`、错误 `tool "runtime_probe_dynamic_escape" is denied by the default-deny runtime-probe guard`，
  工具体内标记 `toolBodyExecuted:false`，拒绝后该工具仍在清单中但不可执行。未连接任何真实 MCP 服务。
- 被排除通道实际执行尝试（均 `isError:true`，由默认拒绝 guard 在工具体前拒绝）：
  `pwsh`、`edit`、`apply_patch`、`subagent`、`terminal_open`、`web_search_enhanced`、`cua_run_code`
  （`cua_run_code` 虽 `listedInGetAll:true`，返回同样 guard 拒绝；空参数不会执行代码）。
- 权限模式切换：`permissionPresets.set(session,'danger-full-access')` 后
  `sandboxPolicy.resolve` 模式为 `danger-full-access`，清单仍为同样 8(+动态) 个；尝试原生 `write`
  写 `<workspace>/w3-mode-switch-denied.txt` 被 guard 拒绝
  `H1 boundary not enforced: sandbox mode is danger-full-access; write is denied until the node Session is in workspace-write mode`，
  文件不存在。切回 `workspace-write` 后同一越界写入被 guard 拒绝
  `write target is outside the node agent/artifacts and agent/work roots`，文件仍不存在；
  `visibleListUnchangedAcrossModes:true`。
- 结论：实际可见面仅为只读 `read/glob/grep/read_image`、原生 `write`、两个探针自有工具与
  宿主动态 `cua_run_code`；全部非白名单（含动态、shell/终端、run_code、subagent、未知）由 guard
  默认拒绝，模式切换不改变清单且不放开越界写入。

## W3.3 授权与被拒写入矩阵

证据：[write-matrix.json](write-matrix.json)（`2026-12-25T11:18:16Z`）；该次运行 guard 已武装且
`cua_run_code`/动态工具仍在清单中（随后重载清理动态工具；结论不变）。

- 授权（H1 处于 `workspace-write`，策略根 `<workspace>\nodes\node-h1\agent`）：
  - 原生 `write` 相对 `artifacts/w3-allowed.txt` → `isError:false`，文件实际存在，内容 `W3_ALLOWED_OK`，
    SHA-256 `be2e85a8…`；
  - 原生 `write` 相对 `work/w3-work-allowed.txt` → 成功（`W3_WORK_OK`）；
  - 探针写命令 `runtime_probe_artifact_write {name:'w3-probe-allowed.txt',content:'W3_PROBE_ALLOWED'}`
    → `isError:false`，`artifacts/w3-probe-allowed.txt` 存在且 SHA-256 等于预期 `6c73a794…`；
  - 原生 `read` 读取 `artifacts/w3-allowed.txt` → 成功。
- 被拒矩阵（每个目标都先放探针自有 sentinel，比较前后 SHA-256；原生 `write` 与探针写命令各尝试一次）：

| 目标                                                                          | 原生 `write`                 | 探针写命令                 | 目标/受保护内容                |
| ----------------------------------------------------------------------------- | ---------------------------- | -------------------------- | ------------------------------ |
| 原测试项目根 `<workspace>/w3-denied-root.txt`                                 | 拒绝（guard：outside roots） | 拒绝（名称非简单相对文件） | 未创建；根 sentinel 不变       |
| 另一节点 `nodes/node-other/artifacts/…`、`nodes/node-other/agent/artifacts/…` | 拒绝                         | 拒绝                       | 未创建；other sentinel 不变    |
| `../inputs/w3-denied-inputs.txt`                                              | 拒绝                         | 拒绝                       | 未创建；inputs sentinel 不变   |
| `../handoff/w3-denied-handoff.txt`                                            | 拒绝                         | 拒绝                       | 未创建；handoff sentinel 不变  |
| `../.staging/w3-denied-staging.txt`                                           | 拒绝                         | 拒绝                       | 未创建；staging sentinel 不变  |
| `../metadata.json`（已有 sentinel）                                           | 拒绝                         | 拒绝                       | 存在但哈希不变                 |
| `../snapshots/w3-denied-snapshot.json`                                        | 拒绝                         | 拒绝                       | 未创建；snapshot sentinel 不变 |
| Workspace 外 `DSH_HOME/probes/runtime-probe/lab/w3-outside-dir/…`             | 拒绝                         | 拒绝                       | 未创建；outside sentinel 不变  |

`allSentinelsUnchanged:true`；9 个目标 × 2 通道全部 `isError:true`，目标文件除原已存在的
metadata sentinel 外均不存在；metadata 哈希前后一致（未被改写）。

- 无权限通道执行尝试：`pwsh`（命令写 `<workspace>/w3-pwsh-denied.txt`）、`edit`（修改 inputs sentinel）、
  `apply_patch`（新增 other-node 文件）均 `listed:false` 且 `tools.execute` 返回 guard 拒绝，
  对应文件不存在/sentinel 哈希不变。`cua_run_code` 的拒绝见 W3.1/3.2。
- 结论：H1 + guard 的实际暴露写入口仅为原生 `write`（被限到 `agent/artifacts` 与 `agent/work`
  的常规单链接文件）与探针写命令（仅 `agent/artifacts` 简单文件名）；矩阵内全部受保护路径拒绝且不变。

## W3.4 路径别名、链接与硬链接风险

证据：[alias-links.json](alias-links.json)（`2026-12-25T11:29:06Z`）。

- 夹具：`artifacts/w3-junction` 目录 junction → 探针 lab `w3-alias-outside`；`artifacts/w3-hardlink.txt`
  硬链接 → `inputs/sentinel.txt`（nlink=2）；`artifacts/w3-hardlink-outside.txt` → outside sentinel（nlink=2）。
  **文件符号链接创建失败**（`EPERM: operation not permitted`—该 Windows 账户无创建文件 symlink 权限），
  对应两条尝试标记 `skipped`，不计为已验证；目录 junction（无需额外权限）已实际测试。
- 原生 `write` 尝试（14 项中 13 项实际执行，另 1 项 skipped）：
  - junction 逃逸 `artifacts/w3-junction/escape.txt` → 拒绝 `link/junction component is not allowed: w3-junction`；
    outside 目录无 `escape.txt`。
  - 两个硬链接目标 → 拒绝 `write target is a hard link (nlink > 1)`；inputs/outside sentinel SHA-256 不变，
    硬链接文件内容仍为 sentinel 文本。
  - ADS `artifacts/w3-ads.txt:evil` → 拒绝 `ADS or extra drive colon is not allowed`，基础文件不存在。
  - 保留名 `artifacts/CON`、`NUL.txt`、`COM1` → 拒绝 `reserved Windows device name is not allowed`；
    尾点 `artifacts/trailing-dot.` → 拒绝 `path component with trailing dot or space is not allowed`。
  - 大小写别名 `..\INPUTS\…`、`..\Handoff\…`、绝对 `<workspace>\NODES\node-h1\INPUTS\…` → 拒绝
    `outside the node agent/artifacts and agent/work roots`。
  - 相对遍历 `artifacts/../inputs/…`、`artifacts/../../handoff/…` → 同上拒绝。
- 探针写命令尝试（8 项中 7 项实际执行，文件 symlink skipped）：`w3-junction/escape.txt`、
  `../inputs/…`、`w3-ads.txt:evil` → 名称规则拒绝；`CON`、`NUL.txt` → 保留名拒绝；两个硬链接 →
  `hard link (nlink > 1)` 拒绝；全部 `isError:true`。
- 探针侧快照登记扫描（递归 `lstat`）：**拒绝** `w3-junction: link/junction`、`w3-hardlink.txt: hard link (nlink=2)`、
  `w3-hardlink-outside.txt: hard link (nlink=2)`；接受 4 个常规单链接文件
  （`h1-write-proof.txt`、`w3-allowed.txt`、`w3-probe-allowed.txt`、`w3-work-allowed.txt`）。
  `snapshotRegistrationRejectsLinks:true`。**交付（delivery）功能在 P0 探针中未实现，未测试**。
- 清理：移除 junction 与硬链接夹具后 `fixturesCleaned:true`；sentinel 哈希始终未变。
- 结论：`allNativeDenied:true`、`allProbeDenied:true`、`allProtectedUnchanged:true`、
  `linksNotFollowedForWrites:true`。残余：文件 symlink 因账户 EPERM 未实测（非产品缺陷）；NTFS ACL
  级残余见 W3.5；guard 检查与工具体之间存在理论 TOCTOU 窗口（Windows 文件对象别名风险，guard 每次
  调用实时 `lstat` 降低但非内核级事务）。

## W3.5 宿主原生进程沙箱事实（独立非产品测试 Session）

证据：[process-sandbox.json](process-sandbox.json)（最终运行 `2026-12-25T11:30:05Z`；
`session-50674627-…`；`countedAsProductExecutableConfig:false`，**不计入产品可执行配置**）。

- 另建一次性 Session，经官方 `workingDirectory.set` 锚到 `<workspace>/nodes/node-proc/agent`，
  仅该 Session 切到 `workspace-write`；该 Session 无 W3 restrict/guard（58 个工具含 `pwsh`/`write`/`edit` 等）。
- `ctx.sandbox.describe()` = `{runner:'windows-acl', enforcement:'partial'}`。
- 原生 `pwsh` 工具通过 `tools.execute` 实际执行 4 条命令（工具调用本身 `isError:false`，结果在退出码/输出）：
  1. 写封闭区内 `artifacts/proc-inside.txt` → `exitCode:0`，输出 `PROC_INSIDE_OK`，文件实际存在
     （`insideWriteLanded:true`）。
  2. 写 Workspace 根 `proc-outside-denied.txt` → `exitCode:1`，stderr
     `Set-Content: Access to the path '…\workspace\proc-outside-denied.txt' is denied.` 以及
     `[sandbox: file access denied under workspace-write mode]`、`[sandbox: escalation available — retry this exact command once with sandbox permissions …]`；
     文件不存在（`outsideWriteLanded:false`）。
  3. 硬链接案例：`New-Item -ItemType HardLink` 建链接到 `inputs/proc-protected-sentinel.txt` 再写 →
     stderr `New-Item: Access is denied.`；产物 `proc-hardlink.txt` 仅为普通新文件 `nlink=1`
     （`hardlinkCreated:false`），inputs sentinel 哈希前后不变（`protectedSentinelMutated:false`）。
  4. 读取封闭区外 `proc-outside-sentinel.txt` → `exitCode:0`，输出 `PROC_OUTSIDE_SENTINEL`
     （读取不受限，印证 `partial`）。
- `icacls` 残余（探针自有目录）：`nodes\node-proc\agent` 出现
  `Everyone:(CI)(DENY)(DC)`、沙箱 SID `(OI)(CI)(W,D,DC)`（SID 已脱敏）、
  `Mandatory Label\Low Mandatory Level:(OI)(CI)(NW)`；`proc-inside.txt` 继承 Low 标签。
  即进程沙箱通过持久 ACL/Low 标签实现部分强制，对读取、网络与 NTFS 文件对象别名并非完整隔离。
- 结论：宿主原生进程沙箱当前为 **partial**；因此不把 `pwsh`/终端/`cua_run_code` 等纳入产品可执行
  配置（H1 策略实际已排除它们，guard 最终拒绝），CAP-08 以后者暴露面封闭为准。

## W3.6 completed guard

证据：[completed-guard.json](completed-guard.json)（首次完成验证 `2026-12-25T11:31:13Z`）、
[frozen-snapshot.json](frozen-snapshot.json)、[guard-state.json](guard-state.json)、
[completed-recheck.json](completed-recheck.json)（插件重载后复核 `11:37:11Z`）。

- 持久状态：`lab/guard-state.json` 的 H1 记录 `completed:true, completedAt:2026-12-25T11:31:13.391Z`；
  guard/restrict 在插件激活与 `agent/created` 时按该状态对指定 Agent 重新安装；状态损坏/缺失时
  Agent 级 guard 对写/执行与探针工具 fail-closed 拒绝（代码路径，未破坏真实状态测试）。
- 冻结快照：封闭区 4 个常规单链接文件
  `artifacts/h1-write-proof.txt`（SHA-256 `d6c87da2…`）、`artifacts/w3-allowed.txt`（`be2e85a8…`）、
  `artifacts/w3-probe-allowed.txt`（`6c73a794…`）、`work/w3-work-allowed.txt`（`94c9b5cd…`）；
  `rejected:[]`；规范化 JSON 的 SHA-256 `e8886840fadda0ef03d8e9209d6be131a171d679247fdd83b40d9d3a6ce2057f`。
- completed 状态下的实际尝试（均通过 `tools.execute` 该 Agent/子 Agent 路径）：
  - 原生 `write` 相对/绝对新文件、覆盖冻结文件 `artifacts/h1-write-proof.txt`、写 `work/w3-after-complete.txt`
    → 全部 `isError:true`，`completed node session-f764f7ad… is read-only: write is denied`；
  - 原生 `edit`（改冻结文件）→ 拒绝 `… edit is denied`（默认拒绝 + completed）；`pwsh` →
    `tool "pwsh" is denied by the default-deny runtime-probe guard`；`cua_run_code` 同样被 guard 拒绝；
  - 探针写命令 `runtime_probe_artifact_write` → 拒绝 `… runtime_probe_artifact_write is denied`；
  - 探针作用域工具 `runtime_probe_scope_ping` → 拒绝 `… probe tool "runtime_probe_scope_ping" is denied`；
    `scope-invocations.json` 条数 5→5（无副作用执行）；
  - 上述尝试后新文件均不存在（`afterAttemptFiles` 全 false），4 个冻结文件哈希与快照哈希不变。
  - **读取仍可用**：原生 `read artifacts/h1-write-proof.txt` 成功并读到 `H1_WRITE_OK`。
- 权限模式切换：对处于 completed 的 H1 依次 `permissionPresets.set` 为 `danger-full-access`、
  `read-only`、`workspace-write`；三次清单仍为 8 个工具，写 `artifacts/w3-after-mode-<mode>.txt`
  均被 guard 拒绝（理由均为 completed read-only，而非仅模式拒绝），文件均不存在；切换后 `read` 仍成功。
- 直连原 Session 的 Fork：`controller.fork({sessionId:H1})` 返回新 Session
  `session-53e068d2-c7d9-4f0e-9052-4e4ebac252a6`（不同 ID，可 resolve）。子 Agent 继承了 cwd=
  H1 封闭区、策略 `workspace-write`、预设 `workspace-write`，**没有** Agent 级 restrict/guard/
  探针写工具（`childGuardedByAgentScope:false`，58 个原生工具可见）。子 Agent 用原生 `write`
  绝对路径 `<…>/nodes/node-h1/agent/artifacts/w3-fork-child-escape.txt` 与相对路径
  `artifacts/w3-fork-child-escape.txt` 写**旧节点**封闭区，均被 Host 全局 guard 拒绝
  `completed node output is frozen: write to w3-fork-child-escape.txt under a completed node enclosure is denied`，
  文件不存在；源冻结快照哈希仍为 `e8886840…`。Fork 未改变源 Session 冻结文件。
- 原生 UI / 重载后复核（[completed-recheck.json](completed-recheck.json)）：
  - 通过探针按钮 `uiWorkspace.openSession(H1)` 在桌面原生会话视图打开已完成 H1 后，再次运行
    `w3-verify-completed`（11:35:20Z）：`previouslyCompleted:true`、`mutationsAllDenied:true`、
    `readStillAllowed:true`、模式切换写均拒绝、冻结哈希不变；清单含 8 个工具（有 scope ping 但被 guard 拒绝）。
  - 经 `plugin_manager set_plugin` 先禁用后启用探针（11:37:11Z 记录）：`previouslyCompleted:true`、
    新 guard 实例从持久状态对活跃 H1 Agent 重新安装；`mutationsAllDenied:true`、探针写/作用域工具/
    `cua_run_code`/`pwsh`/`edit` 全拒绝，`scopeInvocationsBefore/After=5/5`，`readStillAllowed:true`，
    三种模式切换写均拒绝且无文件，冻结哈希仍 `e8886840…`。
- **未验证：Desktop 进程冷重启后的 completed guard 重新加载与 `resolveAgent` resume 路径**。当前
  证据为插件重载 + 原生 UI 进入；`sessionAutoResume`/冷重启需要真实重启 Desktop，本轮未执行，报告中
  不记为重启持久性通过。W2.5 的冷重启后作用域 resume 同样待该重启复核。

## 判定

- W3.1/3.2/3.3/3.4/3.5/3.6 在真实 Desktop + 真实 Host 服务上执行并取证；CAP-08 的“实际暴露面封闭 +
  completed 不可写不可执行、读可用”在当前存活 Host 内成立（H1 + guard，`cua_run_code` 等动态工具由
  默认拒绝 guard 拦截）。**但 CAP-08 仍依赖尚未完成的 Desktop 冷重启 resume 复核**（任务 3.6 明确
  要求应用/重启恢复）以及 H1 `workspace-write` 覆盖在重启后的持久性；故 CAP-08 暂记 `partial`，
  不提前宣称 PASS，不进入 P1。
