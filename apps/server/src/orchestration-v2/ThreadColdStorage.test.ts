import * as NodeZlib from "node:zlib";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  CheckpointScopeId,
  CommandId,
  ContextTransferId,
  EventId,
  EnvironmentId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderThreadId,
  RunAttemptId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { type ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  type OrchestrationV2AppThread,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Subagent,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as ByteSize from "effect/ByteSize";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";

import { createAttachmentId } from "../attachmentStore.ts";
import { makeEventNdjsonLogStore } from "../provider/EventNdjsonLogger.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import stripStoredToolOutputImageBytes from "../persistence/Migrations/133_StripStoredToolOutputImageBytes.ts";
import refreshEscapeSearchText from "../persistence/Migrations/181_RefreshEscapeSearchText.ts";
import refreshMultilineInlineCodeSearchText from "../persistence/Migrations/188_RefreshMultilineInlineCodeSearchText.ts";
import refreshLinkLabelSearchText from "../persistence/Migrations/134_RefreshLinkLabelSearchText.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import { RECLAIM_MIN_BATCH_SIZE } from "../persistence/incrementalVacuum.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as CodexUsageHistory from "../usage/CodexUsageHistory.ts";
import * as UsageService from "../usage/UsageService.ts";
import * as WrappedService from "../wrapped/WrappedService.ts";
import * as ProviderEventLoggers from "@t3tools/provider-core/server/ProviderEventLoggers";
import * as McpAppModelContext from "../mcpApps/McpAppModelContext.ts";
import * as McpAppRequests from "../mcpApps/McpAppRequests.ts";
import * as CommandReceiptStore from "./CommandReceiptStore.ts";
import * as CommandOutputHub from "./CommandOutputHub.ts";
import * as EffectOutbox from "./EffectOutbox.ts";
import * as EffectWorker from "./EffectWorker.ts";
import * as EventSink from "./EventSink.ts";
import * as EventStore from "./EventStore.ts";
import * as ProjectionMaintenance from "./ProjectionMaintenance.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProjectStore from "./ProjectStore.ts";
import { makeNode, nodeUpdatedEvent } from "../../testkit/PersistenceFixtures.ts";
import { layerWithRegistry, makeReplayServerConfig } from "../../testkit/ProviderReplayHarness.ts";
import * as ThreadColdStorage from "./ThreadColdStorage.ts";
import * as ThreadCommandExecutor from "./ThreadCommandExecutor.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import * as ThreadViewers from "./ThreadViewers.ts";
import {
  encodeThreadHistoryCursor,
  THREAD_HISTORY_INLINE_WORK_ITEM_LIMIT,
  OLDER_THREAD_HISTORY_PAGE_POLICY,
} from "./threadHistoryPaging.ts";
import * as TurnItemPositionStore from "./TurnItemPositionStore.ts";

const modelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.4",
} satisfies ModelSelection;
const providerInstanceId = modelSelection.instanceId;
const driver = ProviderDriverKind.make("codex");

const configLayer = Layer.effect(
  ServerConfig.ServerConfig,
  makeReplayServerConfig("cold-storage").pipe(Effect.orDie),
).pipe(Layer.provide(NodeServices.layer));
const storesLayer = Layer.mergeAll(
  EventStore.layer,
  ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layer)),
  ProjectStore.layer,
  CommandReceiptStore.layer,
  EffectOutbox.layer,
  TurnItemPositionStore.layer,
);
// Everything cold storage runs on, without a cold storage instance.
const StorageServicesLayer = EventSink.layerFromStores.pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      storesLayer,
      ThreadViewers.layer,
      ThreadCommandExecutor.layer,
      configLayer,
      NodeServices.layer,
      Layer.succeed(
        ProviderEventLoggers.ProviderEventLoggers,
        ProviderEventLoggers.NoOpProviderEventLoggers,
      ),
    ),
  ),
);
// Close the SQLite connection and its attached archive before deleting the fixture directory.
const BaseLayer = StorageServicesLayer.pipe(
  Layer.provideMerge(Sqlite.layerMemory.pipe(Layer.provideMerge(configLayer))),
);
// Keep virtual timestamps without waiting for a clock advance between vacuum batches.
const vacuumClock = (sleep: Clock.Clock["sleep"] = () => Effect.yieldNow) =>
  Layer.effect(
    Clock.Clock,
    Effect.map(Clock.Clock, (clock) => ({ ...clock, sleep })),
  );
const TestLayer = ThreadColdStorage.layer.pipe(Layer.provideMerge(BaseLayer));
const replayLayer = Layer.unwrap(
  Effect.map(SqlClient.SqlClient, (sql) =>
    layerWithRegistry({ name: "cold-storage" }, ProviderAdapterRegistry.layerFromAdapters([]), {
      databaseLayer: Layer.succeed(SqlClient.SqlClient, sql),
      runEffectWorker: false,
      recoverOnStartup: false,
    }),
  ),
);
const managementLayer = ThreadManagementService.layer.pipe(
  Layer.provide(ServerSettings.layerTest()),
  Layer.provideMerge(replayLayer),
);
const FileTestLayer = ThreadColdStorage.layer.pipe(
  Layer.provideMerge(StorageServicesLayer),
  Layer.provideMerge(
    Sqlite.layerConfig.pipe(Layer.provide(configLayer), Layer.provide(NodeServices.layer)),
  ),
);

// The server's live cold storage and an effect worker that runs its lifecycle effects.
const WorkerLayer = EffectWorker.layer.pipe(
  Layer.provide(
    Layer.effect(
      EffectWorker.OrchestrationEffectExecutorV2,
      Effect.gen(function* () {
        const cold = yield* ThreadColdStorage.ThreadColdStorage;
        return EffectWorker.OrchestrationEffectExecutorV2.of({
          execute: (effect) =>
            (effect.request.type === "thread.storage-purge"
              ? cold.purge(effect.threadId)
              : cold.archive(effect.threadId, Effect.void)
            ).pipe(
              Effect.mapError(
                (cause) =>
                  new EffectWorker.OrchestrationEffectExecutionError({
                    effectId: effect.id,
                    effectType: effect.request.type,
                    cause,
                  }),
              ),
            ),
        });
      }),
    ),
  ),
);
const StartupLayer = WorkerLayer.pipe(
  Layer.provideMerge(ThreadColdStorage.layerWithReconcile.pipe(Layer.provide(vacuumClock()))),
);

const commit = (
  threadId: ThreadId,
  key: string,
  events: ReadonlyArray<OrchestrationV2DomainEvent>,
) =>
  Effect.gen(function* () {
    const sink = yield* EventSink.EventSinkV2;
    yield* sink.commitCommand({
      commandId: CommandId.make(`command:${key}`),
      threadId,
      commandType: "test",
      acceptedAt: yield* DateTime.now,
      events,
      effects: [],
    });
  });

const threadPayload = (
  threadId: ThreadId,
  now: DateTime.Utc,
  overrides: Partial<OrchestrationV2AppThread> = {},
): OrchestrationV2AppThread => ({
  createdBy: "user",
  creationSource: "web",
  id: threadId,
  projectId: ProjectId.make("project:cold"),
  title: "Cold thread",
  providerInstanceId,
  modelSelection,
  runtimeMode: "full-access",
  interactionMode: "default",
  branch: null,
  worktreePath: null,
  activeProviderThreadId: null,
  lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
  forkedFrom: null,
  createdAt: now,
  updatedAt: now,
  archivedAt: null,
  settledOverride: null,
  settledAt: null,
  lastVisitedAt: null,
  deletedAt: null,
  ...overrides,
});

const delegatedTask = (
  threadId: ThreadId,
  childThreadId: ThreadId,
  now: DateTime.Utc,
): OrchestrationV2Subagent => ({
  id: NodeId.make(`task:${childThreadId}`),
  threadId,
  runId: null,
  parentNodeId: NodeId.make(`node:${threadId}`),
  origin: "app_owned",
  createdBy: "agent",
  driver,
  providerInstanceId,
  providerThreadId: null,
  childThreadId,
  nativeTaskRef: null,
  prompt: "Review the conversation",
  title: "Review",
  model: null,
  status: "running",
  result: null,
  startedAt: now,
  completedAt: null,
  updatedAt: now,
});

/** Seeds a settled conversation with one attachment and a provider log, then archives it. */
const seedArchivedThread = (
  key: string,
  options: {
    readonly runStatus?: "completed" | "running" | "failed";
    readonly archive?: boolean;
    readonly attachmentExtension?: "png" | "rtf";
    readonly commandOutput?: string;
    readonly lineage?: OrchestrationV2AppThread["lineage"];
  } = {},
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const config = yield* ServerConfig.ServerConfig;
    const now = yield* DateTime.now;
    const threadId = ThreadId.make(`thread:${key}`);
    const runId = RunId.make(`run:${key}`);
    const nodeId = NodeId.make(`node:${key}`);
    const messageId = MessageId.make(`message:${key}`);
    const extension = options.attachmentExtension ?? "png";
    const attachmentId = createAttachmentId(threadId, extension)!;
    const attachmentPath = path.join(config.attachmentsDir, `${attachmentId}.${extension}`);
    const thread = threadPayload(threadId, now, options.lineage && { lineage: options.lineage });
    yield* fs.writeFileString(attachmentPath, extension);
    const run = {
      id: runId,
      threadId,
      ordinal: 1,
      providerInstanceId,
      modelSelection,
      providerThreadId: null,
      userMessageId: messageId,
      rootNodeId: nodeId,
      activeAttemptId: null,
      status: options.runStatus ?? ("completed" as const),
      requestedAt: now,
      startedAt: now,
      completedAt: options.runStatus === "running" ? null : now,
      checkpointId: null,
      contextHandoffId: null,
    };
    yield* commit(threadId, `${key}:seed`, [
      {
        id: EventId.make(`event:${key}:created`),
        type: "thread.created",
        threadId,
        occurredAt: now,
        payload: thread,
      },
      {
        id: EventId.make(`event:${key}:run`),
        type: "run.created",
        threadId,
        runId,
        nodeId,
        driver,
        providerInstanceId,
        occurredAt: now,
        payload: run,
      },
      {
        id: EventId.make(`event:${key}:message`),
        type: "message.updated",
        threadId,
        runId,
        occurredAt: now,
        payload: {
          createdBy: "user",
          creationSource: "web",
          id: messageId,
          threadId,
          runId,
          nodeId: null,
          role: "user",
          text: "Remember this",
          attachments: [
            {
              ...(extension === "rtf"
                ? { type: "file" as const, name: "document.rtf", mimeType: "application/rtf" }
                : { type: "image" as const, name: "image.png", mimeType: "image/png" }),
              id: attachmentId,
              sizeBytes: 3,
            },
          ],
          streaming: false,
          createdAt: now,
          updatedAt: now,
        },
      },
      {
        id: EventId.make(`event:${key}:item`),
        type: "turn-item.updated",
        threadId,
        runId,
        nodeId,
        driver,
        occurredAt: now,
        payload: {
          id: TurnItemId.make(`item:${key}`),
          threadId,
          runId,
          nodeId,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 1,
          status: "completed",
          title: "command",
          startedAt: now,
          completedAt: now,
          updatedAt: now,
          type: "command_execution",
          input: "echo cold",
          output: options.commandOutput,
        },
      },
    ]);
    if (options.archive !== false) {
      yield* commit(threadId, `${key}:archive`, [
        {
          id: EventId.make(`event:${key}:archived`),
          type: "thread.archived",
          threadId,
          occurredAt: now,
          payload: { ...thread, archivedAt: now },
        },
      ]);
    }
    return {
      threadId,
      nodeId,
      attachmentId,
      attachmentPath,
    };
  });

const hotCounts = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{
      readonly runs: number;
      readonly messages: number;
      readonly items: number;
      readonly events: number;
      readonly lifecycle_events: number;
    }>`
      SELECT
        (SELECT COUNT(*) FROM orchestration_v2_projection_runs WHERE thread_id = ${threadId}) AS runs,
        (SELECT COUNT(*) FROM orchestration_v2_projection_messages WHERE thread_id = ${threadId}) AS messages,
        (SELECT COUNT(*) FROM orchestration_v2_projection_turn_items WHERE thread_id = ${threadId}) AS items,
        (SELECT COUNT(*) FROM orchestration_events WHERE stream_id = ${threadId}) AS events,
        (SELECT COUNT(*) FROM orchestration_events
          WHERE stream_id = ${threadId} AND event_type LIKE 'thread.%') AS lifecycle_events
    `;
    return rows[0]!;
  });

const manifestStatus = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ readonly status: string }>`
      SELECT status FROM thread_archive_manifests WHERE thread_id = ${threadId}
    `;
    return rows[0]?.status ?? null;
  });

