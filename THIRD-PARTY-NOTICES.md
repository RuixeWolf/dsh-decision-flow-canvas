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

| Package | Pinned version | License | Purpose |
|---|---|---|---|
| @deepseek-ai/dsh-home-paths | 0.4.0-rc.1 | MIT | Official DSH home-path resolution for the global data root |
| zod | 4.6.6 | MIT | Strict runtime validation for boundary DTOs |

No Cordis, Electron, or native addon packages are runtime dependencies of the
product package. `@deepseek-ai/dsh-home-paths` declares a peer dependency on
Cordis, but its published library imports only Node.js built-ins; this repo
sets `autoInstallPeers: false` so that peer is not installed or imported.

## Development dependencies

| Package | Pinned version | License | Purpose |
|---|---|---|---|
| @eslint/js | 10.0.1 | MIT | ESLint base configuration |
| @types/node | 24.19.5 | MIT | Node.js type declarations (tests/tooling only) |
| @vitest/coverage-v8 | 5.1.2 | MIT | Coverage provider for Vitest |
| eslint | 10.17.0 | MIT | Linting |
| globals | 17.15.1 | MIT | ESLint environment globals |
| typescript | 6.0.3 | Apache-2.0 | Type checking and build |
| typescript-eslint | 8.79.0 | MIT | TypeScript ESLint parser and rules |
| vite | 8.4.6 | MIT | Vitest peer/dev bundler runtime |
| vitest | 5.1.2 | MIT | Unit test runner |

The P0 probe workspace under `probes/runtime/` is not part of the product package
and keeps its own package metadata and lockfile.
