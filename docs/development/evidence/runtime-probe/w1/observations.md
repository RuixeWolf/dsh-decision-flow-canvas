# W1 观测记录 — 构建、安装、激活、查询/命令桥接与启停

日期：2026-12-25（Asia/Shanghai；UTC 08:45–08:48 期间）
目标：官方 DSH Desktop `0.3.0-rc.5`，Windows 11 专业版 `10.0.26300` x64
探针：`@local/dsh-decision-flow-canvas-runtime-probe@1.0.0`

所有下述操作只使用探针自有包、探针自有状态目录与真实 Desktop；未改动宿主源码、
未创建产品 `src/`、未读取普通用户 Session 或项目内容。

## 1. 构建与打包检查

执行（工作目录 `<repo>/probes/runtime`）：

```sh
npm install
npm run build      # node packages/runtime-probe/scripts/build.mjs
npm test           # node --test packages/runtime-probe/test/*.test.mjs
```

观察：

- 构建成功，产出 `lib/index.js`、`lib/types.js`、`lib/typert.host.{js,d.ts}`、
  `lib/typert.remote-client.{js,d.ts,d.ts.map}` 与 `lib/client.js`。
- `npm test`：7 个合约测试全部通过（`contract-test-output.txt`）。
  - 生成的 Host 契约含 `runtimeProbe/report`（0 参数）与
    `runtimeProbe/marker`（1 参数 `request`，codec mode `strict`），两者 result 均为 `strict`。
  - 生成的 Client contribution 暴露同样两个方法；`input({strict:true}).create().parse`
    接受合法请求并拒绝额外字段（`unrecognized_keys`）。
  - `report()` 结构化返回宿主/运行时信息且只读（不创建状态文件）。
  - `marker({requestId,label})` 首次 `recorded`，相同 requestId+label 重放返回相同
    `markerId`/`acceptedAt` 且 `status: "replayed"`、总数不变；相同 requestId 不同 label
    抛 `RemoteError` code `runtime-probe/id-conflict` 且状态文件不变。
  - 非法输入抛 `RemoteError` code `runtime-probe/invalid-request` 并带稳定
    `{field, reason}` 细节；损坏状态文件时 `report()` 返回 `unreadable`，`marker()` 抛
    `runtime-probe/state-unavailable`。
- `npm pack --dry-run --json`：19 个文件，含 `./typert`、`./remote`、`./client`、Host 入口、
  `./types`、locale、icon、README、src；不含任何产品 `src/` 或凭据（`pack-dry-run.json`）。
  `shasum=a95517c799bb6c3d57bd37156de0441328a7dc86`，tarball 138,866 bytes，
  unpacked 852,132 bytes。
- 单一 Client 产物 `lib/client.js` 只 `require("react")`；不含 React 副本
  （未出现 `react.development`/`ReactDOM`/`__SECRET_INTERNALS` 等），不导入宿主组件包。

构建链要点（可复现）：

- 官方 `@deepseek-ai/dsh-typert-generator@0.3.0-rc.5` 要求工作区含
  `tsconfig.host.json` 与 `packages/`，且只在 `@deepseek-ai/dsh-typert-protocol` 是
  已注册工作区包时识别 `@Remote` 与 `TypertRemoteService`。因此本工作区在
  `packages/typert-protocol/` 提供该 MIT 包的 0.3.0-rc.5 副本（供分析/编译）。
- Remote 边界类型必须从公共非根子路径导出；本包提供 `"./types"` 导出。
- Host 服务由 standard decorator `@Remote`（无括号）标记 `report`/`marker`；
  `generateContributors(['host'])` 生成 `typert.host.*` 与 `typert.remote-client.*`。

## 2. 安装与激活（官方插件管理入口）

通过 `plugin_manager` 工具调用 `install_bundle`，target 为探针包目录
`<repo>/probes/runtime/packages/runtime-probe`。

返回（原样摘要）：

```json
{
  "stage": "enable",
  "target": "@local/dsh-decision-flow-canvas-runtime-probe",
  "enabled": true,
  "changed": true,
  "application": "applied",
  "warnings": []
}
```

观察：

- 官方入口将包以 `link:<repo>/probes/runtime/packages/runtime-probe` 写入 profile
  （`$DSH_PROFILE_DIR/package.json` 的 dependency 与 `dsh.profile.bundles` 列表）；
  该操作由插件管理入口完成，助手未手改 profile 文件。
- `plugin_manager` `list_plugins`：`entryId: "include:runtime-probe"`,
  `moduleName: "@local/dsh-decision-flow-canvas-runtime-probe"`,
  `enabled: true`, `fiberPhase: "active"`, `patchId: "runtime-probe"`。
- `cordis_inspect` Client `Slots.listSubTree`：
  - `sidebar.panellist` occupants 含 `{registrant:"Nv", id:"runtime-probe", order:50, active:true}`；
  - `main` occupants 含 `{registrant:"Nv", key:"runtime-probe", active:true}`。
