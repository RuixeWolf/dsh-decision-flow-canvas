# Design

## Context

动机见 [proposal.md](proposal.md)。变更开始前，产品目录没有源码、根 `package.json` 或测试；当时唯一已接受的规范是 `runtime-compatibility`，P0 目标宿主为 DSH Desktop `0.4.0-rc.1`（Windows x64，Host Node `24.22.3`、Electron `44.11.5`、ABI `149`）。P0 最终治理结论是“用户接受残余限制后的 GO”，但 [RUNTIME-REPORT.md](../../../docs/development/RUNTIME-REPORT.md) 顶部仍残留旧 NO-GO 文案；实现本变更时已一并完成文档对账，不改动归档的 P0 历史证据。

已确认约束：

- P1 按库级基础交付，不包含可安装 Cordis 插件、Remote API 或 UI（Q1/Q9）。
- P0 限制继续有效：CAP-06 只验证安全静默边界 Fork，CAP-07 无公开内嵌会话证据，CAP-10 仍有未测的鉴权后错误与重连路径，CAP-11/12 为 partial。能力报告不得把这些写成完整支持。
- 技术基线见 [TECHNICAL-DESIGN.md](../../../docs/design/TECHNICAL-DESIGN.md)、[DECISIONS.md](../../../docs/design/DECISIONS.md)、[DEVELOPMENT-PLAN.md](../../../docs/development/DEVELOPMENT-PLAN.md) 与 [ACCEPTANCE-TESTS.md](../../../docs/development/ACCEPTANCE-TESTS.md)。

本变更用到的外部资料：

