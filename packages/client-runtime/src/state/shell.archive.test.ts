import { CommandId, EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { type ExecutionEnvironmentDescriptor } from "@t3tools/contracts/environment";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2ShellSnapshot,
  type OrchestrationV2ShellStreamItem,
} from "@t3tools/contracts/orchestrationV2";
import { describe, expect, it, vi } from "@effect/vitest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";

import {
  AVAILABLE_CONNECTION_STATE,
  PrimaryConnectionTarget,
  type PreparedConnection,
} from "../connection/model.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import * as Persistence from "../platform/persistence.ts";
import type * as RpcSession from "../rpc/session.ts";
import { makeTestRpcSession } from "../rpc/testUtils/rpcSession.ts";
import type { WsRpcProtocolClient } from "../rpc/protocol.ts";
import * as EnvironmentShells from "./environmentShells.ts";
import * as EnvironmentThreads from "./environmentThreads.ts";
import * as ShellSnapshotLoader from "./shellSnapshotHttp.ts";
import {
  v2Project,
  v2Projection,
  v2ShellSnapshot,
  v2ThreadShell,
} from "./orchestrationV2TestFixtures.ts";
import {
  cachedThreadGeneration,
  evictCachedThread,
  isCachedThreadEvicted,
  persistCachedThread,
  retainCachedThreadUnsafe,
  retainLiveCachedThread,
  restoreCachedThread,
  observeActiveCachedThreads,
} from "./threadCache.ts";
import { archiveThreadAndEvictCache } from "./threadCommands.ts";
import * as ThreadCache from "./threadCache.ts";

const TEST_RANDOM_LAYER = Layer.succeed(
  SecureRandom.SecureRandom,
  SecureRandom.make((size) => new Uint8Array(size)),
);

const TARGET = new PrimaryConnectionTarget({
  environmentId: EnvironmentId.make("environment-1"),
  label: "Test environment",
  httpBaseUrl: "https://environment.example.test",
  wsBaseUrl: "wss://environment.example.test",
});

const PREPARED: PreparedConnection = {
  environmentId: TARGET.environmentId,
  label: TARGET.label,
  httpBaseUrl: TARGET.httpBaseUrl,
  socketUrl: TARGET.wsBaseUrl,
  httpAuthorization: null,
  target: TARGET,
};

const LIVE_SHELL_SNAPSHOT: OrchestrationV2ShellSnapshot = {
  ...v2ShellSnapshot,
  snapshotSequence: 1,
};

// These cases cover archive membership; none deletes a thread.
const makeShellState = () =>
  EnvironmentShells.makeEnvironmentShellState().pipe(
    Effect.provideService(EnvironmentThreads.EnvironmentThreads, {
      forget: () => Effect.void,
    } as unknown as EnvironmentThreads.EnvironmentThreads["Service"]),
  );

function session(client: WsRpcProtocolClient): RpcSession.RpcSession {
  return makeTestRpcSession(client, {
    initialConfig: Effect.succeed({
      shellResumeCompletionMarker: true,
      environment: { serverVersion: "1.0.0" },
    } as never),
  });
}

// Starts a live shell listing `threadId` at `shellSequence` (default 1) and an
// archive command whose acknowledgement returns the next sequence once
// `acknowledge` runs. A warm snapshot retains the thread's cache state like a
// closed detail subscription.
const startArchiveWithLateAcknowledgement = Effect.fn("startArchiveWithLateAcknowledgement")(
  function* (threadId: ThreadId, shellSequence = 1) {
    const thread = { ...v2ShellSnapshot.threads[0]!, id: threadId };
    const events = yield* Queue.unbounded<OrchestrationV2ShellStreamItem>();
    const subscribed = yield* SubscriptionRef.make(false);
    const archiveStarted = yield* Deferred.make<void>();
    const archiveAcknowledged = yield* Deferred.make<void>();
    const removedThreads = yield* Ref.make<ThreadId[]>([]);
    const client = {
      [ORCHESTRATION_V2_WS_METHODS.subscribeShell]: () =>
        Stream.unwrap(
          SubscriptionRef.set(subscribed, true).pipe(Effect.as(Stream.fromQueue(events))),
        ),
      [ORCHESTRATION_V2_WS_METHODS.dispatchCommand]: () =>
        Deferred.succeed(archiveStarted, undefined).pipe(
          Effect.andThen(Deferred.await(archiveAcknowledged)),
          Effect.as({ sequence: shellSequence + 1 }),
        ),
    } as unknown as WsRpcProtocolClient;
    const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
      target: TARGET,
      state: yield* SubscriptionRef.make(AVAILABLE_CONNECTION_STATE),
      session: yield* SubscriptionRef.make(Option.some(session(client))),
      prepared: yield* SubscriptionRef.make(Option.some(PREPARED)),
      connect: Effect.void,
      disconnect: Effect.void,
      retryNow: Effect.void,
    } satisfies EnvironmentSupervisor.EnvironmentSupervisor["Service"]);
    const cache = Persistence.EnvironmentCacheStore.of({
      loadShell: () => Effect.succeedNone,
      saveShell: () => Effect.void,
      loadThread: () => Effect.succeedNone,
      saveThread: () => Effect.void,
      removeThread: (_environmentId, removedThreadId) =>
        Ref.update(removedThreads, (threadIds) => [...threadIds, removedThreadId]),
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
    const warm = { evictions: 0 };
    const releaseWarmSnapshot = retainCachedThreadUnsafe(
      cache,
      TARGET.environmentId,
      threadId,
      () => {
        warm.evictions += 1;
      },
    );
    yield* Effect.addFinalizer(() => Effect.sync(releaseWarmSnapshot));
    const shellState = yield* makeShellState().pipe(
      Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
      Effect.provideService(Persistence.EnvironmentCacheStore, cache),
      Effect.provideService(
        ShellSnapshotLoader.ShellSnapshotLoader,
        ShellSnapshotLoader.ShellSnapshotLoader.of({
          load: () =>
            Effect.succeedSome({
              ...v2ShellSnapshot,
              snapshotSequence: shellSequence,
              threads: [thread],
            }),
        }),
      ),
    );
    yield* SubscriptionRef.changes(subscribed).pipe(
      Stream.filter((value) => value),
      Stream.runHead,
    );
    const archive = yield* archiveThreadAndEvictCache({
      commandId: CommandId.make("archive-command"),
      threadId,
    }).pipe(
      Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
      Effect.provideService(Persistence.EnvironmentCacheStore, cache),
      Effect.forkChild({ startImmediately: true }),
    );
    yield* Deferred.await(archiveStarted);
    const awaitShellSequence = (sequence: number) =>
      SubscriptionRef.changes(shellState).pipe(
        Stream.filter(
          (value) =>
            Option.isSome(value.snapshot) && value.snapshot.value.snapshotSequence === sequence,
        ),
        Stream.runHead,
      );

    return {
      cache,
      warm,
      removedThreads,
      // The server coalesced this client's archive (sequence 2) and another
      // client's unarchive into one active update, leaving membership unchanged.
      deliverCoalescedRestore: Effect.gen(function* () {
        yield* Queue.offer(events, {
          kind: "thread.updated",
          sequence: shellSequence + 2,
          location: "active",
          thread,
        });
        yield* awaitShellSequence(shellSequence + 2);
      }),
      // A replaced server sequence space: an authoritative snapshot below the
      // applied one that still lists the thread as active.
      deliverResetSnapshot: (sequence: number) =>
        Queue.offer(events, {
          kind: "snapshot",
          snapshot: { ...v2ShellSnapshot, snapshotSequence: sequence, threads: [thread] },
        }).pipe(Effect.andThen(awaitShellSequence(sequence))),
      acknowledge: Deferred.succeed(archiveAcknowledged, undefined).pipe(
        Effect.andThen(Fiber.join(archive)),
      ),
    };
  },
);

