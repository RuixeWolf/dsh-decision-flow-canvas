import {
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import * as ts from 'typescript';

export interface CompiledWorkers {
  readonly compiledRoot: string;
  readonly entryPath: string;
}

/**
 * Transpiles the real TypeScript source tree into a temp directory so
 * dual-process tests can spawn plain Node processes without relying on a prior
 * build or nested Vitest workers.
 */
export function compileSourceForWorkers(baseTempDir: string): CompiledWorkers {
  const projectRoot = process.cwd();
  const compiledRoot = join(baseTempDir, 'compiled-source');
  mkdirSync(compiledRoot, { recursive: true });
  writeFileSync(
    join(compiledRoot, 'package.json'),
    JSON.stringify({ private: true, type: 'module' }),
    'utf8',
  );
  symlinkSync(
    join(projectRoot, 'node_modules'),
    join(compiledRoot, 'node_modules'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  const sourceRoot = join(projectRoot, 'src');
  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const fullPath = join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(fullPath);
        continue;
      }
      const relativePath = relative(sourceRoot, fullPath).replaceAll('\\', '/');
      const outputPath = join(compiledRoot, relativePath);
      mkdirSync(dirname(outputPath), { recursive: true });
      if (entry.name.endsWith('.ts')) {
        const source = readFileSync(fullPath, 'utf8');
        const result = ts.transpileModule(source, {
          fileName: fullPath,
          compilerOptions: {
            target: ts.ScriptTarget.ES2023,
            module: ts.ModuleKind.ESNext,
            moduleResolution: ts.ModuleResolutionKind.Bundler,
            esModuleInterop: true,
            resolveJsonModule: true,
            verbatimModuleSyntax: false,
          },
        });
        writeFileSync(outputPath.replace(/\.ts$/, '.js'), result.outputText, 'utf8');
      } else if (entry.name.endsWith('.json') || entry.name.endsWith('.sql')) {
        copyFileSync(fullPath, outputPath);
      }
    }
  };
  visit(sourceRoot);
  return {
    compiledRoot: resolve(compiledRoot),
    entryPath: resolve(join(compiledRoot, 'index.js')),
  };
}
