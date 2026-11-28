import { EnvironmentId, EventId } from "@t3tools/contracts/baseSchemas";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadDetailSnapshot,
  type OrchestrationV2ThreadStreamItem,
} from "@t3tools/contracts/orchestrationV2";
import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import type { ConnectionCatalogEntry } from "../connection/catalog.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import {
  AVAILABLE_CONNECTION_STATE,
  PrimaryConnectionTarget,
  type PreparedConnection,
} from "../connection/model.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import * as Persistence from "../platform/persistence.ts";
import type { WsRpcProtocolClient } from "../rpc/protocol.ts";
import { makeTestRpcSession } from "../rpc/testUtils/rpcSession.ts";
import { createEnvironmentThreadDetailAtoms } from "./threadDetail.ts";
import {
  cachedThreadGeneration,
  evictCachedThread,
  isCachedThreadEvicted,
  reviveCachedThread,
} from "./threadCache.ts";
import { v2Projection, v2ThreadId } from "./orchestrationV2TestFixtures.ts";
import * as ThreadHistoryController from "./threadHistoryController.ts";
import {
  createEnvironmentThreadStateAtoms,
  EnvironmentThreads,
  type EnvironmentThreadState,
} from "./threads.ts";
import * as ThreadSnapshotLoader from "./threadSnapshotHttp.ts";

const TARGET = new PrimaryConnectionTarget({
  environmentId: EnvironmentId.make("environment-1"),
  label: "Test environment",
  httpBaseUrl: "https://environment.example.test",
  wsBaseUrl: "wss://environment.example.test",
});
const THREAD_ID = v2ThreadId;
const THREAD: OrchestrationV2ThreadProjection = {
  ...v2Projection,
  thread: { ...v2Projection.thread, title: "Cached thread" },
};
const SNAPSHOT: OrchestrationV2ThreadDetailSnapshot = { snapshotSequence: 7, projection: THREAD };

