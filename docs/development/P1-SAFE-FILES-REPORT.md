# P1 文件安全实现记录（foundation-safe-files）

记录日期：2026-12-29（Asia/Shanghai）。对应 OpenSpec 变更 `foundation-safe-files`，实现范围仅 P1 库级文件安全：`SafeFileStore`、`AuthorizedRoot`、相对路径策略、链接/身份校验、可复现 manifest/canonical JSON、可注入限额、受控 staging/sidecar、同卷无覆盖发布、不可变快照、文件占用错误映射，以及与 `foundation-persistence` operation journal/cleaner/reconciler 的集成和恢复清理。本记录只写实际执行过的检查与环境；未运行的平台/宿主项目明确标注，不把本地临时目录或 fake 证据写成真实 DSH Desktop 验收。

## 环境与范围

- Windows 本机：`Microsoft Windows NT 10.0.26300.0`（注册表 `ProductName=Windows 10 Pro`、`DisplayVersion=26H2`、`CurrentBuild=26300`；既有 P1 文档称 Windows 11 专业版，此处保留实际查询值）。
- Windows Node：默认 `v26.8.2`；另下载官方 portable `v24.22.3` 到系统临时目录复跑矩阵（未替换系统 Node 安装）。
- Linux：WSL2 Ubuntu（内核 `6.18.58.1-microsoft-standard-WSL2` x86_64），用官方 Linux x64 tarball 在临时目录运行 Node `v24.22.3` 与 `v26.8.2`；Node 26 额外从临时解包的 `libatomic.so.1` 提供运行库。pnpm 使用官方 `12.29.0` Linux 原生二进制。
- 未修改 `probes/runtime/`、DSH 宿主、真实用户目录、既有 P0 归档证据或 `foundation-domain-contracts`/`foundation-persistence` 归档 artifacts；未 commit、push、切换分支或 stash。本变更只在仓库工作树和系统临时目录写入。
- 本变更不新增数据库迁移：发布意图复用 `operations.owned_resources_json` 的可选 `publishIntent: { destination, manifestHash }`；`DurableOperationExecutor` 在执行回调可能更新 operation revision 后重新读取最新 revision 再持久化最终结果。

## 实现摘要

