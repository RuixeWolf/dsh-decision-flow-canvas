CREATE TABLE schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  checksum TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

CREATE TABLE workflow_index (
  workflow_id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  root_path TEXT NOT NULL UNIQUE,
  path_key TEXT NOT NULL UNIQUE,
  label_cache TEXT,
  lifecycle_cache TEXT CHECK (lifecycle_cache IS NULL OR lifecycle_cache IN ('active', 'completed')),
  last_opened_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE session_bindings (
  native_session_id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('reserved', 'committed')),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (workflow_id, node_id)
);

CREATE INDEX idx_session_bindings_operation ON session_bindings (operation_id);
CREATE INDEX idx_session_bindings_node ON session_bindings (workflow_id, node_id);

CREATE TABLE binding_registry_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  complete INTEGER NOT NULL CHECK (complete IN (0, 1)),
  missing_roots INTEGER NOT NULL DEFAULT 0 CHECK (missing_roots >= 0),
  updated_at TEXT NOT NULL
);

INSERT INTO binding_registry_state (id, complete, missing_roots, updated_at)
VALUES (1, 0, 0, '1970-01-01T00:00:00.000Z');
