import { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { UsageSpeed } from "@t3tools/provider-core/server/usage";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { getCodexServiceTierOptionValue } from "../codexModelOptions.ts";
import * as ThreadColdStorage from "../orchestration-v2/ThreadColdStorage.ts";

export class CodexUsageHistoryReadError extends Schema.TaggedError<CodexUsageHistoryReadError>()(
  "CodexUsageHistoryReadError",
  { requestedTurnCount: Schema.Number, cause: Schema.Defect() },
) {
  override get message(): string {
    return "Could not read historical Codex usage tiers.";
  }
}

const decodeSelection = Schema.decodeUnknownOption(Schema.fromJsonString(ModelSelection));
const encodeTurnIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

const TURN_TABLES = [
  "orchestration_v2_projection_provider_turns",
  "orchestration_v2_projection_run_attempts",
];

interface StoredTurn {
  readonly provider_turn_id: string;
  /** Null when the turn has no attempt, which leaves nothing to price it by. */
  readonly thread_id: string | null;
  readonly native_thread_id: string | null;
  readonly native_turn_id: string;
  readonly selection_json: string | null;
}

export interface CodexUsageHistoryRequest {
  readonly sessionId: string;
  readonly nativeTurnId: string;
  readonly model: string;
}

export class CodexUsageHistory extends Context.Service<
  CodexUsageHistory,
  {
    readonly resolve: (
      requests: readonly CodexUsageHistoryRequest[],
    ) => Effect.Effect<
      ReadonlyMap<CodexUsageHistoryRequest, UsageSpeed>,
      CodexUsageHistoryReadError
    >;
  }
>()("t3/usage/CodexUsageHistory") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const coldStorage = yield* ThreadColdStorage.ThreadColdStorage;
  const resolve = Effect.fn("CodexUsageHistory.resolve")(function* (
    requests: readonly CodexUsageHistoryRequest[],
  ) {
    const resolved = new Map<CodexUsageHistoryRequest, UsageSpeed>();
    if (requests.length === 0) return resolved;
    const turnIdsJson = encodeTurnIds([
      ...new Set(requests.map((request) => request.nativeTurnId)),
    ]);

    // A thread that is changing storage has only part of its rows here, so its turns match no attempt.
    const matched = sql`matched AS MATERIALIZED (
        SELECT
          turn.provider_turn_id AS provider_turn_id,
          attempt.thread_id AS thread_id,
          attempt.run_id AS run_id,
          attempt.attempt_id AS attempt_id,
          json_extract(attempt.payload_json, '$.nativeThreadId') AS native_thread_id,
          json_extract(turn.payload_json, '$.nativeTurnRef.nativeId') AS native_turn_id
        FROM orchestration_v2_projection_provider_turns AS turn
        LEFT JOIN thread_archive_manifests AS moving
          ON moving.thread_id = turn.thread_id
          AND moving.status = 'moving'
        LEFT JOIN orchestration_v2_projection_run_attempts AS attempt
          ON attempt.attempt_id = turn.run_attempt_id
          AND attempt.thread_id = turn.thread_id
          AND attempt.provider_thread_id = turn.provider_thread_id
          AND moving.thread_id IS NULL
        WHERE json_extract(turn.payload_json, '$.nativeTurnRef.driver') = 'codex'
          AND json_extract(turn.payload_json, '$.nativeTurnRef.nativeId') IN (
            SELECT value FROM json_each(${turnIdsJson})
          )
      )`;
    const readColdTurns = (cold: ThreadColdStorage.ColdRows) =>
      sql<StoredTurn>`
        ${cold.shadow}, ${matched}
        SELECT provider_turn_id, thread_id, native_thread_id, native_turn_id, NULL AS selection_json
        FROM matched
      `.pipe(NodeSqliteClient.readOnly);
    // The first running event for this attempt precedes any steering changes
    // to the selection. A missing selection there must not fall through to a later event.
    const readTurns = (cold?: ThreadColdStorage.ColdRows) =>
      sql<StoredTurn>`
      ${cold === undefined ? sql`WITH` : sql`${cold.shadow},`} ${matched},
      matched_streams AS MATERIALIZED (
        SELECT DISTINCT thread_id
        FROM matched
        WHERE thread_id IS NOT NULL
      ),
      first_running_selections AS MATERIALIZED (
        SELECT
          thread_id,
          run_id,
          attempt_id,
          selection_json
        FROM (
          SELECT
            event.stream_id AS thread_id,
            json_extract(event.payload_json, '$.id') AS run_id,
            json_extract(event.payload_json, '$.activeAttemptId') AS attempt_id,
            json_extract(event.payload_json, '$.modelSelection') AS selection_json,
            ROW_NUMBER() OVER (
              PARTITION BY
                event.stream_id,
                json_extract(event.payload_json, '$.id'),
                json_extract(event.payload_json, '$.activeAttemptId')
              ORDER BY event.sequence ASC
            ) AS rn
          FROM matched_streams
          -- Force matched_streams outer so SQLite seeks each matched thread's run.updated events.
          CROSS JOIN orchestration_events AS event
            ${cold === undefined ? sql`INDEXED BY orchestration_events_v2_run_updated_idx` : sql``}
          WHERE event.aggregate_kind = 'thread'
            AND event.stream_id = matched_streams.thread_id
            AND event.application_event_version = 2
            AND event.event_type = 'run.updated'
            AND json_extract(event.payload_json, '$.status') = 'running'
            AND json_extract(event.payload_json, '$.activeAttemptId') IN (
              SELECT attempt_id FROM matched WHERE attempt_id IS NOT NULL
            )
        )
        WHERE rn = 1
      )
      SELECT
        matched.provider_turn_id,
        matched.thread_id,
        matched.native_thread_id,
        matched.native_turn_id,
        first_running_selections.selection_json
      FROM matched
      LEFT JOIN first_running_selections
        ON first_running_selections.thread_id = matched.thread_id
        AND first_running_selections.run_id = matched.run_id
        AND first_running_selections.attempt_id = matched.attempt_id
    `.pipe(NodeSqliteClient.readOnly);
    const { hot, cold } = yield* Effect.all({
      hot: readTurns(),
      // Every stored thread, not only likely owners: a copy of a turn ID in any of them makes it
      // ambiguous, and only an attempt still names a session its thread has since left.
      cold: Effect.map(
        coldStorage.readCold(TURN_TABLES, readColdTurns, { includeMoving: true }),
        (batches) => batches.flat(),
      ),
    }).pipe(
      Effect.mapError(
        (cause) => new CodexUsageHistoryReadError({ requestedTurnCount: requests.length, cause }),
      ),
    );
    // A thread can turn cold between the two reads. Its stored copy is the complete one.
    const turns = new Map([...hot, ...cold].map((turn) => [turn.provider_turn_id, turn]));

    // Keep duplicates ambiguous even when an attempt is missing or its destination differs.
    const byNativeTurn = new Map<string, StoredTurn | null>();
    for (const turn of turns.values()) {
      byNativeTurn.set(turn.native_turn_id, byNativeTurn.has(turn.native_turn_id) ? null : turn);
    }
    const matches = requests.flatMap((request) => {
      const turn = byNativeTurn.get(request.nativeTurnId);
      return turn && turn.native_thread_id === request.sessionId ? [{ request, turn }] : [];
    });

    // Events are the bulk of a conversation, so only threads that hold a match open theirs.
    const coldTurns = new Set(cold);
    const coldThreadIds = [
      ...new Set(
        matches.flatMap(({ turn }) =>
          coldTurns.has(turn) && turn.thread_id !== null ? [turn.thread_id] : [],
        ),
      ),
    ];
    const coldSelections =
      coldThreadIds.length === 0
        ? []
        : yield* coldStorage
            .readCold([...TURN_TABLES, "orchestration_events"], readTurns, {
              among: coldThreadIds,
              keep: { orchestration_events: (row) => row.event_type === "run.updated" },
            })
            .pipe(
              Effect.catch((cause) =>
                Effect.logWarning("Could not read the speed tiers of cold Codex turns", {
                  cause,
                }).pipe(Effect.as([])),
              ),
            );
    const selections = new Map(
      [...hot, ...coldSelections.flat()].map((turn) => [
        turn.provider_turn_id,
        turn.selection_json,
      ]),
    );

    for (const { request, turn } of matches) {
      const selection = decodeSelection(selections.get(turn.provider_turn_id));
      if (Option.isNone(selection) || selection.value.model !== request.model) continue;
      if (
        selection.value.options?.some(
          (option) => option.id === "serviceTier" && typeof option.value !== "string",
        )
      )
        continue;
      const tier = getCodexServiceTierOptionValue(selection.value);
      if (tier === "fast" || tier === "priority") resolved.set(request, "fast");
      else if (tier === "ultrafast") resolved.set(request, "ultrafast");
      else if (tier === undefined || tier === "default" || tier === "standard") {
        resolved.set(request, "standard");
      }
    }
    return resolved;
  });
  return CodexUsageHistory.of({ resolve });
});

export const layer = Layer.effect(CodexUsageHistory, make);
