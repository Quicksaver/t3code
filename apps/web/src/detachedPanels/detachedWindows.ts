import type { DesktopDetachedPanelBounds } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

import { mirrorDocumentStyles } from "../lib/mirrorDocumentStyles";
import { trackPenPresses } from "../lib/pressPointer";
import { mirrorCodeViewerElement } from "./detachedCustomElements";

// The desktop validates and clamps these against the connected displays.
const DEFAULT_WINDOW_SIZE = { width: 760, height: 680 } as const;

/** A detached panel window: a same-origin popup whose document this renderer draws into. */
export interface DetachedWindow {
  readonly name: string;
  readonly window: Window & typeof globalThis;
  /** Panel content renders here. */
  readonly panelRoot: HTMLElement;
  /** Hosted browser webviews render here, beside the panel that positions them. */
  readonly webviewRoot: HTMLElement;
  /** Floating UI (menus, tooltips, dialogs) renders here. */
  readonly portalRoot: HTMLElement;
}

interface OpenWindow extends DetachedWindow {
  readonly dispose: () => void;
}

const openWindows = new Map<string, OpenWindow>();
let snapshot: ReadonlyMap<string, DetachedWindow> = new Map();
const listeners = new Set<() => void>();

function publish() {
  snapshot = new Map(openWindows);
  for (const listener of listeners) listener();
}

function subscribeDetachedWindows(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function readDetachedWindows(): ReadonlyMap<string, DetachedWindow> {
  return snapshot;
}

export function focusedDetachedWindow() {
  for (const detached of openWindows.values()) {
    if (detached.window.document.hasFocus()) return detached.window;
  }
  return undefined;
}

export function useDetachedWindows(): ReadonlyMap<string, DetachedWindow> {
  return useSyncExternalStore(subscribeDetachedWindows, readDetachedWindows, readDetachedWindows);
}

function windowFeatures(bounds: DesktopDetachedPanelBounds | null): string {
  const { width, height } = bounds ?? DEFAULT_WINDOW_SIZE;
  return bounds
    ? `left=${bounds.x},top=${bounds.y},width=${width},height=${height}`
    : `width=${width},height=${height}`;
}

function createRoot(document: Document, attribute: string): HTMLElement {
  const element = document.createElement("div");
  element.setAttribute(attribute, "");
  return element;
}

/** Opens the named window, or returns it when already open. Desktop only. */
export function openDetachedWindow(
  name: string,
  bounds: DesktopDetachedPanelBounds | null,
): DetachedWindow | null {
  const existing = openWindows.get(name);
  if (existing && !existing.window.closed) return existing;
  // Same-origin about:blank shares this realm's globals shape.
  const child = window.open("about:blank", name, windowFeatures(bounds)) as
    | (Window & typeof globalThis)
    | null;
  if (!child) return null;
  const doc = child.document;
  trackPenPresses(doc);
  doc.title = "T3 Code";
  const stopMirroring = mirrorDocumentStyles(doc, "panel");
  mirrorCodeViewerElement(child);
  const panelRoot = createRoot(doc, "data-detached-panel-root");
  panelRoot.className = "flex h-dvh w-full flex-col overflow-hidden bg-background text-foreground";
  const webviewRoot = createRoot(doc, "data-detached-webview-root");
  webviewRoot.className = "contents";
  const portalRoot = doc.body;
  doc.body.replaceChildren(panelRoot, webviewRoot);
  const forget = () => {
    const current = openWindows.get(name);
    if (current?.window !== child) return;
    current.dispose();
    openWindows.delete(name);
    publish();
  };
  child.addEventListener("pagehide", forget);
  openWindows.set(name, {
    name,
    window: child,
    panelRoot,
    webviewRoot,
    portalRoot,
    dispose: () => {
      stopMirroring();
      child.removeEventListener("pagehide", forget);
    },
  });
  publish();
  return openWindows.get(name) ?? null;
}

export function setDetachedWindowTitle(detachedWindow: DetachedWindow, title: string): void {
  detachedWindow.window.document.title = title;
}

/** Forgets the window first, so its portals unmount, then has the desktop close it. */
export function closeDetachedWindow(name: string): void {
  const open = openWindows.get(name);
  if (open) {
    open.dispose();
    openWindows.delete(name);
    publish();
  }
  void window.desktopBridge?.detachedPanels?.close(name);
}
