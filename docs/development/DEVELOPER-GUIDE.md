# 开发者指南（P1 库级基础与 P2 基础层/工作流看板）

本指南面向 `dsh-decision-flow-canvas` 的开发与验收。P1 交付了可独立测试的库级基础（领域契约、SQLite 持久化与 SafeFileStore 文件安全）；P2 基础层 `foundation-plugin-runtime`（2026-12-30 归档前实现）已把根包变为可安装的 DSH Desktop `0.4.0-rc.2` Host/Client bundle，保留 `./library` 库入口，并加入只读 `decisionFlow` Remote 查询、公开 Host 集成端口、Client 自检面板与空的 React Flow 13.1.0 兼容性画布。P2 工作流/看板变更 `workflow-board-sessions` 已在此基础上实现工作流创建/列表/详情、初始根 provisioning 与只读原生 Session 绑定、React Flow 只读看板/详情与原生跳转，并在真实 rc.2 Desktop 上完成实机验收；实现、证据与剩余边界见 [P2-WORKFLOW-BOARD-REPORT.md](P2-WORKFLOW-BOARD-REPORT.md)。产品范围与已确认决策见 [PRD.md](../design/PRD.md)、[DECISIONS.md](../design/DECISIONS.md) 与 [TECHNICAL-DESIGN.md](../design/TECHNICAL-DESIGN.md)；SQLite 运维与恢复见 [PERSISTENCE.md](PERSISTENCE.md)；文件安全边界、staging/快照与恢复见 [FILE-SAFETY.md](FILE-SAFETY.md)；P2 实机证据与限制见 [P2-FOUNDATION-REPORT.md](P2-FOUNDATION-REPORT.md) 与 [P2-WORKFLOW-BOARD-REPORT.md](P2-WORKFLOW-BOARD-REPORT.md)。

## 安装与冻结锁文件

要求：

- Node.js `>=24.22.3`（目标宿主 DSH Desktop `0.4.0-rc.2` 的内嵌 Node 为 `24.22.3`；本机开发可用 Node `26.x`）
- pnpm `12.29.0`（由根 `package.json` 的 `packageManager` 固定）
- 单元/集成测试只使用 fake 宿主、临时目录与临时 SQLite，不需要 DSH CLI/Web；P2 实机复核需要官方 DSH Desktop `0.4.0-rc.2`

在仓库根目录执行：

```powershell
pnpm install --frozen-lockfile
pnpm run check
```

- 根 `pnpm-lock.yaml` 已入库并固定全部直接/间接依赖；提交前必须保持 `pnpm install --frozen-lockfile` 通过。
- 根 `pnpm-workspace.yaml` 仅由 pnpm 12 写入 `minimumReleaseAgeExclude` 供应链例外与 `allowBuilds`（允许 esbuild 构建脚本），不含 `packages:`，不会把 `probes/` 纳入产品工作区。
- `pnpm-workspace.yaml` 固定 `autoInstallPeers: false`：`@deepseek-ai/dsh-home-paths` 与 `@deepseek-ai/dsh-typert-protocol` 声明了 peer；P2 把 `@deepseek-ai/cordis@4.3.0` 与 `@deepseek-ai/dsh-typert-protocol@0.4.0-rc.2` 显式列为运行时依赖，并把协议的 `@deepseek-ai/dsh-error` peer 作为开发依赖（仅测试/开发解析，Host 运行时由 DSH 提供）。Vite 作为 Vitest 的显式 devDependency 固定为 `8.4.6`。
- `probes/runtime/` 是 P0 探针的独立包，有自己的 `package.json`、`pnpm-workspace.yaml` 和 `pnpm-lock.yaml`；`probes/p2-foundation-check/` 是 P2 一次性验证 bundle（`engines.dsh: 0.4.0-rc.2`，复用构建后的 `dist/plugin/host/*`）。不要在产品根目录安装或修改它们的依赖，也不要把探针依赖带入根产品包。
- 含原生二进制/平台的依赖只在产品根锁文件解析；本阶段不使用 `npm` 或 `yarn`。

## 脚本入口

所有验证通过根 `package.json` 的脚本执行：

