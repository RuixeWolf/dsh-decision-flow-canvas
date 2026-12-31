-- P2: at most one initial root node (no parent, no copy source) per workflow.
-- Appended; 001_core and 002_integrity stay frozen.

CREATE UNIQUE INDEX idx_nodes_single_initial_root
ON nodes (workflow_id)
WHERE parent_node_id IS NULL AND source_node_id IS NULL;
