# Design

## Context

动机和需求见 [proposal.md](proposal.md) 与 [safe-file-store/spec.md](specs/safe-file-store/spec.md)。本变更要在 `foundation-domain-contracts` 与 `foundation-persistence` 之后实现，复用共享错误目录、DTO、operation journal、CAS 与恢复框架；在 P2/P4 的 Host 写入 guard 接入前，它只提供**服务端文件 I/O 边界**，不宣称 Agent 已经被限制为只能写 artifacts/work。

已确认约束与事实：

- Q6：文件存储只使用调用方明确授权的根；P1 测试用临时目录，不触碰真实项目。
- Q7：默认限额为单文件 256 MiB、单 manifest/snapshot 2 GiB、20,000 个条目、相对路径 1,024 字符、深度 32；以可注入的 `FileStoreLimits` 实现，后续可配置化。
- Q15：节点产物使用独立目录，不在原项目上直接执行；P1 仍不实现节点业务目录，只提供安全文件原语。
- P0 已在 Windows x64 上直接验证 junction、硬链接、ADS、保留名、尾点、大小写/遍历/绝对别名可被文件工具拒绝；该探针账户创建文件符号链接时遇到 EPERM，因此 P1 测试在无权限环境必须记录 skipped 而不是假通过。P0 的 Host guard 与 completed guard 是 Agent 调用的运行时约束；本变更的 SafeFileStore 是服务自身必须使用的存储边界，两者不能互相替代。
- 外部资料：[Node.js v24 fs](https://nodejs.org/docs/latest-v24.x/api/fs.html)（`lstat`、`fstat`、`FileHandle`、`O_NOFOLLOW`/排他 flags、Promise API 的线程池与并发提醒）、[Node.js v24 path](https://nodejs.org/docs/latest-v24.x/api/path.html)、[Node.js v24 crypto](https://nodejs.org/docs/latest-v24.x/api/crypto.html) 与 [RFC 8785 JSON Canonicalization Scheme](https://www.rfc-editor.org/rfc/rfc8785.html)。实现采用 Node 内置模块，不新增原生依赖。

## Goals / Non-Goals

**Goals:**

- 通过 AuthorizedRoot、相对路径策略、逐级身份检查、拒绝链接/硬链接和非普通文件，建立可测试的存储边界。
- 提供确定性 manifest（path key、大小、SHA-256、canonical JSON/hash）、受控 staging、同卷原子目录发布、不可变快照和可注入限额。
- 与 journal/CAS/恢复结合，使中断、占用、输入变化和未知提交结果都能安全处理，且不误删用户文件或已发布快照。
- 在 Windows/Linux 的临时根上验证，不以开发机结果代替真实 Desktop 的后续 AT-13 D 部分。

**Non-Goals:**

- 不实现 OS 级沙箱、ACL、Windows Low 标签、Agent 工具还原/guard 或 `cwd` 隔离；这些属于 DSH Host/P4 集成。
- 不实现制品预览 UI、MIME/富媒体渲染、ZIP release、归档/删除、跨节点发布、文件锁服务或分布式文件系统。
- 不提供覆盖已有已发布目录的 API；也不清理用户文件、Worktree 或真实项目。
- 不决定 P4 的节点目录布局；只定义 root、staging、snapshots 的原语约定，供后续服务绑定到具体布局。

## Decisions

### D1. AuthorizedRoot 与 API 边界

- `AuthorizedRoot` 只能由 `SafeFileStore` 的根工厂从可信的绝对目录路径创建：路径来自上层配置/已授权 Workflow 根，不来自模型、UI 相对路径或使用者提供的字符串拼接。工厂会解析规范绝对路径并 `lstat` 检查它本身、父目录身份和类型；不是真实目录、是链接/重解析点或身份不明时拒绝创建。
- 根句柄以运行时私有身份集合（如 `WeakSet`）登记，公共 API 只接受这个句柄而不是裸根字符串；所有操作从根句柄保存的已规范绝对位置加相对路径重新 resolve。TypeScript 品牌类型不是安全边界，运行时检查必须存在。
- P1 的 SafeFileStore 以单个已授权根实例化，预留服务目录为相对根下的 `.staging/`（同时放 `.staging/.meta/` 归属 sidecar）与 `snapshots/`；源目录由上层给出相对根的路径。P1 不自动创建节点目录，P4 再决定这些目录在节点/Workflow 根中的最终绑定。
- 对外操作只接收相对 POSIX 风格路径（以 `/` 分段），不接收原生绝对路径、盘符、UNC 或以反斜杠伪装的分隔符。API 不暴露任意 `open`/`rename`/`rm`；只暴露扫描、manifest、创建 staging、写 staging 文件、提交 staging 目录、创建快照与恢复清理这些受控动作。

### D2. 相对路径语法与路径键

- 语法校验先于任何文件系统访问：拒绝空路径、空段、`.`、`..`、前导/尾随 `/`、反斜杠、盘符前缀、UNC、以 `/` 开头、任何 NUL/C0 控制字符与 DEL、以及 Windows 不可移植字符 `< > : " | ? *`。拒绝 ADS 冒号、保留设备名（大小写不敏感，包括带扩展名形式与尾点/尾空格变体）、段尾点/空格。保留名集合至少包含 `CON`、`PRN`、`AUX`、`NUL`、`COM1`–`COM9`、`LPT1`–`LPT9`。
- 长度上限默认是相对显示路径的 1,024 个 UTF-16 code unit，深度上限 32 段；限额可注入，但非法/非正值配置必须拒绝。路径本身含合法 Unicode、空格和未超限的深层目录时允许；显示名原样保留，不强制大小写转换。路径长度/深度超限属于纯语法拒绝，在文件系统访问前返回 `PATH_UNSAFE`（`too_long`/`too_deep`）；`FILE_LIMIT_EXCEEDED` 只用于单文件字节、累计字节和条目数等文件内容/清单限额。
- 规范化 path key 对每个段做 Unicode NFC 和 locale 无关的大小写折叠（实现为 `normalize('NFC').toLowerCase().toUpperCase().toLowerCase().normalize('NFC')` 的受测试约束近似折叠：`ß/ẞ/SS` 与 `σ/ς/Σ` 合并；`İ` 折叠为 `i` + 组合点 U+0307，不与 `i` 合并），用 `/` 连接。路径键用于比较、排序、去重与 manifest，显示路径保留原始写法。公共用户路径与发布目标拒绝顶层 `.staging`/`snapshots`（`snapshots/<单段合法 snapshotId>` 除外），公共 staging 写入与发布目标拒绝 `.meta` 段。快照选择源允许读取并在快照内容目录中保留用户显式选择的 `.meta` 命名内容（内部复制不经公共 `writeStagingFile`，且不触及根级 `.staging/.meta` 服务元数据）。发布目标持久化路径长度统一固定上限 1,024（Store/sidecar/journal DTO 一致）；更小的注入路径限额同时生效，更大的注入上限不会提升该持久化上限。
- 对大小写/归一化碰撞采取**跨平台保守策略**：即使在大小写敏感的文件系统上也拒绝两个 key 相同的条目；避免当前平台可存、搬到 Windows 后互相覆盖。目录扫描和 staging 写入都以集合检查碰撞，冲突返回 `PATH_UNSAFE`。
- 真正的文件系统访问总是用平台 `path.join(rootAbs, ...segments)`，其中 segments 已经通过纯语法校验；解析后的绝对路径还必须做“包含在根内”的最终断言（深度/长度/解析结果），不把字符串前缀判断当作唯一保护。

### D3. 链接、身份与 TOCTOU 处理

- 每一级中间分量用 `lstat`（优先 `bigint: true`）确认是普通目录而非符号链接/junction/重解析点；最终条目要求 `isFile()` 且 `nlink === 1`，拒绝硬链接、设备、FIFO、socket 等。`stat` 只用于在已确认安全后读取大小/时间，不用 `stat` 代替 `lstat` 做类型判断。
- 目标验证与存在性检查复用逐级目录前缀校验：所有已存在的祖先段必须为真实目录且无同级 path-key 碰撞；目标路径中任一级（含最终目标）为 junction/symlink 时以 `FILE_LINK_UNSAFE` 拒绝，绝不把链接指向根外的文件当作已提交证据。sidecar 归属检查遇到祖先或最终目标为链接时保守以 `STAGING_OWNERSHIP_INVALID(sidecar_invalid)` 拒绝，不报告 `targetExists:true`。目标扫描遇到 `FILE_LOCKED`/`FILE_IO_FAILED`/`FILE_CHANGED`/`FILE_LINK_UNSAFE` 时原样传播；恢复显式重试在竞态 `DESTINATION_EXISTS` 后二次校验失败也原样传播，不误报为 `conflict`。
- 根、目录和文件的身份使用操作系统提供的 BigInt 统计字段比较 `dev`/`ino`（以及 size/mtime 作为辅助），不能可靠取得身份的环境对需要身份保证的操作 fail-closed。Node 没有可移植 `openat`/递归句柄，所以采用：先逐级校验 → 对文件使用 `FileHandle` 打开（POSIX 最终段加 `O_NOFOLLOW` 时使用）→ `fstat` 与先前 `lstat` 身份复核 → 通过句柄读取/写入；若身份变化返回 `FILE_CHANGED`。
- 无法消除的残余：校验父目录后、打开子项前的路径替换以及父目录被并发重命名/替换，仍可能发生在服务尚未独占的根上。控制措施是把服务可写区域放在 Agent 无权写入的根/staging/snapshot 目录、对同一 Store/Root 的写操作按根串行化、发布时检查目标并防止已有目标覆盖；不把该措施声称为 OS 级防并发恶意替换。发现身份不符或无法验证必须停止，不继续重试跟随未知路径。
- 文件 I/O 使用 `node:fs/promises` 的异步句柄/流接口；Promise API 使用线程池且不是同步 API，所有对同一根/目标的修改由 Store 的写锁串行化（同一 Store 内以稳定 `rootId` 为锁键，重复 `authorizeRoot` 得到的多个句柄共享同一队列；跨 Store 仍由上层单写者约束），不在 check 与 use 之间共享可变树状态。进入锁读取 `rootId` 前先验证句柄在运行时登记表中，`null`/`undefined`/伪造对象等非登记句柄一律以 `PATH_UNSAFE(forged_root)` 拒绝。单文件 fsync 后发布；目录 fsync 仅在平台支持时 best-effort 尝试（Windows 跳过，失败不阻断已 fsync/校验的文件），时间戳不进入完整性哈希。
- 服务元数据路径 `.staging`、`.staging/.meta` 与 staging 目录本身在 sidecar 读/写、归属检查、清理、发布/重试、staging 扫描和根枚举前都经过真实目录前缀校验，拒绝 junction/symlink/重解析点与同级碰撞且不跟随；归属检查还检测 staging 树各目录内的 path-key 折叠碰撞并把这类树标记为不安全而保留；`assertWithinRoot` 只是词法断言，不能替代逐级组件检查。

### D4. Manifest、canonical JSON 与快照

- Manifest 是版本化 JSON：固定 `schemaVersion: 1`，条目按 `pathKey` 升序；`displayPath`/`pathKey` 相对授权根，条目只包含 `pathKey`、`displayPath`、`kind: "file"`、`size`、`sha256`（64 位小写 hex）。不包含绝对路径、mtime、权限、宿主信息或未验证字段；`normalizeFileManifest` 只重建/校验这些字段，超长/非法条目或乱序/重复条目以 `FILE_INTEGRITY_MISMATCH(manifest_invalid)` 拒绝。
- Canonical JSON 使用 RFC 8785 的确定性序列化目标（对象键按 UTF-16 代码单元排序、无额外空白、数字安全整数、按 JCS 规则转义字符串、无 undefined），manifest 哈希为输出 UTF-8 字节的 SHA-256。实现要有已知向量和跨平台/跨 Node 版本测试，避免依赖 `JSON.stringify` 的插入顺序。
- 扫描对每个条目在读取前检查路径规则、类型、nlink 和限额；大小从已打开句柄/实际流式读取两者核对，实际读到的字节数超过 stat 或限额即失败，防止读取期间增长。哈希用流式 SHA-256，不把大文件整块读入内存。
- `snapshot` 接收显式选择列表（相对根的显示路径）与目标 `snapshotId`：先验证选择内路径全部合法、在源目录下是普通单链接文件，读取并计算源 manifest；复制到 staging 时重新哈希；复制完成后重新扫描源选择集，若源 hash/身份/存在性改变即返回 `FILE_CHANGED`/`FILE_INTEGRITY_MISMATCH` 并丢弃 staging。目标 manifest 与复制内容一致才发布到 `snapshots/<snapshotId>`；未选择条目、staging、日志、数据库、凭证一律不进入快照内容目录；用户显式选择且名为 `.meta` 的普通用户内容按源相对路径原样保留，与根级 `.staging/.meta` 服务 sidecar 命名空间无关。
- P1 只把 manifest 校验值（manifest hash、文件数/字节数等安全摘要；staging sidecar 保存 `expectedManifestHash`）持久化在 operation 结果/恢复证据和 sidecar 中，不持久化完整 manifest 条目表；快照内容目录只包含被选中的文件及源的相对路径，不包含 manifest 或 sidecar 文件。P4 如需可移植的快照内 manifest，应通过单独的受控元数据路径另行规定且不计入内容 manifest；P1 不新增数据库 manifest 表，P4 再按技术设计加入 `manifests`/`manifest_entries` 并引用同一算法。

### D5. Staging、原子发布与错误语义

- staging 创建在 `<root>/.staging/<stagingId>/`，由 Store 生成不可由调用方选择的随机/唯一 stagingId（`stg-<32 hex>`）；staging 归属 sidecar 放在 `<root>/.staging/.meta/<stagingId>.json`，固定 schema 包含 `schemaVersion: 1`、`stagingId`、`operationId`、`marker`、`rootId`、`rootDev`、`rootIno`、`relativePath`、`createdAt`、`expectedDestination`、`expectedManifestHash`（受控写入、先持久化后使用；初始预期字段为 null，发布前同时更新）。sidecar 不进入发布内容，也不由扫描/快照收录。
- 写 staging 文件只允许新路径，采用独占创建（如 `wx`）并逐级校验；不允许覆盖已有 staging 文件，不允许将文件写到 `.meta` 或目录之外。每次写入后更新/记录目标清单；发布前生成并验证 staging manifest（内容、大小、哈希、链接/身份、限额）。
- 发布是**目录整体**操作：验证 staging 内 manifest 与预期 hash、目标不存在、staging 与目标父目录同卷（比较设备/volume 身份，测试可注入 `volumeId`）、目标父目录为已授权根内的真实目录（发布前在根写锁内再次 lstat/类型检查；父目录并发替换仍属于 D3 的 TOCTOU 残余）。发布前可逐级安全创建缺失的普通父目录（如 `snapshots/` 或目标父目录；不创建 `.staging`/`.meta` 等保留路径）；空父目录在失败时可能保留，但不会产生可见目标。随后使用同卷目录 `rename` 到不存在目标（`DESTINATION_EXISTS` 预先拒绝）。不采用逐文件复制/覆盖或跨卷复制 fallback；`EXDEV` 映射为 `CROSS_VOLUME_UNSUPPORTED`。
- 目标已存在时不能重命名覆盖；P1 通过服务拥有的目录命名空间、根写锁、发布前再次 `lstat` 拒绝存在目标，并在测试中覆盖“先存在空/非空目录”的情况。若在服务不控制的根上有人并发创建目标，POSIX `rename` 可能替换空目录；这是服务-owned roots 的边界条件，P1 明确不提供对恶意并发写入者的 OS 级隔离；实现必须在发现身份变化时报告，不伪称已解决。
- 所有失败都以稳定错误码返回，包含内部 cause；不把半成品放进目标路径。具体错误码加入共享目录：`PATH_UNSAFE`、`FILE_LINK_UNSAFE`、`FILE_LIMIT_EXCEEDED`、`FILE_LOCKED`、`FILE_CHANGED`、`FILE_INTEGRITY_MISMATCH`、`DESTINATION_EXISTS`、`CROSS_VOLUME_UNSUPPORTED`、`STAGING_OWNERSHIP_INVALID`、`FILE_IO_FAILED`。`EEXIST` 映射 `DESTINATION_EXISTS`，`EXDEV` 映射 `CROSS_VOLUME_UNSUPPORTED`，临时占用/锁映射 `FILE_LOCKED` 或既有 `PERMISSION_DENIED`（无法可靠归类用 `FILE_IO_FAILED`）；不暴露原始 OS 文本到对外 DTO。
- 缺失/无法读取的选择项或扫描中消失的条目属于 `FILE_INTEGRITY_MISMATCH`；锁定导致读取失败属于 `FILE_LOCKED`；磁盘满、权限/句柄错误归属明确的稳定错误并保留可诊断 cause。

### D6. 快照与 journal 的协作

- Store 的 staging/快照操作通过 `SafeFileJournal` 衔接 operation journal：创建 staging 前把 owned resource 写入 operation 的 `owned_resources_json`；发布前先把 sidecar 意图与 operation 的 `staging_path.publishIntent: { destination, manifestHash }` 持久化（复用现有 JSON 列，无需迁移），再执行 rename；`DurableOperationExecutor` 在外部回调返回后重新读取 operation 最新 revision，再持久化 succeeded/failed/recovery_required 结果，以使回调期间合法的资源/意图更新不会造成 `CONFLICT_REVISION`。
- `SafeFileRecovery` 提供 `checkEvidence`/`recover(operationId,{retry?})` 与 `OperationReconciler` handler：目标存在且 manifest hash 等于预期视为已提交证据（非终态或 recovery_required 会记录 succeeded；operation 已是 succeeded 返回 `already_committed`；operation 已是终态 failed 时不再改状态，返回 `already_committed` 且 `operationUpdated:false`，不误报冲突）；目标不存在且完整 owned staging 存在时默认只报告 `retry_required`（`in_progress` 转 `recovery_required`），只有显式 `retry:true` 且 operation 为非终态（`pending`/`in_progress`/`recovery_required`）才在同一校验/无覆盖流程下重试；终态 `failed`/`succeeded` 遇目标缺失返回 `not_applicable` 且不发布、不改变状态；目标 hash 不等或类型不合法报告 `conflict` 并保留双方；目标路径经链接或扫描遇到锁/IO/变化错误时返回 `FILE_LINK_UNSAFE`/对应可重试错误，不产生 committed 证据（包括显式重试 rename 竞态 `DESTINATION_EXISTS` 后的二次目标校验失败，原样传播错误）；staging/清单不完整报告 `integrity_invalid`；sidecar 缺失/损坏/不匹配/树不安全（包括非法 `expectedDestination` 合法 JSON 篡改或树内折叠碰撞）报告 `ownership_invalid`/`STAGING_OWNERSHIP_INVALID`；资源查找要求 `resource.rootId` 等于当前授权根，避免跨根误用意图。恢复/清理不删除已提交目标或快照，不覆盖任何一方。
- Recovery 清理前缀只限 `.staging/<stagingId>` 与 `.meta/<stagingId>.json`，且必须先验证 `.staging`、`.staging/.meta`、staging 目录均为真实目录（非链接、无碰撞，staging 树内各目录也不得有 path-key 折叠碰撞），再验证 sidecar 的 operationId、marker、stagingId、根身份（`rootId/rootDev/rootIno`）、资源引用在下层 journal 中属于该 operation；删除自动清理不得处理带 `publishIntent` 的 staging，或 sidecar 已有 `expectedDestination`/`expectedManifestHash`（journal 更新尚未完成的崩溃窗口，即使目标已存在但 sidecar 归属/schema 有效）的 staging（均保留并报告 `publish_intent_requires_recovery`，等待显式恢复/重试决定），已记录但未匹配/无法验证的 owned resource（含 `inspection_failed`/`outside_authorized_root`、目标经链接）保留并在 `OperationResourceCleaner` 的 `ownershipIssues` 中返回 `STAGING_OWNERSHIP_INVALID`，无归属额外项保留并列入 `unowned` 报告。`OperationResourceCleaner` 通过 `SafeFileStoreOperationFilePort` 接入这些验证；`snapshots/` 下已发布目录从不是可清理的 staging；不递归清空根或未知目录。
- `createSnapshot` 在 `beforePublish` 钩子已经成功记录 journal `publishIntent` 之后若发布失败，保留 staging/sidecar 供显式恢复；仅在尚未记录 journal 意图且目标不存在时内联清理本次 staging。
- P1 不实现上层业务 operation kind，只用测试用 snapshot/publish 操作验证协作；P4 在成功发布后登记业务 manifest/快照记录，数据库提交与文件发布仍由 journal 恢复；不允许通过删除已发布快照来“修复”DB 失败。
- 提交到 `snapshots/<snapshotId>` 的唯一性由目标不存在 + Store 根写锁保证；重复调用同一个 operation 若发现目标已存在且 manifest hash 一致，视为已提交证据而不重复改名；不一致则报告冲突并保留两者供人工确认，不覆盖原快照。

### D7. 平台覆盖与测试

- 单元测试纯策略：所有非法/合法相对路径、保留名、ADS、Unicode 归一化/大小写碰撞、长度/深度边界、canonical JSON 已知向量、限额计算。
- 文件系统集成测试每次在 `mkdtemp` 临时根上创建真实文件/目录（不提交用户数据），覆盖有效扫描/manifest/hash、文件内容/大小变化、文件增多、链接/硬链接/非普通文件拒绝、只读/占用/权限错误、同卷发布、已有目标、故障注入（写入中/哈希中/校验时/rename 前/后）、sidecar/ownership 清理、快照源修改和已存在快照保护。
- Windows 测试创建 junction/hardlink 夹具；ADS/保留名/尾点由纯路径策略表驱动测试在文件系统访问前拒绝（P0 已有真实 Windows 文件工具拒绝证据；NTFS 不允许把 ADS/保留名作为普通可创建路径，故不把它们伪造成普通夹具）。符号链接依赖开发者/CI 权限，无法创建时记录 skipped 并以后在授权实机补测，不能当通过。Windows 文件占用用独立子进程持有独占句柄验证 `FILE_LOCKED`；POSIX 若有等价可重复方式则验证，否则记录平台差异并仅用注入映射，不记为通过。
- 长路径测试生成绝对路径 >260 字符、Unicode/空格名称，要求调用方式不依赖人工 `\\?\` 前缀；如 Node 运行时无法打开合法路径，则返回安全错误并记录平台限制。
- `FileStoreLimits` 测试小值（例如单文件 64 B、总 128 B、2 条目）而默认值另测不受覆盖；整棵扫描在遇到超限条目后必须不再发布任何目标。
- CI 定义覆盖 Windows/Linux、Node 24.22.3/26.x；本地已实际在 Windows x64 与 Linux（WSL2 Ubuntu）的 Node 24.22.3/26.8.2 上运行同一套件，记录实际通过/跳过与原因（见 `docs/development/P1-SAFE-FILES-REPORT.md`）；不把这些测试称为 DSH Desktop 实机验收。

| 交付                                      | 任务                  | 验收/测试                                  |
| ----------------------------------------- | --------------------- | ------------------------------------------ |
| 根句柄、路径校验、身份/链接检查、错误映射 | T1-05                 | AT-13 I 的路径/别名/链接/占用场景          |
| manifest、staging、无覆盖发布、快照、限额 | T1-05                 | AT-13 I；表驱动大小/数量/失败注入          |
| journal 所有权、恢复/未知发布             | T1-06 文件部分、T1-08 | AT-15 文件 staging/恢复；无归属资源保留    |
| 跨平台 CI 与文档                          | T1-08                 | Windows/Linux 矩阵、跳过项记录、命令可复现 |

## Risks / Trade-offs

- **Node 路径 API 无 `openat`，TOCTOU 不能完全消除** → 服务根/快照禁止 Agent 写入、逐级 lstat、句柄 fstat 复核、独占创建、根写串行化、目录整体发布；不把服务端校验声称为 OS 级安全隔离；P4 必须继续接入 Host guard。
- **Windows 保守策略可能拒绝原本能存的文件名** → 以跨平台可移植与安全优先，拒绝 `< > : " | ? *`、大小写/归一化碰撞和保留名；错误给出可本地化原因与相对路径键，不泄漏绝对路径。后续如需放宽必须在有真实测试证据的变更中调整。
- **快照/发布与 DB 不原子** → 依赖 operation journal、sidecar 和目标 manifest 证据；未知提交不重发、不覆盖；未归属资源保留，人工恢复路径可审计。
- **大文件/海量文件导致资源消耗** → 可注入限额、流式哈希/复制、在扫描与发布前执行限额、超限 fail-closed；默认数值按 Q7，后续可在有实测后再调整。
- **平台差异（符号链接权限、Windows 文件锁、长路径）** → 独立夹具矩阵、记录 skipped、不把未跑项写入通过；AT-13 的 D 部分和真实 Windows 产物流程仍待后续阶段。
- **共享错误码/日志目录扩张** → 只新增含义唯一的持久化/文件错误码；所有新码同时加入 zh-CN/en 目录与测试，日志仍只用白名单和相对路径键。

## Migration Plan

本变更不新增数据库 schema 迁移，复用上一变更已创建的 `operations.owned_resources_json` 与审计；不修改已有用户文件。实现顺序必须在 `foundation-domain-contracts` 与 `foundation-persistence` 之后：

1. 先实现路径策略、AuthorizedRoot 与错误码/DTO；用纯单测与临时根集成测试固定 fail-closed 行为。
2. 实现 manifest、staging、限额和目录发布；再实现快照及源/目标复核；每步在测试中注入失败，禁止破坏已发布目录。
3. 最后接入 operation journal 的 ownership/recovery 端口，用 fake/临时库验证未知发布结果与重启清理。
4. 回滚仅限移除本变更代码；不得通过删除用户文件或快照恢复；已发布数据由用户确认的恢复流程处理（属于后续阶段）。

## References

- [Node.js v24 fs](https://nodejs.org/docs/latest-v24.x/api/fs.html)
- [Node.js v24 path](https://nodejs.org/docs/latest-v24.x/api/path.html)
- [Node.js v24 crypto](https://nodejs.org/docs/latest-v24.x/api/crypto.html)
- [RFC 8785 — JSON Canonicalization Scheme](https://www.rfc-editor.org/rfc/rfc8785.html)
- [RUNTIME-REPORT.md](../../../docs/development/RUNTIME-REPORT.md)（P0 Windows 链接/别名/保护矩阵证据）
