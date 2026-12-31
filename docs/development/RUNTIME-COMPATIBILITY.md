# DSH 插件开发基础与运行时兼容性验证（P0）

## 1. 为什么 Cordis，而不是所谓“原生开发”？

这里不应把两者理解为互斥。DeepSeek Harness 的插件架构建立在 Cordis 上，官方扩展开发文档与示例使用 Cordis 上下文、服务注入、生命周期和 UI 扩展机制。因此 **用 Cordis 写插件，本质上是采用 DSH 原生扩展机制**；不是改 DSH 源码，也不是绕开 DSH 建另一个 Web 服务。

| 方法                          | 判断                                                                                              |
| ----------------------------- | ------------------------------------------------------------------------------------------------- |
| 原生 Cordis 插件              | 推荐。原生 Session、Workspace、Agent、UI slot、工具、包管理等通过宿主认可的入口接入；可独立发 npm |
| 改 DSH Desktop 源码/Fork 宿主 | 不推荐。用户使用官方 Desktop；升级难、非独立插件、分发维护负担大                                  |
| 独立服务 + 自建 UI            | 不作为默认方案。要自行解决会话一致性、权限、认证、部署；偏离 Desktop 内嵌目标                     |
| 手改宿主私有 DB、JSONL、IPC   | 禁止。版本脆弱，破坏会话历史与安全边界                                                            |

Cordis 主要概念：plugin 通常导出 apply(ctx, config)，inject 说明依赖，用 ctx 的已注册服务执行功能，effect/生命周期管理订阅，服务端插件注册工具与远程 API，客户端插件使用原生 slot 贡献 UI。它不自动提供所有 DSH 功能；仍必须确认具体宿主服务、权限、客户端加载器和 UI slot 在当前 Desktop 可用。

## 2. 初次开发步骤

1. 记录 Desktop About/设置中的准确版本、系统架构、插件管理界面，Node/npm 开发版本。电脑安装 Node.js 26 不表示 Desktop 内部运行时也是 Node 26；记录宿主实际 process.versions（经支持的插件探针），包括 Electron/Node ABI。
2. 在 DSH 创造模式使用当前宿主提供的开发/反射能力；若存在 `cordis_inspect_list` / `cordis_inspect_query`，先列服务/查询 API（实际名字依工具列表）。优先读取对应版本的官方声明和示例。不要复制 master 的签名到旧版。
3. 创建最小临时插件（仅返回 hello 与 capability report），验证服务端注册、客户端 slot、remote bridge、生命周期、构建、Desktop 安装以及重启后仍能使用。
4. 按下表逐项进行最小 spike，记录实际执行方案、API 名/签名、截图或日志、成功/失败、限制、版本。仅使用测试 Workspace/Session，绝不对普通用户会话做破坏性实验。
5. 通过后冻结 host adapter contract 与支持版本矩阵。P0 可使用 Node/npm 构建，但不要求 DSH CLI/Web；需要手工安装/操作时指示用户在官方 Desktop 完成。

候选公共机制（来源索引见 docs/REFERENCES.md；当前目标版本尚未实测）：

- Cordis apply/inject/effect、工具注册（例如仓库中的 ctx.tools.register/defineTool）、session scoped system prompt（候选 ctx.systemPrompt.section）。
- 原生 session controller/query/agent service；典型代码可能有 ctx.agents.create/resume/get、handle.agent.followup/steer/cancel/whenIdle、ctx.sessionQuery.readSession/listSessions。不要把这些名字或参数直接视为用户 Desktop 稳定 API。通过 native controller 优先创建/派发/原生 fork，以保留 Workspace 权限与 UI 可导航性。
- session/event 为候选持久事件，agent/status 与 assistant streaming 为运行时事件；区分 durable event 和 transient stream，不自行写消息历史。
- UI slots（候选 sidebar.panellist、main、ctx.slots.inject），原生会话跳转与可复用会话组件；检查服务/组件是否正式暴露。
- Remote service（官方远程 API cookbook / @Remote / TypertRemoteService 等候选机制），通过宿主客户端桥连，不新增 localhost HTTP server。
- bundle 入口/元数据（候选 cordis.patch.yml、dsh.bundle.patch、dsh.client、客户端入口 exports、engines.dsh），以目标版本插件管理者/示例为准。

## 3. P0 能力实验矩阵