it.effect("moves an archived conversation cold, keeps its shell, and restores it on read", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const config = yield* ServerConfig.ServerConfig;
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const sql = yield* SqlClient.SqlClient;
    const { threadId, attachmentPath } = yield* seedArchivedThread("archive", { archive: false });
    const threadLog = path.join(config.providerLogsDir, "events.thread-archive.log");
    const otherLog = path.join(config.providerLogsDir, "events.thread-archive2.log");
    for (const file of [threadLog, `${threadLog}.1`, otherLog]) {
      yield* fs.writeFileString(file, "log");
    }
    const initial = yield* projections.getThreadProjection(threadId);
    const now = yield* DateTime.now;
    const wakeRunId = RunId.make("run:archive:background-wake");
    const wakeMessageId = MessageId.make("message:archive:background-wake");
    yield* commit(threadId, "archive:background-wake", [
      {
        id: EventId.make("event:archive:background-wake:message"),
        type: "message.updated",
        threadId,
        occurredAt: now,
        payload: {
          ...initial.messages[0]!,
          id: wakeMessageId,
          runId: wakeRunId,
          createdBy: "agent",
          creationSource: "server",
          text: "Monitor progress",
          attachments: [],
          notification: {
            source: { kind: "monitor" },
            outcome: "updated",
            summary: "Monitor progress",
          },
        },
      },
      {
        id: EventId.make("event:archive:background-wake:run"),
        type: "run.created",
        threadId,
        occurredAt: now,
        payload: {
          ...initial.runs[0]!,
          id: wakeRunId,
          ordinal: 2,
          userMessageId: wakeMessageId,
          rootNodeId: null,
        },
      },
      {
        id: EventId.make("event:archive:background-wake:archived"),
        type: "thread.archived",
        threadId,
        occurredAt: now,
        payload: threadPayload(threadId, now, { archivedAt: now }),
      },
    ]);
    const projectionBefore = yield* projections.getThreadProjection(threadId);
    const shellBefore = yield* projections.getThreadShell(threadId);
    assert.isNotNull(shellBefore?.latestUserMessageAt);
    assert.isNotNull(shellBefore?.latestUserAuthoredMessageAt);
    assert.isTrue(shellBefore?.latestRunBackgroundWake);

    yield* cold.archive(threadId, Effect.void);

    assert.equal(yield* manifestStatus(threadId), "cold");
    const counts = yield* hotCounts(threadId);
    assert.deepEqual(
      [counts.runs, counts.messages, counts.items],
      [0, 0, 0],
      "conversation rows leave the hot database",
    );
    // Lifecycle events and the newest event of the stream stay hot.
    assert.isAtLeast(counts.lifecycle_events, 2);
    assert.equal(counts.events, counts.lifecycle_events);
    assert.isFalse(yield* fs.exists(attachmentPath));
    assert.isFalse(yield* fs.exists(threadLog));
    assert.isFalse(yield* fs.exists(`${threadLog}.1`));
    assert.isTrue(yield* fs.exists(otherLog));
    // The archive list keeps the activity fields that worktree cleanup reads.
    assert.deepEqual(yield* projections.getThreadShell(threadId), shellBefore);
    const archived = yield* projections.getShellSnapshot({ location: "archive" });
    assert.deepEqual(archived.archivedThreads, [shellBefore!]);
    const decodeSnapshot = yield* sql.withTransaction(
      projections.readShellSnapshot({ location: "archive" }),
    );
    assert.deepEqual((yield* decodeSnapshot).archivedThreads, [shellBefore!]);

    yield* cold.withHot(threadId, Effect.void);

    assert.equal(yield* manifestStatus(threadId), "restored");
    assert.isTrue(yield* fs.exists(attachmentPath));
    assert.deepEqual(yield* projections.getThreadProjection(threadId), projectionBefore);
    const recold = yield* sql<{
      readonly status: string;
      readonly available_at: string;
      readonly created_at: string;
    }>`
      SELECT status, available_at, created_at FROM orchestration_v2_effect_outbox
      WHERE thread_id = ${threadId} AND effect_type = 'thread.cold-archive'
    `;
    assert.lengthOf(recold, 1);
    assert.equal(recold[0]?.status, "pending");
    assert.equal(
      Date.parse(recold[0]!.available_at) - Date.parse(recold[0]!.created_at),
      ThreadColdStorage.RECOLD_DELAY_MS,
    );

    // The queued re-cold moves it back while it stays archived.
    yield* cold.archive(threadId, Effect.void);
    assert.equal(yield* manifestStatus(threadId), "cold");
    assert.deepEqual(yield* projections.getThreadShell(threadId), shellBefore);

    const { threadId: longThreadId } = yield* seedArchivedThread(`delegated-${"x".repeat(100)}`);
    const logsBefore = new Set(yield* fs.readDirectory(config.providerLogsDir));
    const logStore = yield* makeEventNdjsonLogStore(config.providerEventLogPath);
    yield* logStore.logger("native").write({ owner: "archived" }, longThreadId);
    yield* logStore.close();
    const ownedLogs = (yield* fs.readDirectory(config.providerLogsDir)).filter(
      (entry) => !logsBefore.has(entry),
    );
    assert.lengthOf(ownedLogs, 1);
    const longLog = path.join(config.providerLogsDir, ownedLogs[0]!);
    yield* fs.writeFileString(`${longLog}.1`, "rotation");
    yield* fs.writeFileString(`${longLog}.backup`, "preserved");
    const siblingStore = yield* makeEventNdjsonLogStore(config.providerEventLogPath);
    yield* siblingStore
      .logger("native")
      .write({ owner: "sibling" }, ThreadId.make(`${longThreadId}:sibling`));
    yield* siblingStore.close();
    const siblingLogs = (yield* fs.readDirectory(config.providerLogsDir)).filter(
      (entry) => !logsBefore.has(entry) && !entry.startsWith(ownedLogs[0]!),
    );
    assert.lengthOf(siblingLogs, 1);
    yield* cold.archive(longThreadId, Effect.void);
    assert.isFalse(yield* fs.exists(longLog));
    assert.isFalse(yield* fs.exists(`${longLog}.1`));
    assert.isTrue(yield* fs.exists(`${longLog}.backup`));
    assert.isTrue(yield* fs.exists(path.join(config.providerLogsDir, siblingLogs[0]!)));
  }).pipe(Effect.provide(TestLayer)),
);

it.effect("moves attachment text sidecars through archive, restore and hot deletion", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const fs = yield* FileSystem.FileSystem;
    const { threadId, attachmentPath } = yield* seedArchivedThread("text-sidecar", {
      attachmentExtension: "rtf",
    });
    const current = `${attachmentPath}-v2.txt`;
    const legacy = `${attachmentPath}.txt`;
    yield* fs.writeFileString(current, "Current extraction");
    yield* fs.writeFileString(legacy, "Legacy extraction");
    yield* cold.archive(threadId, Effect.void);
    assert.isFalse(yield* fs.exists(current));
    assert.isFalse(yield* fs.exists(legacy));
    yield* cold.withHot(threadId, Effect.void);
    assert.equal(yield* fs.readFileString(current), "Current extraction");
    assert.equal(yield* fs.readFileString(legacy), "Legacy extraction");
    yield* markDeleted(threadId, "text-sidecar");
    yield* cold.purge(threadId);
    assert.isFalse(yield* fs.exists(current));
    assert.isFalse(yield* fs.exists(legacy));
  }).pipe(Effect.provide(TestLayer)),
);

it.effect("purges attachment text sidecars before any cold archive", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const fs = yield* FileSystem.FileSystem;
    const { threadId, attachmentPath } = yield* seedArchivedThread("hot-text-sidecar", {
      archive: false,
      attachmentExtension: "rtf",
    });
    const current = `${attachmentPath}-v2.txt`;
    const legacy = `${attachmentPath}.txt`;
    yield* fs.writeFileString(current, "Current extraction");
    yield* fs.writeFileString(legacy, "Legacy extraction");
    yield* fs.remove(attachmentPath);
    yield* markDeleted(threadId, "hot-text-sidecar");
    yield* cold.purge(threadId);
    assert.isFalse(yield* fs.exists(current));
    assert.isFalse(yield* fs.exists(legacy));
  }).pipe(Effect.provide(TestLayer)),
);

it.effect("archives a sidecar with a missing primary and purges it without restoring", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const sql = yield* SqlClient.SqlClient;
    const { threadId, attachmentPath } = yield* seedArchivedThread("cold-text-sidecar");
    const sidecar = `${attachmentPath}.txt`;
    yield* fs.writeFileString(sidecar, "Extracted document text");
    yield* fs.remove(attachmentPath);
    yield* cold.archive(threadId, Effect.void);
    assert.isFalse(yield* fs.exists(sidecar));
    const chunks = yield* sql<{ readonly data: Uint8Array }>`
      SELECT data FROM cold_archive.archive_thread_chunks
      WHERE thread_id = ${threadId} AND kind = ${`attachment:${path.basename(sidecar)}`}
    `;
    assert.lengthOf(chunks, 1);
    assert.equal(NodeZlib.gunzipSync(chunks[0]!.data).toString("utf8"), "Extracted document text");
    assert.equal((yield* hotCounts(threadId)).messages, 0);
    // Cold purge must still find a file left behind by interrupted cleanup.
    yield* fs.writeFileString(sidecar, "Extracted document text");
    yield* markDeleted(threadId, "cold-text-sidecar");
    yield* cold.purge(threadId);
    assert.isFalse(yield* fs.exists(sidecar));
    assert.lengthOf(
      yield* sql`SELECT 1 FROM cold_archive.archive_threads WHERE thread_id = ${threadId}`,
      0,
    );
    assert.lengthOf(
      yield* sql`SELECT 1 FROM cold_archive.archive_thread_chunks WHERE thread_id = ${threadId}`,
      0,
    );
  }).pipe(Effect.provide(TestLayer)),
);

it.effect("keeps a silent compaction's shell status while its messages are cold", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const { threadId } = yield* seedArchivedThread("silent-compaction");
    const projection = yield* projections.getThreadProjection(threadId);
    const message = projection.messages[0]!;
    yield* commit(threadId, "silent-compaction:message", [
      {
        id: EventId.make("event:silent-compaction:message-update"),
        type: "message.updated",
        threadId,
        runId: RunId.make("run:silent-compaction"),
        occurredAt: yield* DateTime.now,
        payload: { ...message, text: "/compact", attachments: [], idleCompaction: "onReturn" },
      },
    ]);
    const shellBefore = yield* projections.getThreadShell(threadId);
    assert.isNull(shellBefore?.latestRunId);
    assert.isNull(shellBefore?.latestUserMessageAt);
    yield* cold.archive(threadId, Effect.void);
    assert.equal((yield* hotCounts(threadId)).messages, 0);
    assert.deepEqual(yield* projections.getThreadShell(threadId), shellBefore);
  }).pipe(Effect.provide(TestLayer)),
);

it.effect.each([
  { status: "cold", summary: "silent" },
  { status: "moving", summary: "silent" },
  { status: "cold", summary: "stale-link" },
  { status: "cold", summary: "stale-link-after-run" },
  { status: "cold", summary: "legacy-current-link" },
  { status: "cold", summary: "current-link" },
] as const)(
  "reconciles a $summary shell summary in $status storage through the lifecycle",
  ({ status, summary }) =>
    Effect.gen(function* () {
      const cold = yield* ThreadColdStorage.ThreadColdStorage;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const sql = yield* SqlClient.SqlClient;
      const key = `legacy-summary-${status}-${summary}`;
      const { threadId, nodeId } = yield* seedArchivedThread(key);
      const projection = yield* projections.getThreadProjection(threadId);
      yield* TestClock.adjust("1 day");
      const later = yield* DateTime.now;
      const silentRunId = RunId.make(`run:${key}:silent`);
      const laterRunId = RunId.make(`run:${key}:later`);
      const silentMessageId = MessageId.make(`message:${key}:silent`);
      const linkItemId = TurnItemId.make(`turn-item:link-request:${key}`);
      const linkRequestId = RuntimeRequestId.make(linkItemId);
      if (summary === "silent") {
        yield* commit(threadId, `${key}:silent`, [
          {
            id: EventId.make(`event:${key}:silent-run`),
            type: "run.created",
            threadId,
            runId: silentRunId,
            occurredAt: later,
            payload: {
              ...projection.runs[0]!,
              id: silentRunId,
              ordinal: 2,
              userMessageId: silentMessageId,
              requestedAt: later,
              startedAt: later,
              completedAt: later,
            },
          },
          {
            id: EventId.make(`event:${key}:silent-message`),
            type: "message.updated",
            threadId,
            runId: silentRunId,
            occurredAt: later,
            payload: {
              ...projection.messages[0]!,
              id: silentMessageId,
              runId: silentRunId,
              text: "/compact",
              attachments: [],
              idleCompaction: "onReturn",
              createdAt: later,
              updatedAt: later,
            },
          },
        ]);
      } else {
        yield* commit(threadId, `${key}:link`, [
          {
            id: EventId.make(`event:${key}:link`),
            type: "turn-item.updated",
            threadId,
            runId: projection.runs[0]!.id,
            nodeId,
            occurredAt: later,
            payload: {
              id: linkItemId,
              threadId,
              runId: projection.runs[0]!.id,
              nodeId,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 2,
              type: "link_request",
              status: "waiting",
              title: "Link a machine",
              reason: "Read the remote project",
              linkStatus: "pending",
              startedAt: later,
              updatedAt: later,
              completedAt: null,
            },
          },
        ]);
        if (summary === "stale-link") {
          yield* TestClock.adjust("1 second");
          const wroteAt = yield* DateTime.now;
          yield* commit(threadId, `${key}:reply`, [
            {
              id: EventId.make(`event:${key}:reply`),
              type: "message.updated",
              threadId,
              occurredAt: wroteAt,
              payload: {
                ...projection.messages[0]!,
                id: MessageId.make(`message:${key}:reply`),
                runId: null,
                text: "Something else",
                attachments: [],
                createdAt: wroteAt,
                updatedAt: wroteAt,
              },
            },
          ]);
        } else if (summary === "stale-link-after-run") {
          yield* TestClock.adjust("1 second");
          const requestedAt = yield* DateTime.now;
          yield* commit(threadId, `${key}:later`, [
            {
              id: EventId.make(`event:${key}:later-run`),
              type: "run.created",
              threadId,
              runId: laterRunId,
              occurredAt: requestedAt,
              payload: {
                ...projection.runs[0]!,
                id: laterRunId,
                ordinal: 2,
                status: "completed",
                requestedAt,
                startedAt: requestedAt,
                completedAt: requestedAt,
              },
            },
          ]);
        }
      }
      const expected = yield* projections.getThreadShell(threadId);
      assert.equal(
        expected?.latestRunId,
        summary === "stale-link-after-run" ? laterRunId : projection.runs[0]!.id,
      );
      yield* cold.archive(threadId, Effect.void);
      yield* sql`UPDATE thread_archive_manifests SET status = ${status} WHERE thread_id = ${threadId}`;
      if (summary === "silent") {
        yield* sql`
        UPDATE thread_archive_manifests SET shell_json = json_set(
          shell_json, '$.latestRunSilent', json('true'), '$.latestRunId', ${silentRunId},
          '$.latestRunRequestedAt', ${DateTime.formatIso(later)},
          '$.latestRunStartedAt', ${DateTime.formatIso(later)},
          '$.latestRunCompletedAt', ${DateTime.formatIso(later)},
          '$.latestUserMessageAt', ${DateTime.formatIso(later)}
        ) WHERE thread_id = ${threadId}
      `;
        assert.equal((yield* projections.getThreadShell(threadId))?.latestRunId, silentRunId);
      } else {
        const stale = summary === "stale-link" || summary === "stale-link-after-run";
        const pending = JSON.stringify({
          id: linkRequestId,
          kind: "user_input",
          createdAt: DateTime.formatIso(later),
          blocking: true,
        });
        if (summary !== "current-link") {
          yield* sql`
            UPDATE thread_archive_manifests SET shell_json = json_set(
              json_remove(shell_json, '$.linkRequestChecksLaterRuns'),
              '$.pendingRuntimeRequest', json(${pending})
            ) WHERE thread_id = ${threadId}
          `;
        }
        assert.equal(
          (yield* projections.getThreadShell(threadId))?.pendingRuntimeRequest?.id,
          linkRequestId,
        );
        if (stale) assert.isNull(expected?.pendingRuntimeRequest);
        else assert.equal(expected?.pendingRuntimeRequest?.id, linkRequestId);
      }
      const needsRefresh = summary !== "current-link";
      yield* cold.reconcile;
      yield* Effect.gen(function* () {
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        assert.equal(yield* worker.drain(), needsRefresh ? 1 : 0);
        assert.equal(yield* manifestStatus(threadId), needsRefresh ? "restored" : "cold");
        assert.deepEqual(yield* projections.getThreadShell(threadId), expected);
        assert.deepEqual(
          (yield* projections.getShellSnapshot({ location: "archive" })).archivedThreads,
          [expected!],
        );
        if (needsRefresh) {
          yield* TestClock.adjust(ThreadColdStorage.RECOLD_DELAY_MS);
          assert.equal(yield* worker.drain(), 1);
        }
      }).pipe(
        Effect.provide(
          EffectWorker.layer.pipe(
            Layer.provide(
              Layer.succeed(EffectWorker.OrchestrationEffectExecutorV2, {
                execute: (effect) =>
                  cold.archive(effect.threadId, Effect.void).pipe(
                    Effect.mapError(
                      (cause) =>
                        new EffectWorker.OrchestrationEffectExecutionError({
                          effectId: effect.id,
                          effectType: effect.request.type,
                          cause,
                        }),
                    ),
                  ),
              }),
            ),
          ),
        ),
      );
      assert.equal(yield* manifestStatus(threadId), "cold");
      assert.equal((yield* hotCounts(threadId)).messages, 0);
      assert.deepEqual(yield* projections.getThreadShell(threadId), expected);
      assert.deepEqual(
        (yield* projections.getShellSnapshot({ location: "archive" })).archivedThreads,
        [expected!],
      );
      yield* cold.reconcile;
      assert.equal(yield* manifestStatus(threadId), "cold");
      assert.equal(
        (yield* sql<{ readonly count: number }>`
          SELECT COUNT(*) AS count FROM orchestration_v2_effect_outbox
          WHERE thread_id = ${threadId} AND effect_type = 'thread.cold-archive' AND status = 'pending'
        `)[0]?.count,
        0,
      );
    }).pipe(Effect.provide(TestLayer)),
);

