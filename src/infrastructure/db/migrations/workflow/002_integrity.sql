CREATE TRIGGER nodes_workflow_immutable
BEFORE UPDATE ON nodes
FOR EACH ROW
WHEN NEW.workflow_id <> OLD.workflow_id
BEGIN
  SELECT RAISE(ABORT, 'RELATION_IMMUTABLE:workflowId');
END;

CREATE TRIGGER nodes_parent_immutable
BEFORE UPDATE ON nodes
FOR EACH ROW
WHEN NEW.parent_node_id IS NOT OLD.parent_node_id
BEGIN
  SELECT RAISE(ABORT, 'RELATION_IMMUTABLE:parentNodeId');
END;

CREATE TRIGGER nodes_source_immutable
BEFORE UPDATE ON nodes
FOR EACH ROW
WHEN NEW.source_node_id IS NOT OLD.source_node_id
BEGIN
  SELECT RAISE(ABORT, 'RELATION_IMMUTABLE:sourceNodeId');
END;

CREATE TRIGGER nodes_group_immutable
BEFORE UPDATE ON nodes
FOR EACH ROW
WHEN NEW.group_id <> OLD.group_id
BEGIN
  SELECT RAISE(ABORT, 'RELATION_IMMUTABLE:candidateGroupId');
END;

CREATE TRIGGER nodes_stage_immutable
BEFORE UPDATE ON nodes
FOR EACH ROW
WHEN NEW.stage_id IS NOT OLD.stage_id
BEGIN
  SELECT RAISE(ABORT, 'RELATION_IMMUTABLE:stageId');
END;

CREATE TRIGGER nodes_native_session_immutable
BEFORE UPDATE OF native_session_id ON nodes
FOR EACH ROW
WHEN OLD.native_session_id IS NOT NULL
  AND (NEW.native_session_id IS NULL OR NEW.native_session_id <> OLD.native_session_id)
BEGIN
  SELECT RAISE(ABORT, 'RELATION_IMMUTABLE:nativeSessionId');
END;

CREATE TRIGGER nodes_native_session_bind_once
BEFORE UPDATE OF native_session_id ON nodes
FOR EACH ROW
WHEN OLD.native_session_id IS NULL
  AND NEW.native_session_id IS NOT NULL
  AND OLD.phase <> 'provisioning'
BEGIN
  SELECT RAISE(ABORT, 'RELATION_IMMUTABLE:nativeSessionId');
END;

CREATE TRIGGER nodes_copy_source_exists
BEFORE INSERT ON nodes
FOR EACH ROW
WHEN NEW.source_node_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM nodes source
    WHERE source.id = NEW.source_node_id AND source.workflow_id = NEW.workflow_id
  )
BEGIN
  SELECT RAISE(ABORT, 'LINEAGE_INVALID:source_not_found');
END;

CREATE TRIGGER nodes_copy_context_matches
BEFORE INSERT ON nodes
FOR EACH ROW
WHEN NEW.source_node_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM nodes source
    WHERE source.id = NEW.source_node_id
      AND source.workflow_id = NEW.workflow_id
      AND source.parent_node_id IS NEW.parent_node_id
      AND source.group_id = NEW.group_id
      AND source.stage_id IS NEW.stage_id
  )
BEGIN
  SELECT RAISE(ABORT, 'LINEAGE_INVALID:copy_context_mismatch');
END;

CREATE TRIGGER candidate_groups_preferred_member_insert
BEFORE INSERT ON candidate_groups
FOR EACH ROW
WHEN NEW.preferred_node_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM nodes
    WHERE id = NEW.preferred_node_id
      AND group_id = NEW.id
      AND workflow_id = NEW.workflow_id
  )
BEGIN
  SELECT RAISE(ABORT, 'CANDIDATE_GROUP_INVALID:preferred_not_member');
END;

CREATE TRIGGER candidate_groups_preferred_member_update
BEFORE UPDATE OF preferred_node_id ON candidate_groups
FOR EACH ROW
WHEN NEW.preferred_node_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM nodes
    WHERE id = NEW.preferred_node_id
      AND group_id = NEW.id
      AND workflow_id = NEW.workflow_id
  )
BEGIN
  SELECT RAISE(ABORT, 'CANDIDATE_GROUP_INVALID:preferred_not_member');
END;

CREATE TRIGGER candidate_groups_revision_increment
BEFORE UPDATE ON candidate_groups
FOR EACH ROW
WHEN NEW.revision <> OLD.revision + 1
BEGIN
  SELECT RAISE(ABORT, 'INVALID_REQUEST:revision');
END;

CREATE TRIGGER snapshots_append_only_update
BEFORE UPDATE ON snapshots
FOR EACH ROW
BEGIN
  SELECT RAISE(ABORT, 'APPEND_ONLY_VIOLATION:snapshots');
END;

CREATE TRIGGER snapshots_append_only_delete
BEFORE DELETE ON snapshots
FOR EACH ROW
BEGIN
  SELECT RAISE(ABORT, 'APPEND_ONLY_VIOLATION:snapshots');
END;

CREATE TRIGGER audit_events_append_only_update
BEFORE UPDATE ON audit_events
FOR EACH ROW
BEGIN
  SELECT RAISE(ABORT, 'APPEND_ONLY_VIOLATION:audit_events');
END;

CREATE TRIGGER audit_events_append_only_delete
BEFORE DELETE ON audit_events
FOR EACH ROW
BEGIN
  SELECT RAISE(ABORT, 'APPEND_ONLY_VIOLATION:audit_events');
END;

CREATE UNIQUE INDEX idx_nodes_native_session_unique
ON nodes (native_session_id)
WHERE native_session_id IS NOT NULL;

CREATE UNIQUE INDEX idx_operations_active_node_unique
ON operations (node_id)
WHERE node_id IS NOT NULL AND state IN ('pending', 'in_progress', 'recovery_required');

CREATE INDEX idx_nodes_workflow_stage ON nodes (workflow_id, stage_id);
CREATE INDEX idx_nodes_parent ON nodes (parent_node_id);
CREATE INDEX idx_nodes_source ON nodes (source_node_id);
CREATE INDEX idx_nodes_group ON nodes (group_id);
CREATE INDEX idx_snapshots_node_created ON snapshots (node_id, created_at);
CREATE INDEX idx_operations_state ON operations (state);
CREATE INDEX idx_operations_node_state ON operations (node_id, state);
CREATE INDEX idx_audit_events_node_time ON audit_events (node_id, timestamp);
CREATE INDEX idx_audit_events_operation ON audit_events (operation_id);
