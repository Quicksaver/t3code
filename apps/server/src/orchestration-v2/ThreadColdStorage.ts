/**
 * Archived payload rows and files live in gzip bundles; shells and lifecycle events stay hot.
 * Reads and commands lease hot rows. Moves wait for leases and share the thread command lock.
 * Purge retains deleted shells and lifecycle events for cleanup and replay.
 */
import { CommandId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  OrchestrationV2ThreadShellJson,
  type OrchestrationV2TurnItem,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import * as NodeUtil from "node:util";
import * as NodeZlib from "node:zlib";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { attachmentStoragePaths } from "../attachmentPaths.ts";
import {
  attachmentFileNameCandidates,
  resolveAttachmentPathById,
  toSafeThreadAttachmentSegment,
} from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import { makeIncrementalVacuum } from "../persistence/incrementalVacuum.ts";
import { WAL_SIZE_LIMIT_BYTES } from "../persistence/Sqlite.ts";
import { forkParked } from "../serverActivation.ts";
import * as ProviderEventLoggers from "@t3tools/provider-core/server/ProviderEventLoggers";
import { providerThreadLogPath } from "../provider/EventNdjsonLogger.ts";
import * as EffectOutbox from "./EffectOutbox.ts";
import type { ProjectionMaintenanceV2Shape } from "./ProjectionMaintenance.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import { stripUnservedToolOutputImageBytes } from "./toolOutputImageBytes.ts";
import { cjkSearchPairs, readableSearchText } from "./messageSearchIndex.ts";
import {
  LEGACY_V1_THREAD_TABLES,
  OBSOLETE_V1_ARCHIVE_TABLES,
} from "./legacy/LegacyV1ThreadTables.ts";
import { ThreadCommandExecutor } from "./ThreadCommandExecutor.ts";

const gzipAsync = NodeUtil.promisify(NodeZlib.gzip);
const gunzipAsync = NodeUtil.promisify(NodeZlib.gunzip);
const decodeMessageText = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ text: Schema.optionalKey(Schema.Unknown) })),
);

const ARCHIVE_SCHEMA = "cold_archive";
const ARCHIVE_VERSION = 1;
const ROW_CHUNK_SIZE = 250;
const RESTORE_CHUNK_PAGE_SIZE = 32;
const BINARY_VALUE_KEY = "__t3_archive_binary_base64";
/** A restored archived thread stays hot this long before it moves back to cold storage. */
export const RECOLD_DELAY_MS = 2 * 60 * 1000;
const PURGE_DEPENDENCY_RETRY_MS = 6 * 60 * 60 * 1000;
/** Rows deleted per commit while a thread leaves hot storage. */
const DELETE_CHUNK_ROWS = 500;
/** Stored rows, as JSON, that one cold read hands to SQLite. A larger thread goes alone. */
const COLD_READ_CHARS = 8 * 1024 * 1024;
const COLD_READ_THREADS = 100;
/** Compressed bundle bytes written per commit. */
const BUNDLE_COMMIT_BYTES = 2 * 1024 * 1024;

// Lets timers and I/O run between bounded steps of lifecycle work. Effect's own
// yield can stay on the same macrotask, which would still stall the event loop.
const yieldToEventLoop = Effect.promise(
  () => new Promise<void>((resolve) => setImmediate(resolve)),
);

const UnknownFromJsonString = Schema.fromJsonString(Schema.Unknown);
const encodeUnknownJsonString = Schema.encodeUnknownEffect(UnknownFromJsonString);
const decodeUnknownJsonString = Schema.decodeUnknownEffect(UnknownFromJsonString);
const encodeShell = Schema.encodeEffect(Schema.fromJsonString(OrchestrationV2ThreadShellJson));

export class ThreadColdStorageError extends Schema.TaggedError<ThreadColdStorageError>()(
  "ThreadColdStorageError",
  {
    operation: Schema.Literals(["archive", "restore", "read", "schedule", "purge", "reconcile"]),
    threadId: Schema.optional(ThreadId),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    const context = this.threadId === undefined ? "" : ` for '${this.threadId}'`;
    return `Cold thread storage failed during ${this.operation}${context}.`;
  }
}

/** Stored rows of some cold threads, for a query over the tables that hold them while hot. */
export interface ColdRows {
  readonly threadIds: ReadonlyArray<string>;
  /** A WITH clause under which the requested table names read these threads' stored rows. */
  readonly shadow: Statement.Fragment;
}

export interface ReadColdOptions {
  /** Limits the read to the cold ones of these threads. */
  readonly among?: ReadonlyArray<string>;
  /** Picks rows of a table chunk by chunk, so the rest of a large table is never held whole. */
  readonly keep?: Readonly<Record<string, (row: Readonly<Record<string, unknown>>) => boolean>>;
  /** Adds threads that are changing storage. Their rows can still be hot as well. */
  readonly includeMoving?: boolean;
}

export interface ThreadColdStorageShape {
  /**
   * Runs `use` against the thread's hot rows, restoring a cold thread first.
   * No cold move starts while `use` runs. A plain restore queues the move back
   * to cold storage; `unarchive` cancels it instead.
   */
  readonly withHot: <A, E, R>(
    threadId: ThreadId,
    use: Effect.Effect<A, E, R>,
    options?: { readonly unarchive?: boolean },
  ) => Effect.Effect<A, E | ThreadColdStorageError, R>;
  /** Lease only rows already hot. Maintenance skips transitions without waking an archive. */
  readonly tryLeaseHot: (threadId: string) => Effect.Effect<boolean, never, Scope.Scope>;
  /**
   * Runs `read` over every cold thread's rows of `tables`, some threads at a time, without
   * restoring any. A bundle that cannot be read is left out. Totals over all threads need this:
   * hot tables no longer hold these rows.
   */
  readonly readCold: <A, E, R>(
    tables: ReadonlyArray<string>,
    read: (rows: ColdRows) => Effect.Effect<A, E, R>,
    options?: ReadColdOptions,
  ) => Effect.Effect<ReadonlyArray<A>, E | ThreadColdStorageError, R>;
  /** Restores the cold thread that holds an attachment whose file is not on disk. */
  readonly ensureAttachmentHot: (
    attachmentId: string,
  ) => Effect.Effect<void, ThreadColdStorageError>;
  /**
   * Queues a `thread.cold-archive` effect now: it moves a still-archived thread
   * back to cold storage, or drops the bundle of an unarchived one.
   */
  readonly scheduleArchive: (threadId: ThreadId) => Effect.Effect<void, ThreadColdStorageError>;
  /** Runs the `thread.cold-archive` effect. `prepare` runs before rows move. */
  readonly archive: <E>(
    threadId: ThreadId,
    prepare: Effect.Effect<unknown, E>,
  ) => Effect.Effect<void, ThreadColdStorageError>;
  /** Runs the `thread.storage-purge` effect for a deleted thread. */
  readonly purge: (
    threadId: ThreadId,
    purgeContent?: ProjectionMaintenanceV2Shape["purgeDeletedThread"],
  ) => Effect.Effect<void, ThreadColdStorageError>;
  /** Signal after the durable lifecycle row settles, without blocking its thread. */
  readonly requestCompaction: Effect.Effect<void>;
  readonly awaitCompaction: Effect.Effect<void>;
  /** Startup discovery of archived and deleted threads that still need lifecycle work. */
  readonly reconcile: Effect.Effect<void, ThreadColdStorageError>;
}

/** Defaults to no cold storage so isolated harnesses keep every row hot. */
export class ThreadColdStorage extends Context.Reference<ThreadColdStorageShape>(
  "t3/orchestration-v2/ThreadColdStorage",
  {
    defaultValue: () => ({
      withHot: (_threadId, use) => use,
      tryLeaseHot: () => Effect.succeed(true),
      readCold: () => Effect.succeed([]),
      ensureAttachmentHot: () => Effect.void,
      scheduleArchive: () => Effect.void,
      archive: () => Effect.void,
      purge: (threadId, purgeContent) =>
        purgeContent?.(threadId).pipe(
          Effect.asVoid,
          Effect.mapError(
            (cause) => new ThreadColdStorageError({ operation: "purge", threadId, cause }),
          ),
        ) ?? Effect.void,
      requestCompaction: Effect.void,
      awaitCompaction: Effect.void,
      reconcile: Effect.void,
    }),
  },
) {}

type SqlRow = Record<string, unknown>;

interface ThreadTable {
  readonly table: string;
  /** Selects one thread's rows. Every `?` binds the thread id. */
  readonly predicate: string;
}

// StorageCleanup owns deletion of these rows once it has removed the scope's Git refs.
const CHECKPOINT_TABLES = [
  "orchestration_v2_projection_checkpoint_scopes",
  "orchestration_v2_projection_checkpoints",
];

// Child projections, in insert order. Shell rows, provider sessions, subagent
// links and context transfers stay hot: they are small and other threads read them.
const PROJECTION_TABLES: ReadonlyArray<ThreadTable> = [
  "orchestration_v2_projection_runs",
  "orchestration_v2_projection_run_attempts",
  "orchestration_v2_projection_nodes",
  "orchestration_v2_projection_provider_turns",
  "orchestration_v2_projection_runtime_requests",
  "orchestration_v2_projection_messages",
  "orchestration_v2_projection_plans",
  "orchestration_v2_projection_turn_items",
  "orchestration_v2_turn_item_positions",
  ...CHECKPOINT_TABLES,
  "orchestration_v2_projection_context_handoffs",
].map((table) => ({ table, predicate: "thread_id = ?" }));

