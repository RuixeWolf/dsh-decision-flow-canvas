# Runtime probe workspace (P0, disposable)

Isolated build workspace for the disposable probe bundle
`@local/dsh-decision-flow-canvas-runtime-probe@3.0.0` targeting DSH Desktop `0.4.0-rc.1` (user-authorized retarget on 2026-12-28; cordis 4.3.0, typert protocol/generator 0.4.0-rc.1).

## Layout

- `packages/runtime-probe/` — the installable bundle: Host service
  (`src/index.ts`, `src/types.ts`), Client entry (`src/client-entry.js`),
  localized metadata (`locale/`), original icon (`icon.svg`), build script
  (`scripts/build.mjs`), contract tests (`test/contract.test.mjs`) and the
  built `lib/` output.
- `packages/typert-protocol/` — the npm-published copy of
  `@deepseek-ai/dsh-typert-protocol@0.4.0-rc.1` (MIT), with `types` exports pointed at its shipped `src` for generator analysis. The official Typert
  generator only recognizes `@Remote`/`TypertRemoteService` symbols when the
  protocol package is a registered workspace package under `packages/`, so
  this self-contained workspace provides that package (with its `types`
  export targets pointing at the copied source for analysis).
- `tsconfig.host.json` — workspace aggregate referenced by the official
  `@deepseek-ai/dsh-typert-generator@0.4.0-rc.1`.

## Build and test

Package manager: pnpm 12.29.0 (pinned via `packageManager`). The workspace uses
`pnpm-workspace.yaml` and `pnpm-lock.yaml`; npm's `package-lock.json` has been
removed.

```sh
pnpm install
pnpm run build
pnpm test
```

`pnpm-workspace.yaml` links the local `packages/typert-protocol` copy into the
probe package (the official Typert generator requires that workspace link)
and allows esbuild's postinstall platform-binary check. To inspect the
publishable contents from `packages/runtime-probe`, run `pnpm pack --dry-run`
or `pnpm pack --dry-run --json`.

`pnpm run build` compiles the Host with TypeScript, generates the strict
`lib/typert.host.*` and `lib/typert.remote-client.*` artifacts with the official
generator, and bundles the Client plugin into `lib/client.js` (React is the
only runtime external supplied by the browser module table).

This workspace is not a product package and is excluded from product `src/`,
the future product package and npm releases.
