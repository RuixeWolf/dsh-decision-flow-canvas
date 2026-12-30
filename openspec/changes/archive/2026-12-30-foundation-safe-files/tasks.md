# Tasks

## 1. 根句柄、路径策略与身份校验

- [x] 1.1 实现 `AuthorizedRoot` 工厂与运行时根句柄登记：仅从已存在、不在重解析点的可信绝对目录创建，规范化根位置并校验根身份；预留 `.staging/` 与 `snapshots/` 服务路径且不暴露裸绝对路径操作；验证有效临时根可打开、伪造句柄/裸字符串/`null`/`undefined`（包括写操作进入根锁前）/链接根/缺失根被拒，所有 API 只接受根句柄与相对路径（T1-05）。
- [x] 1.2 实现纯相对路径策略：拒绝绝对/盘符/UNC、反斜杠、空段、`.`/`..`、NUL/控制字符、`< > : " | ? *`、ADS、保留设备名、尾点/尾空格及超限长度/深度；实现 NFC + locale 无关大小写折叠的 path key 和碰撞检查；表驱动测试合法 Unicode/空格/长相对路径、全部拒绝项、大小写/归一化碰撞与边界长度（T1-05/AT-13 I）。
- [x] 1.3 实现逐级 `lstat` + 句柄 `fstat` 身份检查、`O_NOFOLLOW`（平台支持时）、独占创建与身份变化检测，拒绝符号链接/junction/重解析点/硬链接/非普通文件；在临时目录创建 junction/hardlink 夹具并测试拒绝和原目标不变，无法创建 symlink 的环境记录 skip；用注入身份变化的测试验证 `FILE_CHANGED`（T1-05/AT-13 I）。
- [x] 1.4 在共享错误目录与 zh-CN/en 消息中新增文件错误码 `PATH_UNSAFE`、`FILE_LINK_UNSAFE`、`FILE_LIMIT_EXCEEDED`、`FILE_CHANGED`、`FILE_INTEGRITY_MISMATCH`、`FILE_LOCKED`、`DESTINATION_EXISTS`、`CROSS_VOLUME_UNSUPPORTED`、`STAGING_OWNERSHIP_INVALID`、`FILE_IO_FAILED`，实现 OS 错误到稳定码的映射；验证所有新码双语齐全、参数类型安全、原始 OS 文本/绝对路径不进入对外错误（T1-05/T1-08）。
- [x] 1.5 在 `docs/development/FILE-SAFETY.md` 记录授权根、API 边界、语法/规范化规则、拒绝项、身份/TOCTOU 残余和与 Host guard 的区别；验证文档示例与策略测试一致且明确“P1 不提供 OS 级沙箱或 Agent 写入强制”（T1-05）。

## 2. 限额、扫描与可复现 Manifest

- [x] 2.1 实现可注入 `FileStoreLimits`（单文件 256 MiB、单 manifest/snapshot 2 GiB、20,000 条目、路径 1,024 UTF-16 code units、深度 32）及配置校验，采用流式/逐步累计和溢出安全比较；验证默认值、边界值（等于允许、超过拒绝）与小值注入覆盖生效，非法配置被拒（T1-05/Q7）。
- [x] 2.2 实现受控目录扫描与 manifest 生成：校验路径/链接/类型/身份/限额、流式 SHA-256、按 path key 排序、源根范围断言、读取前后大小/身份复核；验证枚举顺序和 mtime 不影响相同内容 manifest、内容变化改变 hash、缺失/突变/超限返回稳定错误且不产出部分结果（T1-05/AT-13 I）。
- [x] 2.3 实现 RFC 8785 目标的多字段 canonical JSON 与 manifest 哈希，固定 manifest 版本/schema 与条目字段；用官方/自建已知向量、键顺序差异、Unicode 转义、嵌套对象和大整数测试确定性，验证不依赖 `JSON.stringify` 插入顺序、无绝对路径/时间戳/权限字段进入 hash（T1-05）。
- [x] 2.4 在 `docs/development/FILE-SAFETY.md` 记录 manifest schema、canonical 规则、哈希算法、限额与失败行为；验证文档示例能在测试中生成相同 hash 且与规范字段一致（T1-05）。

## 3. Staging、原子发布与快照

