import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  threadRuntimeCanArchive,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { msg, part, plural, useMessages } from "gt-react";
import { useRef, useState } from "react";
import type { OlderSettledScope } from "@t3tools/client-runtime/state/threads";

import type { useThreadActions } from "./useThreadActions";
import { readHiddenThreadKeys, readThreadShell, readVisibleThreadShells } from "../state/entities";
import {
  canArchiveSettledSidebarThread,
  isSidebarThreadInScope,
  listedArchiveScopeThreads,
} from "../components/SidebarArchiveControls.logic";
import { createThreadArchiveActions, type ThreadArchiveEntry } from "./createThreadArchiveActions";
import { toastManager } from "../components/ui/toast";

export type SidebarArchiveEntry = ThreadArchiveEntry;

type SidebarArchiveActionsInput = {
  readonly archiveThread: ReturnType<typeof useThreadActions>["archiveThread"];
  readonly loadSettledThreads: () => Promise<{
    readonly threads: readonly EnvironmentThreadShell[];
    readonly release: () => void;
  }>;
  readonly confirmThreadArchive: boolean;
  readonly settledScopesRef: { readonly current: readonly OlderSettledScope[] };
};

/**
 * Adds the default sidebar's bulk and settled-membership policies to the
 * shared archive lifecycle. Keeping those policies out of the upstream-owned
 * sidebar component limits future reconciliations to its integration points.
 */
export function useSidebarArchiveActions({
  archiveThread,
  loadSettledThreads,
  confirmThreadArchive,
  settledScopesRef,
}: SidebarArchiveActionsInput) {
  const m = useMessages();
  const { archiveCoordinatedEntries, attemptArchive } = createThreadArchiveActions({
    m,
    archiveThread,
    confirmThreadArchive,
  });

  const archiveSelectedEntries = (entries: readonly SidebarArchiveEntry[]) =>
    archiveCoordinatedEntries(entries, {
      confirmationMessage: (ownedEntries) => {
        const count = ownedEntries.length;
        return m(
          msg`${plural({ count }, { "=1": part`Archive ${{ count }} thread?`, other: part`Archive ${{ count }} threads?` })}`,
        );
      },
      canArchive: ({ threadRef }) => threadRuntimeCanArchive(readThreadShell(threadRef)?.runtime),
    });

  const archiveLoadedThreads = async (threads: readonly EnvironmentThreadShell[]) => {
    const isInScope = ({ threadRef }: ThreadArchiveEntry) => {
      const shell = readThreadShell(threadRef);
      return (
        shell !== null &&
        !readHiddenThreadKeys().has(threadKey(threadRef)) &&
        (shell.handoff?.state !== "departed" ||
          listedArchiveScopeThreads(readVisibleThreadShells(), settledScopesRef.current).some(
            (thread) =>
              thread.environmentId === threadRef.environmentId && thread.id === threadRef.threadId,
          )) &&
        isSidebarThreadInScope(
          { environmentId: threadRef.environmentId, projectId: shell.projectId },
          settledScopesRef.current,
        )
      );
    };
    const entries = threads
      .map((thread) => {
        const threadRef = scopeThreadRef(thread.environmentId, thread.id);
        return { threadKey: scopedThreadKey(threadRef), threadRef };
      })
      .filter(isInScope);
    if (entries.length === 0) {
      toastManager.add({ type: "info", title: m(msg("No settled threads to archive")) });
      return;
    }
    await archiveCoordinatedEntries(entries, {
      isInScope,
      confirmationMessage: (ownedEntries) => {
        const count = ownedEntries.length;
        return m(
          msg`${plural({ count }, { "=1": part`Archive all ${{ count }} settled thread?`, other: part`Archive all ${{ count }} settled threads?` })}`,
        );
      },
      canArchive: ({ threadRef }) =>
        canArchiveSettledSidebarThread({
          environmentId: threadRef.environmentId,
          scopes: settledScopesRef.current,
          shell: readThreadShell(threadRef),
          now: new Date().toISOString(),
        }),
    });
  };

  const [isArchivingAllSettled, setIsArchivingAllSettled] = useState(false);
  const archivingAllSettledRef = useRef(false);
  const archiveAllSettled = async () => {
    if (archivingAllSettledRef.current) return;
    archivingAllSettledRef.current = true;
    setIsArchivingAllSettled(true);
    try {
      const loaded = await loadSettledThreads();
      await archiveLoadedThreads(loaded.threads).finally(loaded.release);
    } catch (error) {
      toastManager.add({
        type: "error",
        title: m(msg("Could not archive settled threads")),
        description: thrownErrorMessage(error, m) ?? m(msg("An error occurred.")),
      });
    }
    archivingAllSettledRef.current = false;
    setIsArchivingAllSettled(false);
  };

  return {
    archiveAllSettled,
    archiveSelectedEntries,
    attemptArchive,
    isArchivingAllSettled,
  };
}
