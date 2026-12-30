/** Result of inspecting a claimed staging resource before cleanup. */
export interface StagingPathInspection {
  readonly withinRoot: boolean;
  readonly exists: boolean;
  readonly pathKind: 'file' | 'directory' | null;
  readonly marker: string | null;
  readonly hasUnexpectedContent: boolean;
  /** Safe marker for ownership failures that must never trigger deletion. */
  readonly ownershipError?: 'STAGING_OWNERSHIP_INVALID';
  /** Sidecar records an uncommitted publish intent not yet present in journal. */
  readonly pendingPublishIntent?: boolean;
}

export interface StagingRootEntry {
  readonly relativePath: string;
  readonly pathKind: 'file' | 'directory' | null;
}

/**
 * Narrow file port for operation resource ownership and cleanup. Safe-file
 * staging integration is completed by foundation-safe-files; P1 only proves
 * ownership before removing explicitly recorded staging paths.
 */
export interface OperationFilePort {
  inspect(input: {
    readonly rootId: string;
    readonly relativePath: string;
    readonly pathKind: 'file' | 'directory';
    readonly expectedMarker?: string;
    readonly expectedOperationId?: string;
  }): Promise<StagingPathInspection>;
  remove(input: {
    readonly rootId: string;
    readonly relativePath: string;
    readonly pathKind: 'file' | 'directory';
    readonly expectedMarker?: string;
    readonly expectedOperationId?: string;
  }): Promise<void>;
  /**
   * Optional read-only enumeration of direct children under an authorized
   * staging root so reconciliation can report unowned content without
   * deleting it.
   */
  listRoot?(input: { readonly rootId: string }): Promise<readonly StagingRootEntry[]>;
}
