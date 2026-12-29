# 参考资料与证据边界

整理日期：2026-12-25。以下链接用于开发时定位官方文档和代码。DSH 主分支文档可能变更；先识别 Desktop 实际版本并尽量固定到对应 tag/commit。链接不是对当前用户 Desktop API 或 ABI 的实机验证。不要将 GitHub 上的最新实现等同 Desktop 安装版。

## DeepSeek Harness（官方）

- [项目 README（中文）](https://github.com/deepseek-ai/deepseek-harness/blob/master/README.zh.md)
- [插件开发基础](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/index.zh.md)：开发入口、扩展结构。
- [工具开发](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/tool.zh.md)：工具 schema、注册、运行上下文。
- [发布插件](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.zh.md)：发布 bundle、安装和元数据。
- [Cordis 教程](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/cordis-tutorial/index.zh.md)：服务、注入、生命周期。
- [UI slots](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/slots.zh.md)、[ui-layout](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-layout/README.zh.md)：界面扩展与布局。
- [客户端插件管理源码](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-plugin-manager/src/client/index.ts)：核对加载行为，不依赖私有实现。
- [Agent core](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/agent/README.zh.md)、[Session subsystem](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/session.zh.md)、[Session controller](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/api/session-controller/README.zh.md)：原生会话生命周期、创建/Fork 候选接口。
- [Session query](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/session-query.zh.md)、[Session projection](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/session-projection.zh.md)：读取与投影。
- [Remote API cookbook](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/cookbook/adding-a-remote-api.zh.md)、[Extension cookbook](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/cookbook/extension-cookbook.zh.md)：正规扩展/bridge。
- [User questions](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/user-questions.zh.md)、[ask-user tool](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/interaction/tool-ask-user/README.zh.md)：理解宿主原生交互；本插件仍选择独立结构化决策工具。
- [Workspace](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workspace/workspace/README.zh.md)、[tool-cordis](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/extensions/tool-cordis/README.zh.md)：工作区与开发反射能力。

## 类似项目

- [wbohui123-sys/blueprint](https://github.com/wbohui123-sys/blueprint)
- [Blueprint bundle patch](https://github.com/wbohui123-sys/blueprint/blob/main/blueprint/cordis.patch.yml)
- [Blueprint developer handbook](https://github.com/wbohui123-sys/blueprint/blob/main/docs/developer-handbook.md)

Blueprint 用于了解现有 DSH 看板插件、bundle 组织和 UI 扩展的思路。它不是 Decision Flow Canvas 的代码基础，参考时核对版本和许可证（曾观察到 AGPL 许可及较早 DSH 依赖；应在开发时检查具体 commit）。本项目要求 MIT，独立实现，不直接复制 AGPL 项目的代码、资产、界面或文档，不把它的宿主依赖版本当成用户实际版本。

## OpenSpec

- [项目](https://github.com/Fission-AI/OpenSpec)
- [安装](https://github.com/Fission-AI/OpenSpec/blob/main/docs/installation.md)
- [Getting started](https://github.com/Fission-AI/OpenSpec/blob/main/docs/getting-started.md)
- [Supported tools](https://github.com/Fission-AI/OpenSpec/blob/main/docs/supported-tools.md)
- [CLI](https://github.com/Fission-AI/OpenSpec/blob/main/docs/cli.md)

截至文档整理时，官方文档提供 npm 安装、openspec init（含 --tools none）及 core 工作流；不据此断言 DSH 被直接支持。以实机版本和 CLI help 验证实际命令。

## 技术候选官方资料（实施前再核实）

- [SQLite 文档](https://sqlite.org/docs.html)：transactions、backup API、WAL、PRAGMA、foreign keys。
- [Node.js 文档](https://nodejs.org/api/)：fs/path/sqlite 等，匹配实际宿主版本，不仅系统 Node。
- [React Flow](https://reactflow.dev/)：节点图、边、布局参考。
- [Cordis](https://github.com/cordiverse/cordis)：底层框架概念，DSH 的具体封装以宿主官方资料为准。
- [npm CLI 文档](https://docs.npmjs.com/cli/)：pack/publish/version，发布前核对当时账户和认证要求。

## 需在 P0 更新证据

1. 官方 Desktop 版本、commit/tag、Electron/Node/ABI、可访问的公开 API。
2. 实际支持的 slot、native Session 跳转/嵌入、Fork 切点、事件/恢复、工具 scope、安全权限。
3. 实际构建和安装方式、SQLite driver、原生删除能力；测试报告附真实日志（脱敏）与步骤。
4. 目标 npm 包名/仓库名的可用性及依赖许可证在发布前核实。本设计未执行真实安装、发布或名称占用验证。