- [x] 3.1 实现 staging 创建与 sidecar 归属记录（`.staging/.meta/<id>.json`）、独占写入文件、禁止覆盖已有 staging 文件/写入 `.meta` 或越界；验证 stagingId 由 Store 生成不可由调用方控制、写入只落在目标 staging、覆盖/越界被拒、sidecar 不进入发布内容（T1-05）。
- [x] 3.2 实现 staging 目录校验与同卷原子发布：发布前验证 manifest/预期 hash/限额/身份，逐级确认已存在目标祖先段为真实目录且目标路径不含 junction/symlink，确认目标不存在且最终目标段无同级大小写/NFC 折叠碰撞、持久化目标长度 ≤1,024（与 sidecar/DTO 一致）、staging 与目标同卷，同一 Store 按稳定 rootId 根写锁串行（重复授权句柄共享队列），rename 失败不留下可见目标；验证成功发布、目标已存在（空/非空）保留原样并返回 `DESTINATION_EXISTS`、同级碰撞返回 `PATH_UNSAFE`、注入 `EXDEV` 返回 `CROSS_VOLUME_UNSUPPORTED`、注入哈希/校验/rename 失败后目标不存在（T1-05/AT-13 I）。
- [x] 3.3 实现快照原语：接收显式相对选择列表，扫描源 manifest、复制到 staging 并重算目标 manifest、发布前再次校验源未变，仅向 `snapshots/<snapshotId>` 发布完整目录；验证源哈希不变、未选择文件/数据库/日志/staging 不包含、源变化或缺失失败且无部分快照、已有快照不被覆盖、同级快照 ID 碰撞被拒、用户显式选择的 `.meta` 命名内容按相对路径保留而根级 `.staging/.meta` 不进入快照；journal 意图已记录后发布失败保留 staging/sidecar 供显式恢复（T1-05/AT-13 I）。
- [x] 3.4 实现文件占用/锁定的受控失败与错误映射：读取/扫描/快照遇到锁定/暂时不可读返回 `FILE_LOCKED` 或明确的可重试错误并保持目标和源不变；在 Windows 用独立子进程保持独占锁验证真实锁定链路，其他平台用注入错误验证映射，无法执行锁夹具的平台记录原因而非记通过（T1-05/AT-13 I）。
- [x] 3.5 在 `docs/development/FILE-SAFETY.md` 记录 staging/sidecar/发布/快照/锁定的布局与操作步骤、失败码和清理边界；验证文档步骤在临时根上可复现且不会承诺覆盖已存在目标（T1-05）。

## 4. Journal 所有权、未知提交与恢复

- [x] 4.1 将 SafeFileStore 的 staging/发布接入 operation journal 端口：创建 staging 前记录 owned resource 引用，发布前把预期目标与 manifest hash 持久化到 sidecar 与既有 `owned_resources_json` 的可选 `publishIntent`，发布后由执行器按最新 operation revision 记录结果；用故障注入使发布后、结果落盘前中断，验证恢复从目标/清单/sidecar 判定为已提交且不二次发布或覆盖（T1-05/T1-06/AT-15）。
- [x] 4.2 实现恢复清理：先逐级验证 `.staging`、`.staging/.meta` 与 staging 目录为真实目录（拒绝 junction/symlink 不跟随），并检测 staging 树内 path-key 折叠碰撞为不安全；再仅删除经 sidecar、根身份、operation 归属记录三重验证且不带未提交 `publishIntent` 的 staging 与 sidecar；保留未归属文件、已发布快照和未知路径（列入 `unowned` 报告）；带 `publishIntent` 或 sidecar 已有意图但 journal 尚未更新（崩溃窗口，且不论目标是否已存在）的待恢复 staging 自动清理时保留并报告 `publish_intent_requires_recovery`；已记录但归属校验失败（含 `inspection_failed`/`outside_authorized_root`/目标经链接）的资源报告 `STAGING_OWNERSHIP_INVALID`；验证被篡改/缺失/错误 operation 的 sidecar 不触发清理、重复恢复幂等（T1-06/AT-15）。
- [x] 4.3 实现未知/失败发布的恢复分支：目标不存在且完整 staging 存在时只通过显式恢复动作决定是否重试，显式 retry 仅允许非终态 operation（终态 failed/succeeded 返回 `not_applicable` 且不发布）；目标已存在且 manifest hash 相等视为已完成；目标存在但 hash 不等报告冲突并保留双方；显式 retry 竞态遇到 `DESTINATION_EXISTS` 后二次目标校验遇链接/锁/IO/变化错误原样传播而非报告冲突；非法 sidecar destination 或目标链接在归属检查中映射为 `STAGING_OWNERSHIP_INVALID(sidecar_invalid)`；验证任何分支都不覆盖已存在目录、不新建重复快照、不删除目标（T1-06/AT-15）。
- [x] 4.4 在 `docs/development/FILE-SAFETY.md` 记录 operation 集成、sidecar schema、owner 验证、未知发布恢复和人工冲突处理；验证每个恢复分支在集成测试中有对应名称，且文档不把未归属资源视为可清理（T1-06）。

## 5. 跨平台集成验证与交付记录

- [x] 5.1 在 Windows/Linux、Node 24.22.3/26.x 上运行路径、manifest、staging、快照和恢复套件，记录实际 OS/Node 版本、通过项和 skipped 项（符号链接权限、无法执行的文件锁等）；验证跳过的用例从未计入通过，失败原因可复现（T1-08/AT-13 I/AT-15 文件）。
- [x] 5.2 更新 P1 交接与追踪记录：映射 AT-13 I、AT-15 文件恢复及 P1 文件隔离门禁到具体测试，列出残余（TOCTOU/OS 级隔离不在 P1、Windows symlink 未覆盖等）；验证未修改 `probes/runtime/`、宿主、真实用户目录或归档证据，未把本地测试声称为 AT-13 的 Desktop D 部分通过（T1-08）。

## Workflow follow-up

- 本变更必须在 `foundation-domain-contracts` 与 `foundation-persistence` 实现并归档后开始 Apply；新增错误码需回填共享错误目录并保持双语一致。
- 测试通过并完成用户审阅后再归档；归档后 P4 才能将 SafeFileStore 绑定到节点目录并接入 Host guard/产物服务。
- 若实现发现需要改变限额默认值、路径拒绝集合、staging/快照布局或新增数据库迁移，先更新本变更并取得用户确认，不静默偏离 Q7 或设计。
