import { BearerConnectionTarget } from "@t3tools/client-runtime/connection";
import { EMPTY_SHELL_STATE } from "@t3tools/client-runtime/state/shell";
import type { OlderSettledPages, OlderSettledScope } from "@t3tools/client-runtime/state/threads";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { expect, it, vi } from "vite-plus/test";

import { archiveState } from "../../test/archive";
import { environmentCatalog } from "../connection/catalog";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { makeThreadFixture, makeThreadProjectionFixture } from "../test-fixtures";
import { loadSettledArchiveTargets } from "./settledArchiveTargets";
import { environmentShell } from "./shell";
import { environmentThreadShells, olderSettledThreads, threadFamilies } from "./threads";

const environmentId = EnvironmentId.make("archive-env");
const projectId = ProjectId.make("archive-project");
const primary = { environmentId, projectIds: [projectId] };
const scopes = [primary];
const otherEnvironmentId = EnvironmentId.make("archive-other");
const secondary = { environmentId: otherEnvironmentId, projectIds: [projectId] };
const bothScopes = [primary, secondary];

const row: OrchestrationV2ThreadShell = {
  ...makeThreadProjectionFixture().thread,
  projectId,
  id: ThreadId.make("older"),
  latestRunId: null,
  activeRunId: null,
  status: "idle",
  pendingRuntimeRequest: null,
  latestVisibleMessage: null,
  latestUserMessageAt: null,
  hasActionableProposedPlan: false,
  itemCount: 0,
  visibleItemCount: 0,
  settledOverride: "settled",
};
const page = { snapshotSequence: 1, threads: [row] };

function setup() {
  const state = archiveState();
  function shelf(scope: OlderSettledScope) {
    const id = scope.environmentId;
    const grant = state.grant(id);
    state.seed(
      environmentShell.stateAtom(id),
      AsyncResult.success({
        ...EMPTY_SHELL_STATE,
        snapshot: Option.some({
          schemaVersion: 1,
          snapshotSequence: 1,
          projects: [],
          threads: [],
          archivedThreads: [],
          olderSettled: {
            before: "2026-02-01T00:00:00.000Z",
            counts: [{ projectId, count: 1 }],
            asOfSequence: 1,
          },
        }),
      }),
    );
    const pages = olderSettledThreads.pagesAtom(scope, Number.MAX_SAFE_INTEGER);
    const setPages = state.seed(pages, { status: "pending", frontier: null, reads: [] });
    const snapshot = threadFamilies.snapshotAtom(id);
    return {
      grant,
      rows: () => appAtomRegistry.get(snapshot)?.threads,
      publish: (status: OlderSettledPages["status"], reads: OlderSettledPages["reads"] = [page]) =>
        setPages({ status, frontier: null, reads }),
    };
  }
  return { ...state, first: shelf(primary), second: shelf(secondary) };
}

it("waits for the complete older-page chain and filters the live settled project scope", async () => {
  using state = setup();
  const recent = makeThreadFixture({
    environmentId,
    projectId,
    id: ThreadId.make("recent"),
    settledOverride: "settled",
  });
  const older = makeThreadFixture({
    environmentId,
    projectId,
    id: ThreadId.make("older"),
    settledOverride: "settled",
  });
  const departed = makeThreadFixture({
    environmentId,
    projectId,
    id: ThreadId.make("departed"),
    settledOverride: "settled",
    handoff: {
      state: "departed",
      environmentId,
      threadId: recent.id,
      label: "Destination",
      handoffId: "move",
    },
  });
  const visibleDelegated = {
    ...makeThreadFixture({
      environmentId,
      projectId,
      id: ThreadId.make("visible-delegated"),
      settledOverride: "settled",
      delegatedFrom: { environmentId, threadId: recent.id, title: recent.title },
    }),
    tags: ["private"],
  };
  const visible = [
    recent,
    older,
    departed,
    visibleDelegated,
    ...(["subagent", "side-chat"] as const).map((kind) =>
      makeThreadFixture({
        environmentId,
        projectId,
        id: ThreadId.make(kind),
        settledOverride: "settled",
        lineage: {
          rootThreadId: recent.id,
          parentThreadId: recent.id,
          relationshipToParent: kind === "subagent" ? "subagent" : "fork",
          sideChat: kind === "side-chat",
        },
      }),
    ),
    makeThreadFixture({ environmentId, projectId, settledOverride: "active" }),
    makeThreadFixture({
      environmentId,
      projectId: ProjectId.make("other"),
      settledOverride: "settled",
    }),
    makeThreadFixture({
      environmentId: EnvironmentId.make("other"),
      projectId,
      settledOverride: "settled",
    }),
    makeThreadFixture({
      environmentId,
      projectId,
      settledOverride: "settled",
      snoozedUntil: "9999-01-01T00:00:00.000Z",
    }),
  ];
  const setThreads = state.seed(environmentThreadShells.visibleThreadShellsAtom, [recent]);
  const pending = loadSettledArchiveTargets(scopes);
  setThreads(visible);
  state.first.publish("ready");
  const loaded = await pending;
  expect(state.first.rows()).toEqual([row]);
  expect(loaded.threads).toEqual([recent, older, visibleDelegated]);
  loaded.release();
  loaded.release();
  expect(state.first.rows()).toEqual([]);
});

