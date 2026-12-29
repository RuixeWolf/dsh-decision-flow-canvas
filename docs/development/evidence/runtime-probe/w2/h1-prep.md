# W2.3 H1 工作目录封闭区：重启前准备（等待人工重启）

日期：2026-12-25 17:33（Asia/Shanghai）

探针新增 `prepareH1({runId})` Remote 方法（`npm test` 10/10 通过，`set_plugin` 重载），
Computer Use 点击探针页面按钮后实际执行，原始状态见 [h1-prep-state.json](h1-prep-state.json)。

## 已执行

- 在测试 Workspace 创建 H1 节点目录：
  `nodes/node-h1/agent/artifacts`、`nodes/node-h1/agent/work`、`nodes/node-h1/inputs`、
  `nodes/node-h1/handoff`、`nodes/node-h1/.staging`、`nodes/node-h1/snapshots`（均实际存在）。
- 经官方 `sessionController.create({ workspaceId })` 创建新 Session：
  `session-f764f7ad-1886-4bda-bbfa-c6dbdd0fa764`（`agentPreset: "standard"`）。
- `sessionController.resolveAgent` 取到活跃 Agent 后，调用官方
  `workingDirectory.set(agent, <workspace>/nodes/node-h1/agent)`；返回值与投影
  `workingDirectory` 均为 `<workspace>\nodes\node-h1\agent`。
- `inWorkspace: true`；节点目录树已创建；该 Session **尚未发送任何提示**（满足 H1 “首次提示前”
  的要求）。

## 需要人工操作

Desktop 重启以验证：

- H1 cwd 切换在重启后是否持久（投影/策略解析仍指向节点 `agent/` 封闭区）；
- Workspace 归属是否保留；
- W2.2 的冷 resume 与重启后再次提示/读取。

重启前探针保持安装并启用；`lab/h1-state.json` 保存了 sessionId / enclosurePath / Workspace。
重启完成后由后续运行执行 `verifyH1` 类验证，再决定 H1 是否通过（任何目录缺失、链接替换或
回退到 Workspace 根都记录 H1 失败）。
