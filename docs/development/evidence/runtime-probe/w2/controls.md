# W2.2 会话控制：冷 resume、事件流、取消与取消后继续（完成）

日期：2026-12-25 18:32（Asia/Shanghai）。宿主：官方 DSH Desktop `0.3.0-rc.5`。
探针：`@local/dsh-decision-flow-canvas-runtime-probe@1.0.0`（本轮新增闭合输入 `runLab({step})`，步骤
`w2-session-controls`；合约测试 10/10 通过，经 `plugin_manager set_plugin` 重载）。
原始脱敏结果：[session-controls.json](session-controls.json)。

## 复现

1. 在 `probes/runtime` 执行 `npm run build && npm test`。
2. 在真实 Desktop 经官方插件管理入口重载探针（本轮为 `plugin_manager` `set_plugin`
   `include:runtime-probe`：先 `enabled:false` 再 `enabled:true`，两次均 `application: applied`）。
3. 打开侧栏 `Runtime probe` → 滚动到 `Probe lab steps` → 点击
   `W2.2: event stream / cancel / post-cancel prompt`。对应 Remote `runtimeProbe/runLab({step:'w2-session-controls'})`。
4. 结果写入探针自有 `$DSH_HOME/probes/runtime-probe/lab/w2-session-control.json`（evidence 为脱敏副本）。

步骤只从探针夹具状态读取 Session ID，不接受路径、命令或任意 Session ID。

## 观察结果（最终一次干净运行）

目标 Session：`session-8415ae45-54f5-4909-a7ed-52141ed46955`（一次性测试 Workspace 内的第二个原生
Session；`workspaceMember: true`；此前默认权限投影为 `danger-full-access`，仅记录，不作安全证据）。

| 项目            | 观察                                                                                                                                                                                                                                                                                                                                             |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 提示前冷 resume | `resolveAgent` 返回存活 Agent（`resumedBeforePrompt: true`），此前同一 Session 已在 Desktop 重启后被冷 resume 验证（[h1-verify.json](h1-verify.json)）                                                                                                                                                                                           |
| 提示前事件页    | `sessionController.events` 返回 91 条事件、`cursor: 90`（页面含此前校准轮次的合成历史）                                                                                                                                                                                                                                                          |
| 事件流订阅      | `sessionController.observeEvent({address:{kind:'session',sessionId}},…)` 返回 `ready`；取消前后收到 9 帧：`agent/inbox/spliced#91`、`turn/start#92`、`agent/inbox/spliced#93`、`step/start#94`、`user/message#95`、`session/title-llm-request#96`、`assistant/attempt#97`、`step/end#98`、`turn/end#99`（`reason.kind = aborted`）；无订阅错误   |
| 长提示准入      | requestId `w2c-20261225103241602`，`prompt({mode:'queue'})` 返回 `accepted: true`；轮询在 318 ms 后观察到 `user/message#95` 已提交（`promptAdmittedBeforeCancel: true`）                                                                                                                                                                         |
| 取消            | 准入后 100 ms 调用 `sessionController.cancel({sessionId})` → `accepted: true`；`wait` 在 6 ms 后返回 `reason: idle`、`running: false`、`cursor: 99`、`queueLength: 0`                                                                                                                                                                            |
| 取消轮事件      | `step/start#94`、`user/message#95`、`session/title-llm-request#96`、`assistant/attempt#97`、`step/end#98`、`turn/end#99`；`turn/end` 原因为 `aborted`；**没有** `assistant/message` 提交，取消轮 assistant 文本为空；队列清空，没有残留提示继续运行                                                                                              |
| 取消后继续提示  | requestId `w2r-20261225103242112` → `accepted: true`；`wait` 返回 `idle`；新增事件 `agent/inbox/spliced#100`、`turn/start#101`、`agent/inbox/spliced#102`、`step/start#103`、`user/message#104`、`session/title-llm-request#105`、`session/title#106`、`assistant/message#107`（文本 `PROBE_OK`）、`step/end#108`、`turn/end#109`（`completed`） |
| 最终状态        | `stateAfter = {cursor:109, active:true, running:false, queue:[], pendingInput:[]}`                                                                                                                                                                                                                                                               |

## 结论与限制

- **W2.2 完成（CAP-03 的导航之外部分）**：同一个原生 Session 在冷恢复后可以继续读取事件、
  订阅实时事件、接受提示、被取消并再次接受提示；取消实际中止了已准入的模型轮次，
  `turn/end` 记录为 `aborted` 且未提交完整助手回复，队列清空。
- 校准记录：最初的取消实现只在 `state.running` 为真时立即取消，结果命中了提示准入前的
  空轮（`turn/end aborted` 但队列仍保留长提示，长提示随后作为下一轮完整运行）。该
  结果**没有**计为取消通过；探针改为在观察到本提示的 `user/message` 已准入后再取消，
  上表为修正后的干净运行。早期校准轮次保留在探针 Session 历史与 `session-controls.json`
  的 `eventsAfterCancel.userMessageTexts` 中。
- 仅验证 `mode:'queue'` 的合成提示；`steer`、队列编辑/移除未测；超时用例（模型长时间
  无响应）未专门验证。
- `observeEvent` 只做了 Host 直调订阅验证；客户端重连后的流恢复未测。
