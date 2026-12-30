import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const PROJECT_ROOT = fileURLToPath(new URL('../../', import.meta.url));

function readText(relativePath: string): string {
  return readFileSync(join(PROJECT_ROOT, relativePath), 'utf8');
}

function readJson<T>(relativePath: string): T {
  return JSON.parse(readText(relativePath)) as T;
}

interface PackageManifest {
  readonly name: string;
  readonly version: string;
  readonly private: boolean;
  readonly license: string;
  readonly type: string;
  readonly packageManager: string;
  readonly engines: { readonly node: string };
  readonly scripts: Readonly<Record<string, string>>;
  readonly dependencies: Readonly<Record<string, string>>;
  readonly devDependencies: Readonly<Record<string, string>>;
  readonly files: readonly string[];
}

const manifest = readJson<PackageManifest>('package.json');

function relativeMarkdownLinks(markdownPath: string): readonly string[] {
  const source = readFileSync(markdownPath, 'utf8');
  const links: string[] = [];
  for (const match of source.matchAll(/\]\(([^)]+)\)/g)) {
    const rawTarget = match[1]?.trim() ?? '';
    if (
      rawTarget.length === 0 ||
      rawTarget.startsWith('#') ||
      /^(https?:|mailto:)/.test(rawTarget)
    ) {
      continue;
    }
    const withoutAnchor = rawTarget.split('#')[0] ?? '';
    if (withoutAnchor.length === 0) continue;
    links.push(decodeURIComponent(withoutAnchor));
  }
  return links;
}

function collectMarkdownFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'evidence') continue;
      files.push(...collectMarkdownFiles(fullPath));
    } else if (entry.name.endsWith('.md')) {
      files.push(fullPath);
    }
  }
  return files;
}

