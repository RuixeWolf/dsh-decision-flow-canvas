# W2 准备：一次性测试 Workspace（任务 1.4）

日期：2026-12-25 17:07（Asia/Shanghai）
探针：`@local/dsh-decision-flow-canvas-runtime-probe@1.0.0`（已重新安装并启用，
新增 `prepareWorkspace` Remote 方法）。

## 创建路径

- 方法：Host 探针 `prepareWorkspace({ runId })` 校验闭合输入后，在探针自有目录创建
  空目录 `$DSH_HOME/probes/runtime-probe/lab/<runId>/workspace`，再调用官方
  `workspaceRegistry.create(path, title)`（`workspaceRegistry` 是官方 Host 服务，
  非私有 API）。未直接编辑 profile、DB 或 workspace JSON。
- 运行 ID：`p0-202612250907`
- 返回/显示结果：
  - `workspaceId`: `7c544b67-8eba-48cb-8ca8-7a11a48b452d`
  - `title`: `Runtime probe workspace p0-202612250907`
  - `path`（脱敏显示）: `DSH_HOME/probes/runtime-probe/lab/p0-202612250907/workspace`
  - `totalWorkspaces`: 24（含既有 Workspace；未修改既有 Workspace）
- Desktop 侧栏 Workspaces 列表顶部出现 `Runtime probe workspace p0-20…`，证明由官方
  registry 接受并投影到 UI。
- 磁盘核对：目标目录存在且为空（0 个条目）。
- 证据截图（裁剪至探针面板）：[workspace-fixture.png](workspace-fixture.png)。

## 状态

- 后续 W2.1 已在该 Workspace 中创建两个空原生 Session
  （`session-e5b56305-…`、`session-8415ae45-…`），见
  [session-creation-lab.md](session-creation-lab.md)；尚未发送提示或写入文件。
- 未触碰任何既有用户 Workspace/Session 内容；探针仍将自有状态写在
  `$DSH_HOME/probes/runtime-probe/state.json`（2 条 marker），新建 Workspace 目录仅归
  本次一次性实验所有。
