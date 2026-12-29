# W2.5 Agent 作用域工具与提示词：指定 / 普通 / Fork / 原生 UI / 重新加载（完成）

日期：2026-12-25 18:41–18:58（Asia/Shanghai）。宿主：官方 DSH Desktop `0.3.0-rc.5`。
探针：`@local/dsh-decision-flow-canvas-runtime-probe@1.0.0`（新增 `runLab` 步骤 `w2-scope-tools`、
`w2-scope-inspect`、`w2-scope-fresh`；合约测试 10/10 通过，经 `plugin_manager set_plugin` 重载）。

证据：[scope-fresh.json](scope-fresh.json)（当前构建、全新指定 Session 的成功模型调用）、
[scope-inspect.json](scope-inspect.json)（原生 UI 进入与重载后的只读装配检查）、
[scope-invocations.json](scope-invocations.json)（工具执行自记调用）、
[scope-state.json](scope-state.json)（持久化指定集合）、
[native-jump-h1.png](native-jump-h1.png)（原生跳转后的 H1 会话真实历史）、
[scope-tools-after-reload.json](scope-tools-after-reload.json)（重载后陈旧注册导致模型请求被拒的原始失败记录）。

## 实现（仅公开作用域 API）

- 指定集合持久化在探针自有 `lab/scope-state.json`；探针服务加载和 `agent/created` 事件时，
  对指定 Session ID 的活跃 Agent 通过其自身作用域安装贡献：
  `agent.ctx.tools.register(tool)` 与 `agent.ctx.systemPrompt.section({name:'runtime-probe:scope-guidance',
  order:9910, text:'RUNTIME_PROBE_SCOPE_GUIDANCE_V1…'})`。不使用全局注册。
- 工具 `runtime_probe_scope_ping` 的输入/输出均为闭合 schema；输入只有可选 `note: string`，
  输出 `{pong, sessionId, scope:'designated-runtime-probe', note}`；每次执行把
  `{at, sessionId, note, callId}` 追加到探针自有 `lab/scope-invocations.json`。
- 作用域贡献是 Agent 作用域的注册，探针插件卸载时不会自动随插件消失；已改为在
  `ctx.effect` 清理中释放探针自己安装的 tool/section disposer，并对旧进程遗留的
  同名注册采取“接管现有注册”的保守处理（见下方限制）。

## 1. 首次运行（当前探针首次注册，成功）

- 指定 Session：H1 `session-f764f7ad-1886-4bda-bbfa-c6dbdd0fa764`；普通 Session：
  `session-8415ae45-54f5-4909-a7ed-52141ed46955`（同一一次性 Workspace 的第二个原生 Session）。
- 静态装配（[scope-invocations.json](scope-invocations.json) 10:41:34 记录可交叉核对；当时 `w2-scope-tools.json` 已被后续失败记录覆盖）：
  - 指定 Agent：`tools.getAll(agent)` 含探针工具（59 个），`systemPrompt.assemble({scope:agent, agent, session})`
    的工具列表含 `runtime_probe_scope_ping`（按名称排序位于索引 24），sections 含
    `runtime-probe:scope-guidance` 且带 `RUNTIME_PROBE_SCOPE_GUIDANCE_V1`。
  - 普通 Agent：58 个工具，无探针工具、无探针 guidance section。
- 真实模型提示（H1）：`accepted:true`，`wait` 返回 `idle`；事件含
  `tool/call`（`name:"runtime_probe_scope_ping"`, `arguments:'{"note":"SCOPED_OK"}'`）、
  `tool/result`（`isError:false`，文本 `scope ping ok; session=session-f764f7ad…; scope=designated-runtime-probe; note=SCOPED_OK`）、
  助手回复 `SCOPE_TOOL_DONE`，`turn/end completed`；`scope-invocations.json` 记录
  `10:41:34.070Z session-f764f7ad… note=SCOPED_OK callId=call_81c079871c3d40db8335ed28`（模型生成的 callId）。
- 普通 Session 真实模型提示：`accepted:true`，`wait idle`，无任何 tool/call 或 tool/result，
  助手回复 `SCOPE_TOOL_UNAVAILABLE`，`scope-invocations.json` 无该 Session 的调用记录。
- Fork：`sessionController.fork({sessionId:h1})` 返回新 Session
  `session-0642385b-c793-4dff-939d-32f0aad75088`（不同于源）；把派生节点加入指定集合后
  `resolveAgent(child)` 触发 `agent/created`，作用域自动安装；子 Agent 装配含工具+guidance；
  `tools.execute` 以子 Agent 调用探针工具 `{note:'FORK_OK'}` 成功（`isError:false`，
  `value.sessionId=child`），调用记录 `10:41:40.874Z … FORK_OK`。源 H1 Agent 的装配仍含工具，
  普通 Agent 仍不含。
