# P2 foundation evidence (DSH Desktop 0.4.0-rc.2)

This directory holds the P2 `foundation-plugin-runtime` evidence collected on
the running DSH Desktop `0.4.0-rc.2` (Windows x64, Node 24.22.3,
Electron 44.11.5). The JSON evidence is sanitized (no absolute paths or raw
host errors); the screenshot is cropped to the main panel area so no sidebar
workspace/session titles or account information remain. Historical P0/rc.1 evidence under
`docs/development/evidence/runtime-probe/` is not modified or reused as rc.2
proof.

| File                                           | Source                                                                            | Contents                                                                                                                                                                                                  |
| ---------------------------------------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [host-check.json](host-check.json)             | `probes/p2-foundation-check` bundle activated through the official plugin manager | Host runtime facts, public service availability, workspace list/register/main directory, junction escape rejection, native Session create, read-only and enclosure verification, passive list/state reads |
| [client-dom-check.json](client-dom-check.json) | DSH Desktop window DOM queried in its Developer Tools console                     | `meta()` style elements, empty React Flow canvas, localized control labels, zoom-in viewport change, disable removal and re-enable restore with a new Host generation                                     |
| [lifecycle-check.json](lifecycle-check.json)   | Official `plugin_manager` actions + DSH Desktop UI observations                   | Linked local bundle install, disable, re-enable, page reload, product uninstall and reinstall; records the failed packed-tarball install attempt and the unexecuted Desktop restart                       |
| [panel-en-dark.png](panel-en-dark.png)         | DSH Desktop window screenshot, cropped to the main panel                          | Foundation self-check panel with runtime facts and evidence-bounded capability report (the empty React Flow canvas, controls and zoom state are recorded in `client-dom-check.json`)                      |

Limits are recorded in each file and in
[P2-FOUNDATION-REPORT.md](../../P2-FOUNDATION-REPORT.md). No Desktop restart was
performed, live locale/theme switching was not exercised, and no prompt, Agent
turn or product workflow node was created.
