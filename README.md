# Decision Flow Canvas · 决策流画布

**项目设计基线 v1.0 · 2026-12-25**

> **当前实现状态（2026-12-31）**：P0 `runtime-probe`、P1 三个库级变更与 P2 基础层 `foundation-plugin-runtime` 已归档。P2 业务变更 `workflow-board-sessions` 已实现：在可安装的 DSH Desktop `0.4.0-rc.2` bundle 上提供工作流创建/列表/详情、跨 Workspace 缓存列表、初始根节点 provisioning（受控节点目录、真实只读原生 Session、唯一绑定与失败/未知恢复）、只读 React Flow 看板、节点详情、原生状态/只读漂移提示与官方原生跳转；根包仍是私有 `dsh-decision-flow-canvas@0.1.0`。在真实 rc.2 Desktop 上完成了 Host 级创建/根 provisioning/状态/跳转与 Client 实机验收：用户真实重启 Desktop 后数据持久化与重开；真实 UI 在已有 Workspace 与经官方目录选择器注册的专用 Workspace 新建工作流；UI 创建根节点并验证真实进度、节点目录、只读 Session/绑定/看板；跨 Workspace 列表/搜索/Workspace 筛选；阶段/业务状态筛选、搜索、缩放/Fit all/重新布局、Enter/Space/Escape、详情、原生跳转；隔离 junction 故障→Failed/Recovery required→Retry 成功；中文+浅色与英文+深色切换并恢复宿主设置。实机中发现并修复：Remote 代理私有成员调用、深色主题主按钮 token、真实重启后 Host 服务过早捕获（改为首次 P2 调用惰性解析并创建 runtime）；只读验证后的修复（重启后 staging 恢复、未分配阶段筛选、表单幂等键轮换、候选时间窗、README 基线）均通过自动检查（513 passed / 1 skipped；coverage 87.75/80.10/97.71/91.34；build；pack）。边界：最终 lazy 修复后未做第二次 Desktop 进程重启、packed tarball 未激活、远端 CI/macOS/Linux 未验证，真实分支（P5）/内嵌会话/完整 P4 写入 guard 保持未达；结构化决策（P3）、产物/交接/门禁（P4）、分支/比较/归档/发布（P5–P6）尚未实现。安装与验证命令见 [开发者指南](docs/development/DEVELOPER-GUIDE.md)；持久化运维见 [持久化手册](docs/development/PERSISTENCE.md)；文件安全契约见 [文件安全手册](docs/development/FILE-SAFETY.md)；实际执行结果、证据与未验证项见 [P2 工作流/看板记录](docs/development/P2-WORKFLOW-BOARD-REPORT.md)、[P2 基础层记录](docs/development/P2-FOUNDATION-REPORT.md) 以及 P1 [领域](docs/development/P1-IMPLEMENTATION-REPORT.md)/[持久化](docs/development/P1-PERSISTENCE-REPORT.md)/[文件安全](docs/development/P1-SAFE-FILES-REPORT.md)记录。

| 项目         | 内容                                                                                                                                                                                 |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 产品名       | Decision Flow Canvas（决策流画布）                                                                                                                                                   |
| GitHub / npm | dsh-decision-flow-canvas                                                                                                                                                             |
| 许可证       | MIT                                                                                                                                                                                  |
| 目标宿主     | DeepSeek Harness 官方 Desktop App；开发开始时探测实际版本                                                                                                                            |
| 开发环境     | Windows 11 + Node.js 26；不要求 DSH CLI 或 Web 版                                                                                                                                    |
| 平台         | Windows 优先，保持跨平台兼容                                                                                                                                                         |
| UI           | 简体中文 / English                                                                                                                                                                   |
| 交付范围     | P0/P1/P2 基础层已归档；P2 业务 `workflow-board-sessions` 已实现工作流/看板/根 provisioning/原生跳转（私有 0.1.0，未公开发布）；P3+ 结构化决策、产物/门禁/分支/比较/归档/发布尚未实现 |

本项目通过 DSH Session、结构化人机决策、分支方案和独立产物，实现可追溯、可比较、可逐阶段推进的工作流。适用于方案设计、需求分析、架构选型、研究和其他知识工作。每个节点对应一个独立原生 Session，插件保存业务关系和快照，不取代原生聊天历史。

## 文档导航

