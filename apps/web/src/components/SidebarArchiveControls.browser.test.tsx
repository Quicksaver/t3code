import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { OlderSettledScope } from "@t3tools/client-runtime/state/threads";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { mSource } from "gt-react";
import { describe, expect, it, vi } from "vite-plus/test";

import { archiveState } from "../../test/archive";
import { act, render } from "../../test/render";
import { SidebarArchiveAllButton } from "./SidebarArchiveControls";
import { SidebarSectionHeader } from "./sidebar/SidebarListMarkers";
import { toastManager } from "./ui/toast";
import { confirmDialogsFor } from "../confirmDialog";
import { environmentThreadShells } from "../state/threads";
import { makeThreadFixture } from "../test-fixtures";
import { useThreadSelectionStore } from "../threadSelectionStore";
import {
  createThreadArchiveActions,
  type ThreadArchiveEntry,
} from "../hooks/createThreadArchiveActions";
import { useSidebarArchiveActions } from "../hooks/useSidebarArchiveActions";

describe("SidebarArchiveAllButton in a section header", () => {
  it("can archive a shelf whose settled threads have not loaded yet", async () => {
    const onArchiveAll = vi.fn();
    // This isolated shelf action has no navigation.
    await using screen = await render(
      <SidebarArchiveAllButton
        archivableCount={0}
        hasUnloadedThreads
        isArchiving={false}
        onArchiveAll={onArchiveAll}
      />,
      { router: false },
    );
    await screen.getByRole("button", { name: "Archive all settled threads" }).click();
    expect(onArchiveAll).toHaveBeenCalledOnce();
  });

  it("keeps the busy Archive all button when the empty shelf loses its toggle", async () => {
    const onToggle = vi.fn();
    const onArchiveAll = vi.fn();
    const header = (count: number, isArchiving: boolean) => (
      <SidebarSectionHeader
        marker="settled-header"
        label="Settled"
        count={count}
        toggle={{ expanded: true, onToggle }}
        trailing={
          <SidebarArchiveAllButton
            archivableCount={count}
            isArchiving={isArchiving}
            onArchiveAll={onArchiveAll}
          />
        }
      />
    );
    // The header has no navigation; only its toggle and trailing action are under test.
    await using screen = await render(header(3, false), { router: false });
    const { container } = screen;
    const [toggle, archiveAll] = container.querySelectorAll("button");
    expect(toggle!.contains(archiveAll!)).toBe(false);

    archiveAll!.focus();
    await act(() => archiveAll!.click());
    expect(onArchiveAll).toHaveBeenCalledOnce();
    expect(onToggle).not.toHaveBeenCalled();

    // The last row disappears optimistically before the server acknowledges the archive.
    await screen.rerender(header(0, true));
    await expect.element(screen.getByText("Settled")).toBeVisible();
    await expect.element(screen.getByText("0")).toBeVisible();
    expect([...container.querySelectorAll("button")]).toEqual([archiveAll]);
    expect(document.activeElement).toBe(archiveAll);
    expect(archiveAll!.getAttribute("aria-busy")).toBe("true");
    // Still focusable while busy: unavailable through ARIA, not `disabled`.
    expect(archiveAll!.disabled).toBe(false);
    expect(archiveAll!.getAttribute("aria-disabled")).toBe("true");

    await screen.rerender(header(0, false));
    expect(container.querySelector("button")).toBeNull();
  });
});

function setup() {
  const state = archiveState();
  const messages: string[] = [];
  const notices: unknown[] = [];
  const archived: ScopedThreadRef[] = [];
  const dialogs = confirmDialogsFor(window);
  let next = Promise.withResolvers<void>();
  const unsubscribe = dialogs.subscribe(() => {
    const current = dialogs.read();
    if (current.status === "confirming") {
      messages.push(current.message);
      next.resolve();
      next = Promise.withResolvers<void>();
    }
  });
  const stop = toastManager[" subscribe"]((event) => {
    if (event.action === "add") notices.push(event.options);
  });
  function answer(confirmed: boolean) {
    const current = dialogs.read();
    expect(current.status).toBe("confirming");
    dialogs.respond(current, confirmed);
    dialogs.completeClose(dialogs.read());
  }
  async function archiveThread(ref: ScopedThreadRef, options?: { onArchived?: () => void }) {
    archived.push(ref);
    options?.onArchived?.();
    return AsyncResult.success(undefined);
  }
  const actions = () =>
    createThreadArchiveActions({ archiveThread, confirmThreadArchive: true, m: mSource });
  return {
    ...state,
    nextQuestion: () => next.promise,
    messages,
    notices,
    archived,
    answer,
    archiveThread,
    actions,
    [Symbol.dispose]() {
      unsubscribe();
      stop();
      useThreadSelectionStore.getState().clearSelection();
      state[Symbol.dispose]();
    },
  };
}

function entry(environment: string): ThreadArchiveEntry {
  const threadRef = scopeThreadRef(EnvironmentId.make(environment), ThreadId.make("same-id"));
  return { threadRef, threadKey: scopedThreadKey(threadRef) };
}
const primary = entry("primary");
const secondary = entry("secondary");
const confirmationMessage = (entries: readonly ThreadArchiveEntry[]) =>
  entries.map(({ threadRef }) => threadRef.environmentId).join(",");