- 授权根与 API 边界：`SafeFileStore.authorizeRoot` 只接受已存在绝对真实目录，校验根与直接父目录 `lstat` 身份/类型、拒绝符号链接/junction/缺失/不可用身份；根句柄由模块私有 `WeakMap` 登记，不暴露绝对路径；所有受控操作在入口复核根/父身份，主要读写/发布/快照/恢复/清理操作在返回前再次复核（精确列表见 `FILE-SAFETY.md`）。公共 API 只接受根句柄、相对路径和带品牌的 staging plan/handle；伪造句柄、裸字符串、绝对路径、调用方自选 stagingId 均拒绝。
- 路径策略：拒绝绝对/盘符/UNC/反斜杠、空段、`.`/`..`、控制字符、ADS 冒号、Windows 禁止字符、保留设备名、尾点/尾空格、服务保留路径、`.meta` staging/目标写入、超长/超深；NFC + locale 无关折叠 path key；扫描/staging/发布均检查大小写/归一化碰撞。
- 链接、身份与扫描：逐级 `lstat`、`O_NOFOLLOW`（平台支持时）、逐级 `O_EXCL`、打开后/读取后 `fstat`（`dev/ino/size/mtime/ctime`）复核、目录重列与身份复核、流式 SHA-256；拒绝硬链接/非普通文件/逃逸。
- Manifest/限额：固定 `schemaVersion:1` 与条目字段，RFC 8785 目标 canonical JSON（UTF-16 键序、无空白、有限数字、拒绝 undefined/NaN/无穷），manifest hash = SHA-256(UTF-8 canonical JSON)；默认 256 MiB / 2 GiB / 20,000 条目 / 1,024 UTF-16 code units / 深度 32，可注入并验证非法配置，采用 BigInt 溢出安全累计。
- Staging/发布/快照：Store 生成随机 `stg-<32 hex>`；`.staging/<id>` 与 `.staging/.meta/<id>.json` 分离；独占写入；`.staging`、`.staging/.meta` 与 staging 目录在 sidecar 读写/归属检查/清理/发布/重试/扫描前均逐级校验为真实目录且拒绝 junction/symlink（不跟随根外链接）；发布前持久化 sidecar/发布意图并扫描校验；目标验证/存在性/归属检查逐级验证已存在祖先段为真实目录并忽略链接（目标路径含 junction/symlink 返回 `FILE_LINK_UNSAFE`，不把根外文件当作已提交证据）；目标已存在（空或非空）返回 `DESTINATION_EXISTS` 且保留双方；最终目标段及快照 ID 检查同级大小写/NFC 折叠碰撞（`PATH_UNSAFE(collision)`）；持久化目标长度固定上限 1,024，Store/sidecar/journal DTO 一致（更小注入限额生效）；同卷检查与 `EXDEV` 映射 `CROSS_VOLUME_UNSUPPORTED`；目录整体 `rename`，不覆盖/不跨卷拷贝；同一 Store 按稳定 rootId 根写锁串行（重复授权句柄共享）；快照只复制显式选择文件、源/目标 manifest 比较、源二次复验，发布到 `snapshots/<snapshotId>`，未记录 journal 意图的失败清理仅限本次拥有的 staging，已记录 `publishIntent` 后发布失败则保留 staging/sidecar 供显式恢复，源文件不变。
- 文件占用：`EBUSY`/`EAGAIN`/`EWOULDBLOCK`/`EMFILE`/`ENFILE`/读取权限错误映射 `FILE_LOCKED`；Windows 独立 PowerShell 子进程独占锁真实验证，Linux 使用注入映射。
- Journal/恢复：新增 `SafeFileJournal`、`SafeFileRecovery`、`SafeFileStoreOperationFilePort`；清理前验证 `.staging`/`.meta`/staging 目录真实目录前缀、sidecar schema（含合法 `expectedDestination`，非法路径按 `sidecar_invalid` 报告）、根身份（`rootId/rootDev/rootIno`）、operationId/marker/rootId 路径三重归属；未知发布按目标 manifest 证据判定 `committed`/`retry_required`/`conflict`/`integrity_invalid`/`ownership_invalid`（failed 终态遇匹配目标返回 `already_committed` 不改状态；终态 `failed`/`succeeded` 遇目标缺失不执行显式 retry，返回 `not_applicable`），目标路径经链接/锁/IO 错误不产生 committed 证据；不盲目重发、不覆盖目标、不误删快照/未归属文件；`OperationResourceCleaner` 增加 `ownershipIssues`（`STAGING_OWNERSHIP_INVALID`，含 `outside_authorized_root`/rootId 不匹配/`inspection_failed` 等已记录资源）与 `expectedMarker`/`expectedOperationId` 验证，并对带未提交 `publishIntent` 或仅在 sidecar 中已有 `expectedDestination`（journal 更新前崩溃窗口）的 staging 报告 `publish_intent_requires_recovery`、保留给显式 retry。
- 错误/i18n/文档：共享错误目录追加 10 个文件安全码（共 41 个），补齐 zh-CN/en 与参数安全校验；`DESTINATION_EXISTS.targetPathKey` DTO 上限与 Unicode 折叠扩展对齐（4,096），长目标错误可通过 `parseErrorDto` 与 operation `last_error_json` 持久化；`docs/development/FILE-SAFETY.md` 记录边界、语法、manifest 示例（测试断言相同 hash）、sidecar schema、发布/恢复步骤与人工处理；更新 README、DEVELOPER-GUIDE 与 PERSISTENCE 的交叉引用与追踪表。

## 执行结果矩阵

以下均在临时目录/临时授权根上运行 `pnpm run check`、`pnpm run build`；Windows 26.8.2 另跑 `pnpm run test:coverage`。具体结果以本节最终复跑输出为准：

| 环境                     | Node / pnpm                        | 执行命令                                                             | 实际结果                                                                                                                                                                                    |
| ------------------------ | ---------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows x64              | `v26.8.2` / `12.29.0`              | `pnpm run check`、`pnpm run build`、`pnpm run test:coverage`         | 通过：`43` 个测试文件、`300 passed / 1 skipped (301)`；coverage statements `87.84%`、branches `80.79%`、functions `98.04%`、lines `90.75%`（阈值 85/80/85/85 全部通过）；build 生成 `dist/` |
| Windows x64              | `v24.22.3`（portable） / `12.29.0` | `pnpm run check`、`pnpm run build`                                   | 通过：`43` 个测试文件、`300 passed / 1 skipped (301)`；typecheck/lint/test 通过；build 成功                                                                                                 |
| Linux x64（WSL2 Ubuntu） | `v24.22.3` / `12.29.0`             | `pnpm install --frozen-lockfile`、`pnpm run check`、`pnpm run build` | 通过：锁文件最新、安装成功；`43` 个测试文件、`300 passed / 1 skipped (301)`；typecheck/lint/test/build 通过                                                                                 |
| Linux x64（WSL2 Ubuntu） | `v26.8.2` / `12.29.0`              | `pnpm run check`、`pnpm run build`                                   | 通过：`43` 个测试文件、`300 passed / 1 skipped (301)`；typecheck/lint/test/build 通过                                                                                                       |

### Skips 记录

