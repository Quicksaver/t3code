import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { projectActionThreadId } from "@t3tools/client-runtime/project-actions";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";

import {
  detachedPanelWindowName,
  useDetachedPanelStore,
} from "../detachedPanels/detachedPanelStore";
import { selectThreadRightPanelState, useRightPanelStore } from "../rightPanelStore";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../terminalUiStateStore";
import { cycleThreadTerminal } from "./cycleThreadTerminal";
import { registerTerminalFocusTarget } from "./terminalFocus";

const available = () => true;

const destination = {
  environmentId: EnvironmentId.make("remote"),
  environmentLabel: "Remote",
  projectId: ProjectId.make("project"),
  projectCwd: "/remote/project",
  label: "Remote action",
};

function setup() {
  useTerminalUiStateStore.setState({
    terminalUiStateByThreadKey: {},
    suppressedTerminalIdsByThreadKey: {},
    serverObservationsByThreadKey: {},
  });
  useRightPanelStore.setState({ byThreadKey: {} });
  return scopeThreadRef(EnvironmentId.make("local"), ThreadId.make("cycle"));
}

it("cycles drawer tabs and split panes in display order, wraps both ways, and focuses the target", () => {
  const ref = setup();
  const drawer = useTerminalUiStateStore.getState();
  drawer.newTerminal(ref, "a");
  drawer.newTerminal(ref, "b");
  drawer.setActiveTerminal(ref, "a");
  drawer.splitTerminal(ref, "c");
  drawer.newTerminal(ref, "z");
  drawer.reconcileTerminalIds(ref, ["z", "c", "b", "a"]);
  let focused: string | null = null;
  const unregister = ["a", "c", "b", "z"].map((terminalId) =>
    registerTerminalFocusTarget({
      threadRef: ref,
      terminalId,
      focus: () => {
        focused = terminalId;
        return true;
      },
    }),
  );
  try {
    drawer.setActiveTerminal(ref, "a");
    for (const expected of ["c", "b", "z", "a"]) {
      expect(cycleThreadTerminal(ref, "drawer", "next", available)).toBe(true);
      expect(
        selectThreadTerminalUiState(
          useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
          ref,
        ).activeTerminalId,
      ).toBe(expected);
      expect(focused).toBe(expected);
    }
    cycleThreadTerminal(ref, "drawer", "previous", available);
    expect(focused).toBe("z");
    const remoteRef = scopeThreadRef(EnvironmentId.make("remote"), ref.threadId);
    expect(cycleThreadTerminal(remoteRef, "drawer", "next", available)).toBe(false);
    drawer.setTerminalOpen(ref, false);
    expect(cycleThreadTerminal(ref, "drawer", "next", available)).toBe(false);
  } finally {
    for (const dispose of unregister) dispose();
  }
});

it("cycles panel terminal surfaces and splits without changing the drawer", () => {
  const ref = setup();
  const drawer = useTerminalUiStateStore.getState();
  drawer.newTerminal(ref, "drawer");
  const panels = useRightPanelStore.getState();
  panels.openTerminal(ref, "a");
  const firstSurfaceId = selectThreadRightPanelState(
    useRightPanelStore.getState().byThreadKey,
    ref,
  ).activeSurfaceId!;
  panels.splitTerminal(ref, firstSurfaceId, "b");
  panels.openFile(ref, "notes.md");
  expect(cycleThreadTerminal(ref, "right-panel", "next", available)).toBe(false);
  panels.openTerminal(ref, "c");
  for (const [direction, expected] of [
    ["next", "a"],
    ["previous", "c"],
    ["previous", "b"],
  ] as const) {
    expect(cycleThreadTerminal(ref, "right-panel", direction, available)).toBe(true);
    const state = selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ref);
    const active = state.surfaces.find((surface) => surface.id === state.activeSurfaceId);
    expect(active).toMatchObject({ kind: "terminal", activeTerminalId: expected });
  }
  expect(
    selectThreadTerminalUiState(useTerminalUiStateStore.getState().terminalUiStateByThreadKey, ref)
      .activeTerminalId,
  ).toBe("drawer");
  panels.close(ref);
  expect(cycleThreadTerminal(ref, "right-panel", "next", available)).toBe(false);
});

it("cycles local and destination-owned terminals with a shared pane ID", () => {
  const thread = setup();
  const remote = scopeThreadRef(destination.environmentId, projectActionThreadId(destination));
  const panels = useRightPanelStore.getState();
  panels.openTerminal(thread, "shared");
  panels.openTerminal(thread, "action", destination);
  panels.splitTerminal(thread, "terminal:action", "shared");
  panels.activateSurface(thread, "terminal:shared");

  let focused: [typeof thread, string] | undefined;
  const targets = [
    [thread, "shared"],
    [remote, "action"],
    [remote, "shared"],
  ] as const;
  const unregister = targets.map(([threadRef, terminalId]) =>
    registerTerminalFocusTarget({
      threadRef,
      terminalId,
      focus: () => {
        focused = [threadRef, terminalId];
        return true;
      },
    }),
  );
  try {
    for (const expected of [
      [remote, "action"],
      [remote, "shared"],
      [thread, "shared"],
    ]) {
      expect(cycleThreadTerminal(thread, "right-panel", "next", available)).toBe(true);
      expect(focused).toEqual(expected);
    }
    panels.activateSurface(thread, "terminal:action");
    const destinationOnly = (id: EnvironmentId) => id === destination.environmentId;
    expect(cycleThreadTerminal(thread, "right-panel", "next", destinationOnly)).toBe(true);
    expect(focused).toEqual([remote, "action"]);
    expect(cycleThreadTerminal(thread, "right-panel", "previous", destinationOnly)).toBe(true);
    expect(focused).toEqual([remote, "shared"]);
  } finally {
    for (const dispose of unregister) dispose();
  }
});