it.effect(
  "restores completed command output on direct subscription without pinning the thread hot",
  () =>
    Effect.gen(function* () {
      const cold = yield* ThreadColdStorage.ThreadColdStorage;
      const hub = yield* CommandOutputHub.CommandOutputHub;
      const { threadId } = yield* seedArchivedThread("command-output", {
        commandOutput: "Stored command output\n",
      });
      yield* cold.archive(threadId, Effect.void);
      assert.equal((yield* hotCounts(threadId)).items, 0);

      const frames = yield* hub
        .subscribe({ threadId, itemId: TurnItemId.make("item:command-output") })
        .pipe(
          Stream.tap(() =>
            Effect.gen(function* () {
              assert.equal(yield* manifestStatus(threadId), "restored");
              yield* cold.archive(threadId, Effect.void);
              assert.equal(yield* manifestStatus(threadId), "cold");
            }),
          ),
          Stream.runCollect,
        );

      assert.deepEqual(
        [...frames],
        [{ kind: "replace", text: "Stored command output\n", truncated: false, running: false }],
      );
    }).pipe(Effect.provide(CommandOutputHub.layer.pipe(Layer.provideMerge(TestLayer)))),
);

it.effect("Force stop restores a cold completed run before checking its requested id", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const { threadId } = yield* seedArchivedThread("force-stop");
    yield* cold.archive(threadId, Effect.void);
    assert.equal((yield* hotCounts(threadId)).runs, 0);

    const result = yield* Effect.gen(function* () {
      const management = yield* ThreadManagementService.ThreadManagementService;
      return yield* management.forceStopThread({ threadId, runId: RunId.make("run:force-stop") });
    }).pipe(Effect.provide(managementLayer));

    assert.deepEqual(result, { outcome: "released", sharedWithThreadIds: [] });
    assert.equal(yield* manifestStatus(threadId), "restored");
    assert.equal((yield* hotCounts(threadId)).runs, 1);
    yield* cold.archive(threadId, Effect.void);
    assert.equal(yield* manifestStatus(threadId), "cold");
  }).pipe(Effect.provide(FileTestLayer)),
);

it.effect("restores only the cold children Stop may have work for after their parent returns", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const sql = yield* SqlClient.SqlClient;
    const { threadId: parentId } = yield* seedArchivedThread("stop-parent");
    const seedColdChild = Effect.fnUntraced(function* (
      key: string,
      runStatus: "completed" | "failed",
    ) {
      const { threadId } = yield* seedArchivedThread(key, {
        runStatus,
        lineage: {
          parentThreadId: parentId,
          rootThreadId: parentId,
          relationshipToParent: "subagent",
        },
      });
      const now = yield* DateTime.now;
      yield* commit(parentId, `stop-parent:${key}`, [
        {
          id: EventId.make(`event:stop-parent:${key}`),
          type: "subagent.updated",
          threadId: parentId,
          occurredAt: now,
          payload: {
            ...delegatedTask(parentId, threadId, now),
            status: "completed",
            completedAt: now,
          },
        },
      ]);
      yield* cold.archive(threadId, Effect.void);
      assert.equal(yield* manifestStatus(threadId), "cold");
      return threadId;
    });
    const childId = yield* seedColdChild("stop-child", "failed");
    const idleId = yield* seedColdChild("stop-idle", "completed");
    // Archived before cold storage saved whether Stop can skip the child.
    const unmarkedId = yield* seedColdChild("stop-unmarked", "completed");
    yield* sql`UPDATE thread_archive_manifests
      SET shell_json = json_remove(shell_json, '$.idleForStop') WHERE thread_id = ${unmarkedId}`;
    const receipts = yield* CommandReceiptStore.CommandReceiptStoreV2;
    const commandId = CommandId.make("command:stop-parent:stop");
    yield* cold.archive(parentId, Effect.void);
    yield* Effect.gen(function* () {
      const management = yield* ThreadManagementService.ThreadManagementService;
      yield* management.getThreadRecords(parentId, []);
      assert.sameMembers(
        [...(yield* management.listAppOwnedChildThreadIds(parentId))],
        [childId, idleId, unmarkedId],
      );
      assert.equal(yield* manifestStatus(parentId), "cold");
      yield* management.getThreadSnapshot(parentId);
      assert.equal(yield* manifestStatus(parentId), "restored");
      yield* cold.archive(parentId, Effect.void);
      assert.equal(yield* manifestStatus(parentId), "cold");
      yield* management.dispatch({
        type: "thread.unarchive",
        commandId: CommandId.make("command:stop-parent:unarchive"),
        threadId: parentId,
      });
      assert.equal(yield* manifestStatus(parentId), "restored");
      yield* management.stopDelegatedTasks({
        threadId: parentId,
        commandId,
      });
    }).pipe(Effect.provide(managementLayer));
    const stopReceipt = (threadId: ThreadId) =>
      receipts.getByCommandId(CommandId.make(`${commandId}:stop:${threadId}`));
    assert.equal(Option.getOrThrow(yield* stopReceipt(childId)).status, "accepted");
    assert.isTrue(Option.isNone(yield* stopReceipt(idleId)));
    assert.equal(yield* manifestStatus(idleId), "cold");
    assert.isTrue(Option.isNone(yield* stopReceipt(unmarkedId)));
    assert.equal(yield* manifestStatus(unmarkedId), "restored");
  }).pipe(Effect.provide(FileTestLayer)),
);

it.effect("restores cold conversation rows for search, history pages and transcript export", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const { threadId } = yield* seedArchivedThread("find");
    const now = yield* DateTime.now;
    const projects = yield* ProjectStore.ProjectStoreV2;
    yield* projects.apply({
      sequence: 0,
      eventId: EventId.make("event:find:project"),
      aggregateKind: "project",
      aggregateId: ProjectId.make("project:cold"),
      occurredAt: DateTime.formatIso(now),
      commandId: null,
      causationEventId: null,
      correlationId: null,
      metadata: {},
      type: "project.created",
      payload: {
        projectId: ProjectId.make("project:cold"),
        title: "Cold project",
        workspaceRoot: "/work/cold",
        defaultModelSelection: null,
        scripts: [],
        createdAt: DateTime.formatIso(now),
        updatedAt: DateTime.formatIso(now),
      },
    });
    const itemId = TurnItemId.make("item:find:message");
    yield* commit(threadId, "find:message-item", [
      {
        id: EventId.make("event:find:message-item"),
        type: "turn-item.updated",
        threadId,
        occurredAt: now,
        payload: {
          id: itemId,
          threadId,
          runId: RunId.make("run:find"),
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 2,
          status: "completed",
          title: "Message",
          startedAt: now,
          completedAt: now,
          updatedAt: now,
          type: "user_message",
          messageId: MessageId.make("message:find"),
          text: "Remember this",
          inputIntent: "turn_start",
          attachments: [],
          createdBy: "user",
          creationSource: "web",
        },
      },
    ]);
    const workItemIds = Array.from({ length: THREAD_HISTORY_INLINE_WORK_ITEM_LIMIT + 1 }, (_, i) =>
      TurnItemId.make(`item:find:work:${i}`),
    );
    yield* commit(
      threadId,
      "find:work",
      workItemIds.map((id, index): OrchestrationV2DomainEvent => ({
        id: EventId.make(`event:find:work:${index}`),
        type: "turn-item.updated",
        threadId,
        occurredAt: now,
        payload: {
          id,
          threadId,
          runId: RunId.make("run:find"),
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: index + 3,
          status: "completed",
          title: "Reasoning",
          startedAt: now,
          completedAt: now,
          updatedAt: now,
          type: "reasoning",
          text: `Stored reasoning ${index}`,
          streaming: false,
        },
      })),
    );
    yield* Effect.gen(function* () {
      const management = yield* ThreadManagementService.ThreadManagementService;
      const input = { threadId, query: "Remember this" };
      const expected = yield* management.searchThread(input);
      assert.equal(expected.totalMatches, 1);
      yield* cold.archive(threadId, Effect.void);
      assert.equal(yield* manifestStatus(threadId), "cold");
      assert.equal(yield* management.getRunCount(threadId), 1);
      assert.equal(yield* manifestStatus(threadId), "restored");
      yield* cold.archive(threadId, Effect.void);
      const concurrent = yield* Effect.all(
        Array.from({ length: 4 }, () => management.searchThread({ threadId, query: "Remember" })),
        { concurrency: "unbounded" },
      );
      for (const result of concurrent) assert.deepEqual(result, expected);
      assert.equal(yield* manifestStatus(threadId), "restored");
      yield* cold.archive(threadId, Effect.void);
      const results = yield* Stream.runCollect(
        management.searchThreadStream({ threadId, query: "this" }),
      );
      assert.deepEqual(results.at(-1), expected);
      assert.equal(yield* manifestStatus(threadId), "restored");
      yield* cold.archive(threadId, Effect.void);
      const page = yield* management.getThreadHistoryPage(
        threadId,
        encodeThreadHistoryCursor({
          snapshotSequence: expected.snapshotSequence,
          sourceThreadId: threadId,
          sourceItemId: "absent",
          position: 2,
        }),
      );
      assert.isTrue(page.items.some(({ item }) => item.id === itemId));
      assert.equal(yield* manifestStatus(threadId), "restored");
      yield* cold.archive(threadId, Effect.void);
      assert.equal((yield* hotCounts(threadId)).items, 0);
      const deferredPage = yield* management.getThreadHistoryPage(
        threadId,
        encodeThreadHistoryCursor({
          snapshotSequence: expected.snapshotSequence,
          sourceThreadId: threadId,
          sourceItemId: "absent",
          position: workItemIds.length + 2,
        }),
        undefined,
        false,
        "deferred",
      );
      assert.deepEqual(
        deferredPage.items.map((row) => row.sourceItemId),
        [TurnItemId.make("item:find"), itemId, workItemIds[0]],
      );
      const anchor = deferredPage.items[2]!;
      assert.equal(anchor.item.deferredWork?.itemCount, workItemIds.length);
      assert.equal(yield* manifestStatus(threadId), "restored");
      yield* cold.archive(threadId, Effect.void);
      assert.equal((yield* hotCounts(threadId)).items, 0);
      const workPage = yield* management.getThreadHistoryPage(
        threadId,
        anchor.item.deferredWork!.cursor,
        anchor.sourceItemId,
        false,
        "work",
      );
      assert.deepEqual(
        workPage.items.map((row) => row.sourceItemId),
        workItemIds.slice(-OLDER_THREAD_HISTORY_PAGE_POLICY.maxItems),
      );
      assert.equal(yield* manifestStatus(threadId), "restored");
      yield* cold.archive(threadId, Effect.void);
      const transcript = yield* management.getThreadTranscript(threadId).pipe(
        Effect.provideService(ServerEnvironment.ServerEnvironmentIdentity, {
          getEnvironmentId: Effect.succeed(EnvironmentId.make("environment:cold")),
        }),
      );
      assert.equal(transcript.threadId, threadId);
      assert.isTrue(
        transcript.items.some(
          ({ item }) => item.type === "user_message" && item.text === "Remember this",
        ),
      );
      assert.equal(yield* manifestStatus(threadId), "restored");
    }).pipe(Effect.provide(managementLayer));
  }).pipe(Effect.provide(FileTestLayer)),
);

