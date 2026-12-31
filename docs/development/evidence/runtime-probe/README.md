# Runtime probe evidence index

> **2026-12-28 最终状态**：用户授权重定向到 DSH Desktop `0.4.0-rc.1` 后，新目标证据已完成并全部保存于 [retarget-0.4.0-rc.1/](retarget-0.4.0-rc.1/observations.md)；最终矩阵、结论与复现记录见 [RUNTIME-REPORT.md](../../RUNTIME-REPORT.md) 文末附录/W6。探针已按用户批准卸载清理，仓库源码与证据保留。**本文件下文的 `w0`–`w5` 证据全部来自旧目标宿主 `0.3.0-rc.5`，仅为历史基线，不能作为 `0.4.0-rc.1` 的通过证据。**

## `0.4.0-rc.1` 新目标证据索引

- **总记录/最终矩阵**：[observations.md](retarget-0.4.0-rc.1/observations.md)；`RUNTIME-REPORT.md` 的 W1–W6 附录与最终 CAP-01～13 矩阵。
- **构建/测试/安装**：[pack-dry-run.json](retarget-0.4.0-rc.1/pack-dry-run.json)（早期）、[pack-dry-run-final.json](retarget-0.4.0-rc.1/pack-dry-run-final.json)（修复 tarball 后最终 46 文件、包 276,128 B、unpacked 1,539,018 B、shasum `f10d96993b649979010dc494657c9ceedd3824d1`，含 `lib/lab/*.js`）、[final-contract-test-output.txt](retarget-0.4.0-rc.1/final-contract-test-output.txt)、[preinstall-clean-baseline.json](retarget-0.4.0-rc.1/preinstall-clean-baseline.json)、[ui-report.png](retarget-0.4.0-rc.1/ui-report.png)、[ui-marker.png](retarget-0.4.0-rc.1/ui-marker.png)、[state.sanitized.json](retarget-0.4.0-rc.1/state.sanitized.json)、[state-final.sanitized.json](retarget-0.4.0-rc.1/state-final.sanitized.json)、[tarball-installed-state.json](retarget-0.4.0-rc.1/tarball-installed-state.json)、[tarball-install-evidence.json](retarget-0.4.0-rc.1/tarball-install-evidence.json)。
- **W2 Batch/边界/作用域**：[w2-prompt-lab.json](retarget-0.4.0-rc.1/w2-prompt-lab.json)、[w2-session-control.json](retarget-0.4.0-rc.1/w2-session-control.json)、[w2-h1-boundary.json](retarget-0.4.0-rc.1/w2-h1-boundary.json)、[h1-verify-after-restart.json](retarget-0.4.0-rc.1/h1-verify-after-restart.json)、[w2-native-jump-h1.png](retarget-0.4.0-rc.1/w2-native-jump-h1.png)、[w2-scope-inspect.json](retarget-0.4.0-rc.1/w2-scope-inspect.json)、[w2-scope-fresh.json](retarget-0.4.0-rc.1/w2-scope-fresh.json)、[w2-scope-tools.json](retarget-0.4.0-rc.1/w2-scope-tools.json)、[scope-invocations.json](retarget-0.4.0-rc.1/scope-invocations.json)。
- **W3 安全/completed**：[w3-arm-policy.json](retarget-0.4.0-rc.1/w3-arm-policy.json)、[w3-write-matrix.json](retarget-0.4.0-rc.1/w3-write-matrix.json)、[w3-alias-links.json](retarget-0.4.0-rc.1/w3-alias-links.json)、[w3-process-sandbox.json](retarget-0.4.0-rc.1/w3-process-sandbox.json)、[w3-completed-guard.json](retarget-0.4.0-rc.1/w3-completed-guard.json)、[w3-completed-recheck.json](retarget-0.4.0-rc.1/w3-completed-recheck.json)、[w3-frozen-snapshot.json](retarget-0.4.0-rc.1/w3-frozen-snapshot.json)、[w3-native-completed-h1.png](retarget-0.4.0-rc.1/w3-native-completed-h1.png)。
- **W4 持久等待/Fork**：[w4-prepared.json](retarget-0.4.0-rc.1/w4-prepared.json)、[w4-decisions-prepared.json](retarget-0.4.0-rc.1/w4-decisions-prepared.json)、[w4-fork.json](retarget-0.4.0-rc.1/w4-fork.json)、[w4-state-before-reconcile-restart.json](retarget-0.4.0-rc.1/w4-state-before-reconcile-restart.json)、[w4-cancel-case.json](retarget-0.4.0-rc.1/w4-cancel-case.json)、[w4-reconcile-prepared.json](retarget-0.4.0-rc.1/w4-reconcile-prepared.json)、[w4-reconcile-verified.json](retarget-0.4.0-rc.1/w4-reconcile-verified.json)、[w4-state-final.json](retarget-0.4.0-rc.1/w4-state-final.json)、[w4-decisions-final.json](retarget-0.4.0-rc.1/w4-decisions-final.json)、[w4-decisions-after-restart-before-reconcile.json](retarget-0.4.0-rc.1/w4-decisions-after-restart-before-reconcile.json)。
- **W5 SQLite/更新/本地文件**：[w5-sqlite.json](retarget-0.4.0-rc.1/w5-sqlite.json)、[w5-sqlite-restart.json](retarget-0.4.0-rc.1/w5-sqlite-restart.json)、[w5-v2-old-probe-created-v1.json](retarget-0.4.0-rc.1/w5-v2-old-probe-created-v1.json)、[w5-migration-first-open-real-upgrade.json](retarget-0.4.0-rc.1/w5-migration-first-open-real-upgrade.json)、[w5-migration-second-open-real-upgrade.json](retarget-0.4.0-rc.1/w5-migration-second-open-real-upgrade.json)、[w5-files.json](retarget-0.4.0-rc.1/w5-files.json)。
- **W6 打包修复前功能构建（`108ae31b…`）单次全链证据（最终 manifest 修复/实际 tarball 安装记录见 observations.md 与报告 W1/W6）**：[integrated-final-w2-prompt-lab.json](retarget-0.4.0-rc.1/integrated-final-w2-prompt-lab.json)、[integrated-final-w2-scope-tools.json](retarget-0.4.0-rc.1/integrated-final-w2-scope-tools.json)、[integrated-final-w3-arm-policy.json](retarget-0.4.0-rc.1/integrated-final-w3-arm-policy.json)、[integrated-final-w3-write-matrix.json](retarget-0.4.0-rc.1/integrated-final-w3-write-matrix.json)、[integrated-final-w4-prepared.json](retarget-0.4.0-rc.1/integrated-final-w4-prepared.json)、[integrated-final-h1-state.json](retarget-0.4.0-rc.1/integrated-final-h1-state.json)、[integrated-final-postrestart-w4-state.json](retarget-0.4.0-rc.1/integrated-final-postrestart-w4-state.json)、[integrated-final-postrestart-h1-verify.json](retarget-0.4.0-rc.1/integrated-final-postrestart-h1-verify.json)、[integrated-final-postrestart-w3-write-matrix.json](retarget-0.4.0-rc.1/integrated-final-postrestart-w3-write-matrix.json)、[integrated-final-postrestart-w5-sqlite.json](retarget-0.4.0-rc.1/integrated-final-postrestart-w5-sqlite.json)。安装/卸载/清理最终结果见 observations.md 与报告 W1/W6。

