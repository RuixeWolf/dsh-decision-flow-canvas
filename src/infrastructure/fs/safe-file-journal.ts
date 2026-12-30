import type { Clock } from '../../application/ports/clock.js';
import type { FilePublishIntent } from '../../application/persistence/models.js';
import type { OperationRecord } from '../../application/persistence/models.js';
import type { OperationRepository } from '../../application/persistence/repositories.js';
import { AppError, appError, type AppResult } from '../../shared/errors/index.js';
import type { OperationId } from '../../shared/ids.js';
import type { AuthorizedRoot } from './authorized-root.js';
import type { FileManifest } from './manifest.js';
import type {
  FilePublishResult,
  FileSnapshotInput,
  FileSnapshotJournalHooks,
  FileSnapshotResult,
  PersistedPublishIntent,
  PublishIntentInput,
  SafeFileStore,
  StagingHandle,
  StagingPlan,
  StagingResourceRef,
  StagingWriteContent,
} from './safe-file-store.js';

export interface SafeFileJournalOptions {
  readonly store: SafeFileStore;
  readonly operations: OperationRepository;
  readonly root: AuthorizedRoot;
  readonly clock: Clock;
}

function ownershipInvalid(reason: 'operation_mismatch' | 'staging_mismatch'): never {
  throw appError('STAGING_OWNERSHIP_INVALID', { reason });
}

/**
 * Connects SafeFileStore staging and publication to the durable operation
 * journal: owned staging refs are persisted before creation, publish intent is
 * persisted before rename, and returned results are recorded by the caller's
 * DurableOperationExecutor after this method returns.
 */
export class SafeFileJournal {
  readonly #store: SafeFileStore;
  readonly #operations: OperationRepository;
  readonly #root: AuthorizedRoot;
  readonly #clock: Clock;

  constructor(options: SafeFileJournalOptions) {
    this.#store = options.store;
    this.#operations = options.operations;
    this.#root = options.root;
    this.#clock = options.clock;
  }

