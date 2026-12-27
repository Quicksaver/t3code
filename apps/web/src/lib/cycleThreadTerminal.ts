import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { focusDetachedPanel, focusThreadWindow } from "../detachedPanels/detachedPanelActions";
import { isDetachedPanelsSupported, isSurfaceDetached } from "../detachedPanels/detachedPanelStore";
import { selectThreadRightPanelState, useRightPanelStore } from "../rightPanelStore";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../terminalUiStateStore";
import { focusTerminal, type TerminalFocusOwner } from "./terminalFocus";

export function cycleThreadTerminal(
  threadRef: ScopedThreadRef,
  owner: TerminalFocusOwner,
  direction: "previous" | "next",
  detachedSurfaceId?: string,
): boolean {
  const drawer = useTerminalUiStateStore.getState();
  const panels = useRightPanelStore.getState();
  const drawerState = selectThreadTerminalUiState(drawer.terminalUiStateByThreadKey, threadRef);
  const panelState = selectThreadRightPanelState(panels.byThreadKey, threadRef);
  const sourceSurfaceId = detachedSurfaceId ?? panelState.activeSurfaceId;
  const activeSurface = panelState.surfaces.find((surface) => surface.id === sourceSurfaceId);
  const terminalOrder = new Map(drawerState.terminalIds.map((id, index) => [id, index]));
  const groupRank = (ids: readonly string[]) =>
    Math.min(...ids.map((id) => terminalOrder.get(id) ?? Number.POSITIVE_INFINITY));
  const terminalIds =
    owner === "drawer"
      ? drawerState.terminalGroups
          .toSorted((left, right) => groupRank(left.terminalIds) - groupRank(right.terminalIds))
          .flatMap((group) => group.terminalIds)
      : panelState.surfaces.flatMap((surface) =>
          surface.kind === "terminal" ? surface.terminalIds : [],
        );
  const activeTerminalId =
    owner === "drawer"
      ? drawerState.activeTerminalId
      : activeSurface?.kind === "terminal"
        ? activeSurface.activeTerminalId
        : null;
  const index = activeTerminalId === null ? -1 : terminalIds.indexOf(activeTerminalId);
  const terminalOpen =
    owner === "drawer"
      ? drawerState.terminalOpen
      : panelState.isOpen || detachedSurfaceId !== undefined;
  if (index === -1 || !terminalOpen) return false;
  const offset = direction === "next" ? 1 : -1;
  const terminalId = terminalIds[(index + offset + terminalIds.length) % terminalIds.length];
  if (terminalId === undefined) return false;
  if (owner === "drawer") {
    drawer.setActiveTerminal(threadRef, terminalId);
  } else {
    const surface = panelState.surfaces.find(
      (surface) => surface.kind === "terminal" && surface.terminalIds.includes(terminalId),
    );
    if (!surface) return false;
    const targetDetached = isDetachedPanelsSupported() && isSurfaceDetached(threadRef, surface.id);
    panels.activateTerminal(threadRef, surface.id, terminalId, {
      selectSurface: detachedSurfaceId === undefined || !targetDetached,
    });
    if (!targetDetached) panels.activateSurface(threadRef, surface.id);
    if (surface.id !== sourceSurfaceId) {
      if (targetDetached) focusDetachedPanel(threadRef, surface.id);
      else if (detachedSurfaceId !== undefined) focusThreadWindow(threadRef);
    }
  }
  focusTerminal(threadRef, terminalId);
  return true;
}