- manifest 声明精确 `engines.dsh: "0.3.0-rc.5"`；宿主激活该包，记录为
  “兼容性检查被接受（以激活成功为证）”。未单独验证不兼容版本的拒绝行为。

## 3. Live Desktop UI 与 Remote 桥接

用 CUA 读取运行中的 Desktop 窗口（标题 `runtime-probe — DeepSeek Harness`），
点击左侧栏新增的 `Runtime probe` 入口，观测探针页面。

观察（首次加载成功后）：

- 探针页面显示标题 `Runtime probe`、说明、`Host report` 卡片与
  `Idempotent marker command` 卡片。
- Host 报告（来自宿主进程内嵌运行时与运行中安装清单）：
  - DSH version `0.3.0-rc.5`
  - Probe version `@local/dsh-decision-flow-canvas-runtime-probe@1.0.0`
  - Platform / architecture `win32 / x64`
  - Host executable name `DeepSeek Harness.exe`
  - Packaged run `yes`
  - Node `24.22.3`
  - Electron `44.11.5`
  - Chrome `152.0.7977.169`
  - V8 `15.2.124.45-electron.0`
  - ABI (modules) `149`
  - State file location `DSH_HOME/probes/runtime-probe/state.json`
  - State file status `missing` → 记录后 `ok`
  - Recorded markers `0` → `1`
- 点击 `Record idempotent marker`（Remote `runtimeProbe/marker`）后页面显示：
  - Status `recorded`
  - requestId `ui-20261225084556549-0`
  - markerId `m-2e30404333a34f4e`
  - Accepted at `2026-12-25T08:45:56.555Z`
  - Total markers `1`
- 点击 `Query again`（Remote `runtimeProbe/report`）后页面显示 State file status `ok`、
  Recorded markers `1`、Recent requestIds `ui-20261225084556549-0`。
- 状态文件实际内容与页面一致（见 `state.sanitized.json`，SHA-256 见 `hashes.sha256`）：
  `schemaVersion: 1`，1 条 marker，字段同上，`sequence: 1`。
- 截图：`ui-report-after-marker.png`（含 marker 结果）与
  `ui-report-after-reenable.png`（重新启用后的报告）。

实际公开 API 签名 / 来源（观察值，不是对其它版本的承诺）：

- Host 服务 `RuntimeProbeService extends TypertRemoteService`，service key 与
  wire namespace 均为 `runtimeProbe`（`super(ctx, 'runtimeProbe')`）。
- `@Remote report(): RuntimeProbeReport` → Client
  `ctx.remote.runtimeProbe.report(): Promise<RemoteResult<RuntimeProbeReport>>`；
  返回 `{ok:true, value}`（错误分支 `{ok:false, error}` 由 Gateway 封装）。
- `@Remote marker(request: ProbeMarkerRequest): ProbeMarkerResult` → Client
  `ctx.remote.runtimeProbe.marker(request): Promise<RemoteResult<ProbeMarkerResult>>`。
- 源文件：`probes/runtime/packages/runtime-probe/src/index.ts`、`src/types.ts`、
  生成的 `lib/typert.host.js` / `lib/typert.remote-client.js`。
- Client 挂载：`ctx.remote.$mount(TYPERT_REMOTE)`（返回 disposer 的 Promise）；
  必须在子作用域 `ctx.inject(['remote.runtimeProbe'], remoteCtx => ...)` 中读取
  `remoteCtx.remote.runtimeProbe`。直接读 `ctx.remote.runtimeProbe` 在当时实测抛出
  `Error: cannot get property "remote.runtimeProbe" without inject`（首次构建时观测，已修正）。
- Slot 注册：`ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({name:'sidebar.panellist', id:'runtime-probe', order:50, locale:'runtimeProbe', label}, PanelIcon))`
  与 `ctx.slots.inject('main', () => ctx.slots.register({name:'main', key:'runtime-probe', locale:'runtimeProbe', inject}, ProbePage))`。
- Locale：`ctx.locale.register('runtimeProbe', { zh, en })`；slot 以 `locale:'runtimeProbe'`
  获得 `t`。仅英文界面在 live Desktop 中观察；zh 字典存在但未切换验证。

## 4. 启停观察（W1 生命周期部分）

通过 `plugin_manager` `set_plugin` 操作 `include:runtime-probe`：

1. 禁用：`enabled:false` → 返回
   `{"stage":"enable","target":"include:runtime-probe","enabled":false,"changed":true,"application":"applied","warnings":[]}`。
   - `list_plugins`：同一行 `enabled:false, fiberPhase:null`。
   - Desktop 侧栏可访问性树只含 `Plugins`/`Automation tasks`/`Code review`/`More`，
     `Runtime probe` 入口消失；主区域回到原会话视图。
