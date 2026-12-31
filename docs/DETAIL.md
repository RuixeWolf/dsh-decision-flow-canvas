# Decision Flow Canvas — foundation plugin

This plugin is the installable foundation layer of Decision Flow Canvas for
DeepSeek Harness Desktop `0.4.0-rc.2`.

## What it does

- Registers the read-only `decisionFlow` Host Remote namespace and the
  `decisionFlow.status` query (runtime, evidence-bounded capabilities and
  renderer facts).
- Adds one sidebar entry and a matching main panel with Simplified Chinese and
  English strings and host theme variables.
- Mounts an empty React Flow `13.1.0` compatibility canvas (no nodes, no edges,
  no dragging, no connecting) and delivers the renderer and product styles
  through the Client module `meta()` descriptor.

## What it does not do

- It does not create workflows, workflow nodes, business edges, native
  Sessions, prompts or product databases.
- It does not expose any anonymous HTTP endpoint or generic Remote proxy.
- It does not import host internals or touch host databases.

Full verification notes and limitations live in the repository's
`docs/development/P2-FOUNDATION-REPORT.md` and `README.md`.
