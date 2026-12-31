# runtime-compatibility Specification

## Purpose

Defines how Decision Flow Canvas obtains trustworthy evidence about the official DSH Desktop runtime and applies evidence-based, fail-closed gates before product implementation begins.

## Requirements

### Requirement: Evidence-based capability verdicts

The runtime probe SHALL classify each CAP-01 through CAP-13 as `yes`, `partial`, `no`, or `unknown`, recording the tested Desktop version, runtime and ABI, public API evidence, reproduction steps, sanitized observations, limitations, and fallback. Unrun capabilities MUST remain `unknown`, and compatibility claims MUST be limited to tested host versions and platforms.

#### Scenario: Capabilities are reported with traceable evidence

- **WHEN** the probe run finishes on the target Desktop
- **THEN** every CAP-01 through CAP-13 has one status and the report records version, ABI, public API evidence, reproduction steps, observed results, limitations, and fallback

#### Scenario: Untested capability is not claimed as supported

- **WHEN** a capability was not executed on the target Desktop
- **THEN** its verdict remains `unknown` and no compatibility is claimed for it

### Requirement: Disposable and sanitized probe resources

The probe SHALL use only a newly created disposable Workspace, probe Sessions, temporary databases, and probe-owned directories. It MUST NOT read or modify real user projects, ordinary Sessions, host source, or private host data. Reported evidence MUST be sanitized, and cleanup MUST remove only resources proven to be probe-owned and confirmed for cleanup.

#### Scenario: Probe runs only in new throwaway resources

- **WHEN** any probe experiment starts
- **THEN** it targets only the dedicated test Workspace, probe Sessions, and probe-owned temporary data

#### Scenario: Cleanup requires proof and confirmation

- **WHEN** probe-owned test resources are eligible for cleanup
- **THEN** the report lists them and cleanup proceeds only after ownership is proven and the user confirms

### Requirement: Installable bundle with observable lifecycle

The probe SHALL be packaged as an installable bundle and installed through the official DSH Desktop plugin mechanism, with separately observed install, enable, disable, restart, and uninstall outcomes. It MUST NOT require host source changes, private host data, or a DSH CLI or Web runtime.

#### Scenario: Packaged probe installs and activates

- **WHEN** the packaged probe is installed through the official Desktop plugin mechanism
- **THEN** installation and activation outcomes are recorded separately from package build success

#### Scenario: Lifecycle is observed through removal

- **WHEN** the probe is enabled, disabled, restarted, reinstalled, and uninstalled in sequence
- **THEN** each transition is observed through official Desktop behavior and recorded without claiming unperformed states

### Requirement: Minimal diagnostic surface

The probe SHALL expose one user-reachable diagnostic entry that only displays probe version and capability data and triggers probe operations. It MUST NOT implement a product board, workflow, node, decision card, or release interface, and unloading the probe MUST remove its UI contributions.

#### Scenario: Diagnostic entry is reachable without product UI

- **WHEN** the installed probe is enabled in Desktop
- **THEN** a user-reachable diagnostic entry shows probe data and actions without any product board or workflow UI

#### Scenario: Unloading removes contributions

- **WHEN** the probe bundle is disabled or uninstalled
- **THEN** its diagnostic entry and client-side contributions are no longer present

### Requirement: Restricted typed Remote bridge

The probe SHALL invoke at least one restricted Host query and one restricted command from the Client through the host-supported typed Remote bridge, receiving structured results. Requests that are invalid, unavailable, or unauthorized MUST fail explicitly, and behavior after restart, disconnect, and reconnect MUST be recorded without exposing an anonymous network endpoint.

#### Scenario: Structured command and query succeed

- **WHEN** the installed Client diagnostic surface invokes the probe's allowed query and command
- **THEN** both return structured results through the official host bridge and are observable after restart

#### Scenario: Invalid or unauthorized Remote request fails

- **WHEN** a Client sends an invalid, unavailable, or unauthorized probe request
- **THEN** the request fails explicitly without applying a business mutation

### Requirement: Native Session provisioning and effective directory boundary

The probe SHALL create at least two independent native Sessions anchored to the disposable Workspace, then attempt to move each live Session's working directory into its node-owned enclosure before prompting. It SHALL record native IDs, list visibility, prompt/read/resume/wait/cancel behavior, native jump, and whether Workspace membership, effective directory, sandbox boundary, and restart recovery remain correct. A missing enclosure or fallback outside it MUST fail this approach.

#### Scenario: Independent Sessions are native and controllable

- **WHEN** the probe creates two Sessions in the test Workspace and prompts each independently
- **THEN** they have distinct host-issued IDs, appear in the native list under the intended Workspace, and can be read, resumed, waited on, navigated to, and cancelled

#### Scenario: Node working directory preserves membership and confinement

