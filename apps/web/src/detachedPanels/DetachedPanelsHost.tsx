import { useEffect } from "react";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";

import { ConfirmDialogHost } from "../components/ConfirmDialogHost";
import { QuitHoldOverlay } from "../components/QuitHoldOverlay";
import { setClipboardViewResolver } from "../hooks/useCopyToClipboard";
import { type RightPanelSurface, useRightPanelStore } from "../rightPanelStore";
import { DetachedPanelPortal } from "./DetachedPanelPortal";
import { dockDetachedPanel } from "./detachedPanelActions";
import {
  detachedPanelWindowName,
  isDetachedPanelsSupported,
  useDetachedPanelStore,
} from "./detachedPanelStore";
import {
  closeDetachedWindow,
  focusedDetachedWindow,
  openDetachedWindow,
  readDetachedWindows,
  useDetachedWindows,
} from "./detachedWindows";

type SurfaceCloser = (surface: RightPanelSurface, view: Window) => void;

// The main chat and each thread pop-out can own visible panels at the same time.
const useDetachedPanelOwnerStore = create<{
  readonly owners: ReadonlyMap<string, SurfaceCloser>;
  readonly claimed: ReadonlySet<string>;
}>(() => ({ owners: new Map(), claimed: new Set() }));

export function claimDetachedPanelOwnership(threadKey: string, close: SurfaceCloser): () => void {
  useDetachedPanelOwnerStore.setState(({ owners, claimed }) => ({
    owners: new Map(owners).set(threadKey, close),
    claimed: claimed.has(threadKey) ? claimed : new Set([...claimed, threadKey]),
  }));
  return () => {
    useDetachedPanelOwnerStore.setState((state) => {
      if (state.owners.get(threadKey) !== close) return state;
      const owners = new Map(state.owners);
      owners.delete(threadKey);
      return { owners };
    });
  };
}

const opening = new Set<string>();

async function openPanel(name: string) {
  if (opening.has(name)) return;
  opening.add(name);
  try {
    await window.desktopBridge?.allowThreadPopout(name);
    const panel = useDetachedPanelStore.getState().byName[name];
    if (!panel) {
      // Reattachment during admission leaves a one-use permission but no window to consume it.
      closeDetachedWindow(name);
      return;
    }
    if (openDetachedWindow(name, panel.bounds)) return;
  } catch (error) {
    console.error("Could not open panel window", error);
  } finally {
    opening.delete(name);
  }
  dockDetachedPanel(name);
}

/** App-lifetime owner of detached panel windows. Desktop only. */
export function DetachedPanelsHost() {
  return isDetachedPanelsSupported() ? <DetachedPanelWindows /> : null;
}

