import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

export interface SourceFile {
  readonly path: string
  readonly source: string
}

const NODE_BUILTIN_NAMES = new Set([
  'assert',
  'async_hooks',
  'buffer',
  'child_process',
  'cluster',
  'console',
  'crypto',
  'dgram',
  'dns',
  'domain',
  'events',
  'fs',
  'http',
  'http2',
  'https',
  'module',
  'net',
  'os',
  'path',
  'perf_hooks',
  'process',
  'punycode',
  'querystring',
  'readline',
  'repl',
  'stream',
  'string_decoder',
  'sqlite',
  'timers',
  'tls',
  'trace_events',
  'tty',
  'url',
  'util',
  'v8',
  'vm',
  'wasi',
  'worker_threads',
  'zlib',
])

export function extractImportSpecifiers(source: string): readonly string[] {
  const patterns = [
    /\bfrom\s+['"]([^'"]+)['"]/g,
    /\bimport\s+['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*[`'"]([^`'"]+)[`'"]\s*\)/g,
    /\brequire\s*\(\s*[`'"]([^`'"]+)[`'"]\s*\)/g,
  ]
  const specifiers = new Set<string>()
  for (const pattern of patterns) {
    for (const match of stripComments(source).matchAll(pattern)) {
      const specifier = match[1]
      if (specifier !== undefined && specifier.length > 0) specifiers.add(specifier)
    }
  }
  return [...specifiers].sort()
}

/** Removes line and block comments while leaving string/template literals intact. */
export function stripComments(source: string): string {
  let output = ''
  let index = 0
  while (index < source.length) {
    const character = source.charAt(index)
    const next = source.charAt(index + 1)
    if (character === '"' || character === "'" || character === '`') {
      const quote = character
      output += character
      index += 1
      while (index < source.length) {
        const inner = source.charAt(index)
        output += inner
        index += 1
        if (inner === '\\') {
          if (index < source.length) {
            output += source.charAt(index)
            index += 1
          }
          continue
        }
        if (inner === quote) break
      }
      continue
    }
    if (character === '/' && next === '/') {
      index += 2
      while (index < source.length && source.charAt(index) !== '\n') index += 1
      output += ' '
      continue
    }
    if (character === '/' && next === '*') {
      index += 2
      while (
        index < source.length &&
        !(source.charAt(index) === '*' && source.charAt(index + 1) === '/')
      ) {
        if (source.charAt(index) === '\n') output += '\n'
        index += 1
      }
      index += 2
      output += ' '
      continue
    }
    output += character
    index += 1
  }
  return output
}

function isNodeBuiltin(specifier: string): boolean {
  if (specifier.startsWith('node:')) return true
  return NODE_BUILTIN_NAMES.has(specifier.split('/')[0] ?? '')
}

function isForbiddenHostPackage(specifier: string): boolean {
  return (
    specifier.startsWith('@deepseek-ai/') ||
    specifier === 'cordis' ||
    specifier.startsWith('@cordisjs/') ||
    specifier === 'electron' ||
    specifier.startsWith('electron/')
  )
}

function isAllowedDshPackage(path: string, specifier: string): boolean {
  if (path === 'src/infrastructure/db/paths.ts' && specifier === '@deepseek-ai/dsh-home-paths')
    return true
  if (!path.startsWith('src/plugin/')) return false
  return [
    '@deepseek-ai/cordis',
    '@deepseek-ai/dsh-typert-protocol',
    '@deepseek-ai/dsh-home-paths',
  ].includes(specifier)
}

function isAllowedClientExternal(specifier: string): boolean {
  return ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', '@xyflow/react'].includes(
    specifier
  )
}

function isAllowedPluginNodeImport(path: string, specifier: string): boolean {
  if (!path.startsWith('src/plugin/')) return false
  return ['node:fs', 'node:path', 'node:crypto', 'node:os', 'node:url'].includes(specifier)
}

function isAllowedInfrastructureNodeImport(path: string, specifier: string): boolean {
  if (specifier === 'node:crypto') return true
  if (path.startsWith('src/infrastructure/db/')) {
    return ['node:fs', 'node:fs/promises', 'node:path', 'node:url', 'node:sqlite'].includes(
      specifier
    )
  }
  if (path.startsWith('src/infrastructure/fs/')) {
    return ['node:fs', 'node:fs/promises', 'node:path'].includes(specifier)
  }
  return false
}

function relativeToRoot(root: string, filePath: string): string {
  return relative(root, filePath).replaceAll('\\', '/')
}