it.effect.each(["html_render", "example.view"] as const)(
  "moves a %s document cold and restores its bytes and turn item on asset access",
  (toolName) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* ServerConfig.ServerConfig;
      const cold = yield* ThreadColdStorage.ThreadColdStorage;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const sql = yield* SqlClient.SqlClient;
      const { threadId } = yield* seedArchivedThread("html-page");
      const now = yield* DateTime.now;
      const attachmentId = createAttachmentId(threadId, "html")!;
      const attachmentPath = path.join(config.attachmentsDir, `${attachmentId}.html`);
      const page = "<!doctype html><title>Archived page</title><p>Keep these bytes.</p>";
      yield* fs.writeFileString(attachmentPath, page);
      const item = {
        id: TurnItemId.make("item:html-page:render"),
        threadId,
        runId: null,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 2,
        status: "completed" as const,
        title: "Archived page",
        startedAt: now,
        completedAt: now,
        updatedAt: now,
        type: "dynamic_tool" as const,
        toolName,
        input: {},
        output:
          toolName === "html_render"
            ? { htmlRender: { attachmentId, title: "Archived page", height: 200 } }
            : {
                t3McpApp: {
                  attachmentId,
                  server: "example",
                  tool: "view",
                  resourceUri: "ui://example/view",
                },
              },
      };
      yield* commit(threadId, "html-page:item", [
        {
          id: EventId.make("event:html-page:render"),
          type: "turn-item.updated",
          threadId,
          driver,
          occurredAt: now,
          payload: item,
        },
      ]);

      const itemBefore = yield* projections.getTurnItem({ threadId, itemId: item.id });
      assert.isNotNull(itemBefore);
      yield* cold.archive(threadId, Effect.void);
      assert.equal(yield* manifestStatus(threadId), "cold");
      assert.isFalse(yield* fs.exists(attachmentPath));
      assert.isNull(yield* projections.getTurnItem({ threadId, itemId: item.id }));

      // A bundle written before migration 095 has no inline work output column.
      const chunks = yield* sql<{ readonly chunk_index: number; readonly data: Uint8Array }>`
        SELECT chunk_index, data FROM cold_archive.archive_thread_chunks
        WHERE thread_id = ${threadId} AND kind = 'table:orchestration_v2_projection_turn_items'
      `;
      for (const chunk of chunks) {
        const rows = decodeChunkRows(NodeZlib.gunzipSync(chunk.data).toString("utf8"));
        const data = NodeZlib.gzipSync(
          encodeChunkRows(rows.map(({ inline_work_output: _inlineWorkOutput, ...row }) => row)),
        );
        yield* sql`
          UPDATE cold_archive.archive_thread_chunks SET data = ${new Uint8Array(data)}
          WHERE thread_id = ${threadId} AND chunk_index = ${chunk.chunk_index}
        `;
      }

      yield* cold.ensureAttachmentHot(attachmentId);
      assert.equal(yield* manifestStatus(threadId), "restored");
      assert.equal(yield* fs.readFileString(attachmentPath), page);
      assert.deepEqual(yield* projections.getTurnItem({ threadId, itemId: item.id }), itemBefore);
      const restored = yield* sql<{ readonly inline_work_output: number }>`
        SELECT inline_work_output FROM orchestration_v2_projection_turn_items
        WHERE turn_item_id = ${item.id}
      `;
      assert.equal(restored[0]?.inline_work_output, 1);

      yield* cold.archive(threadId, Effect.void);
      assert.isFalse(yield* fs.exists(attachmentPath));
      yield* cold.ensureAttachmentHot(attachmentId);
      assert.equal(yield* fs.readFileString(attachmentPath), page);
    }).pipe(Effect.provide(TestLayer)),
);

it.effect("restores a cold MCP App item for model-context updates without a live session", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const sql = yield* SqlClient.SqlClient;
    const { threadId } = yield* seedArchivedThread("mcp-context");
    const now = yield* DateTime.now;
    const itemId = TurnItemId.make("item:mcp-context");
    yield* commit(threadId, "mcp-context:item", [
      {
        id: EventId.make("event:mcp-context:app"),
        type: "turn-item.updated",
        threadId,
        driver,
        occurredAt: now,
        payload: {
          id: itemId,
          threadId,
          runId: null,
          nodeId: null,
          providerThreadId: ProviderThreadId.make("provider-thread:mcp-context"),
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 2,
          status: "completed",
          title: "Captured app",
          startedAt: now,
          completedAt: now,
          updatedAt: now,
          type: "dynamic_tool",
          toolName: "example.view",
          input: {},
          output: {
            t3McpApp: {
              attachmentId: createAttachmentId(threadId, "html")!,
              server: "example",
              tool: "view",
              resourceUri: "ui://example/view",
            },
          },
        },
      },
    ]);
    yield* cold.archive(threadId, Effect.void);
    assert.equal(yield* manifestStatus(threadId), "cold");
    assert.isNull(yield* projections.getTurnItem({ threadId, itemId }));

    const requestsLayer = McpAppRequests.layer.pipe(
      Layer.provide(Layer.merge(managementLayer, McpAppModelContext.layer)),
    );
    yield* Effect.gen(function* () {
      const requests = yield* McpAppRequests.McpAppRequests;
      yield* requests.updateModelContext({
        threadId,
        itemId,
        conversationThreadId: threadId,
        content: [{ type: "text", text: "Recovered app context" }],
      });
    }).pipe(Effect.provide(requestsLayer));

    assert.equal(yield* manifestStatus(threadId), "restored");
    const rows = yield* sql`SELECT text FROM mcp_app_model_context WHERE thread_id = ${threadId}`;
    assert.equal(rows[0]?.text, "Recovered app context");
  }).pipe(Effect.provide(TestLayer)),
);

it.effect("moves a migrated conversation's V1 rows with it and purges them on delete", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const sql = yield* SqlClient.SqlClient;
    const { threadId } = yield* seedArchivedThread("legacy");
    const now = DateTime.formatIso(yield* DateTime.now);
    yield* sql`
      INSERT INTO projection_threads (thread_id, project_id, title, created_at, updated_at)
      VALUES (${threadId}, 'project:cold', 'Cold thread', ${now}, ${now})
    `;
    yield* sql`
      INSERT INTO projection_thread_messages
        (message_id, thread_id, role, text, is_streaming, created_at, updated_at)
      VALUES ('legacy-message', ${threadId}, 'user', 'Remember this', 0, ${now}, ${now})
    `;
    yield* sql`
      INSERT INTO orchestration_command_receipts
        (command_id, aggregate_kind, aggregate_id, accepted_at, result_sequence, status)
      VALUES ('legacy-command', 'thread', ${threadId}, ${now}, 0, 'accepted')
    `;
    const legacyCounts = sql<{
      readonly threads: number;
      readonly messages: number;
      readonly legacy_receipts: number;
      readonly receipts: number;
    }>`
      SELECT
        (SELECT COUNT(*) FROM projection_threads WHERE thread_id = ${threadId}) AS threads,
        (SELECT COUNT(*) FROM projection_thread_messages WHERE thread_id = ${threadId}) AS messages,
        (SELECT COUNT(*) FROM orchestration_command_receipts
          WHERE aggregate_id = ${threadId} AND command_type = 'legacy') AS legacy_receipts,
        (SELECT COUNT(*) FROM orchestration_command_receipts
          WHERE aggregate_id = ${threadId} AND command_type <> 'legacy') AS receipts
    `.pipe(Effect.map((rows) => rows[0]!));
    const before = yield* legacyCounts;
    assert.isAtLeast(before.receipts, 1);

    yield* cold.archive(threadId, Effect.void);

    // The V1 shell row stays for shell repair, and V2 receipts stay hot.
    assert.deepEqual(yield* legacyCounts, {
      ...before,
      messages: 0,
      legacy_receipts: 0,
    });

    yield* cold.withHot(threadId, Effect.void);
    assert.deepEqual(yield* legacyCounts, before);

    yield* cold.archive(threadId, Effect.void);
    const deletedAt = yield* DateTime.now;
    yield* commit(threadId, "legacy:delete", [
      {
        id: EventId.make("event:legacy:deleted"),
        type: "thread.deleted",
        threadId,
        occurredAt: deletedAt,
        payload: threadPayload(threadId, deletedAt, { archivedAt: deletedAt, deletedAt }),
      },
    ]);
    yield* cold.purge(threadId);
    const purged = yield* legacyCounts;
    assert.deepEqual(
      [purged.messages, purged.legacy_receipts],
      [0, 0],
      "permanent deletion removes the V1 rows too",
    );
  }).pipe(Effect.provide(TestLayer)),
);

it.effect(
  "unarchive restores the conversation, cancels a pending re-cold, and drops the bundle afterwards",
  () => {
    const resting = Deferred.makeUnsafe<void>();
    const resume = Deferred.makeUnsafe<void>();
    const clock = vacuumClock(() =>
      Deferred.succeed(resting, undefined).pipe(Effect.andThen(Deferred.await(resume))),
    );
    return Effect.gen(function* () {
      const cold = yield* ThreadColdStorage.ThreadColdStorage;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const sql = yield* SqlClient.SqlClient;
      const { threadId, attachmentPath } = yield* seedArchivedThread("unarchive");
      const fs = yield* FileSystem.FileSystem;
      // Incompressible data forces the bundle to span several vacuum batches.
      yield* fs.writeFile(attachmentPath, crypto.getRandomValues(new Uint8Array(64 * 1024)));
      const before = yield* projections.getThreadProjection(threadId);
      yield* cold.archive(threadId, Effect.void);
      // A read restores and queues a re-cold before the user unarchives.
      yield* cold.withHot(threadId, Effect.void);
      yield* cold.archive(threadId, Effect.void);

      yield* cold.withHot(threadId, Effect.void, { unarchive: true });

      assert.equal(yield* manifestStatus(threadId), "restored");
      assert.isTrue(yield* fs.exists(attachmentPath));
      assert.deepEqual(
        (yield* projections.getThreadProjection(threadId)).turnItems,
        before.turnItems,
      );
      const pending = yield* sql`
        SELECT 1 FROM orchestration_v2_effect_outbox
        WHERE thread_id = ${threadId} AND status IN ('pending', 'running')
      `;
      assert.lengthOf(pending, 0);

      const mode = yield* sql<{ readonly auto_vacuum: number }>`PRAGMA cold_archive.auto_vacuum`;
      assert.equal(mode[0]?.auto_vacuum, 2);
      const pages = sql<{ readonly page_count: number }>`PRAGMA cold_archive.page_count`;
      const archivedPages = (yield* pages)[0]!.page_count;

      // The unarchive commits, then the cold-archive effect queued after it runs.
      const now = yield* DateTime.now;
      yield* commit(threadId, "unarchive:unarchived", [
        {
          id: EventId.make("event:unarchive:unarchived"),
          type: "thread.unarchived",
          threadId,
          occurredAt: now,
          payload: threadPayload(threadId, now),
        },
      ]);
      yield* cold.scheduleArchive(threadId);
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      assert.isTrue(yield* worker.runOnce());
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      yield* outbox.enqueue([
        {
          id: "effect:unarchive:start",
          commandId: CommandId.make("command:unarchive:start"),
          threadId,
          request: { type: "provider-turn.start", runId: RunId.make("run:unarchive:start") },
        },
      ]);
      yield* Deferred.await(resting);
      const next = yield* outbox.claimNext({ workerId: "next" });
      assert.equal(Option.getOrThrow(next).id, "effect:unarchive:start");
      yield* Deferred.succeed(resume, undefined);
      yield* cold.awaitCompaction;
      assert.isNull(yield* manifestStatus(threadId));
      const chunks = yield* sql`
        SELECT 1 FROM cold_archive.archive_thread_chunks WHERE thread_id = ${threadId}
      `;
      assert.lengthOf(chunks, 0);
      assert.isAbove(archivedPages - (yield* pages)[0]!.page_count, RECLAIM_MIN_BATCH_SIZE);
      const free = yield* sql<{
        readonly freelist_count: number;
      }>`PRAGMA cold_archive.freelist_count`;
      assert.equal(free[0]?.freelist_count, 0);
      assert.deepEqual(
        (yield* projections.getThreadProjection(threadId)).turnItems,
        before.turnItems,
      );
      assert.isTrue(yield* fs.exists(attachmentPath));
    }).pipe(
      Effect.provide(
        WorkerLayer.pipe(Layer.provideMerge(FileTestLayer.pipe(Layer.provide(clock)))),
      ),
    );
  },
);

it.effect("keeps stream versions unique when lifecycle events are appended while cold", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const { threadId } = yield* seedArchivedThread("versions");
    yield* cold.archive(threadId, Effect.void);
    const now = yield* DateTime.now;
    yield* commit(threadId, "versions:rename", [
      {
        id: EventId.make("event:versions:renamed"),
        type: "thread.metadata-updated",
        threadId,
        occurredAt: now,
        payload: threadPayload(threadId, now, { archivedAt: now, title: "Renamed while cold" }),
      },
    ]);

    yield* cold.withHot(threadId, Effect.void);

    const projection = yield* projections.getThreadProjection(threadId);
    assert.equal(projection.thread.title, "Renamed while cold");
    assert.lengthOf(projection.messages, 1);
  }).pipe(Effect.provide(TestLayer)),
);

it.effect("keeps archived threads hot while they run or another live thread forks them", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const running = yield* seedArchivedThread("running", { runStatus: "running" });
    yield* cold.archive(running.threadId, Effect.void);
    assert.equal(yield* manifestStatus(running.threadId), "kept-hot");
    assert.equal((yield* hotCounts(running.threadId)).runs, 1);

    const source = yield* seedArchivedThread("fork-source");
    const now = yield* DateTime.now;
    const forkId = ThreadId.make("thread:fork-child");
    yield* commit(forkId, "fork-child", [
      {
        id: EventId.make("event:fork-child:created"),
        type: "thread.created",
        threadId: forkId,
        occurredAt: now,
        payload: threadPayload(forkId, now, {
          forkedFrom: {
            type: "run",
            threadId: source.threadId,
            runId: RunId.make("run:fork-source"),
          } as OrchestrationV2AppThread["forkedFrom"],
        }),
      },
    ]);
    yield* cold.archive(source.threadId, Effect.void);
    assert.equal(yield* manifestStatus(source.threadId), "kept-hot");
  }).pipe(Effect.provide(TestLayer)),
);