describe("shell archive and revival", () => {
  it.effect("evicts details for threads a new shell snapshot drops and revives added ones", () =>
    Effect.gen(function* () {
      const shellThread = (id: string) => ({ ...v2ShellSnapshot.threads[0]!, id }) as never;
      const cachedSnapshot: OrchestrationV2ShellSnapshot = {
        ...v2ShellSnapshot,
        snapshotSequence: 5,
        threads: [shellThread("stale-thread")],
      };
      const httpSnapshot: OrchestrationV2ShellSnapshot = {
        ...cachedSnapshot,
        snapshotSequence: 9,
        threads: [shellThread("archived-after-http-snapshot")],
      };
      const events = yield* Queue.unbounded<OrchestrationV2ShellStreamItem>();
      const capturedInput = yield* SubscriptionRef.make<{
        readonly afterSequence?: number;
        readonly requestCompletionMarker?: boolean;
      } | null>(null);
      const loaderCalls = yield* SubscriptionRef.make(0);
      const removedThreads = yield* Ref.make<string[]>([]);
      const savedThreads = yield* Ref.make<string[]>([]);
      const addedThreadId = ThreadId.make("archived-after-http-snapshot");
      const client = {
        [ORCHESTRATION_V2_WS_METHODS.subscribeShell]: (input: {
          readonly afterSequence?: number;
          readonly requestCompletionMarker?: boolean;
        }) =>
          Stream.unwrap(
            SubscriptionRef.set(capturedInput, input).pipe(Effect.as(Stream.fromQueue(events))),
          ),
      } as unknown as WsRpcProtocolClient;
      const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
        target: TARGET,
        state: yield* SubscriptionRef.make(AVAILABLE_CONNECTION_STATE),
        session: yield* SubscriptionRef.make(Option.some(session(client))),
        prepared: yield* SubscriptionRef.make(Option.some(PREPARED)),
        connect: Effect.void,
        disconnect: Effect.void,
        retryNow: Effect.void,
      } satisfies EnvironmentSupervisor.EnvironmentSupervisor["Service"]);
      const cache = Persistence.EnvironmentCacheStore.of({
        loadShell: () => Effect.succeedSome(cachedSnapshot),
        saveShell: () => Effect.void,
        loadThread: () => Effect.succeedNone,
        saveThread: (_environmentId, snapshot) =>
          Ref.update(savedThreads, (threadIds) => [...threadIds, snapshot.projection.thread.id]),
        removeThread: (_environmentId, threadId) =>
          Ref.update(removedThreads, (threadIds) => [...threadIds, threadId]),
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
      yield* retainLiveCachedThread(cache, TARGET.environmentId, addedThreadId);
      const staleGeneration = cachedThreadGeneration(cache, TARGET.environmentId, addedThreadId);
      yield* evictCachedThread(cache, TARGET.environmentId, addedThreadId);
      yield* Ref.set(removedThreads, []);
      const snapshotLoader = ShellSnapshotLoader.ShellSnapshotLoader.of({
        load: () =>
          SubscriptionRef.update(loaderCalls, (count) => count + 1).pipe(
            Effect.as(Option.some(httpSnapshot)),
          ),
      });
      const shellState = yield* makeShellState().pipe(
        Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
        Effect.provideService(Persistence.EnvironmentCacheStore, cache),
        Effect.provideService(ShellSnapshotLoader.ShellSnapshotLoader, snapshotLoader),
      );

      // Wait until the subscription resumes after the HTTP refresh.
      yield* SubscriptionRef.changes(capturedInput).pipe(
        Stream.filter((value) => value !== null),
        Stream.runHead,
      );
      expect(yield* SubscriptionRef.get(loaderCalls)).toBe(1);
      const synchronizing = yield* SubscriptionRef.get(shellState);
      expect(synchronizing.status).toBe("synchronizing");
      expect(Option.getOrThrow(synchronizing.snapshot).threads).toEqual(httpSnapshot.threads);
      expect(yield* Ref.get(removedThreads)).toEqual(["stale-thread"]);
      const detail = (id: ThreadId) =>
        ({ snapshotSequence: 9, projection: { thread: { id } } }) as never;
      yield* persistCachedThread(
        cache,
        TARGET.environmentId,
        detail(addedThreadId),
        staleGeneration,
      );
      expect(yield* Ref.get(savedThreads)).toEqual([]);
      yield* persistCachedThread(
        cache,
        TARGET.environmentId,
        detail(addedThreadId),
        cachedThreadGeneration(cache, TARGET.environmentId, addedThreadId),
      );
      expect(yield* Ref.get(savedThreads)).toEqual([addedThreadId]);

      yield* Queue.offer(events, {
        kind: "snapshot",
        snapshot: { ...httpSnapshot, snapshotSequence: 10, threads: [] },
      });
      yield* Queue.offer(events, { kind: "synchronized" });
      yield* SubscriptionRef.changes(shellState).pipe(
        Stream.filter((value) => value.status === "live"),
        Stream.runHead,
      );
      expect(Option.getOrThrow((yield* SubscriptionRef.get(shellState)).snapshot).threads).toEqual(
        [],
      );
      expect(yield* Ref.get(removedThreads)).toEqual([
        "stale-thread",
        "archived-after-http-snapshot",
      ]);
    }),
  );

  it.effect(
    "preserves the shell across an authorization session handoff until the replacement snapshot archives it",
    () =>
      Effect.gen(function* () {
        const threadId = ThreadId.make("archived-during-authorization-refresh");
        const activeSnapshot: OrchestrationV2ShellSnapshot = {
          ...v2ShellSnapshot,
          snapshotSequence: 1,
          threads: [{ ...v2ShellSnapshot.threads[0]!, id: threadId }],
        };
        const firstEvents = yield* Queue.unbounded<OrchestrationV2ShellStreamItem>();
        const replacementEvents = yield* Queue.unbounded<OrchestrationV2ShellStreamItem>();
        const subscriptionCount = yield* SubscriptionRef.make(0);
        const removedThreads = yield* Ref.make<ThreadId[]>([]);
        const savedThreads = yield* Ref.make<ThreadId[]>([]);
        const makeClient = (events: Queue.Queue<OrchestrationV2ShellStreamItem>) =>
          ({
            [ORCHESTRATION_V2_WS_METHODS.subscribeShell]: () =>
              Stream.unwrap(
                SubscriptionRef.update(subscriptionCount, (count) => count + 1).pipe(
                  Effect.as(Stream.fromQueue(events)),
                ),
              ),
          }) as unknown as WsRpcProtocolClient;
        const firstSession = session(makeClient(firstEvents));
        const replacementSession = session(makeClient(replacementEvents));
        const activeSession = yield* SubscriptionRef.make<Option.Option<RpcSession.RpcSession>>(
          Option.some(firstSession),
        );
        const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
          target: TARGET,
          state: yield* SubscriptionRef.make(AVAILABLE_CONNECTION_STATE),
          session: activeSession,
          prepared: yield* SubscriptionRef.make(Option.some(PREPARED)),
          connect: Effect.void,
          disconnect: Effect.void,
          retryNow: Effect.void,
        } satisfies EnvironmentSupervisor.EnvironmentSupervisor["Service"]);
        const cache = Persistence.EnvironmentCacheStore.of({
          loadShell: () => Effect.succeedSome(activeSnapshot),
          saveShell: () => Effect.void,
          loadThread: () => Effect.succeedNone,
          saveThread: (_environmentId, snapshot) =>
            Ref.update(savedThreads, (threadIds) => [...threadIds, snapshot.projection.thread.id]),
          removeThread: (_environmentId, removedThreadId) =>
            Ref.update(removedThreads, (threadIds) => [...threadIds, removedThreadId]),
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
        yield* retainLiveCachedThread(cache, TARGET.environmentId, threadId);
        const generationBeforeArchive = cachedThreadGeneration(
          cache,
          TARGET.environmentId,
          threadId,
        );
        const loaderCalls = yield* Ref.make(0);
        const shellState = yield* makeShellState().pipe(
          Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
          Effect.provideService(Persistence.EnvironmentCacheStore, cache),
          Effect.provideService(
            ShellSnapshotLoader.ShellSnapshotLoader,
            ShellSnapshotLoader.ShellSnapshotLoader.of({
              load: () =>
                Ref.update(loaderCalls, (count) => count + 1).pipe(
                  Effect.as(Option.some(activeSnapshot)),
                ),
            }),
          ),
        );

        const awaitSubscription = (count: number) =>
          SubscriptionRef.changes(subscriptionCount).pipe(
            Stream.filter((value) => value === count),
            Stream.runHead,
          );
        yield* awaitSubscription(1);
        yield* Queue.offer(firstEvents, { kind: "snapshot", snapshot: activeSnapshot });
        yield* Queue.offer(firstEvents, { kind: "synchronized" });
        yield* SubscriptionRef.changes(shellState).pipe(
          Stream.filter((value) => value.status === "live"),
          Stream.runHead,
        );

        // The replacement session is authorized before publication and can resume
        // the authoritative shell from the previous session's cursor.
        yield* SubscriptionRef.set(activeSession, Option.some(replacementSession));
        yield* awaitSubscription(2);
        expect(yield* Ref.get(loaderCalls)).toBe(1);
        expect((yield* SubscriptionRef.get(shellState)).status).toBe("synchronizing");
        expect(
          Option.getOrThrow((yield* SubscriptionRef.get(shellState)).snapshot).threads,
        ).toEqual(activeSnapshot.threads);
        expect(yield* Ref.get(removedThreads)).toEqual([]);

        yield* Queue.offer(replacementEvents, {
          kind: "snapshot",
          snapshot: { ...activeSnapshot, snapshotSequence: 2, threads: [] },
        });
        yield* Queue.offer(replacementEvents, { kind: "synchronized" });
        yield* SubscriptionRef.changes(shellState).pipe(
          Stream.filter(
            (value) =>
              value.status === "live" &&
              Option.isSome(value.snapshot) &&
              value.snapshot.value.snapshotSequence === 2,
          ),
          Stream.runHead,
        );

        expect(yield* Ref.get(removedThreads)).toEqual([threadId]);
        yield* persistCachedThread(
          cache,
          TARGET.environmentId,
          { snapshotSequence: 1, projection: { thread: { id: threadId } } } as never,
          generationBeforeArchive,
        );
        expect(yield* Ref.get(savedThreads)).toEqual([]);
      }),
  );

  it.effect("retries failed detail eviction while the thread remains absent", () =>
    Effect.gen(function* () {
      const staleThreadId = ThreadId.make("stale-thread");
      const cachedSnapshot: OrchestrationV2ShellSnapshot = {
        ...v2ShellSnapshot,
        snapshotSequence: 1,
        threads: [{ ...v2ShellSnapshot.threads[0]!, id: staleThreadId }],
      };
      const httpSnapshot: OrchestrationV2ShellSnapshot = {
        ...cachedSnapshot,
        snapshotSequence: 2,
        threads: [],
      };
      const events = yield* Queue.unbounded<OrchestrationV2ShellStreamItem>();
      const capturedInput = yield* SubscriptionRef.make(false);
      const evictionAttempts = yield* Ref.make(0);
      const client = {
        [ORCHESTRATION_V2_WS_METHODS.subscribeShell]: () =>
          Stream.unwrap(
            SubscriptionRef.set(capturedInput, true).pipe(Effect.as(Stream.fromQueue(events))),
          ),
      } as unknown as WsRpcProtocolClient;
      const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
        target: TARGET,
        state: yield* SubscriptionRef.make(AVAILABLE_CONNECTION_STATE),
        session: yield* SubscriptionRef.make(Option.some(session(client))),
        prepared: yield* SubscriptionRef.make(Option.some(PREPARED)),
        connect: Effect.void,
        disconnect: Effect.void,
        retryNow: Effect.void,
      } satisfies EnvironmentSupervisor.EnvironmentSupervisor["Service"]);
      const cache = Persistence.EnvironmentCacheStore.of({
        loadShell: () => Effect.succeedSome(cachedSnapshot),
        saveShell: () => Effect.void,
        loadThread: () => Effect.succeedNone,
        saveThread: () => Effect.void,
        removeThread: () =>
          Ref.updateAndGet(evictionAttempts, (attempts) => attempts + 1).pipe(
            Effect.flatMap((attempts) =>
              attempts < 3
                ? Effect.fail(
                    new Persistence.ConnectionPersistenceError({
                      operation: "remove-thread",
                      message: "temporary failure",
                    }),
                  )
                : Effect.void,
            ),
          ),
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
      const shellState = yield* makeShellState().pipe(
        Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
        Effect.provideService(Persistence.EnvironmentCacheStore, cache),
        Effect.provideService(
          ShellSnapshotLoader.ShellSnapshotLoader,
          ShellSnapshotLoader.ShellSnapshotLoader.of({
            load: () => Effect.succeedSome(httpSnapshot),
          }),
        ),
      );

      yield* SubscriptionRef.changes(capturedInput).pipe(
        Stream.filter((subscribed) => subscribed),
        Stream.runHead,
      );
      expect(yield* Ref.get(evictionAttempts)).toBe(1);

      yield* Queue.offer(events, {
        kind: "snapshot",
        snapshot: { ...httpSnapshot, snapshotSequence: 3 },
      });
      yield* SubscriptionRef.changes(shellState).pipe(
        Stream.filter(
          (value) => Option.isSome(value.snapshot) && value.snapshot.value.snapshotSequence === 3,
        ),
        Stream.runHead,
      );

      expect(yield* Ref.get(evictionAttempts)).toBe(2);

      // A batch that leaves membership unchanged still retries pending removals,
      // then stops once the removal succeeds.
      const awaitSequence = (sequence: number) =>
        SubscriptionRef.changes(shellState).pipe(
          Stream.filter(
            (value) =>
              Option.isSome(value.snapshot) && value.snapshot.value.snapshotSequence === sequence,
          ),
          Stream.runHead,
        );
      yield* Queue.offer(events, { kind: "project.updated", sequence: 4, project: v2Project });
      yield* awaitSequence(4);
      expect(yield* Ref.get(evictionAttempts)).toBe(3);
      yield* Queue.offer(events, { kind: "project.updated", sequence: 5, project: v2Project });
      yield* awaitSequence(5);
      expect(yield* Ref.get(evictionAttempts)).toBe(3);
    }),
  );

  it.effect("evicts persisted details missing from an authoritative active shell", () =>
    Effect.gen(function* () {
      const activeThreadId = ThreadId.make("active-thread");
      const archivedThreadId = ThreadId.make("archived-before-restart");
      const liveThreadId = ThreadId.make("created-after-snapshot");
      const warmThreadId = ThreadId.make("archived-while-warm");
      const httpSnapshot: OrchestrationV2ShellSnapshot = {
        ...v2ShellSnapshot,
        snapshotSequence: 2,
        threads: [{ ...v2ShellSnapshot.threads[0]!, id: activeThreadId }],
        archivedThreads: [],
      };
      const events = yield* Queue.unbounded<OrchestrationV2ShellStreamItem>();
      const subscribed = yield* SubscriptionRef.make(false);
      const removedThreads = yield* Ref.make<ThreadId[]>([]);
      const client = {
        [ORCHESTRATION_V2_WS_METHODS.subscribeShell]: () =>
          Stream.unwrap(
            SubscriptionRef.set(subscribed, true).pipe(Effect.as(Stream.fromQueue(events))),
          ),
      } as unknown as WsRpcProtocolClient;
      const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
        target: TARGET,
        state: yield* SubscriptionRef.make(AVAILABLE_CONNECTION_STATE),
        session: yield* SubscriptionRef.make(Option.some(session(client))),
        prepared: yield* SubscriptionRef.make(Option.some(PREPARED)),
        connect: Effect.void,
        disconnect: Effect.void,
        retryNow: Effect.void,
      } satisfies EnvironmentSupervisor.EnvironmentSupervisor["Service"]);
      // A restart lost the in-memory retry, and the shell cache is empty.
      const cache = Persistence.EnvironmentCacheStore.of({
        loadShell: () => Effect.succeedNone,
        saveShell: () => Effect.void,
        loadThread: () => Effect.succeedNone,
        saveThread: () => Effect.void,
        removeThread: (_environmentId, threadId) =>
          Ref.update(removedThreads, (threadIds) => [...threadIds, threadId]),
        saveThreadIfNewer: () => Effect.succeed(false),
        listThreadIds: () =>
          Effect.succeed([activeThreadId, archivedThreadId, liveThreadId, warmThreadId]),
        loadServerConfig: () => Effect.succeedNone,
        saveServerConfig: () => Effect.void,
        loadVcsRefs: () => Effect.succeedNone,
        saveVcsRefs: () => Effect.void,
        removeVcsRefs: () => Effect.void,
        clearVcsRefs: () => Effect.void,
        clear: () => Effect.void,
      });
      // An open detail owns its own lifecycle and may postdate the snapshot.
      yield* retainLiveCachedThread(cache, TARGET.environmentId, liveThreadId);
      // A warm resume snapshot outlives its closed subscription and does not
      // observe the archive, so it must not exempt the persisted detail.
      let warmEvictions = 0;
      const releaseWarmSnapshot = retainCachedThreadUnsafe(
        cache,
        TARGET.environmentId,
        warmThreadId,
        () => (warmEvictions += 1),
      );
      yield* Effect.addFinalizer(() => Effect.sync(releaseWarmSnapshot));
      yield* makeShellState().pipe(
        Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
        Effect.provideService(Persistence.EnvironmentCacheStore, cache),
        Effect.provideService(
          ShellSnapshotLoader.ShellSnapshotLoader,
          ShellSnapshotLoader.ShellSnapshotLoader.of({
            load: () => Effect.succeedSome(httpSnapshot),
          }),
        ),
      );

      yield* SubscriptionRef.changes(subscribed).pipe(
        Stream.filter((value) => value),
        Stream.runHead,
      );
      expect(yield* Ref.get(removedThreads)).toEqual([archivedThreadId, warmThreadId]);
      expect(warmEvictions).toBe(1);
      expect(isCachedThreadEvicted(cache, TARGET.environmentId, warmThreadId)).toBe(true);
    }),
  );

  it.effect(
    "keeps a thread archived and restored in one batch through a late archive acknowledgement",
    () =>
      Effect.gen(function* () {
        const threadId = ThreadId.make("restored-in-batch");
        const thread = { ...v2ShellSnapshot.threads[0]!, id: threadId };
        const activeSnapshot: OrchestrationV2ShellSnapshot = {
          ...v2ShellSnapshot,
          snapshotSequence: 1,
          threads: [thread],
        };
        const events = yield* Queue.unbounded<OrchestrationV2ShellStreamItem>();
        const subscribed = yield* SubscriptionRef.make(false);
        const archiveStarted = yield* Deferred.make<void>();
        const archiveAcknowledged = yield* Deferred.make<void>();
        const removedThreads = yield* Ref.make<ThreadId[]>([]);
        const client = {
          [ORCHESTRATION_V2_WS_METHODS.subscribeShell]: () =>
            Stream.unwrap(
              SubscriptionRef.set(subscribed, true).pipe(Effect.as(Stream.fromQueue(events))),
            ),
          [ORCHESTRATION_V2_WS_METHODS.dispatchCommand]: () =>
            Deferred.succeed(archiveStarted, undefined).pipe(
              Effect.andThen(Deferred.await(archiveAcknowledged)),
              Effect.as({ sequence: 2 }),
            ),
        } as unknown as WsRpcProtocolClient;
        const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
          target: TARGET,
          state: yield* SubscriptionRef.make(AVAILABLE_CONNECTION_STATE),
          session: yield* SubscriptionRef.make(Option.some(session(client))),
          prepared: yield* SubscriptionRef.make(Option.some(PREPARED)),
          connect: Effect.void,
          disconnect: Effect.void,
          retryNow: Effect.void,
        } satisfies EnvironmentSupervisor.EnvironmentSupervisor["Service"]);
        const cache = Persistence.EnvironmentCacheStore.of({
          loadShell: () => Effect.succeedNone,
          saveShell: () => Effect.void,
          loadThread: () => Effect.succeedNone,
          saveThread: () => Effect.void,
          removeThread: (_environmentId, removedThreadId) =>
            Ref.update(removedThreads, (threadIds) => [...threadIds, removedThreadId]),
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
        // The detail subscription closed; only its warm snapshot remains.
        let warmEvictions = 0;
        const releaseWarmSnapshot = retainCachedThreadUnsafe(
          cache,
          TARGET.environmentId,
          threadId,
          () => (warmEvictions += 1),
        );
        yield* Effect.addFinalizer(() => Effect.sync(releaseWarmSnapshot));
        const shellState = yield* makeShellState().pipe(
          Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
          Effect.provideService(Persistence.EnvironmentCacheStore, cache),
          Effect.provideService(
            ShellSnapshotLoader.ShellSnapshotLoader,
            ShellSnapshotLoader.ShellSnapshotLoader.of({
              load: () => Effect.succeedSome(activeSnapshot),
            }),
          ),
        );
        yield* SubscriptionRef.changes(subscribed).pipe(
          Stream.filter((value) => value),
          Stream.runHead,
        );

        const archive = yield* archiveThreadAndEvictCache({
          commandId: CommandId.make("archive-command"),
          threadId,
        }).pipe(
          Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
          Effect.provideService(Persistence.EnvironmentCacheStore, cache),
          Effect.forkChild({ startImmediately: true }),
        );
        yield* Deferred.await(archiveStarted);

        // This client's archive and another client's unarchive arrive together,
        // so the batch leaves shell membership unchanged.
        yield* Queue.offerAll(events, [
          { kind: "thread.removed", sequence: 2, location: "active", threadId },
          { kind: "thread.updated", sequence: 3, location: "active", thread },
        ]);
        const restored = yield* SubscriptionRef.changes(shellState).pipe(
          Stream.filter(
            (value) => Option.isSome(value.snapshot) && value.snapshot.value.snapshotSequence === 3,
          ),
          Stream.runHead,
        );
        expect(
          Option.getOrThrow(Option.getOrThrow(restored).snapshot).threads.map(({ id }) => id),
        ).toEqual([threadId]);

        yield* Deferred.succeed(archiveAcknowledged, undefined);
        expect(yield* Fiber.join(archive)).toEqual({ sequence: 2 });
        expect(isCachedThreadEvicted(cache, TARGET.environmentId, threadId)).toBe(false);
        expect(yield* Ref.get(removedThreads)).toEqual([]);
        expect(warmEvictions).toBe(0);
      }).pipe(Effect.scoped, Effect.provide(TEST_RANDOM_LAYER)),
  );

  it.effect("keeps a thread an active update restored before the archive acknowledgement", () =>
    Effect.gen(function* () {
      const threadId = ThreadId.make("restored-before-acknowledgement");
      const harness = yield* startArchiveWithLateAcknowledgement(threadId);

      yield* harness.deliverCoalescedRestore;
      expect(yield* harness.acknowledge).toEqual({ sequence: 2 });

      expect(isCachedThreadEvicted(harness.cache, TARGET.environmentId, threadId)).toBe(false);
      expect(yield* Ref.get(harness.removedThreads)).toEqual([]);
      expect(harness.warm.evictions).toBe(0);
    }).pipe(Effect.scoped, Effect.provide(TEST_RANDOM_LAYER)),
  );

  it.effect("revives a thread an active update restored after the archive acknowledgement", () =>
    Effect.gen(function* () {
      const threadId = ThreadId.make("restored-after-acknowledgement");
      const harness = yield* startArchiveWithLateAcknowledgement(threadId);

      expect(yield* harness.acknowledge).toEqual({ sequence: 2 });
      expect(isCachedThreadEvicted(harness.cache, TARGET.environmentId, threadId)).toBe(true);
      const evictedGeneration = cachedThreadGeneration(
        harness.cache,
        TARGET.environmentId,
        threadId,
      );

      yield* harness.deliverCoalescedRestore;

      expect(isCachedThreadEvicted(harness.cache, TARGET.environmentId, threadId)).toBe(false);
      expect(cachedThreadGeneration(harness.cache, TARGET.environmentId, threadId)).toBeGreaterThan(
        evictedGeneration,
      );
    }).pipe(Effect.scoped, Effect.provide(TEST_RANDOM_LAYER)),
  );

  it.effect("revives an acknowledged eviction that a sequence reset lists as active", () =>
    Effect.gen(function* () {
      const threadId = ThreadId.make("reset-after-acknowledgement");
      const harness = yield* startArchiveWithLateAcknowledgement(threadId, 100);

      expect(yield* harness.acknowledge).toEqual({ sequence: 101 });
      expect(isCachedThreadEvicted(harness.cache, TARGET.environmentId, threadId)).toBe(true);

      yield* harness.deliverResetSnapshot(5);

      expect(isCachedThreadEvicted(harness.cache, TARGET.environmentId, threadId)).toBe(false);
    }).pipe(Effect.scoped, Effect.provide(TEST_RANDOM_LAYER)),
  );

  it.effect("skips an archive acknowledgement that crosses a sequence reset", () =>
    Effect.gen(function* () {
      const threadId = ThreadId.make("reset-before-acknowledgement");
      const harness = yield* startArchiveWithLateAcknowledgement(threadId, 100);

      yield* harness.deliverResetSnapshot(5);
      expect(yield* harness.acknowledge).toEqual({ sequence: 101 });

      expect(isCachedThreadEvicted(harness.cache, TARGET.environmentId, threadId)).toBe(false);
      expect(yield* Ref.get(harness.removedThreads)).toEqual([]);
      expect(harness.warm.evictions).toBe(0);
    }).pipe(Effect.scoped, Effect.provide(TEST_RANDOM_LAYER)),
  );

  it.effect("evicts on the archive acknowledgement without a later active update", () =>
    Effect.gen(function* () {
      const threadId = ThreadId.make("archived");
      const harness = yield* startArchiveWithLateAcknowledgement(threadId);

      expect(yield* harness.acknowledge).toEqual({ sequence: 2 });

      expect(isCachedThreadEvicted(harness.cache, TARGET.environmentId, threadId)).toBe(true);
      expect(yield* Ref.get(harness.removedThreads)).toEqual([threadId]);
      expect(harness.warm.evictions).toBe(1);
    }).pipe(Effect.scoped, Effect.provide(TEST_RANDOM_LAYER)),
  );

  it.effect.each([
    "supported",
    "resumed",
    "unsupported",
    "failed",
    "stale",
    "live",
    "revived",
    "newer-active",
  ] as const)(
    "%s membership validation preserves active omissions and cleans disconnected archives",
    (mode) =>
      Effect.gen(function* () {
        if (mode === "resumed") yield* TestClock.setTime(0);
        const archived = ThreadId.make("archived-offline");
        const omitted = ThreadId.make("older-settled-active");
        const savedOnly = ThreadId.make("archived-without-shell-cache");
        const removed = yield* Ref.make<ThreadId[]>([]);
        const checked = yield* Ref.make<ReadonlyArray<ThreadId>>([]);
        const events = yield* Queue.unbounded<OrchestrationV2ShellStreamItem>();
        const activeIds = yield* Ref.make([omitted]);
        const savedIds = yield* Ref.make([archived, omitted, savedOnly]);
        const subscribed = yield* Deferred.make<void>();
        const client = {
          [ORCHESTRATION_V2_WS_METHODS.subscribeShell]: () =>
            Stream.unwrap(
              Deferred.succeed(subscribed, undefined).pipe(Effect.as(Stream.fromQueue(events))),
            ),
          "orchestration.getActiveThreadIds": (input: { threadIds: ReadonlyArray<ThreadId> }) =>
            Ref.set(checked, input.threadIds).pipe(
              Effect.andThen(
                mode === "failed"
                  ? Effect.fail({ _tag: "MembershipLookupFailed" as const })
                  : Effect.void,
              ),
              Effect.andThen(
                mode === "revived"
                  ? restoreCachedThread(cache, TARGET.environmentId, archived)
                  : Effect.void,
              ),
              Effect.andThen(
                mode === "newer-active"
                  ? Effect.sync(() =>
                      observeActiveCachedThreads(cache, TARGET.environmentId, [archived], 4, false),
                    )
                  : Effect.void,
              ),
              Effect.andThen(Ref.get(activeIds)),
              Effect.map((threadIds) => ({
                snapshotSequence: mode === "stale" ? 0 : 3,
                threadIds,
              })),
            ),
        } as unknown as WsRpcProtocolClient;
        const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
          target: TARGET,
          state: yield* SubscriptionRef.make(AVAILABLE_CONNECTION_STATE),
          session: yield* SubscriptionRef.make<Option.Option<RpcSession.RpcSession>>(
            Option.some({
              ...session(client),
              initialConfig: Effect.succeed({
                environment: { serverVersion: "1.0.0" },
                shellResumeCompletionMarker: true,
                shellThreadFamilies: true,
                shellOlderSettled: true,
                shellThreadMembership: mode !== "unsupported",
              } as never),
            }),
          ),
          prepared: yield* SubscriptionRef.make(Option.some(PREPARED)),
          connect: Effect.void,
          disconnect: Effect.void,
          retryNow: Effect.void,
        });
        const cache = Persistence.EnvironmentCacheStore.of({
          loadShell: () =>
            Effect.succeedSome({
              ...LIVE_SHELL_SNAPSHOT,
              threads:
                mode === "resumed"
                  ? LIVE_SHELL_SNAPSHOT.threads
                  : [archived, omitted].map((id) => ({ ...v2ThreadShell, id })),
              ...(mode === "resumed"
                ? {
                    origin: {
                      serverVersion: "1.0.0",
                      databaseMigration: null,
                      omitIdleSubagents: true,
                      omitOlderSettled: true,
                      shellThreadMembership: true,
                      snapshotAt: 0,
                    },
                  }
                : {}),
            }),
          saveShell: () => Effect.void,
          saveThreadIfNewer: () => Effect.succeed(false),
          listThreadIds: () => Ref.get(savedIds),
          loadThread: () => Effect.succeedNone,
          saveThread: () => Effect.void,
          removeThread: (_environmentId, threadId) =>
            Ref.update(removed, (ids) => [...ids, threadId]),
          loadServerConfig: () => Effect.succeedNone,
          saveServerConfig: () => Effect.void,
          loadVcsRefs: () => Effect.succeedNone,
          saveVcsRefs: () => Effect.void,
          removeVcsRefs: () => Effect.void,
          clearVcsRefs: () => Effect.void,
          clear: () => Effect.void,
        });
        if (mode === "live") yield* retainLiveCachedThread(cache, TARGET.environmentId, archived);
        if (mode === "newer-active") {
          const release = retainCachedThreadUnsafe(cache, TARGET.environmentId, archived);
          yield* Effect.addFinalizer(() => Effect.sync(release));
        }
        const state = yield* makeShellState().pipe(
          Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
          Effect.provideService(Persistence.EnvironmentCacheStore, cache),
          Effect.provideService(ShellSnapshotLoader.ShellSnapshotLoader, {
            load: () => Effect.succeedSome({ ...LIVE_SHELL_SNAPSHOT, snapshotSequence: 2 }),
          }),
        );
        yield* Deferred.await(subscribed);
        if (mode === "resumed") {
          yield* Queue.offer(events, { kind: "synchronized" });
          yield* SubscriptionRef.changes(state).pipe(
            Stream.filter((value) => value.status === "live"),
            Stream.runHead,
          );
        }
        const current = yield* SubscriptionRef.get(state);
        if (mode === "unsupported" || mode === "failed" || mode === "stale") {
          expect(yield* Ref.get(removed)).toEqual([]);
          expect(current.removedAt.size).toBe(0);
          if (mode === "unsupported") expect(yield* Ref.get(checked)).toEqual([]);
          return;
        }
        expect(yield* Ref.get(removed)).toEqual(
          mode === "supported" || mode === "resumed" ? [archived, savedOnly] : [savedOnly],
        );
        expect(current.removedAt.get(archived)).toBe(
          mode === "supported" || mode === "resumed" || mode === "live" ? 3 : undefined,
        );
        expect(new Set(yield* Ref.get(checked))).toEqual(new Set([archived, omitted, savedOnly]));
        expect(current.removedAt.has(omitted)).toBe(false);
        expect(Option.getOrThrow(current.snapshot).threads).toEqual(LIVE_SHELL_SNAPSHOT.threads);
        // Even without a saved detail, the omitted UI baseline needs validation on reconnect.
        yield* Ref.set(savedIds, []);
        yield* Ref.set(activeIds, []);
        yield* Queue.offer(events, {
          kind: "snapshot",
          snapshot: { ...LIVE_SHELL_SNAPSHOT, snapshotSequence: 3 },
        });
        yield* SubscriptionRef.changes(state).pipe(
          Stream.filter((value) => value.removedAt.has(omitted)),
          Stream.runHead,
        );
        expect(yield* Ref.get(removed)).toEqual(
          mode === "supported" || mode === "resumed"
            ? [archived, savedOnly, omitted]
            : [savedOnly, omitted],
        );
        yield* Queue.offer(events, {
          kind: "thread.updated",
          sequence: 4,
          location: "active",
          thread: { ...v2ThreadShell, id: omitted },
        });
        yield* SubscriptionRef.changes(state).pipe(
          Stream.filter((value) =>
            Option.exists(value.snapshot, (snapshot) => snapshot.snapshotSequence === 4),
          ),
          Stream.runHead,
        );
        expect(isCachedThreadEvicted(cache, TARGET.environmentId, omitted)).toBe(false);
      }),
  );

  it.effect.each(["membership", "detail"] as const)(
    "%s revival cancels a failed membership eviction retry",
    (revival) =>
      Effect.gen(function* () {
        const threadId = v2ThreadShell.id;
        const events = yield* Queue.unbounded<OrchestrationV2ShellStreamItem>();
        const subscribed = yield* Deferred.make<void>();
        const activeIds = yield* Ref.make<ReadonlyArray<ThreadId>>([]);
        const removals = yield* Ref.make(0);
        const saves = yield* Ref.make(0);
        const client = {
          [ORCHESTRATION_V2_WS_METHODS.subscribeShell]: () =>
            Stream.unwrap(
              Deferred.succeed(subscribed, undefined).pipe(Effect.as(Stream.fromQueue(events))),
            ),
          [ORCHESTRATION_V2_WS_METHODS.getActiveThreadIds]: () =>
            Ref.get(activeIds).pipe(
              Effect.map((threadIds) => ({ snapshotSequence: 2, threadIds })),
            ),
        } as unknown as WsRpcProtocolClient;
        const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
          target: TARGET,
          state: yield* SubscriptionRef.make(AVAILABLE_CONNECTION_STATE),
          session: yield* SubscriptionRef.make<Option.Option<RpcSession.RpcSession>>(
            Option.some({
              ...session(client),
              initialConfig: Effect.succeed({
                environment: { serverVersion: "1.0.0" },
                shellThreadFamilies: true,
                shellThreadMembership: true,
              } as never),
            }),
          ),
          prepared: yield* SubscriptionRef.make(Option.some(PREPARED)),
          connect: Effect.void,
          disconnect: Effect.void,
          retryNow: Effect.void,
        });
        const cache = Persistence.EnvironmentCacheStore.of({
          loadShell: () => Effect.succeedSome(LIVE_SHELL_SNAPSHOT),
          saveShell: () => Effect.void,
          saveThreadIfNewer: () => Effect.succeed(false),
          listThreadIds: () => Effect.succeed([threadId]),
          loadThread: () => Effect.succeedNone,
          saveThread: () => Ref.update(saves, (count) => count + 1),
          removeThread: () =>
            Ref.updateAndGet(removals, (count) => count + 1).pipe(
              Effect.flatMap((count) =>
                count === 1
                  ? Effect.fail(
                      new Persistence.ConnectionPersistenceError({
                        operation: "remove-thread",
                        message: "temporary failure",
                      }),
                    )
                  : Effect.void,
              ),
            ),
          loadServerConfig: () => Effect.succeedNone,
          saveServerConfig: () => Effect.void,
          loadVcsRefs: () => Effect.succeedNone,
          saveVcsRefs: () => Effect.void,
          removeVcsRefs: () => Effect.void,
          clearVcsRefs: () => Effect.void,
          clear: () => Effect.void,
        });
        const shell = yield* makeShellState().pipe(
          Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
          Effect.provideService(Persistence.EnvironmentCacheStore, cache),
          Effect.provideService(ShellSnapshotLoader.ShellSnapshotLoader, {
            load: () =>
              Effect.succeedSome({ ...LIVE_SHELL_SNAPSHOT, snapshotSequence: 2, threads: [] }),
          }),
        );
        yield* Deferred.await(subscribed);
        expect(yield* Ref.get(removals)).toBe(1);
        expect(isCachedThreadEvicted(cache, TARGET.environmentId, threadId)).toBe(true);
        const generation = (yield* SubscriptionRef.get(shell)).generation;
        if (revival === "membership") {
          yield* Ref.set(activeIds, [threadId]);
          yield* Queue.offer(events, {
            kind: "snapshot",
            snapshot: { ...LIVE_SHELL_SNAPSHOT, snapshotSequence: 2, threads: [] },
          });
        } else {
          yield* restoreCachedThread(cache, TARGET.environmentId, threadId);
          yield* retainLiveCachedThread(cache, TARGET.environmentId, threadId);
          observeActiveCachedThreads(cache, TARGET.environmentId, [threadId], 4, false);
          yield* persistCachedThread(
            cache,
            TARGET.environmentId,
            { snapshotSequence: 4, projection: v2Projection },
            cachedThreadGeneration(cache, TARGET.environmentId, threadId),
          );
          yield* Queue.offer(events, { kind: "project.updated", sequence: 3, project: v2Project });
        }
        yield* SubscriptionRef.changes(shell).pipe(
          Stream.filter((value) =>
            revival === "membership"
              ? value.generation > generation
              : Option.exists(value.snapshot, (snapshot) => snapshot.snapshotSequence === 3),
          ),
          Stream.runHead,
        );
        expect(yield* Ref.get(removals)).toBe(1);
        expect(isCachedThreadEvicted(cache, TARGET.environmentId, threadId)).toBe(false);
        yield* persistCachedThread(
          cache,
          TARGET.environmentId,
          { snapshotSequence: 4, projection: v2Projection },
          cachedThreadGeneration(cache, TARGET.environmentId, threadId),
        );
        expect(yield* Ref.get(saves)).toBe(revival === "detail" ? 2 : 1);
      }),
  );

  it.effect("membership revival preserves a newer archive queued behind persistence", () =>
    Effect.gen(function* () {
      const threadId = v2ThreadShell.id;
      const writeStarted = yield* Deferred.make<void>();
      const finishWrite = yield* Deferred.make<void>();
      const revive = ThreadCache.reviveCachedThread;
      // Queue a newer archive after the shell's generation check but before revival gets the lock.
      using _revive = vi.spyOn(ThreadCache, "reviveCachedThread").mockImplementation((...args) =>
        Effect.gen(function* () {
          const write = yield* persistCachedThread(
            cache,
            TARGET.environmentId,
            { snapshotSequence: 1, projection: v2Projection },
            0,
          ).pipe(Effect.forkChild({ startImmediately: true }));
          yield* Deferred.await(writeStarted);
          const archive = yield* evictCachedThread(
            cache,
            TARGET.environmentId,
            threadId,
            () => true,
            3,
          ).pipe(Effect.forkChild({ startImmediately: true }));
          const revival = yield* revive(...args).pipe(Effect.forkChild({ startImmediately: true }));
          yield* Deferred.succeed(finishWrite, undefined);
          yield* Fiber.join(write);
          yield* Fiber.join(archive);
          return yield* Fiber.join(revival);
        }),
      );
      const subscribed = yield* Deferred.make<void>();
      const client = {
        [ORCHESTRATION_V2_WS_METHODS.subscribeShell]: () =>
          Stream.unwrap(Deferred.succeed(subscribed, undefined).pipe(Effect.as(Stream.never))),
        [ORCHESTRATION_V2_WS_METHODS.getActiveThreadIds]: () =>
          Effect.succeed({ snapshotSequence: 2, threadIds: [threadId] }),
      } as unknown as WsRpcProtocolClient;
      const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
        target: TARGET,
        state: yield* SubscriptionRef.make(AVAILABLE_CONNECTION_STATE),
        session: yield* SubscriptionRef.make<Option.Option<RpcSession.RpcSession>>(
          Option.some({
            ...session(client),
            initialConfig: Effect.succeed({
              environment: { serverVersion: "1.0.0" },
              shellThreadFamilies: true,
              shellThreadMembership: true,
            } as never),
          }),
        ),
        prepared: yield* SubscriptionRef.make(Option.some(PREPARED)),
        connect: Effect.void,
        disconnect: Effect.void,
        retryNow: Effect.void,
      });
      const cache = Persistence.EnvironmentCacheStore.of({
        loadShell: () => Effect.succeedSome(LIVE_SHELL_SNAPSHOT),
        saveShell: () => Effect.void,
        saveThreadIfNewer: () => Effect.succeed(false),
        listThreadIds: () => Effect.succeed([threadId]),
        loadThread: () => Effect.succeedNone,
        saveThread: () =>
          Deferred.succeed(writeStarted, undefined).pipe(
            Effect.andThen(Deferred.await(finishWrite)),
          ),
        removeThread: () =>
          Effect.fail(
            new Persistence.ConnectionPersistenceError({
              operation: "remove-thread",
              message: "temporary failure",
            }),
          ),
        loadServerConfig: () => Effect.succeedNone,
        saveServerConfig: () => Effect.void,
        loadVcsRefs: () => Effect.succeedNone,
        saveVcsRefs: () => Effect.void,
        removeVcsRefs: () => Effect.void,
        clearVcsRefs: () => Effect.void,
        clear: () => Effect.void,
      });
      const release = retainCachedThreadUnsafe(cache, TARGET.environmentId, threadId);
      yield* Effect.addFinalizer(() => Effect.sync(release));
      yield* makeShellState().pipe(
        Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
        Effect.provideService(Persistence.EnvironmentCacheStore, cache),
        Effect.provideService(ShellSnapshotLoader.ShellSnapshotLoader, {
          load: () =>
            Effect.succeedSome({ ...LIVE_SHELL_SNAPSHOT, snapshotSequence: 2, threads: [] }),
        }),
      );
      yield* Deferred.await(subscribed);
      expect(isCachedThreadEvicted(cache, TARGET.environmentId, threadId)).toBe(true);
      expect(cachedThreadGeneration(cache, TARGET.environmentId, threadId)).toBe(1);
      expect(
        yield* persistCachedThread(
          cache,
          TARGET.environmentId,
          { snapshotSequence: 2, projection: v2Projection },
          1,
        ),
      ).toBe(false);
    }),
  );

  it.effect("opts in to shell omissions and counts authoritative snapshots and removals", () =>
    Effect.gen(function* () {
      const removedDetails = yield* Ref.make<ThreadId[]>([]);
      const events = yield* Queue.unbounded<OrchestrationV2ShellStreamItem>();
      const subscribeInputs = yield* Queue.unbounded<unknown>();
      const loadOptions = yield* Ref.make<ReadonlyArray<unknown>>([]);
      const client = {
        [ORCHESTRATION_V2_WS_METHODS.subscribeShell]: (input: unknown) =>
          Stream.unwrap(
            Queue.offer(subscribeInputs, input).pipe(Effect.as(Stream.fromQueue(events))),
          ),
      } as unknown as WsRpcProtocolClient;
      const familySession: RpcSession.RpcSession = {
        ...session(client),
        initialConfig: Effect.succeed({
          shellResumeCompletionMarker: true,
          shellThreadFamilies: true,
          shellOlderSettled: true,
          environment: { serverVersion: "1.0.0", databaseMigration: 70 },
        } as never),
      };
      const activeSession = yield* SubscriptionRef.make(Option.some(familySession));
      const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
        target: TARGET,
        state: yield* SubscriptionRef.make(AVAILABLE_CONNECTION_STATE),
        session: activeSession,
        prepared: yield* SubscriptionRef.make(Option.some(PREPARED)),
        connect: Effect.void,
        disconnect: Effect.void,
        retryNow: Effect.void,
      } satisfies EnvironmentSupervisor.EnvironmentSupervisor["Service"]);
      const cache = Persistence.EnvironmentCacheStore.of({
        loadShell: () => Effect.succeedNone,
        saveShell: () => Effect.void,
        loadThread: () => Effect.succeedNone,
        saveThread: () => Effect.void,
        removeThread: (_environmentId, threadId) =>
          Ref.update(removedDetails, (ids) => [...ids, threadId]),
        saveThreadIfNewer: () => Effect.succeed(false),
        listThreadIds: () => Effect.succeed([ThreadId.make("omitted-idle-child")]),
        loadServerConfig: () => Effect.succeedNone,
        saveServerConfig: () => Effect.void,
        loadVcsRefs: () => Effect.succeedNone,
        saveVcsRefs: () => Effect.void,
        removeVcsRefs: () => Effect.void,
        clearVcsRefs: () => Effect.void,
        clear: () => Effect.void,
      });
      const snapshotLoader = ShellSnapshotLoader.ShellSnapshotLoader.of({
        load: (_prepared, options) =>
          Ref.update(loadOptions, (all) => [...all, options]).pipe(
            Effect.as(Option.some(LIVE_SHELL_SNAPSHOT)),
          ),
      });
      const shellState = yield* makeShellState().pipe(
        Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
        Effect.provideService(Persistence.EnvironmentCacheStore, cache),
        Effect.provideService(ShellSnapshotLoader.ShellSnapshotLoader, snapshotLoader),
      );
      const stateWhere = (predicate: (state: EnvironmentShells.EnvironmentShellState) => boolean) =>
        SubscriptionRef.changes(shellState).pipe(Stream.filter(predicate), Stream.runHead);

      // Both transports must omit, or omitted children would come back through the socket.
      expect(yield* Queue.take(subscribeInputs)).toMatchObject({
        afterSequence: 1,
        omitIdleSubagents: true,
        omitOlderSettled: true,
      });
      expect(yield* Ref.get(loadOptions)).toEqual([
        { omitIdleSubagents: true, omitOlderSettled: true },
      ]);
      const loaded = Option.getOrThrow(yield* stateWhere((state) => state.generation > 0));
      expect(loaded.removedAt.size).toBe(0);
      expect(yield* Ref.get(removedDetails)).toEqual([]);

      const gone = ThreadId.make("thread-gone");
      yield* Queue.offer(events, {
        kind: "snapshot",
        snapshot: { ...LIVE_SHELL_SNAPSHOT, threads: [] },
        resolvedRepositoryIdentityRoots: [],
      });
      yield* Queue.offer(events, {
        kind: "thread.removed",
        sequence: 2,
        location: "active",
        threadId: gone,
      });
      const removed = Option.getOrThrow(yield* stateWhere((state) => state.removedAt.size > 0));
      // An enrichment refresh is not authoritative.
      expect(removed.generation).toBe(loaded.generation);
      expect(removed.removedAt.get(gone)).toBe(2);
      expect(yield* Ref.get(removedDetails)).toEqual([gone]);

      yield* Queue.offer(events, {
        kind: "snapshot",
        snapshot: { ...LIVE_SHELL_SNAPSHOT, snapshotSequence: 5, threads: [] },
      });
      const reset = Option.getOrThrow(
        yield* stateWhere((state) => state.generation > loaded.generation),
      );
      expect(reset.removedAt.size).toBe(0);
      expect(yield* Ref.get(removedDetails)).toEqual([gone]);

      // A reconnect resumes the server-loaded shell from its cursor, with no second HTTP load.
      yield* SubscriptionRef.set(activeSession, Option.some({ ...familySession }));
      expect(yield* Queue.take(subscribeInputs)).toMatchObject({
        afterSequence: 5,
        omitIdleSubagents: true,
        omitOlderSettled: true,
      });
      expect(yield* Ref.get(loadOptions)).toHaveLength(1);

      // A migrated server may have rewritten rows without events, so it reloads.
      yield* SubscriptionRef.set(
        activeSession,
        Option.some({
          ...familySession,
          initialConfig: familySession.initialConfig.pipe(
            Effect.map((config) => ({
              ...config,
              environment: { ...config.environment, databaseMigration: 71 },
            })),
          ),
        }),
      );
      yield* Queue.take(subscribeInputs);
      expect(yield* Ref.get(loadOptions)).toHaveLength(2);
    }),
  );
});