  #activeOperation(operationId: OperationId, marker: string): OperationRecord {
    const found = this.#operations.get(operationId);
    if (!found.ok) throw found.error;
    const operation = found.value;
    if (operation === null) {
      throw appError('INVALID_REQUEST', { field: 'operationId', reason: 'schema_invalid' });
    }
    if (operation.callMarker !== marker) ownershipInvalid('operation_mismatch');
    if (operation.state !== 'pending' && operation.state !== 'in_progress') {
      throw appError('OPERATION_STATE_INVALID', {
        from: operation.state,
        to: 'in_progress',
      });
    }
    return operation;
  }

  #appendResource(
    operation: OperationRecord,
    resource: StagingResourceRef,
  ): OperationRecord {
    const updated = this.#operations.updateOwnedResources({
      operationId: operation.id,
      expectedRevision: operation.revision,
      ownedResources: [...operation.ownedResources, resource],
      updatedAt: this.#clock.now(),
    });
    if (!updated.ok) throw updated.error;
    return updated.value;
  }

  #replaceResource(
    operation: OperationRecord,
    resource: StagingResourceRef,
  ): OperationRecord {
    let found = false;
    const resources = operation.ownedResources.map((existing) => {
      if (
        existing.kind === 'staging_path' &&
        existing.rootId === resource.rootId &&
        existing.relativePath === resource.relativePath &&
        existing.marker === resource.marker
      ) {
        found = true;
        return resource;
      }
      return existing;
    });
    if (!found) ownershipInvalid('staging_mismatch');
    const updated = this.#operations.updateOwnedResources({
      operationId: operation.id,
      expectedRevision: operation.revision,
      ownedResources: resources,
      updatedAt: this.#clock.now(),
    });
    if (!updated.ok) throw updated.error;
    return updated.value;
  }

  async beginStaging(
    input: { readonly operationId: OperationId; readonly marker: string },
  ): Promise<AppResult<{ readonly plan: StagingPlan; readonly handle: StagingHandle }>> {
    try {
      const operation = this.#activeOperation(input.operationId, input.marker);
      const allocated = await this.#store.allocateStaging(this.#root, {
        operationId: input.operationId,
        marker: input.marker,
      });
      if (!allocated.ok) return allocated;
      this.#appendResource(operation, allocated.value.resource);
      const created = await this.#store.createStaging(this.#root, allocated.value);
      if (!created.ok) return created;
      return { ok: true, value: { plan: allocated.value, handle: created.value } };
    } catch (error) {
      if (error instanceof AppError) return { ok: false, error };
      throw error;
    }
  }

  async writeStagingFile(
    handle: StagingHandle,
    relativePath: string,
    content: StagingWriteContent,
  ): Promise<AppResult<{ readonly relativePath: string; readonly pathKey: string; readonly size: number }>> {
    return this.#store.writeStagingFile(this.#root, handle, relativePath, content);
  }

  async scanStaging(handle: StagingHandle): Promise<AppResult<FileManifest>> {
    return this.#store.scanStaging(this.#root, handle);
  }

  async persistPublishIntent(
    handle: StagingHandle,
    input: PublishIntentInput,
  ): Promise<AppResult<PersistedPublishIntent>> {
    try {
      const operation = this.#activeOperation(handle.operationId, handle.marker);
      const existing = operation.ownedResources.find(
        (resource) =>
          resource.kind === 'staging_path' &&
          resource.rootId === this.#root.rootId &&
          resource.relativePath === handle.relativePath &&
          resource.rootId === handle.rootId &&
          resource.marker === handle.marker,
      );
      if (existing === undefined || existing.kind !== 'staging_path') {
        ownershipInvalid('staging_mismatch');
      }
      const persisted = await this.#store.persistPublishIntent(this.#root, handle, input);
      if (!persisted.ok) return persisted;
      const resource: StagingResourceRef = {
        ...existing,
        publishIntent: {
          destination: persisted.value.destination,
          manifestHash: persisted.value.manifestHash,
        },
      };
      this.#replaceResource(operation, resource);
      return persisted;
    } catch (error) {
      if (error instanceof AppError) return { ok: false, error };
      throw error;
    }
  }

  async publish(
    handle: StagingHandle,
    input?: Partial<PublishIntentInput>,
  ): Promise<AppResult<FilePublishResult>> {
    try {
      const operation = this.#activeOperation(handle.operationId, handle.marker);
      const existing = operation.ownedResources.find(
        (resource) =>
          resource.kind === 'staging_path' &&
          resource.rootId === this.#root.rootId &&
          resource.relativePath === handle.relativePath &&
          resource.marker === handle.marker,
      );
      if (existing === undefined || existing.kind !== 'staging_path' || existing.publishIntent === undefined) {
        ownershipInvalid('staging_mismatch');
      }
      const intent = existing.publishIntent as FilePublishIntent;
      if (input?.destination !== undefined && input.destination !== intent.destination) {
        ownershipInvalid('staging_mismatch');
      }
      if (
        input?.expectedManifestHash !== undefined &&
        input.expectedManifestHash !== intent.manifestHash
      ) {
        return {
          ok: false,
          error: appError('FILE_INTEGRITY_MISMATCH', { reason: 'manifest_mismatch' }),
        };
      }
      return this.#store.publishStaging(this.#root, handle, {
        destination: intent.destination,
        expectedManifestHash: intent.manifestHash,
      });
    } catch (error) {
      if (error instanceof AppError) return { ok: false, error };
      throw error;
    }
  }

  async createSnapshot(input: FileSnapshotInput): Promise<AppResult<FileSnapshotResult>> {
    const hooks: FileSnapshotJournalHooks = {
      beforeStagingCreate: async (plan) => {
        try {
          const operation = this.#activeOperation(plan.operationId, plan.marker);
          this.#appendResource(operation, plan.resource);
          return { ok: true, value: undefined };
        } catch (error) {
          if (error instanceof AppError) return { ok: false, error };
          throw error;
        }
      },
      beforePublish: async (handle, intent) => {
        try {
          const operation = this.#activeOperation(handle.operationId, handle.marker);
          const existing = operation.ownedResources.find(
            (resource) =>
              resource.kind === 'staging_path' &&
              resource.rootId === this.#root.rootId &&
              resource.relativePath === handle.relativePath &&
              resource.marker === handle.marker,
          );
          if (existing === undefined || existing.kind !== 'staging_path') {
            ownershipInvalid('staging_mismatch');
          }
          const resource: StagingResourceRef = {
            ...(existing as StagingResourceRef),
            publishIntent: intent,
          };
          this.#replaceResource(operation, resource);
          return { ok: true, value: undefined };
        } catch (error) {
          if (error instanceof AppError) return { ok: false, error };
          throw error;
        }
      },
    };
    return this.#store.createSnapshot(this.#root, input, hooks);
  }
}
