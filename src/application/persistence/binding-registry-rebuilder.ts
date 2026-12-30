import type { AppResult } from '../../shared/errors/index.js';
import type {
  NativeSessionId,
  NodeId,
  OperationId,
  WorkflowId,
} from '../../shared/ids.js';
import type { WorkflowLifecycle } from '../../shared/vocabulary.js';
import { appError } from '../../shared/errors/index.js';
import type { Clock } from '../ports/clock.js';
import type { SessionBindingRepository, WorkflowIndexRepository } from './repositories.js';

export interface AuthorizedWorkflowSnapshot {
  readonly workflowId: WorkflowId;
  readonly workspaceId: string;
  readonly title: string;
  readonly lifecycle: WorkflowLifecycle;
  readonly rootPath: string;
  readonly nodes: readonly {
    readonly nodeId: NodeId;
    readonly nativeSessionId: NativeSessionId | null;
  }[];
}

export interface AuthorizedWorkflowReader {
  readRoot(rootPath: string): Promise<AppResult<readonly AuthorizedWorkflowSnapshot[]>>;
}

export interface BindingRegistryRebuilderOptions {
  readonly globalBindings: SessionBindingRepository;
  readonly workflowIndex: WorkflowIndexRepository;
  readonly workflowReader: AuthorizedWorkflowReader;
  readonly clock: Clock;
  readonly pathKeyFor: (rootPath: string) => string;
}

export interface BindingConflict {
  readonly nativeSessionId: NativeSessionId;
  readonly occurrences: readonly {
    readonly workflowId: WorkflowId;
    readonly nodeId: NodeId;
    readonly rootPath: string;
  }[];
}

export interface BindingRebuildReport {
  readonly complete: boolean;
  readonly scannedRoots: number;
  readonly indexedWorkflows: number;
  readonly indexedBindings: number;
  readonly missingRoots: number;
  readonly conflicts: readonly BindingConflict[];
}

export interface RebuildBindingsInput {
  readonly authorizedRoots: readonly string[];
  readonly knownRoots?: readonly string[];
}

const REBUILD_OPERATION_SENTINEL = '00000000-0000-4000-8000-000000000000' as OperationId;

/**
 * Explicit rebuild over caller-authorized workflow roots only. Incomplete
 * coverage or duplicate cross-workflow bindings leave the registry marked
 * incomplete so new bindings are refused until a clean rebuild succeeds.
 */
export class BindingRegistryRebuilder {
  readonly #globalBindings: SessionBindingRepository;
  readonly #workflowIndex: WorkflowIndexRepository;
  readonly #workflowReader: AuthorizedWorkflowReader;
  readonly #clock: Clock;
  readonly #pathKeyFor: (rootPath: string) => string;

  constructor(options: BindingRegistryRebuilderOptions) {
    this.#globalBindings = options.globalBindings;
    this.#workflowIndex = options.workflowIndex;
    this.#workflowReader = options.workflowReader;
    this.#clock = options.clock;
    this.#pathKeyFor = options.pathKeyFor;
  }

  #markIncomplete(missingRoots: number): AppResult<never> {
    const now = this.#clock.now();
    const state = this.#globalBindings.setRegistryState(
      { complete: false, missingRoots },
      now,
    );
    if (!state.ok) return state;
    return {
      ok: false,
      error: appError('BINDING_REGISTRY_INCOMPLETE', { missingRoots }),
    };
  }

  async rebuild(input: RebuildBindingsInput): Promise<AppResult<BindingRebuildReport>> {
    const authorizedKeys = new Map<string, string>();
    for (const root of input.authorizedRoots) {
      authorizedKeys.set(this.#pathKeyFor(root), root);
    }
    const knownRoots = input.knownRoots ?? input.authorizedRoots;
    let missingRoots = 0;
    for (const root of knownRoots) {
      if (!authorizedKeys.has(this.#pathKeyFor(root))) missingRoots += 1;
    }
    if (missingRoots > 0) return this.#markIncomplete(missingRoots);

    const snapshots: AuthorizedWorkflowSnapshot[] = [];
    for (const root of authorizedKeys.values()) {
      const read = await this.#workflowReader.readRoot(root);
      if (!read.ok) {
        this.#globalBindings.setRegistryState(
          { complete: false, missingRoots: Math.max(1, missingRoots) },
          this.#clock.now(),
        );
        return read;
      }
      snapshots.push(...read.value);
    }

    const now = this.#clock.now();
    let indexedWorkflows = 0;
    for (const snapshot of snapshots) {
      const upserted = this.#workflowIndex.upsert({
        workflowId: snapshot.workflowId,
        workspaceId: snapshot.workspaceId,
        rootPath: snapshot.rootPath,
        pathKey: this.#pathKeyFor(snapshot.rootPath),
        labelCache: snapshot.title,
        lifecycleCache: snapshot.lifecycle,
        lastOpenedAt: now,
        updatedAt: now,
      });
      if (!upserted.ok) return upserted;
      indexedWorkflows += 1;
    }

    const occurrences = new Map<
      NativeSessionId,
      { workflowId: WorkflowId; nodeId: NodeId; rootPath: string }[]
    >();
    for (const snapshot of snapshots) {
      for (const node of snapshot.nodes) {
        if (node.nativeSessionId === null) continue;
        const list = occurrences.get(node.nativeSessionId) ?? [];
        list.push({
          workflowId: snapshot.workflowId,
          nodeId: node.nodeId,
          rootPath: snapshot.rootPath,
        });
        occurrences.set(node.nativeSessionId, list);
      }
    }
    const conflicts: BindingConflict[] = [];
    for (const [nativeSessionId, list] of occurrences) {
      if (list.length > 1) conflicts.push({ nativeSessionId, occurrences: list });
    }
    if (conflicts.length > 0) {
      const state = this.#globalBindings.setRegistryState(
        { complete: false, missingRoots: 0 },
        now,
      );
      if (!state.ok) return state;
      return {
        ok: true,
        value: {
          complete: false,
          scannedRoots: authorizedKeys.size,
          indexedWorkflows,
          indexedBindings: 0,
          missingRoots: 0,
          conflicts,
        },
      };
    }

    const bindings = snapshots.flatMap((snapshot) =>
      snapshot.nodes
        .filter(
          (
            node,
          ): node is {
            readonly nodeId: NodeId;
            readonly nativeSessionId: NativeSessionId;
          } => node.nativeSessionId !== null,
        )
        .map((node) => ({
          nativeSessionId: node.nativeSessionId,
          workflowId: snapshot.workflowId,
          nodeId: node.nodeId,
          operationId: REBUILD_OPERATION_SENTINEL,
          createdAt: now,
        })),
    );
    const replaced = this.#globalBindings.replaceAll({ bindings, updatedAt: now });
    if (!replaced.ok) {
      this.#globalBindings.setRegistryState({ complete: false, missingRoots: 0 }, now);
      return replaced;
    }
    const completed = this.#globalBindings.setRegistryState(
      { complete: true, missingRoots: 0 },
      now,
    );
    if (!completed.ok) return completed;
    return {
      ok: true,
      value: {
        complete: true,
        scannedRoots: authorizedKeys.size,
        indexedWorkflows,
        indexedBindings: bindings.length,
        missingRoots: 0,
        conflicts: [],
      },
    };
  }
}