describe("archive reconciliation on shell cold start", () => {
  const NOW = 1_800_000_000_000;
  const HOUR = 60 * 60 * 1000;
  const CACHED_SEQUENCE = 7;
  const HTTP_SEQUENCE = 9;
  // What `session()` advertises: server 1.0.0, no omissions, no migration.
  const CURRENT_ORIGIN = {
    serverVersion: "1.0.0",
    databaseMigration: null,
    omitIdleSubagents: false,
    omitOlderSettled: false,
  };
  const RECENT_ORIGIN = { ...CURRENT_ORIGIN, snapshotAt: NOW - HOUR };

  // A server that names its shell flags in the descriptor, and the matching live config.
  const FAMILY_DESCRIPTOR = {
    serverVersion: "1.0.0",
    capabilities: { shellThreadFamilies: true, shellOlderSettled: true },
  } as ExecutionEnvironmentDescriptor;
  const FAMILY_CONFIG = {
    shellThreadFamilies: true,
    shellOlderSettled: true,
    environment: { serverVersion: "1.0.0" },
  };
  const FAMILY_FLAGS = { omitIdleSubagents: true, omitOlderSettled: true };
  const makeColdStart = Effect.fn("test.makeColdStartShell")(function* (
    origin: Persistence.ShellCacheOrigin | undefined,
    // Set for a connection that is prepared but has no session yet.
    early?: {
      readonly serverResumes: boolean;
      readonly savedThreadIds?: ReadonlyArray<ThreadId>;
      readonly checkMembership?: (
        ids: ReadonlyArray<ThreadId>,
      ) => Effect.Effect<ReadonlyArray<ThreadId>>;
    },
    membership = false,
  ) {
    yield* TestClock.setTime(NOW);
    const subscriptions = yield* Queue.unbounded<{
      readonly input: unknown;
      readonly events: Queue.Queue<OrchestrationV2ShellStreamItem>;
    }>();
    const saved = yield* Queue.unbounded<{
      readonly snapshot: OrchestrationV2ShellSnapshot;
      readonly origin: Persistence.ShellCacheOrigin | undefined;
    }>();
    const httpLoads = yield* Ref.make(0);
    const removed = yield* Ref.make<ThreadId[]>([]);
    const loadOptions = yield* Queue.unbounded<ShellSnapshotLoader.ShellSnapshotOptions>();
    const client = {
      [ORCHESTRATION_V2_WS_METHODS.subscribeShell]: (input: unknown) =>
        Stream.unwrap(
          Effect.gen(function* () {
            const events = yield* Queue.unbounded<OrchestrationV2ShellStreamItem>();
            yield* Queue.offer(subscriptions, { input, events });
            return Stream.fromQueue(events);
          }),
        ),
      [ORCHESTRATION_V2_WS_METHODS.getActiveThreadIds]: ({
        threadIds,
      }: {
        threadIds: ReadonlyArray<ThreadId>;
      }) =>
        (early?.checkMembership?.(threadIds) ?? Effect.succeed([])).pipe(
          Effect.map((active) => ({ snapshotSequence: HTTP_SEQUENCE + 20, threadIds: active })),
        ),
    } as unknown as WsRpcProtocolClient;
    const makeSession = (): RpcSession.RpcSession => ({
      ...session(client),
      initialConfig: Effect.succeed({
        shellResumeCompletionMarker: true,
        shellThreadMembership: membership,
        environment: { serverVersion: "1.0.0" },
      } as never),
    });
    const activeSession = yield* SubscriptionRef.make(
      early === undefined ? Option.some(makeSession()) : Option.none<RpcSession.RpcSession>(),
    );
    const prepared = yield* SubscriptionRef.make(
      Option.some(
        early === undefined
          ? PREPARED
          : {
              ...PREPARED,
              descriptor: {
                ...FAMILY_DESCRIPTOR,
                capabilities: {
                  ...FAMILY_DESCRIPTOR.capabilities,
                  shellThreadMembership: membership,
                },
              },
            },
      ),
    );
    const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
      target: TARGET,
      state: yield* SubscriptionRef.make(AVAILABLE_CONNECTION_STATE),
      session: activeSession,
      prepared,
      connect: Effect.void,
      disconnect: Effect.void,
      retryNow: Effect.void,
    } satisfies EnvironmentSupervisor.EnvironmentSupervisor["Service"]);
    const cache = Persistence.EnvironmentCacheStore.of({
      loadShell: () =>
        Effect.succeedSome({
          ...v2ShellSnapshot,
          snapshotSequence: CACHED_SEQUENCE,
          ...(origin === undefined ? {} : { origin }),
        }),
      saveShell: (_environmentId, snapshot, origin?: Persistence.ShellCacheOrigin) =>
        Queue.offer(saved, { snapshot, origin }).pipe(Effect.asVoid),
      saveThreadIfNewer: () => Effect.succeed(false),
      listThreadIds: () =>
        Effect.succeed(early?.savedThreadIds ?? [ThreadId.make("cold-start-orphan")]),
      loadThread: () => Effect.succeedNone,
      saveThread: () => Effect.void,
      removeThread: (_environmentId, threadId) => Ref.update(removed, (ids) => [...ids, threadId]),
      loadServerConfig: () => Effect.succeedNone,
      saveServerConfig: () => Effect.void,
      loadVcsRefs: () => Effect.succeedNone,
      saveVcsRefs: () => Effect.void,
      removeVcsRefs: () => Effect.void,
      clearVcsRefs: () => Effect.void,
      clear: () => Effect.void,
    });
    const snapshotLoader = ShellSnapshotLoader.ShellSnapshotLoader.of({
      load: (_prepared, options = {}) =>
        Queue.offer(loadOptions, options).pipe(
          Effect.andThen(Ref.updateAndGet(httpLoads, (count) => count + 1)),
          Effect.map((count) =>
            Option.some<ShellSnapshotLoader.ShellHttpAnswer>(
              early?.serverResumes === true && options.resumeFrom !== undefined
                ? { resumable: true }
                : {
                    ...v2ShellSnapshot,
                    snapshotSequence: HTTP_SEQUENCE + count - 1,
                    projectIdentities: `identities-${count}`,
                  },
            ),
          ),
        ),
    });
    const shellState = yield* makeShellState().pipe(
      Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
      Effect.provideService(Persistence.EnvironmentCacheStore, cache),
      Effect.provideService(ShellSnapshotLoader.ShellSnapshotLoader, snapshotLoader),
    );
    return {
      shellState,
      subscriptions,
      saved,
      httpLoads,
      removed,
      loadOptions,
      connect: (config: object) =>
        SubscriptionRef.set(
          activeSession,
          Option.some({
            ...session(client),
            initialConfig: Effect.succeed(config as never),
          }),
        ),
      liveAt: (sequence: number) =>
        SubscriptionRef.changes(shellState).pipe(
          Stream.filter(
            (state) =>
              state.status === "live" &&
              Option.exists(state.snapshot, (snapshot) => snapshot.snapshotSequence === sequence),
          ),
          Stream.runHead,
          Effect.map(Option.getOrThrow),
        ),
    };
  });

  it.effect.each([
    { reply: "fresh", cursor: HTTP_SEQUENCE + 1, evict: true },
    { reply: "stale", cursor: HTTP_SEQUENCE + 21, evict: false },
  ])(
    "bounds catch-up and checks a $reply deferred membership reply against the live cursor",
    ({ cursor, evict }) =>
      Effect.gen(function* () {
        const checks = yield* Queue.unbounded<void>();
        const first = ThreadId.make("archived-first");
        const last = ThreadId.make("archived-last");
        const active = Array.from({ length: 200 }, (_, index) => ThreadId.make(`active-${index}`));
        const h = yield* makeColdStart(
          undefined,
          {
            serverResumes: false,
            savedThreadIds: [first, ...active, last],
            checkMembership: (page) =>
              Queue.offer(checks, undefined).pipe(
                Effect.andThen(Effect.sleep("4 seconds")),
                Effect.as(page.filter((id) => id !== first && id !== last)),
              ),
          },
          true,
        );
        yield* Queue.take(h.loadOptions);
        yield* h.connect({ ...FAMILY_CONFIG, shellThreadMembership: true });
        const { events } = yield* Queue.take(h.subscriptions);
        yield* Queue.offer(events, { kind: "synchronized" });

        yield* Queue.take(checks);
        // The first page answers. The second runs out of the shared budget before the watchdog.
        yield* TestClock.adjust("6 seconds");
        const current = yield* SubscriptionRef.get(h.shellState);
        expect(current.status).toBe("live");
        expect(yield* Ref.get(h.removed)).toEqual([first]);
        expect(current.removedAt.has(last)).toBe(false);

        // Advance the live cursor while the second page is being retried outside the lock.
        yield* Queue.take(checks);
        yield* Queue.take(checks);
        yield* Queue.offer(events, { kind: "cursor", sequence: cursor });
        yield* h.liveAt(cursor);
        yield* TestClock.adjust("4 seconds");
        expect(yield* Ref.get(h.removed)).toEqual(evict ? [first, last] : [first]);
        const { removedAt } = yield* SubscriptionRef.get(h.shellState);
        expect(removedAt.get(last)).toBe(evict ? HTTP_SEQUENCE + 20 : undefined);
      }),
  );

  it.effect.each(
    [
      {
        label: "matching membership support",
        origin: { ...RECENT_ORIGIN, shellThreadMembership: true },
        membership: true,
        resumes: true,
      },
      {
        label: "new membership support",
        origin: RECENT_ORIGIN,
        membership: true,
        resumes: false,
      },
      {
        label: "removed membership support",
        origin: { ...RECENT_ORIGIN, shellThreadMembership: true },
        resumes: false,
      },
    ].map((value) => ({ membership: false, ...value })),
  )("starts from a cache with $label (resumes: $resumes)", ({ origin, resumes, membership }) =>
    Effect.gen(function* () {
      const h = yield* makeColdStart(origin, undefined, membership);
      const first = yield* Queue.take(h.subscriptions);
      const sequence = resumes ? CACHED_SEQUENCE : HTTP_SEQUENCE;
      expect(first.input).toMatchObject({ afterSequence: sequence });
      // Only held rows may be refused; a fresh snapshot's cursor never loops back to HTTP.
      if (resumes) expect(first.input).toMatchObject({ httpSnapshotFallback: true });
      else expect(first.input).not.toHaveProperty("httpSnapshotFallback");
      expect(yield* Ref.get(h.httpLoads)).toBe(resumes ? 0 : 1);

      // Thread families, older threads, and search wait for a nonzero generation.
      yield* Queue.offer(first.events, { kind: "synchronized" });
      expect((yield* h.liveAt(sequence)).generation).toBeGreaterThan(0);
      expect(yield* Ref.get(h.removed)).toEqual([ThreadId.make("cold-start-orphan")]);

      if (!resumes) {
        // The next cold start may resume from this snapshot.
        yield* TestClock.adjust("500 millis");
        expect(yield* Queue.take(h.saved)).toMatchObject({
          snapshot: { snapshotSequence: HTTP_SEQUENCE },
          origin: { ...CURRENT_ORIGIN, shellThreadMembership: membership, snapshotAt: NOW },
        });
      } else {
        yield* Queue.offer(first.events, {
          kind: "thread.updated",
          sequence: sequence + 1,
          location: "active",
          thread: { ...v2ThreadShell, title: "After resume" },
        });
        yield* h.liveAt(sequence + 1);
        yield* TestClock.adjust("500 millis");
        expect((yield* Queue.take(h.saved)).origin).toEqual(origin);
      }
    }),
  );

  it.effect("defers eviction of omitted IDs until a live session confirms membership", () =>
    Effect.gen(function* () {
      const h = yield* makeColdStart(undefined, { serverResumes: false }, true);
      expect(yield* Queue.take(h.loadOptions)).toEqual(FAMILY_FLAGS);
      const early = yield* SubscriptionRef.changes(h.shellState).pipe(
        Stream.filter((state) =>
          Option.exists(state.snapshot, (snapshot) => snapshot.snapshotSequence === HTTP_SEQUENCE),
        ),
        Stream.runHead,
        Effect.map(Option.getOrThrow),
      );
      expect(early.status).not.toBe("live");
      expect(yield* Ref.get(h.removed)).toEqual([]);
      yield* h.connect({ ...FAMILY_CONFIG, shellThreadMembership: true });
      const first = yield* Queue.take(h.subscriptions);
      yield* Queue.offer(first.events, { kind: "synchronized" });
      yield* h.liveAt(HTTP_SEQUENCE);
      expect(yield* Ref.get(h.removed)).toEqual([ThreadId.make("cold-start-orphan")]);
    }),
  );
});
