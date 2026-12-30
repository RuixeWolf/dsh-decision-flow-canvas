import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const moduleRoot = process.env.DFC_MODULE_ROOT;
const syncDir = process.env.DFC_CAS_SYNC_DIR;
const workflowRoot = process.env.DFC_CAS_WORKFLOW_ROOT;
const nodeId = process.env.DFC_CAS_NODE_ID;
const title = process.env.DFC_CAS_TITLE;

if (
  moduleRoot === undefined ||
  syncDir === undefined ||
  workflowRoot === undefined ||
  nodeId === undefined ||
  title === undefined
) {
  throw new Error('CAS worker environment is incomplete');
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
  dshHome: join(syncDir, 'home'),
  env: {},
});
const opened = await openWorkflowPersistence({
  clock,
  pathsService,
  rootPath: workflowRoot,
  mode: 'existing_only',
  busyTimeoutMs: 5000,
});
let payload;
if (opened.ok) {
  const updated = opened.value.workflow.updateNode(
    nodeId,
    0,
    { title },
    '2026-12-29T03:19:29.000Z',
  );
  payload = updated.ok
    ? { ok: true, title, revision: updated.value.revision }
    : { ok: false, code: updated.error.code, params: updated.error.params };
  opened.value.connection.close();
} else {
  payload = { ok: false, code: opened.error.code, params: opened.error.params };
}
writeFileSync(join(syncDir, `result-${process.pid}.json`), JSON.stringify(payload));
