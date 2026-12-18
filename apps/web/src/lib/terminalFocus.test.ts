import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { projectActionThreadId } from "@t3tools/client-runtime/project-actions";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  hostRightPanel,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "../rightPanelStore";
import { useTerminalUiStateStore } from "../terminalUiStateStore";
import {
  consumePendingTerminalFocus,
  focusActivePanelTerminal,
  focusTerminalOnNavigation,
  focusPanelTerminalAfterClose,
  focusTerminal,
  registerTerminalFocusTarget,
  restoreFocusOnThreadEnter,
} from "./terminalFocus";

const threadRef = (threadId: string) =>
  scopeThreadRef(EnvironmentId.make("env"), ThreadId.make(threadId));

// Node has no DOM; entry only listens on the root's document for focus changes.
const enterThread = (
  ref: ReturnType<typeof threadRef>,
  ownerDocument = Object.assign(new EventTarget(), { activeElement: null as Element | null }),
) =>
  restoreFocusOnThreadEnter(ref, {
    root: {
      ownerDocument,
    } as unknown as HTMLElement,
    focusComposer: () => {},
  });

describe("focusTerminal", () => {
  it("waits for the requested terminal to mount, then consumes the request", () => {
    const ref = threadRef("pending");
    focusTerminal(ref, "b");

    const other = vi.fn(() => true);
    const unregisterOther = registerTerminalFocusTarget({
      threadRef: ref,
      terminalId: "a",
      focus: other,
    });
    const target = vi.fn(() => true);
    const unregisterTarget = registerTerminalFocusTarget({
      threadRef: ref,
      terminalId: "b",
      focus: target,
    });
    unregisterTarget();
    const remount = vi.fn(() => true);
    const unregisterRemount = registerTerminalFocusTarget({
      threadRef: ref,
      terminalId: "b",
      focus: remount,
    });

    expect(other).not.toHaveBeenCalled();
    expect(target).toHaveBeenCalledTimes(1);
    expect(remount).not.toHaveBeenCalled();
    unregisterOther();
    unregisterRemount();
  });

  it("keeps only the newest request for a thread", () => {
    const ref = threadRef("newest");
    focusTerminal(ref, "a");
    focusTerminal(ref, "b");

    const first = vi.fn(() => true);
    const unregisterFirst = registerTerminalFocusTarget({
      threadRef: ref,
      terminalId: "a",
      focus: first,
    });
    const second = vi.fn(() => true);
    const unregisterSecond = registerTerminalFocusTarget({
      threadRef: ref,
      terminalId: "b",
      focus: second,
    });

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    unregisterFirst();
    unregisterSecond();
  });

  it.each(["thread terminal", "remote panel terminal"] as const)(
    "focuses a hidden %s once it is shown",
    (control) => {
      const ref = threadRef(`shown-later-${control}`);
      const destination = {
        environmentId: EnvironmentId.make("destination"),
        projectId: ProjectId.make("focus-pending"),
        projectCwd: "/destination",
        environmentLabel: "Mac",
        label: "Run on Mac",
      };
      const remote = control === "remote panel terminal";
      const target = remote
        ? scopeThreadRef(destination.environmentId, projectActionThreadId(destination))
        : ref;
      const root = {
        ownerDocument: Object.assign(new EventTarget(), { activeElement: null }),
      } as unknown as HTMLElement;
      const enter = () => restoreFocusOnThreadEnter(ref, { root, focusComposer: () => {} });
      const leave = enter();
      if (remote) useRightPanelStore.getState().openTerminal(ref, "a", destination);
      let canFocus = false;
      const focus = vi.fn(() => canFocus);
      const unregister = registerTerminalFocusTarget({ threadRef: target, terminalId: "a", focus });

      focusTerminal(target, "a");
      leave();
      using _leave = { [Symbol.dispose]: enter() };
      canFocus = true;
      consumePendingTerminalFocus(target, "a");
      consumePendingTerminalFocus(target, "a");

      expect(focus).toHaveBeenCalledTimes(2);
      unregister();
    },
  );

  it("entering a thread with its drawer open focuses the active drawer terminal", () => {
    const ref = threadRef("entered");
    useTerminalUiStateStore.getState().ensureTerminal(ref, "a", { open: true, active: true });
    const focus = vi.fn(() => true);
    const unregister = registerTerminalFocusTarget({ threadRef: ref, terminalId: "a", focus });

    const leave = enterThread(ref);

    expect(focus).toHaveBeenCalledTimes(1);
    leave();
    unregister();
  });

  it.each(["drawer", "remote panel"] as const)("restores the %s after re-entering", (control) => {
    const ref = threadRef(`re-entered-${control}`);
    const destination = {
      environmentId: EnvironmentId.make("destination"),
      projectId: ProjectId.make("focus-return"),
      projectCwd: "/destination",
      environmentLabel: "Mac",
      label: "Run on Mac",
    };
    const remote = control === "remote panel";
    const target = remote
      ? scopeThreadRef(destination.environmentId, projectActionThreadId(destination))
      : ref;
    if (remote) useRightPanelStore.getState().openTerminal(ref, "drawer", destination);
    useTerminalUiStateStore.getState().ensureTerminal(ref, "drawer", { open: true, active: true });
    const ownerDocument = Object.assign(new EventTarget(), {
      activeElement: null as Element | null,
    });
    const element = { contains: (active: unknown) => active === element } as HTMLElement;
    const drawer = vi.fn(() => true);
    const unregisterDrawer = registerTerminalFocusTarget({
      threadRef: ref,
      terminalId: "drawer",
      focus: drawer,
    });
    const focus = vi.fn(() => {
      ownerDocument.activeElement = element;
      ownerDocument.dispatchEvent(new Event("focusin"));
      return true;
    });
    using _target = {
      [Symbol.dispose]: registerTerminalFocusTarget({
        threadRef: target,
        terminalId: remote ? "drawer" : "remembered",
        element,
        focus,
      }),
    };

    const leaveFirst = enterThread(ref, ownerDocument);
    focusTerminal(target, remote ? "drawer" : "remembered");
    focusTerminalOnNavigation(ref, "drawer");
    leaveFirst();
    drawer.mockClear();
    focus.mockClear();
    const leaveSecond = enterThread(ref, ownerDocument);

    expect(drawer).toHaveBeenCalledTimes(remote ? 0 : 1);
    expect(focus).toHaveBeenCalledTimes(remote ? 1 : 0);
    leaveSecond();
    if (remote) {
      useRightPanelStore.getState().close(ref);
      drawer.mockClear();
      focus.mockClear();
      using _leave = { [Symbol.dispose]: enterThread(ref, ownerDocument) };
      expect(drawer).toHaveBeenCalledTimes(1);
      expect(focus).not.toHaveBeenCalled();
    }
    unregisterDrawer();
  });

  it.each(["local", "remote", "hosted-remote"])(
    "focuses the %s panel terminal a closed surface falls back to",
    (kind) => {
      const ref = threadRef(`panel-fallback-${kind}`);
      const host = kind === "hosted-remote" ? threadRef("parent-panel") : ref;
      using _host =
        kind === "hosted-remote" ? { [Symbol.dispose]: hostRightPanel(ref, host) } : undefined;
      const destination =
        kind === "local"
          ? undefined
          : {
              environmentId: EnvironmentId.make("destination"),
              projectId: ProjectId.make("destination-project"),
              projectCwd: "/destination",
              environmentLabel: "Mac",
              label: "Run on Mac",
            };
      const terminalRef = destination
        ? { environmentId: destination.environmentId, threadId: projectActionThreadId(destination) }
        : ref;
      const panel = useRightPanelStore.getState();
      panel.openTerminal(ref, "a", destination);
      panel.open(ref, "diff");
      const { activeSurfaceId: diffSurfaceId } = selectThreadRightPanelState(
        useRightPanelStore.getState().byThreadKey,
        host,
      );
      const focus = vi.fn(() => true);
      using _focus = {
        [Symbol.dispose]: registerTerminalFocusTarget({
          threadRef: terminalRef,
          terminalId: "a",
          focus,
        }),
      };
      expect(diffSurfaceId).not.toBeNull();

      useRightPanelStore.getState().closeSurface(ref, diffSurfaceId!);
      focusActivePanelTerminal(ref);

      expect(focus).toHaveBeenCalledTimes(1);
    },
  );

  it("refocuses the panel terminal only when closing changed the active surface", () => {
    const ref = threadRef("panel-after-close");
    const panel = useRightPanelStore.getState();
    panel.openTerminal(ref, "a");
    const terminalSurfaceId = selectThreadRightPanelState(
      useRightPanelStore.getState().byThreadKey,
      ref,
    ).activeSurfaceId!;
    panel.open(ref, "diff");
    const diffSurfaceId = selectThreadRightPanelState(
      useRightPanelStore.getState().byThreadKey,
      ref,
    ).activeSurfaceId!;
    const focus = vi.fn(() => true);
    const unregister = registerTerminalFocusTarget({ threadRef: ref, terminalId: "a", focus });

    panel.activateSurface(ref, terminalSurfaceId);
    panel.closeSurface(ref, diffSurfaceId);
    focusPanelTerminalAfterClose(ref, terminalSurfaceId);
    expect(focus).not.toHaveBeenCalled();

    panel.open(ref, "diff");
    const reopenedDiffId = selectThreadRightPanelState(
      useRightPanelStore.getState().byThreadKey,
      ref,
    ).activeSurfaceId!;
    panel.closeSurface(ref, reopenedDiffId);
    focusPanelTerminalAfterClose(ref, reopenedDiffId);
    expect(focus).toHaveBeenCalledTimes(1);
    unregister();
  });
});