本目录保存 `runtime-probe` 探针在真实官方 DSH Desktop 上得到的脱敏证据。
机器相关的绝对路径、用户项目内容与聊天记录不进入本目录；截图只保留探针面板区域。

## 本次记录

- W1（2026-12-25，Asia/Shanghai）：见 [w1/observations.md](w1/observations.md)。
- 基线/任务 1.4：见 [w0-profile-baseline.md](w0-profile-baseline.md)。
- W2 准备（一次性测试 Workspace）：见 [w2/workspace-fixture.md](w2/workspace-fixture.md)。
- W2.1 原生 Session 创建实验（部分完成）：见 [w2/session-creation-lab.md](w2/session-creation-lab.md)。
- W2.1 默认权限与 W2.2 合成提示/等待（部分完成）：见 [w2/prompt-lab.md](w2/prompt-lab.md)。
- W2.2 收尾（完成，18:32）：冷 resume、events/observeEvent、取消、取消后继续提示与原生跳转见
  [w2/controls.md](w2/controls.md)；跳转后的原生会话截图见 [w2/native-jump-h1.png](w2/native-jump-h1.png)。
- W2.3 收尾（完成，18:24）：策略写入根、缺失/链接回退与 H1 提示写入证据见 [w2/h1-boundary.md](w2/h1-boundary.md)。
- W2.4（H2 未启用）：H1 在完整目录状态通过，记录见 [w2/h1-boundary.md](w2/h1-boundary.md) §5。
- W2.5（完成，18:58）：Agent 作用域工具/提示词、普通 Session 隔离、Fork、原生 UI 进入与插件重载
  限制见 [w2/scope-tools.md](w2/scope-tools.md)。
