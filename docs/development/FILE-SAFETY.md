# 文件安全边界与运维手册（P1 SafeFileStore）

本文档对应 OpenSpec 变更 `foundation-safe-files`（T1-05、T1-06 文件恢复部分、T1-08；AT-13 I 与 AT-15 文件部分），记录 `src/infrastructure/fs/` 已实现的服务端文件安全契约。这里的“安全”是**插件服务自身对授权目录内文件 I/O、完整性与发布边界的约束**，不是 OS 级沙箱，也不声称宿主 Agent 已被限制只能写 artifacts/work；Agent 工具 guard 属于 P4 的 Host guard 接入。

## 1. 授权根、句柄与 API 边界

- `SafeFileStore.authorizeRoot(absolutePath)` 是主入口，底层导出的 `createAuthorizedRoot` 工厂同样执行全部校验。它只接受**已存在、绝对、规范、真实目录**的可信根路径；创建前对根及其直接父目录执行 `lstat`，拒绝缺失、非目录、符号链接/junction/重解析点、根或父目录身份不可用（`dev/ino` 均为 0）。根自身与父目录的身份会保存在模块私有 `WeakMap` 状态中，调用方拿到的 `AuthorizedRoot` 只包含 `handleKind` 和不暴露路径的不透明派生 `rootId`（规范化路径的确定性截断 SHA-256；低熵路径仍可能被枚举猜测，因此只用于身份关联）。
- 运行时私有登记表是真正的安全边界：伪造对象、裸字符串、`null`/`undefined` 等非登记根句柄（包括写操作进入根写锁读取 `rootId` 之前）、其他根或把绝对路径当作相对路径传入，都在任何文件系统访问前以 `PATH_UNSAFE`（如 `forged_root`）拒绝。TypeScript 品牌类型不是安全边界。
- 所有受控操作在入口复核根及父目录的 `dev/ino` 与类型；`allocateStaging`、`createStaging`、`scanDirectory`、`scanSelection`、`writeStagingFile`、`scanStaging`、`persistPublishIntent`、`publishStaging`、`createSnapshot`、`inspectStagingOwnership`、`scanOwnedStaging`、`removeOwnedStaging`、`retryPublishFromRecovery`、`finalizeCommittedSidecar` 在完成返回前再次复核。只读校验/枚举适配器（`verifyDestinationManifest`、`inspectOperationResource`、`listStagingRoot`）在入口复核。根被替换/删除返回 `FILE_CHANGED`（`root_changed`），根或父目录变为链接返回 `FILE_LINK_UNSAFE`。
- 根下预留服务目录为 `.staging/`（含 `.staging/.meta/` 归属 sidecar）与 `snapshots/`。它们由 Store 按需创建，并逐级检查真实目录、同名/大小写/归一化碰撞和链接类型；公共用户相对路径、快照选择源与发布目标不能把顶层 `.staging`、`snapshots`（发布目标除 `snapshots/<snapshotId>` 外）当作普通内容路径。快照选择源中的普通 `.meta` 文件名/目录名仍可作为用户内容读取并保留在快照内容目录中（`forbidDotMeta` 不作用于源选择或快照内部复制，不触及根级 `.staging/.meta` 服务元数据），但公共 `writeStagingFile` 写入和发布目标拒绝 `.meta` 段。
- 公共 API 不接受裸绝对路径，也不暴露任意 `open`/`rename`/`rm`。高层入口为：
  - `SafeFileStore`：`authorizeRoot`、`scanDirectory`、`scanSelection`、`allocateStaging`、`createStaging`、`writeStagingFile`、`scanStaging`、`persistPublishIntent`、`publishStaging`、`createSnapshot`、`verifyDestinationManifest`、`removeOwnedStaging`、`finalizeCommittedSidecar` 等受控动作；
  - `SafeFileJournal`：把 staging 创建、发布意图和发布接入持久化 operation journal；
  - `SafeFileRecovery` 与 `SafeFileStoreOperationFilePort`：未知发布结果对账、恢复分支和 `OperationResourceCleaner` 适配。
- P1 **不提供 OS 级沙箱、ACL 或 Agent 写入强制**；它也不会修改宿主、真实用户项目或原生 Session。DSH 的受保护 H1 路径与 Host guard 仍由宿主/后续 P4 负责。

## 2. 相对路径语法、规范化与拒绝项

所有用户路径是相对授权根的 POSIX 风格字符串（`/` 分段），先做纯语法校验，再访问文件系统。默认拒绝项（与 `tests/unit/file-path-policy.test.ts` 表驱动用例一致）：

