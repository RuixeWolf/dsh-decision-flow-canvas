# Design

## Context

> 2026-12-28 用户授权重定向：目标宿主改为 `0.4.0-rc.1`。下文除 D1 外的既有观测、CAP 结论与证据编号均来自 `0.3.0-rc.5` 历史基线，不能作为 `0.4.0-rc.1` 的通过证据；新宿主迁移与初始加载记录见 `docs/development/evidence/runtime-probe/retarget-0.4.0-rc.1/observations.md`，全部任务须在新宿主重新取证。

本设计只服务于 P0 运行时验证，动机见 [proposal.md](proposal.md)，需要证明或证伪的行为见 [runtime-compatibility spec](specs/runtime-compatibility/spec.md)。

当前仓库只有设计文档；OpenSpec 已识别项目根但没有已接受规范或源码。本轮只读探测得到以下会直接影响验证方式的事实，它们都还不是 P0 的 `yes` 证据：

- 运行中的官方 DSH Desktop 通过 `Runtime.getVersion` 报告 `0.4.0-rc.1`，当前为 Windows x64 桌面 profile。开发机是 Node.js 26.8.2；桌面可执行文件以 Electron-as-Node 运行得到 Node 24.22.3、Electron 44.11.5、ABI 149。后两者只是二进制基线，不能在报告中冒充宿主进程内的 `process.versions`。
- 当前 profile 挂载 `dsh-sandbox-local`、`dsh-pwsh-sandbox`、`dsh-fs-sandbox`、`dsh-sandbox-policy`、`dsh-working-directory`、`dsh-typert-loader`，未挂载未隔离的 `pwsh-local` / `fs-local`。公开服务已有 `sessionController`、`tools`、`workingDirectory`、`sandboxPolicy`、`pluginManager` 和客户端 `slots`。
- 原生 Workspace 归属以 Session header 的规范 cwd **精确等于** Workspace 规范路径为准。`workspace-write` 的写入边界则取 Session 的**当前工作目录**。因此不能简单把创建时的 cwd 设为节点子目录。
- `workingDirectory.set` 可改变活跃 Session 的当前目录，header 保留原项目，策略解析读取当前目录；其持久化、归属与沙箱联动仍须 W2 实测。
- 已安装的 Windows ACL 沙箱文档明确报告 `partial` 强制执行：它能限制工作区写入/删除，但读取、网络不受限，NTFS 硬链接仍是文件对象别名；额外可写根只对 Harness 文件工具生效，PowerShell 等进程忽略它们，并会在真实目录留下持久 ACE / Low 标签。MCP/动态工具在 `tools.restrict` 的 allow/deny 之外加载。故“可用”不能等同于“适合作为每节点唯一边界”。
- 强类型 Remote 由构建期 `@deepseek-ai/dsh-typert-generator` 生成。当前 Desktop 未内置生成器，但 npm 上存在精确的 `0.4.0-rc.1` 版本；DSH 自带插件展示了导出 `./typert` / `./remote`、宿主自动注册、Client `ctx.remote.$mount()` 自挂载的模式。外部探针能否复用该流程是 W1 的首要实证问题。
- 当前可用的全局面板位置是 `sidebar.panellist` 列表与 `main` keyed slot，两者以相同的自定义 id 关联。
- 外部资料：[Node.js v24 SQLite API](https://nodejs.org/docs/latest-v24.x/api/sqlite.html)（通过 Context7 查询 v24.22.2 得到）标注 `node:sqlite` 为 Stability 1.2 Release Candidate，`DatabaseSync` API 同步；`backup()` 抽象 SQLite 在线备份，其他连接写入会使备份重启。Context7 与公开 OpenSpec 资料也确认：变更规范只写增量行为，一个变更保持一个内聚目标，不应复制整份产品规范。

约束前提：用户已确认 D1～D7 的推荐方案，并授权后续 P0 通过官方插件管理入口对专用探针执行安装、启停、重启与卸载，以及在一次性 Workspace / Sessions / 文件中实验；本提案本身不执行这些动作。所有操作限定在当前 Windows x64、DSH Desktop `0.4.0-rc.1`，不修改宿主源码/私有数据，不要求 DSH CLI 或 Web 运行环境。

## Goals / Non-Goals

**Goals:**

- 快速得到一个可重复安装、可被用户到达、可调用受限 Host 命令的最小探针，先排除构建与加载风险。
- 对每个 CAP 给出可审计的 `yes | partial | no | unknown` 结论，并找出一条在 Windows 上实际可封闭的节点写入方案。
- 验证原生 Session、作用域、持久等待、Fork、嵌套/跳转、SQLite、更新与本地文件能力，形成 P1 可依赖的 adapter contract 与停止结论。
- 每个实验可单独停止、保留证据并说明残余状态，不以“继续做后面的功能”掩盖核心失败。

**Non-Goals:**

- 不实现产品领域模型、正式 SQLite schema/迁移、工作流/决策/产物服务或真实看板；探针的表、状态与 UI 只够验证能力。
- 不把探针代码、依赖或测试数据并入未来产品 `src/` 或 npm 发布包，不注册 GitHub/npm 名称，不实际发布。
- 不验证 macOS/Linux 真机、不宣称跨平台支持，不处理性能、可访问性或完整 i18n 达标。
- 不提供通用 shell、任意命令、调试后门或匿名 HTTP 接口；不对 DSH 做超出产品入口范围的渗透测试承诺。
- 本阶段不自动进入 P1。

## Decisions

### D1. 目标版本、隔离布局与证据位置

- 探针只针对实际运行版本 **DSH Desktop `0.4.0-rc.1`（Windows x64）** 编写与验证。报告把该版本列为唯一已验证宿主；不根据 SemVer 外推到其他补丁、后续稳定版或 master。探针自身 `engines.dsh` 使用精确 `0.4.0-rc.1`，不提前冻结产品支持范围。
- 探针放在独立目录 `probes/runtime/`，使用 `private: true` 的本地包名，例如 `@local/dsh-decision-flow-canvas-runtime-probe`，不作为产品包发布。探针可自带最小 `package.json`、构建配置与测试脚本；不复用或创建产品 `src/` 结构。
- 构建产物、测试状态和脱敏证据分开：探针实际打包物放在其构建输出目录；可提交的脱敏证据与索引放在 `docs/development/evidence/runtime-probe/`，最终结论写入 `docs/development/RUNTIME-REPORT.md`。报告中不写机器绝对路径、token、用户对话或真实项目内容。
- 测试 Workspace 是一个全新的一次性目录。因为 Windows ACL 会留下持久目录授权/标签，不能选现有仓库或其子目录作为试验场。探针安装前记录当前 profile/bundle 状态（仅必要标识与版本），卸载后记录恢复结果。
- 官方插件安装由 Desktop 插件管理入口完成；若 Desktop 的包管理由 shell 独占，助手只给出确切的本地包与操作步骤，请用户完成必要点击/重启，不手改 profile 文件或用其他 profile 规避。

### D2. 探针形态：最小诊断页 + 严格 Typert Remote

- 探针是一个本地 bundle：Host 入口导出 Cordis `apply`/服务，Client 入口导出 `./client`，并按经过验证的 Typert 产物导出 `./typert` 与 `./remote`。客户端使用宿主模块表的单文件 CJS 工厂格式；只有 React 来自宿主，不重复打包宿主服务或 React。
- Host 使用带 `@Remote` 的 `TypertRemoteService`，只暴露两类最小能力：一个只读报告查询，以及一个带 `requestId` 的幂等 probe-marker 命令（把标记写入探针自己的测试存储并返回结构化结果）。命令的输入是闭合、非空的受限 schema；不接受任意路径、命令、SQL 或模块名。
- 构建期使用 npm 发布的官方 `@deepseek-ai/dsh-typert-generator@0.4.0-rc.1`、匹配的协议/Zod 类型与一个可产出浏览器模块的构建器。先按 generator 文档实现最小两 face 构建；若单包不在自动发现范围内，把 `probes/runtime/` 组织为满足其约定的自包含最小 TypeScript workspace（host/client 配置、包导出、files 清单），不修改宿主安装。
- Client 在自己的 `apply` 中调用 `ctx.remote.$mount()` 挂载本包生成的贡献，再以 `inject` 获取 `remote.runtimeProbe` 命名空间与 `slots`。探针不把贡献硬塞进宿主的 `api-remotes` 构建清单。
- UI 只注册 `sidebar.panellist`（自绘简单原创图标）与 `main` 的同一自定义 key。诊断页显示探针版本、原始环境/宿主信息、查询结果和一个触发 probe-marker 的按钮，并显示成功/失败的结构化结果；所有文本走可用的 locale，至少提供简中/英文。卸载/禁用后 UI 贡献必须消失。
- 不采用“只用现有内置 session 命令带字符串参数”的捷径：它不能证明自定义严格契约与业务命名空间可用。若外部包的官方 Typert 生成/挂载确实不成立，停止在 W1 并提交选项，不用手改宿主或私有 API。

### D3. fail-fast 波次与停止点

| 波次                | 最小实验                                                                                                                                     | 能力 / 任务                 | 未通过时                                                          |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- | ----------------------------------------------------------------- |
| W1 构建与桥接       | 最小包在 Desktop 安装、激活、出现诊断页、完成一次查询与幂等命令，启停/重启/卸载                                                              | CAP-01/02/10；T0-01/02      | 若无法通过官方途径生成/加载/桥接，停止 P1 并报告构建/集成替代方案 |
| W2 会话与边界       | 在一次性 Workspace 用宿主 ID 创建两个 Session；校验原生列表、提示/读取/等待/取消/跳转；切换工作目录；安装作用域工具并验证普通 Session 不泄露 | CAP-03/04/07 导航；T0-03/04 | 归属或边界失败则不提示模型继续；记录 H1/H2 分支与阻断             |
| W3 写入安全         | 验证授权输出可写、所有暴露工具对原项目/其他节点/inputs/handoff/元数据/快照拒写，以及 completed 禁写禁执行                                    | CAP-08；T0-06               | 无封闭方案即核心安全阻断，禁止进入 P1 / 实施模式                  |
| W4 决策、Fork、嵌入 | `concludeTurn` 后等待、重启、显式提交一次恢复；静止切点 Fork 与快照匹配；正规内嵌/跳转验证                                                   | CAP-05/06/07；T0-04/05      | CAP-05 不过阻断决策；CAP-06/07 不通过则记录限制并交用户决定范围   |
| W5 存储与生命周期   | 宿主内 SQLite、事务/WAL/备份/重启；探针更新保数据与按需迁移；卸载保数据；原生删除检测；本地文件预览/导出                                     | CAP-09/11/12/13；T0-07      | CAP-09 无可用 driver 则阻断 P1；其余记录对应里程碑门禁与限制      |
| W6 报告与门禁       | 汇总矩阵、证据、API 签名、adapter contract、限制、复现步骤；提出 GO/NO-GO 与需用户决定的范围问题                                             | T0-08                       | 不自动 P1；按 spec 的 fail-closed gate 处理                       |

W1 最先执行；W2/W3 必须在投入复杂产品试验前验证，W4/W5 中互不依赖的实验可在 W1 通过后并行，但不得互相替代通过证据。某波出现核心失败后立即停止后续依赖它的实验，保留已完成证据与失败日志。

### D4. Workspace 归属锚点与节点可写区

- 创建节点 Session 使用官方 Session/Workspace 入口并由宿主返回 ID。新 Session 以测试 Workspace 根作为登记 cwd，从而属于该原生项目；探针不自行生成并注入原生会话 ID 来绕过创建流程。
- **H1（首选验证）**：在首次提示前，通过官方工作目录服务把该活跃 Session 的当前目录移动到 `<workflow>/nodes/<node>/agent/`。`agent/artifacts/` 和 `agent/work/` 可写；`inputs/`、`handoff/`、`.staging/`、元数据、快照在 `agent/` 之外，由服务拥有。确认有效目录、原生 Workspace 成员关系、沙箱解析根与重启恢复都以这个 enclosure 为准。目录丢失、被链接替换或宿主回退到原 Workspace 时，探针拒绝继续运行并记录失败。
- **H2（H1 不成立时的安全退路）**：Session 保持锚定在 Workspace 根，但只开放只读原生工具与探针自有的受限写/编辑工具；该工具从服务端绑定解析 node 根，模型只能提交相对路径，插件完成路径规范化、链接/大小/类型校验后在 `agent/artifacts/` 内落盘。原生写/编辑工具、进程工具与动态工具全不进入该 Agent 的可调用集。
- 两个变体都通过正式的 agent-scope 组合在模型开始前生效；恢复/重启时由宿主生命周期重新安装，而不是依赖一次性的内存注册。探针**不**通过给整个 Workspace 注册额外可写根、允许 shell、修改 prompt 或把模式切到 `danger-full-access` 来“通过”。
- 无论 H1 还是 H2，会话初始权限与切换路径都要记录。若部署默认是只读，必须通过用户可见的授权流程为测试 Session 选择所需模式，不能悄悄改写安全设置；`danger-full-access` 不用于验收。测试完成后清点 Directory ACL/Low 标签与宿主回退，测试目录本身只作为可丢弃资源。

### D5. 工具面默认拒绝与 completed guard

- 产品相关安全判定以**实际暴露给该 Agent 的工具集合**为单位。探针先记录 `ctx.tools.getAll(agent)` 的真实清单，再安装仅针对该 agent scope 的 `ctx.tools.restrict()` 与单调 `ctx.tools.guard()`：只允许探针工具、必要的只读观察工具以及经过 W3 验证的文件工具/H2 写入工具；未知工具、MCP 工具（含按需加载）、PowerShell/终端、`run_code`/PTC、subagent 和任何动态新工具一律拒绝。`restrict` 是可见性第一层，guard 是最终执行拒绝，不能只做其中之一。
- 之所以不用 `restrict` 代替 guard：当前版本已说明按需 MCP 工具加载进调用方作用域后会绕过 `restrict` 的 allow/deny。探针额外在测试 Agent 作用域动态注册一个“延迟出现”的测试工具，验证 guard 的名称/策略检查覆盖此绕过；不连接用户真实 MCP 服务器。
- 为记录 Windows 原生能力，可在独立测试 Session 观察 sandboxed PowerShell 对 enclosure 外路径的结果，但**不**把该 Session 计入产品可执行配置，也不因它成功而放宽允许列表。报告必须区分“宿主原生进程沙箱的实际强制等级”和“产品实际暴露面是否封闭”；CAP-08 要以后者为交付门禁，并披露前者的 `partial` 限界。
- completed guard 在探针持久状态中按 Session ID 绑定到终态。完成状态下所有写入、变更、执行、能产生副作用的工具（包括探针自身命令）都被拒绝；读与查看仍可进行。状态在应用/重启后重新加载，加载失败按“完成/不可写”拒绝修改。更改权限预设、原生界面按钮、resume、Fork 后直连原 Session 都不能绕过；从已完成节点派生的新 Session 是新的业务对象，不得继承可原地改写旧节点的权限。
- 所有 guard 都是服务端强制；UI 只用于提出动作。探测定位到的链接、硬链接、junction、大小写别名、ADS、保留名与越界路径全部记入 W3 证据。目录枚举／快照前按实际 `lstat`/文件身份检查，拒绝多链接文件进入受保护快照或交付物。

### D6. 决策工具等待与至多一次恢复

- W4 的等待验证使用**探针自己的最小持久状态**（专用目录中的一个原子写入 JSON 状态文件即可），避免把 CAP-05 与尚未选定的 CAP-09 驱动耦合。数据记 `requestId`、Session ID、开放批次、状态与用于恢复的操作 ID。
- 探针工具先在持久存储记录开放的决策批次，再返回成功结果并调用 `concludeTurn()` 结束本轮；同一响应后续写入/执行调用由 guard 拒绝。探针记录实际 `tool/call`、`tool/result`（含成功/错误与 `concludesTurn` 可观察结果）、`turn/end`，并验证只读等待状态不依赖常驻 Promise。
- 只有用户显式提交完整批次才允许继续。提交先做原子状态转换（open → submitted），重复/并发请求必须得到同一结果或冲突状态，不能排队第二次 followup。仅在确认原 Agent idle 与持久消息已落稳后发送一次简短结构化继续提示；若发送调用结果未知或进程在确认前退出，持久意图保留为“结果未知”，重启后先读原生历史/事件找唯一关联标记再决定，不盲重发或新建重复 Session。
- 必须覆盖：工具后重启仍等待；提交后重启可见且只恢复一次；重复点击、并发提交、提交到已取消/不完整批次、运行中崩溃和取消。取消只记取消事实，不产生自动完成。

### D7. Fork 切点与原生会话呈现

- 只在 Agent 完全 idle、最后一个 `turn/end` 已持久化、探针侧快照文件已写入并计算哈希后选切点。Fork 使用明确的已提交事件边界（当前版本为 `atSeq` 的包含式前缀），实际读取子会话前缀逐项比较源快照；不把“列表里出现了新 ID”当作一致。探针不依赖 `origin: 'side'`，保持普通 Session 语义；若 API 需要迁移，只在测试数据可选时记录其行为，默认不用自动迁移掩盖切点问题。
- 成功标准：子 ID 不同且是宿主签发；子会话可重新打开；子前缀等于源事实与横跨同一 `atSeq` 的探针快照哈希；源 Session 的事件数量/末尾事件/文件未被改写；父仍能继续正常只读使用。打开轮次或中途消息切点不进入产品允许集合，仅记录宿主行为。任何失败或不可用将 CAP-06 标成 `partial`/`no` 并记录完整 Fork 禁用/待用户决策，不能默默宣称 Q-002 全部支持。
- CAP-07 分开验证：原生跳转必须打开同一 ID；内嵌只尝试宿主公开文档/公开槽位与服务提供的组件，不导入另一功能包的内部运行时、不读写其 DOM。当前安装文档已提示 `conversation.content` 不接受独立 Session 地址，因此允许的结论是“跳转已通过、内嵌未通过/仅部分”；如果只能跳转，就明确登记未满足目标，不用截图或自绘聊天伪装。

### D8. SQLite 候选与数据生命周期

- CAP-09 首选在真实 Host 进程内加载 `node:sqlite`，用显式文件库而非 `:memory:` 验证持久化。依据官方 Node v24 文档：`DatabaseSync` 是同步 API，默认启用外键约束、默认 busy timeout 为 0；探针显式设置并记录外键、事务边界与 busy timeout，不依赖库默认值。`backup()` 是对打开数据库的在线备份，但其他连接写入会重启备份；单写者模型中先停止写入并只用一个连接，不直接复制活跃的 WAL 主文件。
- 证据至少包含 `sqlite_version()`、WAL 请求与查询结果（文件库）、提交/回滚、约束错误、`backup()` 到 staging 后的 `integrity_check`、关闭重开与重启后的读取，以及打包安装后的加载。内置 SQLite 当前是 Release Candidate，结论只能是“此版本宿主实测可用/不可用”，不能写成稳定保证。
- 只有内置候选在宿主内失败才测试一个受支持 fallback（例如经打包验证的 native addon）；记录 Node/Electron ABI、二进制来源、安装/卸载行为与失败证据。不能用开发机 Node 26 的结果、JSON 存储或宿主没有公开为通用服务的内部 session SQLite 包替代 Q-016。无 candidate 通过则 CAP-09 失败并阻断 P1。
- 更新测试使用同一探针包名/包身份的 v1 与 v2：v1 创建探针表、写入标记并绑定测试 Session；安装 v2 后确认旧行与 Session 绑定保留、schema 只在首次打开该测试 DB 时从 v1 升到 v2，记录迁移前备份。卸载不删除探针数据。CAP-11 原生删除缺失时仅记录需要手动/缺失状态，绝不绕过官方 API 删除宿主会话。CAP-13 只验证经过校验的本地预览/打开或安全元数据、用户选择导出目录及 Windows Unicode/长路径/锁定文件；若路径/预览能力不足，按失败处理并记录 gate，不扩展为系统 API 探索。

### D9. 报告、adapter contract 与门禁决策

- `docs/development/RUNTIME-REPORT.md` 采用既有模板，并附加：证据索引、每个 CAP 的复现命令/步骤、实际公共 API 签名/来源、能力限制、选择的安全变体（H1/H2/不可用）、SQLite 驱动与版本、探针更新/卸载方法、未测项与残余测试资源。`yes` 仅用于真实执行符合验收；未运行用 `unknown`；有例外或仅部分路径符合用 `partial` 且列出具体范围，不能把 `partial` 汇总成通过。
- T0-08 的支持矩阵与 adapter contract 写在报告中（不引入产品接口实现）：记录已验证的 Host 操作、参数/返回和错误边界（session create/resume/read/follow/wait/cancel/fork/jump、作用域工具/守卫、工作目录、文件与 SQLite driver、插件生命周期），以及每个未验证替代方案。只记录实际看到的公开接口，不把候选上游签名写成契约。
- GO 建议只按 spec 判定：CAP-02/03/04/05/08/09/10 全过，且 CAP-06/07 的限制已明示并交用户接受。CAP-01 是所有结论的来源，缺真实版本/ABI 则不声明支持。CAP-11/12/13 的失败按对应后续 gate 记录，不篡改 P0 核心门禁，也不虚构通过。
- 若需缩范围（例如接受仅文件工具、无完整 Fork 或无内嵌），报告给出证据、影响 Q/FR/AT 的具体提议和选项，等用户明确批准后再讨论 P1。探针清理仅清理由本次创建且已证明归属的资源；原生会话/文件是否删除分别确认，默认保留供复核。

## Risks / Trade-offs

- **Workspace 归属与每节点沙箱冲突** → 先用官方工作目录迁移 H1；任何成员关系丢失、回退到原 Workspace 或重启不一致都使 H1 失败；仅开放专用写工具的 H2 才可作回退，绝不把整个项目或原仓库作为可写根。
- **Windows 进程沙箱仅部分强制且改变真实目录 ACL** → 仅在全新一次性 Workspace 实验；产品配置不把 shell/Pwsh/MCP/动态工具作为保证，以 guard 封闭实际暴露面；报告残留授权并征得清理确认。即使禁用进程工具使可执行能力下降，也按已确认 D4 的 C 退路处理而不降低安全目标。
- **按需 MCP 绕过工具限制** → 不依赖 `restrict` 单独生效；对每个 Agent 作用域安装最终执行的 `guard`，用延迟注册的测试工具验证；任何动态名称未经允许即拒绝。若 guard 无法覆盖，停止安全推进。
- **外部探针无法直接复用 Typert 生成器** → 先用官方生成器/插件按文档实验，再选自包含 mini-workspace 或 bundle-free writer；若都不行，不手写不透明契约、不改宿主，记为 CAP-10 阻断并提备选方案。W1 是最小、最早投入。
- **`concludeTurn` 只是成功的终端工具标记而非持久唤醒** → 持久批次、意图和恢复键全部留在探针存储；只对完整显式提交继续一次；结果未知时对账原生历史，不盲重发；同一步的后续工具由 guard 拒绝。
- **Fork 仅保证宿主事件前缀，不能自动保证业务一致** → 在完全 idle、已提交 `turn/end` 与探针快照哈希后选明确切点；不匹配则禁用该切点类型并记录，不把任意消息切点变成支持功能。
- **内嵌聊天可能没有可复用公开组件** → 先原生跳转；仅验证公开组件/服务，缺失则 CAP-07 partial 并保留用户范围决策，不以自绘聊天器冒充原生历史或双向同步。
- **内置 SQLite 为 Release Candidate，且备份并发语义有限** → 在宿主内而非开发 Node 验证；显式超时/约束、WAL 查询和在线 backup，单写者；记录版本和限制，失败才评估 fallback，绝不切换成 JSON。
- **探针证据可能泄露隐私或污染产品包** → 仅使用合成测试数据，不捕获真实用户项目/聊天/凭据；探针位于独立目录并排除出未来发布；报告脱敏、绝对机器路径仅留在不提交的本地证据并按需要引用相对路径。
- **Desktop 包管理与自动化边界变化** → 使用当前官方管理入口并记录实际安装/更新路径；不假设 CLI/API 能代替 Desktop shell，也不直接编辑 profile 文件。必要的用户操作会作为明确的检查点，而不是声称已完成。

## Migration Plan

本变更没有产品数据库或生产部署迁移。只有两项受控迁移：

1. **探针生命周期验证**：探针 v1 写入最小测试数据，v2 以相同包身份安装；仅打开测试数据库时执行 v1→v2 schema 升级，升级前做一致性备份，失败保留旧数据与诊断，绝不删除或清空数据库。
2. **测试环境回退**：验证结束后先卸载/禁用探针并确认 profile 恢复；探针创建的一次性 Workspace、Sessions、数据与证据逐项列明，仅在所有权可证且用户确认后清理。若 W1/W2/W3 或 CAP-09 失败，停止后续波次，保留现场与报告，不进入 P1；不自动升级既定 Q 决策或范围。

## 实施后对账补充（2026-12-28）

- **D2 Remote 面更新**：早期“只暴露两类最小能力”的描述已被实现取代；最终 Host 公开 8 个闭合 `@Remote` 方法：`report`、`marker`、`prepareWorkspace`、`createSessions`、`runPromptLab`、`prepareH1`、`verifyH1`、`runLab`。除报告与幂等 marker 外其余都是仅探针实验室使用的闭合输入/固定夹具方法，不接收任意路径、命令或 SQL，不构成产品业务接口；最终实际 tarball 已验证这些入口可加载。
- **目标与包版本**：最终探针身份固定为 `3.0.0`、`engines.dsh:"0.4.0-rc.1"`、cordis `~4.3.0`、Typert protocol/generator `0.4.0-rc.1`；原 0.3 证据仅保留为历史基线。最终 `npm pack --dry-run` 记录于 `docs/development/evidence/runtime-probe/retarget-0.4.0-rc.1/pack-dry-run-final.json`。
- **W4 作用域/等待实现决策**：`runtime_probe_decide` 与探针写命令的工具参数改为标准 JSON Schema 顶层 `required` 数组（0.4/模型提供方拒绝属性级 `required:true`）。0.4 冷重启会恢复 Standard Agent 全工具面，因此 W4 每次 prepare/resolve 后用 `tools.restrict({allow:[]})` 隐藏继承工具、仅注册探针决策命令，并以 Agent 作用域 guard 明确只允许 `runtime_probe_decide`；`cua_run_code` 为宿主不可隐藏动态工具，仍列出但执行被 guard 拒绝（`allowedTools`/`unhiddenToolsDeniedByGuard` 记录）。对账只认唯一 `requestId` 标记，不用泛化提示文本，并在结果保留 `matchingEventSeqs`。这修正了早期失败尝试暴露的夹具工具面泄漏与一次假阳性；失败状态仅作为历史/已清理。
- **H1 验证扩展**：为满足冷重启策略根取证，`verifyH1` 结果在原有投影 cwd/Workspace 成员/真实路径之外加入 `permissionAfterResume`、`policyModeAfterResume`、`policyRootAfterResume`、`policyRootMatchesEnclosure`；重建后合约测试保持通过。
- **W5 更新/本地文件**：同包身份临时构建 `2.0.0`（逻辑旧 schema）创建探针自有 v1 DB/合成 `probe_bindings` 行，恢复最终 `3.0.0`（逻辑 v2）后首次打开迁移、备份校验、二次不迁移、官方卸载保数据；绑定不是实际原生 Session，因此 CAP-12 保持 `partial`。W5.6 新增探针自有 `src/lab/w5files.ts`，通过官方 `directoryPickerController.pick` 与安全元数据/文本预览、不可覆盖导出验证；复用既有许可 lab 字面量 `w2-scope-inspect` 是因为运行中 Host 的闭合网关只接受启动时存在的字面量，原 W2 证据已保存，不改变产品范围。
- **最终集成、打包修复与清理**：功能构建 `108ae31b…` 在同一天 `0.4.0-rc.1` Host 上以全新 Workspace/两普通 Session/H1/W4 Session 单链重跑 scope、guard/写矩阵、等待/恢复、冷重启存储/SQLite 与卸载保数据。随后只读验证发现其 `package.json files` 漏掉 `lib/lab`，实际 tarball 不可安装；已加入 `lib/lab` 并重建/测试 10/10，最终包 46 文件 `shasum f10d96993b649979010dc494657c9ceedd3824d1`（`.tgz` SHA-256 `739913c9…`）。实际 tarball 经官方 `install_bundle` 安装成功、Desktop 探针页显示报告并写入 live marker，随后再次官方卸载并完成清理（profile 依赖/入口/目录为空、探针自有 Workspace/65 Session/lab/DB 删除，仓库证据/报告保留）。最终 GO/NO-GO 仍为 NO-GO（Core CAP-10 partial、CAP-06/07 未完整等）；未进入 P1。