| ID     | 能力                       | 最小真实 Desktop 验证                                                                                                                            | 失败处理                                                         |
| ------ | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| CAP-01 | 版本/环境                  | 记录 app version、runtime Node/Electron/ABI、arch、公开开发能力、宿主依赖                                                                        | 无法获得真实版本时不声明支持；保留诊断                           |
| CAP-02 | 插件 bundle 与生命周期     | 最小服务端 apply + client slot，打包（npm pack 或宿主规定方式），Desktop 安装、禁用、启用、重启、卸载；不修改宿主源码                            | P0 阻断，查对应版本支持方式                                      |
| CAP-03 | Workspace/Session 创建     | 任一测试 Workspace 中创建两个独立 Session，分别发送消息并出现在原生列表；验证 native IDs 与 cwd、权限                                            | 阻断 FR-01/03，不能自行写宿主数据                                |
| CAP-04 | Session scoped 工具/提示词 | 特定节点能调用工具；普通 Session 无该工具；resume/fork/native UI 路径同样作用域                                                                  | 阻断自定义决策；禁止全局注入作为替代                             |
| CAP-05 | 决策工具持久等待及恢复     | tool 调用后记录决策并结束本轮；重启后仍等待；提交后只恢复一次；测试重复提交和取消                                                                | 若 concludeTurn 不可用，验证安全 idle+继续协议；无可靠方案则阻断 |
| CAP-06 | 原生 Fork                  | 在静止的已知消息切点 fork，新 ID 可看到历史前缀，对应业务版本/文件快照；旧 Session 不被修改                                                      | 完整 Fork 禁用并说明；精简复制可先实现，不能宣称 Q-002 全通过    |
| CAP-07 | 内嵌会话、原生跳转         | 看板和原生入口访问同一 ID，流式内容/权限状态同步；组件/导航为正规接口                                                                            | 跳转可先交付；无内嵌不得标记 FR-07 完整                          |
| CAP-08 | 写入授权与 completed guard | Agent 尝试写 node output 成功，写原 repo、其他 node、inputs、metadata、快照失败；shell/链接/junction/原生界面路径同样受限；completed 禁写/禁执行 | 核心安全阻断；限制工具范围或禁用实施/危险入口，不靠 prompt       |
| CAP-09 | SQLite 持久化              | 探测宿主是否可加载 node:sqlite 或经支持的 driver，开/关 DB、WAL/backup、读写/事务、重启存活、打包安装可加载                                      | 换经验证 driver；不假定系统 Node 的 ABI                          |
| CAP-10 | Remote API                 | 客户端发起受限业务命令，收到结构化结果/事件，重启、断开、重连、越权请求失败                                                                      | 阻断业务 UI；不启用匿名网络接口                                  |
| CAP-11 | Native 删除与归档          | 测试会话通过正规接口删除、外部删除事件/查询检测，保留其他会话                                                                                    | 无 API 则不提供自动原生删除；原生手动和缺失状态                  |
| CAP-12 | 安装更新与卸载             | 用测试 DB 由旧 bundle 更新到新 bundle，保留节点与会话、触发按需迁移；卸载不删除数据                                                              | 发布阻断；修复 lifecycle、文档备份                               |
| CAP-13 | 本地文件打开/预览/导出     | Desktop 内打开经过校验的产物，选择导出目录，Windows Unicode/长路径/锁定处理                                                                      | 不支持预览格式时显示安全元数据，路径能力不足阻断导出             |

### 报告模板（实施时创建 docs/development/RUNTIME-REPORT.md）

```text
Date:
Desktop version / source tag or commit:
OS / architecture:
Development Node/npm:
Embedded Node/Electron/ABI:
Plugin install/update method:
Capability ID / supported: yes | partial | no
Actual public API / signature / source:
Reproduction steps:
Observed results / evidence paths:
Limitations / fallback:
Supported adapter variant:
```

CAP-02/03/04/05/08/09/10 是核心 gate；CAP-06/07 完整能力属于已确认目标，若目标版本确实不可用，要记录阻断和用户批准的范围变更；不是自行把要求降级。其余按对应里程碑 gate 检查。除 CAP 结论外，P0 产出真实安装的 probe 和可复现步骤，测试资源可经用户确认清理。

## 4. SQLite driver 选择矩阵

| 候选                                       | 优势                       | 风险/验证                                                                                  |
| ------------------------------------------ | -------------------------- | ------------------------------------------------------------------------------------------ |
| 宿主支持的 Node 内置 SQLite                | 减少 npm native addon 依赖 | 取决于嵌入 Node 和实际导出/能力，backup/WAL、构建测试                                      |
| 宿主兼容 native addon（如 better-sqlite3） | 生态成熟                   | Electron/Node ABI、架构、prebuild、npm 包安装/动态加载，Windows 用户无需自行编译的发布体验 |
| 经验证的其他 SQLite 实现                   | 可降低 ABI 耦合            | 要验证持久化事务、并发、备份、性能；不能以 JSON 替换 SQLite 要求                           |

推荐顺序只在实验后确定。禁止因开发者 Node 26 可运行而跳过 Desktop 测试。单独验证 npm pack 安装内容包含必要文件且排除凭证/测试数据。
