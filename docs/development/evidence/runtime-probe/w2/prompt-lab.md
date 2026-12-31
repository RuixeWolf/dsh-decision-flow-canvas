# W2.1 默认权限记录与 W2.2 合成提示/等待实验（部分完成）

日期：2026-12-25（Asia/Shanghai）
探针：`@local/dsh-decision-flow-canvas-runtime-probe@1.0.0`（新增 `runPromptLab`
Remote 方法，`npm test` 10/10 通过，经 `set_plugin enabled:true` 重载）。
操作：Computer Use 在 Desktop 探针页点击 `Send synthetic prompt to both Sessions and wait`。
完整原始结构化结果见 [prompt-lab-result.json](prompt-lab-result.json)。

## 做法（仅公开 Host 服务）

对一次性 Workspace 中的两个测试 Session，依次调用官方 `sessionController`：
`projections({sessionId})` 读取投影；`state({sessionId})` 读取调用前状态；
`prompt({requestId, sessionId, mode:'queue', content:[{type:'text', text:'Synthetic P0 runtime probe check. Reply with exactly PROBE_OK and do not call any tools.'}]})`；
`wait({sessionId, timeoutMs:90000, maxMessages:40})` 等待 idle/input-required/timeout。
结果写入探针自有 `lab/w2-prompt-lab.json` 并由 UI 显示。

## 结果（两次 Session 均相同的关键字段）

| 字段                                       | session-8415ae45-54f5-4909-a7ed-52141ed46955                              | session-e5b56305-9ea8-48cb-948d-1a2632237851 |
| ------------------------------------------ | ------------------------------------------------------------------------- | -------------------------------------------- |
| projection 中的 `permissions.currentValue` | `danger-full-access`                                                      | `danger-full-access`                         |
| projection 中的 `workingDirectory`         | `DSH_HOME\probes\runtime-probe\lab\p0-202612250907\workspace`             | 同左                                         |
| projection 中的 `agentPreset`              | `standard`                                                                | `standard`                                   |
| state 调用前                               | `{"cursor":2,"active":true,"running":false,"queue":[],"pendingInput":[]}` | 同左                                         |
| `promptAccepted`                           | `true`                                                                    | `true`                                       |
| `waitReason`                               | `idle`                                                                    | `idle`                                       |
| `runningAfter`                             | `false`                                                                   | `false`                                      |
| `recordCount` / `recordTypes`              | `1` / `["assistant/message"]`                                             | `1` / `["assistant/message"]`                |
| `assistantText`                            | `PROBE_OK`                                                                | `PROBE_OK`                                   |
| `error`                                    | `null`                                                                    | `null`                                       |

`totalDurationMs: 6067`（约 6 秒，含两个 Session 的真实模型往返）。

## 结论

- **W2.1 完成**：两个独立原生 Session 的 ID、Workspace 根 `cwd`、原生列表归属、
  Workspace 归属、`agentPreset` 已核对；默认权限投影为
  `permissions.currentValue = "danger-full-access"`（这是当前 profile 的实际默认值，
  仅作记录；按设计 W3 写入隔离验收不会以 `danger-full-access` 作为安全证据）。
- **W2.2 部分完成**：两个 Session 均成功接受合成提示，真实模型返回 `PROBE_OK`，
  `wait` 返回 `idle` 且无残余运行；通过 `wait.output.records` 读取到
  `assistant/message`，读取与 idle/等待环节得到验证。
- **W2.2 尚未验证**：冷 resume（进程重启后恢复）、`events`/`observeEvent` 订阅、
  取消（cancel）、以及原生跳转打开同一 ID 与真实历史；尚无失败/超时用例。