- Windows x64：`tests/integration/fs/safe-file-scan.test.ts` 的文件符号链接用例因当前账户创建 symlink 报 `EPERM` 明确 skipped（1 skipped）；junction（目录链接）、硬链接、非普通文件注入与身份变化测试均实际执行。
- Linux x64：`tests/integration/fs/locked-file.test.ts` 的真实 Windows 独占锁用例按平台 skipped（1 skipped）；该平台的锁/占用错误通过注入映射用例执行；文件符号链接用例在 Linux 实际执行通过。
- 跳过的用例计入 skipped，不计入 passed；四个环境最终均为 `43` 个测试文件、`300 passed | 1 skipped (301)`。Windows 与 Linux 的实际长路径（绝对路径 >260、含 Unicode/空格）扫描/快照用例均执行通过，未使用人工 `\\?\` 前缀。

## 验收追踪

| 任务/验收                                              | 覆盖类型                   | 实际测试/实现证据                                                                                                                                                                                                                                                                       | 结果与边界                                                           |
| ------------------------------------------------------ | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| T1-05 / 1.1–1.5 / AT-13 I（路径、链接、身份、错误码）  | 单元 + 临时 FS 集成        | `tests/unit/file-path-policy.test.ts`、`tests/unit/errors.test.ts`、`tests/unit/i18n.test.ts`、`tests/integration/fs/authorized-root.test.ts`、`authorized-root-edges.test.ts`、`safe-file-scan.test.ts`、`long-path.test.ts`、`locked-file.test.ts`、`docs/development/FILE-SAFETY.md` | 本地通过（windowing/平台 skipped 单独记录）；不等于 AT-13 Desktop D  |
| T1-05 / 2.1–2.4（限额、manifest、canonical）           | 单元 + FS 集成             | `tests/unit/file-manifest.test.ts`、`file-path-policy.test.ts`、`file-system.test.ts`、`tests/integration/fs/safe-file-scan.test.ts`、`staging-publish.test.ts`、`docs/development/FILE-SAFETY.md`（示例 hash 断言）                                                                    | 本地通过                                                             |
| T1-05 / 3.1–3.5 / AT-13 I（staging、发布、快照、占用） | FS 集成 + 锁子进程         | `tests/integration/fs/staging-publish.test.ts`、`snapshot.test.ts`、`locked-file.test.ts`、`operation-file-port.test.ts`、`docs/development/FILE-SAFETY.md`                                                                                                                             | 本地通过；Windows 真实独占锁通过，Linux 注入映射通过、真实锁 skipped |
| T1-06 文件部分 / 4.1–4.4 / AT-15 文件                  | FS + 临时 SQLite journal   | `tests/integration/fs/file-recovery.test.ts`、`recovery-edges.test.ts`、`tests/integration/recovery/operations.test.ts`、`docs/development/FILE-SAFETY.md` 恢复分支表                                                                                                                   | 本地通过（临时库/临时根/fake 宿主语义，非 Desktop）                  |
| T1-08 / 5.1–5.2 / P1 文件隔离门禁                      | 跨 OS/Node 矩阵 + 文档追踪 | 上述套件在 Windows/Linux × Node 24.22.3/26.8.2 运行记录；本报告；`docs/development/DEVELOPER-GUIDE.md` P1 追踪表                                                                                                                                                                        | 本地/临时 WSL 矩阵通过；未运行 GitHub Actions 远端                   |

## 未验证/残余与限制

- **AT-13 的 Desktop D 部分未验证**：本变更不安装插件到 DSH Desktop、不运行真实 Host guard/Agent 写入隔离；P0 的 H1 探针证据保持不变，不能被本地测试替代。
- **不是 OS 级沙箱**：不提供 ACL、Windows Low 标签、Agent 工具体强制或 `cwd` 隔离；服务拥有的根/staging/snapshots 仍需 P4 Host guard 禁止 Agent 写入。校验父目录与打开子项之间的并发替换（无 `openat`）是有记录的残余风险，通过身份复核/独占创建/根锁缓解而不是 OS 级消除。
- **Windows 文件符号链接未在本机账户覆盖**：当前账户 `EPERM`，该用例 skipped；junction、硬链接、目录链接、非普通文件注入已覆盖。Linux 文件符号链接用例实际执行通过。
- **Linux 真实文件锁未执行**：只有注入错误映射；Windows 独立子进程真实独占锁通过。
- **远端 GitHub Actions 未执行**：工作流已定义 Windows/Ubuntu × Node 24.22.3/26.x，但本次结果来自本机 portable Node 与 WSL 临时环境，不声称远端 CI 通过。
- **宿主内 Node 24.22.3 / SQLite 3.54.1 未复跑产品测试**：只在系统 portable Node 24.22.3 与 WSL Node 24.22.3 运行；真实 Desktop 内嵌运行时仍为后续实机门禁。
- **平台/行为边界**：不实现制品预览/UI、ZIP release、归档删除、跨节点发布、文件锁服务或跨卷复制 fallback；不对符号链接根/目标做跟随，不对 `.staging`/`snapshots` 做用户写入；这些是显式拒绝而非缺失。
- **文档与测试对应**：每个恢复分支在 `tests/integration/fs/file-recovery.test.ts` / `recovery-edges.test.ts` 有明确名称并在 `FILE-SAFETY.md` 表中映射；不把 skipped 写成通过。
