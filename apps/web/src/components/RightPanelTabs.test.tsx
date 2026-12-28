import { describe, expect, it, vi } from "vite-plus/test";

function shortcutEvent(
  key: string,
  overrides: Partial<Parameters<typeof surfaceShortcutActionForKey>[1]> = {},
): Parameters<typeof surfaceShortcutActionForKey>[1] {
  return {
    key,
    altKey: false,
    ctrlKey: false,
    defaultPrevented: false,
    isComposing: false,
    metaKey: false,
    ...overrides,
  };
}

describe("surface shortcuts", () => {
  const actions = [
    { shortcut: "B", available: true, label: "Browser" },
    { shortcut: "D", available: false, label: "Diff" },
    { shortcut: "T", available: true, label: "Terminal" },
    { shortcut: "M", available: true, label: "Device" },
  ] as const;

  it("falls back to the physical key when the layout types a non-Latin letter or mark", () => {
    // Ukrainian layout: the B key types "и".
    expect(surfaceShortcutActionForKey(actions, shortcutEvent("\u0438", { code: "KeyB" }))).toBe(
      actions[0],
    );
    // Greek layout: the B key types "β".
    expect(surfaceShortcutActionForKey(actions, shortcutEvent("\u03b2", { code: "KeyB" }))).toBe(
      actions[0],
    );
    // Thai layout: the B key types the vowel sign "\u0e34", a combining mark.
    expect(surfaceShortcutActionForKey(actions, shortcutEvent("\u0e34", { code: "KeyB" }))).toBe(
      actions[0],
    );
    // Arabic (101) layout: the B key types lam alef "\u0644\u0627", two code points.
    expect(
      surfaceShortcutActionForKey(actions, shortcutEvent("\u0644\u0627", { code: "KeyB" })),
    ).toBe(actions[0]);
    // Ukrainian layout: the D key types "\u0432", but the Diff surface is unavailable.
    expect(
      surfaceShortcutActionForKey(actions, shortcutEvent("\u0432", { code: "KeyD" })),
    ).toBeNull();
  });
});

import { buildAddSurfaceActions, surfaceShortcutActionForKey } from "./rightPanelSurfaceActions";
function actionProps() {
  return {
    onAddBrowser: vi.fn(),
    onAddTerminal: vi.fn(),
    onAddDiff: vi.fn(),
    onAddFiles: vi.fn(),
    onAddSourceControl: vi.fn(),
    onAddPullRequest: vi.fn(),
    onAddPullRequests: vi.fn(),
    onAddDevice: vi.fn(),
    browserAvailable: true,
    terminalAvailable: true,
    diffAvailable: false,
    filesAvailable: true,
    sourceControlAvailable: true,
    pullRequestAvailable: true,
    pullRequestsAvailable: true,
    deviceAvailable: true,
  };
}
describe("RightPanelTabs add-surface actions", () => {
  it("places Version Control directly after Diff in the empty state", () => {
    const actions = buildAddSurfaceActions(actionProps(), "empty-state");

    expect(actions.map((action) => action.id)).toEqual([
      "browser",
      "terminal",
      "files",
      "diff",
      "source-control",
      "pull-request",
      "pull-requests",
      "device",
    ]);
  });

  it("places Version Control directly after Diff, once, in the add menu", () => {
    const ids = buildAddSurfaceActions(actionProps(), "menu").map((action) => action.id);

    expect(ids.indexOf("source-control")).toBe(ids.indexOf("diff") + 1);
    expect(ids.filter((id) => id === "source-control")).toHaveLength(1);
  });

  it("shows the short hint in the empty state and the full reason in the add menu", () => {
    const props = { ...actionProps(), sourceControlAvailable: false };
    const reasonFor = (placement: "empty-state" | "menu") =>
      buildAddSurfaceActions(props, placement).find((action) => action.id === "source-control")
        ?.disabledReason;

    expect(reasonFor("empty-state")).toBe("Available for Git repositories.");
    expect(reasonFor("menu")).toBe(
      "Version Control is only available when a project is open in a Git repository.",
    );
  });
});

describe("surface shortcuts", () => {
  it("matches available surface shortcuts case-insensitively", () => {
    const actions = buildAddSurfaceActions(actionProps(), "menu");
    const sourceControl = actions.find((action) => action.id === "source-control");

    expect(surfaceShortcutActionForKey(actions, shortcutEvent("v"))).toBe(sourceControl);
    expect(surfaceShortcutActionForKey(actions, shortcutEvent("V"))).toBe(sourceControl);
  });

  it("does not activate unavailable surfaces", () => {
    const actions = buildAddSurfaceActions({ ...actionProps(), diffAvailable: false }, "menu");

    expect(surfaceShortcutActionForKey(actions, shortcutEvent("d"))).toBeNull();
  });

  it("leaves modified, composing, and already-handled key events alone", () => {
    const actions = buildAddSurfaceActions(actionProps(), "menu");

    expect(surfaceShortcutActionForKey(actions, shortcutEvent("v", { metaKey: true }))).toBeNull();
    expect(
      surfaceShortcutActionForKey(actions, shortcutEvent("v", { isComposing: true })),
    ).toBeNull();
    expect(
      surfaceShortcutActionForKey(actions, shortcutEvent("v", { defaultPrevented: true })),
    ).toBeNull();
  });
});