export function loadSourceFiles(root: string): readonly SourceFile[] {
  const collected: SourceFile[] = []
  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const fullPath = join(directory, entry.name)
      if (entry.isDirectory()) {
        visit(fullPath)
      } else if (entry.isFile() && (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx'))) {
        collected.push({
          path: relativeToRoot(root, fullPath),
          source: readFileSync(fullPath, 'utf8'),
        })
      }
    }
  }
  visit(join(root, 'src'))
  return collected
}

function normalizeRelative(fromPath: string, specifier: string): string {
  const base = fromPath.split('/').slice(0, -1).join('/')
  const segments = `${base}/${specifier}`.split('/')
  const resolved: string[] = []
  for (const segment of segments) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      resolved.pop()
    } else {
      resolved.push(segment)
    }
  }
  return resolved.join('/')
}

const ALLOWED_LAYER_IMPORTS: Readonly<Record<string, readonly string[]>> = {
  'src/domain/': ['src/domain/', 'src/shared/'],
  'src/shared/': ['src/shared/'],
  'src/application/': ['src/application/', 'src/domain/', 'src/shared/'],
  'src/infrastructure/': ['src/infrastructure/', 'src/application/', 'src/domain/', 'src/shared/'],
  // Host plugin layer (composition root): may use Node, the official Host
  // Cordis/Typert runtime and the infrastructure adapters it wires.
  'src/plugin/': [
    'src/plugin/',
    'src/application/',
    'src/domain/',
    'src/shared/',
    'src/infrastructure/',
  ],
  // Client layer: browser-safe only; may import the generated Remote contribution in lib/.
  'src/client/': ['src/client/', 'src/shared/', 'lib/'],
}

export const FORBIDDEN_HOST_MODULE_VIOLATION = 'host-runtime-module'
export const FORBIDDEN_NODE_IMPORT_VIOLATION = 'node-import'
export const FORBIDDEN_LAYER_VIOLATION = 'layer-boundary'
export const FORBIDDEN_EXTERNAL_VIOLATION = 'external-dependency'

/**
 * Static import-boundary checker used by both the real-source test and
 * deliberate violation fixtures. It inspects import/export-from, side-effect
 * imports, dynamic import() and require() specifiers.
 */
export function checkSourceBoundaries(files: readonly SourceFile[]): readonly string[] {
  const violations: string[] = []
  for (const file of files) {
    const path = file.path.replaceAll('\\', '/')
    if (path === 'src/index.ts') continue
    const layer = Object.keys(ALLOWED_LAYER_IMPORTS).find((prefix) => path.startsWith(prefix))
    if (layer === undefined) {
      violations.push(`${path}: file outside P1/P2 source layers`)
      continue
    }
    const allowedPrefixes = ALLOWED_LAYER_IMPORTS[layer] ?? []
    const isInfrastructure = layer === 'src/infrastructure/'
    const isShared = layer === 'src/shared/'
    const isClient = layer === 'src/client/'
    const forbidsAllNodeImports =
      path.startsWith('src/infrastructure/dsh/') || path.startsWith('src/infrastructure/logging/')
    for (const specifier of extractImportSpecifiers(file.source)) {
      const allowedDsh = isAllowedDshPackage(path, specifier)
      if (isForbiddenHostPackage(specifier) && !allowedDsh) {
        violations.push(`${path}: ${FORBIDDEN_HOST_MODULE_VIOLATION} "${specifier}"`)
        continue
      }
      if (allowedDsh) continue
      const relativeSpecifier = specifier.startsWith('.')
      if (relativeSpecifier) {
        const resolved = normalizeRelative(path, specifier)
        if (!allowedPrefixes.some((prefix) => resolved.startsWith(prefix))) {
          violations.push(
            `${path}: ${FORBIDDEN_LAYER_VIOLATION} "${specifier}" resolves to "${resolved}"`
          )
        }
        continue
      }
      if (isClient) {
        if (isNodeBuiltin(specifier)) {
          violations.push(`${path}: ${FORBIDDEN_NODE_IMPORT_VIOLATION} "${specifier}"`)
          continue
        }
        if (!isAllowedClientExternal(specifier)) {
          violations.push(`${path}: ${FORBIDDEN_EXTERNAL_VIOLATION} "${specifier}"`)
        }
        continue
      }
      if (isShared && specifier === 'zod') continue
      if (isNodeBuiltin(specifier)) {
        if (isAllowedPluginNodeImport(path, specifier)) continue
        if (
          isInfrastructure &&
          !forbidsAllNodeImports &&
          isAllowedInfrastructureNodeImport(path, specifier)
        ) {
          continue
        }
        violations.push(`${path}: ${FORBIDDEN_NODE_IMPORT_VIOLATION} "${specifier}"`)
        continue
      }
      violations.push(`${path}: ${FORBIDDEN_EXTERNAL_VIOLATION} "${specifier}"`)
    }
  }
  return violations.sort()
}
