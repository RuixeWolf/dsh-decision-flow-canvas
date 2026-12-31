# Agent instructions — dsh-decision-flow-canvas

## Current scope and change control

- This is a private, Windows-first native DSH Desktop `0.4.0-rc.2` Cordis plugin, not a web app or DSH CLI project. P0, P1, P2 foundation, and P2 workflow/board are implemented; P3–P7 are not. Do not restart P0 or implement later phases by default.
- Treat `docs/design/DECISIONS.md` Q-001–Q-023 as user-confirmed product decisions. Use current `openspec/specs/` plus `docs/design/PRD.md`, `docs/design/TECHNICAL-DESIGN.md`, and `docs/development/DEVELOPMENT-PLAN.md` for behavior and phase scope; flag conflicts instead of silently changing decisions or specs.
- Product changes follow OpenSpec: explore → proposal/design/spec/tasks → user review → focused implementation → executed validation → archive only an approved, completed change. Preserve T/FR/AT traceability, test every new invariant/failure path/migration, and record failures, skips, and unrun Desktop/CI checks honestly. Release gates are `docs/development/DEVELOPMENT-PLAN.md` P7 plus `docs/development/ACCEPTANCE-TESTS.md`.
- Use only supported public DSH/Cordis services. Do not patch host source, profiles, private databases, or private IPC. Install/enable bundles through Desktop `plugin_manager`/`set_plugin`, not manual profile edits.
- Work with temporary SQLite/files and isolated Workspaces. Ask before destructive operations on real user files or native Sessions, irreversible data changes, registering/claiming public names, remote pushes, or npm publishing. Never commit credentials, user chats/databases, or real user artifacts.

## Commands

Requires Node `>=24.22.3` (Desktop embeds `24.22.3`; development may use Node 26) and pnpm `12.29.0`. Use pnpm for installs, with the root lockfile frozen:

```powershell
pnpm install --frozen-lockfile
pnpm run build
pnpm run check
pnpm run test:coverage
```

- `build → check → test:coverage` mirrors CI's command order. `check` is `format:check → typecheck → lint → test`; it does not build or check coverage. Build first so artifact tests inspect current `dist/` and `lib/`.
- `pnpm run lint` runs `eslint --fix .` and modifies files; `format` and `format-lint` also write. Use `pnpm exec eslint .` for a non-mutating lint check and `pnpm run format:check` for formatting verification.
- Focus tests with `pnpm exec vitest run tests/unit/edges.test.ts`; add `-t "<test name>"` for one case. Tests default to Node; Client tests opt into jsdom with `// @vitest-environment jsdom`.
- Unit/integration tests need no Desktop or external services and use fakes/temporary data. Real CAP/AT claims require the actual Desktop runtime. Some filesystem/locking cases are platform-dependent; report skips rather than hiding them.
- Coverage gates are 85% statements/functions/lines and 80% branches. Run `pnpm run rehearse:persistence` after a build for the temporary-directory migration/recovery drill. For packaging changes, also inspect `npm pack --dry-run --json` (packing with npm is supported; installing with npm/yarn is not).

## Architecture and generated artifacts

- This is one product package despite `pnpm-workspace.yaml`; it deliberately has no `packages:` entry. `probes/` contains isolated disposable packages outside the root workspace; `probes/runtime` has its own workspace and lockfile. Never absorb probes into the root workspace, dependencies, or published `files`.
- Public entries: `.` → `src/plugin/index.ts` (Host composition root), `./library` → `src/index.ts` (reusable library), `./client` → `src/client/index.ts` (browser Client), with DTO/Typert subpath exports declared in `package.json`.
- Dependency direction is enforced by `tests/unit/architecture.test.ts`: `domain → shared`; `application → domain/shared`; `infrastructure → application/domain/shared`; `plugin` wires infrastructure and approved Host packages; `client` may use only Client/shared/generated Remote code and its browser-safe allowlist. Node builtins and `@deepseek-ai/*` imports have narrow per-layer allowlists—consult the test before adding imports or a new source layer.
- `lib/typert.*` and `dist/` are ignored generated outputs; do not hand-edit them. `typecheck` regenerates Typert first. `build` regenerates `lib/`, rebuilds `dist/`, copies SQL migrations/catalogs, and creates one Client JS bundle. React stays external; styles are embedded in `meta()` and standalone CSS output is forbidden.
- Dependency/manifest/script/CI changes can require deliberate updates to `tests/unit/project-baseline.test.ts`, `tests/integration/plugin/build.test.ts`, the lockfile, and `THIRD-PARTY-NOTICES.md`; these tests pin exact versions and package contents.