- W2.6 报告已更新到本目录与 `docs/development/RUNTIME-REPORT.md`；冷重启后指定 Agent 作用域
  重新安装仍待重启验证。
- W3（19:11–19:37，进行中→已取证）：默认拒绝工具策略、动态工具绕过、写入矩阵、路径别名/链接、
  原生进程沙箱事实与 completed guard（含插件重载/原生 UI 复核、Fork 子写旧节点被全局 guard 拒绝）
  见 [w3/observations.md](w3/observations.md)。尚未执行 Desktop 冷重启后的 resume/completed 复核；
  W4–W6 尚未执行。
- Desktop 冷重启复核（19:48 重启，新 GUI 端口 37666）：19:50:42Z `w3-completed-recheck.json` 记录
  `previouslyCompleted:true`、写/执行/探针工具全拒绝、读仍可用、冻结哈希 `e8886840…` 不变；
  19:52:04Z `w2/scope-inspect.json` 记录 H1（受 guard 限制 8 工具，探针索引 6）与 4 个冷 resume/Fork
  指定子节点（59 工具，探针索引 24）均带探针工具与 guidance，普通 W2 Session 58 工具且无泄漏。
- W5（20:03–20:04，进行中）：宿主内 `node:sqlite`（SQLite `3.54.1`、Node 24.22.3/Electron 44.11.5/
  ABI 149）外键/超时/WAL/事务/回滚/在线备份/关闭重开通过，见 [w5/observations.md](w5/observations.md)
  与 [w5/sqlite.json](w5/sqlite.json)。W5.1 的 Desktop 冷重启后读取、W5.4–W5.6 与 W4/W6 尚未完成。
- **W5.1 冷重启复核（2026-12-26 06:25:38Z，新 GUI 端口 `127.0.0.1:7862`，Host PID `9936`）**：新 Host
  直接接受 `w5-sqlite` 步骤；只读打开上一 Host 留下的 `cap09.db`（SHA-256 `68420734…`）得
  `openedAfterRestart:true`、`integrity_check:ok`、nodes=1/markers=1/labels `['commit-1']`/
  user_version=1/journal_mode wal。**W5.1/W5.2/W5.3 完成，CAP-09 = yes（仅目标版本/本机）**；
  W5.4–W5.6、W4、W6 仍未完成。

## 文件

