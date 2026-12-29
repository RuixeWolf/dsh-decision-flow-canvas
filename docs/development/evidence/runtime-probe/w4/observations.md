# W4 持久决策等待、Fork 一致性与内嵌（2026-12-26 14:31–14:33 Asia/Shanghai，进行中）

探针 `@local/dsh-decision-flow-canvas-runtime-probe@1.0.1`（新增 `src/lab/w4.ts`；因 Host gateway 只接受
启动时存在的 `runLab` 字面量，W4 由既有字面量 `w3-process-sandbox` 承载，UI 按钮已改标为 W4；原始 W3.5
证据已保存于 `w3/process-sandbox.json` 不受影响）。Host PID `9936`，GUI `127.0.0.1:7862`。

## W4.1 持久等待与决策工具（完成）

证据：[state-prepared.json](state-prepared.json)、[decisions-prepared.json](decisions-prepared.json)。

- `prepare` 经官方 `sessionController.create({workspaceId})` 新建一次性探针 Session
  `session-8bbbed42-726e-4db6-86de-cca4270ac069`，`resolveAgent` 取得活跃 Agent，并在**该 Agent 作用域**
  注册探针工具 `runtime_probe_decide`（闭合输入 `requestId`；输出闭合）。
- 工具工具体顺序：校验 `requestId` 模式 → 读取 `lab/w4-decisions.json` → 追加 `status:'open'` 批次
  `w4-batch-1`（含 `sessionId`、`resumeKey:'resume-key-w4-batch-1'`、
  `resumeRequestId:'w4-resume-req-w4-batch-1'`、`resumeSent:false`）→ 临时文件 + `renameSync` 原子写入 →
  调用 `exec.concludeTurn()` → 返回 `{status:'waiting',batchId,resumeKey,concludeRequested:true}`。
- 真实模型提示：`Call the runtime_probe_decide tool with requestId "w4-batch-1"…`，`accepted:true`，
  `wait` 返回 `idle`、`runningAfter:false`，新事件 18 条：`turn/start#4`、`user/message#8..11`、
  `request/header#12`、`assistant/message#16`、`tool/call#17`（`runtime_probe_decide {"requestId":"w4-batch-1"}`）、
  `tool/result#18`（`isError:false`，`dataKeys:["turn","step","message"]`，内容
  `decision batch w4-batch-1 is waiting; resumeKey=resume-key-w4-batch-1`）、`step/end#19`、
  `turn/end#20 [completed]`。工具结果后无额外工具调用，`concludedTurn:true`。
- 工具返回后 `lab/w4-decisions.json` 记录 `status:'open'`、`resumeSent:false`、`resumeConfirmed:false`
  （`openBatchPersisted:true`）；`eventCountAtPrepare:21`。
- **待 Desktop 冷重启后验证**：批次仍开放、无自动回答/自动继续；显式完整提交只恢复一次、重复/并发至多
  一次有效继续、不完整/已取消不成功、提交后重启等（W4.2）；结果未知对账（W4.3）。

## W4.4 静默切点原生 Fork 一致性（完成，仅静默边界）

证据：[fork-consistency.json](fork-consistency.json)（`session-920b39e6…`，`consistent:true`；与
`state-prepared.json` 的 `forkConsistency` 相同）；首次误用 `ownEvents()` 的校准记录单独保留在
[fork-consistency-first-ownEvents.json](fork-consistency-first-ownEvents.json)，不计为产品失败。

- 源：已完成并冻结的 H1 `session-f764f7ad-1886-4bda-bbfa-c6dbdd0fa764`，Agent 完全 idle（无进行中
  turn）；`ownEvents()` 共 144 条，取最大事件 seq `atSeq:143` 作为**包含式**已提交切点（其最后事件为
  已完成的 turn/end；后续权限模式事件/CAS 属该日志尾部）。
- `sessionController.fork({sessionId:H1, atSeq:143})` → 新 Session
  `session-920b39e6-ec0c-4ade-a72b-18cd2499cea7`（与源不同，`resolveAgent` 可打开）。