describe('P1 engineering baseline and release-free package metadata', () => {
  it('declares the root product package metadata, pinned tooling and unified scripts', () => {
    expect(manifest.name).toBe('dsh-decision-flow-canvas');
    expect(manifest.version).toBe('0.1.0');
    expect(manifest.private).toBe(true);
    expect(manifest.license).toBe('MIT');
    expect(manifest.type).toBe('module');
    expect(manifest.packageManager).toBe('pnpm@12.29.0');
    expect(manifest.engines.node).toBe('>=24.22.3');
    expect(manifest.dependencies).toEqual({
      '@deepseek-ai/dsh-home-paths': '0.4.0-rc.1',
      zod: '4.6.6',
    });
    expect(manifest.devDependencies).toEqual({
      '@eslint/js': '10.0.1',
      '@types/node': '24.19.5',
      '@vitest/coverage-v8': '5.1.2',
      eslint: '10.17.0',
      globals: '17.15.1',
      typescript: '6.0.3',
      'typescript-eslint': '8.79.0',
      vite: '8.4.6',
      vitest: '5.1.2',
    });
    for (const [name, version] of Object.entries({
      ...manifest.dependencies,
      ...manifest.devDependencies,
    })) {
      expect(version, name).toMatch(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
    }
    expect(manifest.scripts.typecheck).toBe('tsc -p tsconfig.json --noEmit');
    expect(manifest.scripts.build).toBe('tsc -p tsconfig.build.json && node scripts/copy-migrations.mjs');
    expect(manifest.scripts.lint).toBe('eslint .');
    expect(manifest.scripts.test).toBe('vitest run');
    expect(manifest.scripts['test:coverage']).toBe('vitest run --coverage');
    expect(manifest.scripts.check).toBe('pnpm run typecheck && pnpm run lint && pnpm run test');
    for (const configFile of [
      'tsconfig.json',
      'tsconfig.build.json',
      'eslint.config.js',
      'vitest.config.ts',
      '.editorconfig',
      'pnpm-lock.yaml',
      'LICENSE',
      'THIRD-PARTY-NOTICES.md',
      'scripts/copy-migrations.mjs',
    ]) {
      expect(existsSync(join(PROJECT_ROOT, configFile)), configFile).toBe(true);
    }
    expect(manifest.files).toEqual(['dist', 'LICENSE', 'THIRD-PARTY-NOTICES.md', 'README.md']);
    expect(manifest.files.join(' ')).not.toMatch(/probes|tests|\.env|\.git|openspec/);
  });

  it('aligns EditorConfig, ignores runtime data and keeps the probe workspace separate', () => {
    const editorConfig = readText('.editorconfig');
    for (const rule of [
      'root = true',
      'charset = utf-8',
      'indent_style = space',
      'indent_size = 2',
      'end_of_line = lf',
      'insert_final_newline = true',
      'trim_trailing_whitespace = true',
    ]) {
      expect(editorConfig).toContain(rule);
    }
    const gitignore = readText('.gitignore');
    for (const pattern of [
      'node_modules/',
      '.decision-flow/',
      'coverage/',
      '*.sqlite',
      '*.db',
      '.env*',
      '*.pem',
      '*.key',
      '/dist/',
    ]) {
      expect(gitignore).toContain(pattern);
    }
    const probeManifest = readJson<{ name: string; private: boolean; devDependencies: Record<string, string> }>(
      'probes/runtime/package.json',
    );
    expect(probeManifest.name).not.toBe(manifest.name);
    expect(probeManifest.private).toBe(true);
    expect(probeManifest.devDependencies['@deepseek-ai/dsh-typert-generator']).toBeDefined();
    expect(existsSync(join(PROJECT_ROOT, 'probes/runtime/pnpm-workspace.yaml'))).toBe(true);
    expect(existsSync(join(PROJECT_ROOT, 'probes/runtime/pnpm-lock.yaml'))).toBe(true);

    // pnpm 12 may write only supply-chain exceptions here; it must not declare
    // workspace packages that would absorb the isolated probes/runtime package.
    const workspaceConfigPath = join(PROJECT_ROOT, 'pnpm-workspace.yaml');
    if (existsSync(workspaceConfigPath)) {
      const workspaceConfig = readFileSync(workspaceConfigPath, 'utf8');
      expect(workspaceConfig).not.toMatch(/^packages\s*:/m);
      expect(workspaceConfig).toContain('minimumReleaseAgeExclude');
      expect(workspaceConfig).toContain('autoInstallPeers: false');
    }
  });

  it('locks the exact dependency graph for frozen-lockfile installs', () => {
    const lockfile = readText('pnpm-lock.yaml');
    expect(lockfile).toContain("lockfileVersion: '9.0'");
    expect(lockfile).toMatch(/\n {2}\.:\n/);
    for (const fragment of [
      /zod:\n\s+specifier: 4\.6\.6\n\s+version: 4\.6\.6/,
      /'@deepseek-ai\/dsh-home-paths':\n\s+specifier: 0\.4\.0-rc\.1\n\s+version: 0\.4\.0-rc\.1/,
      /typescript:\n\s+specifier: 6\.0\.3\n\s+version: 6\.0\.3/,
      /vitest:\n\s+specifier: 5\.1\.2\n\s+version: 5\.1\.2/,
      /eslint:\n\s+specifier: 10\.17\.0\n\s+version: 10\.17\.0/,
    ]) {
      expect(lockfile).toMatch(fragment);
    }
    expect(lockfile).toContain('@vitest/coverage-v8@5.1.2');
    expect(lockfile).toContain("'@deepseek-ai/dsh-home-paths@0.4.0-rc.1'");
    expect(lockfile).toContain('autoInstallPeers: false');
    expect(lockfile).not.toMatch(/\n {2}'@deepseek-ai\/cordis@/);
  });

  it('ships MIT licensing and a third-party notice for every pinned dependency', () => {
    const license = readText('LICENSE');
    expect(license).toContain('MIT License');
    expect(license).toContain('Copyright (c) 2026 Decision Flow Canvas contributors');
    expect(license).toContain('Permission is hereby granted');
    const notices = readText('THIRD-PARTY-NOTICES.md');
    for (const [name, version] of Object.entries({
      ...manifest.dependencies,
      ...manifest.devDependencies,
    })) {
      expect(notices, name).toContain(name);
      expect(notices, name).toContain(version);
    }
    expect(notices).toContain('Apache-2.0');
    expect(notices).toContain('MIT');
    expect(notices).toContain('No Cordis');
    expect(notices).toContain('@deepseek-ai/dsh-home-paths');
    expect(notices).toContain('probes/runtime');
  });

  it('defines CI for Windows/Ubuntu and Node 24.22.3/26.x running every declared script', () => {
    const workflow = readText('.github/workflows/ci.yml');
    expect(workflow).toContain('windows-latest');
    expect(workflow).toContain('ubuntu-latest');
    expect(workflow).toContain("'24.22.3'");
    expect(workflow).toContain("'26.x'");
    expect(workflow).toContain('pnpm/action-setup@v4');
    expect(workflow).toContain('version: 12.29.0');
    expect(workflow).toContain('actions/setup-node@v4');
    expect(workflow).toContain('actions/checkout@v4');
    expect(workflow).toContain('pnpm install --frozen-lockfile');
    for (const scriptName of ['typecheck', 'lint', 'test', 'test:coverage', 'build']) {
      expect(workflow).toContain(`pnpm run ${scriptName}`);
      expect(manifest.scripts[scriptName], scriptName).toBeDefined();
    }
    expect(workflow).not.toMatch(/\b(npm install|yarn install)\b/);
    expect(workflow).toContain('fail-fast: false');

    // Every file referenced by the workflow's run commands exists locally.
    for (const referenced of [
      'tsconfig.json',
      'tsconfig.build.json',
      'eslint.config.js',
      'vitest.config.ts',
    ]) {
      expect(existsSync(join(PROJECT_ROOT, referenced)), referenced).toBe(true);
    }
  });

  it('reconciles the P0 GO-with-limits governance status and P1 gate wording', () => {
    const runtimeReportHeader = readText('docs/development/RUNTIME-REPORT.md').split('\n').slice(0, 12).join('\n');
    expect(runtimeReportHeader).toContain('GO（带明示限制');
    expect(runtimeReportHeader).toContain('用户');
    expect(runtimeReportHeader).toContain('接受');
    expect(runtimeReportHeader).toContain('P1');
    expect(runtimeReportHeader).not.toContain('NO-GO（不开始 P1）');
    expect(runtimeReportHeader).toContain('evidence/runtime-probe/retarget-0.4.0-rc.1/observations.md');
    // Historical sections and archived evidence remain available, not erased.
    expect(readText('docs/development/RUNTIME-REPORT.md')).toContain('最终 GO/NO-GO 建议');
    expect(readText('docs/development/RUNTIME-REPORT.md')).toContain('附二：P0 补证与 GO 重评');
    expect(existsSync(join(PROJECT_ROOT, 'docs/development/evidence/runtime-probe/retarget-0.4.0-rc.1'))).toBe(
      true,
    );
    expect(existsSync(join(PROJECT_ROOT, 'openspec/changes/archive/2026-12-28-runtime-probe'))).toBe(true);

    const plan = readText('docs/development/DEVELOPMENT-PLAN.md');
    expect(plan).toContain('P1 为库级基础');
    expect(plan).toContain('AT-26');
    expect(plan).toContain('非 Desktop');
    expect(plan).toContain('顺延');
    expect(plan).toContain('foundation-domain-contracts');
    expect(plan).toContain('foundation-persistence');
    expect(plan).toContain('foundation-safe-files');
    expect(plan).toContain('可安装 Cordis 插件');
  });

  it('keeps every relative Markdown link in project docs resolving to an existing file', () => {
    const markdownFiles = [
      join(PROJECT_ROOT, 'README.md'),
      join(PROJECT_ROOT, 'AGENTS.md'),
      join(PROJECT_ROOT, 'THIRD-PARTY-NOTICES.md'),
      ...collectMarkdownFiles(join(PROJECT_ROOT, 'docs')),
    ];
    const broken: string[] = [];
    for (const markdownFile of markdownFiles) {
      for (const link of relativeMarkdownLinks(markdownFile)) {
        const target = resolve(dirname(markdownFile), link);
        if (!existsSync(target)) broken.push(`${markdownFile} -> ${link}`);
      }
    }
    expect(broken).toEqual([]);
  });

  it('documents install, scripts, boundaries, error/capability rules and P1 acceptance traceability', () => {
    const guide = readText('docs/development/DEVELOPER-GUIDE.md');
    for (const section of [
      '## 安装与冻结锁文件',
      '## 脚本入口',
      '## 目录与依赖边界',
      '## 新增错误码流程',
      '## 能力标志更新规则',
      '## P1 验收追踪',
      '## 许可证与依赖清单',
    ]) {
      expect(guide).toContain(section);
    }
    expect(guide).toContain('pnpm install --frozen-lockfile');
    expect(guide).toContain('pnpm run check');
    expect(guide).toContain('pnpm run test:coverage');
    expect(guide).toContain('pnpm run build');
    expect(guide).toContain('THIRD-PARTY-NOTICES.md');
    expect(guide).toContain('RUNTIME-REPORT.md');
    expect(guide).toContain('foundation-domain-contracts');
    const readme = readText('README.md');
    expect(readme).toContain('docs/development/DEVELOPER-GUIDE.md');
    expect(readme).toContain('docs/development/P1-IMPLEMENTATION-REPORT.md');
    expect(readme).toContain('docs/development/PERSISTENCE.md');
    expect(readme).toContain('docs/development/P1-PERSISTENCE-REPORT.md');
    const persistenceDoc = readText('docs/development/PERSISTENCE.md');
    for (const table of [
      'schema_migrations',
      'workflow_index',
      'session_bindings',
      'binding_registry_state',
      'workflows',
      'stages',
      'candidate_groups',
      'nodes',
      'snapshots',
      'operations',
      'audit_events',
    ]) {
      expect(persistenceDoc, table).toContain(`\`${table}\``);
    }
    for (const command of [
      'pnpm run check',
      'pnpm run test:coverage',
      'pnpm run build',
      'pnpm run rehearse:persistence',
    ]) {
      expect(persistenceDoc, command).toContain(command);
    }
    for (const path of [
      'src/infrastructure/db/migrations/global/001_init.sql',
      'src/infrastructure/db/migrations/workflow/001_core.sql',
      'src/infrastructure/db/migrations/workflow/002_integrity.sql',
      'tests/fixtures/db/workflow-v1.sqlite',
      'scripts/rehearse-persistence-recovery.mjs',
    ]) {
      expect(existsSync(join(PROJECT_ROOT, path)), path).toBe(true);
    }
  });

  it('records local verification evidence and explicitly marks what was not executed', () => {
    const report = readText('docs/development/P1-IMPLEMENTATION-REPORT.md');
    for (const section of [
      '## 环境',
      '## 本地执行记录',
      '## 验收追踪（U 部分与非 Desktop 检查）',
      '## 未执行/未验证项',
      '## 证据与限制',
    ]) {
      expect(report).toContain(section);
    }
    expect(report).toContain('Node v26.8.2');
    expect(report).toContain('Windows');
    expect(report).toContain('pnpm install --frozen-lockfile');
    expect(report).toContain('pnpm run check');
    expect(report).toContain('pnpm run test:coverage');
    expect(report).toContain('pnpm run build');
    expect(report).toContain('AT-02');
    expect(report).toContain('AT-03');
    expect(report).toContain('AT-17');
    expect(report).toContain('AT-26');
    expect(report).toContain('未在远端执行');
    expect(report).toContain('Node 24.22.3');
    expect(report).toMatch(/Desktop[\s\S]{0,40}(未执行|未验证|不在本变更)/);
  });
});
