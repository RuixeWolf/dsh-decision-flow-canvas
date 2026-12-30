import type { JsonValue } from '../../shared/canonical-json.js';
import { AppError, appError, type AppResult } from '../../shared/errors/index.js';
import type { OperationId } from '../../shared/ids.js';
import type { Clock } from '../../application/ports/clock.js';
import type { IdGenerator } from '../../application/ports/id-generator.js';
import type {
  AuditEventRecord,
  OperationRecord,
} from '../../application/persistence/models.js';
import type {
  OperationEvidence,
  OperationRecoveryHandler,
} from '../../application/persistence/operation-reconciler.js';
import type { OperationRepository } from '../../application/persistence/repositories.js';
import type { AuthorizedRoot } from './authorized-root.js';
import {
  pathKeyForDisplayPath,
} from './path-policy.js';
import type {
  DestinationVerification,
  FilePublishResult,
  SafeFileStore,
  StagingResourceRef,
} from './safe-file-store.js';

export type FileRecoveryOutcome =
  | 'already_committed'
  | 'committed'
  | 'retried_committed'
  | 'retry_required'
  | 'conflict'
  | 'ownership_invalid'
  | 'integrity_invalid'
  | 'not_applicable';

export interface FileRecoveryReport {
  readonly operationId: OperationId;
  readonly outcome: FileRecoveryOutcome;
  readonly destination: string | null;
  readonly expectedManifestHash: string | null;
  readonly observedManifestHash: string | null;
  readonly targetPreserved: boolean;
  readonly stagingPreserved: boolean;
  readonly removedStaging: boolean;
  readonly removedSidecar: boolean;
  readonly operationUpdated: boolean;
  readonly code: 'STAGING_OWNERSHIP_INVALID' | 'FILE_INTEGRITY_MISMATCH' | null;
}

export interface SafeFileRecoveryOptions {
  readonly store: SafeFileStore;
  readonly operations: OperationRepository;
  readonly root: AuthorizedRoot;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

const SHA256_HEX = /^[0-9a-f]{64}$/;

function stagingRef(
  operation: OperationRecord,
  rootId: string,
): StagingResourceRef | null {
  for (const resource of operation.ownedResources) {
    if (
      resource.kind === 'staging_path' &&
      resource.rootId === rootId &&
      resource.publishIntent !== undefined
    ) {
      return resource;
    }
  }
  return null;
}

function verifiedResultJson(
  destination: string,
  verification: DestinationVerification,
  recovered: boolean,
): JsonValue {
  return {
    destination,
    targetPathKey: pathKeyForDisplayPath(destination),
    manifestHash: verification.manifestHash ?? '',
    files: verification.manifest?.entries.length ?? 0,
    bytes: (verification.manifest?.entries ?? []).reduce((total, entry) => total + entry.size, 0),
    recovered,
  };
}

function publishResultJson(result: FilePublishResult, recovered: boolean): JsonValue {
  return {
    destination: result.destination,
    targetPathKey: result.targetPathKey,
    manifestHash: result.manifestHash,
    files: result.files,
    bytes: result.bytes,
    recovered,
  };
}

/**
 * Recovery/reconciliation for journaled file publication. It never publishes
 * twice or deletes a destination; unknown commits are checked against target
 * manifests and only an explicit retry option may republish an intact staging.
 */
export class SafeFileRecovery {
  readonly #store: SafeFileStore;
  readonly #operations: OperationRepository;
  readonly #root: AuthorizedRoot;
  readonly #clock: Clock;
  readonly #ids: IdGenerator;

  constructor(options: SafeFileRecoveryOptions) {
    this.#store = options.store;
    this.#operations = options.operations;
    this.#root = options.root;
    this.#clock = options.clock;
    this.#ids = options.ids;
  }

  asRecoveryHandler(kind: string): OperationRecoveryHandler {
    return {
      kind,
      checkEvidence: (operation) => this.checkEvidence(operation),
    };
  }

  async checkEvidence(operation: OperationRecord): Promise<OperationEvidence> {
    const resource = stagingRef(operation, this.#root.rootId);
    if (resource === null || resource.publishIntent === undefined) {
      return { status: 'unknown' };
    }
    const { destination, manifestHash } = resource.publishIntent;
    if (!SHA256_HEX.test(manifestHash)) return { status: 'unknown' };
    const verification = await this.#store.verifyDestinationManifest(
      this.#root,
      destination,
      manifestHash,
    );
    if (!verification.ok || !verification.value.exists || !verification.value.hashMatches) {
      return { status: 'unknown' };
    }
    return {
      status: 'performed',
      result: verifiedResultJson(destination, verification.value, true),
    };
  }