// The `thread.*` lifecycle events stay hot so shell replay and afterSequence resumes still see the thread.
// The newest event of the stream also stays hot so later events keep a unique stream_version.
const EVENTS_TABLE: ThreadTable = {
  table: "orchestration_events",
  predicate: `aggregate_kind = 'thread' AND stream_id = ?
    AND NOT (application_event_version = 2 AND event_type LIKE 'thread.%')
    AND sequence < (
      SELECT MAX(sequence) FROM orchestration_events
      WHERE aggregate_kind = 'thread' AND stream_id = ?
    )`,
};

// Removed on permanent deletion in addition to the cold tables. Provider
// sessions can be shared, so purge removes them once their last binding is gone.
const PURGE_ONLY_TABLES: ReadonlyArray<ThreadTable> = [
  { table: "orchestration_v2_projection_provider_threads", predicate: "thread_id = ?" },
  { table: "orchestration_v2_projection_provider_session_bindings", predicate: "thread_id = ?" },
  { table: "orchestration_v2_projection_subagents", predicate: "thread_id = ?" },
  { table: "orchestration_v2_thread_launch_workflows", predicate: "thread_id = ?" },
  { table: "provider_session_runtime", predicate: "thread_id = ?" },
  { table: "mcp_app_model_context", predicate: "thread_id = ?" },
];

const bindCount = (predicate: string) => predicate.split("?").length - 1;
const bindThread = (table: ThreadTable, threadId: string) =>
  Array.from({ length: bindCount(table.predicate) }, () => threadId);

class ArchiveCodecError extends Schema.TaggedError<ArchiveCodecError>()("ArchiveCodecError", {
  operation: Schema.Literals(["encode", "decode", "compress", "decompress"]),
  cause: Schema.Defect(),
}) {}

class ArchiveContentError extends Schema.TaggedError<ArchiveContentError>()("ArchiveContentError", {
  detail: Schema.String,
}) {}

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

function isSafeAttachmentEntry(entry: string): boolean {
  return (
    entry.length > 0 &&
    entry !== "." &&
    entry !== ".." &&
    !entry.includes("/") &&
    !entry.includes("\\") &&
    !entry.includes("\0")
  );
}

function attachmentRemovalEntries(entries: Iterable<string>): ReadonlySet<string> {
  const removals = new Set<string>();
  for (const entry of entries) {
    // Primary names have one extension. A stored sidecar can outlive its primary.
    if (entry.indexOf(".") !== entry.lastIndexOf(".")) {
      removals.add(entry);
      continue;
    }
    for (const path of attachmentStoragePaths(entry)) removals.add(path);
  }
  return removals;
}

const encodeRows = (rows: ReadonlyArray<SqlRow>) =>
  encodeUnknownJsonString(
    rows.map((row) =>
      Object.fromEntries(
        Object.entries(row).map(([column, value]) => [
          column,
          value instanceof Uint8Array
            ? { [BINARY_VALUE_KEY]: Buffer.from(value).toString("base64") }
            : value,
        ]),
      ),
    ),
  ).pipe(
    Effect.map((encoded) => new Uint8Array(Buffer.from(encoded, "utf8"))),
    Effect.mapError((cause) => new ArchiveCodecError({ operation: "encode", cause })),
  );

const parseRows = (json: string) =>
  decodeUnknownJsonString(json).pipe(
    Effect.mapError((cause) => new ArchiveCodecError({ operation: "decode", cause })),
    Effect.flatMap((decoded) =>
      Effect.try({
        try: () => {
          if (!Array.isArray(decoded)) throw new TypeError("Archived rows must be an array");
          for (const row of decoded) {
            if (row === null || typeof row !== "object" || Array.isArray(row)) {
              throw new TypeError("Archived row must be an object");
            }
          }
          return decoded as ReadonlyArray<SqlRow>;
        },
        catch: (cause) => new ArchiveCodecError({ operation: "decode", cause }),
      }),
    ),
  );

const decodeRows = (data: Uint8Array) =>
  parseRows(Buffer.from(data).toString("utf8")).pipe(
    Effect.map((rows) =>
      rows.map((row): SqlRow =>
        Object.fromEntries(
          Object.entries(row).map(([column, value]) => {
            const binary =
              value !== null && typeof value === "object" && !Array.isArray(value)
                ? (value as Record<string, unknown>)[BINARY_VALUE_KEY]
                : undefined;
            return typeof binary === "string"
              ? [column, new Uint8Array(Buffer.from(binary, "base64"))]
              : [column, value];
          }),
        ),
      ),
    ),
  );

const compress = (data: Uint8Array) =>
  Effect.tryPromise({
    try: () => gzipAsync(data),
    catch: (cause) => new ArchiveCodecError({ operation: "compress", cause }),
  }).pipe(Effect.map((value) => new Uint8Array(value)));

const decompress = (data: Uint8Array) =>
  Effect.tryPromise({
    try: () => gunzipAsync(data),
    catch: (cause) => new ArchiveCodecError({ operation: "decompress", cause }),
  }).pipe(Effect.map((value) => new Uint8Array(value)));

interface ManifestRow {
  readonly status: "moving" | "cold" | "restored" | "kept-hot" | "purged";
  readonly archived_at: string | null;
  readonly restore_generation: number;
  readonly legacy_shell: number;
}

interface ThreadRow {
  readonly archived_at: string | null;
  readonly deleted_at: string | null;
  readonly parent_thread_id: string | null;
  readonly relationship_to_parent: string | null;
  readonly forked_from_thread_id: string | null;
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const threadLocks = yield* ThreadCommandExecutor;
  const outbox = yield* EffectOutbox.EffectOutboxV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const providerLoggers = yield* ProviderEventLoggers.ProviderEventLoggers;

  yield* fs.makeDirectory(path.dirname(config.archiveDbPath), { recursive: true });
  // A literal name, so a replacement writer worker can attach the archive again.
  yield* sql.unsafe(
    `ATTACH DATABASE '${config.archiveDbPath.replaceAll("'", "''")}' AS ${ARCHIVE_SCHEMA}`,
  );
  // Enabling WAL first initializes page one without incremental vacuum's pointer maps.
  const archiveTables = yield* sql.unsafe(
    `SELECT 1 FROM ${ARCHIVE_SCHEMA}.sqlite_schema WHERE type = 'table' LIMIT 1`,
  );
  if (archiveTables.length === 0) {
    yield* sql.unsafe(`PRAGMA ${ARCHIVE_SCHEMA}.auto_vacuum = INCREMENTAL`);
  }
  yield* sql.unsafe(`PRAGMA ${ARCHIVE_SCHEMA}.journal_mode = WAL`);
  yield* sql.unsafe(`PRAGMA ${ARCHIVE_SCHEMA}.journal_size_limit = ${WAL_SIZE_LIMIT_BYTES}`);
  yield* sql.unsafe(`
    CREATE TABLE IF NOT EXISTS ${ARCHIVE_SCHEMA}.archive_threads (
      thread_id TEXT PRIMARY KEY,
      archive_version INTEGER NOT NULL,
      archived_at TEXT,
      original_bytes INTEGER NOT NULL,
      compressed_bytes INTEGER NOT NULL,
      created_at TEXT NOT NULL
    )
  `);
  yield* sql.unsafe(`
    CREATE TABLE IF NOT EXISTS ${ARCHIVE_SCHEMA}.archive_thread_chunks (
      thread_id TEXT NOT NULL,
      chunk_index INTEGER NOT NULL,
      kind TEXT NOT NULL,
      row_count INTEGER NOT NULL,
      data BLOB NOT NULL,
      PRIMARY KEY (thread_id, chunk_index)
    )
  `);
  // Asset requests find a cold attachment by its file name.
  yield* sql.unsafe(`
    CREATE INDEX IF NOT EXISTS ${ARCHIVE_SCHEMA}.archive_thread_chunks_kind
    ON archive_thread_chunks(kind)
  `);

  // Only incremental auto-vacuum databases can return free pages in short steps.
  // Others keep reusing their free pages; they never get a blocking full VACUUM.
  const makeReclaimer = Effect.fn("ThreadColdStorage.makeReclaimer")(function* (
    schema: "main" | typeof ARCHIVE_SCHEMA,
    dbPath: string,
  ) {
    const mode = yield* sql.unsafe<{ readonly auto_vacuum: number }>(
      `PRAGMA ${schema}.auto_vacuum`,
    );
    if (mode[0]?.auto_vacuum !== 2) {
      return Effect.succeed({ bounded: false, reclaimed: 0, walPaused: false });
    }
    return yield* makeIncrementalVacuum({
      schema,
      dbPath,
      plan: sql
        .unsafe<{ readonly freelist_count: number }>(`PRAGMA ${schema}.freelist_count`)
        .pipe(Effect.map((rows) => ({ pages: rows[0]?.freelist_count ?? 0, bounded: false }))),
    });
  });
  const reclaimArchive = yield* makeReclaimer(ARCHIVE_SCHEMA, config.archiveDbPath);
  const reclaimMain = yield* makeReclaimer("main", config.dbPath);

