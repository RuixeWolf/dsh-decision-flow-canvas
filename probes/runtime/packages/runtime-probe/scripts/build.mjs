/**
 * Build the disposable runtime probe from source:
 * 1. compile the Host service with TypeScript (standard decorators lowered);
 * 2. generate the strict Typert Host contract and Client Remote contribution
 *    with the official npm-published generator for the target DSH version;
 * 3. bundle the Client plugin into the host module-loader format, keeping only
 *    React external (supplied by the browser module table).
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import {
  WorkspaceTypertGenerator,
  writeWorkspaceArtifacts,
} from '@deepseek-ai/dsh-typert-generator'

const pkgDir = dirname(dirname(fileURLToPath(import.meta.url)))
const workspaceRoot = dirname(dirname(pkgDir))
const libDir = join(pkgDir, 'lib')
const buildDir = join(pkgDir, '.build')
const manifest = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))

rmSync(libDir, { recursive: true, force: true })
rmSync(buildDir, { recursive: true, force: true })
mkdirSync(libDir, { recursive: true })
mkdirSync(buildDir, { recursive: true })

const tsc = join(workspaceRoot, 'node_modules', 'typescript', 'bin', 'tsc')
execFileSync(process.execPath, [tsc, '-p', join(pkgDir, 'tsconfig.json')], { stdio: 'inherit' })
if (!existsSync(join(libDir, 'index.js'))) throw new Error('build: tsc did not emit lib/index.js')

const generator = new WorkspaceTypertGenerator(workspaceRoot)
const artifacts = generator.generateContributors(['host'])
const own = artifacts.filter((artifact) => artifact.package === manifest.name)
if (own.length !== 1) {
  throw new Error(
    `build: expected one host Typert artifact for ${manifest.name}, got ${own.length}`
  )
}
writeWorkspaceArtifacts(workspaceRoot, own)
for (const file of [
  'typert.host.js',
  'typert.host.d.ts',
  'typert.remote-client.js',
  'typert.remote-client.d.ts',
  'typert.remote-client.d.ts.map',
]) {
  if (!existsSync(join(libDir, file))) throw new Error(`build: missing generated ${file}`)
}

const bundlePath = join(buildDir, 'client.bundle.cjs')
await build({
  absWorkingDir: pkgDir,
  entryPoints: [join(pkgDir, 'src', 'client-entry.js')],
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: 'es2022',
  external: ['react'],
  outfile: bundlePath,
  legalComments: 'none',
  logLevel: 'warning',
})
const bundle = readFileSync(bundlePath, 'utf8')
const wrapped = [
  `window.__ModuleLoader__.load({`,
  `  id: ${JSON.stringify(manifest.name)},`,
  `  factory: require => {`,
  `    var module = { exports: {} };`,
  `    var exports = module.exports;`,
  bundle,
  `    return module.exports;`,
  `  },`,
  `});`,
  ``,
].join('\n')
writeFileSync(join(libDir, 'client.js'), wrapped, 'utf8')
rmSync(buildDir, { recursive: true, force: true })

console.log(`built ${manifest.name}@${manifest.version}`)
console.log('  lib/index.js')
for (const file of ['typert.host.js', 'typert.remote-client.js', 'client.js']) {
  console.log(`  lib/${file} (${readFileSync(join(libDir, file)).length} bytes)`)
}
