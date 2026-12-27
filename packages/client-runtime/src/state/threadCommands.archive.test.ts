import { CommandId, EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2Command,
} from "@t3tools/contracts/orchestrationV2";
import { describe, expect, it } from "@effect/vitest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as SubscriptionRef from "effect/SubscriptionRef";

import {
  AVAILABLE_CONNECTION_STATE,
  PrimaryConnectionTarget,
  type PreparedConnection,
} from "../connection/model.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import * as Persistence from "../platform/persistence.ts";
import type { WsRpcProtocolClient } from "../rpc/protocol.ts";
import { makeTestRpcSession } from "../rpc/testUtils/rpcSession.ts";
import {
  cachedThreadGeneration,
  evictCachedThread,
  isCachedThreadEvicted,
  retainCachedThreadUnsafe,
  reviveCachedThread,
} from "./threadCache.ts";
import { archiveThreadAndEvictCache } from "./threadCommands.ts";

const TEST_RANDOM_LAYER = Layer.succeed(
  SecureRandom.SecureRandom,
  SecureRandom.make((size) => new Uint8Array(size)),
);

const ENVIRONMENT_ID = EnvironmentId.make("environment-1");
const THREAD_ID = ThreadId.make("thread-1");
const TARGET = new PrimaryConnectionTarget({
  environmentId: ENVIRONMENT_ID,
  label: "Test environment",
  httpBaseUrl: "https://environment.example.test",
  wsBaseUrl: "wss://environment.example.test",
});

const makeSupervisor = Effect.fn("TestThreadCommands.makeSupervisor")(function* (
  client: WsRpcProtocolClient,
) {
  const session = makeTestRpcSession(client);
  return EnvironmentSupervisor.EnvironmentSupervisor.of({
    target: TARGET,
    state: yield* SubscriptionRef.make(AVAILABLE_CONNECTION_STATE),
    session: yield* SubscriptionRef.make(Option.some(session)),
    prepared: yield* SubscriptionRef.make(Option.none<PreparedConnection>()),
    connect: Effect.void,
    disconnect: Effect.void,
    retryNow: Effect.void,
  } satisfies EnvironmentSupervisor.EnvironmentSupervisor["Service"]);
});

function makeCache(
  removeThread: Persistence.EnvironmentCacheStore["Service"]["removeThread"],
): Persistence.EnvironmentCacheStore["Service"] {
  return Persistence.EnvironmentCacheStore.of({
    loadShell: () => Effect.succeedNone,
    saveShell: () => Effect.void,
    loadThread: () => Effect.succeedNone,
    saveThread: () => Effect.void,
    removeThread,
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
}

describe("thread commands", () => {
  it.effect("evicts cached detail after the archive acknowledgement", () =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      const acknowledged = yield* Deferred.make<void>();
      const dispatched = yield* Ref.make<OrchestrationV2Command[]>([]);
      const removals = yield* Ref.make<Array<readonly [EnvironmentId, ThreadId]>>([]);
      const client = {
        [ORCHESTRATION_V2_WS_METHODS.dispatchCommand]: (command: OrchestrationV2Command) =>
          Ref.update(dispatched, (commands) => [...commands, command]).pipe(
            Effect.andThen(Deferred.succeed(started, undefined)),
            Effect.andThen(Deferred.await(acknowledged)),
            Effect.as({ sequence: 1 }),
          ),
      } as unknown as WsRpcProtocolClient;
      const supervisor = yield* makeSupervisor(client);
      const cache = makeCache((environmentId, threadId) =>
        Ref.update(removals, (entries) => [...entries, [environmentId, threadId] as const]),
      );

      const archive = yield* archiveThreadAndEvictCache({
        commandId: CommandId.make("archive-command"),
        threadId: THREAD_ID,
      }).pipe(
        Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
        Effect.provideService(Persistence.EnvironmentCacheStore, cache),
        Effect.forkChild({ startImmediately: true }),
      );

      yield* Deferred.await(started);
      expect(yield* Ref.get(removals)).toEqual([]);

      yield* Deferred.succeed(acknowledged, undefined);
      expect(yield* Fiber.join(archive)).toEqual({ sequence: 1 });
      expect(yield* Ref.get(removals)).toEqual([[ENVIRONMENT_ID, THREAD_ID]]);
    }).pipe(Effect.provide(TEST_RANDOM_LAYER)),
  );

  it.effect("does not evict a thread restored before the archive acknowledgement", () =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      const acknowledged = yield* Deferred.make<void>();
      const client = {
        [ORCHESTRATION_V2_WS_METHODS.dispatchCommand]: (_command: OrchestrationV2Command) =>
          Deferred.succeed(started, undefined).pipe(
            Effect.andThen(Deferred.await(acknowledged)),
            Effect.as({ sequence: 1 }),
          ),
      } as unknown as WsRpcProtocolClient;
      const supervisor = yield* makeSupervisor(client);
      const removals = yield* Ref.make(0);
      const cache = makeCache(() => Ref.update(removals, (count) => count + 1));
      let evictions = 0;
      const releaseWarmSnapshot = retainCachedThreadUnsafe(
        cache,
        ENVIRONMENT_ID,
        THREAD_ID,
        () => (evictions += 1),
      );

      const archive = yield* archiveThreadAndEvictCache({
        commandId: CommandId.make("archive-command"),
        threadId: THREAD_ID,
      }).pipe(
        Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
        Effect.provideService(Persistence.EnvironmentCacheStore, cache),
        Effect.forkChild({ startImmediately: true }),
      );
      yield* Deferred.await(started);

      // The archive event evicts, then another client's unarchive revives the
      // cache before this client's acknowledgement arrives.
      yield* evictCachedThread(cache, ENVIRONMENT_ID, THREAD_ID);
      yield* reviveCachedThread(cache, ENVIRONMENT_ID, THREAD_ID);
      const revivedGeneration = cachedThreadGeneration(cache, ENVIRONMENT_ID, THREAD_ID);

      yield* Deferred.succeed(acknowledged, undefined);
      expect(yield* Fiber.join(archive)).toEqual({ sequence: 1 });
      expect(isCachedThreadEvicted(cache, ENVIRONMENT_ID, THREAD_ID)).toBe(false);
      expect(cachedThreadGeneration(cache, ENVIRONMENT_ID, THREAD_ID)).toBe(revivedGeneration);
      expect(evictions).toBe(1);
      expect(yield* Ref.get(removals)).toBe(1);
      releaseWarmSnapshot();
    }).pipe(Effect.provide(TEST_RANDOM_LAYER)),
  );

  it.effect("keeps a successful archive successful when cache eviction fails", () =>
    Effect.gen(function* () {
      const client = {
        [ORCHESTRATION_V2_WS_METHODS.dispatchCommand]: (_command: OrchestrationV2Command) =>
          Effect.succeed({ sequence: 1 }),
      } as unknown as WsRpcProtocolClient;
      const supervisor = yield* makeSupervisor(client);
      const cache = makeCache(() =>
        Effect.fail(
          new Persistence.ConnectionPersistenceError({
            operation: "remove-thread",
            message: "IndexedDB unavailable",
          }),
        ),
      );

      const result = yield* archiveThreadAndEvictCache({
        commandId: CommandId.make("archive-command"),
        threadId: THREAD_ID,
      }).pipe(
        Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
        Effect.provideService(Persistence.EnvironmentCacheStore, cache),
      );

      expect(result).toEqual({ sequence: 1 });
    }).pipe(Effect.provide(TEST_RANDOM_LAYER)),
  );
});
