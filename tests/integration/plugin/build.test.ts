import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'

const PROJECT_ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const manifest = JSON.parse(readFileSync(join(PROJECT_ROOT, 'package.json'), 'utf8')) as {
  name: string
  version: string
  files: string[]
  exports: Record<string, string | { types?: string; default?: string }>
}

function newestMtime(target: string): number {
  const stat = statSync(target)
  if (!stat.isDirectory()) return stat.mtimeMs
  let newest = stat.mtimeMs
  for (const entry of readdirSync(target, { withFileTypes: true })) {
    newest = Math.max(newest, newestMtime(join(target, entry.name)))
  }
  return newest
}

function ensureBuild(): void {
  const outputs = [
    'dist/client/client.js',
    'dist/plugin/index.js',
    'dist/index.js',
    'lib/typert.host.js',
    'lib/typert.remote-client.js',
    'dist/shared/remote/types.js',
  ]
  const sources = [
    'src',
    'package.json',
    'tsconfig.json',
    'tsconfig.build.json',
    'scripts/build.mjs',
    'scripts/generate-typert.mjs',
  ]
  const newestSource = Math.max(...sources.map((source) => newestMtime(join(PROJECT_ROOT, source))))
  const stale = outputs.some((file) => {
    const path = join(PROJECT_ROOT, file)
    return !existsSync(path) || statSync(path).mtimeMs < newestSource
  })
  if (stale) {
    execFileSync(process.execPath, [join(PROJECT_ROOT, 'scripts', 'build.mjs')], {
      cwd: PROJECT_ROOT,
      stdio: 'pipe',
    })
  }
}

function collectFiles(directory: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name)
    if (entry.isDirectory()) files.push(...collectFiles(full))
    else files.push(full)
  }
  return files
}

function runTypertGenerator(): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [join(PROJECT_ROOT, 'scripts', 'generate-typert.mjs'), '--quiet'],
      { cwd: PROJECT_ROOT, stdio: ['ignore', 'ignore', 'pipe'] }
    )
    let stderr = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk
    })
    child.on('error', reject)
    child.on('close', (code) => resolve({ code, stderr }))
  })
}

beforeAll(() => {
  ensureBuild()
}, 240_000)