it.effect.each(["merge-back", "delegated-task"] as const)(
  "keeps an archived dependency hot and defers its purge until %s finishes",
  (dependency) =>
    Effect.gen(function* () {
      const cold = yield* ThreadColdStorage.ThreadColdStorage;
      const maintenance = yield* ProjectionMaintenance.ProjectionMaintenanceV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const sql = yield* SqlClient.SqlClient;
      const { threadId: targetId } = yield* seedArchivedThread("dependency-target", {
        archive: dependency === "delegated-task",
      });
      const { threadId: sourceId } = yield* seedArchivedThread(
        "dependency-source",
        dependency === "delegated-task"
          ? {
              lineage: {
                parentThreadId: targetId,
                rootThreadId: targetId,
                relationshipToParent: "subagent",
              },
            }
          : undefined,
      );
      const now = yield* DateTime.now;
      const transferId = ContextTransferId.make("transfer:merge-source");
      const task = delegatedTask(targetId, sourceId, now);
      const event: OrchestrationV2DomainEvent =
        dependency === "merge-back"
          ? {
              id: EventId.make("event:merge-source:pending"),
              type: "context-transfer.created",
              threadId: targetId,
              occurredAt: now,
              payload: {
                id: transferId,
                type: "merge_back",
                sourceThreadId: sourceId,
                targetThreadId: targetId,
                sourcePoint: { threadId: sourceId },
                basePoint: null,
                sourceProviderInstanceId: providerInstanceId,
                targetProviderInstanceId: providerInstanceId,
                targetRunId: null,
                status: "pending",
                resolution: null,
                createdBy: "user",
                error: null,
                createdAt: now,
                updatedAt: now,
                consumedAt: null,
              },
            }
          : {
              id: EventId.make("event:dependency:running-task"),
              type: "subagent.updated",
              threadId: targetId,
              occurredAt: now,
              payload: task,
            };
      yield* commit(targetId, "pending-dependency", [event]);

      yield* cold.archive(sourceId, Effect.void);
      assert.equal(yield* manifestStatus(sourceId), "kept-hot");
      yield* markDeleted(sourceId, "dependency-source", {
        lineage: (yield* projections.getThread(sourceId)).lineage,
      });
      yield* maintenance.pruneEventStore();
      yield* cold.purge(sourceId, maintenance.purgeDeletedThread);
      assert.equal((yield* hotCounts(sourceId)).messages, 1);
      const retries = yield* sql<{
        readonly effect_id: string;
        readonly available_at: string;
      }>`
      SELECT effect_id, available_at FROM orchestration_v2_effect_outbox
      WHERE thread_id = ${sourceId} AND effect_type = 'thread.storage-purge' AND status = 'pending'
    `;
      assert.lengthOf(retries, 1);
      assert.include(retries[0]!.effect_id, "dependency:");
      assert.equal(
        Date.parse(retries[0]!.available_at),
        DateTime.toEpochMillis(now) + 6 * 60 * 60 * 1000,
      );

      if (dependency === "merge-back") {
        yield* sql`UPDATE orchestration_v2_projection_context_transfers
        SET status = 'consumed' WHERE context_transfer_id = ${transferId}`;
      } else {
        yield* commit(targetId, "finished-dependency", [
          {
            id: EventId.make("event:dependency:completed-task"),
            type: "subagent.updated",
            threadId: targetId,
            occurredAt: now,
            payload: { ...task, status: "completed", completedAt: now },
          },
        ]);
      }
      yield* maintenance.pruneEventStore();
      assert.equal((yield* hotCounts(sourceId)).messages, 1);
      yield* cold.purge(sourceId, maintenance.purgeDeletedThread);

      assert.equal(yield* manifestStatus(sourceId), "purged");
      assert.equal((yield* hotCounts(sourceId)).messages, 0);
      assert.equal(
        (yield* projections.getThread(sourceId)).title,
        ProjectionMaintenance.DELETED_THREAD_TITLE,
      );
    }).pipe(
      Effect.provide(
        ProjectionMaintenance.layerWithColdStorage.pipe(Layer.provideMerge(TestLayer)),
      ),
    ),
);

it.effect("leaves a deleted V2 stream readable until projection maintenance takes over", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const maintenance = yield* ProjectionMaintenance.ProjectionMaintenanceV2;
    const store = yield* EventStore.EventStoreV2;
    const sql = yield* SqlClient.SqlClient;
    const { threadId } = yield* seedArchivedThread("purge-prompt", { archive: false });
    const now = yield* DateTime.now;
    const task = delegatedTask(threadId, ThreadId.make("thread:purge-prompt-child"), now);
    yield* commit(threadId, "purge-prompt:anchor", [
      {
        id: EventId.make("event:purge-prompt:anchor"),
        type: "subagent.updated",
        threadId,
        occurredAt: now,
        payload: task,
      },
    ]);
    yield* markDeleted(threadId, "purge-prompt");
    yield* commit(threadId, "purge-prompt:borrower", [
      {
        id: EventId.make("event:purge-prompt:borrower"),
        type: "subagent.updated",
        threadId,
        occurredAt: now,
        payload: { ...task, progress: "Finishing" },
      },
    ]);
    assert.lengthOf(
      yield* sql`
      SELECT 1 FROM orchestration_events WHERE stream_id = ${threadId}
        AND json_type(payload_json, '$.promptSequence') = 'integer'
    `,
      1,
    );

    yield* cold.purge(threadId, (id, requireStoragePurge) =>
      Effect.gen(function* () {
        const events = yield* store.read({ threadId: id }).pipe(Stream.runCollect, Effect.orDie);
        const head = events.at(-1)?.event;
        assert.equal(head?.type, "subagent.updated");
        if (head?.type === "subagent.updated") assert.equal(head.payload.prompt, task.prompt);
        return yield* maintenance.purgeDeletedThread(id, requireStoragePurge);
      }),
    );
    const events = yield* store.read({ threadId }).pipe(Stream.runCollect);
    assert.equal(events.at(-1)?.event.type, "thread.deleted");
  }).pipe(
    Effect.provide(ProjectionMaintenance.layerWithColdStorage.pipe(Layer.provideMerge(TestLayer))),
  ),
);

it.effect("purges a deleted cold thread but keeps its deleted shell and lifecycle events", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const sql = yield* SqlClient.SqlClient;
    const { threadId } = yield* seedArchivedThread("purge");
    yield* sql`
      INSERT INTO mcp_app_model_context (thread_id, item_id, server, tool, text, updated_at)
      VALUES (${threadId}, 'item:purge', 'example', 'view', 'Delete this context',
        '2026-10-07T00:00:00.000Z')
    `;
    yield* cold.archive(threadId, Effect.void);
    assert.lengthOf(
      yield* sql`SELECT 1 FROM mcp_app_model_context WHERE thread_id = ${threadId}`,
      1,
    );
    yield* ThreadManagementService.ThreadManagementService.use((management) =>
      management.dispatch({
        type: "thread.delete",
        commandId: CommandId.make("command:purge:delete"),
        threadId,
      }),
    ).pipe(Effect.provide(managementLayer));
    // Reads of a deleted thread never restore it.
    yield* cold.withHot(threadId, Effect.void);
    assert.equal(yield* manifestStatus(threadId), "cold");

    yield* cold.purge(threadId);

    assert.equal(yield* manifestStatus(threadId), "purged");
    assert.isNotNull((yield* projections.getThread(threadId)).deletedAt);
    const counts = yield* hotCounts(threadId);
    assert.equal(counts.events, counts.lifecycle_events);
    const chunks = yield* sql`
      SELECT 1 FROM cold_archive.archive_thread_chunks WHERE thread_id = ${threadId}
    `;
    assert.lengthOf(chunks, 0);
    assert.lengthOf(
      yield* sql`SELECT 1 FROM mcp_app_model_context WHERE thread_id = ${threadId}`,
      0,
    );
  }).pipe(Effect.provide(TestLayer)),
);

it.effect.each(["hot", "cold"] as const)(
  "leaves a deleted %s thread's nested checkpoint metadata for Git cleanup",
  (state) =>
    Effect.gen(function* () {
      const cold = yield* ThreadColdStorage.ThreadColdStorage;
      const maintenance = yield* ProjectionMaintenance.ProjectionMaintenanceV2;
      const sql = yield* SqlClient.SqlClient;
      const { threadId, nodeId } = yield* seedArchivedThread("nested", {
        archive: state === "cold",
      });
      const createdAt = DateTime.formatIso(yield* DateTime.now);
      const payload = JSON.stringify({ cwd: "/repo/nested", repositoryPath: "/repo/nested" });
      yield* sql`
        INSERT INTO orchestration_v2_projection_checkpoint_scopes
          (thread_id, scope_id, node_id, kind, ordinal_within_parent, advances_app_run_count, created_at, payload_json)
        VALUES (${threadId}, 'scope:nested', ${nodeId}, 'manual', 0, 0, ${createdAt}, ${payload})
      `;
      yield* sql`
        INSERT INTO orchestration_v2_projection_checkpoints
          (thread_id, scope_id, node_id, checkpoint_id, ordinal_within_scope, status, captured_at, payload_json)
        VALUES (${threadId}, 'scope:nested', ${nodeId}, 'checkpoint:nested', 0, 'ready', ${createdAt}, '{}')
      `;
      const metadata = sql`
        SELECT s.scope_id, s.payload_json, c.checkpoint_id
        FROM orchestration_v2_projection_checkpoint_scopes s
        JOIN orchestration_v2_projection_checkpoints c USING (thread_id, scope_id)
        WHERE s.thread_id = ${threadId}
      `;
      if (state === "cold") {
        yield* cold.archive(threadId, Effect.void);
        assert.lengthOf(yield* metadata, 0);
        // Deleting an archive must not depend on decoding the conversation.
        yield* sql`
          UPDATE cold_archive.archive_thread_chunks SET data = X'00'
          WHERE thread_id = ${threadId} AND kind = 'table:orchestration_v2_projection_messages'
        `;
      }
      yield* markDeleted(threadId, "nested");
      yield* cold.purge(threadId, maintenance.purgeDeletedThread);
      assert.deepEqual(yield* metadata, [
        { scope_id: "scope:nested", payload_json: payload, checkpoint_id: "checkpoint:nested" },
      ]);
      assert.equal(yield* manifestStatus(threadId), "purged");
    }).pipe(
      Effect.provide(
        ProjectionMaintenance.layerWithColdStorage.pipe(Layer.provideMerge(TestLayer)),
      ),
    ),
);

it.effect("reconcile queues lifecycle work for threads that predate cold storage", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const sql = yield* SqlClient.SqlClient;
    const archived = yield* seedArchivedThread("reconcile-archived");
    const deleted = yield* seedArchivedThread("reconcile-deleted", { archive: false });
    const active = yield* seedArchivedThread("reconcile-active", { archive: false });
    const now = yield* DateTime.now;
    yield* commit(deleted.threadId, "reconcile-deleted:delete", [
      {
        id: EventId.make("event:reconcile-deleted:deleted"),
        type: "thread.deleted",
        threadId: deleted.threadId,
        occurredAt: now,
        payload: threadPayload(deleted.threadId, now, { deletedAt: now }),
      },
    ]);

    yield* cold.reconcile;
    yield* cold.reconcile;

    const queued = yield* sql<{ readonly thread_id: string; readonly effect_type: string }>`
      SELECT thread_id, effect_type FROM orchestration_v2_effect_outbox ORDER BY thread_id
    `;
    assert.deepEqual(
      queued.map((row) => [row.thread_id, row.effect_type]),
      [
        [archived.threadId, "thread.cold-archive"],
        [deleted.threadId, "thread.storage-purge"],
      ],
    );
    assert.notInclude(
      queued.map((row) => row.thread_id),
      active.threadId,
    );
  }).pipe(Effect.provide(TestLayer)),
);

it.effect("starting the live service converges threads that predate cold storage", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const outbox = yield* EffectOutbox.EffectOutboxV2;
    const archived = yield* seedArchivedThread("startup-archived");
    const deleted = yield* seedArchivedThread("startup-deleted", { archive: false });
    const now = yield* DateTime.now;
    yield* commit(deleted.threadId, "startup-deleted:delete", [
      {
        id: EventId.make("event:startup-deleted:deleted"),
        type: "thread.deleted",
        threadId: deleted.threadId,
        occurredAt: now,
        payload: threadPayload(deleted.threadId, now, { deletedAt: now }),
      },
    ]);

    yield* Effect.gen(function* () {
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      // Reconciliation notifies the worker once it has queued the lifecycle effects.
      yield* outbox.awaitAvailable("housekeeping");
      assert.equal(yield* worker.drain(), 2);
      yield* (yield* ThreadColdStorage.ThreadColdStorage).awaitCompaction;
    }).pipe(Effect.provide(StartupLayer));

    assert.equal(yield* manifestStatus(archived.threadId), "cold");
    assert.equal((yield* hotCounts(archived.threadId)).messages, 0);
    assert.equal(yield* manifestStatus(deleted.threadId), "purged");
    assert.equal((yield* hotCounts(deleted.threadId)).runs, 0);
    // The drained queue returned the freed pages.
    const free = yield* sql<{ readonly freelist_count: number }>`PRAGMA freelist_count`;
    assert.equal(free[0]?.freelist_count, 0);
  }).pipe(Effect.provide(BaseLayer)),
);

it.effect("retries a WAL-paused archive vacuum while main still has pages to reclaim", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const sql = yield* SqlClient.SqlClient;
    const config = yield* ServerConfig.ServerConfig;
    const retry = yield* Deferred.make<void>();
    const resume = yield* Deferred.make<void>();
    const checkingMain = yield* Deferred.make<void>();
    const releaseMain = yield* Deferred.make<void>();
    let archiveWal: string | undefined;
    let pinned = true;
    const retried = yield* Deferred.make<void>();
    const archiveFs = FileSystem.FileSystem.of({
      ...fs,
      stat: (target) =>
        Effect.suspend(() => {
          if (target === archiveWal) {
            if (!pinned)
              return Deferred.succeed(retried, undefined).pipe(Effect.andThen(fs.stat(target)));
            return fs.stat(target).pipe(
              Effect.map((info) => ({
                ...info,
                size: ByteSize.bytes(Sqlite.WAL_SIZE_LIMIT_BYTES + 1),
              })),
            );
          }
          // Hold main between batches, after it has released the shared vacuum permit.
          if (target.endsWith("-wal")) {
            return Deferred.succeed(checkingMain, undefined).pipe(
              Effect.andThen(Deferred.await(releaseMain)),
              Effect.andThen(fs.stat(target)),
            );
          }
          return fs.stat(target);
        }),
    });
    yield* Effect.gen(function* () {
      const cold = yield* ThreadColdStorage.ThreadColdStorage;
      archiveWal = (yield* fs.realPath(config.archiveDbPath)) + "-wal";
      assert.deepEqual(yield* sql`PRAGMA cold_archive.journal_size_limit`, [
        { journal_size_limit: Sqlite.WAL_SIZE_LIMIT_BYTES },
      ]);
      for (const schema of ["main", "cold_archive"]) {
        yield* sql.unsafe(`CREATE TABLE ${schema}.discarded (value BLOB)`);
        yield* sql.unsafe(`INSERT INTO ${schema}.discarded VALUES (zeroblob(131072))`);
        yield* sql.unsafe(`DROP TABLE ${schema}.discarded`);
      }
      const archiveFree = sql<{
        readonly freelist_count: number;
      }>`PRAGMA cold_archive.freelist_count`.pipe(Effect.map((rows) => rows[0]!.freelist_count));
      const mainFree = sql<{
        readonly freelist_count: number;
      }>`PRAGMA main.freelist_count`.pipe(Effect.map((rows) => rows[0]!.freelist_count));
      const mainBefore = yield* mainFree;
      const before = yield* archiveFree;
      assert.isAbove(before, RECLAIM_MIN_BATCH_SIZE);
      yield* cold.reconcile;
      yield* Deferred.await(retry);
      yield* Deferred.await(checkingMain);
      assert.equal(before - (yield* archiveFree), RECLAIM_MIN_BATCH_SIZE);
      assert.equal(mainBefore - (yield* mainFree), RECLAIM_MIN_BATCH_SIZE);
      pinned = false;
      yield* Deferred.succeed(resume, undefined);
      yield* Deferred.await(retried);
      assert.isBelow(yield* archiveFree, before - RECLAIM_MIN_BATCH_SIZE);
      assert.isAbove(yield* mainFree, 0);
      yield* Deferred.succeed(releaseMain, undefined);
      yield* cold.awaitCompaction;
      assert.equal(yield* mainFree, 0);
      assert.equal(yield* archiveFree, 0);
    }).pipe(
      Effect.provide(
        ThreadColdStorage.layer.pipe(
          Layer.provide(Layer.succeed(FileSystem.FileSystem, archiveFs)),
          Layer.provide(
            vacuumClock((duration) => {
              if (Duration.toMillis(duration) === 60_000) {
                return Deferred.succeed(retry, undefined).pipe(
                  Effect.andThen(Deferred.await(resume)),
                );
              }
              return Effect.yieldNow;
            }),
          ),
        ),
      ),
    );
  }).pipe(Effect.provide(BaseLayer)),
);

