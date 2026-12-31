# session-graph Specification

## Purpose

定义 P2 看板的只读派生图投影、自动布局、节点卡、视口与筛选导航、基础节点详情、空/错状态和双语可访问性。

## Requirements

### Requirement: Read-only derived graph projection

看板 SHALL 从后端只读投影获取节点与边；边 MUST 仅由关系派生：parent 存在且 source 为空时为实线派发边，source 存在时为虚线复制边。复制节点 MUST NOT 额外绘制来自 parent 的实线，无关同级 MUST NOT 连线；客户端 MUST NOT 持久化边或通过拖拽/连接创建业务关系。

#### Scenario: Dispatch and copy edges follow lineage

- **WHEN** a fixture projection contains R dispatching A and D, A copied to B, B copied to C, and B dispatching E
- **THEN** R→A, R→D and B→E render as solid dispatch edges, A⇢B and B⇢C render as dashed copy edges, and R→B and R→C are absent

#### Scenario: Root copy and unrelated siblings follow the same rule

- **WHEN** a root has a copied alternative, or two siblings share a parent without a copy relation
- **THEN** the root copy shows only its dashed source edge, and unrelated siblings show no edge between them

#### Scenario: Only persisted nodes appear

- **WHEN** a workflow contains only its root node and branch fixtures exist only in tests
- **THEN** production UI shows only the persisted root and never fabricates sample nodes or edges

#### Scenario: User gestures cannot create relationships

- **WHEN** the user pans, zooms, filters, selects or attempts to drag/connect elements in the P2 board
- **THEN** no node relation, persisted edge or business mutation is created

### Requirement: Stable horizontal layout and edge legend

看板 SHALL 使用确定性的横向自动布局，优先考虑阶段顺序与派发深度，并用候选组与稳定标识排序；无阶段或仅有根节点 MUST 正常呈现。图例 MUST 同时使用线型和本地化文字说明派发（实线）与复制（虚线），MUST NOT 只依赖颜色。

#### Scenario: Layout is deterministic across reloads

- **WHEN** the same projection is loaded or the board is reloaded
- **THEN** nodes receive the same relative horizontal/vertical placement for the same data and viewport-independent layout inputs

#### Scenario: Root-only and stage-less graphs render

- **WHEN** a workflow has only one root or has no stages
- **THEN** the board renders the root with usable spacing and no stage column requirement

#### Scenario: Legend distinguishes edges without color

- **WHEN** the edge legend is displayed in either locale
- **THEN** dispatch and copy each have a text label plus a matching solid/dashed line sample or accessible description

### Requirement: Node card discloses current and unavailable data truthfully

节点卡 SHALL 显示名称、可选阶段、业务 phase、Session 可用性与独立原生状态，并仅在源数据存在时显示首选标记。P2 尚无决策/产物数据源时，必需决策进度与产物数量 MUST 显示为“尚未启用/不可用”，MUST NOT 虚构 0、完成或首选；P2 不提供修改首选的按钮。

#### Scenario: Draft root card shows real fields

- **WHEN** a root node is in draft with a bound Session and no stage
- **THEN** its card shows the title, business phase, Session readiness/status and an explicit no-stage presentation

#### Scenario: Future metrics are clearly unavailable

- **WHEN** the card renders required-decision progress or artifact count in P2
- **THEN** those fields are labelled as not yet enabled/unavailable, never as a fabricated zero or completed value

#### Scenario: Preferred marker is data-driven

- **WHEN** a fixture candidate group has a preferred member
- **THEN** only that member's card shows the preferred marker and no P2 action offers changing it

### Requirement: Viewport, filtering, locating and keyboard operation

看板 SHALL 提供缩放、平移、适应全局、重新自动布局、按阶段与业务 phase 筛选，以及通过搜索或节点列表定位并选中节点。筛选 MUST NOT 修改业务数据；隐藏节点时 MUST NOT 留下连接不可见端点的悬空边；清除筛选 MUST 恢复节点。操作 MUST 有本地化名称与可见键盘焦点。

#### Scenario: Viewport controls change only presentation

- **WHEN** the user zooms, pans, fits all or reruns auto-layout
- **THEN** only visual viewport/layout state changes and no business data or relationship is persisted

#### Scenario: Filtering removes non-matching nodes and dangling edges

- **WHEN** a stage or business-phase filter is active
- **THEN** non-matching nodes are hidden, only edges with both endpoints visible are shown, and clearing the filter restores all nodes and derived edges

#### Scenario: Locate selects and reveals a node

- **WHEN** the user locates a node through search or the node list with mouse or keyboard
- **THEN** that node becomes selected with visible focus and the viewport reveals it

#### Scenario: Keyboard users can reach controls and nodes

- **WHEN** the user navigates the board only with a keyboard
- **THEN** filters, viewport/layout controls and node selections have an operable focus order and accessible names, with Enter/Space selecting and Escape clearing selection where applicable

### Requirement: Basic node detail

通过点击或键盘选择节点 SHALL 打开可访问的基础详情，显示标题、目标、约束、可选阶段、业务 phase、原生 Session 状态/可用性与时间信息。P2 MUST NOT 启用决策、产物、交接、复制、派发、首选或完成操作；关闭详情 MUST 将焦点返回触发节点或合理位置。

#### Scenario: Detail shows current node information

- **WHEN** the user opens a node from the board
- **THEN** the detail shows its real title, goal, constraints, optional stage, phase, Session state/availability and timestamps from the current projection

#### Scenario: Future tabs and actions are not offered as enabled

- **WHEN** the detail is displayed in P2
- **THEN** decisions, artifacts, handoff, copy, dispatch, preferred and completion controls are absent or explicitly unavailable with reasons, never actionable placeholders

#### Scenario: Closing restores context and focus

- **WHEN** the user closes the detail or returns to the board
- **THEN** the previous selection/filter context is retained where possible and keyboard focus returns to a sensible trigger or the selected node

### Requirement: Empty, empty-filter and error states

看板与详情 SHALL 区分加载中、空工作流（无节点）、无筛选结果与加载失败，并提供重试、清除筛选或创建初始节点入口。失败 MUST NOT 显示为“没有节点”；空看板 MUST NOT 自动创建节点。

#### Scenario: Empty workflow offers root creation

- **WHEN** a workflow has no nodes
- **THEN** the board shows an empty-workflow message and a create-initial-node action without creating anything automatically

#### Scenario: Filter yields no matches

- **WHEN** active filters match no nodes
- **THEN** the board says no nodes match and offers clearing the filters while keeping the filter state visible

#### Scenario: Load failure is explicit and retryable

- **WHEN** loading the graph or node detail fails
- **THEN** the UI shows a localized error with a safe retry and does not represent the failure as an empty graph

### Requirement: Bilingual accessible board

看板与详情 SHALL 完整本地化 zh-CN/en 的界面文案与错误映射，保留用户输入的名称、目标与约束原文；状态 MUST 有文本表达并配合图标或形状，不仅仅依赖颜色；交互元素 MUST 有可访问名称与可见焦点。

#### Scenario: Both locales render all board strings

- **WHEN** the user switches the interface between zh-CN and English
- **THEN** labels, statuses, legends, empty/error states and controls use the selected locale while node titles, goals and constraints remain unchanged

#### Scenario: Status is not encoded by color alone

- **WHEN** a node's phase, health or native state is displayed
- **THEN** it has a text label and an additional icon/shape cue distinguishable without color perception
