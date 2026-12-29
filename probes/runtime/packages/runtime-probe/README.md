# Runtime probe (P0, disposable)

One-off diagnostic bundle used by the OpenSpec change `runtime-probe` to verify the
running DeepSeek Harness Desktop runtime (`0.3.0-rc.5`, Windows x64).

It contributes:

- a Host service `runtimeProbe` with two strict Remote methods: a read-only
  `report` query and an idempotent `marker` command keyed by `requestId`;
- a Client diagnostic page reachable from the sidebar "Runtime probe" entry,
  showing the probe version and host/runtime facts and triggering `marker`.

State is stored only under `$DSH_HOME/probes/runtime-probe/` and is probe-owned.
The bundle is test-only: it does not implement product workflow, board, decision
or release features, and it is excluded from the future product package.
