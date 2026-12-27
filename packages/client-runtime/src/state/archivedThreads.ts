import { EnvironmentId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ArchivedShellSnapshot,
  OrchestrationV2ShellSnapshot,
} from "@t3tools/contracts/orchestrationV2";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Arr from "effect/Array";
import * as Function from "effect/Function";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { msg } from "gt-i18n";

import { getArchivedSideChatsByParent } from "./archivedThreadList.ts";
import { threadKey } from "./entities.ts";
import type { EnvironmentShellState } from "./shell.ts";
import { hiddenThreadKeys, type TagFilteredEnvironment } from "./threadTagFilter.ts";

export interface ArchivedSnapshotEntry {
  readonly environmentId: EnvironmentId;
  readonly snapshot: OrchestrationV2ArchivedShellSnapshot;
}

export interface ArchivedThreadSnapshotsState {
  readonly snapshots: ReadonlyArray<ArchivedSnapshotEntry>;
  readonly error: string | null;
  readonly isLoading: boolean;
}

type ArchiveCascadeAction = "unarchive" | "delete";
type ArchiveCursor = { readonly snapshotSequence: number; readonly eventLogId: string | undefined };
type ArchiveCascadeReceipt = {
  readonly action: ArchiveCascadeAction;
  readonly sequence: number;
  readonly eventLogId: string | undefined;
};
export type ArchivedThreadActionReceipt = ScopedThreadRef & { readonly sequence: number };

function pendingArchiveThreadIds(
  environmentId: EnvironmentId,
  snapshot: OrchestrationV2ArchivedShellSnapshot,
  receipts: ReadonlyMap<ThreadId, ArchiveCascadeReceipt>,
): ReadonlySet<ThreadId> {
  const parents: Record<ArchiveCascadeAction, ScopedThreadRef[]> = { unarchive: [], delete: [] };
  const ids = new Set<ThreadId>();
  for (const [threadId, { action, sequence, eventLogId }] of receipts) {
    if (eventLogId === snapshot.eventLogId && sequence > snapshot.snapshotSequence) {
      ids.add(threadId);
      parents[action].push({ environmentId, threadId });
    }
  }
  for (const action of ["unarchive", "delete"] as const) {
    if (parents[action].length === 0) continue;
    const sideChatsByParent = getArchivedSideChatsByParent(
      [{ environmentId, snapshot }],
      parents[action],
      action,
    );
    for (const children of sideChatsByParent.values()) {
      for (const { threadId } of children) ids.add(threadId);
    }
  }
  return ids;
}

const ARCHIVED_THREADS_ENVIRONMENT_KEY_SEPARATOR = "\u001f";
const environmentIdOrder = Order.String as Order.Order<EnvironmentId>;

export function makeArchivedThreadsEnvironmentKey(
  environmentIds: ReadonlyArray<EnvironmentId>,
): string {
  return Function.pipe(environmentIds, Arr.sort(environmentIdOrder), (sortedEnvironmentIds) =>
    sortedEnvironmentIds.join(ARCHIVED_THREADS_ENVIRONMENT_KEY_SEPARATOR),
  );
}

function parseArchivedThreadsEnvironmentKey(key: string): ReadonlyArray<EnvironmentId> {
  if (key.length === 0) {
    return [];
  }
  return Function.pipe(
    key.split(ARCHIVED_THREADS_ENVIRONMENT_KEY_SEPARATOR),
    Arr.map((environmentId) => EnvironmentId.make(environmentId)),
  );
}

