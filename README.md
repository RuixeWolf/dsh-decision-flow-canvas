# Decision Flow Canvas · 决策流画布

**项目设计基线 v1.0 · 2026-12-25**

> **当前实现状态（2026-12-29）**：P0 `runtime-probe` 已归档；P1 库级基础中 `foundation-domain-contracts` 已实现领域契约、共享错误/DTO/双语目录、能力报告、HostAdapter 端口/fake/skeleton 与最小结构化日志；`foundation-persistence` 已实现 SQLite 持久化、不可变迁移与备份、真实 v1 fixture、跨 Workflow Session 绑定协调、operation journal/恢复与节点 guard；`foundation-safe-files` 已实现授权根/严格相对路径/链接与身份校验、可复现 manifest、可注入限额、受控 staging/同卷无覆盖发布、不可变快照、锁定错误映射及 operation journal 所有权/恢复清理。可安装 Cordis 插件、Remote API、UI 与真实 Desktop 文件隔离验收仍不在本阶段。安装与验证命令见 [开发者指南](docs/development/DEVELOPER-GUIDE.md)；持久化运维见 [持久化手册](docs/development/PERSISTENCE.md)；文件安全契约见 [文件安全手册](docs/development/FILE-SAFETY.md)；实际执行结果与未验证项见 [P1 领域记录](docs/development/P1-IMPLEMENTATION-REPORT.md)、[P1 持久化记录](docs/development/P1-PERSISTENCE-REPORT.md) 与 [P1 文件安全记录](docs/development/P1-SAFE-FILES-REPORT.md)。

| 项目 | 内容 |
|---|---|
| 产品名 | Decision Flow Canvas（决策流画布） |
| GitHub / npm | dsh-decision-flow-canvas |
| 许可证 | MIT |
| 目标宿主 | DeepSeek Harness 官方 Desktop App；开发开始时探测实际版本 |
| 开发环境 | Windows 11 + Node.js 26；不要求 DSH CLI 或 Web 版 |
| 平台 | Windows 优先，保持跨平台兼容 |
| UI | 简体中文 / English |
| 交付范围 | 首个可用版本（建议版本号 0.1.0），不是已实现插件 |

本项目通过 DSH Session、结构化人机决策、分支方案和独立产物，实现可追溯、可比较、可逐阶段推进的工作流。适用于方案设计、需求分析、架构选型、研究和其他知识工作。每个节点对应一个独立原生 Session，插件保存业务关系和快照，不取代原生聊天历史。

## 文档导航

| 文档 | 用途 |
|---|---|
| [PRD.md](docs/design/PRD.md) | 产品范围、交互、业务规则及验收要求 |
| [TECHNICAL-DESIGN.md](docs/design/TECHNICAL-DESIGN.md) | 架构、数据模型、状态机、工具协议、文件、安全、恢复与迁移 |
| [RUNTIME-COMPATIBILITY.md](docs/development/RUNTIME-COMPATIBILITY.md) | Desktop 首次探测、Cordis 插件开发入门、兼容风险与 P0 实验 |
| [DEVELOPMENT-PLAN.md](docs/development/DEVELOPMENT-PLAN.md) | 里程碑、任务、依赖和发布门禁 |
| [ACCEPTANCE-TESTS.md](docs/development/ACCEPTANCE-TESTS.md) | 可执行的验收情景及测试矩阵 |
| [DECISIONS.md](docs/design/DECISIONS.md) | Q-001～Q-023 决策记录与设计细化 |
| [AGENTS.md](AGENTS.md) | 提供给 DSH 创造模式及其他编码 Agent 的项目约束 |
| [OPENSPEC-GUIDE.md](docs/guides/OPENSPEC-GUIDE.md) | 按阶段使用 OpenSpec 的实践指南和首轮提示词 |
| [DEVELOPER-GUIDE.md](docs/development/DEVELOPER-GUIDE.md) | P1 安装、脚本入口、目录边界、错误码/能力更新规则与验收追踪 |
| [P1-IMPLEMENTATION-REPORT.md](docs/development/P1-IMPLEMENTATION-REPORT.md) | P1 领域契约变更的本地执行记录、验收追踪范围与未执行项 |
| [PERSISTENCE.md](docs/development/PERSISTENCE.md) | SQLite 拓扑/schema、迁移与备份、恢复步骤、Session 绑定、operation journal 与清理边界 |
| [P1-PERSISTENCE-REPORT.md](docs/development/P1-PERSISTENCE-REPORT.md) | P1 持久化变更的本地执行记录、验收追踪、备份演练与未验证项 |
| [FILE-SAFETY.md](docs/development/FILE-SAFETY.md) | P1 文件安全边界、路径/链接规则、manifest、staging/快照、限额与恢复手册 |
| [P1-SAFE-FILES-REPORT.md](docs/development/P1-SAFE-FILES-REPORT.md) | P1 文件安全变更的执行环境、测试矩阵、验收追踪与残余限制 |
| [REFERENCES.md](docs/REFERENCES.md) | 官方资料、参考项目和验证边界 |

## 如何开始

> 说明：以下“如何开始”保留为项目初始引导的历史记录；当前仓库已初始化 OpenSpec、完成 P0 并进入 P1，实际开发与验证请使用上方当前实现状态、[开发者指南](docs/development/DEVELOPER-GUIDE.md) 与 [P1 实现记录](docs/development/P1-IMPLEMENTATION-REPORT.md)。项目仍不是已发布的可安装插件。

1. 新建本地 Git 项目 `dsh-decision-flow-canvas`，将本压缩包解压到仓库根目录，保留目录结构；`README.md` 与 `AGENTS.md` 位于根目录，其余文档按用途存放于 `docs/`。其他项目目录为空，尚未初始化 OpenSpec 或创建源码。
2. 在 DSH Desktop 中打开该 Workspace，切换至创造模式。先完整阅读这些文档，再执行 docs/guides/OPENSPEC-GUIDE.md 的 P0 提示词。
3. P0 仅验证 Desktop 实际 API、Cordis 扩展入口、打包安装及关键能力，形成可复现报告；不要先构建复杂看板。
4. 只有关键能力通过实机实验，才进入后续阶段。每阶段 OpenSpec 提案、设计、规范、任务、实现、测试、归档；一个阶段可以拆为多个变更。
5. 完成 Windows 实机验收后打包发布 GitHub/npm。发布前检查名称可用性、许可证及目标 DSH 版本。

## 约束和事实边界

- Q-001～Q-023 是用户已确认的产品范围；本文档对未明确的细节采用推荐实现默认值（如候选组 ID、单工作流数据库、手动作为默认门禁、版本号、目录命名、内部工具名）。这些是工程基线，可通过后续有记录的 OpenSpec 变更调整。
- Cordis 是 DSH 原生插件底层机制，而非替代宿主的外部 Web 服务。Decision Flow Canvas 应按实际 DSH 插件机制构建。
- 开源仓库的 master 与已安装 Desktop 可能不同。技术设计使用逻辑接口名，不承诺特定 API 签名。P0 证实可用性之前不得把候选 API 当成已支持功能，不使用未经授权的宿主私有接口，不改宿主源码。
- 不包含可运行插件、初始化后的 OpenSpec 项目、已安装环境的验证报告或发布产物。npm 包名和 GitHub 仓库名为目标名称，尚未验证占用情况。