it.effect("rests between bounded vacuum batches until the lifecycle backlog drains", () => {
  const rests: number[] = [];
  return Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const sql = yield* SqlClient.SqlClient;
    const { threadId } = yield* seedArchivedThread("bulk", { archive: false });
    const now = yield* DateTime.now;
    // Enough message history that moving it frees many reclaim steps' worth of pages.
    yield* commit(
      threadId,
      "bulk:history",
      Array.from({ length: 1500 }, (_, index) => ({
        id: EventId.make(`event:bulk:message:${index}`),
        type: "message.updated" as const,
        threadId,
        occurredAt: now,
        payload: {
          createdBy: "user" as const,
          creationSource: "web" as const,
          id: MessageId.make(`message:bulk:${index}`),
          threadId,
          runId: null,
          nodeId: null,
          role: "user" as const,
          text: `${index}:${"x".repeat(4000)}`,
          attachments: [],
          streaming: false,
          createdAt: now,
          updatedAt: now,
        },
      })),
    );
    yield* commit(threadId, "bulk:archive", [
      {
        id: EventId.make("event:bulk:archived"),
        type: "thread.archived",
        threadId,
        occurredAt: now,
        payload: threadPayload(threadId, now, { archivedAt: now }),
      },
    ]);
    // A due lifecycle effect keeps the pages available for reuse until the queue drains.
    yield* cold.reconcile;
    yield* cold.archive(threadId, Effect.void);
    yield* cold.requestCompaction;
    yield* cold.awaitCompaction;
    assert.isEmpty(rests);
    assert.equal(yield* manifestStatus(threadId), "cold");
    yield* sql`DELETE FROM orchestration_v2_effect_outbox WHERE thread_id = ${threadId}`;
    const freePages = sql<{ readonly freelist_count: number }>`PRAGMA main.freelist_count`.pipe(
      Effect.map((rows) => rows[0]!.freelist_count),
    );
    const backlog = yield* freePages;
    assert.isAbove(backlog, 1024);
    yield* cold.reconcile;
    yield* cold.awaitCompaction;
    assert.equal(yield* freePages, 0);
    assert.lengthOf(rests, Math.ceil(backlog / RECLAIM_MIN_BATCH_SIZE));
    assert.isAtLeast(Math.min(...rests), 2);
  }).pipe(
    Effect.provide(
      TestLayer.pipe(
        Layer.provide(
          vacuumClock((duration) => {
            rests.push(Duration.toMillis(duration));
            return Effect.yieldNow;
          }),
        ),
      ),
    ),
  );
});

it.effect("resumes a move that stopped after handing reads to the bundle", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const sql = yield* SqlClient.SqlClient;
    const { threadId } = yield* seedArchivedThread("resume");
    yield* cold.archive(threadId, Effect.void);
    // A restore brings the rows back while keeping the complete bundle; marking
    // it `moving` reproduces a crash right after a move handed reads to it.
    yield* cold.withHot(threadId, Effect.void);
    yield* sql`UPDATE thread_archive_manifests SET status = 'moving' WHERE thread_id = ${threadId}`;
    assert.isAbove((yield* hotCounts(threadId)).messages, 0);

    // The restore's re-cold is still queued, so reconciliation adds nothing.
    yield* cold.reconcile;
    const queued = yield* sql<{ readonly effect_id: string }>`
      SELECT effect_id FROM orchestration_v2_effect_outbox
      WHERE thread_id = ${threadId} AND effect_type = 'thread.cold-archive' AND status = 'pending'
    `;
    assert.lengthOf(queued, 1);

    yield* cold.archive(threadId, Effect.void);
    assert.equal(yield* manifestStatus(threadId), "cold");
    const counts = yield* hotCounts(threadId);
    assert.deepEqual([counts.runs, counts.messages, counts.items], [0, 0, 0]);
  }).pipe(Effect.provide(TestLayer)),
);

const ChunkRowsJson = Schema.fromJsonString(
  Schema.Array(Schema.Record(Schema.String, Schema.Unknown)),
);
const decodeChunkRows = Schema.decodeUnknownSync(ChunkRowsJson);
const encodeChunkRows = Schema.encodeSync(ChunkRowsJson);

const markDeleted = (
  threadId: ThreadId,
  key: string,
  overrides: Partial<OrchestrationV2AppThread> = {},
) =>
  Effect.gen(function* () {
    const now = yield* DateTime.now;
    yield* commit(threadId, `${key}:delete`, [
      {
        id: EventId.make(`event:${key}:deleted`),
        type: "thread.deleted",
        threadId,
        occurredAt: now,
        payload: threadPayload(threadId, now, { ...overrides, archivedAt: now, deletedAt: now }),
      },
    ]);
  });

const forkedFrom = (sourceId: ThreadId, key: string) =>
  ({
    type: "run",
    threadId: sourceId,
    runId: RunId.make(`run:${key}`),
  }) as OrchestrationV2AppThread["forkedFrom"];

const createFork = (forkId: ThreadId, sourceId: ThreadId, key: string) =>
  Effect.gen(function* () {
    const now = yield* DateTime.now;
    yield* commit(forkId, key, [
      {
        id: EventId.make(`event:${key}:created`),
        type: "thread.created",
        threadId: forkId,
        occurredAt: now,
        payload: threadPayload(forkId, now, { forkedFrom: forkedFrom(sourceId, key) }),
      },
    ]);
  });

it.effect("step retention skips a move and only prunes the restored conversation", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const maintenance = yield* ProjectionMaintenance.ProjectionMaintenanceV2;
    const { threadId, nodeId } = yield* seedArchivedThread("prune", {
      commandOutput: "x".repeat(8192),
    });
    const now = yield* DateTime.now;
    const runId = RunId.make("run:prune");
    const rootNodeId = NodeId.make("node:prune:root");
    yield* commit(threadId, "prune:compact", [
      {
        id: EventId.make("event:prune:attempt"),
        type: "run-attempt.created",
        threadId,
        runId,
        occurredAt: now,
        payload: {
          id: RunAttemptId.make("attempt:prune"),
          runId,
          attemptOrdinal: 1,
          providerInstanceId,
          providerThreadId: ProviderThreadId.make("provider-thread:prune"),
          providerTurnId: null,
          rootNodeId,
          reason: "initial",
          status: "completed",
          startedAt: now,
          completedAt: now,
        },
      },
      nodeUpdatedEvent(
        "event:prune:node",
        makeNode(threadId, nodeId, now, {
          runId,
          rootNodeId,
          parentNodeId: rootNodeId,
          kind: "tool_call",
          status: "completed",
        }),
      ),
      {
        id: EventId.make("event:prune:compact"),
        type: "turn-item.updated",
        threadId,
        occurredAt: now,
        payload: {
          id: TurnItemId.make("item:prune:compact"),
          threadId,
          runId: RunId.make("run:prune"),
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 2,
          status: "completed",
          title: "Compact",
          startedAt: now,
          completedAt: now,
          updatedAt: now,
          type: "compaction",
          driver,
        },
      },
    ]);
    const pruneDuringMove = Effect.gen(function* () {
      const result = yield* maintenance.pruneSteps();
      assert.equal(result.deletedStepCount, 0);
      assert.equal(result.expiredOutputCount, 0);
      assert.equal(result.deletedNodeCount, 0);
    });
    yield* TestClock.adjust("2 days");
    yield* cold.archive(threadId, pruneDuringMove);
    assert.equal(yield* manifestStatus(threadId), "cold");
    yield* cold.withHot(threadId, Effect.void);
    // Skipping the page during the move must not advance the expired-output cursor.
    const pruned = yield* maintenance.pruneSteps();
    assert.equal(pruned.expiredOutputCount, 1);
    assert.equal(pruned.deletedNodeCount, 1);
    yield* TestClock.adjust("28 days");
    yield* cold.archive(threadId, pruneDuringMove);
    yield* cold.withHot(threadId, Effect.void);
    assert.equal((yield* maintenance.pruneSteps()).deletedStepCount, 1);
    yield* cold.archive(threadId, Effect.void);
    yield* cold.withHot(threadId, Effect.void);
    assert.equal((yield* hotCounts(threadId)).items, 1);
  }).pipe(
    Effect.provide(ProjectionMaintenance.layerWithColdStorage.pipe(Layer.provideMerge(TestLayer))),
  ),
);

it.effect("defers a cold move while a read uses the thread", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const sql = yield* SqlClient.SqlClient;
    const { threadId } = yield* seedArchivedThread("lease");
    const reading = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const read = yield* cold
      .withHot(
        threadId,
        Deferred.succeed(reading, undefined).pipe(
          Effect.andThen(Deferred.await(release)),
          Effect.andThen(hotCounts(threadId)),
        ),
      )
      .pipe(Effect.forkChild);
    yield* Deferred.await(reading);

    yield* cold.archive(threadId, Effect.void);

    assert.isNull(yield* manifestStatus(threadId));
    const retry = yield* sql`
      SELECT 1 FROM orchestration_v2_effect_outbox
      WHERE thread_id = ${threadId} AND effect_type = 'thread.cold-archive'
        AND status = 'pending' AND effect_id LIKE '%:busy:%'
    `;
    assert.lengthOf(retry, 1);
    yield* Deferred.succeed(release, undefined);
    assert.equal((yield* Fiber.join(read)).messages, 1);

    yield* cold.archive(threadId, Effect.void);
    assert.equal(yield* manifestStatus(threadId), "cold");
  }).pipe(Effect.provide(TestLayer)),
);

it.effect("a fork admitted during a cold move waits for it and keeps its source hot", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const { threadId: sourceId } = yield* seedArchivedThread("move-fork");
    const forkId = ThreadId.make("thread:move-fork-child");
    const moving = yield* Deferred.make<void>();
    const proceed = yield* Deferred.make<void>();
    const archiving = yield* cold
      .archive(
        sourceId,
        Deferred.succeed(moving, undefined).pipe(Effect.andThen(Deferred.await(proceed))),
      )
      .pipe(Effect.forkChild);
    yield* Deferred.await(moving);

    let forkCommitted = false;
    const fork = yield* cold
      .withHot(
        sourceId,
        createFork(forkId, sourceId, "move-fork-child").pipe(
          Effect.andThen(Effect.sync(() => (forkCommitted = true))),
        ),
      )
      .pipe(Effect.forkChild({ startImmediately: true }));
    // The fork waits for the move instead of reading rows that are leaving.
    assert.isFalse(forkCommitted);
    yield* Deferred.succeed(proceed, undefined);
    yield* Fiber.join(archiving);
    yield* Fiber.join(fork);

    assert.isTrue(forkCommitted);
    assert.equal(yield* manifestStatus(sourceId), "restored");
    assert.equal((yield* hotCounts(sourceId)).messages, 1);
    // The queued re-cold sees the fork and keeps the source hot.
    yield* cold.archive(sourceId, Effect.void);
    assert.equal(yield* manifestStatus(sourceId), "kept-hot");
  }).pipe(Effect.provide(TestLayer)),
);

it.effect("rechecks fork references before a move hands reads to the bundle", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const sql = yield* SqlClient.SqlClient;
    const sink = yield* EventSink.EventSinkV2;
    const { threadId: sourceId } = yield* seedArchivedThread("late-fork");
    // A fork committed outside a lease while the bundle is being prepared.
    yield* cold.archive(
      sourceId,
      createFork(ThreadId.make("thread:late-fork-child"), sourceId, "late-fork-child").pipe(
        Effect.provideService(EventSink.EventSinkV2, sink),
      ),
    );

    assert.equal(yield* manifestStatus(sourceId), "kept-hot");
    assert.equal((yield* hotCounts(sourceId)).messages, 1);
    const chunks = yield* sql`
      SELECT 1 FROM cold_archive.archive_thread_chunks WHERE thread_id = ${sourceId}
    `;
    assert.lengthOf(chunks, 0);
  }).pipe(Effect.provide(TestLayer)),
);

it.effect("refuses to restore from a missing bundle and keeps the manifest", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const sql = yield* SqlClient.SqlClient;
    const { threadId } = yield* seedArchivedThread("missing-bundle");
    yield* cold.archive(threadId, Effect.void);
    yield* sql`DELETE FROM cold_archive.archive_threads WHERE thread_id = ${threadId}`;

    const error = yield* Effect.flip(cold.withHot(threadId, Effect.void));

    assert.equal(error._tag, "ThreadColdStorageError");
    assert.equal(yield* manifestStatus(threadId), "cold");
    assert.equal((yield* hotCounts(threadId)).messages, 0);
  }).pipe(Effect.provide(TestLayer)),
);

it.effect("restores the conversation that holds a requested cold attachment", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const fs = yield* FileSystem.FileSystem;
    const { threadId, attachmentId, attachmentPath } = yield* seedArchivedThread("asset");
    yield* cold.archive(threadId, Effect.void);
    assert.isFalse(yield* fs.exists(attachmentPath));

    yield* cold.ensureAttachmentHot(attachmentId);

    assert.isTrue(yield* fs.exists(attachmentPath));
    assert.equal(yield* manifestStatus(threadId), "restored");
  }).pipe(Effect.provide(TestLayer)),
);