## DSH and protocol traps

- Typert `direct` Remote handlers run through a Cordis service proxy. Do not use JavaScript `#private` fields/methods on handler paths: proxy receivers fail brand checks in real Desktop even when ordinary tests pass. Use normal TypeScript `private` helpers and keep `tests/unit/plugin-service-proxy.test.ts` coverage.
- Resolve runtime Host services lazily on first workflow use and retry failed initialization; services may not exist when the plugin constructor runs after a fresh Desktop start.
- Remote boundaries use closed, validated DTOs and namespaced errors. Never expose host objects, database rows, raw exception messages/causes, arbitrary paths, or a generic proxy/HTTP endpoint.
- Keep identifiers English and project documentation readable in Chinese. UI text comes from matching `src/shared/i18n/{zh-CN,en}.json` catalogs; keys and placeholders must stay aligned and user content remains untranslated. Follow `docs/development/DEVELOPER-GUIDE.md` when adding error codes.
- Capability flags are evidence-driven. Fakes, developer Node tests, and historical rc.1 evidence cannot promote an rc.2 capability; record actual Desktop evidence and limitations before changing `src/shared/capability-report.ts`.
- Client CSS must use tokens present in the target host. In particular, primary buttons use `--dsw-alias-state-business-primary` with `--dsw-alias-label-on-color`; `--dsw-alias-label-inverse` is not available in rc.2.

## Confirmed product invariants

Apply these in Host/application/domain guards, not only in React or prompts, when touching the relevant workflow:

- Each node owns one independent native Session and artifact directory. SQLite is authoritative; Markdown/JSON are generated artifacts and native history remains DSH-owned. Never write DSH internal history. Lazy migrations require consistent backups, transactions/journals, validation, and failure recovery.
- `parentNodeId` and `sourceNodeId` are immutable, distinct relations: direct dispatch alone creates a solid edge; copy origin alone creates a dashed edge. Copies retain parent/group/stage, never mutate their source, and never create automatic sibling edges. Both compact copy and consistent native Fork are required, with static safety checks before copying.
- Child dispatch requires a complete, valid handoff. Humans make structured decisions and confirm child creation, inheritance, and release; never auto-select recommendations or allow required blocking decisions to be skipped/deferred. A preferred candidate never blocks another complete candidate from progressing.
- Completed snapshots are immutable. Decisions are audited/editable only before completion; inherited decisions are read-only, and revisions invalidate dependent outputs/gates. Implementation and acceptance modes remain independent.
- File writes require an authorized root and validated paths, including Windows link/junction/ADS/case checks; cwd alone is not a sandbox. Agent-writable output is narrowly scoped; inputs, other nodes, metadata, and snapshots are read-only. Fail closed when isolation cannot be enforced.
- Mutations are durable, idempotent, and revision-checked, with native-idle and DB/filesystem/DSH reconciliation. Persist tool results before continuing; never use an unresolved promise as business state or blindly resend/recreate after an unknown native outcome.
- Archive preserves references. Safe deletion requires no references and separate confirmation for owned files versus native Sessions. Releases use selected completed snapshots plus selected ancestors' actual inheritance lists, separate per-node directories, and no overwrites; preserve prior releases.
