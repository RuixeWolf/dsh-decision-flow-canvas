# W5 SQLite 宿主持久化观测（2026-12-25 20:03–20:04 Asia/Shanghai，进行中）

宿主：官方 DSH Desktop `0.3.0-rc.5`（Desktop 已于 19:48 重启；新 GUI 端口 `127.0.0.1:37666`）；
探针 `@local/dsh-decision-flow-canvas-runtime-probe@1.0.1`（新增 `runW5SqliteLab`，实现位于
`probes/runtime/packages/runtime-probe/src/lab/w5.ts`；合约测试通过）。原始脱敏结果：[sqlite.json](sqlite.json)。

## 触发方式说明

新增字面量 `w5-sqlite` 已出现在生成的严格 Host/Client 合约中，但当前 Desktop Host 进程的 Typert
gateway 仍按启动时的旧 `runLab` 枚举校验并拒绝新字面量（错误 `gateway/input-invalid: … wire field
"request" failed boundary validation`；旧步骤正常）。为避免再要求一次重启才能取得核心证据，探针在
既有允许步骤 `w3-verify-completed`（W3.6 recheck 按钮）中先执行 completed guard 复核，再在同一
Host 进程内调用 `runW5SqliteLab(ctx)`；其详细结构化结果独立写入 `lab/w5-sqlite.json`。该复用已在
`src/lab/index.ts` 注释说明；新字面量按钮需待下一次 Desktop 重启刷新 gateway schema 后才可用。

## W5.1 宿主内内置 SQLite（关闭重开已通过；**桌面重启后的读取待复核**）

`lab/w5-sqlite.json`（`capturedAt 2026-12-25T12:03:45Z`，`totalMs 91`）：

| 检查         | 实测                                                                                                                                                                   |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 驱动         | `await import('node:sqlite')` 在真实 Host 进程内成功；导出 `DatabaseSync, Session, StatementSync, backup, constants`                                                   |
| 宿主进程     | `process.versions`: Node `24.22.3`、Electron `44.11.5`、ABI(modules) `149`、sqlite `3.54.1`；Host PID `9524`（非开发机 Node、非 `:memory:`）                           |
| 文件库       | `DSH_HOME/probes/runtime-probe/lab/w5/cap09.db`（探针自有 lab，非产品库）                                                                                              |
| 版本         | `select sqlite_version()` = `3.54.1`                                                                                                                                   |
| 外键         | `PRAGMA foreign_keys = ON` 后查询 `{foreign_keys:1}`；插入不存在 node 的 marker 抛 `ERR_SQLITE_ERROR` / `errcode 787` / `FOREIGN KEY constraint failed`，行数保持 1    |
| busy timeout | `PRAGMA busy_timeout = 5000` 后查询 `{timeout:5000}`                                                                                                                   |
| 事务         | `BEGIN IMMEDIATE` 插入并 `COMMIT` 后 markers=1；再 `BEGIN IMMEDIATE` 插入后 `ROLLBACK` 仍为 1（回滚移除了该行）                                                        |
| WAL          | `PRAGMA journal_mode = WAL` 返回 `{journal_mode:'wal'}`，随后查询仍 `wal`；打开期间 `cap09.db-wal`（45,352 B）与 `-shm` 存在，主库 4,096 B（存在未检查点 WAL 页）      |
| 关闭重开     | `db.close()` 后重新 `new DatabaseSync(cap09.db)`：nodes=1、markers=1、labels `['commit-1']`、`user_version=1`、journal_mode 仍 `wal`（`markerRowsSurviveReopen:true`） |

### 冷重启复核（2026-12-26 06:25:38Z；Desktop 再次重启，新 GUI 端口 `127.0.0.1:7862`，Host PID `9936`）

`w5-sqlite` 字面量在新 Host 进程被严格 gateway 接受并直接执行；探针在开始新的新鲜实验**之前**先只读
打开上一 Host 进程（PID 9524，2026-12-25 20:03:45Z）留下的 `cap09.db`（`sqlite.json` 的
`existingDbFromPreviousHostProcess`）：

- `exists:true`，重启前文件大小 20,480 B、SHA-256 `68420734068aa306bfdae109d8bf52ca6825ad336aad24773ab66d1ef9bd9735`；
  上一进程已 checkpoint 关闭，重启后无 `-wal` 残留文件。
- `openedAfterRestart:true`，`sqlite_version()=3.54.1`；`PRAGMA integrity_check` → `[{integrity_check:'ok'}]`；
  nodes=1、markers=1、labels `['commit-1']`、`user_version=1`、`journal_mode:'wal'`。
- 随后本次新鲜运行重新创建 `cap09.db` 并再次通过 FK/回滚/备份/关闭重开（backup SHA-256 仍 `6997529d…`）。
- 结论：**W5.1 完成**（文件库在真实 Desktop 冷重启后持久可读）；并发写/busy 等待仍未专门测试。

## W5.2 在线一致备份（完成）

在同一 Host 调用、单连接、停止额外写入后调用 `node:sqlite` 的 `backup(db, '…/w5/cap09-backup.db')`：