- 以 `child.session.snapshotEvents()` 读取完整子日志：`childEventCount:145`，其中 seq≤143 的继承前缀
  144 条（`childCopiedPrefixCount:144`），另有 1 条 `session/end-seed`。对 seq/type/time/data 规范化后
  SHA-256：源前缀 `d789abaa…` 与子前缀一致（`prefixMatches:true`）；源 fork 前后同前缀哈希不变
  （`sourceEventsUnchangedAfterFork:true`），源事件数仍 144。
- 探针快照：`w3-frozen-snapshot.json` 记录的冻结哈希 `e8886840…` 与当前 4 个文件哈希一致
  （`snapshotFilesMatchSnapshotRecord:true`），fork 后仍一致（`snapshotFilesUnchangedAfterFork:true`）。
- `consistent:true`（静默、已提交边界、包含式前缀、源不变、快照文件匹配）。**CAP-06 = yes（仅静默已完成
  边界；不声称任意消息/运行中切点）**。校准：第一次测量误用 `child.ownEvents()`（仅子自身新增段）得到
  `childEventCount:1`/`prefixMatches:false`；改为 `snapshotEvents()` 读取继承前缀后复测通过，首次错误
  记录保留在 `fork-consistency-first-ownEvents.json` 供审计，不计为产品失败。

## W4.2 重启后等待、提交与单次恢复（核心路径通过；取消与提交后重启未覆盖）

真实 Desktop 重启后（新 GUI `127.0.0.1:57044`，新 Host PID `17924`；探针 v2.0.0 已加载），点击同一 W4
按钮触发 `postRestart`。证据：[state-verified.json](state-verified.json)（工具输出已脱敏）、
[decisions-completed.json](decisions-completed.json)。

- 冷 resume：`resolveAgent` 成功恢复 `session-8bbbed42…`；提交前 `lab/w4-decisions.json` 仍为
  `status:'open'`、`resumeSent:false`、`resumeConfirmed:false`。`eventCountBeforeSubmit:22` 比准备时
  多 1 条，为 resume 追加的内部 `session/end-seed`（没有新的 turn/user/assistant 事件；首个新事件是
  提交产生的 `agent/inbox/spliced#22`），未发生自动回答或自动继续。
- 不完整提交：`submitBatch('incomplete')` → `{accepted:false, reason:'incomplete-submission'}`，批次仍
  `open`，未发送任何提示。
- 并发/重复完整提交：`Promise.all([submit(approve), submit(approve)])`，同步原子状态转换 open→submitted
  在任何 await 之前；结果 `first:{accepted:true,sent:true,promptAccepted:true,resumeRequestId:'w4-resume-req-w4-batch-1'}`、
  `second:{accepted:false,reason:'not-open:submitted',resumeSent:false}`，`exactlyOneSent:true`。
- 单次有效继续：恢复后 `wait` 返回 `idle`、`runningAfter:false`；新事件从 `turn/start#23` 到
  `turn/end#51 [completed]` 恰有 **1 个 turn/start、1 个 completed turn/end**，最终助手文本
  `W4_RESUMED_OK`（`resumedExactlyOnce:true`）。该 continuation 使用 requestId
  `w4-resume-req-w4-batch-1`，提交后状态 `completed`、`answer:'approve'`、`resumeSent:true`、
  `resumeConfirmed:true`。
- 晚到重复提交（已完成后再 submit）→ `{accepted:false, reason:'not-open:submitted', resumeSent:false}`，无新提示。
- **异常/限界（如实记录）**：W4 测试 Session 是独立一次性探针 Session（未套用 H1 的 restrict/guard），
  其恢复提示后模型自行调用了 2 次宿主 `cua_run_code`（只读 `getCapabilities()`/`listApps()`）后才回复
  `W4_RESUMED_OK`；这两次调用是恢复轮的一部分（在同一 turn/step 内），未修改桌面或文件。证据已删除
  这些工具输出的内容（其中含本机应用清单），只保留 `isError:false`。这说明未受限测试 Session 的工具
  面不可作为产品配置，产品节点必须套用 W3 guard（已验证）。