| 类别                                       | 拒绝原因（`PATH_UNSAFE`）                                                                                                                                                                 |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 非字符串、空字符串                         | `invalid_type`、`empty`                                                                                                                                                                   |
| 绝对路径、盘符、UNC、反斜杠                | `absolute`、`drive_or_unc`、`backslash`                                                                                                                                                   |
| 空段、`.`/`..` 遍历、尾随 `/`              | `empty_segment`、`dot_segment`                                                                                                                                                            |
| NUL / C0 控制字符 / DEL                    | `control_character`                                                                                                                                                                       |
| 冒号 / ADS                                 | `ads_colon`                                                                                                                                                                               |
| Windows 禁止字符 `< > : " \| ? *`          | `forbidden_character`（冒号单列为 `ads_colon`）                                                                                                                                           |
| 保留设备名（含扩展名与尾点/尾空格变体）    | `reserved_name`                                                                                                                                                                           |
| 段尾点或尾空格                             | `trailing_dot_or_space`                                                                                                                                                                   |
| 超过路径长度或深度限额                     | `too_long`、`too_deep`                                                                                                                                                                    |
| 服务保留路径 `.staging` / `snapshots`      | `reserved_service_path`                                                                                                                                                                   |
| 同一目录中 key 碰撞、越界、根/目标标识非法 | `collision`、`outside_root`、`forged_root`、`root_missing`、`root_not_directory`、`root_invalid`、`root_not_absolute`、`destination_invalid`、`snapshot_id_invalid`、`staging_id_invalid` |

- 路径长度按 UTF-16 code unit 计数，默认最大 1,024；深度默认最大 32 段。合法 Unicode、空格和限额内长路径保持原显示名可用。
- `path_key` 对每段做 Unicode NFC 与 locale 无关的保守大小写折叠（`normalize('NFC').toLowerCase().toUpperCase().toLowerCase().normalize('NFC')` 近似完整 case folding）：`ß/ẞ/SS` 与 `σ/ς/Σ` 会合并；`İ` 折叠为 `i` + 组合点 U+0307，**不与 `i` 合并**。各段以 `/` 连接，显示名不强制改大小写。
- 大小写/归一化碰撞采用跨平台保守策略：即使当前文件系统区分大小写，扫描、staging 写入、快照与发布都拒绝 key 相同的第二个条目（`PATH_UNSAFE` / `collision`）；归属/清理检查 staging 树时也按目录检测折叠碰撞，发现碰撞将树标记为不安全并保留（`STAGING_OWNERSHIP_INVALID(unsafe_staging_tree)`）。符号链接、硬链接和身份复核失败始终失败关闭。
- staging 写入和发布目标禁止 `.meta` 段；发布目标不能是 `.staging/**`，`snapshots` 下只允许 `snapshots/<单段合法 snapshotId>`。

## 3. 链接、身份与 TOCTOU 残余

