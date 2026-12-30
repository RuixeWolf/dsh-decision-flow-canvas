import type { JsonValue } from '../../shared/canonical-json.js';
import type { AppResult } from '../../shared/errors/index.js';
import type { Clock } from '../ports/clock.js';
import type { IdGenerator } from '../ports/id-generator.js';
import type { OperationFilePort } from '../ports/operation-file.js';
import type { OperationRecord, OperationResourceRef } from './models.js';
import type { OperationRepository, WorkflowRepository } from './repositories.js';

export type ResourcePreservationReason =
  | 'operation_not_cleanable'
  | 'native_session_never_deleted'
  | 'outside_authorized_root'
  | 'ownership_marker_mismatch'
  | 'resource_kind_mismatch'
  | 'unexpected_content'
  | 'staging_ownership_invalid'
  | 'publish_intent_requires_recovery'
  | 'inspection_failed'
  | 'remove_failed';

const OWNERSHIP_INVALID_REASONS: ReadonlySet<ResourcePreservationReason> = new Set([
  'staging_ownership_invalid',
  'outside_authorized_root',
  'ownership_marker_mismatch',
  'resource_kind_mismatch',
  'unexpected_content',
  'inspection_failed',
]);

export interface ResourceCleanupReport {
  readonly operationId: OperationRecord['id'];
  readonly removed: readonly OperationResourceRef[];
  readonly preserved: readonly {
    readonly resource: OperationResourceRef;
    readonly reason: ResourcePreservationReason;
  }[];
  readonly unowned: readonly UnownedStagingEntry[];
  readonly ownershipIssues: readonly {
    readonly resource: OperationResourceRef;
    readonly code: 'STAGING_OWNERSHIP_INVALID';
  }[];
  readonly metadataUpdated: boolean;
  readonly auditAppended: boolean;
}

export interface UnownedStagingEntry {
  readonly rootId: string;
  readonly relativePath: string;
  readonly pathKind: 'file' | 'directory' | null;
}

export interface OperationResourceCleanerOptions {
  readonly operations: OperationRepository;
  readonly workflow: WorkflowRepository;
  readonly filePort: OperationFilePort;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly auditRootIds?: readonly string[];
}

/**
 * Reclaims only staging resources explicitly recorded by an operation and
 * proven to be inside an authorized root with a matching ownership marker.
 * User files, unowned content and native Sessions are never deleted.
 */
export class OperationResourceCleaner {
  readonly #operations: OperationRepository;
  readonly #filePort: OperationFilePort;
  readonly #clock: Clock;
  readonly #ids: IdGenerator;
  readonly #auditRootIds: readonly string[];

  constructor(options: OperationResourceCleanerOptions) {
    this.#operations = options.operations;
    this.#filePort = options.filePort;
    this.#clock = options.clock;
    this.#ids = options.ids;
    this.#auditRootIds = options.auditRootIds ?? [];
  }

