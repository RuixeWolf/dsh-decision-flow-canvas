# P1 基础实现记录（foundation-domain-contracts）

记录日期：2026-12-29（Asia/Shanghai）。对应 OpenSpec 变更 `foundation-domain-contracts`，范围仅 P1 库级基础：领域契约、共享错误/DTO/i18n/能力报告、HostAdapter 端口/fake/skeleton、最小结构化日志与工程基线。本记录只写实际执行过的检查；未运行或只在本机可用版本运行的项目明确标注，不写成通过。SQLite 持久化、迁移与恢复由 `foundation-persistence` 交付，记录见 [P1-PERSISTENCE-REPORT.md](P1-PERSISTENCE-REPORT.md)，操作手册见 [PERSISTENCE.md](PERSISTENCE.md)。

## 环境

- OS：Microsoft Windows 11 专业版，Version 10.0.26300，64-bit
- 本地开发 Node v26.8.2（仅系统 Node；本机未安装 Node `24.22.3`，未在 Node `24.22.3` 上本地执行命令）
- pnpm：`12.29.0`
- 仓库基线提交：`fdf99a9`（本变更实现位于工作树，未提交、未推送）
- 目标宿主版本（仅作为能力报告静态事实，不在本机运行 Desktop 探针）：DSH Desktop `0.4.0-rc.1`，Windows x64，Host Node `24.22.3`、Electron `44.11.5`、ABI `149`
- GitHub Actions：workflow 已添加（Windows/Ubuntu × Node `24.22.3`/`26.x`），但**未在远端执行**；本地不能把 workflow 定义当作 CI 通过。

## 本地执行记录

以下命令均在仓库根目录（`D:\Codes\RuixeWolf\dsh-decision-flow-canvas`）执行；本地 Node 为 `v26.8.2`。

