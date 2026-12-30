import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const migrationPath = join(
  projectRoot,
  'src',
  'infrastructure',
  'db',
  'migrations',
  'workflow',
  '001_core.sql',
);
const fixtureDir = join(projectRoot, 'tests', 'fixtures', 'db');
const fixturePath = join(fixtureDir, 'workflow-v1.sqlite');
const provenancePath = join(fixtureDir, 'workflow-v1.provenance.json');

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

const sql = readFileSync(migrationPath, 'utf8').replaceAll('\r\n', '\n');
const checksum = sha256(sql);
const timestamp = '2026-12-01T00:00:00.000Z';
const workflowId = '00000000-0000-4000-8000-000000000101';
const stageId = '00000000-0000-4000-8000-000000000102';
const groupId = '00000000-0000-4000-8000-000000000103';
const rootNodeId = '00000000-0000-4000-8000-000000000104';
const copyNodeId = '00000000-0000-4000-8000-000000000105';
const snapshotId = '00000000-0000-4000-8000-000000000106';
const operationId = '00000000-0000-4000-8000-000000000107';
const auditId = '00000000-0000-4000-8000-000000000108';
const payloadJson = '{"summary":"synthetic checkpoint","step":1}';
const snapshotHash = sha256(payloadJson);
const requestJson = '{"fixture":true}';
const requestDigest = sha256(requestJson);

mkdirSync(fixtureDir, { recursive: true });
rmSync(fixturePath, { force: true });
rmSync(`${fixturePath}-wal`, { force: true });
rmSync(`${fixturePath}-shm`, { force: true });

const db = new DatabaseSync(fixturePath);
db.exec('PRAGMA foreign_keys = ON');
db.exec('BEGIN');
db.exec(sql);

const migrations = [
  { version: 1, name: '001_core', checksum, applied_at: timestamp },
];
for (const row of migrations) {
  db.prepare(
    'INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)',
  ).run(row.version, row.name, row.checksum, row.applied_at);
}