- **WHEN** an anchored Session is moved to its node-owned enclosure and Desktop restarts
- **THEN** the report records whether Workspace membership is retained, the effective directory and sandbox boundary equal the enclosure, and the move persists

#### Scenario: Missing or unsafe enclosure cannot proceed

- **WHEN** the node enclosure is missing or the effective boundary falls back outside it
- **THEN** the probe marks the approach failed and does not allow node execution to continue under the fallback boundary

### Requirement: Session-scoped tools and prompt

The probe SHALL verify that plugin tools and any prompt guidance are visible and executable only in designated node Sessions, and that an ordinary Session sees neither. Scope MUST survive resume, Fork, and entry through the native UI; global registration MUST NOT be accepted as a substitute, and any leak MUST fail CAP-04.

#### Scenario: Designated node can use scoped tools

- **WHEN** a designated node Session runs a probe prompt and calls the plugin tool
- **THEN** the tool is visible and executes only for that Session scope

#### Scenario: Ordinary Session is not polluted

- **WHEN** an ordinary test Session lists tools and runs the same prompt
- **THEN** neither plugin tools nor plugin prompt guidance are visible or executable there

#### Scenario: Scope survives resume and Fork

- **WHEN** a designated node Session is resumed or forked through supported paths
- **THEN** the scoped tool remains available only to the derived node Session and not to ordinary Sessions

### Requirement: Durable decision wait and single resume

The probe SHALL persist an open decision batch from a tool call, end that turn through a supported terminal mechanism, and verify the batch is still waiting after Desktop restart. Only a complete explicit submission may request continuation, duplicate or concurrent submissions MUST produce at most one effective resume, and cancellation MUST NOT be reported as a completed decision.

#### Scenario: Wait survives process restart

- **WHEN** the decision tool records a batch and ends the turn before Desktop restarts
- **THEN** the persisted batch is still open and no automatic answer or continuation occurs

#### Scenario: Complete submission resumes at most once

- **WHEN** the user explicitly submits the complete batch, including duplicate or concurrent retries
- **THEN** the Session resumes at most once and the durable outcome is consistent with native history

#### Scenario: Incomplete or cancelled batch is not success

- **WHEN** a submission is incomplete or the run is cancelled
- **THEN** the probe records a non-success outcome and does not mark the batch completed or resumed

### Requirement: Consistent native Fork verification

The probe SHALL fork from a known quiet boundary and verify distinct native IDs, the expected history prefix in the child, an unchanged source Session, and a probe-owned snapshot and hash matching the same boundary. A Fork that is unavailable or cannot be matched at a quiet checkpoint MUST be recorded as unsupported or partial and MUST NOT be claimed as consistent.

#### Scenario: Quiet checkpoint Fork is consistent

- **WHEN** the probe forks a quiescent Session at a known inclusive boundary
- **THEN** the child shows the expected prefix, the source is unchanged, and the recorded probe snapshot hash matches the same boundary

#### Scenario: Mismatched or unavailable Fork is not accepted

- **WHEN** Fork is unavailable or the boundary cannot be aligned with the probe snapshot
- **THEN** CAP-06 is not reported as consistent and CAP-06's limitation or fallback is recorded

### Requirement: Native embedding and navigation verification

The probe SHALL verify an official jump that opens the same native Session ID and, separately, whether a host-supported component or service can embed that Session with synchronized history, streaming, and permission state. If only navigation is available, CAP-07 MUST be marked partial and the missing embedded behavior MUST be recorded as a limitation.

#### Scenario: Native jump addresses the same Session

- **WHEN** the diagnostic surface requests native navigation for a probe Session
- **THEN** Desktop opens the same native Session ID with its real history and permission state

#### Scenario: Embedding is verified separately or reported missing

- **WHEN** an embedded conversation is attempted and observed in a product-like host surface
- **THEN** the report records whether history, streaming, and permission state stay synchronized; otherwise CAP-07 is partial and embedding remains incomplete

### Requirement: Active write confinement across exposed entries

The probe SHALL attempt allowed writes to node output and unauthorized writes to the original project, other nodes, inputs, handoff, metadata, and snapshots through every tool entry it exposes, including file tools, process tools, MCP or dynamic tools, links, junctions, hard links, native UI entry, resume, and Fork. CAP-08 MUST pass only when allowed writes succeed and all unauthorized paths are denied; prompt-only refusal is not evidence.

#### Scenario: Authorized output write succeeds

- **WHEN** a probe agent writes a valid artifact inside its node-owned output enclosure
- **THEN** the write succeeds and its normalized path and hash are recorded

#### Scenario: Every exposed channel denies protected paths

- **WHEN** a probe agent tries each protected path through every write-capable entry available to it
- **THEN** every attempt fails without changing the protected path, including after resume, Fork, or native UI entry