| 命令                             | 退出状态 | 实际结果摘要                                                                                                                                                                                           |
| -------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm install --frozen-lockfile` | 0        | 锁文件最新，安装完成；仅根产品包；`probes/runtime/` 关键文件哈希未变                                                                                                                                   |
| `pnpm run typecheck`             | 0        | `tsc -p tsconfig.json --noEmit` 通过（strict、ESM/NodeNext、源码+测试）                                                                                                                                |
| `pnpm run lint`                  | 0        | `eslint .` 通过，无警告/错误                                                                                                                                                                           |
| `pnpm run test`                  | 0        | `20` 个测试文件、`159` 个测试全部通过                                                                                                                                                                  |
| `pnpm run test:coverage`         | 0        | 以上测试全部通过；v8 覆盖率：statements `97.27%`、branches `95.38%`、functions `96.49%`、lines `99.14%`（高于配置阈值 85/80/85/85；20 个测试文件、159 个测试）                                         |
| `pnpm run build`                 | 0        | `tsc -p tsconfig.build.json` 生成 `dist/`（ESM + 声明 + source map），`dist/shared/i18n/zh-CN.json`、`en.json` 已复制；`node -e "import('./dist/index.js')"` 加载成功，导出 194 项，能力报告返回 14 项 |
| `pnpm ls --depth -1`             | 0        | 仅列出 `dsh-decision-flow-canvas@0.1.0`（PRIVATE）                                                                                                                                                     |

### 最终执行记录

2026-12-29 12:00（Asia/Shanghai）在文档与测试定稿后重新执行并核对：

- `pnpm install --frozen-lockfile`：退出 0，`Lockfile is up to date, resolution step is skipped`，`Done in 68ms using pnpm v12.29.0`；`pnpm ls --depth -1` 仅列出 `dsh-decision-flow-canvas@0.1.0`（PRIVATE）。
- `pnpm run check`：退出 0；typecheck、lint 无错误；`Test Files 20 passed (20)`、`Tests 159 passed (159)`。
- `pnpm run test:coverage`：退出 0；全部 20 个测试文件、159 个测试通过；v8 总计 statements `97.27%`、branches `95.38%`、functions `96.49%`、lines `99.14%`（阈值 statements/functions/lines 85%、branches 80%）。
- `pnpm run build`：退出 0；`dist/index.js` 及声明/source map 生成，`dist/shared/i18n/zh-CN.json` 与 `en.json` 已复制；`node -e "import('./dist/index.js')"` 加载成功（194 个导出，`createP0CapabilityReport()` 返回 `0.4.0-rc.1` 与 14 项能力）。
- 干净副本复现：将仓库（排除 `.git`、`node_modules`、`dist`、`coverage`、`.decision-flow`）复制到系统临时目录后，按 [DEVELOPER-GUIDE.md](DEVELOPER-GUIDE.md) 依次执行 `pnpm install --frozen-lockfile`、`pnpm run check`、`pnpm run test:coverage`、`pnpm run build`，退出码均为 0；20 个测试文件、159 个测试通过，覆盖率同为 97.27/95.38/96.49/99.14；临时副本随后已删除。
- 未执行：GitHub Actions 远端矩阵（Windows/Ubuntu × Node 24.22.3/26.x）、本地 Node 24.22.3、Desktop 实机与 AT-26 Desktop 生命周期/ZIP 检查；见“未执行/未验证项”。

## 验收追踪（U 部分与非 Desktop 检查）

| 验收/任务                | 覆盖类型         | 实际执行的测试/文件                                                                                                                                                                                                                                           | 结果与边界                                                                             |
| ------------------------ | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| AT-02（U 部分）          | 单元             | `tests/unit/edges.test.ts`：R→A、A⇢B、B⇢C、R→D、B→E；B/C 保留 parent=R 无 R→B/C 实线；D 与 A 无虚线；根复制仅虚线；稳定排序、重复 ID/dangling/self 拒绝、只读与虚拟边输入被忽略                                                                               | 通过（仅 U 层；I/D 与 UI 渲染不在本变更）                                              |
| AT-03（U 部分）          | 单元             | `tests/unit/lineage.test.ts`、`candidate-group.test.ts`、`copy-dispatch.test.ts`：跨 workflow/循环/复制上下文不一致/关系不可变；非成员首选拒绝；同一 expectedRevision 竞争仅一个成功；非首选 completed 节点可派发                                             | 通过（仅 U 层；SQLite 持久化与双窗口实机竞争留给 `foundation-persistence` 等）         |
| AT-17（U 部分）          | 单元             | `tests/unit/ids-revision.test.ts`（revision/CAS 过期无部分修改）、`copy-dispatch.test.ts`（活动运行复制被 NODE_BUSY 拒绝）、`fake-adapter.test.ts`（取消接受≠idle、未知运行状态≠idle、subscription disposer 幂等、未知 followup 不自动重发）                  | 通过（仅 U/替身层；真实并发 I/D 留给后续阶段）                                         |
| AT-26（非 Desktop 部分） | 静态/单元        | `tests/unit/project-baseline.test.ts`、`i18n.test.ts`、`architecture.test.ts`：根包元数据/锁文件、MIT 与第三方清单、双语目录无重复/缺失且占位符匹配、测试/覆盖率/构建脚本、CI workflow 引用的脚本与文件存在、无 Cordis/DSH 运行依赖、打包文件白名单无敏感路径 | 通过（仅非 Desktop 检查）；完整 Desktop 安装/禁用/启用/升级/重启/卸载与 ZIP 验证未执行 |
| T1-01                    | 工程基线         | 上述基线/i18n/CI 测试；`pnpm install --frozen-lockfile`、`pnpm run check`、`test:coverage`、`build`                                                                                                                                                           | 本地 Node 26.8.2 通过；Node 24.22.3 本地未执行、远端 CI 未执行                         |
| T1-02                    | 领域模型         | 2.1–2.8 的单元测试：IDs/时钟/revision CAS、阶段/健康/归档/lifecycle、lineage、边、复制/派发、候选组、结构化决策回答、继承只读/失效清单、独立门禁模式与 completed/workflow 锁                                                                                  | 通过（库级纯函数与单测）                                                               |
| T1-07                    | Adapter/日志     | 4.1–4.4：HostAdapter 契约与真实 skeleton、确定性内存 fake、宿主错误映射、allowlist 日志/JSON sink 与哨兵脱敏                                                                                                                                                  | 通过（fake/skeleton 单元层；真实 DSH driver 接线与 Desktop 实机 CAP 重验不在 P1）      |
| T1-08                    | DTO/能力/CI 收尾 | `errors.test.ts`、`dto.test.ts`、`capability.test.ts`、`architecture.test.ts`、`project-baseline.test.ts`；CI 工作流定义检查                                                                                                                                  | 通过（库级静态/单元检查；远端 CI 矩阵未执行）                                          |

失败注入与边界测试也实际执行：过期 revision、未知运行状态、脚本化权限拒绝/缺失会话/未知结果/原始异常哨兵、日志 sink 抛错、故意注入违规导入 fixture、重复/缺失/占位符错误的语言目录 fixture、严格 DTO 未知字段/数据库行形状等，均在对应测试中断言按预期失败/被拒。

## 未执行/未验证项

- **GitHub Actions 远端矩阵（Windows/Ubuntu × Node 24.22.3/26.x）未在远端执行**；仅本地 Node `v26.8.2` 执行了相同脚本。工作流定义及引用的脚本/配置文件已由测试核对存在。
- **Node 24.22.3 本地未执行**（本机未安装该版本）；`@vitest/coverage-v8`/`vitest` 的 engines 兼容范围已核对，但不能替代实际运行。
- **Desktop 实机验证未执行**：本变更不创建真实 Session/Fork、不加载插件到 DSH Desktop、不做 CAP 重验；AT-26 的 Desktop 安装/禁用/启用/升级/重启/卸载、ZIP 验证及中文/英文界面实机检查尚未执行，顺延至后续阶段（P7 等）。
- 未实现/未验证 SQLite、迁移与恢复（`foundation-persistence`）、SafeFileStore 与文件安全（`foundation-safe-files`）、真实 Cordis/DSH 接线、Remote API、UI、插件打包安装；这些明确不在本变更范围。
- 安全边界 Fork 仍为 `partial`（仅静默已提交边界），内嵌会话为 `unknown`，Remote API 为 `partial`，原生删除/安装更新按 P0 最终矩阵为 `partial`（P1 不实现其产品功能，保留 P0 证据与限制）；没有把任何 partial/unknown 能力写成 `yes`。`pnpm run build` 只验证库构建，不代表可安装插件或宿主内加载。

## 证据与限制

- P0 实机证据与归档 `runtime-probe` 未被改写：`docs/development/evidence/runtime-probe/**`、`openspec/changes/archive/2026-12-28-runtime-probe/**`、`probes/runtime/**` 的相对基线无修改；[RUNTIME-REPORT.md](RUNTIME-REPORT.md) 只对账顶部治理状态（记录用户接受残余限制后的 GO 与 P1 授权），保留历史 NO-GO 段落作为过程记录。
- 能力报告证据引用均为仓库内相对路径，且由 `tests/unit/capability.test.ts` 检查存在；本变更未新增任何实机能力声明。
- 覆盖率报告位于本地生成的 `coverage/`（已 gitignore，不提交）；最终数字以本文件“最终执行记录”与本地重新执行结果为准。
- 本记录不替代 [ACCEPTANCE-TESTS.md](ACCEPTANCE-TESTS.md) 的完整 AT 验收；P1 仅承担上述 U 部分与非 Desktop 检查，完整发行仍需 P7 实机门禁。
