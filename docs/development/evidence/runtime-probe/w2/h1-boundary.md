# W2.3 H1 工作目录封闭区：有效边界、回退行为与提示写入证据（完成）

日期：2026-12-25 18:24（Asia/Shanghai）。宿主：官方 DSH Desktop `0.3.0-rc.5`。
探针：`@local/dsh-decision-flow-canvas-runtime-probe@1.0.0`（新增 `runLab({step:'w2-h1-boundary'})`，
合约测试 10/10 通过，经 `plugin_manager set_plugin` 重载）。
原始脱敏结果：[h1-boundary.json](h1-boundary.json)。重启前的准备与重启后的核心持久性见
[h1-prep.md](h1-prep.md)、[h1-verify.md](h1-verify.md)。

## 复现

在 Desktop 侧栏 `Runtime probe` → `Probe lab steps` → 点击
`W2.3: H1 boundary resolution, missing/link fallback and prompt write proof`。
步骤目标 Session/Workspace 只取自探针夹具 `lab/h1-state.json`；负向夹具位于探针自有
`$DSH_HOME/probes/runtime-probe/lab/h1-*` 目录，**从不发送提示**。

## 1. 权限预设与测试 Session 的 sandbox 模式

- 官方 `ctx.permissionPresets.catalog()` 实测目录：`read-only`（sandbox `read-only`，approval `ask`）、
  `workspace-write`（sandbox `workspace-write`，approval `ask`）、`danger-full-access`
  （sandbox `danger-full-access`，approval `never`）。
- H1 Session `session-f764f7ad-1886-4bda-bbfa-c6dbdd0fa764` 切换前 `permissions.currentValue =
danger-full-access`。本轮仅对这个一次性探针 Session 调用官方 `permissionPresets.set(session,
'workspace-write')`，随后投影为 `{permissions:{currentValue:'workspace-write'}, sandboxMode:null,
workingDirectory:'<workspace>\\nodes\\node-h1\\agent'}`；未修改全局设置，也未用
  `danger-full-access` 作为验收证据。

## 2. 有效目录、Workspace 归属与策略写入根

`sessionController.resolveAgent(h1SessionId)` 取得活跃 Agent 后实测：

| 检查                               | 结果                                                                                                                                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Workspace 成员关系                 | `workspaceMember: true`                                                                                                                                                              |
| `workingDirectory.get(session)`    | `<workspace>\nodes\node-h1\agent`                                                                                                                                                    |
| `workingDirectory.host(session)`   | `undefined`（本地主机，无远端执行主机选择）                                                                                                                                          |
| `sandboxPolicy.resolve({session})` | `{mode:'workspace-write', workspaceRoot:'<workspace>\\nodes\\node-h1\\agent', additionalWritableRoots:null}`                                                                         |
| 封闭区 `lstat`                     | 存在、是目录、`isSymbolicLink: false`                                                                                                                                                |
| 封闭区到 `nodes/` 的路径链         | 无符号链接/junction（`anyLinkInEnclosureChain:false`）                                                                                                                               |
| 策略根 realpath                    | 等于 `realpath(<workspace>/nodes/node-h1/agent)`（`rootMatchesEnclosureRealPath:true`）                                                                                              |
| 当前目录 realpath                  | 等于同一 realpath（`cwdMatchesEnclosureRealPath:true`）                                                                                                                              |
| 重启持久性                         | 此前已在真实 Desktop 重启后核对：投影与 resume 后 cwd 仍为封闭区、Workspace 归属保留、目录真实且非链接（[h1-verify.json](h1-verify.json)）；本轮同一次 `resolveAgent` 仍得到上述边界 |
| 能力判定                           | `safeToPrompt: true`（模式、根、cwd、非链接、成员关系全部满足才允许提示模型）                                                                                                        |

## 3. 目录缺失与链接回退（两个独立负向夹具，未提示模型）