  // Tables added by later migrations may be absent from older test schemas.
  const existingTables = new Set(
    (
      (yield* sql.unsafe(
        `SELECT name FROM main.sqlite_master WHERE type = 'table'`,
      )) as ReadonlyArray<SqlRow>
    ).map((row) => String(row.name)),
  );
  const coldTables = [...PROJECTION_TABLES, EVENTS_TABLE, ...LEGACY_V1_THREAD_TABLES].filter(
    (entry) => existingTables.has(entry.table),
  );
  const coldTableNames = new Set(coldTables.map((entry) => entry.table));
  const purgeTables = [...coldTables, ...PURGE_ONLY_TABLES].filter(
    (entry) => existingTables.has(entry.table) && !CHECKPOINT_TABLES.includes(entry.table),
  );
  // Projection maintenance rewrites a borrowing V2 head before deleting its anchor.
  const purgeTablesWithoutV2Events = purgeTables.map((entry) =>
    entry === EVENTS_TABLE
      ? { ...entry, predicate: `application_event_version <> 2 AND (${entry.predicate})` }
      : entry,
  );

  // Reads check this before touching the database; only this service changes cold state.
  const coldThreadIds = new Set(
    (
      (yield* sql.unsafe(
        `SELECT thread_id FROM thread_archive_manifests WHERE ${ProjectionStore.COLD_MANIFEST_SQL}`,
      )) as ReadonlyArray<SqlRow>
    ).map((row) => String(row.thread_id)),
  );
  // Leases of reads and commands running against a thread's hot rows, and the
  // threads whose cold move is under way. Both change in synchronous steps, so
  // a lease and a move never both start on the same thread.
  const hotLeases = new Map<string, number>();
  const archiving = new Set<string>();
  const releaseLease = (threadId: string) =>
    Effect.sync(() => {
      const remaining = (hotLeases.get(threadId) ?? 1) - 1;
      if (remaining > 0) hotLeases.set(threadId, remaining);
      else hotLeases.delete(threadId);
    });
  const takeLease = (threadId: string) =>
    Effect.sync(() => {
      hotLeases.set(threadId, (hotLeases.get(threadId) ?? 0) + 1);
    });
  // Takes a lease without the thread lock when no cold state or move is involved.
  const takeHotLease = (threadId: string) =>
    Effect.sync(() => {
      if (coldThreadIds.has(threadId) || archiving.has(threadId)) return false;
      hotLeases.set(threadId, (hotLeases.get(threadId) ?? 0) + 1);
      return true;
    });
  // Starts a cold move unless a lease is held.
  const startMove = (threadId: string) =>
    Effect.sync(() => {
      if ((hotLeases.get(threadId) ?? 0) > 0) return false;
      archiving.add(threadId);
      return true;
    });

  const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  const legacyShell = sql`
    CASE WHEN json_valid(shell_json) THEN
      json_type(shell_json, '$.latestRunSilent') IS NOT NULL OR COALESCE(
        json_extract(shell_json, '$.pendingRuntimeRequest.id') GLOB 'turn-item:link-request:*'
        AND json_type(shell_json, '$.linkRequestChecksLaterRuns') IS NULL,
        0
      )
    ELSE 0 END
  `;

  const readManifest = (threadId: string) =>
    sql<ManifestRow>`
      SELECT status, archived_at, restore_generation,
        ${legacyShell} AS legacy_shell
      FROM thread_archive_manifests WHERE thread_id = ${threadId}
    `.pipe(Effect.map((rows) => Option.fromNullishOr(rows[0])));

  const readThread = (threadId: string) =>
    sql<ThreadRow>`
      SELECT
        archived_at,
        deleted_at,
        json_extract(payload_json, '$.lineage.parentThreadId') AS parent_thread_id,
        json_extract(payload_json, '$.lineage.relationshipToParent') AS relationship_to_parent,
        json_extract(payload_json, '$.forkedFrom.threadId') AS forked_from_thread_id
      FROM orchestration_v2_projection_threads WHERE thread_id = ${threadId}
    `.pipe(Effect.map((rows) => Option.fromNullishOr(rows[0])));

  const hasActiveRun = (threadId: string) =>
    sql`
      SELECT 1 FROM orchestration_v2_projection_runs
      WHERE thread_id = ${threadId}
        AND status IN ('queued', 'preparing', 'starting', 'running', 'waiting')
      LIMIT 1
    `.pipe(Effect.map((rows) => rows.length > 0));

  // Forks read their source's rows, through any chain of forks. A deleted fork
  // keeps that dependency until its own purge removes its rows.
  const hasForkDependents = (threadId: string) =>
    sql`
      SELECT 1 FROM orchestration_v2_projection_threads AS fork
      LEFT JOIN thread_archive_manifests AS manifest ON manifest.thread_id = fork.thread_id
      WHERE CASE WHEN json_valid(fork.payload_json)
        THEN json_extract(fork.payload_json, '$.forkedFrom.threadId') = ${threadId}
        -- The transfer that created a damaged fork still identifies its source.
        ELSE EXISTS (
          SELECT 1 FROM orchestration_v2_projection_context_transfers AS transfer
          WHERE transfer.type = 'fork' AND transfer.target_thread_id = fork.thread_id
            AND transfer.source_thread_id = ${threadId}
        ) END
        AND (fork.deleted_at IS NULL OR manifest.status IS NULL OR manifest.status <> 'purged')
      LIMIT 1
    `.pipe(Effect.map((rows) => rows.length > 0));

  const hasPendingConversationDependents = (threadId: string) =>
    sql`
      SELECT 1 FROM orchestration_v2_projection_context_transfers AS transfer
      JOIN orchestration_v2_projection_threads AS target ON target.thread_id = transfer.target_thread_id
      WHERE transfer.source_thread_id = ${threadId}
        AND transfer.type = 'merge_back'
        AND transfer.status = 'pending'
        AND target.deleted_at IS NULL
      UNION ALL
      SELECT 1 FROM orchestration_v2_projection_subagents AS task
      JOIN orchestration_v2_projection_threads AS parent ON parent.thread_id = task.thread_id
      WHERE task.child_thread_id = ${threadId}
        AND task.status IN ('idle', 'pending', 'running', 'waiting')
        AND parent.deleted_at IS NULL
      LIMIT 1
    `.pipe(Effect.map((rows) => rows.length > 0));

  // Forks read their source's rows, and a subagent's parent may still recover
  // its result. Those threads stay hot while archived.
  const isReferencedByLiveThread = Effect.fn("ThreadColdStorage.isReferencedByLiveThread")(
    function* (threadId: string, thread: ThreadRow) {
      if (
        (yield* hasForkDependents(threadId)) ||
        (yield* hasPendingConversationDependents(threadId))
      )
        return true;
      if (thread.relationship_to_parent !== "subagent" || thread.parent_thread_id === null) {
        return false;
      }
      const parent = yield* readThread(thread.parent_thread_id);
      return (
        Option.isSome(parent) &&
        parent.value.deleted_at === null &&
        parent.value.archived_at === null
      );
    },
  );

  // The current project folder counts every started run. A former folder counts only
  // runs with a checkpoint scope there. Keep the two clocks separate across moves.
  // A started run without an end sorts after any ISO cutoff in the manifest index.
  const folderRuns = (threadId: Statement.Fragment) => sql`json((
    WITH ran AS MATERIALIZED (
      SELECT run_id, completed_at FROM orchestration_v2_projection_runs
      WHERE thread_id = ${threadId} AND status <> 'queued'
        AND json_extract(payload_json, '$.startedAt') IS NOT NULL
    ), folders AS (
      SELECT NULL AS cwd, MAX(completed_at) AS ended, MAX(completed_at IS NULL) AS unfinished
      FROM ran HAVING COUNT(*) > 0
      UNION ALL
      SELECT json_extract(scope.payload_json, '$.cwd'), MAX(ran.completed_at),
        MAX(ran.completed_at IS NULL)
      FROM orchestration_v2_projection_checkpoint_scopes scope
      JOIN ran ON ran.run_id = scope.run_id
      WHERE scope.thread_id = ${threadId} AND json_extract(scope.payload_json, '$.cwd') IS NOT NULL
      GROUP BY json_extract(scope.payload_json, '$.cwd')
    )
    SELECT json_object(
      'until', CASE WHEN MAX(unfinished) THEN '~' ELSE COALESCE(MAX(ended), '') END,
      'folders', json_group_array(json_object('cwd', cwd, 'ended', ended, 'unfinished', unfinished))
    ) FROM folders
  ))`;

