import type {
  OperationFilePort,
  StagingPathInspection,
  StagingRootEntry,
} from '../../application/ports/operation-file.js';
import type { AuthorizedRoot } from './authorized-root.js';
import type { SafeFileStore } from './safe-file-store.js';

/**
 * Operation journal file-port adapter for SafeFileStore staging resources.
 * Resource paths are root-relative `.staging/<stagingId>` directories; all
 * deletion still requires matching sidecar ownership and root identity.
 */
export class SafeFileStoreOperationFilePort implements OperationFilePort {
  readonly #store: SafeFileStore;
  readonly #root: AuthorizedRoot;

  constructor(store: SafeFileStore, root: AuthorizedRoot) {
    this.#store = store;
    this.#root = root;
  }

  async inspect(input: {
    readonly rootId: string;
    readonly relativePath: string;
    readonly pathKind: 'file' | 'directory';
    readonly expectedMarker?: string;
    readonly expectedOperationId?: string;
  }): Promise<StagingPathInspection> {
    const result = await this.#store.inspectOperationResource(this.#root, input);
    if (!result.ok) throw result.error;
    return result.value;
  }

  async remove(input: {
    readonly rootId: string;
    readonly relativePath: string;
    readonly pathKind: 'file' | 'directory';
    readonly expectedMarker?: string;
    readonly expectedOperationId?: string;
  }): Promise<void> {
    const result = await this.#store.removeOperationResource(this.#root, input);
    if (!result.ok) throw result.error;
  }

  async listRoot(input: { readonly rootId: string }): Promise<readonly StagingRootEntry[]> {
    if (input.rootId !== this.#root.rootId) return [];
    const entries = await this.#store.listStagingRoot(this.#root);
    if (!entries.ok) throw entries.error;
    return entries.value.map((entry) => ({
      relativePath: `.staging/${entry.name}`,
      pathKind: entry.pathKind,
    }));
  }
}