- 逐级 `lstat`（bigint）验证每一级分量；目录必须为真实目录、非符号链接/junction/重解析点；最终条目必须是普通文件且 `nlink === 1`，拒绝硬链接、设备、FIFO、socket 等（`FILE_LINK_UNSAFE`：`symlink_or_reparse`、`hard_link`、`non_regular_file`、`identity_unavailable`）。
- 目标验证与存在性检查（`verifyDestinationManifest`、`#assertDestinationAbsent`）逐级验证所有已存在的祖先段为真实目录且无同级碰撞；目标路径中任一级（含最终目标）为 junction/symlink 时返回 `FILE_LINK_UNSAFE`，不会把链接指向根外的文件当作已提交证据。sidecar 归属检查（`inspectStagingOwnership`/清理/删除）若其 `expectedDestination` 非法、祖先或最终目标为链接或无法安全遍历，则保守按 `STAGING_OWNERSHIP_INVALID(sidecar_invalid)` 处理，不把目标视为存在或已提交。目标扫描遇到 `FILE_LOCKED`/`FILE_IO_FAILED`/`FILE_CHANGED`/`FILE_LINK_UNSAFE` 时原样返回错误；显式 retry 遇到 `DESTINATION_EXISTS` 竞态后的二次目标校验失败同样原样传播错误，不误报 `conflict`。
- 服务元数据路径 `.staging`、`.staging/.meta` 以及 staging 目录本身在 sidecar 读取/写入、归属检查、清理、发布/重试与 staging 扫描前，均先通过真实目录前缀校验（逐级 `lstat`/同级碰撞检查，拒绝 junction/symlink/重解析点且不跟随）；失败按 `STAGING_OWNERSHIP_INVALID(sidecar_invalid/unsafe_staging_tree)` 或对应 `FILE_LINK_UNSAFE` fail closed，绝不打开、读取、删除或 rename 链接指向的根外文件。`assertWithinRoot` 只是词法断言，不能替代该组件校验。
- 文件通过 `O_NOFOLLOW`（平台支持时）打开，打开后立即 `fstat` 比较 `dev/ino`、size、mtime/ctime；流式读取或复制完成后再次 `fstat`，同时复核字节数和身份。读取前、复制中或复制后发生变化返回 `FILE_CHANGED`（`identity_changed`、`size_changed`、`content_changed`）；目录遍历结束重列目录，检测新增/删除项，返回 `FILE_CHANGED`（`directory_changed`）。
- 文件缺失、读取中消失或哈希不一致返回 `FILE_INTEGRITY_MISMATCH`（如 `missing`、`hash_mismatch`、`manifest_mismatch`）。
- 同一 Store 实例内按稳定 `rootId`（同一授权根路径，即使重复 `authorizeRoot` 得到多个句柄）串行化写操作；不同 Store 实例或进程不共享进程内锁，P1 以上层单 Store/单写者为使用约束（跨进程并发保护仍依赖服务拥有的根布局与后续 Host guard）。staging 文件使用独占创建（`O_CREAT|O_EXCL`），发布前再次确认目标不存在；不会跟随不可信链接，也不覆盖已有目标。
- **不可消除的残余**：Node 没有可移植 `openat`/递归目录句柄。校验父目录后、打开子项前仍可能发生并发路径替换；保护来自服务拥有的根/staging/snapshot 目录、同一根写锁、逐级 lstat + 句柄 fstat 复核和独占创建。若根或文件身份无法验证或发生变化，立即停止。P4 仍需 Host guard 限制 Agent 对服务根/staging/snapshots 的写入，不能把本层当作 OS 级防并发隔离。
- Windows 文件符号链接创建可能因账户权限报 `EPERM`；对应测试会明确 skipped，绝不计入通过。junction、硬链接、非普通文件与注入身份变化仍执行。

## 4. 限额、扫描与可复现 Manifest

`FileStoreLimits` 默认值（Q7）：

| 限额                      | 字段                    | 默认值                      |
| ------------------------- | ----------------------- | --------------------------- |
| 单文件                    | `maxFileBytes`          | 256 MiB = 268,435,456 bytes |
| 单 manifest/snapshot 总计 | `maxTotalBytes`         | 2 GiB = 2,147,483,648 bytes |
| 条目                      | `maxEntries`            | 20,000                      |
| 相对路径长度              | `maxPathUtf16CodeUnits` | 1,024 UTF-16 code units     |
| 深度                      | `maxDepth`              | 32 段                       |

- 构造 `SafeFileStore({ limits })` 可注入覆盖值；非法值（非正、等于或大于 `Number.MAX_SAFE_INTEGER`、非整数、NaN/无穷或错误类型）以 `INVALID_REQUEST` 拒绝，合法边界“等于允许、超过拒绝”。累计字节与文件大小采用 BigInt 差值比较，`FILE_LIMIT_EXCEEDED` 只携带安全数字参数（`limit`、`actual`、`maximum`）。
- `scanDirectory(root, relativeDir)` 与 `scanSelection(root, relativePaths)` 会流式 SHA-256 每个选定文件，并在读取前后复核大小与身份；不把大文件整块读入内存。目录遍历或选择列表中的任何缺失、链接、硬链接、非普通文件、碰撞、超限项都会使整个操作失败，不返回部分 manifest。
- 选择列表必须是非空数组，重复 key 以 `PATH_UNSAFE` 拒绝；快照只复制显式选择的普通文件，未选中的数据库、日志、凭证、staging、链接和剩余目录不进入快照。

### 4.1 Manifest schema 与 canonical JSON

Manifest 为固定 schema 的 JSON，条目按 `pathKey` 升序，路径 `displayPath`/`pathKey` 相对授权根：

```json
{
  "schemaVersion": 1,
  "entries": [
    {
      "pathKey": "docs/readme.md",
      "displayPath": "docs/README.md",
      "kind": "file",
      "size": 5,
      "sha256": "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
    },
    {
      "pathKey": "notes.txt",
      "displayPath": "notes.txt",
      "kind": "file",
      "size": 5,
      "sha256": "486ea46224d1bb4fb680f34f7c9ad96a8f24ec88be73ea8e5a6c65260e9cb8a7"
    }
  ]
}
```