describe('reproducible rc.2 plugin build', () => {
  it('emits every declared export target plus generated Typert host/remote artifacts', () => {
    for (const [subpath, target] of Object.entries(manifest.exports)) {
      if (subpath.includes('*')) continue
      if (typeof target === 'string') {
        expect(existsSync(join(PROJECT_ROOT, target)), `${subpath} -> ${target}`).toBe(true)
      } else {
        expect(target.default, subpath).toBeDefined()
        expect(existsSync(join(PROJECT_ROOT, target.default ?? '')), `${subpath} default`).toBe(
          true
        )
        if (target.types !== undefined) {
          expect(existsSync(join(PROJECT_ROOT, target.types)), `${subpath} types`).toBe(true)
        }
      }
    }
    expect(existsSync(join(PROJECT_ROOT, 'lib/typert.remote-client.d.ts.map'))).toBe(true)
    expect(existsSync(join(PROJECT_ROOT, 'dist/shared/i18n/zh-CN.json'))).toBe(true)
    expect(existsSync(join(PROJECT_ROOT, 'dist/shared/i18n/en.json'))).toBe(true)
    expect(
      existsSync(join(PROJECT_ROOT, 'dist/infrastructure/db/migrations/global/001_init.sql'))
    ).toBe(true)
    expect(
      existsSync(join(PROJECT_ROOT, 'dist/infrastructure/db/migrations/workflow/001_core.sql'))
    ).toBe(true)
    expect(
      existsSync(join(PROJECT_ROOT, 'dist/infrastructure/db/migrations/workflow/002_integrity.sql'))
    ).toBe(true)
    expect(existsSync(join(PROJECT_ROOT, 'dist/shared/remote/types.js'))).toBe(true)
    expect(existsSync(join(PROJECT_ROOT, 'dist/shared/remote/types.d.ts'))).toBe(true)
    for (const file of manifest.files) {
      expect(existsSync(join(PROJECT_ROOT, file)), `files: ${file}`).toBe(true)
    }
  })

  it('exposes the Host Cordis entry and keeps the P1 library entry on ./library', async () => {
    // The compiled Host entry imports the official Typert protocol, whose own
    // HarnessError peer resolves from the DSH installation at runtime; the
    // test therefore verifies its emitted shape statically instead of
    // importing the protocol into a plain developer Node process.
    const pluginSource = readFileSync(join(PROJECT_ROOT, 'dist/plugin/index.js'), 'utf8')
    expect(pluginSource).toContain('class DecisionFlowService')
    expect(pluginSource).toContain('export default DecisionFlowService')
    expect(pluginSource).toContain("super(ctx, 'decisionFlow')")
    expect(pluginSource).toContain('__esDecorate')
    const pluginDeclaration = readFileSync(join(PROJECT_ROOT, 'dist/plugin/index.d.ts'), 'utf8')
    expect(pluginDeclaration).toContain('export default class DecisionFlowService')
    expect(pluginDeclaration).toContain(
      'status(request: FoundationStatusRequest): Promise<FoundationStatus>'
    )
    const library = await import(pathToFileURL(join(PROJECT_ROOT, 'dist/index.js')).href)
    expect(typeof library.createCapabilityReport).toBe('function')
    expect(typeof library.createP0CapabilityReport).toBe('function')
    expect(typeof library.validateFoundationStatusRequest).toBe('function')
    expect(typeof library.createFoundationHostAdapter).toBeDefined()
    expect(library.createCapabilityReport().hostVersion).toBe('0.4.0-rc.2')
    expect(library.createP0CapabilityReport().hostVersion).toBe('0.4.0-rc.1')
    const hostContract = readFileSync(join(PROJECT_ROOT, 'lib/typert.host.js'), 'utf8')
    expect(hostContract).toContain('decisionFlow/status')
    expect(hostContract).toContain('@deepseek-ai/dsh-typert-protocol/remote-info')
    const remoteDeclaration = readFileSync(
      join(PROJECT_ROOT, 'lib/typert.remote-client.d.ts'),
      'utf8'
    )
    expect(remoteDeclaration).toContain('export declare const TYPERT_REMOTE')
    expect(remoteDeclaration).toContain('status: (request: FoundationStatusRequest)')
    expect(remoteDeclaration).toContain("from 'dsh-decision-flow-canvas/library'")
    expect(remoteDeclaration).toContain("from '@deepseek-ai/dsh-typert-protocol'")
    const remoteSource = readFileSync(join(PROJECT_ROOT, 'lib/typert.remote-client.js'), 'utf8')
    expect(remoteSource).toContain('decisionFlow/status')
    expect(remoteSource).toContain('strictCodec')
  })

  it('serializes concurrent Typert generation without sharing staging directories', async () => {
    const [first, second] = await Promise.all([runTypertGenerator(), runTypertGenerator()])
    expect(first.code, first.stderr).toBe(0)
    expect(second.code, second.stderr).toBe(0)
    const stagingLeftovers = readdirSync(PROJECT_ROOT).filter((name) =>
      name.startsWith('.typert-work-')
    )
    expect(stagingLeftovers).toEqual([])
    for (const file of [
      'lib/typert.host.js',
      'lib/typert.host.d.ts',
      'lib/typert.remote-client.js',
      'lib/typert.remote-client.d.ts',
      'lib/typert.remote-client.d.ts.map',
    ]) {
      expect(existsSync(join(PROJECT_ROOT, file)), file).toBe(true)
    }
  }, 30_000)

  it('wraps the Client into one module-loader CJS artifact with external React and meta() styles', () => {
    const clientPath = join(PROJECT_ROOT, 'dist/client/client.js')
    const client = readFileSync(clientPath, 'utf8')
    expect(client.startsWith('window.__ModuleLoader__.load({')).toBe(true)
    expect(client).toContain(`id: ${JSON.stringify(manifest.name)},`)
    expect(client).toContain('factory: require => {')
    expect(client).toContain('meta: () => ({')
    expect(client).toContain('stylesheets: {')
    // Both stylesheets are embedded as text in meta() and reference the plugin id.
    expect(client).toContain('"node_modules/@xyflow/react/dist/style.css": { text: () =>')
    expect(client).toContain('"src/client/styles/panel.css": { text: () =>')
    expect(client).toContain('.dfc-panel')
    expect(client).toContain('.react-flow__controls-button')
    expect(client).toContain('react-flow__viewport')
    // No orphan CSS files are emitted anywhere in dist/.
    const cssFiles = collectFiles(join(PROJECT_ROOT, 'dist')).filter((file) =>
      file.endsWith('.css')
    )
    expect(cssFiles).toEqual([])

    // React, React DOM and the JSX runtime resolve only from the host module table.
    const required = new Set<string>()
    for (const match of client.matchAll(/\brequire\(\s*["']([^"']+)["']\s*\)/g)) {
      if (match[1] !== undefined) required.add(match[1])
    }
    expect([...required].sort()).toEqual(['react', 'react-dom', 'react/jsx-runtime'])
    for (const specifier of required) {
      expect(['react', 'react-dom', 'react/jsx-runtime', 'react-dom/client']).toContain(specifier)
    }
    // No duplicate React implementation is bundled (react-compiler-runtime only reads host React).
    expect(client).not.toContain('react.production')
    expect(client).not.toContain('react.development')
    expect(client).not.toContain('Minified React error')
    expect(client).not.toContain('__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED =')
    // React Flow and its runtime dependencies are bundled into the single artifact.
    expect(client).toContain('@xyflow/react')
    expect(client.length).toBeGreaterThan(400_000)
    // The bundle exposes the Cordis Client plugin entry with its explicit inject declaration.
    expect(client).toMatch(
      /\["theme",\s*"slots",\s*"locale",\s*"remote",\s*"sessions",\s*"uiWorkspace"\]/
    )
    expect(client).toContain('applyFoundationClient')
  })

  it('lists every bundled third-party Client package with its exact version in THIRD-PARTY-NOTICES.md', () => {
    const notices = readFileSync(join(PROJECT_ROOT, 'THIRD-PARTY-NOTICES.md'), 'utf8')
    const lockfile = readFileSync(join(PROJECT_ROOT, 'pnpm-lock.yaml'), 'utf8')
    const bundled: Readonly<Record<string, string>> = {
      '@xyflow/react': '13.1.0',
      '@xyflow/system': '1.0.2',
      classcat: '5.0.5',
      'react-compiler-runtime': '1.0.0',
      zustand: '5.1.1',
      'd3-color': '3.1.1',
      'd3-dispatch': '3.0.2',
      'd3-drag': '3.0.1',
      'd3-ease': '3.0.2',
      'd3-interpolate': '3.0.2',
      'd3-selection': '3.0.1',
      'd3-timer': '3.0.2',
      'd3-transition': '3.0.2',
      'd3-zoom': '3.0.1',
      zod: '4.6.6',
      '@deepseek-ai/dsh-typert-protocol': '0.4.0-rc.2',
    }
    // Parse Markdown table rows so Prettier's column padding does not matter.
    const noticeRows = notices.split(/\r?\n/).map((line) =>
      line
        .split('|')
        .slice(1, -1)
        .map((cell) => cell.trim())
    )
    for (const [name, version] of Object.entries(bundled)) {
      expect(
        noticeRows.some((cells) => cells.includes(name) && cells.includes(version)),
        `${name}@${version}`
      ).toBe(true)
      expect(lockfile, name).toContain(`${name}@${version}`)
    }
    // React itself is never listed as bundled: it comes from the host module table.
    expect(notices).toMatch(/React, React DOM and\s+the JSX runtime stay external/)
  })
})
