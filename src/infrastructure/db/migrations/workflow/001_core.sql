CREATE TABLE schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  checksum TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

CREATE TABLE workflows (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  template_snapshot_json TEXT NOT NULL DEFAULT '{}',
  implementation_mode TEXT NOT NULL CHECK (implementation_mode IN ('manual', 'automatic')),
  acceptance_mode TEXT NOT NULL CHECK (acceptance_mode IN ('manual', 'automatic')),
  lifecycle TEXT NOT NULL CHECK (lifecycle IN ('active', 'completed')),
  archived_at TEXT,
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE stages (
  id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL,
  name TEXT NOT NULL,
  order_index INTEGER NOT NULL CHECK (order_index >= 0),
  goal TEXT,
  suggested_task TEXT,
  constraints_json TEXT NOT NULL DEFAULT '[]',
  UNIQUE (workflow_id, id),
  FOREIGN KEY (workflow_id) REFERENCES workflows (id) ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE TABLE candidate_groups (
  id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL,
  parent_node_id TEXT,
  stage_id TEXT,
  task_title TEXT NOT NULL,
  preferred_node_id TEXT,
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (workflow_id, id),
  FOREIGN KEY (workflow_id) REFERENCES workflows (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  FOREIGN KEY (workflow_id, parent_node_id) REFERENCES nodes (workflow_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  FOREIGN KEY (workflow_id, stage_id) REFERENCES stages (workflow_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE TABLE nodes (
  id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL,
  group_id TEXT NOT NULL,
  stage_id TEXT,
  parent_node_id TEXT,
  source_node_id TEXT,
  native_session_id TEXT,
  native_fork_ref_json TEXT,
  title TEXT NOT NULL,
  goal TEXT NOT NULL,
  constraints_json TEXT NOT NULL DEFAULT '[]',
  copy_mode TEXT NOT NULL CHECK (copy_mode IN ('root', 'dispatch', 'compact', 'native_fork')),
  phase TEXT NOT NULL CHECK (
    phase IN (
      'provisioning',
      'draft',
      'analyzing',
      'awaiting_decisions',
      'awaiting_implementation',
      'implementing',
      'awaiting_acceptance',
      'completed',
      'paused',
      'failed'
    )
  ),
  health TEXT NOT NULL CHECK (
    health IN ('ok', 'native_missing', 'files_missing', 'integrity_mismatch', 'recovery_required', 'incompatible')
  ),
  archived_at TEXT,
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  resume_phase TEXT CHECK (
    resume_phase IS NULL OR resume_phase IN (
      'provisioning',
      'draft',
      'analyzing',
      'awaiting_decisions',
      'awaiting_implementation',
      'implementing',
      'awaiting_acceptance'
    )
  ),
  failed_from TEXT CHECK (
    failed_from IS NULL OR failed_from IN (
      'provisioning',
      'draft',
      'analyzing',
      'awaiting_decisions',
      'awaiting_implementation',
      'implementing',
      'awaiting_acceptance'
    )
  ),
  implementation_mode_override TEXT CHECK (
    implementation_mode_override IS NULL OR implementation_mode_override IN ('manual', 'automatic')
  ),
  acceptance_mode_override TEXT CHECK (
    acceptance_mode_override IS NULL OR acceptance_mode_override IN ('manual', 'automatic')
  ),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (workflow_id, id),
  CHECK (parent_node_id IS NULL OR parent_node_id <> id),
  CHECK (source_node_id IS NULL OR source_node_id <> id),
  FOREIGN KEY (workflow_id) REFERENCES workflows (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  FOREIGN KEY (workflow_id, group_id) REFERENCES candidate_groups (workflow_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  FOREIGN KEY (workflow_id, stage_id) REFERENCES stages (workflow_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  FOREIGN KEY (workflow_id, parent_node_id) REFERENCES nodes (workflow_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  FOREIGN KEY (workflow_id, source_node_id) REFERENCES nodes (workflow_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE TABLE snapshots (
  id TEXT PRIMARY KEY,
  node_id TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('copy', 'inheritance', 'completed', 'checkpoint')),
  node_revision INTEGER NOT NULL CHECK (node_revision >= 0),
  payload_json TEXT NOT NULL,
  hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (node_id) REFERENCES nodes (id) ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE TABLE operations (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (length(kind) > 0),
  workflow_id TEXT NOT NULL,
  node_id TEXT,
  state TEXT NOT NULL CHECK (state IN ('pending', 'in_progress', 'succeeded', 'failed', 'recovery_required')),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  request_digest TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  result_json TEXT,
  owned_resources_json TEXT NOT NULL DEFAULT '[]',
  native_ref TEXT,
  last_error_code TEXT,
  last_error_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (workflow_id) REFERENCES workflows (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  FOREIGN KEY (node_id) REFERENCES nodes (id) ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE TABLE audit_events (
  id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL,
  node_id TEXT,
  operation_id TEXT,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  before_ref TEXT,
  after_ref TEXT,
  details_json TEXT NOT NULL DEFAULT '{}',
  timestamp TEXT NOT NULL,
  FOREIGN KEY (workflow_id) REFERENCES workflows (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  FOREIGN KEY (node_id) REFERENCES nodes (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  FOREIGN KEY (operation_id) REFERENCES operations (id) ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE INDEX idx_stages_workflow_order ON stages (workflow_id, order_index);
CREATE INDEX idx_candidate_groups_workflow ON candidate_groups (workflow_id);
CREATE INDEX idx_nodes_workflow ON nodes (workflow_id);
CREATE INDEX idx_snapshots_node ON snapshots (node_id);
CREATE INDEX idx_operations_workflow_created ON operations (workflow_id, created_at);
CREATE INDEX idx_audit_events_workflow_time ON audit_events (workflow_id, timestamp);