- 条目只包含 `pathKey`、`displayPath`、`kind: "file"`、`size`、`sha256`（64 位小写 hex）。`normalizeFileManifest` 重建并校验固定字段，任何额外的绝对路径、时间戳、权限或未知字段都不进入 canonical 输出/hash（额外顶层/条目字段会被剥离，格式非法则 `FILE_INTEGRITY_MISMATCH` / `manifest_invalid`）。
- `canonicalJson` 以 RFC 8785 JCS 为目标：对象键按 UTF-16 code unit 排序、数组保序、无多余空白、有限数字按 ECMAScript 序列化、Unicode 字符串按 JCS 规则转义；拒绝 `NaN`/无穷/`undefined`。测试含 RFC 样例向量、键顺序、嵌套对象、Unicode 和大安全整数（`9007199254740991`）。
- manifest hash = `SHA-256(UTF-8(canonicalJson(manifest)))`。上例 canonical JSON 为：

```text
{"entries":[{"displayPath":"docs/README.md","kind":"file","pathKey":"docs/readme.md","sha256":"2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824","size":5},{"displayPath":"notes.txt","kind":"file","pathKey":"notes.txt","sha256":"486ea46224d1bb4fb680f34f7c9ad96a8f24ec88be73ea8e5a6c65260e9cb8a7","size":5}],"schemaVersion":1}
```

其 manifest hash 为：

```text
2bba37f38ae3e2ee820fc414e28ff05671aaa7f05a0cb536ee0aaa5ba61605fd
```

该示例由 `tests/unit/file-manifest.test.ts` 重新生成并断言同一 hash；目录枚举顺序、绝对根位置、mtime 与权限不改变同一内容/路径的 manifest hash，内容变化改变 hash。

## 5. Staging、sidecar、原子发布、快照与锁定

### 5.1 布局与 sidecar schema

```text
<root>/
  .staging/
    <stagingId>/             # Store 生成 stg-<32 hex>，调用方不能指定
      <原相对路径...>
    .meta/
      <stagingId>.json       # 归属 sidecar；不进入发布内容
  snapshots/
    <snapshotId>/            # 不可变完成快照
```

Sidecar 为 strict JSON（`schemaVersion: 1`），字段固定：

