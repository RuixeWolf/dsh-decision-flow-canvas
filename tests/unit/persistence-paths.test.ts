import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  DatabasePathService,
  normalizePathKey,
} from '../../src/index.js';
import { createTempDir, removeTempDir } from '../helpers/db-fixtures.js';

const PROJECT_ROOT = fileURLToPath(new URL('../../', import.meta.url));

describe('persistence path service', () => {
  it('resolves explicit home before DSH_HOME and falls back for blank env values', () => {
    const temp = createTempDir();
    try {
      const explicit = join(temp, 'explicit-home');
      const envHome = join(temp, 'env-home');
      const explicitService = new DatabasePathService({
        dshHome: explicit,
        env: { DSH_HOME: envHome },
      });
      expect(explicitService.dshHome()).toBe(resolve(explicit));
      expect(explicitService.globalPaths()).toEqual({
        dataDir: join(resolve(explicit), 'data', 'dsh-decision-flow-canvas'),
        databasePath: join(resolve(explicit), 'data', 'dsh-decision-flow-canvas', 'global.sqlite'),
        backupsDir: join(resolve(explicit), 'data', 'dsh-decision-flow-canvas', 'backups'),
      });

      const envService = new DatabasePathService({ env: { DSH_HOME: envHome } });
      expect(envService.dshHome()).toBe(resolve(envHome));
      expect(envService.globalPaths().databasePath.startsWith(resolve(envHome))).toBe(true);

      const blankEnvService = new DatabasePathService({ env: { DSH_HOME: '   ' } });
      expect(blankEnvService.dshHome()).toBe(join(homedir(), '.dsh'));
      expect(blankEnvService.dshHome()).not.toBe(process.cwd());

      expect(() => new DatabasePathService({ dshHome: '   ', env: {} })).toThrowError(/INVALID_REQUEST/);
    } finally {
      removeTempDir(temp);
    }
  });

  it('accepts only explicit absolute workflow roots and normalizes path keys', () => {
    const temp = createTempDir();
    try {
      const service = new DatabasePathService({ dshHome: join(temp, 'home'), env: {} });
      const workflowRoot = join(temp, 'My Workflow');
      const paths = service.workflowPaths(workflowRoot);
      expect(paths.rootPath).toBe(resolve(workflowRoot));
      expect(paths.databasePath).toBe(join(resolve(workflowRoot), 'workflow.sqlite'));
      expect(paths.backupsDir).toBe(join(resolve(workflowRoot), 'backups'));
      expect(paths.pathKey).toBe(normalizePathKey(workflowRoot));
      if (process.platform === 'win32') {
        expect(normalizePathKey(workflowRoot)).toBe(resolve(workflowRoot).toLowerCase());
      }
      expect(() => service.workflowPaths('relative/workflow')).toThrowError(/INVALID_REQUEST/);
      expect(() => service.workflowPaths('   ')).toThrowError(/INVALID_REQUEST/);
    } finally {
      removeTempDir(temp);
    }
  });

  it('creates directories only under the explicit temp roots and leaves real home untouched', () => {
    const temp = createTempDir();
    try {
      const realGlobal = join(homedir(), '.dsh', 'data', 'dsh-decision-flow-canvas');
      const realExistedBefore = existsSync(realGlobal);
      const service = new DatabasePathService({ dshHome: join(temp, 'home'), env: {} });
      const globalPaths = service.ensureGlobalDirectories();
      const workflowPaths = service.ensureWorkflowDirectories(join(temp, 'workflow-root'));
      expect(existsSync(globalPaths.dataDir)).toBe(true);
      expect(existsSync(globalPaths.backupsDir)).toBe(true);
      expect(globalPaths.dataDir.startsWith(resolve(temp))).toBe(true);
      expect(existsSync(workflowPaths.rootPath)).toBe(true);
      expect(existsSync(workflowPaths.backupsDir)).toBe(true);
      expect(workflowPaths.rootPath.startsWith(resolve(temp))).toBe(true);
      expect(existsSync(realGlobal)).toBe(realExistedBefore);
    } finally {
      removeTempDir(temp);
    }
  });

  it('pins the official home-paths package version in manifest and lockfile', () => {
    const manifest = JSON.parse(readFileSync(join(PROJECT_ROOT, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    expect(manifest.dependencies['@deepseek-ai/dsh-home-paths']).toBe('0.4.0-rc.1');
    const lockfile = readFileSync(join(PROJECT_ROOT, 'pnpm-lock.yaml'), 'utf8');
    expect(lockfile).toMatch(
      /'@deepseek-ai\/dsh-home-paths':\n\s+specifier: 0\.4\.0-rc\.1\n\s+version: 0\.4\.0-rc\.1/,
    );
    expect(lockfile).toContain('autoInstallPeers: false');
    const workspace = readFileSync(join(PROJECT_ROOT, 'pnpm-workspace.yaml'), 'utf8');
    expect(workspace).toContain('autoInstallPeers: false');
  });
});