  const upsertManifest = Effect.fn("ThreadColdStorage.upsertManifest")(function* (input: {
    readonly threadId: string;
    readonly status: ManifestRow["status"];
    readonly archivedAt: string | null;
    readonly shellJson?: string | null;
    readonly idleForStop?: boolean;
    readonly originalBytes?: number;
    readonly compressedBytes?: number;
    readonly bumpGeneration?: boolean;
  }) {
    const updatedAt = yield* nowIso;
    yield* sql`
        INSERT INTO thread_archive_manifests (
          thread_id, status, archived_at, restore_generation, shell_json,
          original_bytes, compressed_bytes, updated_at
        )
        VALUES (
          ${input.threadId}, ${input.status}, ${input.archivedAt},
          ${input.bumpGeneration === true ? 1 : 0},
          json_set(
            ${input.shellJson ?? null},
            '$.linkRequestChecksLaterRuns', json('true'),
            '$.idleForStop', json(${input.idleForStop === true ? "true" : "false"}),
            '$.folderRuns', ${input.status === "moving" ? folderRuns(sql`${input.threadId}`) : sql`NULL`}
          ),
          ${input.originalBytes ?? 0}, ${input.compressedBytes ?? 0}, ${updatedAt}
        )
        ON CONFLICT(thread_id) DO UPDATE SET
          status = excluded.status,
          archived_at = excluded.archived_at,
          restore_generation = thread_archive_manifests.restore_generation
            + ${input.bumpGeneration === true ? 1 : 0},
          shell_json = excluded.shell_json,
          original_bytes = excluded.original_bytes,
          compressed_bytes = excluded.compressed_bytes,
          updated_at = excluded.updated_at
      `;
  });

