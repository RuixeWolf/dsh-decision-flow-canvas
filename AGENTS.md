# Agent instructions — dsh-decision-flow-canvas

## Mission and source of truth

Implement Decision Flow Canvas, an original MIT-licensed native DeepSeek Harness Desktop plugin for a visual decision-and-implementation Session workflow. The user works on Windows 11 with Node.js 26 and official DSH Desktop, no DSH CLI/Web. UI supports Simplified Chinese and English; design cross-platform.

Read all design documents before coding: README.md, docs/design/PRD.md, docs/design/TECHNICAL-DESIGN.md, docs/development/RUNTIME-COMPATIBILITY.md, docs/development/DEVELOPMENT-PLAN.md, docs/development/ACCEPTANCE-TESTS.md, docs/design/DECISIONS.md, docs/guides/OPENSPEC-GUIDE.md, docs/REFERENCES.md (all paths are relative to the project root). DECISIONS Q-001..023 are user-confirmed. Do not silently change them. Follow current accepted OpenSpec specs; if specs conflict with confirmed decisions, flag and get the user's decision. Unconfirmed implementation defaults may be proposed with rationale.

## Working process

1. Start with P0 runtime probe in actual Desktop, not full product code. Verify installed host version, embedded runtime/ABI, public API and plugin bundle installation. Create docs/development/RUNTIME-REPORT.md. Use officially supported means; no DSH CLI requirement, no patching host/private database/IPC.
2. For each milestone/change: explore → proposal/design/spec/tasks → user review → implement small coherent changes → run validation/tests → report results and archive approved completed change. Keep T/FR/AT traceability. Do not implement later stages by default.
3. If a confirmed capability is unavailable, report exact evidence and fallback; do not pretend success. Safety/consistency blockers stop implementation. Do not mark a test done without actually running it.
4. Prefer a clean TypeScript implementation with strict types, dependency injection, pure domain functions, adapter and file/DB boundaries. Use established libraries where host-compatible; verify dependency version, shared runtime, licensing, output bundle. Follow existing repo conventions after P0.
5. No destructive command on real user projects. Ask before publishing, deleting user files/native Sessions, or irreversible database changes. Do not register or claim names without confirmation. Never include tokens, API keys, user chats, DBs or artifacts in commits or npm tarball.
6. Work in the repository and isolated test Workspace with temporary data. Keep AGENTS and docs current. No automatic remote pushes/npm publish; present steps and change summary first.

## Product invariants (must enforce server-side)

- Each node has one independent native Session and artifact directory. Use supported host service; do not write DSH internal history.
- parentNodeId and sourceNodeId are immutable distinct relations. Only direct dispatch draws solid edge (parent exists, source absent); only copy origin draws dashed edge. Copy retains parent, group and stage. No automatic edges among siblings.
- Both compact copy and consistent native Fork required; static safe check before copy, child only from complete valid handoff. Never mutate source.
- Human decides structured choices/custom answer/note; required blocking decisions cannot skip/defer. Do not auto-select recommendation. Decisions are editable until complete with audit; inherited decisions read-only; modification invalidates outputs/gates.
- Implementation and acceptance modes independently manual/auto; all guard checks required. Complete snapshots immutable; guard native write paths, don't rely on UI or prompt.
- User confirms child, inheritance selection and final release. Preferred group designation never blocks another complete candidate from progressing.
- Authoritative SQLite + generated Markdown/JSON + native history in DSH. Lazy migrations with consistent backup, transaction/journal, validation and failure handling.
- File operations use authorized root, validated paths, safe handling for Windows links/junction/ADS/case; cwd alone not sandbox. Inputs/other nodes/metadata/snapshots never writable to Agent. If enforcement unavailable, fail closed.
- Use durable idempotent operations, optimistic revision, native idle, reconciliation across DB/FS/DSH. Unknown native outcome: don't blindly resend/recreate. Tool result must persist before continuing, no long-lived unresolved promise as business state.
- Archive preserves references; safe delete only with no references and separated confirmation of owned files/native Session. Release uses selected final completed snapshots and selected ancestors' actual inheritance list, per-node directory, no overwrites, prior releases preserved.

## Test and release conventions

Add tests for every new invariant, failure path and migration. Use temporary SQLite/files; host fake for unit/integration and real Desktop for CAP/AT. Verify actual runtime, not just developer Node. Use project scripts for typecheck, lint, tests/build; add them in P1 as verified. Document all executed checks, failures and untested cases. English identifiers, zh-CN/en UI copied from message catalogs; user content remains original. Keep documentation readable in Chinese. Release gates: docs/development/DEVELOPMENT-PLAN.md P7 and ACCEPTANCE-TESTS.md.