2. 重新启用：`enabled:true` → 返回
   `{"stage":"enable","target":"include:runtime-probe","enabled":true,"changed":true,"application":"applied","warnings":[]}`。
   - Desktop 侧栏重新出现 `Runtime probe`；打开后 Host 报告仍显示
     DSH `0.3.0-rc.5`、State file status `ok`、Recorded markers `1`、
     Recent requestIds `ui-20261225084556549-0`；截图 `ui-report-after-reenable.png`。
   - 说明禁用/启用未删除探针状态，UI 贡献可撤消并重新出现。

## 4b. Desktop 重启后复核、再次调用与卸载（2026-12-25 16:54–16:57）

用户告知“DeepSeek Harness Desktop App 已重启”后，在恢复的会话内继续观测：

1. 重启后宿主/状态核对：
   - `cordis_inspect` Runtime.getVersion 仍返回 `0.3.0-rc.5`；Web GUI 端口变为
     `127.0.0.1:60670`；Desktop 进程为新的 PID 集合（会话恢复）。
   - 状态文件仍在 `$DSH_HOME/probes/runtime-probe/state.json`，含 1 条 marker
     （`ui-20261225084556549-0` / `m-2e30404333a34f4e` / `2026-12-25T08:45:56.555Z`）。
   - Desktop 侧栏仍有 `Runtime probe` 入口。打开后 Host 报告显示 DSH `0.3.0-rc.5`、
     Node `24.22.3`、Electron `44.11.5`、State file status `ok`、
     Recorded markers `1`、Recent requestIds `ui-20261225084556549-0`，
     即报告查询与状态读取在重启后仍工作；截图 `ui-after-restart-persisted.png`。
2. 重启后再次调用 marker（点击 `Record idempotent marker`）：
   - 结果：Status `recorded`、requestId `ui-20261225085646001-0`、
     markerId `m-bb3d9c8e9a7a956c`、Accepted at `2026-12-25T08:56:46.005Z`、
     Total markers `2`。
   - 点击 `Query again` 后：State file status `ok`、Recorded markers `2`、
     Recent requestIds `ui-20261225084556549-0, ui-20261225085646001-0`；
     截图 `ui-after-restart-marker.png`。状态文件副本
     `state.after-restart.sanitized.json`（SHA-256 `5264d7af…`）与页面一致。
3. 卸载（`plugin_manager` `remove_bundle`，target `@local/dsh-decision-flow-canvas-runtime-probe`）：
   - 返回 `{"stage":"remove","target":"@local/dsh-decision-flow-canvas-runtime-probe","changed":true,"application":"applied","warnings":[]}`；
     包管理日志显示依赖已从 profile 移除（`- @local/... link:<repo>/probes/runtime/...`）。
   - `list_plugins` 总数由 268 降回 267，末尾条目中无 `include:runtime-probe`；
     profile 的 `package.json` 与 `cordis.patch.yml` 中无 `runtime-probe` 引用。
   - Desktop UI：Sidebar 仅余 `Plugins`/`Automation tasks`/`Code review`/`More`，
     `Runtime probe` 入口消失；主区域回到原会话视图；截图
     `ui-after-uninstall-sidebar.png`（仅侧栏顶部，裁剪掉会话/工作区内容）。
   - 卸载后状态文件仍保留在 `$DSH_HOME/probes/runtime-probe/state.json`，
     内容与 2 条 marker 未变，SHA-256 仍为
     `5264d7af4fa43ceca3e6a45add3bd33eb1dd8e4022864a3ae2b3739a6ae6b96f`。
   - 残留：profile `node_modules/@local/dsh-decision-flow-canvas-runtime-probe` 的
     pnpm junction 仍存在（指向探针包目录）；插件行与依赖引用已由官方
     `remove_bundle` 移除，未手改 profile。

因此任务 1.6 的六个步骤（禁用、启用、Desktop 重启、再次调用、卸载、确认 UI 贡献消失）
均已实际执行并分别记录；数据在禁用/启用及卸载后均保留。

## 5. 未测 / 阻塞

- **一次性测试 Workspace / Session**（任务 1.4 与 W2+）：未创建；探针两轮仅写自有
  `$DSH_HOME/probes/runtime-probe/state.json`，未触碰任何用户项目或 Session。
- **安装前 profile 快照落盘**：安装前已通过工具观察到 profile/bundle 状态，但未在安装前
  写入证据文件；当前 profile 快照与安装结果见第 2 节。
- **打包 tarball 安装**：实际安装路径为官方 `install_bundle` 对包目录的 link 安装；
  未实际安装 `npm pack` 生成的 tarball（仅做 `--dry-run` 文件清单检查）。
- **CAP-10 的 live 边界**：`report`/`marker` 的成功路径与结构化结果已经桥接验证，
  且重启后再次调用成功；非法/未授权 live 请求、断线/重连仍未通过 live 桥接验证
  （非法输入仅由合约测试覆盖）。
- **CAP-12 更新**：仅观察到卸载保数据；v1→v2 更新、按需迁移未执行。
- **CAP-01 其它项**：未单独验证沙箱强制等级/ACL；未注册或声称跨平台支持。
- W2–W5 其余实验全部未执行，状态保持 `unknown`。