function DetachedPanelWindows() {
  const owners = useDetachedPanelOwnerStore((state) => state.owners);
  const claimed = useDetachedPanelOwnerStore((state) => state.claimed);
  // Names only: bounds change on every window move and must not re-run these effects.
  const names = useDetachedPanelStore(useShallow((state) => Object.keys(state.byName)));
  const windows = useDetachedWindows();
  const visible = useDetachedPanelStore(
    useShallow(({ byName }) =>
      Array.from(windows.values()).filter((panel) =>
        owners.has(byName[panel.name]?.threadKey ?? ""),
      ),
    ),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens and closes OS windows to match the detached panels
  useEffect(() => {
    const { byName } = useDetachedPanelStore.getState();
    const wanted = names.filter((name) => claimed.has(byName[name]?.threadKey ?? ""));
    for (const name of wanted) {
      if (!windows.has(name)) void openPanel(name);
    }
    for (const name of windows.keys()) {
      if (!wanted.includes(name)) closeDetachedWindow(name);
    }
  }, [claimed, names, windows]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- shows the owner conversation's windows and hides the rest in the desktop
  useEffect(() => {
    const { byName } = useDetachedPanelStore.getState();
    const bridge = window.desktopBridge?.detachedPanels;
    void bridge?.sync(visible.map((panel) => panel.name));
    for (const name of windowsToFocus) {
      // A request outlives neither its surface nor its conversation being the one shown.
      if (!owners.has(byName[name]?.threadKey ?? "")) windowsToFocus.delete(name);
      else if (windows.has(name)) {
        windowsToFocus.delete(name);
        void bridge?.focus(name);
      }
    }
  }, [visible, owners, windows]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to desktop window events and the right panel store
  useEffect(() => {
    const bridge = window.desktopBridge?.detachedPanels;
    if (!bridge) return;
    const stopBounds = bridge.onBoundsChanged(({ name, bounds }) => {
      useDetachedPanelStore.getState().setBounds(name, bounds);
    });
    const stopCloseRequests = bridge.onCloseRequested(requestDetachedPanelClose);
    const pruneAndReveal = (
      next: ReturnType<typeof useRightPanelStore.getState>,
      previous: ReturnType<typeof useRightPanelStore.getState>,
    ) => {
      const activation = next.surfaceActivation;
      if (activation !== null && activation !== previous.surfaceActivation) {
        const name = detachedPanelWindowName(activation.threadKey, activation.surfaceId);
        // Navigating inside a detached window replaces its surface; the window follows it.
        if (activation.replaces !== undefined) {
          const replacedName = detachedPanelWindowName(activation.threadKey, activation.replaces);
          if (replacedName in useDetachedPanelStore.getState().byName) {
            if (readDetachedWindows().get(replacedName)?.window.document.hasFocus()) {
              windowsToFocus.add(name);
            }
            useDetachedPanelStore
              .getState()
              .replaceSurface(activation.threadKey, activation.replaces, activation.surfaceId);
          }
        }
        if (name in useDetachedPanelStore.getState().byName) {
          const key = activation.threadKey;
          const userAction =
            next.userActionRevisionByThreadKey[key] !== previous.userActionRevisionByThreadKey[key];
          if (userAction && useDetachedPanelOwnerStore.getState().owners.has(key)) {
            void bridge.focus(name);
          } else {
            // An open from a workflow run leads to the thread's page, whose chat then owns the window.
            if (userAction) windowsToFocus.add(name);
            void bridge.reveal(name);
          }
        }
      }
      if (next.byThreadKey === previous.byThreadKey) return;
      const detached = useDetachedPanelStore.getState().byName;
      const threadKeys = new Set(Object.values(detached).map((panel) => panel.threadKey));
      for (const threadKey of threadKeys) {
        const after = next.byThreadKey[threadKey];
        if (after === previous.byThreadKey[threadKey]) continue;
        const surfaceIds = new Set((after?.surfaces ?? []).map((surface) => surface.id));
        useDetachedPanelStore.getState().retainSurfaces(threadKey, surfaceIds);
      }
    };
    const stopPanels = useRightPanelStore.subscribe(pruneAndReveal);
    setClipboardViewResolver(() => focusedDetachedWindow() ?? null);
    // Surfaces may have closed while the app was not running.
    const panels = useRightPanelStore.getState().byThreadKey;
    for (const threadKey of new Set(
      Object.values(useDetachedPanelStore.getState().byName).map((panel) => panel.threadKey),
    )) {
      const surfaces = panels[threadKey]?.surfaces ?? [];
      useDetachedPanelStore
        .getState()
        .retainSurfaces(threadKey, new Set(surfaces.map((surface) => surface.id)));
    }
    return () => {
      stopBounds();
      stopCloseRequests();
      stopPanels();
      setClipboardViewResolver(null);
    };
  }, []);

  // The dialog queue must outlive the ChatView that initiated a close during a thread move.
  return visible.map((detachedWindow) => (
    <DetachedPanelPortal
      key={detachedWindow.name}
      detachedWindow={detachedWindow}
      target="panelRoot"
    >
      <ConfirmDialogHost />
      <QuitHoldOverlay />
    </DetachedPanelPortal>
  ));
}

// Windows to focus once they open or their conversation is shown.
const windowsToFocus = new Set<string>();

/** A window close follows its tab's close path, confirmation included. */
function requestDetachedPanelClose(name: string) {
  const panel = useDetachedPanelStore.getState().byName[name];
  if (!panel) {
    closeDetachedWindow(name);
    return;
  }
  const closer = useDetachedPanelOwnerStore.getState().owners.get(panel.threadKey);
  const view = readDetachedWindows().get(name)?.window;
  const surface = useRightPanelStore
    .getState()
    .byThreadKey[panel.threadKey]?.surfaces.find((entry) => entry.id === panel.surfaceId);
  if (view && surface) closer?.(surface, view);
}