| 脚本                            | 命令                                                                            | 作用                                                                                                                                                                                                                                                                                         |
| ------------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm run typecheck`            | `node scripts/generate-typert.mjs --quiet && tsc -p tsconfig.json --noEmit`     | 先生成 Typert 契约到 `lib/`，再执行 TypeScript 6.0.3 strict + ESM/NodeNext 全量类型检查（源码、Client tsx、测试与 Vitest 配置）                                                                                                                                                              |
| `pnpm run format`               | `prettier --write .`                                                            | Prettier 3.10.3 格式化（含导入排序与 Tailwind 类名排序插件）；忽略 `dist`、`.dist-*`、`lib`、`.build`、`.typert-work*` 与 `coverage`                                                                                                                                                         |
| `pnpm run format:check`         | `prettier --check .`                                                            | 非修改性格式检查；`check` 与 CI 的第一道门禁                                                                                                                                                                                                                                                 |
| `pnpm run lint`                 | `eslint --fix .`                                                                | ESLint 10 flat config + typescript-eslint 推荐规则；自动修复可修复项；禁止 `any`、`console`，强制 type import（覆盖 `.ts` 与 `.tsx`）。只读检查用 `pnpm exec eslint .`                                                                                                                       |
| `pnpm run test`                 | `vitest run`                                                                    | Vitest 5 单项目配置（jsdom 仅用于 Client 组件测试），运行 `tests/**/*.test.ts` 与 `tests/**/*.test.tsx`                                                                                                                                                                                      |
| `pnpm run test:coverage`        | `vitest run --coverage`                                                         | v8 覆盖率并应用 `vitest.config.ts` 阈值（statements/functions/lines ≥85%，branches ≥80%；包含 `src/**/*.ts` 与 `src/**/*.tsx`）                                                                                                                                                              |
| `pnpm run typert:generate`      | `node scripts/generate-typert.mjs`                                              | 在唯一临时 `.typert-work-*/` 工作区用官方 `@deepseek-ai/dsh-typert-generator@0.4.0-rc.2` 生成 Host/Client Typert 契约并回写 `lib/typert.host.*`、`lib/typert.remote-client.*`；工作区锁串行化 `lib/` 写入                                                                                    |
| `pnpm run build`                | `node scripts/build.mjs`                                                        | 生成 Typert 契约 → `tsc -p tsconfig.build.json` 编译 Host/库到 `.dist-*/` 暂存目录（`src/client` 由 esbuild 处理）→ 复制迁移 SQL 与双语 JSON → esbuild 打包 `client/client.js`（`window.__ModuleLoader__.load({ id, factory, meta })`，React 外部化，样式内嵌 `meta()`）→ 校验后替换 `dist/` |
| `pnpm run rehearse:persistence` | `node scripts/rehearse-persistence-recovery.mjs`                                | 需先构建；在临时目录用冻结 v1 fixture 演练升级、备份校验、恢复副本、no-op 重开、损坏隔离与缺失库拒绝                                                                                                                                                                                         |
| `pnpm run check`                | `pnpm run format:check && pnpm run typecheck && pnpm run lint && pnpm run test` | 聚合提交前检查（`lint` 会写回可修复项）                                                                                                                                                                                                                                                      |

根包入口按 P2 迁移：`.` → `dist/plugin/index.js`（Host Cordis 插件入口），`./library` → `dist/index.js`（P1 库入口），`./client` → `dist/client/client.js`，`./types` → `dist/shared/remote/types.*`，`./typert`/`./remote` → `lib/typert.host.*`/`lib/typert.remote-client.*`；`dist/`、`lib/`、`.dist-*/`、`.build/`、`.typert-work-*/` 均被 `.gitignore` 忽略。构建后可用 `node -e "import('./dist/index.js')"` 对库入口做最小加载冒烟（仅验证 ESM 与 JSON 目录在 Node 中可加载，不等同于宿主内加载；Host 插件入口的运行时导入依赖 DSH 安装提供的协议 peer）。

CI 定义在 [.github/workflows/ci.yml](../../.github/workflows/ci.yml)：`windows-latest` 与 `ubuntu-latest` × Node `24.22.3` / `26.x`，依次执行冻结安装、build、typecheck、lint、test、test:coverage（先 build 以便构建产物测试观察真实的 `dist/` 与 `lib/`）。远端 CI 是否通过只能以实际 Actions 结果为准；本地文档记录必须明确“未在远端执行”，不能把工作流存在写成 CI 通过。

## 目录与依赖边界

```text
src/
  domain/          纯领域模型、状态转换、lineage、只读边、决策/门禁 guard、completed 锁
  shared/          可移植类型、错误码与 AppError、Zod DTO、i18n 目录、能力报告；remote/ 为浏览器安全封闭 Remote DTO、校验、generation 守卫与 decision-flow/* 错误映射
  application/     端口与契约（Clock、IdGenerator、Digest、HostAdapter、Logger、OperationFilePort）、能力门禁辅助、persistence 协调/恢复服务
  infrastructure/
    db/            SQLite 连接工厂、路径服务、迁移与校验和、在线备份、ledger、repository、migrator、operation 恢复服务
    fs/            SafeFileStore（授权根、路径策略、链接/身份、manifest、staging/发布、快照、journal 集成、恢复与 operation 文件端口）
    crypto/        SHA-256 摘要端口实现
    dsh/           HostAdapter fake、真实 driver skeleton、宿主失败映射（不含 Cordis/DSH 导入）
    ids/           UUID 业务 ID 生成器（node:crypto）
    logging/       allowlist 结构化日志与最小 JSON Lines sink
    time/          系统时钟
  plugin/          Host Cordis 插件入口（DecisionFlowService：只读 decisionFlow.status）、remote-errors；host/ 为真实 rc.2 公开服务适配器（host-runtime、host-adapter、enclosure、session-primitives）
  client/          Client 模块入口（声明 inject：theme/slots/locale/remote，$mount 生成 Remote contribution 后以 remote:decisionFlow 注入子作用域）、apply/slot 生命周期、api generation 守卫、i18n 字典、FoundationPanel、空的 React Flow FoundationCanvas
  index.ts         库入口（仅重导出）
scripts/           生成 Typert 契约（generate-typert.mjs）、完整构建（build.mjs）、迁移 SQL 构建复制、v1 fixture 生成、持久化恢复演练
tests/
  unit/            领域、DTO、错误、能力报告、fake/skeleton、日志、架构边界与基线测试；remote-boundary（Remote DTO/校验/错误/generation）、plugin-service（Host status 处理器）、client-shell.tsx（字典/Client API/slot/组件/渲染器失败路径，jsdom）
  integration/plugin/ host-adapter（能力/版本/服务门禁、Workspace/Session/只读/目录/沙箱/脱敏）、session-primitives（create→prepare 组合与不重试）、build（构建产物/生成契约/单文件 Client/meta 样式）
  integration/db/  临时文件 SQLite、schema/约束、repository、迁移/备份/故障注入/双进程/fixture 测试
  integration/fs/  SafeFileStore 路径/授权根/扫描/staging/发布/快照/锁定/journal 恢复/分支测试
  integration/recovery/ Session 绑定协调/对账/重建、operation journal/恢复/清理/guard 测试
  fixtures/db/     冻结 v1 Workflow SQLite fixture 与 provenance
  workers/         双进程迁移/CAS 测试的独立 Node 子进程脚本（.mjs）
  helpers/         确定性夹具与静态边界检查器
```

强制边界（由 [architecture.test.ts](../../tests/unit/architecture.test.ts) 静态检查源码与故意违规 fixture，并在 CI 执行）：

- `src/domain/` 与 `src/shared/` 禁止导入 `node:*`（或裸 Node 内建模块）、`@deepseek-ai/*`、`cordis`/`@cordisjs/*`、`electron`。
- `src/domain/` 只能导入 `src/domain/` 与 `src/shared/`；`src/shared/` 只能导入自身与 `zod`；`src/application/` 只能导入 `application/domain/shared`；`src/infrastructure/` 可导入基础设施自身与应用/领域/共享。
- infrastructure 的 Node 内建白名单按目录收窄：`src/infrastructure/db/` 允许 `node:crypto|node:fs|node:fs/promises|node:path|node:url|node:sqlite`；`src/infrastructure/fs/` 允许 `node:crypto|node:fs|node:fs/promises|node:path`（仅用 Node 内置模块生成哈希/随机 stagingId 与文件 I/O）；其他 infrastructure 仅允许 `node:crypto`。
- `@deepseek-ai/dsh-home-paths` 只允许在 `src/infrastructure/db/paths.ts` 导入；其他 `@deepseek-ai/*`、Cordis 与 Electron 在源码和产品依赖中禁止。
- `src/plugin/`（Host 层）只允许 Node 内建白名单（`node:fs`/`node:path`/`node:crypto`/`node:os`/`node:url`）与官方白名单包 `@deepseek-ai/cordis`、`@deepseek-ai/dsh-typert-protocol`、`@deepseek-ai/dsh-home-paths`，并可导入 `src/plugin`/`src/application`/`src/domain`/`src/shared`；禁止 `@deepseek-ai/dsh-api-gateway` 等宿主内部/非白名单包、`electron` 与 Node 子进程模块。`src/plugin/host/` 只通过 `ctx.get(name)` 读取公开 Cordis 服务，不读宿主私有文件或数据库。
- `src/client/`（Client 层）只允许导入 `src/client/`、`src/shared/`、生成的 `lib/` Remote contribution，以及浏览器安全外部包 `react`、`react/jsx-runtime`、`react-dom`、`react-dom/client`、`@xyflow/react`；禁止任何 `node:*`、`@deepseek-ai/*` 与宿主/基础设施层导入。生成的 `lib/typert.remote-client.js` 由 esbuild 打进单一 Client bundle，React 系列保持外部（宿主模块表）。
- `src/infrastructure/dsh/` 的 fake 与 skeleton、`src/infrastructure/logging/` 不导入任何 `node:*`，不触碰真实宿主、文件系统或网络。fake 只在内存中维护会话/运行/订阅状态。
- 根 `package.json` 的 `dependencies` 固定为 `zod@4.6.6`、`@deepseek-ai/cordis@4.3.0`、`@deepseek-ai/dsh-home-paths@0.4.0-rc.2`、`@deepseek-ai/dsh-typert-protocol@0.4.0-rc.2`；`devDependencies` 固定 `@deepseek-ai/dsh-typert-generator@0.4.0-rc.2`、`@deepseek-ai/dsh-error@0.4.0-rc.2`、`@xyflow/react@13.1.0`、React/React DOM 19.3.1、esbuild 0.28.2、jsdom 31.3.0 及工具链版本。不得添加 Electron、其他 `@deepseek-ai/*` 或探针包；探针/验证 bundle 不进入产品包 `files`。
- 错误和 DTO 边界不得携带数据库行、`Date`、`Error`、宿主对象、原始异常消息或内部 `cause`。

## 新增错误码流程

错误码是机器协议的一部分，不随语言变化，也不得改变既有码的语义。P1 目录在 [error-codes.ts](../../src/shared/errors/error-codes.ts)（41 个码；`foundation-persistence` 追加 12 个持久化/迁移/绑定/恢复码，`foundation-safe-files` 追加 10 个文件安全码）。新增错误码时：

1. 在 `ERROR_CODES` 追加新码；不要重命名、复用或删除既有码。
2. 在 `ErrorParamsMap`、`ERROR_PARAM_KEYS` 与 `validateErrorParams` 中定义并校验该码的**安全类型化参数**（仅字符串/数字/布尔/null 原语；禁止对象、原始异常、`cause`、用户标题/答案/文件内容）。优先使用已声明的封闭枚举/原因码。
3. 在 `src/shared/i18n/zh-CN.json` 与 `en.json` 各加一条 `error.<CODE>`，占位符必须与该码声明的参数键完全一致；两份目录键集合必须完全相同。
4. 更新 `tests/unit/errors.test.ts` 与 `tests/unit/i18n.test.ts` 的样例参数表，并补充领域/适配器失败路径测试；新错误码应出现在引用它的 delta spec 中，且 spec 扫描测试会检查引用码都在目录内。
5. 若需要新增原因枚举，加入 `src/shared/vocabulary.ts`（并同步 DTO schema/日志校验所需的 allowlist），不要在各层私造字符串。
6. 运行 `pnpm run check`、`pnpm run test:coverage` 与 `pnpm run build`，并在变更记录中说明新增理由。凡会改变本地化占位符的，同时更新失败 fixture 的验证用例。

`foundation-persistence` 追加：`PERSISTENCE_BUSY`、`OPERATION_IDEMPOTENCY_CONFLICT`、`OPERATION_STATE_INVALID`、`RECOVERY_REQUIRED`、`SCHEMA_VERSION_UNSUPPORTED`、`MIGRATION_FAILED`、`MIGRATION_CHECKSUM_MISMATCH`、`MIGRATION_LOCK_TIMEOUT`、`DATABASE_MISSING`、`DATABASE_CORRUPT`、`NATIVE_SESSION_ALREADY_BOUND`、`BINDING_REGISTRY_INCOMPLETE`；安全参数与中英文条目见 [PERSISTENCE.md](PERSISTENCE.md)。

`foundation-safe-files` 追加：`PATH_UNSAFE`、`FILE_LINK_UNSAFE`、`FILE_LIMIT_EXCEEDED`、`FILE_CHANGED`、`FILE_INTEGRITY_MISMATCH`、`FILE_LOCKED`、`DESTINATION_EXISTS`、`CROSS_VOLUME_UNSUPPORTED`、`STAGING_OWNERSHIP_INVALID`、`FILE_IO_FAILED`；参数只含安全原因枚举、相对目标 path key 或安全数字，原始 OS 文本/绝对路径不进入错误参数，详见 [FILE-SAFETY.md](FILE-SAFETY.md)。

错误对象 `AppError` 只序列化 `{ code, params }`；内部 `cause` 保存在私有字段，只能通过 `getInternalCause()` 用于测试/内部诊断，不得进入 DTO、日志或本地化消息（`toErrorDto`、`JSON.stringify` 与日志 allowlist 均有测试守卫）。

## 能力标志更新规则

`src/shared/capability-report.ts` 现在是**证据驱动**的静态 DSH Desktop `0.4.0-rc.2`（Windows x64，`basis: 'p2-foundation'`）能力报告 `createCapabilityReport()`，状态仅为 `yes | partial | no | unknown`；`createRc1HistoricalCapabilityReport()` / `createP0CapabilityReport()` 仅保留为历史 rc.1 快照（`basis: 'p0-runtime-probe'`），不用于当前目标门禁：

- 只有被实际执行并有可复查证据记录的能力才能标 `yes`；证据引用必须是仓库内相对路径（不得绝对路径），且 `tests/unit/capability.test.ts` 会检查所有 `evidenceRefs` 指向的文件真实存在。
- `partial` / `no` / `unknown` 必须带非空 `limits` 说明；DTO 校验也会拒绝缺少限制或证据的非 `yes` 报告。
- `yes` 只用于在报告所指目标版本（当前 `0.4.0-rc.2`）上实际执行并记录证据的能力：`host.environment` 与 `host.sessions`（rc.2 Host 实机复核）。`host.bundleLifecycle` 与 `host.remoteApi` 为 `partial`（已执行项与未执行限制分别写明）；`host.safeBoundaryFork` 保持 `partial`，其限制明确写明仅引用历史 rc.1 证据、不是 rc.2 兼容性声明；其余未在 rc.2 执行的能力保持 `unknown` 且不引用 rc.1 证据作为支持。不得为了“看起来完整”提升为 `yes`。
- 原生跳转（`host.nativeJump`）与内嵌会话（`host.embeddedConversation`）必须独立报告；P2 未在 rc.2 重测原生跳转，两者均为 `unknown`。
- 任何标志更新流程：先在 [P2-FOUNDATION-REPORT.md](P2-FOUNDATION-REPORT.md)（或后续阶段报告）记录实际 Desktop 版本、平台、可复现步骤、观测结果、证据路径与限制 → 再改静态报告与对应 `limits`/`evidenceRefs` → 更新能力测试与相关 spec/变更记录 → 运行检查。不得用开发机 Node/mock/fake 结果提升宿主能力；Desktop 实机结论只能来自真实 Desktop 证据。历史 rc.1 证据保持在 [RUNTIME-REPORT.md](RUNTIME-REPORT.md) 与 `evidence/runtime-probe/`，不得改写为 rc.2 结果。
- HostAdapter 方法在运行前必须检查能力报告（`requireHostCapability`）；未接入或超出已验证边界一律返回 `CAPABILITY_UNAVAILABLE`，不得尝试 best-effort 或静默降级。fake 使用与真实契约相同的门禁与错误映射，仅作为测试替身，不提升任何标志。

## P1 验收追踪

P1（`foundation-domain-contracts` 变更）关联 T1-01、T1-02、T1-07、T1-08 的领域/契约/CI 部分，以及 AT-02、AT-03、AT-17 的 U（单元）部分和 AT-26 的非 Desktop 检查。完整执行记录、环境、失败/未执行项见 [P1-IMPLEMENTATION-REPORT.md](P1-IMPLEMENTATION-REPORT.md)。
P1（`foundation-persistence` 变更）关联 T1-03、T1-04、T1-06 的持久化/迁移/恢复部分，以及 AT-03 的 I 部分、AT-14、AT-15 的数据库/fake 宿主部分、AT-17 的 I 部分；完整执行记录见 [P1-PERSISTENCE-REPORT.md](P1-PERSISTENCE-REPORT.md)，运维与恢复步骤见 [PERSISTENCE.md](PERSISTENCE.md)。不使用真实 Desktop Session 或宿主私有数据。

P1（`foundation-safe-files` 变更）关联 T1-05、T1-06 的文件 staged 恢复部分、T1-08 的文件隔离检查，以及 AT-13 的 I 部分（路径/链接/占用/失败恢复）与 AT-15 的文件 staging/恢复分支；完整执行记录、OS/Node 矩阵与 skipped 项见 [P1-SAFE-FILES-REPORT.md](P1-SAFE-FILES-REPORT.md)，契约与运维步骤见 [FILE-SAFETY.md](FILE-SAFETY.md)。AT-13 的 Desktop D 部分、真实 Host guard/Agent 写入隔离仍不在本变更范围。

| 范围                                        | 追踪                                                                                                               | 自动化证据                                                                                                                                                                                                                                                     |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1-01 工程基线/许可证/i18n/CI               | 任务 1.1–1.4；NFR-05/06                                                                                            | `project-baseline.test.ts`、`i18n.test.ts`、`.github/workflows/ci.yml`                                                                                                                                                                                         |
| T1-02 领域模型与 guard                      | 任务 2.1–2.8；AT-17 U；FR-02/03/04/05                                                                              | `ids-revision`、`state-transitions`、`lineage`、`edges`、`copy-dispatch`、`candidate-group`、`decisions`、`gates`、`decision-revision`、`completed-lock` 测试                                                                                                  |
| T1-07 HostAdapter/fake/skeleton、能力、日志 | 任务 4.1–4.4、3.4；NFR-01/07                                                                                       | `host-contract.test.ts`、`fake-adapter.test.ts`、`host-errors.test.ts`、`capability.test.ts`、`logging.test.ts`                                                                                                                                                |
| T1-08 DTO/错误/能力/CI 收尾                 | 任务 3.1–3.3、5.1；AT-26 非 Desktop                                                                                | `errors.test.ts`、`dto.test.ts`、`architecture.test.ts`、`project-baseline.test.ts`                                                                                                                                                                            |
| AT-02 U                                     | R→A/B→C/D/B→E 实线/虚线、无多余边、根复制只有虚线                                                                  | `edges.test.ts`（AT-02 示例与排序/重复 ID/虚拟边）                                                                                                                                                                                                             |
| AT-03 U                                     | 跨 workflow、循环、复制上下文不一致、关系不可变、非成员首选、首选竞争、非首选可派发                                | `lineage.test.ts`、`candidate-group.test.ts`、`copy-dispatch.test.ts`                                                                                                                                                                                          |
| AT-17 U（部分）                             | 乐观 revision/CAS、过期期望拒绝且无部分修改、活动运行复制拒绝；fake 确定性/未知运行状态/disposer 幂等              | `ids-revision.test.ts`、`copy-dispatch.test.ts`、`fake-adapter.test.ts`                                                                                                                                                                                        |
| AT-26 非 Desktop 部分                       | 本地包元数据/锁文件、双语字典、测试/覆盖率/构建/CI 定义、无敏感文件打包                                            | `project-baseline.test.ts`、`i18n.test.ts`、`architecture.test.ts`；CI 仅定义未在远端执行                                                                                                                                                                      |
| T1-03 / AT-03 I                             | 全局库与 Workflow schema/约束/repository、候选组首选 CAS、全局索引缓存、跨 Workflow 绑定                           | `connection-schema.test.ts`、`global-index.test.ts`、`session-bindings.test.ts`                                                                                                                                                                                |
| T1-04 / AT-14                               | 按需迁移、真实 v1 fixture、在线备份、未来版本/校验和/损坏/缺失库拒绝、双进程迁移                                   | `migrations.test.ts`、`migration-process.test.ts`、`rehearse-persistence-recovery.mjs`                                                                                                                                                                         |
| T1-06 / AT-15 / AT-17 I                     | operation journal、幂等/CAS、不跨 I/O 持锁、恢复 evidence、资源清理、节点 guard/取消 idle                          | `operations.test.ts`；最小 staging 适配兼容保留，文件安全与 journal 恢复分支由下一行 `foundation-safe-files` 覆盖                                                                                                                                              |
| T1-05 / T1-06 文件 / T1-08                  | 授权根/路径/链接身份、manifest/canonical/限额、staging/sidecar、无覆盖发布、快照、锁定、journal ownership/恢复分支 | `tests/unit/file-path-policy.test.ts`、`file-manifest.test.ts`、`file-system.test.ts`；`tests/integration/fs/`（`authorized-root*`、`safe-file-scan`、`staging-publish`、`snapshot`、`locked-file`、`file-recovery`、`recovery-edges`、`operation-file-port`） |

P1 本表未覆盖的 AT/任务留给后续阶段（AT-26 的完整 Desktop 安装/升级/重启/卸载与 ZIP、AT-13 Desktop D 部分与真实 Agent/Host guard 文件隔离、真实原生 Session/Fork 调用、产品看板 UI），不在本表宣称通过；SQLite 迁移/恢复与 SafeFileStore 测试只以临时库、临时授权根、fake 宿主与子进程测试为证据，不等同 Desktop 实机证据。P2 基础层 `foundation-plugin-runtime` 已另行交付并在 rc.2 实机复核插件打包/安装/启停、真实 Host 端口接线、只读 Remote、Client 外壳与空 React Flow 画布（见 [P2-FOUNDATION-REPORT.md](P2-FOUNDATION-REPORT.md) 及其未执行限制），不改变 P1 表格的追踪结论。

## 许可证与依赖清单

- 产品许可证为 MIT，全文见 [LICENSE](../../LICENSE)。
- 运行时依赖（P2 起）为 `zod@4.6.6`（MIT，边界 DTO 运行时校验）、`@deepseek-ai/dsh-home-paths@0.4.0-rc.2`（MIT，官方 DSH 数据路径解析）、`@deepseek-ai/cordis@4.3.0`（MIT，Host/Client Cordis 运行时）与 `@deepseek-ai/dsh-typert-protocol@0.4.0-rc.2`（MIT，`@Remote`/`TypertRemoteService`/`RemoteError`）；P1 库入口 `./library` 仍只导入 `zod` 与 home-paths。运行时只允许这些官方白名单包与 Node 内建模块出现在 `src/plugin/`；`src/client/` 只能导入 React、`@xyflow/react`、`src/shared/` 与生成的 `lib/` Remote contribution。
- Client bundle 内置 `@xyflow/react@13.1.0`（MIT）及其传递依赖：`@xyflow/system`、`classcat`、`react-compiler-runtime`、`zustand`（MIT）与 d3 系列 `d3-color`/`d3-dispatch`/`d3-drag`/`d3-interpolate`/`d3-selection`/`d3-timer`/`d3-transition`/`d3-zoom`（ISC）及 `d3-ease`（BSD-3-Clause），并内置已在运行时依赖列出的 `zod@4.6.6`（MIT）与 `@deepseek-ai/dsh-typert-protocol@0.4.0-rc.2`（MIT）；React/React DOM/JSX runtime 外部化，由宿主模块表提供。完整精确版本与许可证见 [THIRD-PARTY-NOTICES.md](../../THIRD-PARTY-NOTICES.md)。开发依赖固定版本（TypeScript 6.0.3 Apache-2.0、Vitest/@vitest/coverage-v8 5.1.2 MIT、Vite 8.4.6 MIT、ESLint 10.17.0 MIT、@eslint/js 10.0.1 MIT、typescript-eslint 8.79.0 MIT、globals 17.15.1 MIT、@types/node 24.19.5 MIT、`@deepseek-ai/dsh-typert-generator@0.4.0-rc.2` MIT、`@deepseek-ai/dsh-error@0.4.0-rc.2` MIT、esbuild 0.28.2 MIT、jsdom 31.3.0 MIT、react/react-dom 19.3.1 MIT、@types/react 19.3.4 MIT、@types/react-dom 19.3.0 MIT），均记录在 [THIRD-PARTY-NOTICES.md](../../THIRD-PARTY-NOTICES.md)。
- 每次增删/升级依赖：更新 `package.json` 固定版本 → `pnpm install` 更新 `pnpm-lock.yaml` → 核对 `pnpm ls --depth -1` 只含产品包 → 更新 `THIRD-PARTY-NOTICES.md` 并核对实际许可证 → 运行 `pnpm install --frozen-lockfile` 与全部脚本。不得把 `probes/runtime/` 或 `probes/p2-foundation-check/` 的依赖复制进产品包；不得新增白名单之外的 Host 侧官方包或任何宿主私有导入。

## P2 插件构建、安装与回滚

P2（`foundation-plugin-runtime`）起，根包 `dsh-decision-flow-canvas` 同时是私有 DSH bundle（未公开发布）：

- `.` 是 Host Cordis 插件入口（`dist/plugin/index.js`，注册只读 `decisionFlow` 服务与 Typert Remote 契约）；
- `./library` 保留 P1 库入口（`dist/index.js`），现有领域/持久化/文件安全导入仍可用；
- `./client` 是单文件 Client 模块（`dist/client/client.js`，以 `window.__ModuleLoader__.load({ id, factory, meta })` 包装，React/React DOM/JSX runtime 来自宿主模块表，React Flow 13.1.0 打进 bundle，React Flow 与产品样式通过 `meta().stylesheets` 交付，不产出独立 CSS 文件）；
- `./types`（共享封闭 DTO）、`./typert` 与 `./remote`（官方 `@deepseek-ai/dsh-typert-generator@0.4.0-rc.2` 生成到 `lib/typert.host.*` 与 `lib/typert.remote-client.*`）、`./locale/*.json`、`./icon`、`./package.json` 与 `cordis.patch.yml` 构成 bundle 元数据；`engines.dsh` 固定为 `0.4.0-rc.2`。

### 构建与检查命令

```powershell
pnpm install --frozen-lockfile
pnpm run build          # 生成 lib/typert.* + tsc 编译 Host/库到 dist/ + 复制迁移/双语 JSON + esbuild Client bundle
pnpm run typecheck      # 先运行 Typert 生成（--quiet），再执行 tsc --noEmit（含 Client tsx 与测试）
pnpm run lint
pnpm run test
pnpm run test:coverage
```

`scripts/generate-typert.mjs` 每次运行都会用 `mkdtempSync` 创建唯一的 `.typert-work-*/` 暂存工作区，把包源码、清单与安装的 `@deepseek-ai/dsh-typert-protocol` 源码复制进去（官方生成器只识别 `<root>/packages` 下的注册包），生成后回写 `lib/` 并在 `finally` 中删除暂存目录（`--keep` 调试时保留）。`scripts/generate-typert.mjs` 与 `scripts/build.mjs` 通过 `.build/workspace.lock` 串行化共享输出写入；`build.mjs` 在 `.dist-*/` 私有目录（与 `dist/` 同深度以保持 source map 相对路径有效）完成编译、复制、打包与断言后才以 `dist/` 原子替换发布，失败时保留上一次有效的 `dist/`。`lib/`、`dist/`、`.dist-*/`、`.build/`、`.typert-work-*/` 均在 `.gitignore` 中。`pnpm pack --dry-run`/`npm pack --dry-run --json` 只能包含 `package.json#files` 列出的 `dist`、`lib`、`locale`、`icon.svg`、`cordis.patch.yml`、`docs/DETAIL.md`、`LICENSE`、`THIRD-PARTY-NOTICES.md`、`README.md`，不得包含 `probes/`、`tests/`、凭证或用户内容。

