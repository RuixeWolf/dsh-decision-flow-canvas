# 用 DSH 创造模式 + OpenSpec 分阶段开发

## 1. 初始化项目（Windows）

解压 ZIP 到新仓库根目录（保留目录结构），目录名建议 dsh-decision-flow-canvas；AGENTS.md 必须在项目根。用 DSH Desktop 打开该目录为 Workspace，再切换创造模式。无需安装 DSH CLI；OpenSpec CLI 是另一套独立工具，可用系统 Node/npm。

在 PowerShell 中检查（若已安装 OpenSpec 可跳过安装）：

```powershell
node --version
npm --version
git --version
npm install -g @fission-ai/openspec@latest
openspec --version
openspec init --help
```

以当前 OpenSpec 官方 CLI 文档为准。建议初始化时使用实际工具探测/交互选择；若 DSH 未列为可直接支持的集成，可先只生成项目规范结构：

```powershell
openspec init --tools none --language "Chinese"
```

这不安装 DSH 专用命令/技能。不要假定 DSH 会识别 `/opsx:...` 或某目录技能：先在 Desktop 检查实际支持的命令和 Skills 加载路径；若无 DSH 集成，直接使用下述自然语言提示，让 DSH 读写 OpenSpec 标准 artifacts，利用 CLI 验证/归档。若当前 CLI 不支持上述选项，按 `openspec init --help` 交互初始化。不要伪造 DSH 专属集成名称，也不必安装另一个 AI Agent。

```text
openspec/
  config.yaml
  specs/                         # 已接受的能力规范
  changes/
    <change-slug>/
      proposal.md
      design.md
      specs/<capability>/spec.md  # delta specs
      tasks.md
    archive/
```

OpenSpec 工作流与生成文件由实际版本决定，以上为常用 spec-driven 结构，若生成器有不同格式应以 CLI 为准。使用 core 工作流时通常由 propose、apply、sync、archive 等组成；扩展 verify 命令视 profile 而定。普通 DSH prompt 可表达同等任务，不必依赖 slash 命令。

建议在 openspec/config.yaml 的 context（按生成格式调整，保留已有配置）写项目约束，指向 AGENTS.md、docs/design/DECISIONS.md、docs/design/PRD.md 与 docs/design/TECHNICAL-DESIGN.md（均为仓库根目录相对路径），不重复大量实现细节。对外发布 MIT，UI 简中/英文，Windows 优先，所有宿主 API P0 验证。

## 2. 第一轮：可直接复制到 DSH 创造模式

```text
你是 Decision Flow Canvas（dsh-decision-flow-canvas）的负责开发 Agent。
我已通过 Q-001～Q-023 完成需求决策。仓库中的 README.md、docs/design/PRD.md、
docs/design/TECHNICAL-DESIGN.md、docs/development/RUNTIME-COMPATIBILITY.md、docs/development/DEVELOPMENT-PLAN.md、
docs/development/ACCEPTANCE-TESTS.md、docs/design/DECISIONS.md、AGENTS.md、docs/guides/OPENSPEC-GUIDE.md、
docs/REFERENCES.md 是项目设计基线。请先阅读全部文档并遵守 AGENTS.md。

本轮仅负责阶段 P0：runtime-probe（DeepSeek Harness Desktop 实际运行时验证）。
我的开发环境 Windows 11 + Node.js 26，使用官方 DSH Desktop 创造模式，没有 DSH CLI 或网页版。
不要假设 Desktop 内部 Node 版本等于系统 Node，不要直接采用 master API 签名，不修改 DSH 源码/私有数据。
先确认实际版本、公开 Cordis 开发能力和 OpenSpec 版本/初始化方式。
如存在 cordis_inspect_list / cordis_inspect_query 或其他官方反射工具，请用实际工具探测公开服务及配置。

请执行：
1. 查阅对应版本官方资料，确认开发、构建、安装最小服务端+客户端插件方式。
2. 在 OpenSpec 创建 runtime-probe change 的 proposal、design、规范、tasks；
   对应 T0-01..08、CAP-01..13 和适用 AT 验收。
3. 写清最小验证方法、需要我在 Desktop 手动操作的步骤、失败处理及发布 gate。
4. 仅完成提案与验收计划，向我展示关键风险与疑问，等待我确认后才实现 probe。
5. 确认后逐项验证，生成 docs/development/RUNTIME-REPORT.md；未经实机验证的能力标记 unknown。
   不能保证隔离/持久等待/Session 及插件基本能力时停止，不提前开发看板。
不需要重复已确认的需求决策；确实需要变更 Q 项才提问。
```

