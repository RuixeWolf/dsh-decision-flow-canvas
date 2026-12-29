# W2.1 原生 Session 创建实验（部分完成）

日期：2026-12-25 17:19（Asia/Shanghai）
探针：`@local/dsh-decision-flow-canvas-runtime-probe@1.0.0`（重新构建并经
`plugin_manager set_plugin enabled:true` 重载；`npm test` 9/9 通过）。
新增 Remote 方法 `createSessions({ runId: string | null })`：通过官方
`workspaceRegistry` 选定一次性测试 Workspace，再两次调用官方 `sessionController.create({ workspaceId })`
（对应 Desktop 新建会话使用的服务入口），并用 `sessionController.list({})` 与
`workspaceRegistry` 的 `sessionIds`/`getSessionHeaders()` 核对归属。

## 实际结果（Desktop 探针页面 W2.1 卡片，裁剪截图 `session-creation-lab.png`）

```json
{
  "workspaceId": "existing:Runtime probe workspace p0-202612250907",
  "workspacePathLabel": "DSH_HOME/probes/runtime-probe/lab/.../workspace",
  "sessionIds": [
    "session-e5b56305-9ea8-48cb-948d-1a2632237851",
    "session-8415ae45-54f5-4909-a7ed-52141ed46955"
  ],
  "distinct": true,
  "sessions": [
    {
      "sessionId": "session-e5b56305-9ea8-48cb-948d-1a2632237851",
      "cwd": "DSH_HOME\\probes\\runtime-probe\\lab\\p0-202612250907\\workspace",
      "agentPreset": "standard",
      "inNativeList": true,
      "inWorkspace": true,
      "blank": true
    },
    {
      "sessionId": "session-8415ae45-54f5-4909-a7ed-52141ed46955",
      "cwd": "DSH_HOME\\probes\\runtime-probe\\lab\\p0-202612250907\\workspace",
      "agentPreset": "standard",
      "inNativeList": true,
      "inWorkspace": true,
      "blank": true
    }
  ],
  "totalNativeListed": 453
}
```

## 观察结论

- 宿主签发两个不同 Session ID：`session-e5b56305-…` 与 `session-8415ae45-…`；
  `distinct: true`。
- 两个 Session 的 `cwd` 精确等于一次性 Workspace 根目录（
  `…\probes\runtime-probe\lab\p0-202612250907\workspace`），`agentPreset` 为
  `standard`，均 `blank: true`。
- 两个 Session 均出现在原生 `sessionController.list` 中（`inNativeList: true`；
  当前可见列表共 453 条，含既有用户 Session 的计数，仅用于证明新 Session 可见，
  未读取或修改其内容），且均归属该 Workspace（`inWorkspace: true`）。
- 操作只创建探针自有一次性 Workspace 内的两个空 Session；未向任何既有项目写入，
  未改动既有 Session。

## 尚未完成（W2.1 未打勾的部分）

- 尚未记录这两个 Session 的**实际默认权限/sandbox 模式**（需读取 permission presets/
  sandbox policy 投影或等价只读证据）。
- 尚未发送提示，因此 W2.1 的“分别发送消息/原生列表归属进一步验证”可与 W2.2 合并记录；
  W2.2（提示、读取、resume、事件/idle/等待、取消、原生跳转）、W2.3（H1 工作目录边界）、
  W2.4（H2 退路）、W2.5（作用域工具与提示词）、W2.6（W2 报告）均未执行。