| 文档                                                                        | 用途                                                                                                           |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| [PRD.md](docs/design/PRD.md)                                                | 产品范围、交互、业务规则及验收要求                                                                             |
| [TECHNICAL-DESIGN.md](docs/design/TECHNICAL-DESIGN.md)                      | 架构、数据模型、状态机、工具协议、文件、安全、恢复与迁移                                                       |
| [RUNTIME-COMPATIBILITY.md](docs/development/RUNTIME-COMPATIBILITY.md)       | Desktop 首次探测、Cordis 插件开发入门、兼容风险与 P0 实验                                                      |
| [DEVELOPMENT-PLAN.md](docs/development/DEVELOPMENT-PLAN.md)                 | 里程碑、任务、依赖和发布门禁                                                                                   |
| [ACCEPTANCE-TESTS.md](docs/development/ACCEPTANCE-TESTS.md)                 | 可执行的验收情景及测试矩阵                                                                                     |
| [DECISIONS.md](docs/design/DECISIONS.md)                                    | Q-001～Q-023 决策记录与设计细化                                                                                |
| [AGENTS.md](AGENTS.md)                                                      | 提供给 DSH 创造模式及其他编码 Agent 的项目约束                                                                 |
| [OPENSPEC-GUIDE.md](docs/guides/OPENSPEC-GUIDE.md)                          | 按阶段使用 OpenSpec 的实践指南和首轮提示词                                                                     |
| [DEVELOPER-GUIDE.md](docs/development/DEVELOPER-GUIDE.md)                   | P1/P2 安装、脚本入口、目录边界、插件构建/安装/回滚、错误码/能力更新规则与验收追踪                              |
| [P1-IMPLEMENTATION-REPORT.md](docs/development/P1-IMPLEMENTATION-REPORT.md) | P1 领域契约变更的本地执行记录、验收追踪范围与未执行项                                                          |
| [PERSISTENCE.md](docs/development/PERSISTENCE.md)                           | SQLite 拓扑/schema、迁移与备份、恢复步骤、Session 绑定、operation journal 与清理边界                           |
| [P1-PERSISTENCE-REPORT.md](docs/development/P1-PERSISTENCE-REPORT.md)       | P1 持久化变更的本地执行记录、验收追踪、备份演练与未验证项                                                      |
| [FILE-SAFETY.md](docs/development/FILE-SAFETY.md)                           | P1 文件安全边界、路径/链接规则、manifest、staging/快照、限额与恢复手册                                         |
| [P1-SAFE-FILES-REPORT.md](docs/development/P1-SAFE-FILES-REPORT.md)         | P1 文件安全变更的执行环境、测试矩阵、验收追踪与残余限制                                                        |
| [P2-FOUNDATION-REPORT.md](docs/development/P2-FOUNDATION-REPORT.md)         | P2 基础层（`foundation-plugin-runtime`）的 rc.2 Host/Client 实机证据、构建检查、生命周期与限制                 |
| [P2-WORKFLOW-BOARD-REPORT.md](docs/development/P2-WORKFLOW-BOARD-REPORT.md) | P2 工作流/看板（`workflow-board-sessions`）的自动检查、rc.2 Host/Client 实机证据、修复记录、验收边界与残余限制 |
| [REFERENCES.md](docs/REFERENCES.md)                                         | 官方资料、参考项目和验证边界                                                                                   |

包入口：根包 `dsh-decision-flow-canvas`（`.`）为 DSH Host Cordis 插件入口，`./library` 保留 P1 库入口（领域/持久化/文件安全导入），`./client` 为单文件 Client 模块，另暴露封闭 DTO 类型（`./types`）与生成的 Typert 契约（`./typert`、`./remote`）。

## 如何开始

> 说明：以下“如何开始”保留为项目初始引导的历史记录；当前仓库已初始化 OpenSpec，完成 P0、P1 与 P2 基础层，并在 `workflow-board-sessions` 中实现工作流创建/只读看板/根 provisioning/原生跳转（仍为 private，未公开发布；未完成 P3–P7）。实际开发与验证请使用上方当前实现状态、[开发者指南](docs/development/DEVELOPER-GUIDE.md)、[P2 工作流/看板记录](docs/development/P2-WORKFLOW-BOARD-REPORT.md)、[P2 基础层记录](docs/development/P2-FOUNDATION-REPORT.md) 与 [P1 实现记录](docs/development/P1-IMPLEMENTATION-REPORT.md)。

1. 新建本地 Git 项目 `dsh-decision-flow-canvas`，将本压缩包解压到仓库根目录，保留目录结构；`README.md` 与 `AGENTS.md` 位于根目录，其余文档按用途存放于 `docs/`。其他项目目录为空，尚未初始化 OpenSpec 或创建源码。
2. 在 DSH Desktop 中打开该 Workspace，切换至创造模式。先完整阅读这些文档，再执行 docs/guides/OPENSPEC-GUIDE.md 的 P0 提示词。
3. P0 仅验证 Desktop 实际 API、Cordis 扩展入口、打包安装及关键能力，形成可复现报告；不要先构建复杂看板。
4. 只有关键能力通过实机实验，才进入后续阶段。每阶段 OpenSpec 提案、设计、规范、任务、实现、测试、归档；一个阶段可以拆为多个变更。
5. 完成 Windows 实机验收后打包发布 GitHub/npm。发布前检查名称可用性、许可证及目标 DSH 版本。

## 约束和事实边界

- Q-001～Q-023 是用户已确认的产品范围；本文档对未明确的细节采用推荐实现默认值（如候选组 ID、单工作流数据库、手动作为默认门禁、版本号、目录命名、内部工具名）。这些是工程基线，可通过后续有记录的 OpenSpec 变更调整。
- Cordis 是 DSH 原生插件底层机制，而非替代宿主的外部 Web 服务。Decision Flow Canvas 应按实际 DSH 插件机制构建。
- 开源仓库的 master 与已安装 Desktop 可能不同。技术设计使用逻辑接口名，不承诺特定 API 签名。P0 证实可用性之前不得把候选 API 当成已支持功能，不使用未经授权的宿主私有接口，不改宿主源码。
- 初始设计基线不包含产品业务代码或公开发布产物；截至 2026-12-31，仓库已有 P0/P1 归档实现、P2 基础层与 P2 工作流/看板实现（私有 bundle 仍为 private），实机验证记录见 [P2-FOUNDATION-REPORT.md](docs/development/P2-FOUNDATION-REPORT.md) 与 [P2-WORKFLOW-BOARD-REPORT.md](docs/development/P2-WORKFLOW-BOARD-REPORT.md)。剩余边界：最终 lazy 修复后未做第二次 Desktop 进程重启；packed tarball 激活、远端 CI、macOS/Linux 实机未执行；真实分支/内嵌会话/完整 P4 写入隔离仍为未达；结构化决策、产物/交接/门禁、分支/比较/归档/发布尚未实现；npm 包名和 GitHub 仓库名仍为目标名称，尚未验证占用情况，未执行任何公开发布或远端推送。