| 路径                                                                                                    | 内容                                                                                                                  |
| ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| [w1/observations.md](w1/observations.md)                                                                | W1 观测记录、复现步骤、API 签名、生命周期结果、未测项                                                                 |
| [w1/ui-report-after-marker.png](w1/ui-report-after-marker.png)                                          | Desktop 探针面板：Host 报告与 marker 成功结果（裁剪至面板区域）                                                       |
| [w1/ui-report-after-reenable.png](w1/ui-report-after-reenable.png)                                      | 禁用后重新启用：DSH `0.3.0-rc.5` 报告与持久化的 1 条 marker                                                           |
| [w1/ui-after-restart-persisted.png](w1/ui-after-restart-persisted.png)                                  | Desktop 重启后：报告仍显示 `0.3.0-rc.5`、状态 `ok` 与重启前的 1 条 marker                                             |
| [w1/ui-after-restart-marker.png](w1/ui-after-restart-marker.png)                                        | 重启后再次调用 marker：第 2 条 recorded，报告显示 2 条与两个 requestId                                                |
| [w1/ui-after-uninstall-sidebar.png](w1/ui-after-uninstall-sidebar.png)                                  | 卸载后侧栏（仅裁切导航区）：`Runtime probe` 入口消失                                                                  |
| [w1/state.sanitized.json](w1/state.sanitized.json)                                                      | 探针自有状态文件副本（仅合成 requestId/label/时间戳）                                                                 |
| [w1/state.after-restart.sanitized.json](w1/state.after-restart.sanitized.json)                          | 重启后/卸载后状态文件副本（2 条 marker；与卸载后磁盘文件哈希一致）                                                    |
| [w1/pack-dry-run.json](w1/pack-dry-run.json)                                                            | `npm pack --dry-run --json` 输出（当前构建的 19 个文件）                                                              |
| [w1/contract-test-output.txt](w1/contract-test-output.txt)                                              | 最新合约测试输出（10/10 通过）                                                                                        |
| [w1/hashes.sha256](w1/hashes.sha256)                                                                    | 当前探针产物与状态文件的 SHA-256                                                                                      |
| [w0-profile-baseline.md](w0-profile-baseline.md)                                                        | 安装前/卸载后 profile 与 bundle 数量基线（无凭据）                                                                    |
| [w2/workspace-fixture.md](w2/workspace-fixture.md)                                                      | 一次性测试 Workspace 创建记录与截图                                                                                   |
| [w2/workspace-fixture.png](w2/workspace-fixture.png)                                                    | Desktop 探针面板中的 Workspace 夹具结果（裁剪）                                                                       |
| [w2/session-creation-lab.md](w2/session-creation-lab.md)                                                | W2.1 两个原生 Session 的 ID、cwd、列表与归属核对（部分完成）                                                          |
| [w2/session-creation-lab.png](w2/session-creation-lab.png)                                              | Desktop 探针面板中的 W2.1 结构化结果（裁剪）                                                                          |
| [w2/prompt-lab.md](w2/prompt-lab.md)                                                                    | W2.1 默认权限记录与 W2.2 合成提示/等待实验结果                                                                        |
| [w2/prompt-lab-result.json](w2/prompt-lab-result.json)                                                  | 两个 Session 的 prompt/wait/read 原始结构化结果（探针自有 lab 文件）                                                  |
| [w2/h1-prep.md](w2/h1-prep.md) / [w2/h1-prep-state.json](w2/h1-prep-state.json)                         | W2.3 H1 重启前准备：节点目录、新 Session 与 cwd 迁移结果（等待人工重启）                                              |
| [w2/h1-verify.md](w2/h1-verify.md) / [w2/h1-verify.json](w2/h1-verify.json)                             | 重启后 H1 cwd/Workspace/非链接/真实路径持久性与三个 Session 冷 resume 验证                                            |
| [w2/controls.md](w2/controls.md) / [w2/session-controls.json](w2/session-controls.json)                 | W2.2 干净取消运行：observeEvent 帧、取消轮 aborted、队列清空、取消后 PROBE_OK                                         |
| [w2/native-jump-h1.png](w2/native-jump-h1.png)                                                          | 原生跳转打开 H1 Session：真实历史、H1_DONE、编辑产物、SCOPE_TOOL_DONE、Workspace Write 模式（裁剪至探针会话区域）     |
| [w2/h1-boundary.md](w2/h1-boundary.md) / [w2/h1-boundary.json](w2/h1-boundary.json)                     | W2.3：权限预设切换、策略根、缺失/junction 回退夹具、H1 原生 write 落盘证据                                            |
| [w2/session-inspect.json](w2/session-inspect.json)                                                      | W2.2 过程中只读事件时间线诊断（含校准轮次）                                                                           |
| [w2/scope-tools.md](w2/scope-tools.md) / [w2/scope-fresh.json](w2/scope-fresh.json)                     | W2.5：当前构建全新指定 Session 的作用域注册、装配与真实模型调用                                                       |
| [w2/scope-inspect.json](w2/scope-inspect.json)                                                          | 原生 UI 进入 + 重载后的只读装配：H1 与 3 个 Fork 子节点可见探针工具/guidance，普通 Session 不可见                     |
| [w2/scope-invocations.json](w2/scope-invocations.json) / [w2/scope-state.json](w2/scope-state.json)     | 探针工具执行自记调用（SCOPED_OK/FORK_OK/FRESH_OK）与持久化指定集合                                                    |
| [w2/scope-tools-after-reload.json](w2/scope-tools-after-reload.json)                                    | 原始失败记录：重载后陈旧注册导致供应商拒绝工具 schema（不计通过）                                                     |
| [w3/observations.md](w3/observations.md)                                                                | W3 总览：策略、矩阵、链接、进程沙箱、completed guard 与限制                                                           |
| [w3/arm-policy.json](w3/arm-policy.json)                                                                | W3.1/3.2：59→8 可见工具、动态工具/cua_run_code 被 guard 拒绝、模式切换清单固定与越界写拒绝                            |
| [w3/write-matrix.json](w3/write-matrix.json)                                                            | W3.3：授权 artifacts/work/探针写成功；9 个受保护目标 × 原生/探针写全拒绝且 sentinel 哈希不变                          |
| [w3/alias-links.json](w3/alias-links.json)                                                              | W3.4：junction/硬链接/ADS/保留名/大小写别名/遍历拒绝与快照登记拒绝；文件 symlink EPERM 跳过                           |
| [w3/process-sandbox.json](w3/process-sandbox.json)                                                      | W3.5：独立非产品 Session 的 `windows-acl` `partial`、内外写、硬链接被拒、读取不受限、残余 ACL/Low 标签                |
| [w3/completed-guard.json](w3/completed-guard.json) / [w3/frozen-snapshot.json](w3/frozen-snapshot.json) | W3.6：completed 后全写/执行/探针工具拒绝、读可用、模式切换拒绝、Fork 子写旧节点被拒、冻结哈希 e8886840…               |
| [w3/guard-state.json](w3/guard-state.json)                                                              | 探针持久 guard 状态（H1 completed=true）                                                                              |
| [w3/completed-recheck.json](w3/completed-recheck.json)                                                  | 原生 UI 进入与插件重载后的 completed 复核（全拒绝、读可用、冻结哈希不变）                                             |
| [w2/scope-inspect.json](w2/scope-inspect.json)                                                          | 19:52:04Z 冷重启后：H1 与 4 个指定子节点作用域工具/guidance 由 `agent/created` 重新安装，普通 Session 无泄漏          |
| [w3/completed-recheck.json](w3/completed-recheck.json)                                                  | 已更新为 19:50:42Z 冷重启后 completed guard 复核；20:03Z 起同一步骤同时执行 W5 SQLite 实验                            |
| [w5/observations.md](w5/observations.md) / [w5/sqlite.json](w5/sqlite.json)                             | W5.1/W5.2：宿主内 `node:sqlite` 3.54.1、FK/busy timeout/WAL/提交回滚/在线备份 integrity ok/关闭重开；重启后读取待复核 |

## 环境摘要

- DSH Desktop `0.3.0-rc.5`（Windows 11 专业版 `10.0.26300`，x64）。
- 宿主进程内嵌：Node `24.22.3`、Electron `44.11.5`、Chrome `152.0.7977.169`、
  V8 `15.2.124.45-electron.0`、ABI `149`。
- 构建机：Node `v26.8.2`、npm `12.2.3`、pnpm `12.29.0`（不用于宿主证据）。