it("releases loaded rows and rejects the whole batch when an older-page read fails", async () => {
  using state = setup();
  const pending = loadSettledArchiveTargets(scopes);
  state.first.publish("failed");
  await expect(pending).rejects.toThrow("No threads were archived");
  expect(state.first.rows()).toEqual([]);
});

it("does not mistake an offline cached shell for a fully loaded settled shelf", async () => {
  using state = setup();
  state.first.publish("ready", []);
  await expect(loadSettledArchiveTargets(scopes)).rejects.toThrow("No threads were archived");
  state.first.publish("ready");
  expect(state.first.rows()).toEqual([]);
});

it("rejects if an earlier environment loses complete pages while another loads", async () => {
  using state = setup();
  state.first.publish("ready");
  const pending = loadSettledArchiveTargets(bothScopes);
  state.first.publish("pending", []);
  state.second.publish("ready");
  await expect(pending).rejects.toThrow("No threads were archived");
  state.first.publish("ready");
  expect(state.first.rows()).toEqual([]);
  expect(state.second.rows()).toEqual([]);
});

it.each([false, true])(
  "excludes a read-only environment even if it gains access mid-load (%s)",
  async (regain) => {
    using state = setup();
    state.first.grant(false);
    const included = makeThreadFixture({
      environmentId: otherEnvironmentId,
      projectId,
      settledOverride: "settled",
    });
    state.seed(environmentThreadShells.visibleThreadShellsAtom, [
      makeThreadFixture({ environmentId, projectId, settledOverride: "settled" }),
      included,
    ]);
    state.first.publish("pending");
    const pending = loadSettledArchiveTargets(bothScopes);
    expect(state.first.rows()).toEqual([]);
    if (regain) state.first.grant(true);
    state.second.publish("ready");
    const loaded = await pending;
    expect(loaded.threads).toEqual([included]);
    loaded.release();
  },
);

it("starts independent page chains together and releases both on failure", async () => {
  using state = setup();
  state.first.publish("pending");
  state.second.publish("pending");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const pending = loadSettledArchiveTargets(bothScopes);
    expect(state.first.rows()).toEqual([row]);
    expect(state.second.rows()).toEqual([row]);
    state.first.publish("failed");
    await expect(pending).rejects.toThrow("No threads were archived");
    expect(vi.getTimerCount()).toBe(0);
    expect(state.first.rows()).toEqual([]);
    expect(state.second.rows()).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

it("collects mounted older rows when a progressing chain exceeds the inactivity limit in total", async () => {
  using state = setup();
  state.seed(environmentCatalog.catalogValueAtom, {
    isReady: true,
    entries: new Map([
      [
        environmentId,
        {
          target: new BearerConnectionTarget({
            environmentId,
            connectionId: environmentId,
            label: environmentId,
          }),
          profile: Option.none(),
          enabled: true,
        },
      ],
    ]),
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const pending = loadSettledArchiveTargets(scopes).then(
      (loaded) => ({ loaded, error: null }),
      (error: unknown) => ({ loaded: null, error }),
    );
    await vi.advanceTimersByTimeAsync(20_000);
    state.first.publish("pending");
    await vi.advanceTimersByTimeAsync(20_000);
    state.first.publish("ready", [page, { snapshotSequence: 1, threads: [] }]);
    const { loaded, error } = await pending;
    loaded?.release();
    expect(error).toBeNull();
    expect(loaded?.threads.map((thread) => thread.id)).toEqual([row.id]);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it("cancels stalled page waits and releases all scopes without collecting partial targets", async () => {
  using state = setup();
  state.first.publish("pending");
  state.second.publish("pending");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const pending = loadSettledArchiveTargets(bothScopes);
    const rejected = expect(pending).rejects.toThrow("No threads were archived");
    vi.advanceTimersByTime(30_000);
    await rejected;
    expect(state.first.rows()).toEqual([]);
    expect(state.second.rows()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
