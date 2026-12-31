/**
 * Reproducible product build for the Decision Flow Canvas foundation bundle:
 * 1. generate Host/Client Typert artifacts into `lib/` with the official generator;
 * 2. compile the Host plugin entry and the P1 library entry with TypeScript into a
 *    unique sibling staging directory (same depth as `dist/` so source maps stay valid);
 * 3. copy migrations and message catalogs into the staging directory;
 * 4. bundle the Client module into one CJS file wrapped in
 *    `window.__ModuleLoader__.load({ id, factory, meta })`, with React and the
 *    JSX runtime external (host module table) and React Flow styles delivered
 *    as `meta()` stylesheet text so no orphan CSS file is emitted;
 * 5. publish the validated staging directory as `dist/` only after all checks pass.
 *
 * The workspace lock serializes concurrent build/generate invocations, while
 * staging outputs keep an earlier valid `dist/` intact if a build fails.
 */
import { execFileSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { withWorkspaceLock } from './lib/workspace-lock.mjs'

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const distDir = join(projectRoot, 'dist')
const scratchRoot = join(projectRoot, '.build')
const manifest = JSON.parse(readFileSync(join(projectRoot, 'package.json'), 'utf8'))
const styleKeys = ['node_modules/@xyflow/react/dist/style.css', 'src/client/styles/panel.css']

function run(command, args) {
  execFileSync(command, args, { cwd: projectRoot, stdio: 'inherit' })
}

/**
 * Publishes the validated staging directory as `dist/`, keeping the previous
 * directory until the replacement succeeds and restoring it on failure.
 * @param {string} stagingDist - Complete staged `dist/` directory.
 * @param {string} stagingName - Unique staging directory basename.
 */
function publishDist(stagingDist, stagingName) {
  const previousDist = join(scratchRoot, `${stagingName}-previous`)
  const hadDist = existsSync(distDir)
  if (hadDist) renameSync(distDir, previousDist)
  try {
    renameSync(stagingDist, distDir)
  } catch (error) {
    if (hadDist) renameSync(previousDist, distDir)
    throw error
  }
  if (hadDist) rmSync(previousDist, { recursive: true, force: true })
}

await withWorkspaceLock(projectRoot, async () => {
  mkdirSync(scratchRoot, { recursive: true })
  const stagingDist = mkdtempSync(join(projectRoot, '.dist-'))
  const stagingName = basename(stagingDist)
  const stagingClient = join(stagingDist, 'client')
  mkdirSync(stagingClient, { recursive: true })

  try {
    // 1. Typert host contract + remote client contribution.
    run(process.execPath, [join(projectRoot, 'scripts', 'generate-typert.mjs')])

    // 2. Host plugin + P1 library TypeScript compilation into the staging directory.
    const tsc = join(projectRoot, 'node_modules', 'typescript', 'bin', 'tsc')
    run(process.execPath, [
      tsc,
      '-p',
      join(projectRoot, 'tsconfig.build.json'),
      '--outDir',
      stagingDist,
    ])

    // 3. Runtime resources: SQL migrations and bundled message catalogs.
    run(process.execPath, [join(projectRoot, 'scripts', 'copy-migrations.mjs'), stagingDist])
    const i18nSource = join(projectRoot, 'src', 'shared', 'i18n')
    const i18nTarget = join(stagingDist, 'shared', 'i18n')
    mkdirSync(i18nTarget, { recursive: true })
    for (const file of readdirSync(i18nSource)) {
      if (file.endsWith('.json')) cpSync(join(i18nSource, file), join(i18nTarget, file))
    }

    // 4. Client module bundle.
    const bundled = await build({
      absWorkingDir: projectRoot,
      entryPoints: [join(projectRoot, 'src', 'client', 'index.ts')],
      bundle: true,
      write: false,
      format: 'cjs',
      platform: 'browser',
      target: 'es2022',
      jsx: 'automatic',
      external: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client'],
      define: { 'process.env.NODE_ENV': '"production"' },
      legalComments: 'none',
      logLevel: 'warning',
    })
    if (bundled.outputFiles.length !== 1) {
      throw new Error(
        `build: unexpected Client esbuild outputs: ${bundled.outputFiles.map((file) => file.path).join(', ')}`
      )
    }
    const bundleJs = bundled.outputFiles[0].text

    const styleText = Object.fromEntries(
      styleKeys.map((key) => {
        const file =
          key === 'node_modules/@xyflow/react/dist/style.css'
            ? join(projectRoot, 'node_modules', '@xyflow', 'react', 'dist', 'style.css')
            : join(projectRoot, 'src', 'client', 'styles', 'panel.css')
        if (!existsSync(file)) throw new Error(`build: missing stylesheet source ${key}`)
        return [key, readFileSync(file, 'utf8')]
      })
    )

    const stylesheetLines = styleKeys.map(
      (key) => `      ${JSON.stringify(key)}: { text: () => ${JSON.stringify(styleText[key])} },`
    )

    const wrapped = [
      `window.__ModuleLoader__.load({`,
      `  id: ${JSON.stringify(manifest.name)},`,
      `  factory: require => {`,
      `    var module = { exports: {} };`,
      `    var exports = module.exports;`,
      bundleJs,
      `    return module.exports;`,
      `  },`,
      `  meta: () => ({`,
      `    stylesheets: {`,
      ...stylesheetLines,
      `    },`,
      `  }),`,
      `});`,
      ``,
    ].join('\n')
    writeFileSync(join(stagingClient, 'client.js'), wrapped, 'utf8')

    // 5. Post-build assertions for the declared entries and runtime resources.
    const required = [
      'dist/plugin/index.js',
      'dist/plugin/index.d.ts',
      'dist/index.js',
      'dist/index.d.ts',
      'dist/shared/remote/types.js',
      'dist/shared/remote/types.d.ts',
      'dist/shared/i18n/zh-CN.json',
      'dist/shared/i18n/en.json',
      'dist/infrastructure/db/migrations/global/001_init.sql',
      'dist/client/client.js',
      'lib/typert.host.js',
      'lib/typert.host.d.ts',
      'lib/typert.remote-client.js',
      'lib/typert.remote-client.d.ts',
      'lib/typert.remote-client.d.ts.map',
    ]
    for (const file of required) {
      const path = file.startsWith('dist/')
        ? join(stagingDist, file.slice('dist/'.length))
        : join(projectRoot, file)
      if (!existsSync(path)) throw new Error(`build: missing required output ${file}`)
    }
    const cssFiles = []
    const visit = (directory) => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const full = join(directory, entry.name)
        if (entry.isDirectory()) visit(full)
        else if (entry.name.endsWith('.css')) cssFiles.push(relative(stagingDist, full))
      }
    }
    visit(stagingDist)
    if (cssFiles.length > 0)
      throw new Error(`build: orphan CSS files are not allowed: ${cssFiles.join(', ')}`)

    publishDist(stagingDist, stagingName)

    console.log(`built ${manifest.name}@${manifest.version}`)
    console.log(
      `  dist/plugin/index.js, dist/index.js, dist/client/client.js (${Buffer.byteLength(wrapped, 'utf8')} bytes)`
    )
    console.log(`  lib/typert.host.js, lib/typert.remote-client.js`)
  } finally {
    if (existsSync(stagingDist)) rmSync(stagingDist, { recursive: true, force: true })
  }
})
