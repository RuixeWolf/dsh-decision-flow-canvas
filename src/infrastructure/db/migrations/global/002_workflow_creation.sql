-- P2: durable workflow creation intents and the business modification-time
-- cache of the global locator index. Appended; 001_init stays frozen.

ALTER TABLE workflow_index ADD COLUMN modified_at_cache TEXT;

CREATE TABLE workflow_creations (
  token TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  request_digest TEXT NOT NULL CHECK (length(request_digest) = 64),
  workflow_id TEXT NOT NULL UNIQUE,
  workspace_id TEXT NOT NULL,
  root_path TEXT NOT NULL,
  path_key TEXT NOT NULL UNIQUE,
  payload_json TEXT NOT NULL,
  state TEXT NOT NULL CHECK (
    state IN ('draft', 'pending', 'publishing', 'succeeded', 'failed', 'recovery_required')
  ),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  staging_id TEXT,
  publish_manifest_hash TEXT,
  result_json TEXT,
  error_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_workflow_creations_state ON workflow_creations (state);
CREATE INDEX idx_workflow_creations_workspace ON workflow_creations (workspace_id);