- **提交后再次冷重启（2026-12-26 15:01–15:02Z，新 GUI `127.0.0.1:5852`）**：新 Host 进程中再次点击
  W4 按钮，`runW4Lab` 读取持久 `phase:'done'` 直接返回既有结果，不发送任何提示。核对前后：
  `w4-decisions.json` SHA-256 均 `cee3b9fa…`、`w4-state.json` SHA-256 均 `2fe23164…`、两文件与 W4 Session
  日志最后修改时间仍为 `2026-12-26 14:54:54`；批次仍 `completed`、`updatedAt 06:54:54Z`，无重复恢复、
  无新事件。
- **已取消批次（2026-12-26 07:05:40Z，Host 重载 v2.0.0 探针后；[cancel-case.json](cancel-case.json)、
  [decisions-final.json](decisions-final.json)）**：在同一 W4 Session 重新注册 `runtime_probe_decide`，
  真实模型提示调用 `runtime_probe_decide {"requestId":"w4-batch-cancel"}`；`promptAccepted:true`、
  `wait idle`、`toolCalled:true`、`tool/result` 成功 `decision batch w4-batch-cancel is waiting`、16 条新事件、
  `turn/end completed`，批次状态 `open`。随后持久状态原子转为 `status:'cancelled'`（`updatedAt 07:05:44.987Z`），
  再以完整答案 `approve` 提交：`{accepted:false, reason:'not-open:cancelled', resumeSent:false}`；提交前后
  Session 事件数 69→69、无恢复提示、批次 `resumeSent:false`、`resumeConfirmed:false`（`noResumeAfterCancel:true`）。
- **W4.2 完成（全部用例通过）**：等待跨首次重启仍开放且无自动回答/继续；不完整提交被拒；并发/重复提交
  仅一次发送；恢复轮恰 1 个 turn/start 与 completed turn/end 且回复 W4_RESUMED_OK；完成后重复提交不再
  发送；提交后再次冷重启不重复恢复；已取消批次提交被拒且不产生恢复/新事件。

## W4.3 结果未知对账：故障已注入，等待下一次 Desktop 重启后核对

证据：[reconcile-prepared.json](reconcile-prepared.json)、[decisions-final.json](decisions-final.json)（Host PID `8492`，
`capturedAt 2026-12-26T07:10:57Z`）。

- `prepare`：同一 W4 Session 复用已注册的 `runtime_probe_decide`（首次重试因重复注册工具失败，已改为已存在则复用），
  真实模型提示调用 `requestId:"w4-batch-reconcile"` → `promptAccepted:true`、`wait idle`、`toolCalled:true`、
  `turn/end completed`、`eventsAtIntent:81`，批次初始 `open`。
- 受控故障注入：在批次持久开放后，把持久状态转为 `status:'resuming'`、`resumeSent:true`、
  `resumeConfirmed:false`、`updatedAt 07:11:00.921Z`（`resumeRequestId:'w4-resume-req-w4-batch-reconcile'`），
  **故意不调用**原生 `sessionController.prompt`（`faultInjected:'skipped-native-prompt-after-durable-intent'`），
  模拟“持久意图已写入、发送结果未知/发送前中断”。`phase:'prepared-awaiting-restart'`。
- 设计为重启后 `postRestart`（由同一 W4 按钮在新 Host PID 触发）只读检查该 Session 原生历史是否含唯一标记
  `w4-resume-req-w4-batch-reconcile` / 恢复提示文本：不调用任何发送 API、不新建 Session；若找不到标记则把批次
  保留为 `awaiting-user-confirmation`（`resumeConfirmed:false`），若找到则记 `completed`。当前尚未执行重启后检查，
  **W4.3 未打勾**。

## W4.5 内嵌与原生跳转（部分）

- 原生跳转已在 W2.2 实测：`uiWorkspace.openSession(H1)` 打开同一 Session、真实历史与权限模式（见
  `w2/native-jump-h1.png`）。本阶段未发现/未验证可将同一原生 Session 嵌入插件页面并同步历史/流式/
  权限状态的公开组件或服务；未用自绘聊天或内部 DOM 替代。CAP-07 仍 `partial`；W4.5/W4.6 待补充评估与报告。

## 尚未执行

W4.2（重启后等待/单次恢复，已准备好 `w4-batch-1` 等待下一次 Desktop 重启后由同一 W4 按钮执行
`postRestart`）、W4.3（故障注入后的对账）、W4.6 报告收尾；W5.4–W5.7、W6 全部。