  #audit(
    operation: OperationRecord,
    before: OperationRecord['state'],
    after: OperationRecord['state'],
    details: JsonValue,
  ): AuditEventRecord {
    return {
      id: this.#ids.next('auditEvent'),
      workflowId: operation.workflowId,
      nodeId: operation.nodeId,
      operationId: operation.id,
      actor: 'system:file-recovery',
      action: 'operation_reconciled',
      beforeRef: before,
      afterRef: after,
      details,
      timestamp: this.#clock.now(),
    };
  }

  #markSucceeded(
    operation: OperationRecord,
    result: JsonValue,
  ): { readonly operation: OperationRecord; readonly updated: boolean } {
    if (operation.state === 'succeeded') return { operation, updated: false };
    if (operation.state === 'failed') return { operation, updated: false };
    let current = operation;
    if (current.state === 'pending') {
      const started = this.#operations.transition({
        operationId: current.id,
        expectedRevision: current.revision,
        to: 'in_progress',
        updatedAt: this.#clock.now(),
      });
      if (!started.ok) throw started.error;
      current = started.value;
    }
    const done = this.#operations.transitionWithAudit(
      {
        operationId: current.id,
        expectedRevision: current.revision,
        to: 'succeeded',
        updatedAt: this.#clock.now(),
        result,
        lastError: null,
      },
      this.#audit(operation, operation.state, 'succeeded', {
        evidence: 'target_manifest_matched',
        outcome: 'committed',
      }),
    );
    if (!done.ok) throw done.error;
    return { operation: done.value.operation, updated: true };
  }

  #markRecoveryRequired(operation: OperationRecord): {
    readonly operation: OperationRecord;
    readonly updated: boolean;
  } {
    if (operation.state !== 'in_progress') return { operation, updated: false };
    const done = this.#operations.transitionWithAudit(
      {
        operationId: operation.id,
        expectedRevision: operation.revision,
        to: 'recovery_required',
        updatedAt: this.#clock.now(),
        lastError: {
          code: 'RECOVERY_REQUIRED',
          params: { operationId: operation.id, reason: 'unknown_outcome' },
        },
      },
      this.#audit(operation, operation.state, 'recovery_required', {
        evidence: 'unknown',
        outcome: 'retry_required',
      }),
    );
    if (!done.ok) throw done.error;
    return { operation: done.value.operation, updated: true };
  }

  async #finalizeSidecar(
    operation: OperationRecord,
    resource: StagingResourceRef,
    destination: string,
    expectedManifestHash: string,
  ): Promise<boolean> {
    if (!resource.relativePath.startsWith('.staging/')) return false;
    const stagingId = resource.relativePath.slice('.staging/'.length);
    if (stagingId.includes('/')) return false;
    const finalized = await this.#store.finalizeCommittedSidecar(this.#root, {
      stagingId,
      operationId: operation.id,
      marker: resource.marker,
      destination,
      expectedManifestHash,
    });
    return finalized.ok && finalized.value.removedSidecar;
  }

  #report(
    operationId: OperationId,
    base: Partial<FileRecoveryReport> & Pick<FileRecoveryReport, 'outcome'>,
  ): FileRecoveryReport {
    return {
      operationId,
      outcome: base.outcome,
      destination: base.destination ?? null,
      expectedManifestHash: base.expectedManifestHash ?? null,
      observedManifestHash: base.observedManifestHash ?? null,
      targetPreserved: base.targetPreserved ?? true,
      stagingPreserved: base.stagingPreserved ?? true,
      removedStaging: base.removedStaging ?? false,
      removedSidecar: base.removedSidecar ?? false,
      operationUpdated: base.operationUpdated ?? false,
      code: base.code ?? null,
    };
  }

  async recover(
    operationId: OperationId,
    options: { readonly retry?: boolean } = {},
  ): Promise<AppResult<FileRecoveryReport>> {
    const found = this.#operations.get(operationId);
    if (!found.ok) return found;
    const operation = found.value;
    if (operation === null) {
      return {
        ok: false,
        error: appError('INVALID_REQUEST', { field: 'operationId', reason: 'schema_invalid' }),
      };
    }
    const resource = stagingRef(operation, this.#root.rootId);
    if (resource === null || resource.publishIntent === undefined) {
      return { ok: true, value: this.#report(operation.id, { outcome: 'not_applicable' }) };
    }
    const { destination, manifestHash } = resource.publishIntent;
    if (!SHA256_HEX.test(manifestHash)) {
      return {
        ok: true,
        value: this.#report(operation.id, {
          outcome: 'ownership_invalid',
          destination,
          expectedManifestHash: manifestHash,
          code: 'STAGING_OWNERSHIP_INVALID',
        }),
      };
    }
    const verification = await this.#store.verifyDestinationManifest(
      this.#root,
      destination,
      manifestHash,
    );
    if (!verification.ok) return verification;
    const target = verification.value;
    if (target.exists) {
      if (target.hashMatches) {
        if (operation.state === 'failed') {
          return {
            ok: true,
            value: this.#report(operation.id, {
              outcome: 'already_committed',
              destination,
              expectedManifestHash: manifestHash,
              observedManifestHash: target.manifestHash,
              operationUpdated: false,
            }),
          };
        }
        const marked = this.#markSucceeded(
          operation,
          verifiedResultJson(destination, target, true),
        );
        const removedSidecar = await this.#finalizeSidecar(
          operation,
          resource,
          destination,
          manifestHash,
        );
        return {
          ok: true,
          value: this.#report(operation.id, {
            outcome: marked.updated ? 'committed' : 'already_committed',
            destination,
            expectedManifestHash: manifestHash,
            observedManifestHash: target.manifestHash,
            removedSidecar,
            operationUpdated: marked.updated,
          }),
        };
      }
      return {
        ok: true,
        value: this.#report(operation.id, {
          outcome: 'conflict',
          destination,
          expectedManifestHash: manifestHash,
          observedManifestHash: target.manifestHash,
          code: 'FILE_INTEGRITY_MISMATCH',
        }),
      };
    }
    if (operation.state === 'failed' || operation.state === 'succeeded') {
      return {
        ok: true,
        value: this.#report(operation.id, {
          outcome: 'not_applicable',
          destination,
          expectedManifestHash: manifestHash,
          targetPreserved: true,
          stagingPreserved: true,
          operationUpdated: false,
        }),
      };
    }

    if (!resource.relativePath.startsWith('.staging/')) {
      return {
        ok: true,
        value: this.#report(operation.id, {
          outcome: 'ownership_invalid',
          destination,
          expectedManifestHash: manifestHash,
          code: 'STAGING_OWNERSHIP_INVALID',
        }),
      };
    }
    const stagingId = resource.relativePath.slice('.staging/'.length);
    if (stagingId.includes('/')) {
      return {
        ok: true,
        value: this.#report(operation.id, {
          outcome: 'ownership_invalid',
          destination,
          expectedManifestHash: manifestHash,
          code: 'STAGING_OWNERSHIP_INVALID',
        }),
      };
    }
    const ownership = await this.#store.inspectStagingOwnership(this.#root, {
      stagingId,
      operationId: operation.id,
      marker: resource.marker,
    });
    if (!ownership.ok) {
      if (ownership.error.code === 'STAGING_OWNERSHIP_INVALID') {
        return {
          ok: true,
          value: this.#report(operation.id, {
            outcome: 'ownership_invalid',
            destination,
            expectedManifestHash: manifestHash,
            code: 'STAGING_OWNERSHIP_INVALID',
          }),
        };
      }
      return ownership;
    }
    const details = ownership.value;
    if (
      (details.sidecar.expectedDestination !== null &&
        details.sidecar.expectedDestination !== destination) ||
      (details.sidecar.expectedManifestHash !== null &&
        details.sidecar.expectedManifestHash !== manifestHash)
    ) {
      return {
        ok: true,
        value: this.#report(operation.id, {
          outcome: 'ownership_invalid',
          destination,
          expectedManifestHash: manifestHash,
          code: 'STAGING_OWNERSHIP_INVALID',
        }),
      };
    }
    if (!details.stagingExists) {
      return {
        ok: true,
        value: this.#report(operation.id, {
          outcome: 'integrity_invalid',
          destination,
          expectedManifestHash: manifestHash,
          code: 'FILE_INTEGRITY_MISMATCH',
        }),
      };
    }
    if (!details.treeSafe) {
      return {
        ok: true,
        value: this.#report(operation.id, {
          outcome: 'ownership_invalid',
          destination,
          expectedManifestHash: manifestHash,
          code: 'STAGING_OWNERSHIP_INVALID',
        }),
      };
    }
    const scanned = await this.#store.scanOwnedStaging(this.#root, {
      stagingId,
      operationId: operation.id,
      marker: resource.marker,
    });
    if (!scanned.ok) {
      if (scanned.error.code === 'STAGING_OWNERSHIP_INVALID') {
        return {
          ok: true,
          value: this.#report(operation.id, {
            outcome: 'ownership_invalid',
            destination,
            expectedManifestHash: manifestHash,
            code: 'STAGING_OWNERSHIP_INVALID',
          }),
        };
      }
      if (scanned.error.code === 'FILE_INTEGRITY_MISMATCH') {
        return {
          ok: true,
          value: this.#report(operation.id, {
            outcome: 'integrity_invalid',
            destination,
            expectedManifestHash: manifestHash,
            code: 'FILE_INTEGRITY_MISMATCH',
          }),
        };
      }
      return scanned;
    }
    const observedHash = scanned.value.manifestHash;
    if (observedHash !== manifestHash) {
      return {
        ok: true,
        value: this.#report(operation.id, {
          outcome: 'integrity_invalid',
          destination,
          expectedManifestHash: manifestHash,
          observedManifestHash: observedHash,
          code: 'FILE_INTEGRITY_MISMATCH',
        }),
      };
    }
    if (options.retry !== true) {
      const marked = this.#markRecoveryRequired(operation);
      return {
        ok: true,
        value: this.#report(operation.id, {
          outcome: 'retry_required',
          destination,
          expectedManifestHash: manifestHash,
          observedManifestHash: observedHash,
          operationUpdated: marked.updated,
        }),
      };
    }
    const published = await this.#store.retryPublishFromRecovery(this.#root, {
      stagingId,
      operationId: operation.id,
      marker: resource.marker,
      destination,
      expectedManifestHash: manifestHash,
    });
    if (!published.ok) {
      if (published.error.code === 'DESTINATION_EXISTS') {
        const raced = await this.#store.verifyDestinationManifest(
          this.#root,
          destination,
          manifestHash,
        );
        if (!raced.ok) return raced;
        if (raced.value.exists && raced.value.hashMatches) {
          const marked = this.#markSucceeded(
            operation,
            verifiedResultJson(destination, raced.value, true),
          );
          const removedSidecar = await this.#finalizeSidecar(
            operation,
            resource,
            destination,
            manifestHash,
          );
          return {
            ok: true,
            value: this.#report(operation.id, {
              outcome: marked.updated ? 'committed' : 'already_committed',
              destination,
              expectedManifestHash: manifestHash,
              observedManifestHash: raced.value.manifestHash,
              removedSidecar,
              operationUpdated: marked.updated,
            }),
          };
        }
        return {
          ok: true,
          value: this.#report(operation.id, {
            outcome: 'conflict',
            destination,
            expectedManifestHash: manifestHash,
            observedManifestHash: raced.value.manifestHash,
            code: 'FILE_INTEGRITY_MISMATCH',
          }),
        };
      }
      if (published.error instanceof AppError && published.error.code === 'STAGING_OWNERSHIP_INVALID') {
        return {
          ok: true,
          value: this.#report(operation.id, {
            outcome: 'ownership_invalid',
            destination,
            expectedManifestHash: manifestHash,
            code: 'STAGING_OWNERSHIP_INVALID',
          }),
        };
      }
      return published;
    }
    const marked = this.#markSucceeded(operation, publishResultJson(published.value, true));
    const removedSidecar = await this.#finalizeSidecar(
      operation,
      resource,
      destination,
      manifestHash,
    );
    return {
      ok: true,
      value: this.#report(operation.id, {
        outcome: 'retried_committed',
        destination,
        expectedManifestHash: manifestHash,
        observedManifestHash: published.value.manifestHash,
        stagingPreserved: false,
        removedStaging: true,
        removedSidecar,
        operationUpdated: marked.updated,
      }),
    };
  }
}
