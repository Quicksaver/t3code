import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import {
  previewMiniPlayerSourceKey,
  previewMiniPlayerSourceThreadRef,
  usePreviewMiniPlayerStore,
} from "../previewMiniPlayerStore";
import {
  isPreviewFileSurface,
  type RightPanelSurface,
  useRightPanelStore,
} from "../rightPanelStore";
import { revealThreadPopout } from "../threadPopoutStore";
import {
  detachedPanelWindowName,
  isDetachableSurface,
  isSurfaceDetached,
  isDetachedPanelsSupported,
  useDetachedPanelStore,
} from "./detachedPanelStore";

function closeFloatingSurface(ref: ScopedThreadRef, surface: RightPanelSurface): void {
  if (surface.kind !== "preview" && surface.kind !== "device") return;
  const players = usePreviewMiniPlayerStore.getState();
  const threadKey = scopedThreadKey(ref);
  // A side chat's browser can still float over a former host after the chat moves.
  for (const [hostKey, { source }] of Object.entries(players.byThreadKey)) {
    if (previewMiniPlayerSourceKey(source) !== surface.id) continue;
    const host = parseScopedThreadKey(hostKey);
    if (host && scopedThreadKey(previewMiniPlayerSourceThreadRef(host, source)) === threadKey) {
      players.close(host);
    }
  }
}

export function canDetachSurface(surface: RightPanelSurface): boolean {
  return isDetachedPanelsSupported() && isDetachableSurface(surface);
}

export function detachPanelSurface(ref: ScopedThreadRef, surface: RightPanelSurface): void {
  if (!canDetachSurface(surface)) return;
  if (isSurfaceDetached(ref, surface.id)) {
    focusDetachedPanel(ref, surface.id);
    return;
  }
  closeFloatingSurface(ref, surface);
  useDetachedPanelStore.getState().detach(ref, surface.id);
}

export function focusThreadWindow(ref: ScopedThreadRef): void {
  if (!revealThreadPopout(ref)) void window.desktopBridge?.revealWindow().catch(() => undefined);
}

export function dockDetachedPanel(name: string): void {
  const detached = useDetachedPanelStore.getState();
  const panel = detached.byName[name];
  if (!panel) return;
  const { threadKey, surfaceId } = panel;
  const panels = useRightPanelStore.getState();
  const surfaces = panels.byThreadKey[threadKey]?.surfaces ?? [];
  const returning = surfaces.find((entry) => entry.id === surfaceId);
  if (returning && isPreviewFileSurface(returning)) {
    // Keep the returning file if the dock already has its own reusable preview.
    const ref = parseScopedThreadKey(threadKey);
    if (
      ref &&
      surfaces.some((entry) => isPreviewFileSurface(entry) && !isSurfaceDetached(ref, entry.id))
    ) {
      panels.keepFile(ref, returning.relativePath);
    }
  }
  detached.reattach(name);
}

export function reattachPanelSurface(ref: ScopedThreadRef, surfaceId: string): void {
  dockDetachedPanel(detachedPanelWindowName(scopedThreadKey(ref), surfaceId));
  useRightPanelStore.getState().activateSurface(ref, surfaceId);
  focusThreadWindow(ref);
}

export function focusDetachedPanel(ref: ScopedThreadRef, surfaceId: string): void {
  void window.desktopBridge?.detachedPanels?.focus(
    detachedPanelWindowName(scopedThreadKey(ref), surfaceId),
  );
}
