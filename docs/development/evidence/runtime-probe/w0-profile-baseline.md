# Profile / bundle 基线记录（任务 1.4）

目标：记录探针安装前官方 profile / bundle 状态，只含标识与数量，不含凭据、用户项目或聊天内容。

## 首次安装前的观测（第一轮，安装前工具输出）

- `plugin_manager list_bundles`：共 **32** 个 bundle，无
  `@local/dsh-decision-flow-canvas-runtime-probe`。
- `plugin_manager list_plugins`：共 **267** 行，无 `include:runtime-probe` / 探针模块。
- profile（`$DSH_PROFILE_DIR/package.json`）：`dsh.profile.bundles` 与 `dependencies`
  均不含探针包。
- 局限：当时未把安装前完整列表另存为独立文件；以上为安装前工具调用直接观察到的
  数量与缺席事实。

## 卸载后的恢复观测（任务 1.6 末）

- `plugin_manager remove_bundle` 返回 `changed:true, application: applied, warnings:[]`。
- `plugin_manager list_plugins`：总数回到 **267**，无 `include:runtime-probe`。
- `plugin_manager list_bundles`（`limit:1` 查询）：`total: 32`。
- profile `package.json` / `cordis.patch.yml` 中无 `runtime-probe` 引用。
- 残留：`$DSH_PROFILE_DIR/node_modules/@local/dsh-decision-flow-canvas-runtime-probe`
  junction 仍存在（未手改 profile；由官方 remove_bundle 之后的 node_modules 状态决定）。
- 探针自有状态 `$DSH_HOME/probes/runtime-probe/state.json` 保留（2 条合成 marker，
  SHA-256 `5264d7af…`）。

## 第二轮继续 P0 时

- 为创建一次性测试 Workspace，探针包经官方 `plugin_manager install_bundle` 重新安装并
  启用（`application: applied, warnings: []`）；探针扩展了新 Remote 方法
  `prepareWorkspace`（仅校验闭合 `runId` 并通过官方 `workspaceRegistry.create` 创建
  probe 自有目录下的 Workspace），随后创建了测试 Workspace（见
  [w2/workspace-fixture.md](w2/workspace-fixture.md)）。
- 除探针自有目录 `$DSH_HOME/probes/runtime-probe/` 与测试 Workspace 目录外，未读取或
  修改任何用户项目、普通 Session 或凭据。
