import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  checkSourceBoundaries,
  extractImportSpecifiers,
  FORBIDDEN_EXTERNAL_VIOLATION,
  FORBIDDEN_HOST_MODULE_VIOLATION,
  FORBIDDEN_LAYER_VIOLATION,
  FORBIDDEN_NODE_IMPORT_VIOLATION,
  loadSourceFiles,
  type SourceFile,
} from '../helpers/architecture-check.js'

const PROJECT_ROOT = fileURLToPath(new URL('../../', import.meta.url))

function file(path: string, source: string): SourceFile {
  return { path, source }
}

describe('static architecture boundaries', () => {
  it('extracts static, side-effect, re-export, dynamic and require specifiers', () => {
    const source = [
      "import { a } from './a.js';",
      "import type { B } from '../shared/b.js';",
      "export * from './c.js';",
      "import 'node:fs';",
      "const d = await import('node:path');",
      "const e = require('cordis');",
      'const f = await import(`@deepseek-ai/dsh`);',
    ].join('\n')
    expect(extractImportSpecifiers(source)).toEqual([
      '../shared/b.js',
      './a.js',
      './c.js',
      '@deepseek-ai/dsh',
      'cordis',
      'node:fs',
      'node:path',
    ])
  })

  it('passes conforming fixtures for every P1 and P2 layer', () => {
    const conforming = [
      file('src/domain/good.ts', "import type { Result } from '../shared/result.js';"),
      file('src/shared/good.ts', "import { z } from 'zod';\ntype T = z.ZodType<string>;"),
      file('src/shared/result.ts', 'export type Result<T, E> = T | E;'),
      file(
        'src/application/good.ts',
        "import type { NodeId } from '../shared/ids.js';\nimport { ok } from '../domain/revision.js';"
      ),
      file(
        'src/infrastructure/good.ts',
        "import { randomUUID } from 'node:crypto';\nimport { ok } from '../shared/result.js';"
      ),
      file(
        'src/infrastructure/db/good.ts',
        "import { DatabaseSync } from 'node:sqlite';\nimport { readFileSync } from 'node:fs';\nimport { join } from 'node:path';"
      ),
      file(
        'src/infrastructure/db/paths.ts',
        "import { dshPath } from '@deepseek-ai/dsh-home-paths';"
      ),
      file(
        'src/infrastructure/fs/good.ts',
        "import { readFile } from 'node:fs/promises';\nimport { join } from 'node:path';"
      ),
      file(
        'src/plugin/index.ts',
        "import { readFileSync } from 'node:fs';\nimport type { Context } from '@deepseek-ai/cordis';\nimport { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol';\nimport type { FoundationStatus } from '../shared/remote/types.js';"
      ),
      file(
        'src/plugin/host/adapter.ts',
        "import { join } from 'node:path';\nimport { statSync } from 'node:fs';\nimport { createFoundationHostAdapter } from '../index.js';"
      ),
      file(
        'src/client/index.ts',
        "import * as React from 'react';\nimport REMOTE from '../../lib/typert.remote-client.js';\nimport { apply } from './apply.js';"
      ),
      file(
        'src/client/panel.tsx',
        "import * as React from 'react';\nimport { ReactFlow } from '@xyflow/react';\nimport type { FoundationStatus } from '../shared/remote/types.js';"
      ),
      file('src/index.ts', "export * from './shared/index.js';"),
    ]
    expect(checkSourceBoundaries(conforming)).toEqual([])
  })

  it('fails on deliberately injected violating import fixtures', () => {
    const cases: readonly [SourceFile, string][] = [
      [
        file('src/domain/bad.ts', "import { readFileSync } from 'node:fs';"),
        FORBIDDEN_NODE_IMPORT_VIOLATION,
      ],
      [file('src/domain/bad.ts', "import 'path';"), FORBIDDEN_NODE_IMPORT_VIOLATION],
      [
        file('src/domain/bad.ts', "const fs = require('node:fs');"),
        FORBIDDEN_NODE_IMPORT_VIOLATION,
      ],
      [
        file('src/shared/bad.ts', "import { app } from '@deepseek-ai/dsh';"),
        FORBIDDEN_HOST_MODULE_VIOLATION,
      ],
      [
        file('src/shared/bad.ts', "import { ReactFlow } from '@xyflow/react';"),
        FORBIDDEN_EXTERNAL_VIOLATION,
      ],
      [file('src/shared/bad.ts', "export * from '../domain/state.js';"), FORBIDDEN_LAYER_VIOLATION],
      [
        file('src/domain/bad.ts', "import { x } from '../infrastructure/dsh/x.js';"),
        FORBIDDEN_LAYER_VIOLATION,
      ],
      [file('src/domain/bad.ts', "import { z } from 'zod';"), FORBIDDEN_EXTERNAL_VIOLATION],
      [
        file('src/application/bad.ts', "import path from 'node:path';"),
        FORBIDDEN_NODE_IMPORT_VIOLATION,
      ],
      [
        file('src/application/bad.ts', "import { x } from '../infrastructure/x.js';"),
        FORBIDDEN_LAYER_VIOLATION,
      ],
      [
        file('src/infrastructure/db/bad.ts', "import { spawn } from 'node:child_process';"),
        FORBIDDEN_NODE_IMPORT_VIOLATION,
      ],
      [
        file('src/infrastructure/fs/bad.ts', "import { DatabaseSync } from 'node:sqlite';"),
        FORBIDDEN_NODE_IMPORT_VIOLATION,
      ],
      [
        file(
          'src/infrastructure/db/other.ts',
          "import { dshPath } from '@deepseek-ai/dsh-home-paths';"
        ),
        FORBIDDEN_HOST_MODULE_VIOLATION,
      ],
      [
        file('src/infrastructure/db/paths.ts', "import { Context } from '@deepseek-ai/cordis';"),
        FORBIDDEN_HOST_MODULE_VIOLATION,
      ],
      [
        file('src/infrastructure/dsh/bad.ts', "import { Context } from 'cordis';"),
        FORBIDDEN_HOST_MODULE_VIOLATION,
      ],
      [
        file('src/infrastructure/dsh/bad.ts', "import { x } from '@deepseek-ai/dsh';"),
        FORBIDDEN_HOST_MODULE_VIOLATION,
      ],
      [
        file('src/infrastructure/logging/bad.ts', "const m = await import('node:fs');"),
        FORBIDDEN_NODE_IMPORT_VIOLATION,
      ],
      [
        file('src/infrastructure/dsh/bad.ts', "import { randomUUID } from 'node:crypto';"),
        FORBIDDEN_NODE_IMPORT_VIOLATION,
      ],
      [
        file('src/infrastructure/logging/bad.ts', "import { randomUUID } from 'node:crypto';"),
        FORBIDDEN_NODE_IMPORT_VIOLATION,
      ],
      [
        file('src/infrastructure/dsh/bad.ts', 'const m = await import(`node:child_process`);'),
        FORBIDDEN_NODE_IMPORT_VIOLATION,
      ],
      [
        file('src/infrastructure/dsh/bad.ts', "import { x } from 'electron';"),
        FORBIDDEN_HOST_MODULE_VIOLATION,
      ],
      [
        file('src/plugin/bad.ts', "import { x } from '@deepseek-ai/dsh-api-gateway';"),
        FORBIDDEN_HOST_MODULE_VIOLATION,
      ],
      [file('src/plugin/bad.ts', "import { x } from 'electron';"), FORBIDDEN_HOST_MODULE_VIOLATION],
      [
        file('src/plugin/bad.ts', "import { spawn } from 'node:child_process';"),
        FORBIDDEN_NODE_IMPORT_VIOLATION,
      ],
      [
        file('src/plugin/bad.ts', "import { x } from '../client/index.js';"),
        FORBIDDEN_LAYER_VIOLATION,
      ],
      [
        file('src/plugin/bad.ts', "import { x } from '../lib/typert.host.js';"),
        FORBIDDEN_LAYER_VIOLATION,
      ],
      [
        file('src/client/bad.ts', "import { readFileSync } from 'node:fs';"),
        FORBIDDEN_NODE_IMPORT_VIOLATION,
      ],
      [
        file('src/client/bad.ts', "import { x } from '@deepseek-ai/dsh-typert-protocol';"),
        FORBIDDEN_HOST_MODULE_VIOLATION,
      ],
      [
        file('src/client/bad.ts', "import { x } from '@xyflow/system';"),
        FORBIDDEN_EXTERNAL_VIOLATION,
      ],
      [
        file('src/client/bad.ts', "import { x } from '../plugin/index.js';"),
        FORBIDDEN_LAYER_VIOLATION,
      ],
      [
        file('src/client/bad.ts', "import { x } from '../infrastructure/db/index.js';"),
        FORBIDDEN_LAYER_VIOLATION,
      ],
      [
        file('src/other/bad.ts', 'export const apply = (): void => undefined;'),
        'file outside P1/P2 source layers',
      ],
    ]
    for (const [fixture, expected] of cases) {
      const violations = checkSourceBoundaries([fixture])
      expect(violations.length, fixture.source).toBeGreaterThan(0)
      expect(violations.join('\n')).toContain(expected)
      expect(violations.join('\n')).toContain(fixture.path)
    }
  })

  it('finds no boundary violations in the real source tree', () => {
    const realFiles = loadSourceFiles(PROJECT_ROOT)
    expect(realFiles.length).toBeGreaterThan(30)
    expect(realFiles.some((item) => item.path === 'src/domain/state.ts')).toBe(true)
    expect(realFiles.some((item) => item.path === 'src/shared/errors/error.ts')).toBe(true)
    expect(
      realFiles.some((item) => item.path === 'src/infrastructure/dsh/fake-host-adapter.ts')
    ).toBe(true)
    expect(realFiles.some((item) => item.path === 'src/plugin/index.ts')).toBe(true)
    expect(realFiles.some((item) => item.path === 'src/plugin/host/host-adapter.ts')).toBe(true)
    expect(realFiles.some((item) => item.path === 'src/client/index.ts')).toBe(true)
    expect(realFiles.some((item) => item.path === 'src/client/apply.tsx')).toBe(true)
    expect(realFiles.some((item) => item.path === 'src/client/panel.tsx')).toBe(true)
    expect(checkSourceBoundaries(realFiles)).toEqual([])
  })

  it('keeps every dsh/ and logging/ infrastructure file free of host, Node and external imports', () => {
    const isolatedFiles = loadSourceFiles(PROJECT_ROOT).filter(
      (item) =>
        item.path.startsWith('src/infrastructure/dsh/') ||
        item.path.startsWith('src/infrastructure/logging/')
    )
    expect(isolatedFiles.some((item) => item.path.endsWith('fake-host-adapter.ts'))).toBe(true)
    expect(isolatedFiles.some((item) => item.path.endsWith('p1-host-driver-skeleton.ts'))).toBe(
      true
    )
    expect(isolatedFiles.some((item) => item.path.endsWith('json-log-sink.ts'))).toBe(true)
    expect(isolatedFiles.some((item) => item.path.endsWith('structured-logger.ts'))).toBe(true)
    expect(isolatedFiles.length).toBeGreaterThanOrEqual(7)
    for (const item of isolatedFiles) {
      const nonRelativeImports = extractImportSpecifiers(item.source).filter(
        (specifier) => !specifier.startsWith('.')
      )
      expect(nonRelativeImports, item.path).toEqual([])
    }
  })

  it('allows only the whitelisted official runtime packages in src/plugin and browser-safe imports in src/client', () => {
    const packageJson = JSON.parse(readFileSync(join(PROJECT_ROOT, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>
      devDependencies?: Record<string, string>
    }
    const dependencies = packageJson.dependencies ?? {}
    const devDependencies = packageJson.devDependencies ?? {}
    expect(Object.keys(dependencies).sort()).toEqual([
      '@deepseek-ai/cordis',
      '@deepseek-ai/dsh-home-paths',
      '@deepseek-ai/dsh-typert-protocol',
      'zod',
    ])
    expect(dependencies['@deepseek-ai/cordis']).toBe('4.3.0')
    expect(dependencies['@deepseek-ai/dsh-home-paths']).toBe('0.4.0-rc.2')
    expect(dependencies['@deepseek-ai/dsh-typert-protocol']).toBe('0.4.0-rc.2')
    expect(dependencies.zod).toBe('4.6.6')
    expect(devDependencies['@deepseek-ai/dsh-typert-generator']).toBe('0.4.0-rc.2')
    expect(devDependencies['@xyflow/react']).toBe('13.1.0')
    expect(devDependencies.react).toBe('19.3.1')
    expect(devDependencies['react-dom']).toBe('19.3.1')
    expect(devDependencies.esbuild).toBe('0.28.2')
    const allDependencies = [...Object.keys(dependencies), ...Object.keys(devDependencies)]
    expect(allDependencies.filter((name) => /electron/.test(name))).toEqual([])
    expect(
      allDependencies.filter(
        (name) =>
          name.startsWith('@deepseek-ai/') &&
          ![
            '@deepseek-ai/cordis',
            '@deepseek-ai/dsh-error',
            '@deepseek-ai/dsh-home-paths',
            '@deepseek-ai/dsh-typert-protocol',
            '@deepseek-ai/dsh-typert-generator',
          ].includes(name)
      )
    ).toEqual([])

    const pluginFiles = loadSourceFiles(PROJECT_ROOT).filter((item) =>
      item.path.startsWith('src/plugin/')
    )
    const clientFiles = loadSourceFiles(PROJECT_ROOT).filter((item) =>
      item.path.startsWith('src/client/')
    )
    expect(pluginFiles.length).toBeGreaterThanOrEqual(6)
    expect(clientFiles.length).toBeGreaterThanOrEqual(6)
    const clientNonRelative = new Set(
      clientFiles.flatMap((item) =>
        extractImportSpecifiers(item.source).filter((specifier) => !specifier.startsWith('.'))
      )
    )
    expect([...clientNonRelative].sort()).toEqual(['@xyflow/react', 'react'])
    expect(
      pluginFiles.flatMap((item) =>
        extractImportSpecifiers(item.source).filter((specifier) =>
          specifier.startsWith('@deepseek-ai/')
        )
      )
    ).toEqual(expect.arrayContaining(['@deepseek-ai/cordis', '@deepseek-ai/dsh-typert-protocol']))
  })
})
