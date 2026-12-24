import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { type M, msg } from "gt-react";

import {
  archiveEligibleThreadEntries,
  getArchiveOutcomeNotices,
  getCompletedArchiveThreadKeys,
  withCoordinatedThreadArchiveEntries,
} from "../components/threadArchive.logic";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { readLocalApi } from "../localApi";
import { readThreadShell } from "../state/entities";
import { readEnvironmentScope } from "../state/session";
import { useThreadSelectionStore } from "../threadSelectionStore";
import type { useThreadActions } from "./useThreadActions";

export type ThreadArchiveEntry = {
  readonly threadKey: string;
  readonly threadRef: ScopedThreadRef;
};

export type CoordinatedArchiveOptions = {
  readonly confirmationMessage: (entries: readonly ThreadArchiveEntry[]) => string;
  readonly canArchive?: (entry: ThreadArchiveEntry) => boolean;
  readonly isInScope?: (entry: ThreadArchiveEntry) => boolean;
};

type ThreadArchiveActionsInput = {
  readonly archiveThread: ReturnType<typeof useThreadActions>["archiveThread"];
  readonly confirmThreadArchive: boolean;
  readonly m: M;
};

function checkArchivePermissions(entries: readonly ThreadArchiveEntry[], m: M): boolean {
  if (
    entries.every(({ threadRef }) =>
      readEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope),
    )
  )
    return true;
  toastManager.add({
    type: "error",
    title: m(msg("Thread action unavailable")),
    description: m(msg("This connection cannot change one or more of these threads.")),
  });
  return false;
}

/**
 * Shared archive policy for every web surface. The reservation pool lives in
 * the pure coordination module, so separate callers (for example the
 * sidebar and chat header) cannot race the same thread.
 */
export function createThreadArchiveActions({
  archiveThread,
  confirmThreadArchive,
  m,
}: ThreadArchiveActionsInput) {
  const confirmArchive = async (message: string) => {
    if (!confirmThreadArchive) return true;
    const api = readLocalApi();
    if (!api) return false;
    const result = await settlePromise(() => api.dialogs.confirm(message));
    return result._tag === "Success" && result.value;
  };

  const archiveThreadEntries = async (
    entries: readonly ThreadArchiveEntry[],
    options: {
      readonly canArchive?: (entry: ThreadArchiveEntry) => boolean;
      readonly onCompleted?: (threadKey: string) => void;
    } = {},
  ) => {
    const outcome = await archiveEligibleThreadEntries({
      entries,
      archive: ({ threadRef }, onArchived) => archiveThread(threadRef, { onArchived }),
      ...(options.canArchive ? { canArchive: options.canArchive } : {}),
      // Clear each row from selection as it archives: Undo can restore it
      // while later entries run, and the user may select it again.
      onArchived: ({ threadKey }) => {
        useThreadSelectionStore.getState().removeFromSelection([threadKey]);
        options.onCompleted?.(threadKey);
      },
      onSkipped: ({ threadKey }) => options.onCompleted?.(threadKey),
    });
    const notices = getArchiveOutcomeNotices({
      m,
      outcome,
      entryCount: entries.length,
      isInterrupted: isAtomCommandInterrupted,
    });
    for (const notice of notices) {
      if (notice.type === "warning") {
        toastManager.add(stackedThreadToast(notice));
        continue;
      }
      const error = squashAtomCommandFailure(notice.failure);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: notice.title,
          description: thrownErrorMessage(error, m) ?? m(msg("An error occurred.")),
        }),
      );
    }
    return outcome;
  };

  const archiveCoordinatedEntries = async (
    entries: readonly ThreadArchiveEntry[],
    options: CoordinatedArchiveOptions,
  ) => {
    await withCoordinatedThreadArchiveEntries({
      entries,
      run: async (ownedEntries, onCompleted) => {
        // Scope can change while reservations wait; widening cannot add unconfirmed targets.
        const entriesToConfirm = options.isInScope
          ? ownedEntries.filter(options.isInScope)
          : ownedEntries;
        const confirmedKeys = options.isInScope
          ? new Set(entriesToConfirm.map((entry) => entry.threadKey))
          : null;
        if (!checkArchivePermissions(entriesToConfirm, m)) return [];
        if (
          entriesToConfirm.length > 0 &&
          !(await confirmArchive(options.confirmationMessage(entriesToConfirm)))
        )
          return [];
        if (!checkArchivePermissions(entriesToConfirm, m)) return [];
        const outcome = await archiveThreadEntries(ownedEntries, {
          onCompleted,
          ...(options.canArchive || options.isInScope
            ? {
                canArchive: (entry: ThreadArchiveEntry) =>
                  (confirmedKeys === null || confirmedKeys.has(entry.threadKey)) &&
                  (options.isInScope?.(entry) ?? true) &&
                  (options.canArchive?.(entry) ?? true),
              }
            : {}),
        });
        return getCompletedArchiveThreadKeys(outcome);
      },
    });
  };

  const attemptArchive = (threadRef: ScopedThreadRef) =>
    archiveCoordinatedEntries([{ threadKey: scopedThreadKey(threadRef), threadRef }], {
      confirmationMessage: ([entry]) => {
        const thread = entry ? readThreadShell(entry.threadRef) : null;
        return thread
          ? m(msg`Archive thread "${{ title: thread.title }}"?`)
          : m(msg("Archive this thread?"));
      },
    });

  return { archiveCoordinatedEntries, attemptArchive };
}
