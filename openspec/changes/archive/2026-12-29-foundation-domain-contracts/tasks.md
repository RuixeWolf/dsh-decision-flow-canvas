# Tasks

## 1. 工程基线、许可证与 CI

- [x] 1.1 创建根产品包元数据（名称、0.1.0、private、MIT、`type: module`、`packageManager: pnpm@12.29.0`、Node >=24.22.3）、`.editorconfig` 对齐以及 `pnpm-lock.yaml`；验证 `pnpm install --frozen-lockfile` 成功、`pnpm ls --depth -1` 只包含产品包且未改动 `probes/runtime/`。
- [x] 1.2 配置 TypeScript strict/ESM/NodeNext、ESLint、Vitest 单项目配置、build 脚本和统一脚本入口；验证 `pnpm run typecheck`、`pnpm run lint`、`pnpm run test` 与 `pnpm run build` 在一个最小 smoke 测试下全部退出 0（T1-01）。
- [x] 1.3 新增 MIT `LICENSE`、第三方许可证清单位置和 `src/shared/i18n/` 的 zh-CN/en 消息目录骨架；验证目录键集合一致、重复键拒绝、缺失任一语言条目的 fixture 会使测试失败（T1-01/NFR-05）。
- [x] 1.4 添加 GitHub Actions CI，运行 Windows/Ubuntu 与 Node 24.22.3/26.x 的 typecheck、lint、test、coverage、build；在本地可用的 Node 版本上执行相同命令并验证 workflow 中引用的脚本和文件真实存在，未在远端执行的 CI 结果不得写成已通过（T1-08）。
- [x] 1.5 对账 [RUNTIME-REPORT.md](../../../docs/development/RUNTIME-REPORT.md) 顶部状态与 [DEVELOPMENT-PLAN.md](../../../docs/development/DEVELOPMENT-PLAN.md) 的 P1 门禁说明：记录“用户接受残余限制后的 GO”、P1 为库级基础、AT-26 在 P1 未执行部分顺延；验证不改写归档的 `runtime-probe` 证据且所有相对链接有效。

## 2. 纯领域模型与规则

- [x] 2.1 实现品牌化业务 ID、原生 Session 不透明引用、注入式 ID 生成端口、Clock 端口、revision 与 CAS 校验；验证 ID 唯一且类型不可互换、成功变更 revision 加 1、过期 expectedRevision 返回 CONFLICT_REVISION 且无部分修改（T1-02/AT-17 U）。
- [x] 2.2 实现节点 phase、health、archive、workflow lifecycle 模型和 P1 转换表（含 paused 的 resumePhase、failed 的 failedFrom、completed 终态）；验证每个允许/拒绝分支、completed 不可原地转回、归档不覆盖 phase/health、非 ok health 返回 NODE_UNHEALTHY（T1-02/FR-02/05）。
- [x] 2.3 实现不可变 lineage 校验：同 workflow、非自身、无环、group/stage/parent 约束与复制保留规则；验证跨 workflow、循环、关系变更、复制上下文不一致分别返回 LINEAGE_INVALID 或 RELATION_IMMUTABLE（T1-02/AT-03 U）。
- [x] 2.4 实现只读边投影 `deriveEdges`（solid/dashed 规则、稳定排序、重复 ID 拒绝、永不持久化或接受虚拟边）；验证 AT-02 的 R/A/B/C/D/E 示例与无关同级无边（T1-02/AT-02 U）。
- [x] 2.5 实现复制与派发资格 guard：静止复制、completed + 有效 handoff 派发、无效 handoff/非完成/活动运行的拒绝码、非首选可派发；验证 NODE_BUSY、NODE_NOT_COMPLETED、HANDOFF_INVALID 及非首选场景（T1-02/AT-03 U/AT-17 U）。
- [x] 2.6 实现候选组成员关系、单一首选、组 revision CAS 与首选切换不改变验收/历史/派发资格；验证非成员首选被拒、同一 expectedRevision 竞争只有一个成功、首选变更不影响派发（T1-02/AT-03 U）。
- [x] 2.7 实现结构化决策答案 guard：option 必须存在、custom 非空、一条主要选择、skip/defer 仅限 optional 且 non-blocking 并带原因、required+blocking 不可跳过/延后；验证所有非法答案返回 DECISION_ANSWER_INVALID 或 UNRESOLVED_DECISIONS（T1-02/FR-04）。
- [x] 2.8 实现继承决策只读、本地决策修订失效清单、实施/验收独立 mode 与统一 guard（当前 revision、无未解决阻塞题、manifest/handoff/证据）；验证继承修改被拒、旧 gate 失效且历史快照保留、automatic 模式缺少证据或使用旧 revision 被拒（T1-02/FR-04/FR-05）。

## 3. 共享错误、DTO 与能力报告

