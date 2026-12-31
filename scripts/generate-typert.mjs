/**
 * Generate the strict Typert Host contract and Client Remote contribution
 * with the official `@deepseek-ai/dsh-typert-generator` for DSH 0.4.0-rc.2.
 *
 * The generator discovers workspace packages only below `<root>/packages`, so
 * this script stages the product package (manifest, tsconfig and `src/`) into
 * a unique temporary workspace, runs generation there, copies `lib/typert.*`
 * back into the product package and removes the staging directory. Unique
 * per-run directories keep concurrent build/typecheck invocations isolated,
 * while the workspace lock serializes writes back into `lib/`.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  WorkspaceTypertGenerator,
  writeWorkspaceArtifacts,
} from '@deepseek-ai/dsh-typert-generator'
import { withWorkspaceLock } from './lib/workspace-lock.mjs'

const quiet = process.argv.includes('--quiet')
const keep = process.argv.includes('--keep')
const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const packageName = 'dsh-decision-flow-canvas'
const manifest = JSON.parse(readFileSync(join(projectRoot, 'package.json'), 'utf8'))

function log(message) {
  if (!quiet) console.log(message)
}

await withWorkspaceLock(projectRoot, async () => {
  const stageRoot = mkdtempSync(join(projectRoot, '.typert-work-'))
  const stagePackage = join(stageRoot, 'packages', packageName)
  try {
    mkdirSync(stagePackage, { recursive: true })
    cpSync(join(projectRoot, 'src'), join(stagePackage, 'src'), { recursive: true })

    // The official generator recognizes Remote decorators only when the
    // `@deepseek-ai/dsh-typert-protocol` declarations belong to a workspace
    // package registration. Stage the installed protocol package (source +
    // manifest + project config) into the temporary workspace and link its
    // dependencies without touching the product tree; the staging directory is
    // removed before this script returns.
    const protocolSource = dirname(
      fileURLToPath(import.meta.resolve('@deepseek-ai/dsh-typert-protocol/package.json'))
    )
    const protocolStage = join(stageRoot, 'packages', 'typert-protocol')
    mkdirSync(protocolStage, { recursive: true })
    cpSync(join(protocolSource, 'src'), join(protocolStage, 'src'), { recursive: true })
    // Point the staged protocol's type exports at its source (the workspace-link
    // form P0 verified) so Remote decorator symbols resolve to a registered
    // workspace package instead of the published declaration files.
    const protocolManifest = JSON.parse(readFileSync(join(protocolSource, 'package.json'), 'utf8'))
    protocolManifest.types = './src/index.ts'
    protocolManifest.exports = {
      '.': { types: './src/index.ts', default: './lib/index.js' },
      './types': { types: './src/types.ts', default: './lib/types/types.js' },
      './remote-info': { types: './src/remote-info.ts', default: './lib/types/remote-info.js' },
      './src/*': './src/*',
      './package.json': './package.json',
    }
    writeFileSync(
      join(protocolStage, 'package.json'),
      `${JSON.stringify(protocolManifest, null, 2)}\n`,
      'utf8'
    )
    writeFileSync(
      join(protocolStage, 'tsconfig.json'),
      `${JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2022',
            lib: ['ESNext', 'DOM'],
            module: 'NodeNext',
            moduleResolution: 'NodeNext',
            strict: true,
            skipLibCheck: true,
            declaration: true,
            outDir: './lib',
            rootDir: './src',
            rewriteRelativeImportExtensions: true,
            sourceMap: true,
          },
          include: ['src/**/*.ts'],
        },
        null,
        2
      )}\n`,
      'utf8'
    )
    const protocolRequire = createRequire(join(protocolSource, 'package.json'))
    const pnpmStore = join(projectRoot, 'node_modules', '.pnpm')
    function storePackage(packageName) {
      const directories = readdirSync(pnpmStore, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .filter((name) =>
          name.startsWith(`@deepseek-ai+${packageName.slice('@deepseek-ai/'.length)}@`)
        )
        .sort()
      for (const directory of directories) {
        const candidate = join(
          pnpmStore,
          directory,
          'node_modules',
          '@deepseek-ai',
          packageName.slice('@deepseek-ai/'.length)
        )
        if (existsSync(join(candidate, 'package.json'))) return candidate
      }
      return undefined
    }
    for (const dependency of [
      '@deepseek-ai/dsh-brand',
      '@deepseek-ai/dsh-util-values',
      '@deepseek-ai/dsh-error',
      '@deepseek-ai/cordis',
      'zod',
    ]) {
      let resolved
      try {
        resolved = dirname(protocolRequire.resolve(`${dependency}/package.json`))
      } catch {
        if (dependency.startsWith('@deepseek-ai/')) resolved = storePackage(dependency)
        else resolved = join(projectRoot, 'node_modules', dependency)
      }
      if (resolved === undefined || !existsSync(resolved)) {
        log(`typert: dependency ${dependency} is not resolvable for the staged protocol project`)
        continue
      }
      const link = join(protocolStage, 'node_modules', dependency)
      mkdirSync(dirname(link), { recursive: true })
      symlinkSync(resolved, link, 'junction')
    }
    // Link the staged protocol into the staged workspace root (the equivalent of
    // pnpm's workspace linking used by P0), so imports from the product package
    // resolve to the registered staged declarations rather than the npm copy.
    const workspaceProtocolLink = join(
      stageRoot,
      'node_modules',
      '@deepseek-ai',
      'dsh-typert-protocol'
    )
    mkdirSync(dirname(workspaceProtocolLink), { recursive: true })
    symlinkSync(protocolStage, workspaceProtocolLink, 'junction')

    // Analysis-only manifest: exports map to `lib/` so the generator resolves the
    // package's public entry sources from `src/`. Generated files stay `lib/typert.*`.
    const stagedManifest = {
      ...manifest,
      exports: {
        '.': { types: './lib/plugin/index.d.ts', default: './lib/plugin/index.js' },
        './library': { types: './lib/index.d.ts', default: './lib/index.js' },
        './client': './lib/client/index.js',
        './types': {
          types: './lib/shared/remote/types.d.ts',
          default: './lib/shared/remote/types.js',
        },
        './typert': manifest.exports['./typert'],
        './remote': manifest.exports['./remote'],
        './locale/*.json': manifest.exports['./locale/*.json'],
        './icon': manifest.exports['./icon'],
        './package.json': './package.json',
      },
      files: [
        'lib/typert.host.js',
        'lib/typert.host.d.ts',
        'lib/typert.remote-client.js',
        'lib/typert.remote-client.d.ts',
        'lib/typert.remote-client.d.ts.map',
        ...(Array.isArray(manifest.files) ? manifest.files : []),
      ],
    }
    writeFileSync(
      join(stagePackage, 'package.json'),
      `${JSON.stringify(stagedManifest, null, 2)}\n`,
      'utf8'
    )
    writeFileSync(
      join(stagePackage, 'tsconfig.json'),
      `${JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2023',
            lib: ['ES2023'],
            types: ['node'],
            module: 'NodeNext',
            moduleResolution: 'NodeNext',
            strict: true,
            noUncheckedIndexedAccess: true,
            exactOptionalPropertyTypes: true,
            useDefineForClassFields: true,
            experimentalDecorators: false,
            rewriteRelativeImportExtensions: true,
            skipLibCheck: true,
            noEmit: true,
          },
          include: ['src/**/*.ts'],
          exclude: ['src/client/**'],
        },
        null,
        2
      )}\n`,
      'utf8'
    )
    writeFileSync(
      join(stageRoot, 'tsconfig.host.json'),
      `${JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2023',
            lib: ['ESNext'],
            types: ['node'],
            module: 'NodeNext',
            moduleResolution: 'NodeNext',
            strict: true,
            skipLibCheck: true,
            noEmit: true,
          },
          references: [
            { path: './packages/typert-protocol' },
            { path: `./packages/${packageName}` },
          ],
        },
        null,
        2
      )}\n`,
      'utf8'
    )

    log(
      `typert: generating Host contract for ${manifest.name}@${manifest.version} in staged workspace`
    )
    const generator = new WorkspaceTypertGenerator(stageRoot)
    const artifacts = generator.generateContributors(['host'])
    const own = artifacts.filter((artifact) => artifact.package === manifest.name)
    if (own.length !== 1) {
      throw new Error(
        `typert: expected exactly one Host artifact for ${manifest.name}, got ${own.length}`
      )
    }
    writeWorkspaceArtifacts(stageRoot, own)

    const emitted = [
      'typert.host.js',
      'typert.host.d.ts',
      'typert.remote-client.js',
      'typert.remote-client.d.ts',
      'typert.remote-client.d.ts.map',
    ]
    const stageLib = join(stagePackage, 'lib')
    for (const file of emitted) {
      if (!existsSync(join(stageLib, file)))
        throw new Error(`typert: generator did not emit ${file}`)
    }
    const builtLib = mkdtempSync(join(projectRoot, '.build', 'lib-'))
    try {
      for (const file of emitted) {
        cpSync(join(stageLib, file), join(builtLib, file))
      }
      const targetLib = join(projectRoot, 'lib')
      const previousLib = join(projectRoot, '.build', `lib-previous-${process.pid}`)
      rmSync(previousLib, { recursive: true, force: true })
      const hadLib = existsSync(targetLib)
      if (hadLib) renameSync(targetLib, previousLib)
      try {
        renameSync(builtLib, targetLib)
      } catch (error) {
        if (hadLib) renameSync(previousLib, targetLib)
        throw error
      }
      if (hadLib) rmSync(previousLib, { recursive: true, force: true })
      log(`typert: wrote ${emitted.map((file) => `lib/${file}`).join(', ')}`)
    } finally {
      if (existsSync(builtLib)) rmSync(builtLib, { recursive: true, force: true })
    }
  } finally {
    if (keep) log(`typert: kept staging workspace at ${stageRoot}`)
    else rmSync(stageRoot, { recursive: true, force: true })
  }
})