const makeHarness = Effect.fn("TestThreadAtoms.makeHarness")(function* (options?: {
  readonly snapshotUnavailable?: boolean;
  readonly snapshotAvailable?: () => boolean;
  readonly diskLoad?: ReturnType<Persistence.EnvironmentCacheStore["Service"]["loadThread"]>;
  readonly removeThread?: ReturnType<Persistence.EnvironmentCacheStore["Service"]["removeThread"]>;
}) {
  const subscriptions = yield* Queue.unbounded<{
    readonly afterSequence: number | undefined;
    readonly events: Queue.Queue<OrchestrationV2ThreadStreamItem>;
    readonly closed: Deferred.Deferred<void>;
  }>();
  const snapshot = SNAPSHOT;
  const serverSnapshotAvailable = () =>
    options?.snapshotUnavailable !== true && options?.snapshotAvailable?.() !== false;
  let httpLoads = 0;
  let diskLoads = 0;
  // Share the test clock so cache persistence timing is deterministic.
  const clock = yield* Clock.Clock;
  const savedSnapshots: OrchestrationV2ThreadDetailSnapshot[] = [];
  const saves = yield* Queue.unbounded<OrchestrationV2ThreadDetailSnapshot>();
  const cache = Persistence.EnvironmentCacheStore.of({
    loadShell: () => Effect.succeedNone,
    saveShell: () => Effect.void,
    loadThread: () =>
      Effect.sync(() => {
        diskLoads += 1;
      }).pipe(Effect.andThen(options?.diskLoad ?? Effect.succeedNone)),
    saveThread: (_environmentId, value) =>
      Effect.sync(() => {
        savedSnapshots.push(value);
      }).pipe(Effect.andThen(Queue.offer(saves, value))),
    removeThread: () => options?.removeThread ?? Effect.void,
    saveThreadIfNewer: () => Effect.succeed(false),
    listThreadIds: () => Effect.succeed([]),
    loadServerConfig: () => Effect.succeedNone,
    saveServerConfig: () => Effect.void,
    loadVcsRefs: () => Effect.succeedNone,
    saveVcsRefs: () => Effect.void,
    removeVcsRefs: () => Effect.void,
    clearVcsRefs: () => Effect.void,
    clear: () => Effect.void,
  });
  const client = {
    [ORCHESTRATION_V2_WS_METHODS.subscribeThread]: (input: { readonly afterSequence?: number }) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const events = yield* Queue.unbounded<OrchestrationV2ThreadStreamItem>();
          const closed = yield* Deferred.make<void>();
          yield* Effect.addFinalizer(() => Deferred.succeed(closed, undefined));
          yield* Queue.offer(subscriptions, { afterSequence: input.afterSequence, events, closed });
          // Like a paging server, a fresh subscribe opens with the bounded snapshot.
          if (input.afterSequence === undefined && serverSnapshotAvailable()) {
            yield* Queue.offer(events, { kind: "snapshot", ...snapshot });
          }
          return Stream.fromQueue(events);
        }),
      ),
  } as unknown as WsRpcProtocolClient;
  const session = makeTestRpcSession(client, {
    initialConfig: Effect.succeed({
      threadResumeCompletionMarker: true,
      threadSnapshotPagination: true,
    } as never),
  });
  const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
    target: TARGET,
    state: yield* SubscriptionRef.make(AVAILABLE_CONNECTION_STATE),
    session: yield* SubscriptionRef.make(Option.some(session)),
    prepared: yield* SubscriptionRef.make<Option.Option<PreparedConnection>>(
      Option.some({
        environmentId: TARGET.environmentId,
        label: TARGET.label,
        httpBaseUrl: TARGET.httpBaseUrl,
        socketUrl: TARGET.wsBaseUrl,
        httpAuthorization: null,
        target: TARGET,
      }),
    ),
    connect: Effect.void,
    disconnect: Effect.void,
    retryNow: Effect.void,
  });
  const environmentRegistry = EnvironmentRegistry.EnvironmentRegistry.of({
    entries: yield* SubscriptionRef.make<ReadonlyMap<EnvironmentId, ConnectionCatalogEntry>>(
      new Map(),
    ),
    followStream: (_environmentId, stream) =>
      Stream.provideService(stream, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
  } as EnvironmentRegistry.EnvironmentRegistry["Service"]);
  const historyController = yield* Effect.service(
    ThreadHistoryController.ThreadHistoryController,
  ).pipe(Effect.provide(ThreadHistoryController.layer));
  const historyHttpClient = HttpClient.make(() => Effect.die("Unexpected history request"));
  const runtime = Atom.runtime(
    EnvironmentThreads.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.succeed(Clock.Clock, clock),
          Layer.succeed(ThreadHistoryController.ThreadHistoryController, historyController),
          Layer.succeed(HttpClient.HttpClient, historyHttpClient),
          Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, environmentRegistry),
          Layer.succeed(Persistence.EnvironmentCacheStore, cache),
          Layer.succeed(
            ThreadSnapshotLoader.ThreadSnapshotLoader,
            ThreadSnapshotLoader.ThreadSnapshotLoader.of({
              load: () =>
                Effect.sync(() => {
                  httpLoads += 1;
                  if (!serverSnapshotAvailable()) {
                    return { _tag: "unavailable" as const };
                  }
                  return {
                    _tag: "present" as const,
                    snapshot,
                    ...(snapshot.historyCursor === undefined
                      ? {}
                      : {
                          history: {
                            historyCursor: snapshot.historyCursor,
                            hasMoreHistory: snapshot.hasMoreHistory ?? false,
                            latestLocalTurnOrdinal: snapshot.latestLocalTurnOrdinal ?? null,
                          },
                        }),
                  };
                }),
            }),
          ),
        ),
      ),
    ),
  );
  const raw = createEnvironmentThreadStateAtoms(runtime);
  const details = createEnvironmentThreadDetailAtoms(raw.stateAtom);
  const ref = { environmentId: TARGET.environmentId, threadId: THREAD_ID };
  const stateAtom = details.stateAtom(ref);
  const makeRegistry = Effect.acquireRelease(
    Effect.sync(() => AtomRegistry.make({ defaultIdleTTL: 60_000, timeoutResolution: 1 })),
    (registry) => Effect.sync(() => registry.dispose()),
  );
  const registry = yield* makeRegistry;

  return {
    registry,
    cache,
    savedSnapshots,
    saves,
    stateAtom,
    subscriptions,
    counts: () => ({ httpLoads, diskLoads }),
  };
});