describe("shared archive permissions", () => {
  it.each([
    { name: "a mixed batch", entries: [primary, secondary] },
    { name: "a single target", entries: [secondary] },
  ])("denies the entire request before confirmation for $name", async ({ entries }) => {
    using state = setup();
    state.grant(primary.threadRef.environmentId);
    state.grant(secondary.threadRef.environmentId, false);
    await state.actions().archiveCoordinatedEntries(entries, { confirmationMessage });
    expect(state.messages).toEqual([]);
    expect(state.archived).toEqual([]);
    expect(state.notices).toMatchObject([{ type: "error", title: "Thread action unavailable" }]);
  });

  it.each(["confirmation", "reservation"])("rechecks grants after a pending %s", async (wait) => {
    using state = setup();
    const grant = state.grant(secondary.threadRef.environmentId);
    const start = () =>
      state.actions().archiveCoordinatedEntries([secondary], { confirmationMessage });
    const first = start();
    const queued = wait === "reservation" ? start() : null;
    grant(false);
    state.answer(wait === "confirmation");
    await Promise.all([first, queued]);
    expect(state.messages).toEqual(["secondary"]);
    expect(state.archived).toEqual([]);
    expect(state.notices).toMatchObject([{ type: "error", title: "Thread action unavailable" }]);
  });

  it("only clears selection for the archived environment when thread ids collide", async () => {
    using state = setup();
    state.grant(secondary.threadRef.environmentId);
    for (const { threadKey } of [primary, secondary])
      useThreadSelectionStore.getState().toggleThread(threadKey);
    const pending = state.actions().archiveCoordinatedEntries([secondary], { confirmationMessage });
    state.answer(true);
    await pending;
    expect(state.archived).toEqual([secondary.threadRef]);
    expect(useThreadSelectionStore.getState().selectedThreadKeys).toEqual(
      new Set([primary.threadKey]),
    );
    expect(state.notices).toEqual([]);
  });

  it("confirms the current scope after a canceled predecessor", async () => {
    using state = setup();
    state.grant(primary.threadRef.environmentId);
    state.grant(secondary.threadRef.environmentId);
    const first = state.actions().archiveCoordinatedEntries([primary], { confirmationMessage });
    const scope = new Set([primary.threadKey, secondary.threadKey]);
    const second = state.actions().archiveCoordinatedEntries([primary, secondary], {
      confirmationMessage,
      isInScope: (entry) => scope.has(entry.threadKey),
    });
    scope.delete(primary.threadKey);
    const shown = state.nextQuestion();
    state.answer(false);
    await Promise.all([first, shown]);
    expect(state.messages).toEqual(["primary", "secondary"]);
    state.answer(true);
    await second;
    expect(state.archived).toEqual([secondary.threadRef]);
  });

  it("does not add a target if scope widens while confirmation is open", async () => {
    using state = setup();
    state.grant(primary.threadRef.environmentId);
    state.grant(secondary.threadRef.environmentId);
    const scope = new Set([secondary.threadKey]);
    const pending = state.actions().archiveCoordinatedEntries([primary, secondary], {
      confirmationMessage,
      isInScope: (entry) => scope.has(entry.threadKey),
    });
    expect(state.messages).toEqual(["secondary"]);
    scope.add(primary.threadKey);
    state.answer(true);
    await pending;
    expect(state.archived).toEqual([secondary.threadRef]);
  });
});