const workflows = [
  {
    id: workflowId,
    workspace_id: 'fixture-workspace',
    title: 'P1 v1 fixture workflow',
    description: 'Synthetic pre-integrity schema fixture for migration tests',
    template_snapshot_json: '{"schemaVersion":1}',
    implementation_mode: 'manual',
    acceptance_mode: 'manual',
    lifecycle: 'active',
    archived_at: null,
    revision: 3,
    created_at: timestamp,
    updated_at: timestamp,
  },
];
for (const row of workflows) {
  db.prepare(
    `INSERT INTO workflows (
      id, workspace_id, title, description, template_snapshot_json,
      implementation_mode, acceptance_mode, lifecycle, archived_at,
      revision, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    row.id,
    row.workspace_id,
    row.title,
    row.description,
    row.template_snapshot_json,
    row.implementation_mode,
    row.acceptance_mode,
    row.lifecycle,
    row.archived_at,
    row.revision,
    row.created_at,
    row.updated_at,
  );
}

const stages = [
  {
    id: stageId,
    workflow_id: workflowId,
    name: 'Discovery',
    order_index: 0,
    goal: 'Find a workable approach',
    suggested_task: 'Explore options',
    constraints_json: '["synthetic-only"]',
  },
];
for (const row of stages) {
  db.prepare(
    `INSERT INTO stages (
      id, workflow_id, name, order_index, goal, suggested_task, constraints_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    row.id,
    row.workflow_id,
    row.name,
    row.order_index,
    row.goal,
    row.suggested_task,
    row.constraints_json,
  );
}

const groups = [
  {
    id: groupId,
    workflow_id: workflowId,
    parent_node_id: null,
    stage_id: stageId,
    task_title: 'Fixture root task',
    preferred_node_id: null,
    revision: 0,
    created_at: timestamp,
    updated_at: timestamp,
  },
];
for (const row of groups) {
  db.prepare(
    `INSERT INTO candidate_groups (
      id, workflow_id, parent_node_id, stage_id, task_title, preferred_node_id,
      revision, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    row.id,
    row.workflow_id,
    row.parent_node_id,
    row.stage_id,
    row.task_title,
    row.preferred_node_id,
    row.revision,
    row.created_at,
    row.updated_at,
  );
}

const nodes = [
  {
    id: rootNodeId,
    workflow_id: workflowId,
    group_id: groupId,
    stage_id: stageId,
    parent_node_id: null,
    source_node_id: null,
    native_session_id: 'fixture-session-root',
    native_fork_ref_json: null,
    title: 'Fixture root node',
    goal: 'Analyze the synthetic request',
    constraints_json: '["synthetic-only"]',
    copy_mode: 'root',
    phase: 'analyzing',
    health: 'ok',
    archived_at: null,
    revision: 2,
    resume_phase: null,
    failed_from: null,
    implementation_mode_override: null,
    acceptance_mode_override: null,
    created_at: timestamp,
    updated_at: timestamp,
  },
  {
    id: copyNodeId,
    workflow_id: workflowId,
    group_id: groupId,
    stage_id: stageId,
    parent_node_id: null,
    source_node_id: rootNodeId,
    native_session_id: null,
    native_fork_ref_json: null,
    title: 'Fixture compact copy',
    goal: 'Keep a second synthetic candidate',
    constraints_json: '[]',
    copy_mode: 'compact',
    phase: 'draft',
    health: 'ok',
    archived_at: null,
    revision: 0,
    resume_phase: null,
    failed_from: null,
    implementation_mode_override: null,
    acceptance_mode_override: null,
    created_at: timestamp,
    updated_at: timestamp,
  },
];
for (const row of nodes) {
  db.prepare(
    `INSERT INTO nodes (
      id, workflow_id, group_id, stage_id, parent_node_id, source_node_id,
      native_session_id, native_fork_ref_json, title, goal, constraints_json,
      copy_mode, phase, health, archived_at, revision, resume_phase, failed_from,
      implementation_mode_override, acceptance_mode_override, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    row.id,
    row.workflow_id,
    row.group_id,
    row.stage_id,
    row.parent_node_id,
    row.source_node_id,
    row.native_session_id,
    row.native_fork_ref_json,
    row.title,
    row.goal,
    row.constraints_json,
    row.copy_mode,
    row.phase,
    row.health,
    row.archived_at,
    row.revision,
    row.resume_phase,
    row.failed_from,
    row.implementation_mode_override,
    row.acceptance_mode_override,
    row.created_at,
    row.updated_at,
  );
}
db.prepare('UPDATE candidate_groups SET preferred_node_id = ? WHERE id = ?').run(
  rootNodeId,
  groupId,
);
if (groups[0] !== undefined) {
  groups[0].preferred_node_id = rootNodeId;
}

const snapshots = [
  {
    id: snapshotId,
    node_id: rootNodeId,
    type: 'checkpoint',
    node_revision: 2,
    payload_json: payloadJson,
    hash: snapshotHash,
    created_at: timestamp,
  },
];
for (const row of snapshots) {
  db.prepare(
    `INSERT INTO snapshots (
      id, node_id, type, node_revision, payload_json, hash, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    row.id,
    row.node_id,
    row.type,
    row.node_revision,
    row.payload_json,
    row.hash,
    row.created_at,
  );
}

const operations = [
  {
    id: operationId,
    idempotency_key: 'fixture-operation-1',
    kind: 'fixture_operation',
    workflow_id: workflowId,
    node_id: rootNodeId,
    state: 'succeeded',
    revision: 2,
    request_digest: requestDigest,
    payload_json: `{"request":${requestJson},"callMarker":"dfc:fixture_operation:${operationId}"}`,
    result_json: '{"ok":true}',
    owned_resources_json: '[]',
    native_ref: 'fixture-session-root',
    last_error_code: null,
    last_error_json: null,
    created_at: timestamp,
    updated_at: timestamp,
  },
];
for (const row of operations) {
  db.prepare(
    `INSERT INTO operations (
      id, idempotency_key, kind, workflow_id, node_id, state, revision,
      request_digest, payload_json, result_json, owned_resources_json,
      native_ref, last_error_code, last_error_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    row.id,
    row.idempotency_key,
    row.kind,
    row.workflow_id,
    row.node_id,
    row.state,
    row.revision,
    row.request_digest,
    row.payload_json,
    row.result_json,
    row.owned_resources_json,
    row.native_ref,
    row.last_error_code,
    row.last_error_json,
    row.created_at,
    row.updated_at,
  );
}

const audits = [
  {
    id: auditId,
    workflow_id: workflowId,
    node_id: rootNodeId,
    operation_id: operationId,
    actor: 'fixture-generator',
    action: 'fixture_seeded',
    before_ref: null,
    after_ref: 'seeded',
    details_json: '{"synthetic":true}',
    timestamp,
  },
];
for (const row of audits) {
  db.prepare(
    `INSERT INTO audit_events (
      id, workflow_id, node_id, operation_id, actor, action,
      before_ref, after_ref, details_json, timestamp
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    row.id,
    row.workflow_id,
    row.node_id,
    row.operation_id,
    row.actor,
    row.action,
    row.before_ref,
    row.after_ref,
    row.details_json,
    row.timestamp,
  );
}

db.exec('PRAGMA application_id = 1145455447');
db.exec('PRAGMA user_version = 1');
db.exec('COMMIT');
db.close();

const fileSha256 = sha256(readFileSync(fixturePath));
const seeded = {
  schema_migrations: migrations,
  workflows,
  stages,
  candidate_groups: groups,
  nodes,
  snapshots,
  operations,
  audit_events: audits,
};
const provenance = {
  schemaVersion: 1,
  fixture: 'workflow-v1.sqlite',
  generatedBy: 'scripts/generate-workflow-v1-fixture.mjs',
  migration: { version: 1, name: '001_core', checksum },
  applicationId: 1145455447,
  userVersion: 1,
  generatedOn: '2026-12-29',
  fileSha256,
  rowCounts: Object.fromEntries(
    Object.entries(seeded).map(([table, rows]) => [table, rows.length]),
  ),
  dataDigest: sha256(canonicalJson(seeded)),
  seeded,
};
writeFileSync(provenancePath, `${JSON.stringify(provenance, null, 2)}\n`, 'utf8');
process.stdout.write(
  `${JSON.stringify(
    {
      fixture: fixturePath,
      provenance: provenancePath,
      checksum,
      fileSha256,
      dataDigest: provenance.dataDigest,
    },
    null,
    2,
  )}\n`,
);