export function createArchivedThreadSnapshots<E>(options: {
  readonly getSnapshotAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<OrchestrationV2ArchivedShellSnapshot, E>>;
  readonly getLiveShellAtom: (environmentId: EnvironmentId) => Atom.Atom<EnvironmentShellState>;
  readonly hiddenThreadTagsAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<ReadonlyArray<string> | null>;
  /** Live threads the tag filter hides, so archived children of hidden parents stay hidden. */
  readonly hiddenThreadKeysAtom: Atom.Atom<ReadonlySet<string>>;
  /** Live threads, so archived children of loaded, visible parents stay visible. */
  readonly liveThreadRefsAtom: Atom.Atom<ReadonlyArray<ScopedThreadRef>>;
  /** Whether any connected environment hides tags, including ones outside this archive's scope. */
  readonly anyEnvironmentHidingAtom: Atom.Atom<boolean>;
  readonly labelPrefix: string;
}) {
  const cascadeReceipts = Atom.family((_environmentId: EnvironmentId) =>
    Atom.make<ReadonlyMap<ThreadId, ArchiveCascadeReceipt>>(new Map()).pipe(Atom.keepAlive),
  );
  const readSnapshot = (registry: AtomRegistry.AtomRegistry, environmentId: EnvironmentId) =>
    AsyncResult.getOrElse(registry.get(options.getSnapshotAtom(environmentId)), () => null);
  const pendingCascadeIds = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => {
      const receipts = get(cascadeReceipts(environmentId));
      if (receipts.size === 0) return null;
      const snapshot = AsyncResult.getOrElse(
        get(options.getSnapshotAtom(environmentId)),
        () => null,
      );
      return snapshot === null ? null : pendingArchiveThreadIds(environmentId, snapshot, receipts);
    }),
  );
  const archivedIdsBySnapshot = new WeakMap<
    OrchestrationV2ArchivedShellSnapshot,
    ReadonlySet<ThreadId>
  >();
  const liveIdsBySnapshot = new WeakMap<OrchestrationV2ShellSnapshot, ReadonlySet<ThreadId>>();
  const getActionBlockReason = (
    registry: AtomRegistry.AtomRegistry,
    { environmentId, threadId }: ScopedThreadRef,
    action: ArchiveCascadeAction,
    selected: ArchiveCursor | undefined,
  ) => {
    if (registry.get(pendingCascadeIds(environmentId))?.has(threadId)) {
      return msg("This conversation has left Archive.");
    }
    if (selected === undefined) return msg("Archive action unavailable");
    const { snapshotSequence: selectedSequence, eventLogId } = selected;
    const result = registry.get(options.getSnapshotAtom(environmentId));
    const snapshot = AsyncResult.getOrElse(result, () => null);
    const shell = registry.get(options.getLiveShellAtom(environmentId));
    const live = shell.status === "live" ? Option.getOrNull(shell.snapshot) : null;
    // Either read can finish first after a restart. A restored backup can reuse old sequences.
    if (snapshot !== null && snapshot.eventLogId !== eventLogId) {
      return msg("Archive action unavailable");
    }
    if (eventLogId !== undefined) {
      if (live !== null && live.eventLogId !== eventLogId) return msg("Archive action unavailable");
      if (live === null && (result.waiting || result._tag === "Failure")) {
        return msg("Archive action unavailable");
      }
    }
    if (action === "unarchive") return null;
    // The live shell can receive a restore without invalidating the archived page.
    if (
      live !== null &&
      live.snapshotSequence >
        Math.max(selectedSequence, snapshot?.snapshotSequence ?? selectedSequence)
    ) {
      let liveIds = liveIdsBySnapshot.get(live);
      if (liveIds === undefined) {
        liveIds = new Set(
          live.threads.filter(({ archivedAt }) => archivedAt === null).map(({ id }) => id),
        );
        liveIdsBySnapshot.set(live, liveIds);
      }
      if (liveIds.has(threadId)) return msg("This conversation has left Archive.");
    }
    if (snapshot === null || snapshot.snapshotSequence <= selectedSequence) return null;
    let archivedIds = archivedIdsBySnapshot.get(snapshot);
    if (archivedIds === undefined) {
      archivedIds = new Set(
        snapshot.threads.filter(({ archivedAt }) => archivedAt !== null).map(({ id }) => id),
      );
      archivedIdsBySnapshot.set(snapshot, archivedIds);
    }
    return archivedIds.has(threadId) ? null : msg("This conversation has left Archive.");
  };
  const beginAction = (
    registry: AtomRegistry.AtomRegistry,
    action: ArchiveCascadeAction,
    snapshots: ReadonlyArray<ArchivedSnapshotEntry>,
  ) => {
    const selected = new Map(
      snapshots.map(({ environmentId, snapshot: { snapshotSequence, eventLogId } }) => [
        environmentId,
        { snapshotSequence, eventLogId },
      ]),
    );
    const byEnvironment = new Map<EnvironmentId, ArchivedThreadActionReceipt[]>();
    const recordSuccess = (receipt: ArchivedThreadActionReceipt) => {
      let forEnvironment = byEnvironment.get(receipt.environmentId);
      if (forEnvironment === undefined) {
        forEnvironment = [];
        byEnvironment.set(receipt.environmentId, forEnvironment);
      }
      forEnvironment.push(receipt);
    };
    const finish = () => {
      for (const [environmentId, forEnvironment] of byEnvironment) {
        const eventLogId = selected.get(environmentId)?.eventLogId;
        const snapshot = readSnapshot(registry, environmentId);
        if (snapshot !== null && snapshot.eventLogId !== eventLogId) continue;
        const snapshotSequence = snapshot?.snapshotSequence ?? -1;
        registry.update(cascadeReceipts(environmentId), (current) => {
          const next = new Map<ThreadId, ArchiveCascadeReceipt>();
          for (const [id, receipt] of current) {
            if (receipt.eventLogId === eventLogId && receipt.sequence > snapshotSequence) {
              next.set(id, receipt);
            }
          }
          for (const { threadId, sequence } of forEnvironment) {
            if (sequence > (next.get(threadId)?.sequence ?? snapshotSequence)) {
              next.set(threadId, { action, sequence, eventLogId });
            }
          }
          return next;
        });
      }
    };
    return {
      blockReason: (ref: ScopedThreadRef) =>
        getActionBlockReason(registry, ref, action, selected.get(ref.environmentId)),
      recordSuccess,
      finish,
    };
  };
  const hasPendingCascade = (
    registry: AtomRegistry.AtomRegistry,
    refs: ReadonlyArray<ScopedThreadRef>,
  ) =>
    refs.some(({ environmentId, threadId }) =>
      registry.get(pendingCascadeIds(environmentId))?.has(threadId),
    );
  const snapshotsAtom = Atom.family((environmentKey: string) =>
    Atom.make((get): ArchivedThreadSnapshotsState => {
      const snapshots: ArchivedSnapshotEntry[] = [];
      const environments: TagFilteredEnvironment[] = [];
      let error: string | null = null;
      let isLoading = false;

      for (const environmentId of parseArchivedThreadsEnvironmentKey(environmentKey)) {
        const result = get(options.getSnapshotAtom(environmentId));
        isLoading ||= result.waiting;

        const snapshot = AsyncResult.getOrElse(result, () => null);
        if (snapshot !== null) {
          const pending = get(pendingCascadeIds(environmentId));
          snapshots.push({
            environmentId,
            snapshot: !pending?.size
              ? snapshot
              : { ...snapshot, threads: snapshot.threads.filter(({ id }) => !pending.has(id)) },
          });
        }
        // A page that has not arrived still counts, so its tags apply to children elsewhere.
        environments.push({
          environmentId,
          threads: snapshot?.threads ?? [],
          hiddenTags: get(options.hiddenThreadTagsAtom(environmentId)),
        });

        if (error === null && result._tag === "Failure") {
          error = msg("Failed to load archived threads.");
        }
      }

      // One pass over every environment's page, so archived tasks follow parents archived elsewhere.
      // Any connected machine may hide an unloaded parent, so the global flag decides, not the scope.
      const hidingAnywhere = get(options.anyEnvironmentHidingAtom);
      const live = new Set(get(options.liveThreadRefsAtom).map(threadKey));
      const hidden = hiddenThreadKeys(
        environments,
        get(options.hiddenThreadKeysAtom),
        hidingAnywhere ? live : undefined,
        hidingAnywhere,
      );
      // Unarchiving is not a shell removal, so this page is not refetched when another client
      // unarchives a thread; the thread is live again and no longer belongs here.
      const shown = (environmentId: EnvironmentId, thread: { readonly id: ThreadId }) => {
        const key = threadKey({ environmentId, threadId: thread.id });
        return !hidden.has(key) && !live.has(key);
      };
      if (
        snapshots.every(({ environmentId, snapshot }) =>
          snapshot.threads.every((thread) => shown(environmentId, thread)),
        )
      ) {
        return { snapshots, error, isLoading };
      }
      return {
        snapshots: snapshots.map(({ environmentId, snapshot }) => ({
          environmentId,
          snapshot: {
            ...snapshot,
            threads: snapshot.threads.filter((thread) => shown(environmentId, thread)),
          },
        })),
        error,
        isLoading,
      };
    }).pipe(Atom.withLabel(`${options.labelPrefix}:${environmentKey}`)),
  );
  return { snapshotsAtom, beginAction, hasPendingCascade };
}