### 在 DSH Desktop 中安装、复核与回滚

- 安装/重载：在 DSH 会话中使用 `plugin_manager` 工具的 `install_bundle`（目标为包目录绝对路径）或 `set_plugin`（`target: include:decision-flow-canvas`，`enabled: true`）完成 profile 组合；**不要**手改 profile 的 `package.json` 或 `cordis.patch.yml`。
- 检查：`list_plugins` 中 `include:decision-flow-canvas` 应处于 active；`cordis_inspect` 的 Client `Slots.listSubTree` 可见 `sidebar.panellist` 与 `main` 的 `decision-flow-canvas` 条目；页面左侧入口出现“决策流画布 / Decision Flow Canvas”，主面板显示跨 Workspace 工作流列表（P2 起；不再只是基础层状态/空画布）。
- 禁用/启用：`set_plugin` 设 `enabled: false`/`true`。禁用后入口、面板、注入样式与 Remote 贡献应消失；启用后只恢复一份且 Host generation 更新（不得残留重复样式或入口）。
- 回滚：用 `plugin_manager` 的 `remove_bundle`（目标 `dsh-decision-flow-canvas`）卸载，或 `set_plugin` 禁用；不删除任何用户文件、工作流目录、产品全局库或原生 Session。P2 起执行过工作流命令后会生成 `$DSH_HOME/data/dsh-decision-flow-canvas/global.sqlite`（含 `.initialized.json`、迁移前 `backups/`）与已授权 Workspace 下的 `.decision-flow/`；卸载/禁用不会移除这些数据，如需清理须由用户明确确认后按持久化/文件安全手册人工处理；P1 库数据与既有迁移账本不受影响。
- 探针与验证包（`probes/runtime`、`probes/p2-foundation-check`、`probes/p2-workflow-board-check`）不属于产品 `files`；P2 验证包只用于在 rc.2 上激活真实 Host 适配器/服务并写出脱敏证据到 `$DSH_HOME/probes/...`，复核后通过 `remove_bundle @local/dsh-p2-foundation-check` / `remove_bundle @local/dsh-p2-workflow-board-check` 卸载。探针创建的测试 Workspace/Session 属测试资源，不自动删除。