- 原生 UI 进入：点击探针页新增按钮（内部先 `verifyH1` 取 H1 Session ID，再调用官方客户端服务
  `uiWorkspace.openSession(id)`）后，Desktop 原生会话视图打开**同一个 H1 Session**：
  窗口标题 `H1 Confinement Write Proof Check — DeepSeek Harness`；真实历史显示 H1 写入提示、
  `H1_DONE`、`Edited h1-write-proof.txt +1 -0`、作用域工具提示与 `SCOPE_TOOL_DONE`；底部模式
  `Workspace Write`；见 [native-jump-h1.png](native-jump-h1.png)。此后只读装配检查
  `scope-inspect.json`（10:55:11）显示 H1 仍有探针工具（索引 24、59 个工具）与 guidance。

## 2. 插件重载后的重要限制：陈旧注册导致模型供应商拒绝

- 作用域注册属于 Agent 作用域；早期探针构建未保存/调用 disposer，插件重载后旧工具仍留在
  已存活 Agent 的 scope。新实例尝试再次注册同名工具时得到
  `tool "runtime_probe_scope_ping" is already registered in this scope`（首次重载后以失败上报）。
- 改为跟踪并清理后，新实例对已存活 Agent 采取接管现有注册；但该次运行（10:51:54）H1 的模型
  请求返回 `turn/end reason=error`，错误为供应商 `INVALID_REQUEST`：
  `400 … tools[24] is invalid: function parameters schema rejected by the model provider`，
  没有 `tool/call` 或助手回复；原始记录 [scope-tools-after-reload.json](scope-tools-after-reload.json)。
  同一旧注册在首次运行时曾被接受并成功调用，因此该失败归因于探针热重载遗留的注册/模式状态，
  而不是作用域泄漏；它**不计为通过**。
- 修复方向：工具参数不再输出 `required:false`；当前构建对新 Agent 重新注册干净定义，并在
  插件卸载时释放自己拥有的 tool/guidance disposer。非探针正常使用不会热重载探针，但
  Desktop 重启会重建 Agent scope。

## 3. 当前构建的全新指定 Session（成功，作为当前构建证据）

步骤 `w2-scope-fresh`（[scope-fresh.json](scope-fresh.json)，10:57:51）：

- `sessionController.create({workspaceId})` 新建一次性 Workspace 内 Session
  `session-a0ef9154-e122-4a7c-b324-7a5a46673616`；`resolveAgent` 后 `designate` → 当前 manager
  立即在活跃 Agent 作用域注册。
- 注册的原始参数 schema：`{type:'object', additionalProperties:false, properties:{note:{type:'string',
  description:'Synthetic note echoed in the result.'}}}`（无 `required:false`）。
- 装配：59 个工具，探针工具索引 24；guidance section 存在且含标记；普通 W2 Session 仍为 58 个
  工具且不含探针工具/指引（见 [scope-inspect.json](scope-inspect.json) ordinary 项）。
- 模型提示：`accepted:true`，`wait idle`；`tool/call` `runtime_probe_scope_ping` `{"note":"FRESH_OK"}`；
  `tool/result` 成功 `scope ping ok; session=session-a0ef9154…; note=FRESH_OK`；助手回复
  `FRESH_SCOPE_DONE`；`turn/end completed`；`scope-invocations.json` 记录 `10:57:55Z … FRESH_OK`。

## 4. 结论与限制

- **W2.5 已验证**：指定节点可见并可真实调用探针工具、提示词 guidance 只在指定 Agent 生效；
  普通 Session 看不到也调不到；Fork 派生的新节点经 `agent/created` 自动获得作用域且可调用；
  原生 UI 打开同一 Session 后作用域装配仍成立；durable 指定集合在插件重载后驱动重新附着。
- **未验证：冷重启后的指定 Agent resume 重新安装**。当前没有在 Desktop 重启后再次运行模型
  调用；计划与 W3/W4 的重启验证一并执行。插件热重载对已存活 Agent 的陈旧注册问题见第 2 节，
  重启后应消失；在重启验证前不将“resume 后仍成立”记为已验证。
- 仅验证 Host 直调 `observeEvent`/`tools.execute` 与真实模型调用路径；客户端 UI 未提供用户自选
  Session 的调试入口（作用域工具只存在于指定探针 Session，符合最小诊断面）。
- 本轮额外创建了 3 个 Fork 子 Session 与 1 个全新指定 Session（均探针自有），清理清单在报告中更新。