  // Callers only drop a bundle that is stale or no longer needed, so a header
  // left after an interrupted deletion never guards data that matters.
  const deleteBundle = Effect.fn("ThreadColdStorage.deleteBundle")(function* (threadId: string) {
    while (true) {
      // The count must come from the same connection hold as its DELETE.
      const deleted = yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* sql.unsafe(
            `DELETE FROM ${ARCHIVE_SCHEMA}.archive_thread_chunks WHERE rowid IN (
                 SELECT rowid FROM ${ARCHIVE_SCHEMA}.archive_thread_chunks
                 WHERE thread_id = ? LIMIT ${RESTORE_CHUNK_PAGE_SIZE}
               )`,
            [threadId],
          );
          const rows = (yield* sql.unsafe("SELECT changes() AS changes")) as ReadonlyArray<SqlRow>;
          return Number(rows[0]?.changes ?? 0);
        }),
      );
      if (deleted === 0) break;
      yield* yieldToEventLoop;
    }
    yield* sql.unsafe(`DELETE FROM ${ARCHIVE_SCHEMA}.archive_threads WHERE thread_id = ?`, [
      threadId,
    ]);
  });

  const assertBundleComplete = Effect.fn("ThreadColdStorage.assertBundleComplete")(function* (
    threadId: string,
  ) {
    const rows = (yield* sql.unsafe(
      `SELECT archive_version FROM ${ARCHIVE_SCHEMA}.archive_threads WHERE thread_id = ?`,
      [threadId],
    )) as ReadonlyArray<SqlRow>;
    const version = rows[0]?.archive_version;
    if (version === undefined) {
      return yield* new ArchiveContentError({ detail: "the cold bundle is missing" });
    }
    if (Number(version) !== ARCHIVE_VERSION) {
      return yield* new ArchiveContentError({
        detail: `unsupported cold bundle version ${String(version)}`,
      });
    }
  });

  const bundleAttachmentEntries = (threadId: string) =>
    sql
      .unsafe(
        `SELECT kind FROM ${ARCHIVE_SCHEMA}.archive_thread_chunks
         WHERE thread_id = ? AND kind LIKE 'attachment:%'`,
        [threadId],
      )
      .pipe(
        Effect.map((rows) =>
          (rows as ReadonlyArray<SqlRow>).flatMap((row) => {
            const entry = String(row.kind).slice("attachment:".length);
            return isSafeAttachmentEntry(entry) ? [entry] : [];
          }),
        ),
      );

  // Removes only the exact thread log and its numeric rotations.
  const removeProviderLogs = Effect.fn("ThreadColdStorage.removeProviderLogs")(function* (
    threadId: ThreadId,
  ) {
    if (toSafeThreadAttachmentSegment(threadId) === null) return;
    // An open writer would recreate the file, and Windows cannot delete it.
    yield* providerLoggers.native?.closeThread?.(threadId) ?? Effect.void;
    const baseName = path.basename(providerThreadLogPath(config.providerEventLogPath, threadId));
    const entries = yield* fs.readDirectory(config.providerLogsDir).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeed([] as string[]),
      ),
    );
    yield* Effect.forEach(
      entries.filter((entry) => {
        if (entry === baseName) return true;
        if (!entry.startsWith(`${baseName}.`)) return false;
        const rotation = entry.slice(baseName.length + 1);
        return rotation.length > 0 && /^\d+$/.test(rotation);
      }),
      (entry) => fs.remove(path.join(config.providerLogsDir, entry), { force: true }),
      { concurrency: 4, discard: true },
    );
  });

  // Removes a thread's rows in batches of at most DELETE_CHUNK_ROWS per commit, so
  // no single commit writes a whole conversation's pages. `finish` runs inside
  // the last commit.
  const deleteThreadRows = Effect.fn("ThreadColdStorage.deleteThreadRows")(function* <E>(
    tables: ReadonlyArray<ThreadTable>,
    threadId: string,
    finish: Effect.Effect<unknown, E>,
  ) {
    const remaining = [...tables].toReversed();
    while (remaining.length > 0) {
      yield* sql.withTransaction(
        Effect.gen(function* () {
          let budget = DELETE_CHUNK_ROWS;
          while (remaining.length > 0 && budget > 0) {
            const entry = remaining[0]!;
            yield* sql.unsafe(
              `DELETE FROM ${entry.table} WHERE rowid IN (
                   SELECT rowid FROM ${entry.table} WHERE ${entry.predicate} LIMIT ${budget}
                 )`,
              bindThread(entry, threadId),
            );
            const rows = (yield* sql.unsafe(
              "SELECT changes() AS changes",
            )) as ReadonlyArray<SqlRow>;
            const changed = Number(rows[0]?.changes ?? 0);
            if (changed < budget) remaining.shift();
            budget -= changed;
          }
          if (remaining.length === 0) yield* finish;
        }),
      );
      yield* yieldToEventLoop;
    }
  });

  // A `moving` thread's bundle is complete and its reads already restore from it,
  // so its remaining hot rows can go in batches. It stays `moving` until its
  // files are gone too, so an interrupted cleanup is resumed. Repeats safely.
  const finishMove = Effect.fn("ThreadColdStorage.finishMove")(function* (threadId: ThreadId) {
    yield* deleteThreadRows(coldTables, threadId, Effect.void);
    yield* removeColdFiles(threadId);
    yield* sql`
        UPDATE thread_archive_manifests SET status = 'cold', updated_at = ${yield* nowIso}
        WHERE thread_id = ${threadId} AND status = 'moving'
      `;
  });

  // Free pages are returned once the lifecycle queue drains: a backlog such as
  // the startup convergence reuses them meanwhile, and one final pass returns
  // the rest. Delayed re-cold effects do not hold it back.
  const startReclaimer = Effect.fnUntraced(function* (
    reclaim: typeof reclaimArchive,
    requestMain?: Effect.Effect<void>,
  ) {
    const requests = yield* Queue.sliding<void>(1);
    const idle = yield* Latch.make(true);
    const request = Effect.sync(() => {
      idle.closeUnsafe();
      Queue.offerUnsafe(requests, undefined);
    });
    // Start main after the first archive attempt. Its backlog must not delay an archive retry.
    const firstPass = requestMain ? reclaim.pipe(Effect.ensuring(requestMain)) : reclaim;
    const compactOnce = Effect.fn("ThreadColdStorage.compactOnce")(
      function* (retry: boolean) {
        const busy = yield* sql`
          SELECT 1 FROM orchestration_v2_effect_outbox
          WHERE effect_type IN ('thread.cold-archive', 'thread.storage-purge', 'thread-content.purge')
            AND (status = 'running' OR (status = 'pending' AND available_at <= ${yield* nowIso}))
          LIMIT 1
        `;
        if (busy.length > 0) return false;
        const result = yield* retry ? reclaim : firstPass;
        return requestMain !== undefined && result.walPaused;
      },
      Effect.catch((cause) =>
        Effect.logWarning("Lifecycle vacuum failed", { cause }).pipe(Effect.as(false)),
      ),
    );
    yield* forkParked(
      Effect.gen(function* () {
        for (;;) {
          yield* Queue.take(requests);
          let retry = false;
          while (yield* compactOnce(retry)) {
            const wake = yield* Queue.take(requests).pipe(Effect.timeoutOption("1 minute"));
            retry = Option.isNone(wake);
          }
          if (Queue.sizeUnsafe(requests) === 0) idle.openUnsafe();
        }
      }),
    );
    return { request, idle };
  });
  const mainWorker = yield* startReclaimer(reclaimMain);
  const archiveWorker = yield* startReclaimer(reclaimArchive, mainWorker.request);
  const requestCompaction = archiveWorker.request;
  const awaitCompaction = Effect.gen(function* () {
    do {
      yield* archiveWorker.idle.await;
      yield* mainWorker.idle.await;
    } while (!archiveWorker.idle.isOpen());
  });

  const enqueueColdArchive = Effect.fn("ThreadColdStorage.enqueueColdArchive")(function* (input: {
    readonly threadId: ThreadId;
    readonly key: string;
    readonly delayMs: number;
  }) {
    const now = yield* DateTime.now;
    const commandId = CommandId.make(`command:thread-cold:${input.threadId}:${input.key}`);
    yield* outbox.enqueue([
      {
        id: `effect:${commandId}:thread.cold-archive`,
        commandId,
        threadId: input.threadId,
        request: { type: "thread.cold-archive" },
        availableAt: DateTime.add(now, { milliseconds: input.delayMs }),
      },
    ]);
  });

  const moveCold = Effect.fn("ThreadColdStorage.moveCold")(function* (
    threadId: ThreadId,
    archivedAt: string | null,
  ) {
    const shell = yield* projections.getThreadShell(threadId);
    const shellJson =
      shell === null ? null : yield* encodeShell(shell as OrchestrationV2ThreadShell);

    // A previous attempt or restore may have left a stale bundle behind.
    yield* deleteBundle(threadId);
    let chunkIndex = 0;
    let originalBytes = 0;
    let compressedBytes = 0;
    // Chunks are written in commits of about BUNDLE_COMMIT_BYTES each.
    let pending: Array<readonly [number, string, number, Uint8Array]> = [];
    let pendingBytes = 0;
    const flushChunks = Effect.gen(function* () {
      if (pending.length === 0) return;
      const batch = pending;
      pending = [];
      pendingBytes = 0;
      yield* sql.withTransaction(
        Effect.forEach(
          batch,
          ([index, kind, rowCount, data]) =>
            sql.unsafe(
              `INSERT INTO ${ARCHIVE_SCHEMA}.archive_thread_chunks
                (thread_id, chunk_index, kind, row_count, data)
               VALUES (?, ?, ?, ?, ?)`,
              [threadId, index, kind, rowCount, data],
            ),
          { discard: true },
        ),
      );
      yield* yieldToEventLoop;
    });
    // Per-chunk work is already covered by moveCold's span.
    const insertChunk = Effect.fnUntraced(function* (
      kind: string,
      rowCount: number,
      encoded: Uint8Array,
    ) {
      const data = yield* compress(encoded);
      pending.push([chunkIndex, kind, rowCount, data]);
      pendingBytes += data.byteLength;
      chunkIndex += 1;
      originalBytes += encoded.byteLength;
      compressedBytes += data.byteLength;
      if (pendingBytes >= BUNDLE_COMMIT_BYTES) yield* flushChunks;
    });

    for (const entry of coldTables) {
      let lastRowId = 0;
      while (true) {
        const rows = (yield* sql.unsafe(
          `SELECT rowid AS __archive_rowid, * FROM ${entry.table}
           WHERE (${entry.predicate}) AND rowid > ?
           ORDER BY rowid ASC LIMIT ${ROW_CHUNK_SIZE}`,
          [...bindThread(entry, threadId), lastRowId],
        )) as ReadonlyArray<SqlRow>;
        if (rows.length === 0) break;
        const stored = rows.map(({ __archive_rowid, ...row }) => {
          lastRowId = Number(__archive_rowid);
          return row;
        });
        yield* insertChunk(`table:${entry.table}`, stored.length, yield* encodeRows(stored));
      }
    }

    const attachmentIds = yield* projections.getThreadAttachmentIds(threadId);
    for (const attachmentId of new Set(attachmentIds)) {
      for (const candidate of attachmentFileNameCandidates(attachmentId)) {
        for (const entry of attachmentStoragePaths(candidate)) {
          if (!isSafeAttachmentEntry(entry)) continue;
          const attachmentPath = path.join(config.attachmentsDir, entry);
          if (!(yield* fs.exists(attachmentPath))) continue;
          yield* insertChunk(`attachment:${entry}`, 1, yield* fs.readFile(attachmentPath));
        }
      }
    }
    yield* flushChunks;

    yield* sql.unsafe(
      `INSERT INTO ${ARCHIVE_SCHEMA}.archive_threads
        (thread_id, archive_version, archived_at, original_bytes, compressed_bytes, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [threadId, ARCHIVE_VERSION, archivedAt, originalBytes, compressedBytes, yield* nowIso],
    );

    // Attached WAL databases do not commit atomically together, so the bundle is
    // complete before this main-only transaction rechecks eligibility and hands
    // the thread's reads to the bundle. Only then do the hot rows go.
    const moved = yield* sql.withTransaction(
      Effect.gen(function* () {
        const thread = yield* readThread(threadId);
        if (
          Option.isNone(thread) ||
          thread.value.deleted_at !== null ||
          thread.value.archived_at === null
        ) {
          return false;
        }
        // A run or fork may have started while the bundle was written.
        if (
          (yield* hasActiveRun(threadId)) ||
          (yield* isReferencedByLiveThread(threadId, thread.value))
        ) {
          yield* upsertManifest({ threadId, status: "kept-hot", archivedAt });
          return false;
        }
        yield* upsertManifest({
          threadId,
          status: "moving",
          archivedAt,
          shellJson,
          idleForStop: yield* projections.isIdleForStop(threadId),
          originalBytes,
          compressedBytes,
        });
        return true;
      }),
    );
    if (!moved) {
      yield* deleteBundle(threadId);
      return;
    }
    coldThreadIds.add(threadId);
    yield* finishMove(threadId);
  });

  // Idempotent: safe to repeat when a crash interrupted the cleanup after commit.
  const removeColdFiles = Effect.fn("ThreadColdStorage.removeColdFiles")(function* (
    threadId: ThreadId,
  ) {
    const entries = yield* bundleAttachmentEntries(threadId);
    yield* Effect.forEach(
      attachmentRemovalEntries(entries),
      (entry) => fs.remove(path.join(config.attachmentsDir, entry), { force: true }),
      { concurrency: 4, discard: true },
    );
    yield* removeProviderLogs(threadId);
  });

  // Per-chunk work inside the write transaction is covered by restoreRows' span.
  const insertRows = Effect.fnUntraced(function* (
    table: string,
    rows: ReadonlyArray<SqlRow>,
    columnsByTable: Map<string, ReadonlySet<string>>,
  ) {
    if (OBSOLETE_V1_ARCHIVE_TABLES.has(table)) return;
    if (!coldTableNames.has(table)) {
      return yield* new ArchiveContentError({ detail: `unknown table '${table}'` });
    }
    let columns = columnsByTable.get(table);
    if (columns === undefined) {
      columns = new Set(
        (
          (yield* sql.unsafe(
            `PRAGMA main.table_info(${quoteIdentifier(table)})`,
          )) as ReadonlyArray<SqlRow>
        ).map((column) => String(column.name)),
      );
      columnsByTable.set(table, columns);
    }
    for (const storedRow of rows) {
      let row = storedRow;
      if (
        table === "orchestration_v2_projection_messages" &&
        typeof row.payload_json === "string"
      ) {
        // Migrations 081, 134, 163, 181 and 188 cannot backfill messages already cold.
        const refreshText =
          columns.has("search_text") &&
          ((row.search_text === undefined && row.payload_json.includes("t3-citation://")) ||
            (row.streaming === 0 &&
              (row.search_text != null ||
                row.payload_json.includes("](") ||
                row.payload_json.includes("\\\\") ||
                row.payload_json.includes("&#9"))));
        const indexPairs = row.streaming === 0 && columns.has("cjk_bigrams");
        const missingPairs = indexPairs && row.cjk_bigrams === undefined;
        if (refreshText || missingPairs) {
          const payload = yield* decodeMessageText(row.payload_json).pipe(
            Effect.orElseSucceed(() => undefined),
          );
          const text = typeof payload?.text === "string" ? payload.text : "";
          const searchText = refreshText ? readableSearchText(text) : row.search_text;
          row = {
            ...row,
            ...(refreshText && { search_text: searchText }),
            ...((missingPairs || (indexPairs && searchText !== row.search_text)) && {
              cjk_bigrams: cjkSearchPairs(typeof searchText === "string" ? searchText : text),
            }),
          };
        }
      }
      if (
        table === "orchestration_v2_projection_turn_items" &&
        columns.has("inline_work_output") &&
        row.inline_work_output !== 1 &&
        row.type === "dynamic_tool" &&
        typeof row.payload_json === "string" &&
        ProjectionStore.isInlineWorkOutput(row.payload_json)
      ) {
        row = { ...row, inline_work_output: 1 };
      }
      // Migration 133 also strips unserved image copies from retained replay events.
      if (
        ((table === "orchestration_v2_projection_turn_items" && row.type === "dynamic_tool") ||
          (table === "orchestration_events" &&
            row.application_event_version === 2 &&
            row.event_type === "turn-item.updated")) &&
        typeof row.payload_json === "string" &&
        row.payload_json.includes("image")
      ) {
        const payload = yield* decodeUnknownJsonString(row.payload_json);
        if (
          typeof payload === "object" &&
          payload !== null &&
          "type" in payload &&
          payload.type === "dynamic_tool"
        ) {
          const stripped = stripUnservedToolOutputImageBytes(payload as OrchestrationV2TurnItem);
          if (stripped !== payload)
            row = { ...row, payload_json: yield* encodeUnknownJsonString(stripped) };
        }
      }
      // Bundles can outlive migrations: drop removed columns, default new ones.
      const present = Object.keys(row).filter((column) => columns.has(column));
      if (present.length === 0) continue;
      // Rows written after the move are newer than the bundle and win.
      yield* sql.unsafe(
        `INSERT OR IGNORE INTO ${quoteIdentifier(table)} (${present
          .map(quoteIdentifier)
          .join(", ")}) VALUES (${present.map(() => "?").join(", ")})`,
        present.map((column) => row[column]),
      );
    }
  });

  const readChunkPage = (threadId: ThreadId, kindFilter: Statement.Fragment, afterIndex: number) =>
    sql<{ chunk_index: number; kind: string; data: Uint8Array }>`
      SELECT chunk_index, kind, data FROM ${sql(ARCHIVE_SCHEMA)}.archive_thread_chunks
      WHERE thread_id = ${threadId} AND chunk_index > ${afterIndex} AND ${kindFilter}
      ORDER BY chunk_index ASC LIMIT ${RESTORE_CHUNK_PAGE_SIZE}
    `;

  // Writes attachment files outside any transaction; a failed write leaves the
  // bundle authoritative for a retry.
  const restoreFiles = Effect.fn("ThreadColdStorage.restoreFiles")(function* (threadId: ThreadId) {
    let afterIndex = -1;
    while (true) {
      const chunks = yield* readChunkPage(threadId, sql`kind LIKE 'attachment:%'`, afterIndex);
      if (chunks.length === 0) break;
      for (const chunk of chunks) {
        afterIndex = chunk.chunk_index;
        const entry = chunk.kind.slice("attachment:".length);
        if (!isSafeAttachmentEntry(entry)) {
          return yield* new ArchiveContentError({ detail: `unsafe attachment '${entry}'` });
        }
        const data = yield* decompress(chunk.data);
        const target = path.join(config.attachmentsDir, entry);
        const temporary = `${target}.t3-restore`;
        yield* fs.makeDirectory(config.attachmentsDir, { recursive: true });
        yield* fs
          .writeFile(temporary, data)
          .pipe(
            Effect.andThen(fs.remove(target, { force: true })),
            Effect.andThen(fs.rename(temporary, target)),
            Effect.ensuring(fs.remove(temporary, { force: true }).pipe(Effect.ignore)),
          );
      }
    }
  });

  // Inserts rows one page of chunks per commit, decoding outside the commit, so
  // a large conversation never holds the database connection for its whole size.
  const restoreRows = Effect.fn("ThreadColdStorage.restoreRows")(function* (
    threadId: ThreadId,
    mode: "all" | "checkpoints" = "all",
  ) {
    const kindFilter =
      mode === "checkpoints"
        ? sql.in(
            "kind",
            CHECKPOINT_TABLES.map((table) => `table:${table}`),
          )
        : sql`kind LIKE 'table:%'`;
    const columnsByTable = new Map<string, ReadonlySet<string>>();
    let afterIndex = -1;
    while (true) {
      const chunks = yield* readChunkPage(threadId, kindFilter, afterIndex);
      if (chunks.length === 0) break;
      // A retry after deleting the bundle has neither chunks nor a header.
      if (mode === "checkpoints" && afterIndex === -1) yield* assertBundleComplete(threadId);
      const decoded = yield* Effect.forEach(chunks, (chunk) =>
        decompress(chunk.data).pipe(
          Effect.flatMap(decodeRows),
          Effect.map((rows) => [chunk.kind.slice("table:".length), rows] as const),
        ),
      );
      afterIndex = chunks.at(-1)!.chunk_index;
      yield* sql.withTransaction(
        Effect.forEach(decoded, ([table, rows]) => insertRows(table, rows, columnsByTable), {
          discard: true,
        }),
      );
      yield* yieldToEventLoop;
    }
  });

  const restore = Effect.fn("ThreadColdStorage.restore")(function* (
    threadId: ThreadId,
    unarchive: boolean,
  ) {
    const manifest = yield* readManifest(threadId);
    const thread = yield* readThread(threadId);
    // Deleted threads stay cold until their purge removes the bundle.
    if (Option.isNone(thread) || thread.value.deleted_at !== null) return;
    if (
      Option.isSome(manifest) &&
      (manifest.value.status === "cold" || manifest.value.status === "moving")
    ) {
      const unknownKinds = yield* sql.unsafe(
        `SELECT kind FROM ${ARCHIVE_SCHEMA}.archive_thread_chunks
         WHERE thread_id = ? AND kind NOT LIKE 'table:%' AND kind NOT LIKE 'attachment:%'
         LIMIT 1`,
        [threadId],
      );
      if (unknownKinds.length > 0) {
        return yield* new ArchiveContentError({ detail: "unknown chunk kind" });
      }
      // A missing or newer bundle fails the read and keeps the manifest.
      yield* assertBundleComplete(threadId);
      // Readers keep waiting until the last commit. Marked `moving` first, an
      // interrupted restore is converged by startup reconcile like a move.
      yield* sql`
        UPDATE thread_archive_manifests SET status = 'moving', updated_at = ${yield* nowIso}
        WHERE thread_id = ${threadId} AND status = 'cold'
      `;
      yield* restoreFiles(threadId);
      yield* restoreRows(threadId);
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* upsertManifest({
            threadId,
            status: "restored",
            archivedAt: manifest.value.archived_at,
            bumpGeneration: true,
          });
          if (!unarchive) {
            const generation = manifest.value.restore_generation + 1;
            yield* enqueueColdArchive({
              threadId,
              key: `${manifest.value.archived_at ?? "unknown"}:${generation}`,
              delayMs: RECOLD_DELAY_MS,
            });
          }
        }),
      );
      coldThreadIds.delete(threadId);
      if (!unarchive) yield* outbox.notifyAvailable(["housekeeping"]);
    }
    if (unarchive && Option.isSome(manifest) && manifest.value.status !== "purged") {
      // The thread is hot from here on; a queued re-cold must not hold back its
      // effects. The bundle goes in the cold-archive effect queued after the
      // unarchive command, off the command's path.
      const cancelled = yield* outbox.cancelUnsettled({
        threadId,
        effectTypes: ["thread.cold-archive"],
        reason: "Thread unarchived.",
      });
      yield* outbox.signalCancellations(cancelled);
    }
  });

  const archive = Effect.fn("ThreadColdStorage.archive")(function* <E>(
    threadId: ThreadId,
    prepare: Effect.Effect<unknown, E>,
  ) {
    const manifest = yield* readManifest(threadId);
    const thread = yield* readThread(threadId);
    if (Option.isNone(thread) || thread.value.deleted_at !== null) return;
    if (thread.value.archived_at === null) {
      // Unarchived since this effect was queued: drop any bundle it left behind.
      if (Option.isSome(manifest)) {
        yield* deleteBundle(threadId);
        yield* sql`DELETE FROM thread_archive_manifests WHERE thread_id = ${threadId}`;
      }
      return;
    }
    // Old summaries kept silent-run timestamps or superseded link prompts.
    // Restore and re-cold through the outbox to derive those fields again.
    if (
      Option.isSome(manifest) &&
      manifest.value.legacy_shell === 1 &&
      (manifest.value.status === "cold" || manifest.value.status === "moving")
    ) {
      yield* restore(threadId, false);
      return;
    }
    if (Option.isSome(manifest) && manifest.value.status === "cold") {
      yield* removeColdFiles(threadId);
      return;
    }
    if (Option.isSome(manifest) && manifest.value.status === "moving") {
      yield* finishMove(threadId);
      return;
    }
    if (
      (yield* hasActiveRun(threadId)) ||
      (yield* isReferencedByLiveThread(threadId, thread.value))
    ) {
      yield* upsertManifest({ threadId, status: "kept-hot", archivedAt: thread.value.archived_at });
      return;
    }
    if (!(yield* startMove(threadId))) {
      // A read or command is using the rows; try again once it has finished.
      yield* enqueueColdArchive({
        threadId,
        key: `${thread.value.archived_at}:busy:${yield* nowIso}`,
        delayMs: RECOLD_DELAY_MS,
      });
      yield* outbox.notifyAvailable(["housekeeping"]);
      return;
    }
    yield* prepare.pipe(
      Effect.andThen(moveCold(threadId, thread.value.archived_at)),
      Effect.ensuring(Effect.sync(() => archiving.delete(threadId))),
    );
  });

  const removeAttachmentFiles = Effect.fn("ThreadColdStorage.removeAttachmentFiles")(function* (
    threadId: ThreadId,
  ) {
    const fromMessages = (yield* projections.getThreadAttachmentIds(threadId)).flatMap(
      attachmentFileNameCandidates,
    );
    const entries = new Set([...(yield* bundleAttachmentEntries(threadId)), ...fromMessages]);
    yield* Effect.forEach(
      attachmentRemovalEntries(entries),
      (entry) => fs.remove(path.join(config.attachmentsDir, entry), { force: true }),
      { concurrency: 4, discard: true },
    );
  });

  const enqueuePurge = Effect.fn("ThreadColdStorage.enqueuePurge")(function* (
    threadIds: ReadonlyArray<string>,
    key: string,
    delayMs = 0,
  ) {
    const availableAt = DateTime.add(yield* DateTime.now, { milliseconds: delayMs });
    yield* outbox.enqueue(
      threadIds.map((threadId) => {
        const commandId = CommandId.make(`command:thread-purge:${threadId}:${key}`);
        return {
          id: `effect:${commandId}:thread.storage-purge`,
          commandId,
          threadId: ThreadId.make(threadId),
          request: { type: "thread.storage-purge" as const },
          availableAt,
        };
      }),
    );
  });

  const purge = Effect.fn("ThreadColdStorage.purge")(function* (
    threadId: ThreadId,
    tables: ReadonlyArray<ThreadTable>,
  ) {
    const thread = yield* readThread(threadId);
    if (Option.isNone(thread) || thread.value.deleted_at === null) return;
    // A read or command still holds the thread, such as a fork reading it as its
    // source; try again once it has finished. New leases wait for the purge.
    if (!(yield* startMove(threadId))) {
      yield* enqueuePurge([threadId], `busy:${yield* nowIso}`, RECOLD_DELAY_MS);
      yield* outbox.notifyAvailable(["housekeeping"]);
      return;
    }
    yield* removeStorage(threadId, thread.value, tables).pipe(
      Effect.ensuring(Effect.sync(() => archiving.delete(threadId))),
    );
  });

  const removeStorage = Effect.fn("ThreadColdStorage.removeStorage")(function* (
    threadId: ThreadId,
    thread: ThreadRow,
    tables: ReadonlyArray<ThreadTable>,
  ) {
    // Forks still read this thread's rows. Its purge runs again once the last
    // of them is purged, or on the next startup.
    if (yield* hasForkDependents(threadId)) return;
    if (yield* hasPendingConversationDependents(threadId)) {
      yield* enqueuePurge([threadId], `dependency:${yield* nowIso}`, PURGE_DEPENDENCY_RETRY_MS);
      yield* outbox.notifyAvailable(["housekeeping"]);
      return;
    }
    // A cold bundle can be the only record of a nested repository and its ref prefix.
    if (coldThreadIds.has(threadId)) yield* restoreRows(threadId, "checkpoints");
    // The bundle and the messages are the only inventory of the thread's files.
    yield* removeAttachmentFiles(threadId);
    yield* removeProviderLogs(threadId);
    yield* deleteBundle(threadId);
    // Batched like a move; an interrupted purge repeats until it records `purged`.
    yield* deleteThreadRows(
      tables,
      threadId,
      Effect.gen(function* () {
        // A shared session goes once no binding is left and its owner is this
        // thread or already purged, whichever thread loses the last binding.
        // Found again on every attempt, so an interrupted purge cannot miss it.
        yield* sql`
            DELETE FROM orchestration_v2_projection_provider_sessions
            WHERE NOT EXISTS (
                SELECT 1 FROM orchestration_v2_projection_provider_session_bindings AS binding
                WHERE binding.provider_session_id
                  = orchestration_v2_projection_provider_sessions.provider_session_id
              )
              AND (
                thread_id = ${threadId}
                OR thread_id IN (
                  SELECT thread_id FROM thread_archive_manifests WHERE status = 'purged'
                )
              )
          `;
        yield* upsertManifest({ threadId, status: "purged", archivedAt: thread.archived_at });
      }),
    );
    coldThreadIds.delete(threadId);
    const sourceId = thread.forked_from_thread_id;
    if (sourceId === null) return;
    // A damaged source cannot resume its own cleanup. It must not interrupt this fork's purge.
    const [source] = yield* sql<Pick<ThreadRow, "archived_at" | "deleted_at">>`
      SELECT archived_at, deleted_at FROM orchestration_v2_projection_threads
      WHERE thread_id = ${sourceId} AND json_valid(payload_json)
    `;
    if (!source) return;
    const sourceManifest = yield* readManifest(sourceId);
    if (
      source.deleted_at !== null &&
      !(Option.isSome(sourceManifest) && sourceManifest.value.status === "purged")
    ) {
      yield* enqueuePurge([sourceId], `after-fork:${threadId}`);
      yield* outbox.notifyAvailable(["housekeeping"]);
    } else if (
      source.deleted_at === null &&
      source.archived_at !== null &&
      Option.isSome(sourceManifest) &&
      sourceManifest.value.status === "kept-hot"
    ) {
      yield* enqueueColdArchive({
        threadId: ThreadId.make(sourceId),
        key: `after-fork:${threadId}`,
        delayMs: 0,
      });
      yield* outbox.notifyAvailable(["housekeeping"]);
    }
  });

  const reconcile = Effect.gen(function* () {
    // One identity per startup, so work whose earlier attempt failed for good
    // runs again; threads with unsettled lifecycle work are left to it.
    const attempt = `reconcile:${yield* nowIso}`;
    // Archived threads that have not been evaluated yet, were left hot by a
    // restore, stopped part way through a move (including its file cleanup), or
    // were kept hot by a blocker that may be gone; and unarchived threads whose
    // bundle was never dropped.
    const archived = yield* sql<{ readonly thread_id: string }>`
      SELECT thread.thread_id
      FROM orchestration_v2_projection_threads AS thread
      LEFT JOIN thread_archive_manifests AS manifest ON manifest.thread_id = thread.thread_id
      WHERE thread.deleted_at IS NULL
        AND (
          (thread.archived_at IS NOT NULL
            AND (manifest.thread_id IS NULL
              OR manifest.status IN ('restored', 'moving', 'kept-hot')
              OR (manifest.status = 'cold' AND ${legacyShell})))
          OR (thread.archived_at IS NULL AND manifest.thread_id IS NOT NULL)
        )
        AND NOT EXISTS (
          SELECT 1 FROM orchestration_v2_effect_outbox AS effect
          WHERE effect.thread_id = thread.thread_id
            AND effect.effect_type = 'thread.cold-archive'
            AND effect.status IN ('pending', 'running')
        )
    `;
    for (const row of archived) {
      yield* enqueueColdArchive({
        threadId: ThreadId.make(row.thread_id),
        key: attempt,
        delayMs: 0,
      });
    }
    const deleted = yield* sql<{ readonly thread_id: string }>`
      SELECT thread.thread_id
      FROM orchestration_v2_projection_threads AS thread
      LEFT JOIN thread_archive_manifests AS manifest ON manifest.thread_id = thread.thread_id
      WHERE thread.deleted_at IS NOT NULL
        AND (manifest.thread_id IS NULL OR manifest.status <> 'purged')
        AND NOT EXISTS (
          SELECT 1 FROM orchestration_v2_effect_outbox AS effect
          WHERE effect.thread_id = thread.thread_id
            AND effect.effect_type IN ('thread.storage-purge', 'thread-content.purge')
            AND effect.status IN ('pending', 'running')
        )
    `;
    if (deleted.length > 0) {
      yield* enqueuePurge(
        deleted.map((row) => row.thread_id),
        attempt,
      );
    }
    const queued = archived.length + deleted.length;
    if (queued > 0) {
      yield* outbox.notifyAvailable(["housekeeping"], queued);
    } else {
      yield* requestCompaction;
    }
  });

  const mapError =
    (operation: ThreadColdStorageError["operation"], threadId?: ThreadId) =>
    <A, E>(effect: Effect.Effect<A, E>) =>
      effect.pipe(
        Effect.mapError(
          (cause) =>
            new ThreadColdStorageError({
              operation,
              ...(threadId === undefined ? {} : { threadId }),
              cause,
            }),
        ),
      );

  // Hot threads take their lease without the lock. A cold thread, a move in
  // progress, or an unarchive (which cancels queued re-colds) goes through the
  // lock, so the lease starts after any move has finished and the restore ran.
  const acquireLease = Effect.fn("ThreadColdStorage.acquireLease")(
    function* (threadId: ThreadId, unarchive: boolean) {
      if (!unarchive && (yield* takeHotLease(threadId))) return;
      yield* threadLocks.withLock(
        threadId,
        restore(threadId, unarchive).pipe(Effect.andThen(takeLease(threadId))),
      );
    },
    (effect, threadId) => effect.pipe(mapError("restore", threadId)),
  );

  const withHot: ThreadColdStorageShape["withHot"] = (threadId, use, options) =>
    Effect.acquireUseRelease(
      acquireLease(threadId, options?.unarchive === true),
      () => use,
      () => releaseLease(threadId),
    );

  const ensureAttachmentHot = Effect.fn("ThreadColdStorage.ensureAttachmentHot")(function* (
    attachmentId: string,
  ) {
    if (resolveAttachmentPathById({ attachmentsDir: config.attachmentsDir, attachmentId })) {
      return;
    }
    const kinds = attachmentFileNameCandidates(attachmentId).map((name) => `attachment:${name}`);
    if (kinds.length === 0) return;
    const rows = (yield* sql.unsafe(
      `SELECT thread_id FROM ${ARCHIVE_SCHEMA}.archive_thread_chunks
         WHERE kind IN (${kinds.map(() => "?").join(", ")}) LIMIT 1`,
      kinds,
    )) as ReadonlyArray<SqlRow>;
    const owner = rows[0]?.thread_id;
    if (owner === undefined) return;
    yield* withHot(ThreadId.make(String(owner)), Effect.void);
  }, mapError("restore"));

  // Compressed rows are still the JSON arrays SQLite can read, so only a `keep` table is decoded.
  const readStoredRows = Effect.fnUntraced(function* (
    threadId: ThreadId,
    kindFilter: Statement.Fragment,
    keep: ReadColdOptions["keep"],
  ) {
    const stored: Array<readonly [table: string, rows: string]> = [];
    let afterIndex = -1;
    while (true) {
      const chunks = yield* readChunkPage(threadId, kindFilter, afterIndex);
      if (chunks.length === 0) return stored;
      for (const chunk of chunks) {
        afterIndex = chunk.chunk_index;
        const table = chunk.kind.slice("table:".length);
        let json = Buffer.from(yield* decompress(chunk.data)).toString("utf8");
        const keepRow = keep?.[table];
        if (keepRow !== undefined) {
          const kept = (yield* parseRows(json)).filter((row) => keepRow(row));
          json = yield* encodeUnknownJsonString(kept);
        }
        const rows = json.slice(1, -1);
        if (rows !== "") stored.push([table, rows]);
      }
    }
  });

  const readCold = Effect.fn("ThreadColdStorage.readCold")(function* <A, E, R>(
    tables: ReadonlyArray<string>,
    read: (rows: ColdRows) => Effect.Effect<A, E, R>,
    {
      among,
      keep,
      includeMoving = false,
      includeEmpty = false,
      batchChars = COLD_READ_CHARS,
    }: ReadColdOptions & { includeEmpty?: boolean; batchChars?: number } = {},
  ) {
    const { threads, columns } = yield* Effect.gen(function* () {
      const only =
        among === undefined
          ? sql``
          : sql`AND thread_id IN (SELECT value FROM json_each(${yield* encodeUnknownJsonString(among)}))`;
      const cold = yield* sql<{ readonly thread_id: string }>`
        SELECT thread_id FROM thread_archive_manifests
        WHERE ${sql.literal(includeMoving ? ProjectionStore.COLD_MANIFEST_SQL : "status = 'cold'")}
          ${only}
      `;
      if (cold.length === 0) return { threads: [], columns: [] };
      const selected = yield* Effect.forEach(tables, (table) =>
        sql<{ readonly name: string }>`SELECT name FROM pragma_table_info(${table})`.pipe(
          Effect.map(
            (rows) =>
              [
                table,
                rows
                  .map(({ name }) => `json_extract(value, '$.${name}') AS ${quoteIdentifier(name)}`)
                  .join(", "),
              ] as const,
          ),
        ),
      );
      return { threads: cold.map((row) => ThreadId.make(row.thread_id)), columns: selected };
    }).pipe(mapError("read"));
    const kindFilter = sql.in(
      "kind",
      tables.map((table) => `table:${table}`),
    );
    const results: Array<A> = [];
    let threadIds: Array<string> = [];
    let rowsByTable = new Map<string, Array<string>>();
    let chars = 0;
    const flush = Effect.gen(function* () {
      if (threadIds.length === 0) return;
      const shadow = sql`WITH ${sql.csv(
        columns.map(
          ([table, selected]) =>
            sql`${sql(table)} AS MATERIALIZED (
              SELECT ${sql.literal(selected)}
              FROM json_each(${`[${(rowsByTable.get(table) ?? []).join(",")}]`})
            )`,
        ),
      )}`;
      const batch = { threadIds, shadow };
      threadIds = [];
      rowsByTable = new Map();
      chars = 0;
      results.push(yield* read(batch));
      yield* yieldToEventLoop;
    });
    for (const threadId of threads) {
      const stored = yield* readStoredRows(threadId, kindFilter, keep).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Could not read a cold conversation", { threadId, cause }).pipe(
            Effect.as(null),
          ),
        ),
      );
      if (stored === null || (!includeEmpty && stored.length === 0)) continue;
      const size = stored.reduce((total, [, rows]) => total + rows.length, 0);
      if (chars + size > batchChars || threadIds.length === COLD_READ_THREADS) yield* flush;
      threadIds.push(threadId);
      chars += size;
      for (const [table, rows] of stored) {
        const known = rowsByTable.get(table);
        if (known === undefined) rowsByTable.set(table, [rows]);
        else known.push(rows);
      }
    }
    yield* flush;
    return results;
  });

  // Older bundles need only these two tables. A concurrent restore clears the
  // shell and a new move supplies its own summary, so neither can be overwritten.
  const backfillFolderRuns = Effect.gen(function* () {
    const missing = yield* sql<{ thread_id: string }>`
      SELECT thread_id FROM thread_archive_manifests
      JOIN ${sql(ARCHIVE_SCHEMA)}.archive_threads USING (thread_id)
      WHERE ${sql.literal(ProjectionStore.COLD_MANIFEST_SQL)}
        AND ${sql.literal(ProjectionStore.COLD_FOLDER_RUN_UNTIL_SQL)} IS NULL
        AND archive_version = ${ARCHIVE_VERSION}
        AND CASE WHEN json_valid(shell_json) THEN json_type(shell_json, '$.folderRuns') IS NULL END
    `;
    if (missing.length === 0) return;
    yield* readCold(
      ["orchestration_v2_projection_runs", "orchestration_v2_projection_checkpoint_scopes"],
      ({ shadow, threadIds }) => sql`
        ${shadow}
        UPDATE thread_archive_manifests AS m
        SET shell_json = json_set(shell_json, '$.folderRuns', ${folderRuns(sql`m.thread_id`)})
        WHERE ${sql.in("thread_id", threadIds)} AND ${sql.literal(ProjectionStore.COLD_MANIFEST_SQL)}
          AND CASE WHEN json_valid(shell_json) THEN json_type(shell_json, '$.folderRuns') IS NULL END
      `,
      {
        among: missing.map((row) => row.thread_id),
        includeMoving: true,
        includeEmpty: true,
        // Each manifest scans the batch's shadow tables while holding the writer.
        batchChars: 1024 * 1024,
      },
    );
  });

  return ThreadColdStorage.of({
    withHot,
    readCold,
    // A pruning page can touch hundreds of threads. The pass owns the span.
    tryLeaseHot: Effect.fnUntraced(function* (threadId: string) {
      return yield* Effect.acquireRelease(takeHotLease(threadId), (held) =>
        held ? releaseLease(threadId) : Effect.void,
      );
    }),
    ensureAttachmentHot,
    scheduleArchive: Effect.fn("ThreadColdStorage.scheduleArchive")(
      function* (threadId: ThreadId) {
        const thread = yield* readThread(threadId);
        if (Option.isNone(thread) || thread.value.deleted_at !== null) return;
        yield* enqueueColdArchive({
          threadId,
          key: `${thread.value.archived_at ?? "active"}:scheduled:${yield* nowIso}`,
          delayMs: 0,
        });
        yield* outbox.notifyAvailable(["housekeeping"]);
      },
      (effect, threadId) => effect.pipe(mapError("schedule", threadId)),
    ),
    // Each convergence operation starts on a fresh event-loop turn; the inner
    // archive and purge operations already own the tracing spans.
    archive: Effect.fnUntraced(function* <E>(
      threadId: ThreadId,
      prepare: Effect.Effect<unknown, E>,
    ) {
      yield* yieldToEventLoop.pipe(
        Effect.andThen(threadLocks.withLock(threadId, archive(threadId, prepare))),
        mapError("archive", threadId),
      );
    }),
    purge: Effect.fnUntraced(function* (
      threadId: ThreadId,
      purgeContent?: ProjectionMaintenanceV2Shape["purgeDeletedThread"],
    ) {
      const tables = purgeContent === undefined ? purgeTables : purgeTablesWithoutV2Events;
      yield* yieldToEventLoop.pipe(
        Effect.andThen(threadLocks.withLock(threadId, purge(threadId, tables))),
        Effect.andThen(purgeContent?.(threadId, true) ?? Effect.void),
        mapError("purge", threadId),
      );
    }),
    requestCompaction,
    awaitCompaction,
    reconcile: reconcile.pipe(Effect.andThen(backfillFolderRuns), mapError("reconcile")),
  });
});

/** The service alone, for tests that drive reconciliation themselves. */
export const layer = Layer.effect(ThreadColdStorage, make);

/**
 * The server's cold storage. Building it also starts reconciliation, parked
 * until activation commits the update, so archived threads and unpurged
 * deletions that predate this server converge without another wiring step.
 */
export const layerWithReconcile = Layer.effectDiscard(
  Effect.gen(function* () {
    const coldStorage = yield* ThreadColdStorage;
    yield* forkParked(
      coldStorage.reconcile.pipe(
        Effect.withSpan("server.startup.thread-cold-storage.reconcile"),
        Effect.ignoreCause({ log: true }),
      ),
    );
  }),
).pipe(Layer.provideMerge(layer));