| 字段                                          | 含义                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schemaVersion`                               | 固定 `1`                                                                                                                                                                                                                                                                                                                                                                                                    |
| `stagingId`                                   | `stg-<32 hex>`，由 Store 随机生成                                                                                                                                                                                                                                                                                                                                                                           |
| `operationId`、`marker`                       | operation 归属；marker 为 call marker                                                                                                                                                                                                                                                                                                                                                                       |
| `rootId`、`rootDev`、`rootIno`                | 根身份；不记录绝对路径                                                                                                                                                                                                                                                                                                                                                                                      |
| `relativePath`                                | `.staging/<stagingId>`                                                                                                                                                                                                                                                                                                                                                                                      |
| `createdAt`                                   | 注入时钟的 UTC ISO 时间                                                                                                                                                                                                                                                                                                                                                                                     |
| `expectedDestination`、`expectedManifestHash` | 预发布意图；初始均为 `null`，必须同时为 null 或同时有效；`expectedDestination` 还必须是合法发布路径（`snapshots/<snapshotId>` 或非保留相对路径）且长度 ≤1,024，否则归属校验及 handle 版 `publishStaging` 的 sidecar 解析均按 `sidecar_invalid` 报告 `STAGING_OWNERSHIP_INVALID`。Store、sidecar 与 journal DTO 统一固定持久化目标上限 1,024：更小的注入路径限额同样生效，更大的注入上限不会提升该持久化上限 |

### 5.2 操作步骤与失败语义

1. **分配与记录归属**：`allocateStaging` 由 Store 生成随机 stagingId 与 `OperationResourceRef`，不写盘；`SafeFileJournal.beginStaging` 先把这个引用写入 operation `owned_resources_json`，再创建 `.staging/<id>` 与 `.meta/<id>.json`。sidecar 写失败时只清理仍为空的目录（同侧元数据由 journal 保留为失败引用）。
2. **独占写入**：`writeStagingFile` 只接受本 Store 登记的 `StagingHandle` 与相对 staging 内容路径；逐级检查目录、拒绝同名/大小写碰撞、`.meta`、保留路径和越界；文件使用独占创建，禁止覆盖已有 staging 文件；单文件限额在创建前/流式写入中执行；支持 `string`、`Uint8Array` 与异步块流。
3. **校验与持久化意图**：`scanStaging` 生成 staging manifest；`persistPublishIntent` 验证目标路径与目标不存在、扫描并校验 staging manifest/预期 hash、校验限额，然后把 `expectedDestination`/`expectedManifestHash` 写入 sidecar。`SafeFileJournal` 同时把发布意图写入 operation 的 owned resource `publishIntent`（复用现有 `owned_resources_json`，无需数据库迁移）。
4. **同卷、无覆盖原子发布**：`publishStaging` 在根写锁内复核根/句柄/sidecar、目标不存在、最终目标段与目标父目录现有同级项的跨平台 path-key 碰撞（大小写/NFC 归一化别名以 `PATH_UNSAFE(collision)` 拒绝）、目标与 staging 同卷（默认比较 `lstat.dev`，也可注入 `volumeId` seam；`EXDEV` 映射 `CROSS_VOLUME_UNSUPPORTED`）、staging manifest 与 sidecar 预期 hash 一致、staging 目录身份未变，然后才调用目录 `rename` 到不存在目标。目标已存在（空或非空）返回 `DESTINATION_EXISTS {targetPathKey}` 并保留既有目标与 staging；哈希/校验/rename 失败不产生可见目标。
5. **快照原语**：`createSnapshot(root, { snapshotId, selections, operationId, marker }, hooks?)` 只选择显式文件：先扫描源 manifest，记录归属、创建 staging，逐文件流式复制并重算目标 hash，扫描目标 manifest 并与源 manifest 比较，再重新扫描源选择集确认未变化，之后持久化发布意图并只发布到 `snapshots/<snapshotId>`。已有快照返回 `DESTINATION_EXISTS` 不覆盖；最终段同级碰撞以 `PATH_UNSAFE(collision)` 拒绝；源变化/缺失、链接/硬链接或校验失败时清理本次拥有的 staging 且不产生快照；若 `beforePublish` 钩子已经成功记录 journal `publishIntent` 而随后发布失败，则保留 staging 与 sidecar 供显式恢复/重试（不内联删除待恢复证据）；源文件从不被修改。
6. **提交后元数据**：`finalizeCommittedSidecar` 只有在目标存在、目标 manifest hash 等于预期、sidecar 归属有效且 staging 已不在时才删除 sidecar。`publishStaging` 成功返回后不会在版本控制外自动删除目标或快照。

### 5.3 文件占用与锁

- 读取/扫描/复制遇到 `EBUSY`、`EAGAIN`、`EWOULDBLOCK`、句柄/文件数耗尽或读取时的权限/占用错误，映射为 `FILE_LOCKED`（`busy_or_locked`、`too_many_open_files`、`access_denied_or_locked`）；目标不存在、源与已发布目标保持不变。
- 重试必须重新调用扫描/快照，不能复用旧 manifest 或哈希；`tests/integration/fs/locked-file.test.ts` 在 Windows 用独立 PowerShell 子进程以 `FileShare.None` 保持独占锁验证真实 `FILE_LOCKED`，释放后改写文件并验证重新哈希。
- 非 Windows 平台或无法启动锁夹具的环境明确 skipped 并记录原因，改用注入错误验证映射，不把 skipped 计入通过。

### 5.4 错误率与清理边界

- 新增 10 个稳定文件错误码（错误目录共 41 码，均含 zh-CN/en 消息与参数校验）：`PATH_UNSAFE`、`FILE_LINK_UNSAFE`、`FILE_LIMIT_EXCEEDED`、`FILE_CHANGED`、`FILE_INTEGRITY_MISMATCH`、`FILE_LOCKED`、`DESTINATION_EXISTS`、`CROSS_VOLUME_UNSUPPORTED`、`STAGING_OWNERSHIP_INVALID`、`FILE_IO_FAILED`。
- `DESTINATION_EXISTS.targetPathKey` 使用相对 path key；1,024 UTF-16 code units 的目标在 Unicode 折叠后可能扩展，错误 DTO 的字符串参数上限为 4,096、`validateErrorParams` 同界，确保长目标和 `ß`/`İ` 等折叠结果可通过 `parseErrorDto` 与 operation `last_error_json` 持久化。
- 对外错误参数只含安全枚举、相对路径 key 或安全数字；原始 OS 文本、异常消息、绝对路径与 cause 保留在 `AppError` 私有字段，不进入 DTO/JSON/本地化消息/日志。
- 自动清理只处理能从 operation owned resource、有效 sidecar、根身份（`rootId/dev/ino`）、operationId、marker 与 staging 路径多重验证的**未提交** staging 及其 sidecar。已记录但校验失败的 owned resource 保留并在 `ownershipIssues` 报告中返回 `STAGING_OWNERSHIP_INVALID`；未知 `.staging` 项、无归属文件列入 `unowned` 报告，不删除；带 `publishIntent` 的未提交 staging（即使 sidecar 已有意图而 journal owned resource 尚未写入 `publishIntent`，且无论目标是否已存在）保留并报告 `publish_intent_requires_recovery`，等待显式恢复/重试决定；已发布快照、已提交目标及包含符号链接/硬链接/非普通文件或折叠碰撞的 staging 树一律不删除。

## 6. Operation Journal 集成与恢复

### 6.1 记录顺序

1. `DurableOperationExecutor` 先持久化 operation 意图并 CAS 到 `in_progress`，再调用外部执行回调。
2. `SafeFileJournal.beginStaging` 在创建 staging 前把 `staging_path` owned resource（`rootId`、`.staging/<id>`、marker）追加到 operation。
3. 发布前 `SafeFileJournal.persistPublishIntent` 先写 sidecar 意图，再把 `publishIntent: { destination, manifestHash }` 写回 operation 的同一 owned resource；之后才允许 `publish`/`rename`。
4. 发布返回结果由执行器在重新读取最新 operation revision 后持久化为 `succeeded` 与 `result_json`（文件归属/意图更新导致 revision 增长时不会使用过期 revision）；发布后、结果落盘前中断留下 `recovery_required`，不自动二次发布。
5. `SafeFileJournal.createSnapshot` 使用 `beforeStagingCreate` / `beforePublish` 钩子在同一持久化顺序下执行快照；钩子失败不会继续发布，并仅清理本次拥有且目标不存在的 staging。

> 对带 `publishIntent` 的文件发布 operation，自动清理（含 `OperationReconciler.reconcile({ includeCleanup: true })`）会保留其 staging/sidecar 并报告 `publish_intent_requires_recovery`，不会删除待显式 retry 的证据；若 sidecar 已有 `expectedDestination`/`expectedManifestHash` 而 journal 更新尚未发生（崩溃窗口），`SafeFileStoreOperationFilePort` 也返回 `pendingPublishIntent`（即使目标已存在且归属/schema 有效），使自动清理保留并报告同一原因，而不是归属无效。恢复由 `SafeFileRecovery` 在显式重试/冲突处理后管理。

### 6.2 归属三重验证

清理/恢复必须同时匹配：① `.staging`、`.staging/.meta` 与 staging 目录均为真实目录且无链接/同级碰撞，`.meta/<id>.json` 存在、JSON strict schema 合法、`stagingId/relativePath/operationId/marker` 与 operation owned resource 完全一致；② sidecar 的 `rootId/rootDev/rootIno` 等于当前验证过的授权根身份；③ operation 确实拥有该 `.staging/<id>` 引用（`resource.rootId` 等于当前根），且目标不存在或未提交。若 sidecar 归属/schema 有效且记录 `expectedDestination`，即使目标已存在而 journal 尚未记录 `publishIntent`，也按待恢复 staging 返回 `pendingPublishIntent` 并保留/报告 `publish_intent_requires_recovery`，不归为归属无效。已记录引用其他项失败（含路径/rootId 超出当前文件端口授权范围，目标或服务元数据经链接，或读取 sidecar/staging 的 inspection 抛错）都保留文件并在 `OperationResourceCleaner.ownershipIssues` 报告 `{ code: 'STAGING_OWNERSHIP_INVALID' }`（具体内部原因可为 `sidecar_missing`、`sidecar_invalid`、`sidecar_mismatch`、`root_mismatch`、`operation_mismatch`、`staging_mismatch`、`outside_authorized_root`、`ownership_marker_mismatch`、`unexpected_content`、`inspection_failed`、`unsafe_staging_tree` 等，不对外暴露原始错误）；不在当前被审计 operation 的 owned resources 中的额外 `.staging` 项（可能属于其他 operation 或用户）仅列入 `unowned` 报告并保留，`SafeFileStoreOperationFilePort` 不删除未归属内容。

### 6.3 未知/失败发布恢复分支

`SafeFileRecovery`（`checkEvidence` / `recover(operationId, { retry? })`）与 `OperationReconciler` 配合，所有分支都不覆盖既有目标、不新建重复快照、不删除已发布目标：

目标路径或目标内部出现 junction/symlink 时 `verifyDestinationManifest` 返回 `FILE_LINK_UNSAFE`，`recover` 原样返回该错误并保持 operation 非终态，不产生 committed 证据；目标文件被占用/暂时不可读或扫描中变化时返回对应的 `FILE_LOCKED`/`FILE_IO_FAILED`/`FILE_CHANGED`，不误报为 `conflict`。显式 retry 的 rename 返回 `DESTINATION_EXISTS` 后重新验证目标时，若二次校验返回上述任一错误也原样传播，不落入 `conflict`。

| 条件                                                                | 结果/动作                                                                                                                                                                                                                                                                          | 对应集成测试名称（`tests/integration/fs/file-recovery.test.ts` 等）                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 目标存在且 manifest hash 等于预期                                   | 视为已完成证据：`performed`/`committed`；非终态或 `recovery_required` 记录 `succeeded` 与恢复结果，不二次发布；已是 `succeeded` 返回 `already_committed`；已是终态 `failed` 时不再改状态，返回 `already_committed` 且 `operationUpdated:false`，不误报冲突；可在确认后移除 sidecar | `reconciles a crash after publish from target manifest evidence without republishing`；`marks a crash after publish as committed through explicit recovery and preserves the target`；`preserves a committed target when the operation is already failed`                                                      |
| 目标不存在且完整 staging 存在                                       | 无显式 retry 时返回 `retry_required`，`in_progress` 转 `recovery_required`，保留 staging；只有 `recover(id,{retry:true})` 才在同一无覆盖/校验流程下重试                                                                                                                            | `requires an explicit retry when target is absent and intact staging exists`；`moves in_progress to recovery_required when staging is intact but no retry was requested`                                                                                                                                       |
| journaled 快照在 `beforePublish` 已记录意图后发布失败（如 `EXDEV`） | 快照的 catch 不内联删除 staging/sidecar；operation 进入 `recovery_required`，`recover` 返回 `retry_required`，显式 `retry:true` 可重新校验并发布                                                                                                                                   | `preserves journaled snapshot staging after publish failure for explicit recovery retry`                                                                                                                                                                                                                       |
| 终态 `failed`/`succeeded` 且目标不存在                              | 返回 `not_applicable`（`operationUpdated:false`），不发布、不删除 staging、不改变终态；显式 retry 仅允许 `pending`/`in_progress`/`recovery_required`                                                                                                                               | `does not publish or mutate state when explicit retry is requested for terminal operations`                                                                                                                                                                                                                    |
| 目标存在但 hash 不等或不是安全目录                                  | `conflict`：报告预期/观察 hash，保留目标与 staging，不改 operation，不覆盖/删除任何一方                                                                                                                                                                                            | `reports a conflict and preserves both sides when an existing target hash differs`；`resolves a raced destination commit or conflict without overwriting the target`                                                                                                                                           |
| 目标缺失但 staging 内容/清单不完整或被篡改                          | `integrity_invalid`（`FILE_INTEGRITY_MISMATCH`），保留 staging 以便诊断，不发布                                                                                                                                                                                                    | `reports integrity_invalid when staged content is tampered and ownership_invalid when sidecar is invalid`                                                                                                                                                                                                      |
| sidecar 缺失/损坏/与 journal 意图或 operation 不匹配/树不安全       | `ownership_invalid`（`STAGING_OWNERSHIP_INVALID`），不清理、不发布                                                                                                                                                                                                                 | `reports integrity_invalid when staged content is tampered and ownership_invalid when sidecar is invalid`；`preserves tampered, missing, wrong-operation and wrong-root sidecars with STAGING_OWNERSHIP_INVALID`；`rejects a sidecar whose destination disagrees with journal intent and unsafe staging trees` |
| 未提交 owned staging 清理                                           | 仅删除三重验证通过且不带 `publishIntent` 的 staging 与 sidecar，更新 operation owned resources 并追加 `operation_resources_cleaned` 审计；清理未知项报告到 `unowned` 不删除；校验失败的已记录引用进入 `ownershipIssues`（`STAGING_OWNERSHIP_INVALID`）；重复清理幂等               | `removes owned staging and sidecar, preserves unowned files and snapshots, and is idempotent`；`preserves tampered, missing, wrong-operation and wrong-root sidecars with STAGING_OWNERSHIP_INVALID`                                                                                                           |
| 未提交 publishIntent staging 自动清理                               | 自动清理保留 staging/sidecar，并在 `preserved` 中报告 `publish_intent_requires_recovery`（sidecar-only 意图即使目标已存在也按此分类）；待 `SafeFileRecovery` 显式 retry 或人工处理，不自动删除证据                                                                                 | `preserves publish-intent staging from automatic cleanup until explicit retry`；`preserves staging when sidecar has a publish intent absent from the journal resource`；`preserves sidecar-only intent as pending recovery even when the destination exists`                                                   |
| 已发布快照                                                          | 永不当作 staging 自动清理（带 publishIntent 时按上一条保留）；目标 hash 不匹配时报告冲突并保留双方                                                                                                                                                                                 | `never cleans a published snapshot as staging`                                                                                                                                                                                                                                                                 |

### 6.4 人工冲突处理

遇到 `conflict` 或 `ownership_invalid` 时，不自动重试、不删除目标或 staging。人工应先核对 `FileRecoveryReport` 的 `destination`、预期/观察 `manifestHash`、operation 的 `publishIntent` 与 sidecar 内容；如需保留冲突目标，由用户确认后改用新的未占用目标重新执行一次明确的发布操作；如需清理未提交 staging，必须确认 sidecar、根身份和 operation 归属均通过校验，并保留未归属资源供审计。任何“强制覆盖已有快照/目标”的做法不在本变更契约内。

## 7. 验证边界

- 自动化测试使用系统临时目录、合成文件与临时 SQLite 数据库；不访问 `probes/runtime/`、宿主数据或真实用户目录。
- `tests/unit/file-path-policy.test.ts`、`file-manifest.test.ts`、`file-system.test.ts` 与 `tests/integration/fs/` 覆盖路径、限额、canonical/manifest、授权根、链接/硬链接、扫描注入、staging/sidecar、原子发布/无覆盖/跨卷、快照、锁定、journal/恢复/清理各分支。
- 实际执行环境、通过/跳过项、Linux/Node 版本结果与未验证残余见 [P1-SAFE-FILES-REPORT.md](P1-SAFE-FILES-REPORT.md)。本手册不把 Windows 文件符号链接权限限制、TOCTOU 残余或本地测试声称为 DSH Desktop 实机 D 部分验收通过。

## 8. P2 受控工作流/节点目录树（`workflow-board-sessions` 使用的 `DirectoryTreeService`）

- P2 新增 `src/infrastructure/fs/directory-tree-service.ts` 与 `workspace-directory.ts`，在既有 `SafeFileStore` 上增加受控目录树能力：只接受已授权根；`.decision-flow` 容器按受控方式建立/校验；staging 树在同一个受控 `.staging` 下创建，目录创建/写入通过 `SafeFileStore` 完成；发布前核对 staging 清单与树安全（拒绝链接/重解析点/越界/大小写与 NFC 折叠碰撞等），同卷无覆盖发布（`rename`），发布后复核目标树/清单哈希；只清理能从 sidecar/归属证据确认属于当前 operation 的 staging。
- 布局：工作流创建在 Workspace 的 `.decision-flow/.staging/<stagingId>` 初始化后发布到 `.decision-flow/workflows/<workflowId>`（含 `workflow.sqlite`）；工作流根下 `.staging` 用于节点树 staging，`nodes/<nodeId>` 为节点目录。D5 节点布局实测顶层为 `agent`、`handoff`、`inputs`，`agent` 下为 `artifacts` 与 `work`；当前实现不创建 `outputs` 目录。宿主原生的只读 Session 以封闭目录（`nodes/<nodeId>/agent`）准备，但**不**把工作流/节点目录宣称为 P4 的 Agent 工具或写入 guard；P4 前只读是宿主公开权限预设的复核。
- 进程重启后的 staging 恢复：`SafeFileStore.recoverStagingHandle(root, { stagingId, operationId, marker })` 重新校验根身份/ownership sidecar/树安全后，从 sidecar 建立新的句柄；`DirectoryTreeService` 的内存句柄表为空时授权根并调用它，再执行目录创建/发布意图/发布；缺失 staging、链接/不安全树、错误 operation/marker 或错误根路径仍以 `STAGING_OWNERSHIP_INVALID` 拒绝。`finalizeCommittedSidecar`、`removeOwnedStaging`、`retryPublishFromRecovery`、发布树/清单校验本身不依赖内存句柄。
- 错误与恢复：缺失/不安全根、未知 staging、目标已存在/冲突、跨卷发布、清单/哈希不一致、链接/重解析点或不安全树以稳定文件错误码（如 `PATH_UNSAFE`、`DESTINATION_EXISTS`、`FILE_LINK_UNSAFE`、`FILE_INTEGRITY_MISMATCH`、`FILE_CHANGED`、`FILE_IO_FAILED` 等）报告；不覆盖既有目标、不删除未知/非归属文件。工作流创建恢复使用的 staging 证据（`staging_id`、`publish_manifest_hash` 等）持久化在全局库创建意图中，不借用 P1 operation journal 的 owned resource 记录。
- 测试：`tests/integration/fs/directory-tree.test.ts` 覆盖合法树、链接/越界/已存在目标/跨卷、发布后清单复核与归属 staging 清理；`tests/integration/workflows/workflow-creation.test.ts`、`root-provisioning.test.ts` 覆盖创建/根 provisioning 下的崩溃点与恢复；真实 rc.2 上根节点目录/文件实测结果见 [P2-WORKFLOW-BOARD-REPORT.md](P2-WORKFLOW-BOARD-REPORT.md)。
