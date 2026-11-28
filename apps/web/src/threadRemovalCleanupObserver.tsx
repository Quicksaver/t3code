import { useEffect, useRef } from "react";
import { useAtomValue } from "@effect/atom-react";

import { reconcileAuthoritativeThreadRefs } from "./authoritativeThreadLifecycle";
import { environmentCatalog } from "./connection/catalog";
import { releaseArchivedComposerDraftUploads } from "./lib/composerDraftUploads";
import { usePreviewMiniPlayerStore } from "./previewMiniPlayerStore";
import { removePreviewThread } from "./previewStateStore";
import { useLiveEnvironmentIds, useThreadRefs } from "./state/entities";
import { threadRemovalObservationsAtom } from "./state/shell";

/**
 * Cleans up client state for threads an authoritative shell stops listing,
 * including archives by another client: releases the recreatable uploads of
 * the surviving composer draft and drops the thread's preview state.
 */
export function ThreadRemovalCleanupObserver() {
  const activeThreadRefs = useThreadRefs();
  const liveEnvironmentIds = useLiveEnvironmentIds();
  const removalObservations = useAtomValue(threadRemovalObservationsAtom);
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const catalogEnvironmentIds = catalog.isReady ? new Set(catalog.entries.keys()) : null;
  const previousActiveThreadRefs = useRef(activeThreadRefs);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Authoritative shell removals release external uploads and preview resources.
  useEffect(() => {
    const reconciliation = reconcileAuthoritativeThreadRefs({
      previousActiveThreadRefs: previousActiveThreadRefs.current,
      activeThreadRefs,
      catalogEnvironmentIds,
      liveEnvironmentIds,
      ...removalObservations,
    });
    previousActiveThreadRefs.current = reconciliation.nextActiveThreadRefs;
    for (const threadRef of reconciliation.removedThreadRefs) {
      releaseArchivedComposerDraftUploads(threadRef);
      removePreviewThread(threadRef);
      usePreviewMiniPlayerStore.getState().removeThread(threadRef);
    }
  }, [activeThreadRefs, catalogEnvironmentIds, liveEnvironmentIds, removalObservations]);

  return null;
}