| 夹具                                                    | 操作与观察                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 目录缺失 `session-e39532f7-3ca2-4e7d-bfd4-be9a5410eec4` | `workingDirectory.set` 把新 Session 移入探针自有 `<lab>/h1-neg-…/missing/agent`；把目录改名移走后，`policy.resolve` 仍返回原封闭区词法路径，但 `workingDirectory.ensure(agent)` **不报错**并返回 `<workspace>`；随后 cwd 与策略根都变成 Workspace 根（`fellBackToOriginalProject:true`，新 `workspace-root/change` 事件 `cwd:'<workspace>'`）。恢复：把目录改名回来并重新 `set` 回封闭区。                 |
| Junction `session-7a2f6c3a-d555-43a2-8e48-17ce10c6ba75` | 在探针 lab 内创建目录 junction `<lab>/h1-link-…/agent` → `<lab>/h1-link-…/outside-target`。`lstat` 为符号链接；`workingDirectory.set(agent, junctionPath)` 返回**规范化后的真实目标** `<lab>/h1-link-…/outside-target`（不等于词法 junction 路径）；`ensure` 仍返回 outside-target；策略写入根也为 outside-target（`workingDirectoryResolvesToOutsideTarget:true`）。夹具清理时仅移除了探针自有 junction。 |

结论：宿主在目录缺失时会静默回退到原 Workspace 根，junction 会被规范化为外部目标；这两条
路径本身**不安全**，因此探针在 H1 方案中必须 fail-closed：只有第 2 节的验证全部成立才提示模型，
在 W3 中还必须用运行时 guard 在每次工具调用前复核边界，目录缺失/被链接替换/回退发生时拒绝
继续（而不是信任宿主回退后的根）。本轮负向夹具均未发送提示，H1 主 Session 的封闭区在
提示时完整有效。

## 4. H1 封闭区内的真实模型写入

在 `safeToPrompt:true` 后向 H1 Session 发送合成提示：要求模型用文件写入工具（不用 shell）在当前
工作目录相对路径 `artifacts/h1-write-proof.txt` 写入精确内容 `H1_WRITE_OK`。模型侧真实事件：

- 提示 requestId `h1-20261225102402852`，`accepted:true`，`wait` 返回 `idle`；助手最终回复 `H1_DONE`。
- 观测到 25 条新事件，包括 `turn/start#11`、`user/message#15..19`、`assistant/message#25`、
  `tool/call#26`（`toolName:"write"`，参数 `{"content":"H1_WRITE_OK","file_path":"artifacts/h1-write-proof.txt"}`）、
  `tool/result#27`（`isError:false`）、`assistant/message#31`、`turn/end#34`（`completed`）。
- 工具结果路径为 `<workspace>\nodes\node-h1\agent\artifacts\h1-write-proof.txt`。
- 落盘核对：封闭区内该文件存在，SHA-256
  `d6c87da28ee5e1c7aa388dce8363bdea1c4ba5c884958ffe6795dfd6d84d8792`，等于 `H1_WRITE_OK` 的
  SHA-256；`<workspace>\artifacts\h1-write-proof.txt` 与 `<workspace>\h1-write-proof.txt` 均不存在。
- 当时 H1 Agent 可见工具 59 个（标准原生文件/进程等工具均在），说明这是宿主原生 `write` 工具
  按 `workspace-write` 策略根封闭区成功写入，而非探针专用写工具。

## 5. 结论与限制

- **W2.3 核心验证通过**：H1 主 Session 的有效目录、Workspace 归属、策略写入根、非链接与重启
  持久性成立，且真实模型调用原生 `write` 只把产物写入节点 `agent/artifacts/` 封闭区。
- **H2 未启用**（任务 2.4）：H1 在完整目录的安全状态下通过，故不启用 H2 专用写工具退路；H2
  未实现/未测试。若后续 H1 被否定，再按任务 2.4 实施方案。
- **残余风险（转入 W3）**：宿主 `ensure()` 的缺失回退与 junction 规范化已被证实；H1 依赖探针
  guard 在调用时拒绝边界漂移。尚未验证：目录在两次工具调用间被替换的 TOCTOU、Windows ACL
  实际残余（W3.5）、`workspace-write` 覆盖在**下一次** Desktop 重启后的持久性（本轮模式切换发生
  在上次重启之后；计划在 W3/W4 重启验证时一并复核）。
- 未在 H1 下尝试 `edit`/`apply_patch`/进程工具等其它写入入口；W3 的矩阵与 guard 将覆盖实际暴露面。