it.effect("reconcile retries failed lifecycle work and re-evaluates kept-hot threads", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const sql = yield* SqlClient.SqlClient;
    const kept = yield* seedArchivedThread("retry-kept", { runStatus: "running" });
    yield* cold.archive(kept.threadId, Effect.void);
    assert.equal(yield* manifestStatus(kept.threadId), "kept-hot");
    const failed = yield* seedArchivedThread("retry-failed");

    yield* cold.reconcile;
    yield* sql`
      UPDATE orchestration_v2_effect_outbox SET status = 'failed'
      WHERE effect_type = 'thread.cold-archive'
    `;
    // The next startup.
    yield* TestClock.adjust("1 second");
    yield* cold.reconcile;

    const effects = yield* sql<{ readonly thread_id: string; readonly status: string }>`
      SELECT thread_id, status FROM orchestration_v2_effect_outbox
      WHERE effect_type = 'thread.cold-archive' ORDER BY thread_id, status
    `;
    assert.deepEqual(
      effects.map((row) => [row.thread_id, row.status]),
      [
        [failed.threadId, "failed"],
        [failed.threadId, "pending"],
        [kept.threadId, "failed"],
        [kept.threadId, "pending"],
      ],
    );
  }).pipe(Effect.provide(TestLayer)),
);

it.effect("a damaged fork protects only its source from cold storage and purge", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const maintenance = yield* ProjectionMaintenance.ProjectionMaintenanceV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const sql = yield* SqlClient.SqlClient;
    const { threadId: sourceId } = yield* seedArchivedThread("source");
    const { threadId: otherId } = yield* seedArchivedThread("other");
    const forkId = ThreadId.make("thread:damaged-fork");
    yield* createFork(forkId, sourceId, "damaged-fork");
    const childId = ThreadId.make("thread:healthy-child");
    yield* createFork(childId, forkId, "healthy-child");
    yield* sql`INSERT INTO orchestration_v2_projection_context_transfers ${sql.insert({
      context_transfer_id: "transfer:damaged-fork",
      source_thread_id: sourceId,
      target_thread_id: forkId,
      type: "fork",
      status: "consumed",
      updated_at: DateTime.formatIso(yield* DateTime.now),
      payload_json: "{}",
    })}`;
    yield* sql`UPDATE orchestration_v2_projection_threads SET payload_json = ''
      WHERE thread_id = ${forkId}`;

    yield* cold.archive(otherId, Effect.void);
    yield* cold.archive(sourceId, Effect.void);
    assert.equal(yield* manifestStatus(otherId), "cold");
    assert.equal(yield* manifestStatus(sourceId), "kept-hot");

    yield* markDeleted(childId, "healthy-child", {
      forkedFrom: forkedFrom(forkId, "healthy-child"),
    });
    yield* cold.purge(childId, maintenance.purgeDeletedThread);
    assert.equal(yield* manifestStatus(childId), "purged");
    assert.equal(
      (yield* projections.getThread(childId)).title,
      ProjectionMaintenance.DELETED_THREAD_TITLE,
    );

    yield* sql`UPDATE orchestration_v2_projection_threads SET deleted_at = updated_at
      WHERE thread_id = ${forkId}`;
    yield* markDeleted(sourceId, "source");
    yield* markDeleted(otherId, "other");
    yield* cold.purge(sourceId);
    yield* cold.purge(otherId);
    assert.equal((yield* hotCounts(sourceId)).messages, 1);
    assert.equal(yield* manifestStatus(otherId), "purged");
  }).pipe(
    Effect.provide(ProjectionMaintenance.layerWithColdStorage.pipe(Layer.provideMerge(TestLayer))),
  ),
);

it.effect("keeps a deleted fork source until its last fork is purged", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const sql = yield* SqlClient.SqlClient;
    const { threadId: sourceId } = yield* seedArchivedThread("purge-source", { archive: false });
    const forkId = ThreadId.make("thread:purge-source-fork");
    yield* createFork(forkId, sourceId, "purge-source-fork");
    yield* markDeleted(sourceId, "purge-source");

    yield* cold.purge(sourceId);
    assert.isNull(yield* manifestStatus(sourceId));
    assert.equal((yield* hotCounts(sourceId)).messages, 1);

    yield* markDeleted(forkId, "purge-source-fork", {
      forkedFrom: forkedFrom(sourceId, "purge-source-fork"),
    });
    yield* cold.purge(forkId);
    const queued = yield* sql`
      SELECT 1 FROM orchestration_v2_effect_outbox
      WHERE thread_id = ${sourceId} AND effect_type = 'thread.storage-purge' AND status = 'pending'
    `;
    assert.lengthOf(queued, 1);

    yield* cold.purge(sourceId);
    assert.equal(yield* manifestStatus(sourceId), "purged");
    assert.equal((yield* hotCounts(sourceId)).messages, 0);
  }).pipe(Effect.provide(TestLayer)),
);

it.effect("purge removes attachment files an interrupted cleanup left behind", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const fs = yield* FileSystem.FileSystem;
    const { threadId, attachmentPath } = yield* seedArchivedThread("leftover");
    yield* cold.archive(threadId, Effect.void);
    yield* fs.writeFileString(attachmentPath, "png");
    yield* markDeleted(threadId, "leftover");

    yield* cold.purge(threadId);

    assert.isFalse(yield* fs.exists(attachmentPath));
  }).pipe(Effect.provide(TestLayer)),
);

it.effect("purges a shared provider session once its last binding is gone", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const sql = yield* SqlClient.SqlClient;
    const first = yield* seedArchivedThread("session-first", { archive: false });
    const second = yield* seedArchivedThread("session-second", { archive: false });
    const now = DateTime.formatIso(yield* DateTime.now);
    yield* sql`
      INSERT INTO orchestration_v2_projection_provider_sessions
        (provider_session_id, thread_id, provider, status, model, updated_at, payload_json)
      VALUES ('session:shared', ${second.threadId}, 'codex', 'stopped', NULL, ${now}, '{}')
    `;
    yield* sql`
      INSERT INTO orchestration_v2_projection_provider_session_bindings
        (provider_session_id, thread_id)
      VALUES ('session:shared', ${first.threadId}), ('session:shared', ${second.threadId})
    `;
    const sessionCount = sql<{ readonly count: number }>`
      SELECT COUNT(*) AS count FROM orchestration_v2_projection_provider_sessions
      WHERE provider_session_id = 'session:shared'
    `.pipe(Effect.map((rows) => rows[0]!.count));

    yield* markDeleted(second.threadId, "session-second");
    yield* cold.purge(second.threadId);
    assert.equal(yield* sessionCount, 1);

    // An earlier purge of the first thread stopped after removing its bindings.
    yield* markDeleted(first.threadId, "session-first");
    yield* sql`
      DELETE FROM orchestration_v2_projection_provider_session_bindings
      WHERE thread_id = ${first.threadId}
    `;
    yield* cold.purge(first.threadId);
    assert.equal(yield* sessionCount, 0);
  }).pipe(Effect.provide(TestLayer)),
);

it.effect.each([
  {
    label: String.raw`Release [v1\.2 \#3](https://example.test/notes)`,
    legacy: null,
    decoded: "Release v1.2 #3",
  },
  {
    label: String.raw`Updated [posts.\$postId\_x.tsx](https://example.test/source)`,
    legacy: String.raw`Updated posts.\$postId_x.tsx`,
    decoded: "Updated posts.$postId_x.tsx",
  },
  {
    label: "Escaped 東京\\_guide &#91;notes&#93;",
    legacy: null,
    decoded: "Escaped 東京_guide [notes]",
  },
  {
    label: "Run `first\n[guide](https://example.test/guide)` again",
    legacy: "Run `first\nguide` again",
    decoded: null,
  },
])(
  "restores legacy tool images and $decoded exactly as migrations 133, 134, 181 and 188 do",
  ({ label, legacy, decoded }) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const cold = yield* ThreadColdStorage.ThreadColdStorage;
      const { threadId } = yield* seedArchivedThread("legacy-content");
      const output = { type: "image", file: { type: "image/png", base64: "a".repeat(4000) } };
      const seedLegacyRows = Effect.gen(function* () {
        yield* sql`
          UPDATE orchestration_v2_projection_turn_items
          SET type = 'dynamic_tool', payload_json = json_set(payload_json,
            '$.type', 'dynamic_tool', '$.toolName', 'Read', '$.input', json_object('file_path', '/tmp/shot.png'),
            '$.output', json(${JSON.stringify(output)}))
          WHERE thread_id = ${threadId}
        `;
        yield* sql`
          UPDATE orchestration_events
          SET payload_json = (
            SELECT payload_json FROM orchestration_v2_projection_turn_items WHERE thread_id = ${threadId}
          )
          WHERE stream_id = ${threadId} AND event_type = 'turn-item.updated'
        `;
        yield* sql`
          UPDATE orchestration_v2_projection_messages
          SET payload_json = json_set(payload_json, '$.text', ${label}), search_text = ${legacy}
          WHERE thread_id = ${threadId}
        `;
      });
      const readRows = sql`
        SELECT json_extract(item.payload_json, '$.output.file') AS file,
               json_extract(event.payload_json, '$.output.file') AS replay_file, message.search_text
        FROM orchestration_v2_projection_turn_items item
        JOIN orchestration_events event ON event.stream_id = item.thread_id AND event.event_type = 'turn-item.updated'
        JOIN orchestration_v2_projection_messages message ON message.thread_id = item.thread_id
        WHERE item.thread_id = ${threadId}
      `;
      yield* seedLegacyRows;
      yield* stripStoredToolOutputImageBytes;
      yield* refreshLinkLabelSearchText;
      yield* refreshEscapeSearchText;
      yield* refreshMultilineInlineCodeSearchText;
      const migrated = yield* readRows;
      const file = JSON.stringify({ type: "image/png", sizeBytes: 3000 });
      assert.deepEqual(migrated, [{ file, replay_file: file, search_text: decoded }]);

      yield* seedLegacyRows;
      yield* cold.archive(threadId, Effect.void);
      assert.equal(yield* manifestStatus(threadId), "cold");
      assert.isEmpty(yield* readRows);
      const chunks = yield* sql<{ kind: string; data: Uint8Array }>`
      SELECT kind, data FROM cold_archive.archive_thread_chunks WHERE thread_id = ${threadId}
        AND kind IN ('table:orchestration_v2_projection_turn_items', 'table:orchestration_events',
                     'table:orchestration_v2_projection_messages')
    `;
      const rows = (table: string) =>
        chunks
          .filter((chunk) => chunk.kind === `table:${table}`)
          .flatMap((chunk) => decodeChunkRows(NodeZlib.gunzipSync(chunk.data).toString("utf8")));
      const item = rows("orchestration_v2_projection_turn_items")[0];
      const event = rows("orchestration_events").find(
        (row) => row.event_type === "turn-item.updated",
      );
      for (const row of [item, event]) {
        assert.deepEqual(
          (JSON.parse(String(row?.payload_json)) as { output: unknown }).output,
          output,
        );
      }
      assert.deepEqual(
        rows("orchestration_v2_projection_messages").map((row) => row.search_text),
        [legacy],
      );

      yield* cold.withHot(threadId, Effect.void);
      assert.deepEqual(yield* readRows, migrated);
    }).pipe(Effect.provide(TestLayer)),
);

it.effect("preserves project folder run evidence across cold moves and restores", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const sql = yield* SqlClient.SqlClient;
    const since = yield* DateTime.now;
    const active = yield* seedArchivedThread("active-folder", { archive: false });
    const { threadId, nodeId } = yield* seedArchivedThread("other-folder");
    const later = DateTime.add(since, { seconds: 1 });
    const first = (yield* projections.getThreadProjection(threadId)).runs[0]!;
    const runId = RunId.make("run:later-folder");
    yield* commit(threadId, "later-folder", [
      {
        id: EventId.make("event:original-folder"),
        type: "checkpoint-scope.created",
        threadId,
        occurredAt: since,
        payload: {
          id: CheckpointScopeId.make("scope:original"),
          threadId,
          runId: first.id,
          nodeId,
          parentScopeId: null,
          providerThreadId: null,
          kind: "root_run",
          ordinalWithinParent: 0,
          advancesAppRunCount: true,
          cwd: "/original",
          createdAt: since,
        },
      },
      {
        id: EventId.make("event:later-folder"),
        type: "run.created",
        threadId,
        runId,
        occurredAt: later,
        payload: {
          ...first,
          id: runId,
          ordinal: 2,
          requestedAt: later,
          startedAt: later,
          completedAt: later,
        },
      },
    ]);
    yield* TestClock.adjust("1 second");
    const shared = (project: string, workspaceRoot: string, start = since) =>
      projections.hasOtherProjectFolderRun({
        threadId: active.threadId,
        projectId: ProjectId.make(project),
        workspaceRoot,
        since: start,
      });
    const check = Effect.gen(function* () {
      assert.isTrue(yield* shared("project:cold", "/current"));
      assert.isTrue(yield* shared("project:other", "/original"));
      assert.isFalse(yield* shared("project:other", "/unrelated"));
      assert.isFalse(yield* shared("project:other", "/original", later));
      assert.isTrue(yield* shared("project:cold", "/current", later));
      assert.isFalse(
        yield* shared("project:cold", "/current", DateTime.add(later, { milliseconds: 1 })),
      );
    });
    yield* check;
    yield* cold.archive(threadId, Effect.void);
    assert.equal(yield* manifestStatus(threadId), "cold");
    yield* check;
    yield* sql`UPDATE thread_archive_manifests SET status = 'moving' WHERE thread_id = ${threadId}`;
    yield* check;
    yield* sql`
      UPDATE thread_archive_manifests SET shell_json = json_remove(shell_json, '$.folderRuns')
      WHERE thread_id = ${threadId}
    `;
    assert.isTrue(yield* shared("project:other", "/original"));
    yield* sql`UPDATE cold_archive.archive_threads SET archive_version = 99 WHERE thread_id = ${threadId}`;
    yield* cold.reconcile;
    assert.isTrue(yield* shared("project:other", "/unrelated"));
    yield* sql`UPDATE cold_archive.archive_threads SET archive_version = 1 WHERE thread_id = ${threadId}`;
    yield* cold.reconcile;
    yield* check;
    assert.equal(yield* manifestStatus(threadId), "moving");
    yield* sql`UPDATE thread_archive_manifests SET shell_json = '' WHERE thread_id = ${threadId}`;
    assert.isTrue(yield* shared("project:other", "/original"));
    assert.isFalse(
      yield* shared("project:cold", "/current", DateTime.add(later, { milliseconds: 1 })),
    );
    yield* cold.withHot(threadId, Effect.void);
    yield* check;
  }).pipe(Effect.provide(TestLayer)),
);