详见 [P2-FOUNDATION-REPORT.md](P2-FOUNDATION-REPORT.md) 与 [evidence/p2-foundation/README.md](evidence/p2-foundation/README.md)。

## P2 工作流、看板与原生会话（`workflow-board-sessions`）

- Host Remote 方法（均在生成契约 `lib/typert.remote-client.*` 与 `declare module '@deepseek-ai/cordis'` 的 `decisionFlow` 服务上）：`status`（基础层只读状态）、`workspaceOptions`、`registerWorkspaceFolder`、`listWorkflows`、`openWorkflow`、`beginWorkflowCreation`、`confirmWorkflowCreation`、`createRoot`、`retryRoot`、`reconcileRoot`、`listRootCandidates`、`adoptRootCandidate`、`getSessionStatuses`、`getNodeDetail`。请求均为封闭对象（例如 `{ _view: 'options' }`、`{ _view: 'all' }`）；变更命令幂等键与归属由 Host 校验，Client 不访问数据库或文件系统。
- P2 的 Typert 路由为 `direct`，由 Cordis 服务代理调用 handler。**不要在 Remote handler/其调用的路径中使用 JS `#private` 方法或私有字段访问 `this`**：代理接收者不满足 brand check，真实 Desktop 会得到通用 `Unexpected error`，而普通单元测试可能仍通过。`tests/unit/plugin-service-proxy.test.ts` 以 Proxy 接收者做回归；P2 handler 使用 TypeScript `private` 普通方法。
- Client 样式使用宿主 rc.2 中确实存在的 `--dsw-alias-*` 变量（主按钮用 `--dsw-alias-state-business-primary` + `--dsw-alias-label-on-color`；`--dsw-alias-label-inverse` 不存在，曾造成深色主题白底白字）。`tests/unit/panel-css-tokens.test.ts` 回归主按钮 token。
- 代码入口：Host 组合根 `src/plugin/index.ts`；应用服务 `src/application/workflows/{workspace-service,workflow-creation-service,root-provisioning-service,workflow-query-service}.ts`；端口 `src/application/ports/{workflow-database,workflow-tree,foundation-host}.ts`；基础设施 `src/infrastructure/fs/{directory-tree-service,workspace-directory,safe-file-store}.ts`、`src/infrastructure/db/{global-bootstrap,workflow-database-adapter}.ts`、仓储 `src/infrastructure/db/repositories/{workflow-creation-repository,root-repository,workflow-index-repository,operation-repository}.ts`；Client `src/client/workflow/{workbench,workflow-view,workflow-create,root-create,node-detail,board}.tsx`、`src/client/{workflow-api,native-jump,host-services,apply,i18n}.ts(x)` 与 `src/client/styles/panel.css`。
- 测试：`tests/integration/workflows/`、`tests/integration/fs/directory-tree.test.ts`、`tests/integration/db/{p2-schema,p2-repositories,workflow-creation-repository}.test.ts`、`tests/unit/{workflow-ui,board-view,native-jump,workflow-remote,plugin-service-proxy,panel-css-tokens}.test.*`、`tests/helpers/workflow-env.ts`。命令仍为上方 `pnpm run check`、`pnpm run test:coverage`、`pnpm run build`、`npm pack --dry-run --json`。
- 实机验收、已修复的实机问题、未执行项与 AT-01/02/03/12/16/17/26 边界见 [P2-WORKFLOW-BOARD-REPORT.md](P2-WORKFLOW-BOARD-REPORT.md) 与 [evidence/p2-workflow-board/](evidence/p2-workflow-board/)。