  async #unownedEntries(operation: OperationRecord): Promise<readonly UnownedStagingEntry[]> {
    if (this.#filePort.listRoot === undefined) return [];
    const rootIds = new Set<string>(this.#auditRootIds);
    const ownedByRoot = new Map<string, Set<string>>();
    for (const resource of operation.ownedResources) {
      if (resource.kind !== 'staging_path') continue;
      rootIds.add(resource.rootId);
      const owned = ownedByRoot.get(resource.rootId) ?? new Set<string>();
      owned.add(resource.relativePath.replaceAll('\\', '/'));
      ownedByRoot.set(resource.rootId, owned);
    }
    const unowned: UnownedStagingEntry[] = [];
    for (const rootId of rootIds) {
      let entries;
      try {
        entries = await this.#filePort.listRoot({ rootId });
      } catch {
        continue;
      }
      for (const entry of entries) {
        const normalized = entry.relativePath.replaceAll('\\', '/');
        if (ownedByRoot.get(rootId)?.has(normalized) === true) continue;
        unowned.push({
          rootId,
          relativePath: entry.relativePath,
          pathKind: entry.pathKind,
        });
      }
    }
    return unowned.sort((left, right) =>
      `${left.rootId}:${left.relativePath}`.localeCompare(`${right.rootId}:${right.relativePath}`),
    );
  }

  async cleanup(operation: OperationRecord): Promise<AppResult<ResourceCleanupReport>> {
    const unowned = await this.#unownedEntries(operation);
    if (operation.ownedResources.length === 0) {
      return {
        ok: true,
        value: {
          operationId: operation.id,
          removed: [],
          preserved: [],
          unowned,
          ownershipIssues: [],
          metadataUpdated: false,
          auditAppended: false,
        },
      };
    }
    if (operation.state !== 'failed' && operation.state !== 'recovery_required') {
      return {
        ok: true,
        value: {
          operationId: operation.id,
          removed: [],
          preserved: operation.ownedResources.map((resource) => ({
            resource,
            reason: 'operation_not_cleanable',
          })),
          unowned,
          ownershipIssues: [],
          metadataUpdated: false,
          auditAppended: false,
        },
      };
    }
    const removed: OperationResourceRef[] = [];
    const preserved: { resource: OperationResourceRef; reason: ResourcePreservationReason }[] = [];
    for (const resource of operation.ownedResources) {
      if (resource.kind === 'native_session') {
        preserved.push({ resource, reason: 'native_session_never_deleted' });
        continue;
      }
      if (resource.publishIntent !== undefined) {
        preserved.push({ resource, reason: 'publish_intent_requires_recovery' });
        continue;
      }
      let inspection;
      try {
        inspection = await this.#filePort.inspect({
          rootId: resource.rootId,
          relativePath: resource.relativePath,
          pathKind: resource.pathKind,
          expectedMarker: resource.marker,
          expectedOperationId: operation.id,
        });
      } catch {
        preserved.push({ resource, reason: 'inspection_failed' });
        continue;
      }
      if (!inspection.withinRoot) {
        preserved.push({ resource, reason: 'outside_authorized_root' });
        continue;
      }
      if (!inspection.exists) {
        removed.push(resource);
        continue;
      }
      if (inspection.ownershipError !== undefined) {
        preserved.push({ resource, reason: 'staging_ownership_invalid' });
        continue;
      }
      if (inspection.marker !== resource.marker) {
        preserved.push({ resource, reason: 'ownership_marker_mismatch' });
        continue;
      }
      if (inspection.pathKind !== resource.pathKind) {
        preserved.push({ resource, reason: 'resource_kind_mismatch' });
        continue;
      }
      if (inspection.pendingPublishIntent === true) {
        preserved.push({ resource, reason: 'publish_intent_requires_recovery' });
        continue;
      }
      if (inspection.hasUnexpectedContent) {
        preserved.push({ resource, reason: 'unexpected_content' });
        continue;
      }
      try {
        await this.#filePort.remove({
          rootId: resource.rootId,
          relativePath: resource.relativePath,
          pathKind: resource.pathKind,
          expectedMarker: resource.marker,
          expectedOperationId: operation.id,
        });
        removed.push(resource);
      } catch {
        preserved.push({ resource, reason: 'remove_failed' });
      }
    }
    if (removed.length === 0) {
      const ownershipIssues = preserved
        .filter((item) => OWNERSHIP_INVALID_REASONS.has(item.reason))
        .map((item) => ({
          resource: item.resource,
          code: 'STAGING_OWNERSHIP_INVALID' as const,
        }));
      return {
        ok: true,
        value: {
          operationId: operation.id,
          removed: [],
          preserved,
          unowned,
          ownershipIssues,
          metadataUpdated: false,
          auditAppended: false,
        },
      };
    }
    const remaining = operation.ownedResources.filter((resource) => !removed.includes(resource));
    const now = this.#clock.now();
    const audit = {
      id: this.#ids.next('auditEvent'),
      workflowId: operation.workflowId,
      nodeId: operation.nodeId,
      operationId: operation.id,
      actor: 'system:resource-cleaner',
      action: 'operation_resources_cleaned',
      beforeRef: operation.state,
      afterRef: operation.state,
      details: {
        removedCount: removed.length,
        preservedCount: preserved.length,
      } satisfies JsonValue,
      timestamp: this.#clock.now(),
    };
    const updated = this.#operations.updateOwnedResourcesWithAudit(
      {
        operationId: operation.id,
        expectedRevision: operation.revision,
        ownedResources: remaining,
        updatedAt: now,
      },
      audit,
    );
    if (!updated.ok) return updated;
    const ownershipIssues = preserved
      .filter((item) => OWNERSHIP_INVALID_REASONS.has(item.reason))
      .map((item) => ({
        resource: item.resource,
        code: 'STAGING_OWNERSHIP_INVALID' as const,
      }));
    return {
      ok: true,
      value: {
        operationId: operation.id,
        removed,
        preserved,
        unowned,
        ownershipIssues,
        metadataUpdated: true,
        auditAppended: true,
      },
    };
  }
}
