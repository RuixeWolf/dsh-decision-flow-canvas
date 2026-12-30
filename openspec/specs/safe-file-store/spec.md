# safe-file-store Specification

## Purpose

定义服务端文件存储的安全边界，使授权目录内的路径校验、内容清单、受控写入、快照和失败恢复在进入产物、复制与发布功能前即可被独立验证。

## Requirements

### Requirement: Authorized root boundary

SafeFileStore SHALL 仅通过服务创建的 `AuthorizedRoot` 接受文件操作；根 MUST 是已存在可信目录的规范绝对路径，并在使用前验证其身份与可写范围。所有公共操作 MUST 只接收相对路径；任意绝对路径、伪造根句柄或不匹配 MUST 以 PATH_UNSAFE 拒绝。

#### Scenario: Valid authorized root opens for relative operations

- **WHEN** the service creates an authorized root from an existing trusted temporary directory
- **THEN** relative operations within that root are accepted after identity verification

#### Scenario: Forged root or absolute user path is rejected

- **WHEN** a caller supplies a plain string, `null`, `undefined` or an unregistered object where a root handle is required (including write operations that enter a root lock) or passes an absolute path as the user path
- **THEN** the operation fails with PATH_UNSAFE and no directory or file is read or written

### Requirement: Strict relative path syntax

相对路径 SHALL 拒绝空段、`.`/`..`、绝对路径、盘符/UNC、NUL/控制字符、Windows ADS 冒号、保留设备名、尾点或尾空格，以及超过 1,024 字符或深度 32 的路径；合法 Unicode、空格和长路径 MUST 在限额内可用。

#### Scenario: Traversal and absolute paths are rejected

- **WHEN** a caller supplies `../outside.txt`, `artifacts/../../outside.txt`, `C:\\outside.txt` or a UNC path
- **THEN** each operation fails with PATH_UNSAFE and no target outside the root is touched

#### Scenario: Windows aliases and reserved names are rejected

- **WHEN** a relative path contains an ADS component such as `report.txt:secret`, a device name such as `CON` or `NUL.txt`, or a trailing dot/space
- **THEN** the operation fails with PATH_UNSAFE

#### Scenario: Valid Unicode and long relative paths work

- **WHEN** a relative path uses Unicode names, spaces and a nested length within the configured path limit and depth
- **THEN** the operation is accepted and uses the original display name while keyed by the normalized path key

### Requirement: Case and normalization collision rejection

路径比较与 manifest 路径键 SHALL 使用 Unicode NFC 与段内大小写折叠进行规范化，并拒绝同名、仅大小写不同或仅 Unicode 归一化形式不同的碰撞；同一根内 MUST NOT 保存两个会冲突的条目。

#### Scenario: Case-only collision is rejected

- **WHEN** a root already contains `Report.md` and a caller tries to write or accept `report.md`
- **THEN** the operation fails with PATH_UNSAFE and the existing file is unchanged

#### Scenario: Normalization collision is rejected

- **WHEN** two names compare equal after Unicode NFC normalization and case folding
- **THEN** the manifest or write operation rejects the collision instead of silently overwriting or duplicating an entry

#### Scenario: Publish destination collision with an existing sibling is rejected

- **WHEN** the final publish or snapshot destination segment compares equal to an existing sibling after NFC normalization and case folding
- **THEN** publication is rejected with PATH_UNSAFE (collision) before rename, and the existing entry is preserved

#### Scenario: Tampered staging tree with folded sibling collision is preserved

- **WHEN** an owned staging tree contains sibling names that compare equal after NFC normalization and case folding
- **THEN** ownership inspection marks the tree unsafe, recovery/scanning rejects it with STAGING_OWNERSHIP_INVALID, and automatic cleanup preserves rather than deletes it

### Requirement: No following links or hard links

遍历或接受任何文件前 SHALL 验证每一级分量与实际文件身份，拒绝符号链接、junction 或其他重解析点、硬链接（nlink > 1）及非普通文件。检查与使用之间 MUST 通过句柄/身份复核或独占创建避免跟随替换；无法完成验证时 MUST fail closed。

#### Scenario: Junctions and symlinks to outside are rejected

- **WHEN** a file or directory component encountered by scanning, staging write, destination verification or recovery is a symlink or junction pointing outside or inside the root
- **THEN** the operation fails closed with FILE_LINK_UNSAFE (or STAGING_OWNERSHIP_INVALID for sidecar/staging ownership checks) and never writes through the link

#### Scenario: Hard-linked file is rejected

- **WHEN** a candidate artifact has nlink greater than one
- **THEN** manifest, snapshot and write operations reject it with FILE_LINK_UNSAFE and the linked file is unchanged

#### Scenario: File replacement during an operation is detected

- **WHEN** a file's identity changes between validation and use
- **THEN** the operation stops with FILE_CHANGED and publishes nothing

