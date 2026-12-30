import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const moduleRoot = process.env.DFC_MODULE_ROOT;
const syncDir = process.env.DFC_WORKER_SYNC_DIR;
const workflowRoot = process.env.DFC_WORKFLOW_ROOT;

if (moduleRoot === undefined || syncDir === undefined || workflowRoot === undefined) {
  throw new Error('migration worker environment is incomplete');
}

const {
  DatabasePathService,
  openWorkflowPersistence,
} = await import(pathToFileURL(join(moduleRoot, 'index.js')).href);

writeFileSync(join(syncDir, `ready-${process.pid}.json`), '{}');
const deadline = Date.now() + 20_000;
while (!existsSync(join(syncDir, 'go')) && Date.now() < deadline) {
  await delay(5);
}

const clock = { now: () => '2026-12-29T03:19:28.910Z' };
const pathsService = new DatabasePathService({
  dshHome: join(syncDir, 'dsh-home'),
  env: {},
});
const result = await openWorkflowPersistence({
  clock,
  pathsService,
  rootPath: workflowRoot,
  mode: 'existing_only',
  busyTimeoutMs: 5000,
});
let payload;
if (result.ok) {
  payload = {
    ok: true,
    version: result.value.version,
    previousVersion: result.value.previousVersion,
    migrated: result.value.migrated,
    backup: result.value.backup?.backupPath ?? null,
  };
  result.value.connection.close();
} else {
  payload = { ok: false, code: result.error.code, params: result.error.params };
}
writeFileSync(join(syncDir, `result-${process.pid}.json`), JSON.stringify(payload));