function observeState(
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<EnvironmentThreadState>,
  predicate: (state: EnvironmentThreadState) => boolean,
) {
  return AtomRegistry.toStream(registry, atom).pipe(
    Stream.filter(predicate),
    Stream.runHead,
    Effect.map(Option.getOrThrow),
  );
}

function currentThread(
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<EnvironmentThreadState>,
) {
  return Option.getOrThrow(registry.get(atom).data);
}

describe("archive eviction in thread detail atoms", () => {
  it.effect("does not reload an archived disk snapshot when removal fails", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness({
        snapshotUnavailable: true,
        diskLoad: Effect.succeedSome(SNAPSHOT),
        removeThread: Effect.fail(
          new Persistence.ConnectionPersistenceError({
            operation: "remove-thread",
            message: "Test removal failure",
          }),
        ),
      });
      const unmount = h.registry.mount(h.stateAtom);
      const first = yield* Queue.take(h.subscriptions);
      yield* Queue.offer(first.events, { kind: "synchronized" });
      yield* observeState(h.registry, h.stateAtom, (state) => state.status === "live");
      unmount();
      yield* Deferred.await(first.closed);
      expect(yield* evictCachedThread(h.cache, TARGET.environmentId, THREAD_ID)).toBe(false);
      const remount = h.registry.mount(h.stateAtom);
      expect(h.registry.get(h.stateAtom).data).toEqual(Option.none());
      const next = yield* Queue.take(h.subscriptions);
      expect(next.afterSequence).toBeUndefined();
      expect(h.counts().diskLoads).toBe(1);
      expect(h.registry.get(h.stateAtom).data).toEqual(Option.none());
      remount();
      yield* Deferred.await(next.closed);
      expect(h.savedSnapshots).toHaveLength(0);
    }),
  );

  it.effect("keeps an unretained failed-removal tombstone until removal succeeds", () =>
    Effect.gen(function* () {
      let removalFails = true;
      const h = yield* makeHarness({
        snapshotUnavailable: true,
        diskLoad: Effect.succeedSome(SNAPSHOT),
        removeThread: Effect.suspend(() =>
          removalFails
            ? Effect.fail(
                new Persistence.ConnectionPersistenceError({
                  operation: "remove-thread",
                  message: "Test removal failure",
                }),
              )
            : Effect.void,
        ),
      });
      // No detail atom or resume cache retains this thread.
      expect(yield* evictCachedThread(h.cache, TARGET.environmentId, THREAD_ID)).toBe(false);
      expect(isCachedThreadEvicted(h.cache, TARGET.environmentId, THREAD_ID)).toBe(true);

      const unmount = h.registry.mount(h.stateAtom);
      const first = yield* Queue.take(h.subscriptions);
      expect(first.afterSequence).toBeUndefined();
      expect(h.counts().diskLoads).toBe(0);
      expect(h.registry.get(h.stateAtom).data).toEqual(Option.none());
      unmount();
      yield* Deferred.await(first.closed);
      h.registry.dispose();
      yield* TestClock.adjust("0 millis");
      expect(isCachedThreadEvicted(h.cache, TARGET.environmentId, THREAD_ID)).toBe(true);

      removalFails = false;
      expect(yield* evictCachedThread(h.cache, TARGET.environmentId, THREAD_ID)).toBe(true);
      expect(isCachedThreadEvicted(h.cache, TARGET.environmentId, THREAD_ID)).toBe(false);
      expect(cachedThreadGeneration(h.cache, TARGET.environmentId, THREAD_ID)).toBe(0);
    }),
  );

  it.effect.each([false, true])("discards a disk load crossing eviction (revived: %s)", (revived) =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      const disk = yield* Deferred.make<Option.Option<OrchestrationV2ThreadDetailSnapshot>>();
      const h = yield* makeHarness({
        snapshotUnavailable: true,
        diskLoad: Deferred.succeed(started, undefined).pipe(Effect.andThen(Deferred.await(disk))),
      });
      const unmount = h.registry.mount(h.stateAtom);
      yield* Deferred.await(started);
      yield* evictCachedThread(h.cache, TARGET.environmentId, THREAD_ID);
      if (revived) yield* reviveCachedThread(h.cache, TARGET.environmentId, THREAD_ID);
      yield* Deferred.succeed(disk, Option.some(SNAPSHOT));
      const first = yield* Queue.take(h.subscriptions);
      expect(first.afterSequence).toBeUndefined();
      expect(h.registry.get(h.stateAtom).data).toEqual(Option.none());
      unmount();
      yield* Deferred.await(first.closed);
      expect(h.savedSnapshots).toHaveLength(0);
    }),
  );

  it.effect("does not republish a live body after eviction and a later stream update", () =>
    Effect.gen(function* () {
      let available = true;
      const h = yield* makeHarness({ snapshotAvailable: () => available });
      const unmount = h.registry.mount(h.stateAtom);
      const first = yield* Queue.take(h.subscriptions);
      yield* Queue.offer(first.events, { kind: "synchronized" });
      yield* observeState(h.registry, h.stateAtom, (state) => state.status === "live");
      yield* evictCachedThread(h.cache, TARGET.environmentId, THREAD_ID);
      const writes = h.savedSnapshots.length;
      available = false;
      yield* Queue.offer(first.events, {
        kind: "event",
        sequence: 8,
        event: {
          id: EventId.make("after-eviction"),
          type: "thread.metadata-updated",
          threadId: THREAD_ID,
          occurredAt: THREAD.thread.updatedAt,
          payload: { ...THREAD.thread, title: "Late body" },
        },
      });
      yield* observeState(h.registry, h.stateAtom, (state) =>
        Option.exists(state.data, (projection) => projection.thread.title === "Late body"),
      );
      unmount();
      yield* Deferred.await(first.closed);
      const remount = h.registry.mount(h.stateAtom);
      expect(h.registry.get(h.stateAtom).data).toEqual(Option.none());
      const next = yield* Queue.take(h.subscriptions);
      expect(next.afterSequence).toBeUndefined();
      yield* TestClock.adjust("1 second");
      expect(h.savedSnapshots).toHaveLength(writes);
      expect(h.registry.get(h.stateAtom).data).toEqual(Option.none());
      remount();
      yield* Deferred.await(next.closed);
    }),
  );

  it.effect.each([false, true])(
    "retains a deleted tombstone through failed eviction (shell first: %s)",
    (shellFirst) =>
      Effect.gen(function* () {
        let removals = 0;
        const h = yield* makeHarness({
          snapshotUnavailable: true,
          diskLoad: Effect.succeedSome(SNAPSHOT),
          removeThread: Effect.sync(() => {
            removals += 1;
          }).pipe(
            Effect.andThen(
              Effect.fail(
                new Persistence.ConnectionPersistenceError({
                  operation: "remove-thread",
                  message: "Test removal failure",
                }),
              ),
            ),
          ),
        });
        const unmount = h.registry.mount(h.stateAtom);
        const first = yield* Queue.take(h.subscriptions);
        yield* Queue.offer(first.events, { kind: "synchronized" });
        yield* observeState(h.registry, h.stateAtom, (state) => state.status === "live");
        if (shellFirst) yield* evictCachedThread(h.cache, TARGET.environmentId, THREAD_ID);
        yield* Queue.offer(first.events, {
          kind: "event",
          sequence: 8,
          event: {
            id: EventId.make("retained-deletion"),
            type: "thread.deleted",
            threadId: THREAD_ID,
            occurredAt: THREAD.thread.updatedAt,
            payload: { ...THREAD.thread, deletedAt: THREAD.thread.updatedAt },
          },
        });
        yield* observeState(h.registry, h.stateAtom, (state) => state.status === "deleted");
        unmount();
        yield* Deferred.await(first.closed);
        expect(removals).toBe(shellFirst ? 2 : 1);
        yield* evictCachedThread(h.cache, TARGET.environmentId, THREAD_ID);
        const before = h.counts();
        const remount = h.registry.mount(h.stateAtom);
        expect(h.registry.get(h.stateAtom).status).toBe("deleted");
        expect(h.registry.get(h.stateAtom).data).toEqual(Option.none());
        yield* TestClock.adjust("0 millis");
        expect(h.counts().diskLoads).toBe(before.diskLoads);
        expect(h.counts().httpLoads).toBe(before.httpLoads + 1);
        remount();
      }),
  );

  it.effect("invalidates a warm snapshot when archived after the detail subscription closes", () =>
    Effect.gen(function* () {
      let available = true;
      const h = yield* makeHarness({ snapshotAvailable: () => available });
      const unmount = h.registry.mount(h.stateAtom);
      const first = yield* Queue.take(h.subscriptions);
      yield* Queue.offer(first.events, { kind: "synchronized" });
      yield* observeState(h.registry, h.stateAtom, (state) => state.status === "live");
      unmount();
      yield* Deferred.await(first.closed);
      const writesBeforeArchive = h.savedSnapshots.length;

      available = false;
      yield* evictCachedThread(h.cache, TARGET.environmentId, THREAD_ID);
      // The warm atom owns the generation even with no live detail scope.
      expect(cachedThreadGeneration(h.cache, TARGET.environmentId, THREAD_ID)).toBeGreaterThan(0);
      const remount = h.registry.mount(h.stateAtom);
      expect(h.registry.get(h.stateAtom).data).toEqual(Option.none());
      const archived = yield* Queue.take(h.subscriptions);
      expect(archived.afterSequence).toBeUndefined();
      yield* Queue.offer(archived.events, { kind: "synchronized" });
      yield* TestClock.adjust("1 second");
      expect(h.registry.get(h.stateAtom).data).toEqual(Option.none());
      expect(h.savedSnapshots).toHaveLength(writesBeforeArchive);

      // Repeated shell eviction can arrive while the replacement subscription
      // is live; an authoritative restore must still make its cache writable.
      yield* evictCachedThread(h.cache, TARGET.environmentId, THREAD_ID);

      const restored = { ...THREAD, thread: { ...THREAD.thread, title: "Restored thread" } };
      yield* Queue.offer(archived.events, {
        kind: "snapshot",
        snapshotSequence: 10,
        projection: restored,
      });
      yield* Queue.offer(archived.events, { kind: "synchronized" });
      yield* observeState(h.registry, h.stateAtom, (state) => state.status === "live");
      remount();
      yield* Deferred.await(archived.closed);
      // The scope finalizer persists after the socket stream closes.
      const saved = yield* Stream.fromQueue(h.saves).pipe(
        Stream.filter(
          (snapshot) =>
            snapshot.snapshotSequence === 10 &&
            snapshot.projection.thread.title === "Restored thread",
        ),
        Stream.runHead,
      );
      expect(Option.getOrThrow(saved)).toMatchObject({
        snapshotSequence: 10,
        projection: restored,
      });
      const returnAgain = h.registry.mount(h.stateAtom);
      expect(currentThread(h.registry, h.stateAtom).thread.title).toBe("Restored thread");
      const resumed = yield* Queue.take(h.subscriptions);
      expect(resumed.afterSequence).toBe(10);
      returnAgain();
      yield* Deferred.await(resumed.closed);
      h.registry.dispose();
      yield* TestClock.adjust("0 millis");
      expect(cachedThreadGeneration(h.cache, TARGET.environmentId, THREAD_ID)).toBe(0);
    }),
  );
});