### Requirement: File safety limits

SafeFileStore SHALL 在扫描、读取、复制、哈希与快照前执行可注入限额：默认单文件 256 MiB、单 manifest/snapshot 2 GiB、20,000 个条目。任一内容/条目/累计大小限额超限 MUST 以 FILE_LIMIT_EXCEEDED 拒绝且不发布部分结果；相对路径 1,024 UTF-16 code units 与深度 32 属于路径语法策略，超限 MUST 在任何文件系统访问前以 PATH_UNSAFE（too_long/too_deep）拒绝。发布目标的持久化长度上限固定为 1,024，与 sidecar 和 journal DTO 契约一致；更小的注入路径限额 MUST 同样生效。

#### Scenario: Oversized file is rejected before publication

- **WHEN** a scanned or staged file exceeds the configured single-file byte limit
- **THEN** the operation fails with FILE_LIMIT_EXCEEDED and the destination is not created

#### Scenario: Entry or total-size limit is enforced

- **WHEN** a snapshot would exceed the configured entry count or total bytes limit
- **THEN** scanning/copy stops with FILE_LIMIT_EXCEEDED before any snapshot is published

### Requirement: Reproducible manifest and integrity hashes

受控扫描 SHALL 对每个可接受常规文件记录规范化 path key、大小与 SHA-256，按 path_key 排序并以 canonical JSON 形成稳定 manifest hash。相同内容和路径 MUST NOT 因目录枚举顺序、时间戳或绝对路径产生不同 hash；对象缺失、链接、硬链接或哈希不一致 MUST 拒绝，不得静默遗漏。

#### Scenario: Manifest hash is independent of enumeration order

- **WHEN** the same two regular files are scanned with different directory enumeration orders or modification times
- **THEN** both scans produce the same path-key ordering and manifest hash

#### Scenario: Content change changes the manifest

- **WHEN** one byte of a file changes while its path, size or modification metadata is otherwise preserved
- **THEN** its SHA-256 and the manifest hash change

#### Scenario: Unacceptable or disappearing entries fail the scan

- **WHEN** a file disappears, becomes a link/hard link, or rejects hashing after the scan begins
- **THEN** the operation fails with FILE_INTEGRITY_MISMATCH or FILE_LINK_UNSAFE and produces no partial manifest or snapshot

### Requirement: Staging and atomic no-overwrite publication

受控写入 SHALL 只发生在服务拥有的 staging 中；发布前完成全部写入、哈希和大小的校验，然后仅在同一卷内原子发布到不存在的目标。已有目标 MUST 以 DESTINATION_EXISTS 保留原样；失败或中断 MUST 不留下可见半成品，跨卷发布 MUST 被拒绝。

#### Scenario: Staged directory publishes after verification

- **WHEN** all files in a staged tree are written, hashed and verified
- **THEN** the tree is published as one new directory at the requested absent destination

#### Scenario: Existing destination is not overwritten

- **WHEN** the destination already exists with any content
- **THEN** publication fails with DESTINATION_EXISTS and both the existing destination and staged content remain as before the failed publish

#### Scenario: Failure before publication leaves no visible target

- **WHEN** a write, hash, verification or rename step fails before commit
- **THEN** no partial destination is visible and any cleanup removes only the recorded staging resource

#### Scenario: Cross-volume publication is refused

- **WHEN** the staging and destination resolve to different volumes
- **THEN** publication is rejected before rename and no copy is silently substituted

### Requirement: Immutable snapshots preserve the source

Snapshot SHALL 从通过校验的授权源复制到授权根下服务保留的快照目录（`snapshots/<snapshotId>`），比较源/目标 manifest 后只在校验通过时发布。P1 只提供服务端布局与不可变发布边界；限制 Agent 写入该快照目录由后续 Host guard 强制，不在本变更声明已由 OS 层实现。它 MUST NOT 修改源文件；失败、中断或源变化 MUST 保留源与既有快照，且不发布不完整的新快照；只有明确选中的常规文件进入快照。

#### Scenario: Successful snapshot preserves source and records manifest

- **WHEN** a snapshot of accepted source files completes
- **THEN** the published snapshot has a verified target manifest and identical hashes while every source hash remains unchanged

#### Scenario: Source changes during snapshot

- **WHEN** a source file changes or disappears after the initial manifest and before its copy completes
- **THEN** the snapshot fails with FILE_CHANGED or FILE_INTEGRITY_MISMATCH and no partial snapshot is published

#### Scenario: Unselected or non-regular entries are excluded

- **WHEN** the source directory also contains staging data, logs, databases, credentials or links that were not selected as regular files
- **THEN** those entries are absent from the snapshot and a selected unsafe entry causes rejection rather than inclusion

#### Scenario: Explicitly selected user content named .meta is preserved