it.each(["missing grant", "missing project"])(
  "cycles past a saved destination terminal with a %s",
  (unavailable) => {
    const thread = setup();
    const panels = useRightPanelStore.getState();
    panels.openTerminal(thread, "before");
    panels.openTerminal(thread, "action", destination);
    panels.openTerminal(thread, "after");
    panels.activateSurface(thread, "terminal:before");
    const canUse = (environmentId: EnvironmentId, projectId?: ProjectId) =>
      unavailable === "missing grant"
        ? environmentId !== destination.environmentId
        : projectId !== destination.projectId;
    const active = () =>
      selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, thread)
        .activeSurfaceId;

    expect(cycleThreadTerminal(thread, "right-panel", "next", canUse)).toBe(true);
    expect(active()).toBe("terminal:after");
    expect(cycleThreadTerminal(thread, "right-panel", "previous", canUse)).toBe(true);
    expect(active()).toBe("terminal:before");
    panels.activateSurface(thread, "terminal:action");
    expect(cycleThreadTerminal(thread, "right-panel", "next", canUse)).toBe(true);
    expect(active()).toBe("terminal:after");
  },
);

it("cycles across terminal windows and preserves the docked tab between detached terminals", () => {
  const ref = setup();
  const panels = useRightPanelStore.getState();
  const panelState = () =>
    selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ref);
  panels.openTerminal(ref, "a", destination);
  const splitSurfaceId = panelState().activeSurfaceId!;
  panels.splitTerminal(ref, splitSurfaceId, "b");
  panels.openTerminal(ref, "c");
  const singleSurfaceId = panelState().activeSurfaceId!;
  panels.close(ref);
  const detached = useDetachedPanelStore.getState();
  detached.detach(ref, splitSurfaceId);
  const focus = vi.fn(async () => {});
  const revealWindow = vi.fn(async () => {});
  const focusRemotePane = vi.fn(() => true);
  const unregister = registerTerminalFocusTarget({
    threadRef: scopeThreadRef(destination.environmentId, projectActionThreadId(destination)),
    terminalId: "a",
    focus: focusRemotePane,
  });
  vi.stubGlobal("window", { desktopBridge: { detachedPanels: { focus }, revealWindow } });
  try {
    expect(cycleThreadTerminal(ref, "right-panel", "previous", available, splitSurfaceId)).toBe(
      true,
    );
    expect(focusRemotePane).toHaveBeenCalledOnce();
    expect(panelState()).toMatchObject({ isOpen: false, activeSurfaceId: singleSurfaceId });
    expect(panelState().surfaces.find((surface) => surface.id === splitSurfaceId)).toMatchObject({
      activeTerminalId: "a",
    });

    expect(cycleThreadTerminal(ref, "right-panel", "previous", available, splitSurfaceId)).toBe(
      true,
    );
    expect(panelState()).toMatchObject({ isOpen: true, activeSurfaceId: singleSurfaceId });
    expect(revealWindow).toHaveBeenCalledOnce();
    expect(focus).not.toHaveBeenCalled();

    detached.detach(ref, singleSurfaceId);
    panels.close(ref);
    expect(cycleThreadTerminal(ref, "right-panel", "next", available, singleSurfaceId)).toBe(true);
    expect(panelState().isOpen).toBe(false);
    expect(focus).toHaveBeenCalledExactlyOnceWith(
      detachedPanelWindowName(scopedThreadKey(ref), splitSurfaceId),
    );

    panels.openFile(ref, "notes.md");
    const fileSurfaceId = panelState().activeSurfaceId;
    expect(cycleThreadTerminal(ref, "right-panel", "next", available, splitSurfaceId)).toBe(true);
    expect(panelState()).toMatchObject({ isOpen: true, activeSurfaceId: fileSurfaceId });
    expect(panelState().surfaces.find((surface) => surface.id === splitSurfaceId)).toMatchObject({
      activeTerminalId: "b",
    });
    expect(cycleThreadTerminal(ref, "right-panel", "next", available, splitSurfaceId)).toBe(true);
    expect(panelState()).toMatchObject({ isOpen: true, activeSurfaceId: fileSurfaceId });
    expect(focus).toHaveBeenLastCalledWith(
      detachedPanelWindowName(scopedThreadKey(ref), singleSurfaceId),
    );
    panels.closeSurface(ref, splitSurfaceId);
    expect(cycleThreadTerminal(ref, "right-panel", "next", available, singleSurfaceId)).toBe(true);
    expect(panelState()).toMatchObject({ isOpen: true, activeSurfaceId: fileSurfaceId });
  } finally {
    unregister();
    vi.unstubAllGlobals();
    useDetachedPanelStore.setState({ byName: {} });
  }
});