- 备份文件 `cap09-backup.db`（探针自有 lab staging）；未直接复制活跃 WAL 主文件（`walFileCopied:false`）。
- 打开备份库只读核对：`PRAGMA integrity_check` → `[{integrity_check:'ok'}]`；nodes=1、markers=1、
  labels `['commit-1']`、`user_version=1`；备份 SHA-256 `6997529d…`。
- 备份包含全部已提交探针数据（`backupMatchesSource:true`）；回滚行与 FK 失败行不在备份中。

## W5.3 fallback

内置 `node:sqlite` 在宿主内通过 W5.1（关闭重开）与 W5.2 全部检查，**未测试任何 fallback driver**（按任务
条件仅在内置失败时才打包测试 fallback）。CAP-09 的最终判定仍待桌面重启后的读取复核。

## W5.4 探针 v1→v2 更新与按需迁移（更新/迁移通过；卸载保数据待最终卸载步骤）

- 旧版：探针 `1.0.1` 在 Host PID 9936 内运行时创建探针自有 `lab/w5/update-v1.db`（`user_version=1`，
  `probe_nodes/probe_markers/probe_bindings`，node `node-w5-v1`、marker `v1-marker`、
  Session 绑定 `session-w5-v1-binding → node-w5-v1`；`action: created-v1-database-by-1x-probe`）。
- 更新：将同一私有包 `@local/dsh-decision-flow-canvas-runtime-probe` 版本升为 `2.0.0` 并重建；
  `plugin_manager install_bundle` 对同目录返回 `already-installed` 并指示 in-place 变更用
  `set_plugin enabled:true` 重载；按官方提示 `set_plugin` 先 `false` 再 `true`（均 `application: applied`），
  探针 v2.0.0 在**同一 Host 进程**加载。严格 gateway schema 未变，`w5-sqlite` 步骤继续可用。
- v2 首次打开旧测试 DB（`capturedAt 2026-12-26T06:40:05Z`，实验室原始 JSON 当次记录）：`probeVersion:2.0.0`、
  `userVersionBefore:1`；先对旧库做在线 backup → `update-v1.pre-v2-backup.db`（SHA-256
  `9634c71c4c67b466a205b6b893707badce2768c52f6a960371497240ee4ca183`；备份 `integrity_check:ok`、
  `user_version:1`、markers=1、绑定仍 `session-w5-v1-binding → node-w5-v1`）；随后单事务
  `BEGIN IMMEDIATE` 创建 `probe_meta`、给 `probe_markers` 增加 `origin` 列（默认 `v1`）、写入
  `migration=v1-to-v2-first-open`、COMMIT 后 `user_version=2`。迁移后：nodes=1、markers=1、
  labels `['v1-marker']`、绑定保留、`integrity_check:ok`、`preservedRowsAndBindings:true`、
  `action:migrated-v1-to-v2-on-first-open-after-v2-package-update`。
- 第二次打开（`capturedAt 2026-12-26T06:40:41Z`，当前 [sqlite.json](sqlite.json) 的 `w54Update`）：
  `userVersionBefore:2`、`action:already-current-no-remigration`、`userVersionAfter:2`；仍可读到
  `meta:[{key:'migration',value:'v1-to-v2-first-open'}]`、列 `[id,node_id,label,origin]`、marker/binding
  不变、备份 SHA 仍 `9634c71c…`（未重写、未重复迁移）、`preservedRowsAndBindings:true`。
- 卸载保数据（2026-12-26 14:56Z）：先记录探针自有 SQLite 数据哈希——`cap09.db` `68420734…`、
  `cap09-backup.db` `6997529d…`、`update-v1.db` `d6808a41…`、`update-v1.pre-v2-backup.db` `9634c71c…`；
  经官方 `plugin_manager remove_bundle` 目标 `@local/dsh-decision-flow-canvas-runtime-probe` 返回
  `changed:true, application:applied, warnings:[]`，pnpm 输出依赖 `- @local/... link:...probes/runtime/packages/runtime-probe`
  已移除；随后核对 4 个 DB 文件仍存在、字节数与 SHA-256 全部不变，`state.json`、`scope-state.json`、
  `guard-state.json` 仍在探针自有 `$DSH_HOME/probes/runtime-probe/`。为继续其余 P0 工作，经官方
  `install_bundle` 重新安装同一探针（返回 `enabled:true, application:applied, warnings:[]`，
  `version:"2.0.0"`，installed row active）。数据位置固定为探针自有 `$DSH_HOME/probes/runtime-probe/lab/w5/`，
  归属本一次性探针，卸载不删除。**W5.4 完成。**

## 尚未执行（W5 其余）

W5.4 探针 v1→v2 覆盖安装/按需迁移/卸载保数据、W5.5 原生删除/归档与缺失检测、W5.6 本地文件预览/
导出（Unicode/长路径/锁定文件）、W5.7 W5 报告仍未执行。当前探针包版本因热重载排查由 `1.0.0` 升为
`1.0.1`（仅探针版本号；产品范围不变），W5.4 的 v1→v2 迁移设计尚未实现。
