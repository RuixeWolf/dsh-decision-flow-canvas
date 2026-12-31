# Third-Party Notices

Decision Flow Canvas is released under the MIT License (see [LICENSE](LICENSE)).
The product runtime bundles or depends on the following third-party packages.
Development-only packages are listed separately and are not shipped in the
product runtime artifact.

This list is reviewed whenever dependencies change (see
[docs/development/DEVELOPER-GUIDE.md](docs/development/DEVELOPER-GUIDE.md)).
Full license texts are available from each package's distribution in
`node_modules/<package>/LICENSE` after `pnpm install --frozen-lockfile`.

## Runtime dependencies

| Package                          | Pinned version | License | Purpose                                                                           |
| -------------------------------- | -------------- | ------- | --------------------------------------------------------------------------------- |
| @deepseek-ai/cordis              | 4.3.0          | MIT     | Host/Client Cordis context, service and lifecycle runtime (provided by DSH)       |
| @deepseek-ai/dsh-home-paths      | 0.4.0-rc.2     | MIT     | Official DSH home-path resolution for the global data root (library entry)        |
| @deepseek-ai/dsh-typert-protocol | 0.4.0-rc.2     | MIT     | Official Typert Remote protocol (`@Remote`, `TypertRemoteService`, `RemoteError`) |
| zod                              | 4.6.6          | MIT     | Strict runtime validation for boundary DTOs and generated Typert codecs           |

`@deepseek-ai/cordis` is a runtime dependency because the Host entry and the
generated Remote contract import it; DSH Desktop 0.4.0-rc.2 resolves the same
Cordis 4.3.x line. `@deepseek-ai/dsh-home-paths` keeps its peer dependency on
Cordis unmet by pnpm (`autoInstallPeers: false`); Cordis is declared explicitly
instead of being auto-installed as a peer.

## Client module bundle (built into `dist/client/client.js`)

The Client module artifact bundles the following packages (React, React DOM and
the JSX runtime stay external and come from the host module table):

| Package                          | Pinned version | License      | Purpose                                                                                       |
| -------------------------------- | -------------- | ------------ | --------------------------------------------------------------------------------------------- |
| @xyflow/react                    | 13.1.0         | MIT          | Pinned React Flow graph renderer for the empty compatibility canvas                           |
| @xyflow/system                   | 1.0.2          | MIT          | React Flow core (transitive dependency of @xyflow/react)                                      |
| classcat                         | 5.0.5          | MIT          | Class-name helper (transitive dependency of @xyflow/react)                                    |
| react-compiler-runtime           | 1.0.0          | MIT          | React Compiler runtime helper (transitive dependency of @xyflow/react)                        |
| zustand                          | 5.1.1          | MIT          | State store used by React Flow (transitive dependency of @xyflow/react)                       |
| d3-color                         | 3.1.1          | ISC          | Color utilities (transitive dependency of @xyflow/system / d3-interpolate)                    |
| d3-dispatch                      | 3.0.2          | ISC          | Event dispatch helper (transitive dependency of @xyflow/system / d3-drag/d3-zoom)             |
| d3-drag                          | 3.0.1          | ISC          | Drag behavior used by React Flow viewport/node interaction helpers                            |
| d3-ease                          | 3.0.2          | BSD-3-Clause | Easing functions (transitive dependency of d3-transition / d3-zoom)                           |
| d3-interpolate                   | 3.0.2          | ISC          | Interpolation helpers (transitive dependency of d3-transition / d3-zoom)                      |
| d3-selection                     | 3.0.1          | ISC          | Selection helpers (transitive dependency of d3-drag / d3-transition / d3-zoom)                |
| d3-timer                         | 3.0.2          | ISC          | Timer helpers (transitive dependency of d3-transition / d3-zoom)                              |
| d3-transition                    | 3.0.2          | ISC          | Transition helpers (transitive dependency of @xyflow/system / d3-zoom)                        |
| d3-zoom                          | 3.0.1          | ISC          | Zoom and pan behavior used by the React Flow viewport controls                                |
| zod                              | 4.6.6          | MIT          | Runtime validation for the generated Remote contract codecs (also a runtime dependency above) |
| @deepseek-ai/dsh-typert-protocol | 0.4.0-rc.2     | MIT          | Generated Remote metadata runtime (`createTypertRemoteInfo`; also a runtime dependency above) |

## Development dependencies

| Package                             | Pinned version | License    | Purpose                                                                                                                |
| ----------------------------------- | -------------- | ---------- | ---------------------------------------------------------------------------------------------------------------------- |
| @deepseek-ai/dsh-error              | 0.4.0-rc.2     | MIT        | Official HarnessError base class peer of the Typert protocol (dev/test resolution; the host provides the runtime copy) |
| @deepseek-ai/dsh-typert-generator   | 0.4.0-rc.2     | MIT        | Official build-time generator of the Host/Client Typert contract                                                       |
| @eslint/js                          | 10.0.1         | MIT        | ESLint base configuration                                                                                              |
| @ianvs/prettier-plugin-sort-imports | 4.7.1          | Apache-2.0 | Prettier import ordering plugin (development formatting only)                                                          |
| @types/node                         | 24.19.5        | MIT        | Node.js type declarations (tests/tooling only)                                                                         |
| @types/react                        | 19.3.4         | MIT        | React type declarations                                                                                                |
| @types/react-dom                    | 19.3.0         | MIT        | React DOM type declarations                                                                                            |
| @vitest/coverage-v8                 | 5.1.2          | MIT        | Coverage provider for Vitest                                                                                           |
| esbuild                             | 0.28.2         | MIT        | Client module single-file CJS bundler                                                                                  |
| eslint                              | 10.17.0        | MIT        | Linting                                                                                                                |
| globals                             | 17.15.1        | MIT        | ESLint environment globals                                                                                             |
| jsdom                               | 31.3.0         | MIT        | DOM environment for Client component tests                                                                             |
| prettier                            | 3.10.3         | MIT        | Code formatting (development/tooling only)                                                                             |
| prettier-plugin-tailwindcss         | 0.8.1          | MIT        | Tailwind CSS class sorting for Prettier (development/tooling only)                                                     |
| react                               | 19.3.1         | MIT        | Development/test React (runtime copy supplied by host module table)                                                    |
| react-dom                           | 19.3.1         | MIT        | Development/test React DOM (runtime copy supplied by host module table)                                                |
| typescript                          | 6.0.3          | Apache-2.0 | Type checking and Host/library build                                                                                   |
| typescript-eslint                   | 8.79.0         | MIT        | TypeScript ESLint parser and rules                                                                                     |
| vite                                | 8.4.6          | MIT        | Vitest peer/dev bundler runtime                                                                                        |
| vitest                              | 5.1.2          | MIT        | Unit test runner                                                                                                       |

## Probe and verification workspaces

The P0 probe workspace under `probes/runtime/` and the disposable P2 Host check
bundle under `probes/p2-foundation-check/` are not part of the product package
and keep their own package metadata and lockfiles where applicable. They are
excluded from the product `files` whitelist and from `npm pack`.

## Historical P1 notice

No Cordis, Electron, or native addon packages were runtime dependencies of the
P1 library package; the P1 library entry (`./library`) still imports only
`@deepseek-ai/dsh-home-paths` and `zod` from this list. The root bundle adds
Cordis and the Typert protocol as runtime dependencies for the Host entry.