describe("Archive all from the settled shelf", () => {
  const environmentId = EnvironmentId.make("archive-env");
  const projectA = ProjectId.make("project-a");
  const projectB = ProjectId.make("project-b");
  const recent = makeThreadFixture({
    environmentId,
    projectId: projectA,
    id: ThreadId.make("recent"),
    settledOverride: "settled",
  });
  const older = makeThreadFixture({
    environmentId,
    projectId: projectB,
    id: ThreadId.make("older"),
    settledOverride: "settled",
  });
  const refOf = (thread: EnvironmentThreadShell) => scopeThreadRef(thread.environmentId, thread.id);

  function shelf() {
    const state = setup();
    state.grant(environmentId);
    const updateRecent = state.seed(environmentThreadShells.threadShellAtom(refOf(recent)), recent);
    state.seed(environmentThreadShells.threadShellAtom(refOf(older)), older);
    const setHidden = state.seed(environmentThreadShells.hiddenThreadKeysAtom, new Set<string>());
    const setVisible = state.seed(environmentThreadShells.visibleThreadShellsAtom, [recent, older]);
    function setRecent(thread: EnvironmentThreadShell) {
      updateRecent(thread);
      setVisible([thread, older]);
    }
    const scopes: { current: readonly OlderSettledScope[] } = {
      current: [{ environmentId, projectIds: [projectA, projectB] }],
    };
    const loaded = Promise.withResolvers<readonly EnvironmentThreadShell[]>();
    let releases = 0;
    let loads = 0;
    let pending: Promise<void> | undefined;
    function Shelf({ beforeArchive }: { beforeArchive?: (ref: ScopedThreadRef) => Promise<void> }) {
      const actions = useSidebarArchiveActions({
        archiveThread: async (ref, options) => {
          await beforeArchive?.(ref);
          return state.archiveThread(ref, options);
        },
        confirmThreadArchive: true,
        settledScopesRef: scopes,
        loadSettledThreads: async () => {
          loads++;
          return {
            threads: await loaded.promise,
            release: () => {
              releases++;
            },
          };
        },
      });
      return (
        <SidebarArchiveAllButton
          archivableCount={2}
          isArchiving={actions.isArchivingAllSettled}
          onArchiveAll={() => {
            const batch = actions.archiveAllSettled();
            pending ??= batch;
          }}
        />
      );
    }
    return {
      ...state,
      scopes,
      setRecent,
      setHidden,
      Shelf,
      loads: () => loads,
      releases: () => releases,
      load: (threads: readonly EnvironmentThreadShell[] = [recent, older]) =>
        act(() => loaded.resolve(threads)),
      complete: async () => {
        await pending;
      },
      finish: () =>
        act(async () => {
          state.answer(true);
          await pending;
        }),
    };
  }

  const start = (screen: { container: HTMLElement }) =>
    act(() => screen.container.querySelector("button")!.click());

  it("retains loaded rows through the batch and ignores repeat activation", async () => {
    using state = shelf();
    const started = Promise.withResolvers<void>();
    const archived = Promise.withResolvers<void>();
    await using screen = await render(
      <state.Shelf
        beforeArchive={async () => {
          started.resolve();
          await archived.promise;
        }}
      />,
    );
    await start(screen);
    await start(screen);
    expect(state.loads()).toBe(1);
    expect(state.messages).toEqual([]);
    await state.load();
    await act(async () => {
      state.answer(true);
      await started.promise;
    });
    expect(state.releases()).toBe(0);
    await act(async () => {
      archived.resolve();
      await state.complete();
    });
    expect(state.archived).toEqual([refOf(recent), refOf(older)]);
    expect(state.releases()).toBe(1);
  });

  it("reports an empty eligible set and releases its rows", async () => {
    using state = shelf();
    await using screen = await render(<state.Shelf />);
    await start(screen);
    await state.load([]);
    expect(state.messages).toEqual([]);
    expect(state.archived).toEqual([]);
    expect(state.notices).toMatchObject([{ type: "info", title: "No settled threads to archive" }]);
    expect(state.releases()).toBe(1);
  });

  it.each(["narrows", "widens"])(
    "bounds confirmation by loaded rows and current scope when the scope %s",
    async (change) => {
      using state = shelf();
      const widening = change === "widens";
      if (widening) state.scopes.current = [{ environmentId, projectIds: [projectA] }];
      await using screen = await render(<state.Shelf />);
      await start(screen);
      state.scopes.current = [{ environmentId, projectIds: widening ? null : [projectB] }];
      await state.load(widening ? [recent] : [recent, older]);
      expect(state.messages).toEqual(["Archive all 1 settled thread?"]);
      await state.finish();
      expect(state.archived).toEqual([refOf(widening ? recent : older)]);
    },
  );

  it.each(["project scope", "visibility", "handoff"])(
    "skips targets that leave %s after confirmation opens",
    async (change) => {
      using state = shelf();
      await using screen = await render(<state.Shelf />);
      await start(screen);
      await state.load();
      if (change === "project scope")
        state.scopes.current = [{ environmentId, projectIds: [projectB] }];
      else if (change === "handoff")
        state.setRecent({
          ...recent,
          handoff: {
            state: "departed",
            environmentId,
            threadId: older.id,
            label: "Destination",
            handoffId: "move",
          },
        });
      else state.setHidden(new Set([threadKey(refOf(recent))]));
      await state.finish();
      expect(state.archived).toEqual([refOf(older)]);
      expect(state.notices).toMatchObject([{ type: "warning" }]);
    },
  );

  it("freezes the visible set after a reservation wait", async () => {
    using state = shelf();
    await using screen = await render(<state.Shelf />);
    const first = state.actions().attemptArchive(refOf(recent));
    await start(screen);
    await state.load();
    expect(state.messages).toHaveLength(1);
    state.setHidden(new Set([threadKey(refOf(recent))]));
    const shown = state.nextQuestion();
    await act(async () => {
      state.answer(false);
      await Promise.all([first, shown]);
    });
    expect(state.messages.at(-1)).toBe("Archive all 1 settled thread?");
    state.setHidden(new Set());
    await state.finish();
    expect(state.archived).toEqual([refOf(older)]);
    expect(state.releases()).toBe(1);
  });

  it("rechecks visibility before each mutation", async () => {
    using state = shelf();
    await using screen = await render(
      <state.Shelf
        beforeArchive={async () => state.setHidden(new Set([threadKey(refOf(older))]))}
      />,
    );
    await start(screen);
    await state.load();
    await state.finish();
    expect(state.archived).toEqual([refOf(recent)]);
    expect(state.notices).toMatchObject([{ type: "warning" }]);
  });
});
