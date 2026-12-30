# Proposal

## Why

Decision Flow Canvas 的节点产物、独立工作目录、交接和完成快照都必须经过一个可证明边界，而不是信任调用方传入的路径或依赖 UI 隐藏。P1 需要先交付服务端文件安全基础：归属根、跨平台路径校验、链接与别名拒绝、manifest/hash、受控 staging 与原子发布、快照和限额；这样 P4 的产物/冻结服务以及 P5/P6 的复制与发布才能复用同一套边界，任何越界或不一致都 fail-closed。

## What Changes

- 新增 `SafeFileStore`：只能通过受信任的 `AuthorizedRoot` 句柄获得目录；公共 API 只接受相对路径，拒绝绝对路径、盘符/UNC、`.`/`..`、NUL/控制字符、Windows ADS/保留名/尾点尾空格、大小写冲突和超限路径。
- 逐级验证路径分量并检查 `lstat`/文件身份，拒绝符号链接、junction 或其他重解析点、硬链接（`nlink > 1`）、非普通文件与检查/使用间的替换；使用独占创建、句柄操作、身份复核与失败关闭策略，不跟随不可信链接。
- 实现可复现 manifest 与 SHA-256：按规范化 path key 排序、canonical JSON、稳定字节序列化和清单哈希；读取/扫描时验证根归属、路径合法、链接类型和限额，拒绝未登记/异常条目进入受控快照。
- 实现受控 staging 与提交：在服务拥有的 staging 根内写入、流式哈希、fsync、校验，随后同卷原子发布且不覆盖既有目标；失败/占用/跨卷/中断不能留下半成品，清理只针对有归属记录的 operation 资源。
- 实现 SafeFileStore 快照原语：将授权来源集合复制到 `.staging`，校验源/目标 manifest 后发布到服务拥有且不可由 Agent 写入的快照目录；不修改源文件，不把 SQLite/日志/凭证/staging 纳入快照。
- 引入可注入的 `FileStoreLimits` 及默认值：单文件 256 MiB、单 manifest/snapshot 总计 2 GiB、最多 20,000 个条目、相对路径最多 1,024 字符且深度最多 32；超限返回稳定错误并 fail-closed，后续可作为插件配置暴露。
- 与 `foundation-persistence` 的 operation journal/CAS/恢复/审计集成：文件 staging 创建前记录 owned resource，发布前把 `{ destination, manifestHash }` 作为既有 `owned_resources_json` 的可选 `publishIntent` 持久化，发布后由执行器按操作最新 revision 落结果（无需新增迁移）；外部结果未知或中断时由恢复/对账按目标 manifest、staging/sidecar 证据判断，不自动重放可能重复的发布，不覆盖目标，也不删除无法证明归属的文件。
- 增加隔离临时目录中的集成测试，覆盖 Windows 大小写/保留名/ADS/junction/硬链接、POSIX 链接、Unicode/空格/长路径、文件占用、锁、磁盘/扫描失败和故障注入；CI 在 Windows/Linux 上运行并对无法创建链接的环境明确跳过而不计通过。
- 明确边界：本变更实现的是服务端文件 I/O 与完整性边界，不是 OS 级沙箱，也不能替代 P0 已验证的 DSH Agent 工具 guard/权限；服务端**不**声称 Agent 只能写 artifacts/work（那属于 P4 的 Host guard 接入）。不实现产物列表/预览 UI、ZIP release、归档/删除、跨节点发布或真实宿主/OS 沙箱集成。

## Capabilities

### New Capabilities

- `safe-file-store`: 受信任根下的路径安全、受控文件清单/哈希、staging 发布、快照、限额及失败恢复契约。

### Modified Capabilities

None.

## Impact

- 代码与依赖：新增 `src/infrastructure/fs/` 的 SafeFileStore、路径策略、身份/链接检查、manifest/hashing、staging/commit、snapshot、限额和错误映射；只使用 Node 内置 `fs`/`path`/`crypto` 能力，不引入原生 addon 或宿主内部 API。新增文件层测试和 temp fixture。
- 数据/文件系统：仅在测试或调用方明确授权的临时根/Workflow 根内写入；不读取或改写真实用户项目、`probes/runtime/`、宿主数据或现有 Workbench 文件。
- 追踪：T1-05、T1-06 的文件恢复集成、T1-08 的文件隔离检查；AT-13（I 部分）、AT-15（文件 staging/恢复故障）、P1 文件隔离门禁；FR-06、NFR-02/03/07；Q6/Q7/Q15 与 P0 的权限/链接/快照验证事实。
- 前置：实现前必须完成并归档 `foundation-domain-contracts` 与 `foundation-persistence`；复用其错误目录、DTO、operation journal/CAS 和审计语义。
- 后续：P4 的产物/交接冻结、P5 的复制/派发和 P6 的发布复用该服务；原生 ZIP/release、UI 预览、归档安全删除不在本变更范围。
