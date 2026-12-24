import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { APP_DISPLAY_NAME } from "~/branding";
import { BrowserSurfaceSlot } from "~/browser/BrowserSurfaceSlot";
import { useBrowserSurfaceStore } from "~/browser/browserSurfaceStore";
import { SharedTooltipProvider, SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { requestConfirmDialog } from "~/confirmDialog";
import {
  __resetClientSettingsPersistenceForTests,
  __setClientSettingsForTests,
  getClientSettings,
} from "~/hooks/useSettings";
import { useRightPanelStore } from "~/rightPanelStore";
import { act, fakeTimers, render } from "../../test/render";
import { DetachedPanelPortal } from "./DetachedPanelPortal";
import { DetachedPanelSurfaces } from "./DetachedPanelSurfaces";
import { claimDetachedPanelOwnership, DetachedPanelsHost } from "./DetachedPanelsHost";
import { detachedPanelWindowName, useDetachedPanelStore } from "./detachedPanelStore";
import { closeDetachedWindow, openDetachedWindow, readDetachedWindows } from "./detachedWindows";

function createPanelDocument() {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const doc = frame.contentDocument!;
  const view = doc.defaultView!;
  const panelRoot = doc.createElement("div");
  const webviewRoot = doc.createElement("div");
  const portalRoot = doc.createElement("div");
  doc.body.append(panelRoot, webviewRoot, portalRoot);
  const detachedWindow = { name: "panel", window: view, panelRoot, webviewRoot, portalRoot };

  return {
    doc,
    view,
    panelRoot,
    renderPanel(children: ReactNode) {
      return render(
        <SharedTooltipProvider>
          <DetachedPanelPortal detachedWindow={detachedWindow} target="panelRoot">
            {children}
          </DetachedPanelPortal>
        </SharedTooltipProvider>,
      );
    },
    movePointerTo(trigger: HTMLElement, from: HTMLElement | null = null) {
      const init = { bubbles: true, pointerType: "mouse" };
      from?.dispatchEvent(new view.PointerEvent("pointerout", { ...init, relatedTarget: trigger }));
      trigger.dispatchEvent(new view.PointerEvent("pointerover", { ...init, relatedTarget: from }));
      trigger.dispatchEvent(new view.PointerEvent("pointermove", init));
    },
    expectDescription(trigger: HTMLElement, description: string) {
      return vi.waitFor(() => {
        const id = trigger.getAttribute("aria-describedby");
        expect(id).toBeTruthy();
        const popup = doc.getElementById(id!);
        expect(popup?.textContent).toBe(description);
        expect(portalRoot.querySelector('[data-slot="tooltip-popup"]')).toBe(popup);
        return popup!;
      });
    },
    [Symbol.dispose]: () => frame.remove(),
  };
}

it("keeps both threads' panels and routes a pending close through a window handoff", async () => {
  using first = createPanelDocument();
  using second = createPanelDocument();
  const ref = (id: string) => scopeThreadRef(EnvironmentId.make("env"), ThreadId.make(id));
  const a = ref("a");
  const b = ref("b");
  const nameA = detachedPanelWindowName(scopedThreadKey(a), "files");
  const nameB = detachedPanelWindowName(scopedThreadKey(b), "files");
  using open = vi
    .spyOn(window, "open")
    .mockImplementation((_, name) => (name === nameA ? first.view : second.view));
  const sync = vi.fn();
  const focus = vi.fn();
  const reveal = vi.fn();
  const onCloseRequested = vi.fn((_listener: (name: string) => void) => () => {});
  vi.stubGlobal("desktopBridge", {
    allowThreadPopout: vi.fn(),
    onQuitShortcut: () => () => {},
    detachedPanels: {
      sync,
      focus,
      reveal,
      close: vi.fn(),
      onCloseRequested,
      onBoundsChanged: () => () => {},
    },
  });
  const panels = useRightPanelStore.getState();
  const detached = useDetachedPanelStore.getState();
  const original = vi.fn();
  const other = vi.fn();
  const releaseA = claimDetachedPanelOwnership(scopedThreadKey(a), original);
  const releaseB = claimDetachedPanelOwnership(scopedThreadKey(b), other);
  using _cleanup = {
    [Symbol.dispose]() {
      releaseA();
      releaseB();
      closeDetachedWindow(nameA);
      closeDetachedWindow(nameB);
      useDetachedPanelStore.setState(detached);
      useRightPanelStore.setState(panels);
      vi.unstubAllGlobals();
    },
  };
  for (const thread of [a, b]) {
    panels.open(thread, "files");
    detached.detach(thread, "files");
  }
  await using _screen = await render(<DetachedPanelsHost />);
  await vi.waitFor(() => expect(sync).toHaveBeenLastCalledWith([nameA, nameB]));
  const before = readDetachedWindows().get(nameA);
  const current = vi.fn();
  let confirmation: Promise<boolean> | undefined;
  let hiddenConfirmation: Promise<boolean> | undefined;
  await act(() => {
    confirmation = requestConfirmDialog("Close?", undefined, first.view);
    hiddenConfirmation = requestConfirmDialog("Close other?", undefined, second.view);
  });
  let releaseCurrent: (() => void) | undefined;
  using _owner = { [Symbol.dispose]: () => releaseCurrent?.() };
  await act(() => {
    releaseCurrent = claimDetachedPanelOwnership(scopedThreadKey(a), current);
    releaseA();
  });
  expect(sync).toHaveBeenLastCalledWith([nameA, nameB]);
  await act(() => {
    onCloseRequested.mock.lastCall![0](nameA);
    expect(current).toHaveBeenCalledWith(expect.objectContaining({ id: "files" }), first.view);
    expect(original).not.toHaveBeenCalled();
    expect(other).not.toHaveBeenCalled();
    panels.open(a, "files");
    panels.revealSurface(a, "files");
    expect(focus).toHaveBeenCalledExactlyOnceWith(nameA);
    expect(reveal).toHaveBeenCalledExactlyOnceWith(nameA);
    releaseB();
  });
  expect(sync).toHaveBeenLastCalledWith([nameA]);
  expect(readDetachedWindows().has(nameB)).toBe(true);
  await expect(hiddenConfirmation).resolves.toBe(false);
  expect(readDetachedWindows().get(nameA)).toBe(before);
  expect(open).toHaveBeenCalledTimes(2);
  const confirm = [...first.doc.querySelectorAll("button")].find(
    (button) => button.textContent === "Confirm",
  );
  expect(confirm).toBeDefined();
  await act(() => confirm!.click());
  await expect(confirmation).resolves.toBe(true);
  // Opened where the thread has no panel, such as a workflow run, which then leads to its page.
  panels.open(b, "files");
  expect(focus).not.toHaveBeenCalledWith(nameB);
  let releaseShown: (() => void) | undefined;
  using _shown = { [Symbol.dispose]: () => releaseShown?.() };
  await act(() => {
    releaseShown = claimDetachedPanelOwnership(scopedThreadKey(b), other);
  });
  expect(sync).toHaveBeenLastCalledWith([nameA, nameB]);
  expect(focus).toHaveBeenLastCalledWith(nameB);
});

it("masks private text and the native title of a detached panel in broadcast mode", async () => {
  using panel = createPanelDocument();
  using _open = vi.spyOn(window, "open").mockReturnValue(panel.view);
  const threadRef = scopeThreadRef(EnvironmentId.make("env"), ThreadId.make("private"));
  const name = detachedPanelWindowName(scopedThreadKey(threadRef), "files");
  const detached = useDetachedPanelStore.getState();
  using _cleanup = {
    [Symbol.dispose]() {
      closeDetachedWindow(name);
      useDetachedPanelStore.setState(detached);
      __resetClientSettingsPersistenceForTests();
    },
  };
  __setClientSettingsForTests({ ...getClientSettings(), broadcastMode: true });
  detached.detach(threadRef, "files");
  openDetachedWindow(name, null);
  await using _screen = await render(
    <DetachedPanelSurfaces
      threadRef={threadRef}
      surfaces={[{ id: "files", kind: "files" }]}
      threadTitle="Private thread"
      terminalLabelsById={new Map()}
      onClose={vi.fn()}
      onKeyDown={() => false}
      renderSurface={() => <p>person@example.com</p>}
    />,
  );
  expect(panel.doc.title).toBe(APP_DISPLAY_NAME);
  expect(panel.view.CSS.highlights.get("broadcast")?.size).toBeGreaterThan(0);
});

it("hosts the webview in a detached browser panel", async () => {
  using panel = createPanelDocument();
  panel.panelRoot.style.cssText = "display: grid; width: 120px; height: 100px";
  await using _screen = await panel.renderPanel(
    <BrowserSurfaceSlot tabId="detached-tab" visible />,
  );
  expect(panel.panelRoot.querySelector("[data-browser-surface-slot]")).not.toBeNull();
  expect(useBrowserSurfaceStore.getState().byTabId["detached-tab"]?.visible).toBe(true);
});

it("links a shared tooltip in the detached document when a wrapped button receives keyboard focus", async () => {
  using panel = createPanelDocument();
  await using _screen = await panel.renderPanel(
    <SharedTooltipTrigger label="Detached description" render={<span />}>
      <button type="button">Detached action</button>
    </SharedTooltipTrigger>,
  );

  await userEvent.keyboard("{Tab}");
  expect(panel.doc.activeElement).toBe(panel.panelRoot.querySelector("button"));
  await panel.expectDescription(panel.panelRoot.querySelector("span")!, "Detached description");
});

it("restores an enclosing shared tooltip when the pointer leaves a nested detached trigger", async () => {
  using panel = createPanelDocument();
  await using _screen = await panel.renderPanel(
    <SharedTooltipTrigger label="Panel description" render={<div data-trigger="outer" />}>
      <SharedTooltipTrigger label="Action description" render={<button type="button" />}>
        Detached action
      </SharedTooltipTrigger>
    </SharedTooltipTrigger>,
  );
  const outer = panel.panelRoot.querySelector<HTMLElement>('[data-trigger="outer"]')!;
  const inner = panel.panelRoot.querySelector("button")!;
  panel.movePointerTo(outer);
  await panel.expectDescription(outer, "Panel description");
  panel.movePointerTo(inner, outer);
  await panel.expectDescription(inner, "Action description");
  panel.movePointerTo(outer, inner);
  await panel.expectDescription(outer, "Panel description");
});

it("keeps a shared tooltip open when the pointer returns to its detached trigger", async () => {
  using panel = createPanelDocument();
  await using _screen = await panel.renderPanel(
    <SharedTooltipTrigger label="Detached description" render={<button type="button" />}>
      Detached action
    </SharedTooltipTrigger>,
  );

  const trigger = panel.panelRoot.querySelector("button")!;
  panel.movePointerTo(trigger);
  const popup = await panel.expectDescription(trigger, "Detached description");

  using _timers = fakeTimers();
  await act(async () => {
    popup.dispatchEvent(
      new panel.view.MouseEvent("mouseout", { bubbles: true, relatedTarget: trigger }),
    );
    vi.advanceTimersByTime(100);
  });
  expect(trigger.getAttribute("aria-describedby")).toBe(popup.id);
});