it.effect("counts a cold conversation in Wrapped and in the thread list's status filter", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2026-12-01T12:00:00.000Z"));
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const wrapped = yield* WrappedService.WrappedService;
    const { threadId } = yield* seedArchivedThread("cold-totals", { runStatus: "failed" });
    const hot = yield* seedArchivedThread("hot-totals", { archive: false });
    const failed = Effect.map(
      projections.listActiveThreads(undefined, false, undefined, true, ["failed"]),
      (threads) => threads.map(({ id, knownStatus }) => ({ id, knownStatus })),
    );
    const listed = yield* failed;
    assert.deepEqual(
      listed.map(({ id }) => id),
      [threadId],
    );
    const history = yield* wrapped.read();
    assert.sameMembers([...history.threads], [threadId, hot.threadId]);
    assert.lengthOf(history.prompts, 2);

    yield* cold.archive(threadId, Effect.void);
    assert.equal(yield* manifestStatus(threadId), "cold");

    assert.deepEqual(yield* failed, [{ id: threadId, knownStatus: "failed" }]);
    assert.isEmpty(
      yield* projections.listActiveThreads(undefined, false, undefined, true, ["idle"]),
    );
    const archived = yield* wrapped.read();
    assert.sameMembers([...archived.threads], [threadId, hot.threadId]);
    assert.deepEqual(
      archived.prompts.map(({ at, m }) => [at, m === undefined ? null : archived.models[m]]),
      history.prompts.map(({ at, m }) => [at, m === undefined ? null : history.models[m]]),
    );
    assert.equal(yield* manifestStatus(threadId), "cold");
  }).pipe(
    Effect.provide(
      WrappedService.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(
              ProviderRegistry.ProviderRegistry,
              ProviderRegistry.ProviderRegistry.of({
                getProviders: Effect.succeed([]),
              } as unknown as ProviderRegistry.ProviderRegistry["Service"]),
            ),
            Layer.succeed(
              UsageService.UsageService,
              UsageService.UsageService.of({
                readRates: Effect.succeed(null),
              } as unknown as UsageService.UsageService["Service"]),
            ),
            ServerSettings.layerTest(),
          ),
        ),
        Layer.provideMerge(TestLayer),
      ),
    ),
  ),
);

it.effect("prices a cold Codex conversation at the tier it ran on", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const history = yield* CodexUsageHistory.CodexUsageHistory;
    const sql = yield* SqlClient.SqlClient;
    const { threadId } = yield* seedArchivedThread("cold-tier", { archive: false });
    yield* sql`INSERT INTO orchestration_v2_projection_run_attempts ${sql.insert({
      attempt_id: "attempt",
      thread_id: threadId,
      run_id: "run",
      attempt_ordinal: 1,
      root_node_id: "node",
      provider: "codex",
      provider_thread_id: "provider-thread",
      provider_turn_id: "turn",
      status: "completed",
      payload_json: '{"nativeThreadId":"session"}',
    })}`;
    yield* sql`INSERT INTO orchestration_v2_projection_provider_turns ${sql.insert({
      provider_turn_id: "turn",
      thread_id: threadId,
      provider_thread_id: "provider-thread",
      node_id: "node",
      run_attempt_id: "attempt",
      ordinal: 1,
      status: "completed",
      payload_json: '{"nativeTurnRef":{"driver":"codex","nativeId":"native-turn"}}',
    })}`;
    yield* sql`INSERT INTO orchestration_events ${sql.insert({
      event_id: "running",
      aggregate_kind: "thread",
      stream_id: threadId,
      stream_version: 100,
      event_type: "run.updated",
      occurred_at: "2026-12-01T12:00:00.000Z",
      actor_kind: "system",
      metadata_json: "{}",
      application_event_version: 2,
      payload_json:
        '{"id":"run","activeAttemptId":"attempt","status":"running","modelSelection":{"instanceId":"codex","model":"gpt-5.4","options":[{"id":"serviceTier","value":"priority"}]}}',
    })}`;
    const request = { sessionId: "session", nativeTurnId: "native-turn", model: "gpt-5.4" };
    assert.equal((yield* history.resolve([request])).get(request), "fast");

    const now = yield* DateTime.now;
    yield* commit(threadId, "cold-tier:archive", [
      {
        id: EventId.make("event:cold-tier:archived"),
        type: "thread.archived",
        threadId,
        occurredAt: now,
        payload: threadPayload(threadId, now, { archivedAt: now }),
      },
    ]);
    yield* cold.archive(threadId, Effect.void);
    assert.equal(yield* manifestStatus(threadId), "cold");
    assert.equal((yield* history.resolve([request])).get(request), "fast");
    assert.equal(yield* manifestStatus(threadId), "cold");
  }).pipe(Effect.provide(CodexUsageHistory.layer.pipe(Layer.provideMerge(TestLayer)))),
);

it.effect("restores bundles across column changes and retired V1 projections", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const sql = yield* SqlClient.SqlClient;
    const { threadId } = yield* seedArchivedThread("compat");
    const quote = serializeAssistantCitation({
      version: 1,
      environmentId: EnvironmentId.make("environment:cold"),
      threadId,
      messageId: MessageId.make("quoted-answer"),
      text: "élan silver bird 東京",
      start: 0,
      end: 19,
      prefix: "",
      suffix: "",
    });
    // Migration 149 cannot backfill a widget call while its item is cold.
    yield* sql`
      UPDATE orchestration_v2_projection_turn_items
      SET type = 'dynamic_tool', inline_work_output = 0,
          payload_json = json_set(payload_json, '$.type', 'dynamic_tool', '$.toolName', 'mcp__t3__t3_widget_set')
      WHERE thread_id = ${threadId}
    `;
    yield* cold.archive(threadId, Effect.void);
    // A later migration added a column and dropped one the bundle still holds.
    yield* sql`
      ALTER TABLE orchestration_v2_projection_messages
      ADD COLUMN cold_test TEXT NOT NULL DEFAULT 'defaulted'
    `;
    const chunks = yield* sql<{ readonly chunk_index: number; readonly data: Uint8Array }>`
      SELECT chunk_index, data FROM cold_archive.archive_thread_chunks
      WHERE thread_id = ${threadId} AND kind = 'table:orchestration_v2_projection_messages'
    `;
    for (const chunk of chunks) {
      const rows = decodeChunkRows(NodeZlib.gunzipSync(chunk.data).toString("utf8"));
      const data = NodeZlib.gzipSync(
        encodeChunkRows(
          rows.map(({ search_text: _searchText, cjk_bigrams: _pairs, ...row }) => ({
            ...row,
            removed_column: "gone",
            payload_json: JSON.stringify({
              ...(JSON.parse(String(row.payload_json)) as Record<string, unknown>),
              text: quote,
            }),
          })),
        ),
      );
      yield* sql`
        UPDATE cold_archive.archive_thread_chunks SET data = ${new Uint8Array(data)}
        WHERE thread_id = ${threadId} AND chunk_index = ${chunk.chunk_index}
      `;
    }

    // Older bundles predate migration 063, which drops these unread projections.
    for (const table of [
      "projection_thread_activities",
      "projection_turns",
      "projection_thread_proposed_plans",
      "projection_pending_approvals",
    ]) {
      const data = new Uint8Array(
        NodeZlib.gzipSync(encodeChunkRows([{ thread_id: threadId, obsolete: "row" }])),
      );
      yield* sql`
        INSERT INTO cold_archive.archive_thread_chunks (thread_id, chunk_index, kind, row_count, data)
        SELECT ${threadId}, COALESCE(MAX(chunk_index), -1) + 1, ${`table:${table}`}, 1, ${data}
        FROM cold_archive.archive_thread_chunks WHERE thread_id = ${threadId}
      `;
    }

    yield* cold.withHot(threadId, Effect.void);

    assert.equal(yield* manifestStatus(threadId), "restored");
    assert.deepEqual(
      yield* sql`SELECT inline_work_output FROM orchestration_v2_projection_turn_items WHERE thread_id = ${threadId}`,
      [{ inline_work_output: 1 }],
    );
    const restored = yield* sql<{ readonly cold_test: string }>`
      SELECT cold_test FROM orchestration_v2_projection_messages WHERE thread_id = ${threadId}
    `;
    assert.deepEqual(
      restored.map((row) => row.cold_test),
      ["defaulted"],
    );
    const searchText = yield* sql<{ readonly search_text: string | null }>`
      SELECT search_text FROM orchestration_v2_projection_messages WHERE thread_id = ${threadId}
    `;
    assert.equal(searchText[0]?.search_text, "élan silver bird 東京");
    const matches = sql`
      SELECT messages.message_id FROM orchestration_v2_message_search AS search
      JOIN orchestration_v2_projection_messages AS messages ON messages.rowid = search.rowid
      WHERE orchestration_v2_message_search MATCH '"élan silver bird"'
        AND messages.thread_id = ${threadId}
    `;
    const cjkMatches = sql`
      SELECT messages.message_id FROM orchestration_v2_message_cjk_search AS search
      JOIN orchestration_v2_projection_messages AS messages ON messages.rowid = search.rowid
      WHERE orchestration_v2_message_cjk_search MATCH '東京'
        AND messages.thread_id = ${threadId}
    `;
    assert.lengthOf(yield* matches, 0);
    assert.lengthOf(yield* cjkMatches, 0);
    const now = yield* DateTime.now;
    yield* commit(threadId, "compat:unarchive", [
      {
        id: EventId.make("event:compat:unarchive"),
        type: "thread.unarchived",
        threadId,
        occurredAt: now,
        payload: threadPayload(threadId, now),
      },
    ]);
    assert.lengthOf(yield* matches, 1);
    assert.lengthOf(yield* cjkMatches, 1);
  }).pipe(Effect.provide(TestLayer)),
);

it.effect.each([
  { table: "unknown_projection", data: new Uint8Array(NodeZlib.gzipSync("[]")) },
  { table: "projection_thread_activities", data: new Uint8Array([1, 2, 3]) },
])("rejects unknown tables and corrupt obsolete chunks: $table", ({ table, data }) =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const sql = yield* SqlClient.SqlClient;
    const { threadId } = yield* seedArchivedThread("invalid-chunk");
    yield* cold.archive(threadId, Effect.void);
    yield* sql`
      INSERT INTO cold_archive.archive_thread_chunks (thread_id, chunk_index, kind, row_count, data)
      SELECT ${threadId}, COALESCE(MAX(chunk_index), -1) + 1, ${`table:${table}`}, 1, ${data}
      FROM cold_archive.archive_thread_chunks WHERE thread_id = ${threadId}
    `;

    const error = yield* Effect.flip(cold.withHot(threadId, Effect.void));

    assert.equal(error._tag, "ThreadColdStorageError");
    assert.equal(yield* manifestStatus(threadId), "moving");
    const bundle = yield* sql`
      SELECT 1 FROM cold_archive.archive_threads WHERE thread_id = ${threadId}
    `;
    assert.lengthOf(bundle, 1);
  }).pipe(Effect.provide(TestLayer)),
);

it.effect("moves an archived fork source cold once its last fork is purged", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const sql = yield* SqlClient.SqlClient;
    const { threadId: sourceId } = yield* seedArchivedThread("kept-source");
    const forkId = ThreadId.make("thread:kept-source-fork");
    yield* createFork(forkId, sourceId, "kept-source-fork");
    yield* cold.archive(sourceId, Effect.void);
    assert.equal(yield* manifestStatus(sourceId), "kept-hot");

    yield* markDeleted(forkId, "kept-source-fork", {
      forkedFrom: forkedFrom(sourceId, "kept-source-fork"),
    });
    yield* cold.purge(forkId);
    const queued = yield* sql`
      SELECT 1 FROM orchestration_v2_effect_outbox
      WHERE thread_id = ${sourceId} AND effect_type = 'thread.cold-archive' AND status = 'pending'
    `;
    assert.lengthOf(queued, 1);

    yield* cold.archive(sourceId, Effect.void);
    assert.equal(yield* manifestStatus(sourceId), "cold");
  }).pipe(Effect.provide(TestLayer)),
);

it.effect("defers a purge while a read or command holds the thread", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const sql = yield* SqlClient.SqlClient;
    const { threadId } = yield* seedArchivedThread("purge-lease", { archive: false });
    const holding = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const lease = yield* cold
      .withHot(
        threadId,
        Deferred.succeed(holding, undefined).pipe(Effect.andThen(Deferred.await(release))),
      )
      .pipe(Effect.forkChild);
    yield* Deferred.await(holding);
    yield* markDeleted(threadId, "purge-lease");

    yield* cold.purge(threadId);

    assert.isNull(yield* manifestStatus(threadId));
    assert.equal((yield* hotCounts(threadId)).messages, 1);
    const retry = yield* sql`
      SELECT 1 FROM orchestration_v2_effect_outbox
      WHERE thread_id = ${threadId} AND effect_type = 'thread.storage-purge'
        AND status = 'pending' AND effect_id LIKE '%:busy:%'
    `;
    assert.lengthOf(retry, 1);
    yield* Deferred.succeed(release, undefined);
    yield* Fiber.join(lease);

    yield* cold.purge(threadId);
    assert.equal(yield* manifestStatus(threadId), "purged");
  }).pipe(Effect.provide(TestLayer)),
);

it.effect("an interrupted restore is finished as a move", () =>
  Effect.gen(function* () {
    const cold = yield* ThreadColdStorage.ThreadColdStorage;
    const sql = yield* SqlClient.SqlClient;
    const fs = yield* FileSystem.FileSystem;
    const { threadId, attachmentPath } = yield* seedArchivedThread("interrupted-restore");
    yield* cold.archive(threadId, Effect.void);
    // A row chunk that cannot be decoded stops the restore after its files.
    yield* sql`
      UPDATE cold_archive.archive_thread_chunks SET data = ${new Uint8Array([1, 2, 3])}
      WHERE thread_id = ${threadId} AND kind = 'table:orchestration_v2_projection_messages'
    `;

    yield* Effect.flip(cold.withHot(threadId, Effect.void));

    assert.equal(yield* manifestStatus(threadId), "moving");
    assert.isTrue(yield* fs.exists(attachmentPath));
    yield* cold.reconcile;
    const queued = yield* sql`
      SELECT 1 FROM orchestration_v2_effect_outbox
      WHERE thread_id = ${threadId} AND effect_type = 'thread.cold-archive' AND status = 'pending'
    `;
    assert.lengthOf(queued, 1);

    yield* cold.archive(threadId, Effect.void);
    assert.equal(yield* manifestStatus(threadId), "cold");
    assert.isFalse(yield* fs.exists(attachmentPath));
  }).pipe(Effect.provide(TestLayer)),
);
