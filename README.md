# Decision Flow Canvas · 决策流画布

**项目设计基线 v1.0 · 2026-12-25**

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
| [REFERENCES.md](docs/REFERENCES.md) | 官方资料、参考项目和验证边界 |

## 如何开始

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
