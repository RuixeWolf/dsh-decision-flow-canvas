# 开发者指南（P1 库级基础）

本指南面向 `dsh-decision-flow-canvas` 的 P1 开发与验收。P1 交付可独立测试的库级基础（领域契约、SQLite 持久化与 SafeFileStore 文件安全）；它**不是**可安装的 Cordis 插件，不注册 Remote API、工具或 UI，也不创建真实 DSH Session。产品范围与已确认决策见 [PRD.md](../design/PRD.md)、[DECISIONS.md](../design/DECISIONS.md) 与 [TECHNICAL-DESIGN.md](../design/TECHNICAL-DESIGN.md)；SQLite 运维与恢复见 [PERSISTENCE.md](PERSISTENCE.md)；文件安全边界、staging/快照与恢复见 [FILE-SAFETY.md](FILE-SAFETY.md)。

## 安装与冻结锁文件

要求：

- Node.js `>=24.22.3`（目标宿主 DSH Desktop `0.4.0-rc.1` 的内嵌 Node 为 `24.22.3`；本机开发可用 Node `26.x`）
- pnpm `12.29.0`（由根 `package.json` 的 `packageManager` 固定）
- 不需要 DSH CLI、Web 版或 Desktop 实机即可运行 P1 单元测试

在仓库根目录执行：

```powershell
pnpm install --frozen-lockfile
pnpm run check
```

- 根 `pnpm-lock.yaml` 已入库并固定全部直接/间接依赖；提交前必须保持 `pnpm install --frozen-lockfile` 通过。
- 根 `pnpm-workspace.yaml` 仅由 pnpm 12 写入 `minimumReleaseAgeExclude` 供应链例外，不含 `packages:`，不会把 `probes/runtime/` 纳入产品工作区。
- `pnpm-workspace.yaml` 固定 `autoInstallPeers: false`：`@deepseek-ai/dsh-home-paths` 声明了 Cordis peer，但发布的库本身只导入 Node 内建模块；关闭自动 peer 安装后不会安装、加载或打包 Cordis。Vite 作为 Vitest 的显式 devDependency 固定为 `8.4.6`。
- `probes/runtime/` 是 P0 探针的独立包，有自己的 `package.json`、`pnpm-workspace.yaml` 和 `pnpm-lock.yaml`；不要在产品根目录安装或修改它的依赖，也不要把探针依赖带入根产品包。
- 含原生二进制/平台的依赖只在产品根锁文件解析；本阶段不使用 `npm` 或 `yarn`。

## 脚本入口

所有验证通过根 `package.json` 的脚本执行：

| 脚本 | 命令 | 作用 |
|---|---|---|
| `pnpm run typecheck` | `tsc -p tsconfig.json --noEmit` | TypeScript 6.0.3 strict + ESM/NodeNext 全量类型检查（源码、测试与 Vitest 配置） |
| `pnpm run lint` | `eslint .` | ESLint 10 flat config + typescript-eslint 推荐规则；禁止 `any`、`console`，强制 type import |
| `pnpm run test` | `vitest run` | Vitest 5 单项目配置（不使用已弃用的 workspace 别名），运行 `tests/**/*.test.ts` |
| `pnpm run test:coverage` | `vitest run --coverage` | v8 覆盖率并应用 `vitest.config.ts` 阈值（statements/functions/lines ≥85%，branches ≥80%） |
| `pnpm run build` | `tsc -p tsconfig.build.json && node scripts/copy-migrations.mjs` | 输出 ESM + `.d.ts`/source map 到 `dist/`（已在 `.gitignore` 忽略），复制 i18n JSON 并复制不可变迁移 SQL |
| `pnpm run rehearse:persistence` | `node scripts/rehearse-persistence-recovery.mjs` | 需先构建；在临时目录用冻结 v1 fixture 演练升级、备份校验、恢复副本、no-op 重开、损坏隔离与缺失库拒绝 |
| `pnpm run check` | `pnpm run typecheck && pnpm run lint && pnpm run test` | 聚合提交前检查 |