- [x] 3.1 定义 P1 错误码联合与错误对象（code、安全类型化 params、内部 cause 引用），并实现构造/序列化边界；验证未知错误码不被当作成功、cause 不进入对外 DTO/日志、所有 spec 引用的错误码均在目录中（T1-02/T1-08）。
- [x] 3.2 用严格 Zod schema 定义 P1 基础 DTO、图投影、错误、能力报告和运行/操作状态 DTO，并推导 TypeScript 类型；验证未知字段、非法 ID/时间/revision、数据库行形状被拒且不调用领域变更，已接受 DTO 可 JSON 往返（T1-08）。
- [x] 3.3 补齐 zh-CN/en 的 P1 错误与能力状态消息目录、占位符参数和转换函数；验证每个错误码两种语言各一条、无重复/缺失 key、用户提供文本不被翻译（T1-01/T1-08/NFR-05）。
- [x] 3.4 实现 P0 证据驱动的能力报告模型与静态 0.4.0-rc.1 报告（yes/partial/no/unknown、限制与证据号）；验证安全 Fork 为 partial、内嵌未验证不为 yes、未运行能力保持 unknown、native jump 不提升内嵌能力（T1-07/T1-08）。

## 4. HostAdapter、fake 与日志

- [x] 4.1 定义 HostAdapter 契约（capabilities、createSession、forkSession、readSession、getRunState、subscribe、followup、cancel、awaitIdle、navigate）与项目自有结果/错误类型，并实现只报告 P0 能力、未接入操作返回 CAPABILITY_UNAVAILABLE 的真实 driver skeleton；验证 skeleton 不导入 Cordis/DSH 类型、不创建 Session、受限 Fork 拒绝界外切点（T1-07）。
- [x] 4.2 实现内存 fake HostAdapter：可注入 capability、ID、时钟、脚本化结果/故障与订阅事件；验证重复运行结果确定、cancellation accepted 不等于 idle、未知运行状态不等于 idle、未知 followup 不自动重发、disposer 幂等、不触碰真实宿主/文件（T1-07/AT-17 U）。
- [x] 4.3 实现权限/缺失会话/未知结果到 PERMISSION_DENIED、MISSING_NATIVE_SESSION、NATIVE_OUTCOME_UNKNOWN 的映射；验证原始宿主异常不泄漏到对外错误，未知结果不产生成功或自动重试（T1-07）。
- [x] 4.4 实现结构化日志端口与最小 JSON sink，仅允许白名单字段；验证标题/目标/问答/文件内容/凭证/绝对路径哨兵不出现、日志 sink 抛错不改变业务结果、错误码与操作 ID 在允许元数据中保留（T1-07/NFR-01/NFR-07）。

## 5. 集成验证与交付记录

- [x] 5.1 添加架构边界测试：`src/domain`、`src/shared` 不导入 `node:*` 或 `@deepseek-ai/*`，P1 基础设施不导入 Cordis/DSH 运行时模块，根 package 无 Cordis/DSH 运行依赖；验证静态检查在故意注入违规导入的 fixture 上会失败、正常源码通过（T1-08）。
- [x] 5.2 汇总运行 `pnpm install --frozen-lockfile`、`pnpm run check`、`pnpm run test:coverage`、`pnpm run build` 的本地结果到开发记录，包含 Node/OS 版本、实际执行的 AT-02/03/17 的 U 部分和 AT-26 非 Desktop 检查；验证报告没有把未执行项写成通过（T1-08/AT-26 部分）。
- [x] 5.3 添加/更新开发者文档（安装、脚本、目录边界、错误码新增流程、能力标志更新规则、P1 验收追踪）；按文档从干净检出的命令逐条执行并验证可复现，确认 `probes/runtime/` 与实机证据未被改写。

## Workflow follow-up

- 向用户展示测试结果与未执行项并取得审阅；满足后按 OpenSpec 流程归档本变更。
- 归档 `foundation-domain-contracts` 后，再应用 `foundation-persistence`；本变更未归档前不得让下游数据库/文件实现复制这些契约或抢先定义冲突类型。
- 若后续证据要求改变已接受 Q-001～Q-023 或 P1 范围，停止并提交明确的范围/决策问题，不静默修改本规范。

## Implementation notes (2026-12-29)

- 全部 24 项任务已完成；范围决策与实现口径对账记录在 `design.md` 的 D3–D7（workflow 完成态拒绝写使用 `INVALID_TRANSITION` 且不新增错误码；仅 provisioning 阶段允许一次 `nativeSessionId` `null`→首次绑定，`bindNativeSession` 与 `assertLineageImmutable` 均执行该校验；门禁/错误 params 与原因码细化；HostAdapter 统一 `HostResult<T>`、`awaitIdle` 返回事实、`subscribe` 返回幂等 disposer；能力报告将 CAP-07 拆为原生跳转 `yes` 与内嵌会话 `unknown`，CAP-11/12 按 P0 最终矩阵为 `partial` 并保留证据与限制）。
- 本地实际执行记录、AT-02/03/17 的 U 部分与 AT-26 非 Desktop 检查见 [docs/development/P1-IMPLEMENTATION-REPORT.md](../../../docs/development/P1-IMPLEMENTATION-REPORT.md)；GitHub Actions 远端矩阵与 Desktop 实机检查未执行，不写成通过。