- [Vitest Test Projects](https://vitest.dev/guide/projects.html)：Vitest 3.2 起 `workspace` 已弃用，使用 `projects` 配置；P1 只有一个包，先用单项目配置，不引入无必要的 workspace 分层。
- [Zod documentation](https://zod.dev/)：边界用运行时 schema；`safeParse` 处理预期校验失败，判别联合用于状态/答案 DTO。
- [Node.js v24 `node:sqlite`](https://nodejs.org/docs/latest-v24.x/api/sqlite.html) 与 [SQLite Online Backup API](https://sqlite.org/c3ref/backup_finish.html)：供后续 `foundation-persistence` 参考；本变更不引入 SQLite。

## Goals / Non-Goals

**Goals:**

- 在 `src/domain/` 建立无宿主、无 Node I/O、无数据库依赖的纯 TypeScript 领域模型和 guard，可直接以 Vitest 单测覆盖。
- 在 `src/application/` 定义项目自有的 HostAdapter 端口；在 `src/shared/` 定义 DTO、错误码和 zh-CN/en 消息目录；在 `src/infrastructure/` 只提供 fake 与真实 adapter skeleton。
- 建立可重复验证的工程基线（strict typecheck、lint、测试、覆盖率、CI、锁文件、许可证），且不把探针依赖或宿主内部包带入产品运行依赖。
- 为后续 `foundation-persistence` 与 `foundation-safe-files` 冻结状态、关系、错误与边界类型；本变更不等待数据库或文件库实现。

**Non-Goals:**

- 不创建 SQLite schema、迁移、备份、Session 绑定协调表或 operation journal。
- 不实现 SafeFileStore、路径校验、manifest、staging、snapshot 或文件限额。
- 不接入 Cordis、DSH `sessionController`/工具 guard/Remote API，不生成插件 bundle，不创建真实 Session/Fork，也不做实机 CAP 重验。
- 不实现 P2 的 Workflow 管理/UI、P3 的决策批次与工具、P4 的产物/门禁服务、P5 的复制服务和发布流程。

## Decisions

### D1. 工程与包边界

- 根目录成为产品包：`"name": "dsh-decision-flow-canvas"`、`"version": "0.1.0"`、`"private": true`、`"type": "module"`、`"license": "MIT"`、`"packageManager": "pnpm@12.29.0"`、`engines.node: ">=24.22.3"`。P7 发布前再移除 `private` 并验证发布包；本变更不发布。
- `pnpm-lock.yaml` 入库；`npm`/`yarn` 不作为项目脚本入口。根目录与 `probes/runtime/` 各有自己的包，不建立会吞入探针的 pnpm workspace。
- 开发依赖固定并锁定：TypeScript 6.0.3、Zod 4.6.6（与 P0 探针经验一致）、Vitest、ESLint；TypeScript strict、ESM、`module`/`moduleResolution: NodeNext`。Vitest 与 ESLint 具体版本以 Node `24.22.3` 和 `26.x` 上 smoke 通过后写入锁文件。
- 脚本入口统一为 `pnpm run typecheck`、`pnpm run lint`、`pnpm run test`、`pnpm run test:coverage`、`pnpm run build`、`pnpm run check`（聚合前三者）。`src/domain/` 禁止导入 `node:*`、Cordis、DSH 包或基础设施模块，静态依赖检查作为 CI 测试。
- i18n 文案源放 `src/shared/i18n/`（`zh-CN.json`、`en.json`）；未来 DSH 插件元数据的 `locale/*.json` 在 P2 打包时再生成/维护，避免混淆两套格式。
- CI 使用 `windows-latest` 与 `ubuntu-latest`，Node `24.22.3` 与 `26.x`；不把 CI 通过当作 Desktop 实机证据。完整 AT-26 的安装、升级、重启、卸载仍待后续阶段。

### D2. 模块边界与依赖注入

```text
src/domain/        IDs/types, state transitions, graph, guards, pure validation
src/shared/        error codes, DTO schemas, i18n catalogs, portable types
src/application/   HostAdapter and other ports (no implementation)
src/infrastructure/
  dsh/             fake adapter + real driver skeleton (no DSH imports in P1)
  logging/         logger port/filter implementation (if omitted from application)
src/plugin/        stays empty until P2
```

- 领域层只接受显式事实对象（例如 `{ phase, health, run, writesOpen, handoff, ... }`），不读取进程/宿主/数据库；结果使用判别联合或稳定错误值，不抛原生宿主异常。
- ID 生成、时钟和随机性通过 application 端口注入；领域类型只保存品牌化字符串。业务 ID 为 UUID，native Session ID 为不透明字符串；两者类型不可互换。测试使用确定性 ID/时钟实现，生产实现以后注入 `crypto.randomUUID` 和系统时钟。
- 错误对象包含稳定 `code`、安全类型化 `params` 与可选 `cause` 引用；`cause` 不进入日志/API 输出。错误消息由共享错误目录按 code 映射，不把用户文本拼接成机器码。
- 领域只建立 P1 明确需要的守卫，不提前设计 P2/P3 的 UI 命令 DTO 或 P4 的完整业务服务。HostAdapter 的方法签名只按已验证能力和技术设计 §6 冻结，避免以后改名。

### D3. 状态与转换

- 节点状态采用 `phase`，与 `health`、`archiveAt`、workflow `lifecycle` 正交。`health` 枚举至少包含 `ok`、`native_missing`、`files_missing`、`integrity_mismatch`、`recovery_required`、`incompatible`；非 `ok` 时完整性依赖操作拒绝，具体正常路径由后续服务定义。
- `paused` 保存 `resumePhase`，`failed` 保存 `failedFrom` 与可选错误码；两者都以创建时合法来源为前提，恢复命令才可离开，离开后清空临时来源字段。`archive` 不参与 phase 转换。
- P1 转换表（领域函数与后续 DB 层使用同一表）：

```text
provisioning        -> draft
draft               -> analyzing
analyzing           -> awaiting_decisions | awaiting_implementation
awaiting_decisions  -> analyzing | implementing   (implementing 仅当保存的恢复点)
awaiting_implementation -> implementing | analyzing (拒绝计划)
implementing        -> awaiting_decisions | awaiting_acceptance
awaiting_acceptance -> completed | analyzing | implementing
any nonterminal     -> paused        (仅在宿主/写入确认静止后)
paused              -> resumePhase   (显式恢复)
any nonterminal     -> failed        (已确认失败/中断)
failed              -> failedFrom    (显式恢复；其他修订经复制)
completed           -> terminal      (无原地转出)
```

- 领域转换函数校验来源 phase、额外前置事实（例如进入 `implementing` 前是否有未解决阻塞决策不是纯转换唯一条件，由 gate guard 另检）和 `resumePhase`/`failedFrom` 的合法性。完成节点的锁定由 `assertNodeMutable` 与完成快照 guard 共同表达；修改本地业务内容不得绕过。
- workflow lifecycle `active/completed` 独立于节点 phase：completed workflow 拒绝新增业务写入（实现以 `INVALID_TRANSITION`、`from: workflow:completed`、`to: <写入动作>` 拒绝，不新增错误码）；reopen 只恢复 workflow，不改变 completed 节点不可变。
- 取消/失败/等待不自动等同 idle；领域 guard 接收的是应用层整理后的可信事实（宿主 idle 确认、写入已关闭、无未完成 operation），不由 UI 直接提供。

### D4. 关系、边、候选组与 guard

- 节点创建后不变字段：`workflowId`、`parentNodeId`、`sourceNodeId`、`candidateGroupId`、`stageId`、`nativeSessionId`。`parentNodeId` 与 `sourceNodeId` 独立表达；复制保留 source 的 parent，但只产生一条指向 source 的虚线。`nativeSessionId` 在 provisioning 期间允许从 `null` 首次绑定一次；一旦非空不可替换或清空，原生 Session 缺失时保留原 ID 并把 health 置为 `native_missing`，不自动改绑。
- 关系校验要求 parent/source 存在且属于同一 workflow、不等于自身、组合图无环；复制目标 parent = source.parent、group = source.group、stage = source.stage。根节点允许 parent/source 均为空；根复制 parent 为空、source 为根。P1 不开放额外根任务或未来扩展：`validateNewLineage` 拒绝同一 workflow 的第二个根任务，并要求候选组存在、属于同一 workflow 且其 parent/stage 与候选节点的 parent/stage 一致。
- `deriveEdges(nodes)` 只读：solid iff `parent != null && source == null`；dashed iff `source != null`。输出冻结并按 stable key 排序、重复输入 ID 拒绝；引用必须解析到输入集合内的节点，自引用/悬空引用以 `LINEAGE_INVALID` 拒绝；绝不持久化边或接受虚拟边输入，也不修改输入节点。
- 节点必须属于一个持久候选组。`candidate_groups` 增加 `revision` 字段（技术设计表未列，但 AT-03 的两窗口首选竞争需要）：`preferredNodeId` 可为空或当前成员，切首选以 CAS 增加组 revision 并写审计；首选变更不改验收/历史/其他成员派发资格。非首选 completed 节点可派发。P1 纯领域 CAS 以线性化顺序表达竞争（后到者携带旧 revision 失败）；真正多写者并发条件更新留给 `foundation-persistence` 的存储层测试验证。
- 复制资格事实：源 phase 可为未完成/completed/paused/failed（纯 guard 不把 phase 当作额外门槛，只校验静止事实），但必须 health=ok、无活动运行（queued/running/stopping 拒绝 `NODE_BUSY: active_run`）、运行状态未知也不视为静止（`NODE_BUSY: run_state_unknown`）、写入事务关闭、宿主已 idle、无未完成文件/宿主 operation；未静止拒绝 `NODE_BUSY`。派发资格：源 completed、健康正常、handoff 状态为 valid/frozen 且 manifest 有效并绑定当前决策 revision；非完成 `NODE_NOT_COMPLETED`，不健康 `NODE_UNHEALTHY`，无效/陈旧交接 `HANDOFF_INVALID`（missing/not_finalized/stale/manifest_invalid/stale_revision）。P1 只做纯 guard，具体 coordinator 以后实现。
- 决策 guard：
  - 答案类型 `option | custom | skip | defer`；option 引用存在选项，custom 仅在 `allowCustom=true` 时允许且必须非空，一条决策只能一个主要选择；skip/defer 仅限 optional 且 non-blocking，并必须带非空原因（defer 必须原因；skip 也保留原因）；required+blocking 永不允许 skip/defer；note 可选、空 note 合法且保留原文。
  - 继承项只读（`DECISION_READONLY`）；继承逻辑不在 P1 持久化，由来源快照提供的只读记录驱动 guard。修改本地决策通过决策 revision CAS 递增 revision，并在 append-only `history` 保留修改前版本；对绑定旧 revision 的 implementation/acceptance gate、manifest、handoff 返回失效/stale 清单（不删除历史或既有快照）；P1 不实现写库，但必须能表达“旧 revision 门禁失效、历史保留”。
  - 门禁要求：implementation 输入含 decisionRevision、计划摘要、未解决阻塞决策集合；acceptance 输入含 manifest 有效/当前、handoff 有效、验收证据；两种 mode 独立默认 manual，且所有 guard 对 automatic 同样适用。节点 gate 请求的 `expectedRevision` 不匹配返回 `CONFLICT_REVISION`，已完成节点返回 `NODE_LOCKED`；未解决阻塞决策返回 `UNRESOLVED_DECISIONS`；实施计划/验收证据/manifest 绑定旧决策 revision 或验收证据/当前 manifest 缺失、被拒、陈旧返回 `GATE_STALE`（带具体 reason）；handoff 无效返回 `HANDOFF_INVALID`。mode 只记录在批准结果中，不跳过任何检查，也不自动选择推荐项。
  - 决策回答/修订函数只处理决策聚合本身，不读取节点 phase；应用/服务层 MUST 先以 `assertNodeActionAllowed`（或 `assertNodeMutable`）拒绝 completed 节点，再调用 `answerDecision`/`reviseLocalDecision`。P1 由 `completed-lock` 与 `gates` 测试覆盖锁 guard 及 gate 行为，真实服务层组合测试留给 `foundation-persistence`/后续服务实现。
- 健康检查与非 ok 状态的拒绝统一为 `NODE_UNHEALTHY`；运行中/写入未关闭为 `NODE_BUSY`；不可变关系为 `RELATION_IMMUTABLE`；非法关系为 `LINEAGE_INVALID`；非法转换 `INVALID_TRANSITION`；完成原地修改 `NODE_LOCKED`。错误码表在 D5 冻结，后续新增码只加不改。

### D5. 错误、DTO 与能力契约

- **错误码（P1 目录）**：`INVALID_REQUEST`、`INVALID_TRANSITION`、`RELATION_IMMUTABLE`、`LINEAGE_INVALID`、`CANDIDATE_GROUP_INVALID`、`CONFLICT_REVISION`、`NODE_BUSY`、`NODE_UNHEALTHY`、`NODE_NOT_COMPLETED`、`NODE_LOCKED`、`HANDOFF_INVALID`、`DECISION_ANSWER_INVALID`、`UNRESOLVED_DECISIONS`、`DECISION_READONLY`、`GATE_STALE`、`CAPABILITY_UNAVAILABLE`、`PERMISSION_DENIED`、`MISSING_NATIVE_SESSION`、`NATIVE_OUTCOME_UNKNOWN`。错误码是机器协议的一部分，不随语言变化。
- **DTO**：所有 P1 边界 schema 使用 `z.strictObject`/严格判别联合，拒绝未知字段；ID 字段校验非空字符串品牌，时间/时间戳用 ISO 字符串，不把 `Date`、`Error`、数据库行或宿主对象放进 DTO。`safeParse` 失败映射到 `INVALID_REQUEST`，不调用领域变更。P1 DTO 只覆盖领域快照/命令所需的基础形状、图投影、能力报告、错误和操作状态；后续功能各自添加命令 DTO。
- **国际化**：错误目录以 `error.<CODE>` 为 key，zh-CN/en 各有完整条目和参数占位；测试检查 key 集合完全一致、重复 key 拒绝、用户内容不翻译。模块加载时不要求宿主 locale；应用层决定 locale，缺失时回退 en，P1 只提供查表函数。
- **能力报告**：状态为 `yes | partial | no | unknown`，并包含 `hostVersion`、证据编号、`limits`。`yes` 仅表示该能力在 `limits` 声明的已验证范围（例如探针路径、本机目标版本）内成立，不代表无保留的完整能力；核心行为未验证、仅部分路径成立或缺少证据的能力保持 `partial`/`unknown` 且 MUST NOT 标为 `yes`，限制非空并附相对证据引用。P1 的已核对静态报告（按语义能力键组织，共 14 项）为：Host Sessions/CAP-03 yes；作用域工具/提示词 CAP-04 yes（仅探针路径）；持久等待/单次恢复 CAP-05 yes（探针范围）；写入/completed guard CAP-08 yes（受限 H1 工具面，不等于 OS 绝对隔离）；SQLite CAP-09 yes（Host 内置，P1 不实现）；安全 Fork CAP-06 partial（仅静止已提交边界）；CAP-07 拆成 `host.nativeJump`（原生跳转 yes）与 `host.embeddedConversation`（内嵌会话 unknown，未验证）；Remote CAP-10 partial；CAP-11/CAP-12 按 P0 最终矩阵为 partial（分别仅验证非活跃探针自有 Session 删除/外部移除检测、同包合成绑定升级；活动 Session 安全删除/缓存一致性、真实产品历史与原生 Session 绑定升级仍未验证），保留限制与 P0 证据引用，并标注 P1 不实现其产品功能。证据引用均为仓库相对路径且可追溯至 P0 报告/证据文件；本轮未新增任何实机能力。能力标志只能按证据更新。
- **HostAdapter 端口**：包括 `capabilities()`、`createSession`、`forkSession`、`readSession`、`getRunState`、`subscribe`、`followup`、`cancel`、`awaitIdle`、`navigate`；全部使用项目自有类型。除 `capabilities()` 直接返回能力报告外，所有操作统一返回 `HostResult<T>`（项目自有判别联合，失败携带稳定 `AppError`）；`readSession` 是可空查询，缺失时返回 `ok(null)`，其余需要已存在会话的操作返回 `MISSING_NATIVE_SESSION`；`cancel` 的 accepted 结果（`{ accepted: true }`）与 idle 事实分离；`awaitIdle` 返回 `{ confirmed, writesClosed, runState }` 事实而非把等待等同于 idle；`getRunState` 不把未知映射为 idle（未知状态保持 `unknown`）；`subscribe` 返回 `HostResult<Unsubscribe>`，成功时 disposer 幂等。P1 真实 skeleton 报告 P0 静态能力，所有未接入宿主调用以 `CAPABILITY_UNAVAILABLE` 拒绝（Fork 界外切点先以 `cut_point_outside_verified_boundary` 拒绝），不做 Cordis/DSH import、不创建 Session。fake 在内存中按注入的 capability/native ID/clock/outcome/fault/订阅事件工作，并实现同一能力门禁与错误映射；不触碰真实宿主或文件。
- **错误与 DTO 实现口径**：19 个错误码保持冻结；`ErrorParamsMap` 按 code 定义精确参数键，`validateErrorParams` 只接受 JSON 原语（string/number/boolean/null）并校验枚举/范围，未知 code、额外字段、`cause` 注入均被拒绝。`AppError` 的 `cause` 保存在私有字段，仅可通过 `getInternalCause()` 访问，不进入 `toErrorDto`、`JSON.stringify`、日志或本地化消息。i18n 目录以 `error.<CODE>` 为 key（与错误码一一对应），能力状态/名称另设 key；翻译只替换占位符，不翻译用户提供的参数值。

### D6. 结构化日志

- 先定义日志端口与记录形状，再提供最小 JSON sink；记录字段采用白名单构造而非任意对象序列化：`timestamp`、`level`、`event`、`code`、`operationId`、`workflowId`、`nodeId`、`nativeSessionId`（仅 ID，必要时按后续策略省略）、`phase`、`health`、`revision`、`pathKey`（相对键）、`result`。
- 永不记录：标题/目标/任务文本、prompt、决策问题/答案/note、文件内容、工具输入输出、凭证、绝对用户路径、原始宿主异常消息。P1 测试用哨兵内容验证不会出现在 sink。sink 抛错被隔离，不改变业务结果；日志失败可返回 `undefined`，不吞业务错误。
- 后续可追加脱敏诊断/用户选择导出，不改变默认最小化行为；本变更不写日志文件。

### D7. 验证与可追溯

- 单元测试按能力分文件：`ids/revision`、`state transitions`、`lineage/edges`、`copy/dispatch`、`candidate group`、`decision/gate guards`、`capability report`、`adapter fake`、`errors/DTO`、`logging redaction`。测试使用确定性 ID/时钟，不依赖真实 DSH。
- 静态边界测试确保 `src/domain/` 与 `src/shared/` 不导入 `node:*`、裸 Node 内建模块或 `@deepseek-ai/*`、Cordis、Electron（共享层只允许依赖 `zod` 与自身；目录为纯 JSON 静态导入，不读文件）；`src/application/` 只依赖自身/领域/共享；`src/infrastructure/` 仅允许 `node:crypto` 且不导入任何 Cordis/DSH/Electron 宿主运行时模块；`src/infrastructure/dsh/` 的 fake 与 skeleton、日志模块不导入任何 `node:*` 模块，不触碰真实宿主或文件。静态检查器用故意违规的 fixture 验证会失败，并在真实源码上通过；根包 `dependencies` 只有 `zod@4.6.6`，无 Cordis/DSH 运行依赖，P1 不创建 `src/plugin/`。
- 验证命令：`pnpm install --frozen-lockfile`、`pnpm run check`（typecheck + lint + test）、`pnpm run test:coverage`、`pnpm run build`。实际执行记录写在 [docs/development/P1-IMPLEMENTATION-REPORT.md](../../../docs/development/P1-IMPLEMENTATION-REPORT.md)；本机可用 Node 为 v26.8.2，GitHub Actions 的 Node 24.22.3/26.x × Windows/Ubuntu 矩阵在本地未在远端执行，未把工作流定义写成已通过；不使用 Desktop 实机结果作为本变更的通过证据，也不声称 AT-26 完整通过。

| 交付                            | 任务  | 验收/测试                                              |
| ------------------------------- | ----- | ------------------------------------------------------ |
| 工程基线、MIT、i18n、CI         | T1-01 | 锁文件、typecheck/lint/test、license、双语 key 校验    |
| 领域模型与 guard                | T1-02 | AT-02/03 的 U 部分；AT-17 的 U 部分；决策/门禁场景单测 |
| HostAdapter/fake/skeleton、日志 | T1-07 | 能力门槛、未知结果不重发、disposer 幂等、日志脱敏      |
| DTO/能力标志/CI 收尾            | T1-08 | 严格 schema、错误目录、CI 矩阵、静态依赖检查           |

`AT-26` 在本变更只覆盖非 Desktop 检查（本地包元数据、双语字典、测试/CI、无敏感文件）；完整 Desktop 生命周期必须在后续阶段执行，不把本变更标为 AT-26 全通过。

## Risks / Trade-offs

- **领域模型与 P3/P4 真实需求漂移** → 只冻结已由 Q/FR/AT 明确的 invariant，把服务编排和未决策略留在后续变更；决策/门禁 guard 以事实对象输入，避免绑定未来存储形状。
- **HostAdapter 契约过早过宽** → 只覆盖技术设计已列方法及 P2 立即需要的会话操作；内嵌、删除、权限配置等扩展留给有证据的后续变更，能力报告明确限制。
- **P0 文档仍显示旧 NO-GO** → 在本变更实现任务中修正报告顶部和开发计划 P1 门禁措辞，归档证据不改；审阅者必须能区分历史记录与当前治理结论。
- **开发依赖与宿主运行时不同** → P1 单测运行于 Node 24.22.3/26.x，但不声称在 Host 中加载；P2 打包后还必须按 P0 方法做实机加载验证。
- **错误目录/日志规则日后被绕过** → 以集中目录、静态导入检查、敏感哨兵测试和代码评审共同约束；后续模块只能新增错误码，不能静默复用不同语义。

## Migration Plan

本变更没有持久化数据或运行时迁移。实现后：

1. 开发者执行 `pnpm install`（生成/更新锁文件后 CI 用 `--frozen-lockfile`）并运行 `pnpm run check`。
2. 同一提交内完成 P0 报告与 P1 门禁的文档对账；不得修改已归档 `runtime-probe` 历史产物。
3. 本变更验证并归档后，再使用 `foundation-persistence`；若需回退，在未产生产品数据库前回退本提交即可，不涉及数据降级。

## References

- [Vitest Test Projects](https://vitest.dev/guide/projects.html)（仅采用当前单项目配置；不启用已弃用的 workspace 别名）
- [Zod documentation](https://zod.dev/)（`safeParse`、判别联合与严格对象校验）
- [Node.js v24 SQLite](https://nodejs.org/docs/latest-v24.x/api/sqlite.html)（后续变更；本变更不实现）
- [SQLite Online Backup API](https://sqlite.org/c3ref/backup_finish.html)（后续变更；本变更不实现）