- **WHEN** the explicit selections include an ordinary user file such as `artifacts/.meta/config.json` inside the source
- **THEN** the snapshot preserves that user content at the same relative path while root service metadata under `.staging/.meta` is never selected, and public staging writes still reject `.meta` segments

### Requirement: Locked or changing files fail safely

当文件被占用、锁定、无法读取或必须在重试后重新校验时，操作 SHALL 返回稳定的 FILE_LOCKED 或可重试错误，并保持已有文件与目标不变、不留下半成品。重试 MUST 重新校验输入，MUST NOT 复用过期 manifest 或哈希结果。

#### Scenario: Locked file does not yield a partial snapshot

- **WHEN** a Windows file lock causes reading a selected file to fail
- **THEN** the operation fails with FILE_LOCKED and no destination snapshot is published

#### Scenario: Retry revalidates the source

- **WHEN** a caller retries after the lock is released
- **THEN** the operation rescans/rehashes the source and succeeds only if the fresh result still matches the requested inputs

### Requirement: Journaled ownership governs cleanup and recovery

文件 staging/发布 SHALL 与 operation journal 关联并记录本次 operation 拥有的资源引用。恢复只清理能证明归属且未被提交引用的 staging；已记录但无法证明归属的 owned resource MUST 保留并通过 ownershipIssues 报告 STAGING_OWNERSHIP_INVALID，无归属额外项 MUST 保留并在 unowned 报告中列出，MUST NOT 递归删除授权根、快照或用户文件；带 publishIntent 且未提交的 staging MUST NOT 被自动清理，须保留给显式恢复/重试或人工冲突处理；提交结果未知时 MUST 通过目标/清单证据核对，不得盲目重复发布或覆盖。

#### Scenario: Recovery removes only owned staging

- **WHEN** recovery examines a staging root containing one resource recorded for this operation and one unowned file
- **THEN** only the owned, uncommitted resource may be removed and the unowned file is preserved with a report

#### Scenario: Unknown commit is checked before retry

- **WHEN** a publish result is unknown after interruption
- **THEN** recovery inspects the destination and manifest evidence and does not publish a second time or overwrite an existing target

#### Scenario: Absent target requires an explicit retry decision

- **WHEN** recovery finds the target absent while the owned staging is complete and its manifest matches the recorded publish intent
- **THEN** recovery reports `retry_required` and preserves the staging, and only an explicit retry action may publish it without overwriting

#### Scenario: Conflicting destination is preserved on both sides

- **WHEN** recovery finds an existing destination whose manifest hash differs from the recorded publish intent
- **THEN** recovery reports a conflict, preserves both the destination and the staging, and does not mark the operation succeeded or delete either side

#### Scenario: Pending retry staging survives automatic cleanup

- **WHEN** automatic cleanup runs while an uncommitted publish-intent staging exists
- **THEN** the staging and its sidecar are preserved and reported for explicit recovery, not deleted

#### Scenario: Sidecar publish intent survives a journal-update crash gap

- **WHEN** the staging sidecar already records a destination and manifest hash but the operation journal resource does not yet contain publishIntent
- **THEN** automatic cleanup preserves staging and sidecar with publish_intent_requires_recovery instead of deleting them, whether or not the recorded destination already exists

#### Scenario: Service metadata link is never followed

- **WHEN** `.staging` or `.staging/.meta` or the staging directory is a junction or symlink during inspection, cleanup, publish, retry, or scan
- **THEN** the operation fails closed without reading, deleting, or renaming files outside the authorized root, and the original staging/sidecar and outside files remain intact

#### Scenario: Terminal operation is not republished by explicit retry

- **WHEN** explicit retry is requested for a terminal failed or succeeded operation whose target is absent
- **THEN** recovery reports not_applicable, preserves staging and any existing target, and neither publishes nor changes the terminal operation state

#### Scenario: Link in target path is not committed evidence

- **WHEN** destination verification or recovery inspects a target path containing a junction or symlink component
- **THEN** destination verification or recovery fails with FILE_LINK_UNSAFE and does not treat files outside the authorized root as committed evidence or mark the operation succeeded, while direct sidecar ownership inspection reports STAGING_OWNERSHIP_INVALID(sidecar_invalid) without reporting targetExists true

#### Scenario: Post-race verification error is not a conflict

- **WHEN** explicit recovery retry sees DESTINATION_EXISTS after a race and fresh destination verification fails with FILE_LINK_UNSAFE, FILE_LOCKED, FILE_IO_FAILED or FILE_CHANGED
- **THEN** recovery propagates that error, keeps the operation nonterminal, and preserves staging and the raced target instead of reporting conflict

#### Scenario: Existing snapshot is never cleaned as staging

- **WHEN** recovery encounters a previously published snapshot directory
- **THEN** it treats it as immutable output and never deletes or rewrites it during staging cleanup