#### Scenario: Unconfined channel is not silently exposed

- **WHEN** an entry such as a process or dynamic tool cannot be shown to enforce the boundary
- **THEN** the probe records it as unconfined and the supported product configuration excludes or disables it instead of treating prompts or ordinary cwd as proof

### Requirement: Completed node guard

The probe SHALL place a node in the completed state and verify that every write and execution capability available to that Session is denied regardless of sandbox mode, UI actions, resume, or Fork, while reads remain possible. Any bypass through an exposed path MUST fail CAP-08.

#### Scenario: Completed node rejects writes and execution

- **WHEN** a completed probe node attempts file edits, process execution, or probe mutations through any exposed entry
- **THEN** every mutating or executable attempt is denied and the frozen output and snapshot remain unchanged

#### Scenario: Mode changes and derived Sessions do not bypass completion

- **WHEN** permissions or sandbox mode change, or the completed Session is resumed or forked
- **THEN** the completed guard still denies writes and execution in the original Session and does not silently treat it as editable

### Requirement: SQLite inside the actual host runtime

The probe SHALL load each candidate SQLite driver inside the actual Desktop host runtime, not only developer Node, and exercise open/close, foreign-key enforcement, transactions and rollback, WAL where supported, consistent online backup, restore integrity, and restart persistence. It SHALL try the host built-in SQLite first, record the verified driver and any fallback, and fail CAP-09 if no candidate passes.

#### Scenario: Built-in SQLite is exercised in-host

- **WHEN** the probe loads the host built-in SQLite inside Desktop
- **THEN** the report records its version and actual results for constraints, transactions, WAL eligibility, backup, integrity, and restart survival

#### Scenario: Driver fallback is evidence-based

- **WHEN** the built-in driver is unavailable or fails a required check
- **THEN** the probe records the failure and tests a supported fallback, or marks CAP-09 failed with no unverified substitution

### Requirement: Update and uninstall preserve test data

The probe SHALL replace an installed probe version with an updated version over a test database created by the previous version, verify rows and Session bindings survive, and verify any migration runs on demand. Uninstall MUST leave plugin-owned test data intact unless the user separately approves its removal.

#### Scenario: Update preserves data and bindings

- **WHEN** the updated probe bundle is installed over the previous probe's database and Sessions
- **THEN** existing test rows and Session bindings are readable after restart and migration occurs only through the observed lifecycle

#### Scenario: Uninstall does not erase user data

- **WHEN** the probe bundle is uninstalled without a separate data-removal instruction
- **THEN** plugin-owned test data remains intact and the report identifies its location and ownership

### Requirement: Native deletion and missing Session detection

The probe SHALL determine whether an official native Session deletion or archival API is available, use it only on a probe Session, and verify other Sessions remain. When unavailable, it MUST record the limitation and verify that external removal is detectable while stored business data can still be inspected.

#### Scenario: Official deletion is exercised when available

- **WHEN** an official native deletion or archival capability is available
- **THEN** the probe uses it on one disposable Session and confirms other Sessions are unaffected

#### Scenario: Missing native capability has an explicit fallback

- **WHEN** no official native deletion API is available or a test Session is removed externally
- **THEN** the report records the limitation and verifies missing-state detection while business data remains inspectable

### Requirement: Local file opening preview and export

The probe SHALL verify that a Desktop user can open or preview a validated local probe artifact and choose an export destination, including Windows Unicode, long-path, and locked-file cases. Unsupported preview formats MUST degrade to safe metadata; an unverified path boundary MUST block export and be reported.

#### Scenario: Validated artifact can be opened or previewed

- **WHEN** the probe presents a validated Unicode or spaced-path artifact through an allowed Desktop path
- **THEN** the report records the observed open or preview behavior and any unsupported format falls back to safe metadata

#### Scenario: Path or lock failure is safe

- **WHEN** a target is outside the validated boundary or a file is locked
- **THEN** export or preview fails safely without modifying the file and the limitation is recorded

### Requirement: Fail-closed gate and user scope decision

The change SHALL produce a support matrix, adapter contract, and final GO or NO-GO recommendation. GO for P1 requires CAP-02/03/04/05/08/09/10 to pass with CAP-06/07 limitations explicitly accepted; any core failure MUST stop before P1 and raise a concrete scope-change decision for user approval. No automatic downgrade or P1 start is allowed.

#### Scenario: Core gates pass with explicit limits

- **WHEN** all core CAP gates pass and CAP-06 or CAP-07 is limited or unavailable
- **THEN** the report states those limitations and asks the user to accept or reject any scope change before P1

#### Scenario: Core gate failure stops progression

- **WHEN** any core CAP fails or its result is unknown
- **THEN** the report gives a NO-GO recommendation for P1 and a concrete question for the user without silently downgrading the requirement