用户确认 P0 提案后可发送：

```text
Implement the approved runtime-probe OpenSpec change only.
Use a throwaway test Workspace and Sessions. Run real Desktop capability experiments,
ask me only for manual Desktop actions or required decisions.
Update tasks.md with actually completed tasks and docs/development/RUNTIME-REPORT.md with version,
verified API signatures, reproduction evidence and unsupported capabilities.
Do not start P1 or claim tests passed without evidence. Summarize results for review.
```

## 3. 每个阶段的通用交互

| 步骤         | 用户给 DSH 的要求                                                                                                               |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| Explore      | 阅读现有 specs/设计，找宿主能力和现存实现差距，列阻断与范围                                                                     |
| Propose      | 为当前 change 写 proposal（目的、范围、关联 Q/FR、非目标）、design（API、迁移、安全、失败方案）、delta specs、tasks（T/AT IDs） |
| Review       | 审阅是否符合用户确认的 23 项决策；只对确实新增/变更的需求提问                                                                   |
| Apply        | 仅实现已确认 change，按任务依赖小步推进，执行验证并更新清单                                                                     |
| Verify       | 核对 delta specs、代码、测试及实机证据；说明未测和限制                                                                          |
| Sync/archive | 接受后把 delta specs 合并至 canonical specs，按实际 OpenSpec CLI/命令归档，保留 git diff/commit                                 |

例如当前版本有相应命令时可用 `/opsx:propose`、`/opsx:apply`、`/opsx:sync`、`/opsx:archive`，但仅当 Desktop 实际加载了这些命令；否则自然语言与 CLI 即可。CLI 检查方式示例（先看 help）：

```powershell
openspec list
openspec validate --help
openspec archive --help
```

让 Agent 根据安装版本选择具体 validate/archive 参数，避免归档未完成 change。验证前先查看 Git diff 及未跟踪文件。

阶段顺序详见 docs/development/DEVELOPMENT-PLAN.md；推荐在 P5 将精简复制/完整 Fork/派发与比较分成数个小 change，P6 把模板、生命周期/删除、发布分开。每个 change 可在单独 DSH Session 完成，开始时让 Agent 阅读当前 specs、runtime report、对应任务和上次交接。

## 4. Delta spec 示例（仅示例，不是已生成规范）

```markdown
## ADDED Requirements

### Requirement: Distinct dispatch and copy relationships

The system SHALL preserve parentNodeId and sourceNodeId independently.

#### Scenario: Copy a directly dispatched node

- **WHEN** the user copies node A, whose parent is R
- **THEN** the new node B SHALL retain R as parentNodeId and record A as sourceNodeId
- **AND** the board SHALL render A→B as a dashed edge
- **AND** the board SHALL NOT render R→B as a solid edge

#### Scenario: Dispatch a child of a copy

- **WHEN** completed node B is selected to dispatch a child C
- **THEN** C SHALL store B as parentNodeId with empty sourceNodeId
- **AND** the board SHALL render B→C as a solid edge
```

这对应 Q-001、FR-02/03、AT-02。不要在规范里把 React、SQLite 表名等实现细节写成用户可观察行为（相关技术在 design）；DB migration/security 属于可验证系统约束，需各自 spec。

建议 capability 目录命名：workflow-management、session-graph、structured-decisions、implementation-gates、handoff-artifacts、branch-inheritance、session-integration、persistence-migration、comparison、templates、lifecycle-release、security。每阶段逐步建立 specs，不需一次写完全部实现。

## 5. 阶段交接提示

```text
请阅读现有 OpenSpec specs、归档的变更、docs/development/RUNTIME-REPORT.md 与当前项目设计。
本次只推进 docs/development/DEVELOPMENT-PLAN.md 的 P<n>（<change-slug>）。
核对前置门禁，列出关联 FR/Q/T/AT；如存在未完成的阻断先报告。
创建 proposal/design/specs/tasks，先不要实现，等待确认。
不得无依据修改 Q-001～Q-023 或已验收快照/持久化规则；
如需要改变需求，明确提出影响、备选及推荐。
```

## 6. 发布阶段

实机 P7 通过后，确认 npm/GitHub 名称、版本、授权账号及兼容矩阵。发布前先 npm pack --dry-run（或实际验证的 build/pack 流程）、安装待发布 tarball 测试；发布 README/CHANGELOG/MIT 及第三方许可证。用户确认后才进行网络公开发布。项目设计不是已建仓库，以上步骤不创建 GitHub 仓库或 npm 包。