构建产物入口为 `dist/index.js`（`package.json` 的 `main`/`types`/`exports` 指向它）；P1 不打包插件 tarball。构建后可用 `node -e "import('./dist/index.js')"` 做最小加载冒烟（仅验证 ESM 与 JSON 目录在 Node 中可加载，不等同于宿主内加载）。

CI 定义在 [.github/workflows/ci.yml](../../.github/workflows/ci.yml)：`windows-latest` 与 `ubuntu-latest` × Node `24.22.3` / `26.x`，依次执行冻结安装、typecheck、lint、test、test:coverage、build。远端 CI 是否通过只能以实际 Actions 结果为准；本地文档记录必须明确“未在远端执行”，不能把工作流存在写成 CI 通过。

## 目录与依赖边界

```text
src/
  domain/          纯领域模型、状态转换、lineage、只读边、决策/门禁 guard、completed 锁
  shared/          可移植类型、错误码与 AppError、Zod DTO、i18n 目录、P0 能力报告
  application/     端口与契约（Clock、IdGenerator、Digest、HostAdapter、Logger、OperationFilePort）、能力门禁辅助、persistence 协调/恢复服务
  infrastructure/
    db/            SQLite 连接工厂、路径服务、迁移与校验和、在线备份、ledger、repository、migrator、operation 恢复服务
    fs/            SafeFileStore（授权根、路径策略、链接/身份、manifest、staging/发布、快照、journal 集成、恢复与 operation 文件端口）
    crypto/        SHA-256 摘要端口实现
    dsh/           HostAdapter fake、真实 driver skeleton、宿主失败映射（不含 Cordis/DSH 导入）
    ids/           UUID 业务 ID 生成器（node:crypto）
    logging/       allowlist 结构化日志与最小 JSON Lines sink
    time/          系统时钟
  index.ts         库入口（仅重导出）
scripts/           迁移 SQL 构建复制、v1 fixture 生成、持久化恢复演练
tests/
  unit/            领域、DTO、错误、i18n、能力报告、fake/skeleton、日志、架构边界与基线测试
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
- `src/infrastructure/dsh/` 的 fake 与 skeleton、`src/infrastructure/logging/` 不导入任何 `node:*`，不触碰真实宿主、文件系统或网络。fake 只在内存中维护会话/运行/订阅状态。
- 根 `package.json` 的 `dependencies` 只有 `zod@4.6.6` 与官方 `@deepseek-ai/dsh-home-paths@0.4.0-rc.1`；不得添加 Cordis、Electron、其他 `@deepseek-ai/*` 或探针包。`src/plugin/` 在 P1 保持不存在，直到后续阶段真正接入宿主插件。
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

`src/shared/capability-report.ts` 的 `createP0CapabilityReport()` 是**证据驱动**的静态 DSH Desktop `0.4.0-rc.1`（Windows x64）能力报告，状态仅为 `yes | partial | no | unknown`：

- 只有被实际执行并有可复查证据记录的能力才能标 `yes`；证据引用必须是仓库内相对路径（不得绝对路径），且 `tests/unit/capability.test.ts` 会检查所有 `evidenceRefs` 指向的文件真实存在。
- `partial` / `no` / `unknown` 必须带非空 `limits` 说明；DTO 校验也会拒绝缺少限制或证据的非 `yes` 报告。
- 没有证据或未运行的能力保持 `unknown`（P1 的 `host.embeddedConversation` 即无公开嵌入证据）；P0 已验证但仅覆盖受限范围的能力保持 `partial`（如 `host.nativeDelete`/`host.installUpdate` 仅验证探针非活跃 Session 删除/外部移除检测与同包合成绑定升级，P1 不实现其产品功能，保留限制与证据）；不得为了“看起来完整”提升为 `yes`。
- 安全边界 Fork（`CAP-06` / `host.safeBoundaryFork`）只能标 `partial`，限制为仅静默已提交边界；不得因验证了新的安全切点而悄悄放宽为任意切点，除非有新的实机证据并更新限制、测试与 design。
- 原生跳转（`host.nativeJump`）为 `yes` 不代表内嵌会话（`host.embeddedConversation`）可用；嵌入能力仍是 `unknown`。两者必须独立报告。
- 任何标志更新流程：先在 [RUNTIME-REPORT.md](RUNTIME-REPORT.md) 记录实际 Desktop 版本、平台、可复现步骤、观测结果、证据路径与限制 → 再改静态报告与对应 `limits`/`evidenceRefs` → 更新能力测试与相关 spec/变更记录 → 运行检查。不得用开发机 Node/mock/fake 结果提升宿主能力；Desktop 实机结论只能来自真实 Desktop 证据。
- HostAdapter 方法在运行前必须检查能力报告（`requireHostCapability`）；未接入或超出已验证边界一律返回 `CAPABILITY_UNAVAILABLE`，不得尝试 best-effort 或静默降级。fake 使用与真实契约相同的门禁与错误映射，仅作为测试替身，不提升任何标志。

## P1 验收追踪

P1（`foundation-domain-contracts` 变更）关联 T1-01、T1-02、T1-07、T1-08 的领域/契约/CI 部分，以及 AT-02、AT-03、AT-17 的 U（单元）部分和 AT-26 的非 Desktop 检查。完整执行记录、环境、失败/未执行项见 [P1-IMPLEMENTATION-REPORT.md](P1-IMPLEMENTATION-REPORT.md)。
P1（`foundation-persistence` 变更）关联 T1-03、T1-04、T1-06 的持久化/迁移/恢复部分，以及 AT-03 的 I 部分、AT-14、AT-15 的数据库/fake 宿主部分、AT-17 的 I 部分；完整执行记录见 [P1-PERSISTENCE-REPORT.md](P1-PERSISTENCE-REPORT.md)，运维与恢复步骤见 [PERSISTENCE.md](PERSISTENCE.md)。不使用真实 Desktop Session 或宿主私有数据。

P1（`foundation-safe-files` 变更）关联 T1-05、T1-06 的文件 staged 恢复部分、T1-08 的文件隔离检查，以及 AT-13 的 I 部分（路径/链接/占用/失败恢复）与 AT-15 的文件 staging/恢复分支；完整执行记录、OS/Node 矩阵与 skipped 项见 [P1-SAFE-FILES-REPORT.md](P1-SAFE-FILES-REPORT.md)，契约与运维步骤见 [FILE-SAFETY.md](FILE-SAFETY.md)。AT-13 的 Desktop D 部分、真实 Host guard/Agent 写入隔离仍不在本变更范围。

| 范围 | 追踪 | 自动化证据 |
|---|---|---|
| T1-01 工程基线/许可证/i18n/CI | 任务 1.1–1.4；NFR-05/06 | `project-baseline.test.ts`、`i18n.test.ts`、`.github/workflows/ci.yml` |
| T1-02 领域模型与 guard | 任务 2.1–2.8；AT-17 U；FR-02/03/04/05 | `ids-revision`、`state-transitions`、`lineage`、`edges`、`copy-dispatch`、`candidate-group`、`decisions`、`gates`、`decision-revision`、`completed-lock` 测试 |
| T1-07 HostAdapter/fake/skeleton、能力、日志 | 任务 4.1–4.4、3.4；NFR-01/07 | `host-contract.test.ts`、`fake-adapter.test.ts`、`host-errors.test.ts`、`capability.test.ts`、`logging.test.ts` |
| T1-08 DTO/错误/能力/CI 收尾 | 任务 3.1–3.3、5.1；AT-26 非 Desktop | `errors.test.ts`、`dto.test.ts`、`architecture.test.ts`、`project-baseline.test.ts` |
| AT-02 U | R→A/B→C/D/B→E 实线/虚线、无多余边、根复制只有虚线 | `edges.test.ts`（AT-02 示例与排序/重复 ID/虚拟边） |
| AT-03 U | 跨 workflow、循环、复制上下文不一致、关系不可变、非成员首选、首选竞争、非首选可派发 | `lineage.test.ts`、`candidate-group.test.ts`、`copy-dispatch.test.ts` |
| AT-17 U（部分） | 乐观 revision/CAS、过期期望拒绝且无部分修改、活动运行复制拒绝；fake 确定性/未知运行状态/disposer 幂等 | `ids-revision.test.ts`、`copy-dispatch.test.ts`、`fake-adapter.test.ts` |
| AT-26 非 Desktop 部分 | 本地包元数据/锁文件、双语字典、测试/覆盖率/构建/CI 定义、无敏感文件打包 | `project-baseline.test.ts`、`i18n.test.ts`、`architecture.test.ts`；CI 仅定义未在远端执行 |
| T1-03 / AT-03 I | 全局库与 Workflow schema/约束/repository、候选组首选 CAS、全局索引缓存、跨 Workflow 绑定 | `connection-schema.test.ts`、`global-index.test.ts`、`session-bindings.test.ts` |
| T1-04 / AT-14 | 按需迁移、真实 v1 fixture、在线备份、未来版本/校验和/损坏/缺失库拒绝、双进程迁移 | `migrations.test.ts`、`migration-process.test.ts`、`rehearse-persistence-recovery.mjs` |
| T1-06 / AT-15 / AT-17 I | operation journal、幂等/CAS、不跨 I/O 持锁、恢复 evidence、资源清理、节点 guard/取消 idle | `operations.test.ts`；最小 staging 适配兼容保留，文件安全与 journal 恢复分支由下一行 `foundation-safe-files` 覆盖 |
| T1-05 / T1-06 文件 / T1-08 | 授权根/路径/链接身份、manifest/canonical/限额、staging/sidecar、无覆盖发布、快照、锁定、journal ownership/恢复分支 | `tests/unit/file-path-policy.test.ts`、`file-manifest.test.ts`、`file-system.test.ts`；`tests/integration/fs/`（`authorized-root*`、`safe-file-scan`、`staging-publish`、`snapshot`、`locked-file`、`file-recovery`、`recovery-edges`、`operation-file-port`） |

未在 P1 覆盖的 AT/任务（AT-26 完整 Desktop 安装/升级/重启/卸载与 ZIP、AT-13 Desktop D 部分与真实 Agent/Host guard 文件隔离、真实 DSH adapter 接线、真实原生 Session/Fork 调用、插件打包与 UI）留给后续阶段，不在本表宣称通过；SQLite 迁移/恢复与 SafeFileStore 测试只以临时库、临时授权根、fake 宿主与子进程测试为证据，不等同 Desktop 实机证据。

## 许可证与依赖清单

- 产品许可证为 MIT，全文见 [LICENSE](../../LICENSE)。
- 运行时依赖为 `zod@4.6.6`（MIT，用于边界 DTO 运行时校验）与 `@deepseek-ai/dsh-home-paths@0.4.0-rc.1`（MIT，官方 DSH 数据路径解析；其库实现仅导入 Node 内建模块，Cordis 仅声明为 peer，本仓库关闭自动 peer 安装）；不要新增运行时依赖而不检查共享宿主兼容性、许可证与打包影响。
- 开发依赖固定版本（TypeScript 6.0.3 Apache-2.0、Vitest/@vitest/coverage-v8 5.1.2 MIT、Vite 8.4.6 MIT、ESLint 10.17.0 MIT、@eslint/js 10.0.1 MIT、typescript-eslint 8.79.0 MIT、globals 17.15.1 MIT、@types/node 24.19.5 MIT），均记录在 [THIRD-PARTY-NOTICES.md](../../THIRD-PARTY-NOTICES.md)。
- 每次增删/升级依赖：更新 `package.json` 固定版本 → `pnpm install` 更新 `pnpm-lock.yaml` → 核对 `pnpm ls --depth -1` 只含产品包 → 更新 `THIRD-PARTY-NOTICES.md` 并核对实际许可证 → 运行 `pnpm install --frozen-lockfile` 与全部脚本。不得引入 Cordis/DSH 运行时依赖，不得把 `probes/runtime/` 依赖复制进产品包。
