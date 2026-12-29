# W2.3 H1 重启后验证（通过核心持久性检查）

日期：2026-12-25（Asia/Shanghai），用户重启 Desktop 后。
Computer Use 点击 `Verify H1 and cold resume after restart`，原始结果见
[h1-verify.json](h1-verify.json)。

```json
{
  "h1SessionId": "session-f764f7ad-1886-4bda-bbfa-c6dbdd0fa764",
  "expectedEnclosureLabel": "nodes/node-h1/agent",
  "projectionWorkingDirectory": "<workspace>\\nodes\\node-h1\\agent",
  "workingDirectoryAfterResume": "<workspace>\\nodes\\node-h1\\agent",
  "workspaceMember": true,
  "enclosureExists": true,
  "enclosureIsDirectory": true,
  "enclosureIsLink": false,
  "realPathMatches": true,
  "h1Resumed": true,
  "w2ResumedIds": [
    "session-8415ae45-54f5-4909-a7ed-52141ed46955",
    "session-e5b56305-9ea8-48cb-948d-1a2632237851"
  ]
}
```

结论：重启后 H1 Session 的投影与 resume 后 cwd 均为节点 `agent/` 封闭区；Workspace
归属保留；目录存在、是目录、不是链接/junction、真实路径匹配；H1 Session 与两个 W2.2
Session 均成功冷 resume。

仍未验证：策略解析的写入根；目录缺失/被链接替换时的回退行为；H1 状态下的模型提示；
H2 仅在 H1 失败时启用，当前 H1 核心持久性通过故记录 H2 未启用。
