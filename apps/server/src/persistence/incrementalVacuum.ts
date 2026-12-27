import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { WAL_SIZE_LIMIT_BYTES } from "./Sqlite.ts";

// Every batch is a commit and a rest, and Windows rounds a short rest up to about 15 ms. Freeing a page can
// take 0.02 ms or over 1 ms, so batches grow only while they hold the writer briefly.
export const RECLAIM_MIN_BATCH_SIZE = 4;
const RECLAIM_MAX_BATCH_SIZE = 64;
const RECLAIM_BATCH_TARGET_MS = 4;
// Bounds a pass on a slow disk. A backlog has no bound: it has to drain.
const RECLAIM_PASS_BUDGET_NANOS = 1_000_000_000n;
// Resting 3x as long as a batch took holds the writer 25% of the time.
const RECLAIM_REST_FACTOR = 3;

// Periodic and lifecycle passes share the same writer, including attached databases.
const vacuumPermits = new WeakMap<SqlClient.SqlClient, Semaphore.Semaphore>();

export const makeIncrementalVacuum = Effect.fn("Sqlite.makeIncrementalVacuum")(function* ({
  schema,
  dbPath,
  plan,
  publishStatus = Effect.void,
}: {
  readonly schema: "main" | "cold_archive";
  readonly dbPath: string;
  /** `bounded` passes speed up on a fast disk and stop after a time budget; others drain steadily. */
  readonly plan: Effect.Effect<
    { readonly pages: number; readonly bounded: boolean },
    SqlError.SqlError,
    Scope.Scope
  >;
  readonly publishStatus?: Effect.Effect<void>;
}) {
  const sql = yield* SqlClient.SqlClient;
  const fs = yield* FileSystem.FileSystem;
  const permit = vacuumPermits.get(sql) ?? Semaphore.makeUnsafe(1);
  vacuumPermits.set(sql, permit);
  // SQLite keeps the WAL beside the resolved file, not beside a symlink to it.
  const walPath = `${yield* fs.realPath(dbPath).pipe(Effect.orElseSucceed(() => dbPath))}-wal`;
  const walOverLimit = fs.stat(walPath).pipe(
    Effect.map((wal) => Number(wal.size) > WAL_SIZE_LIMIT_BYTES),
    Effect.orElseSucceed(() => false),
  );

  return Effect.suspend(() => {
    let reclaimed = 0;
    // Waiting for the writer is interruptible. Once posted, count the completed write before stopping.
    const reclaimBatch = Effect.fnUntraced(function* (pages: number) {
      const writer = yield* sql.reserve;
      const startedAt = yield* Clock.monotonicTimeNanos;
      const freed = yield* writer
        .execute(`PRAGMA ${schema}.incremental_vacuum(${pages})`, [], undefined)
        .pipe(
          Effect.map((rows) => {
            reclaimed += rows.length;
            return rows.length;
          }),
          Effect.uninterruptible,
        );
      const heldMs = Number((yield* Clock.monotonicTimeNanos) - startedAt) / 1_000_000;
      return { freed, heldMs };
    }, Effect.scoped);
    // Keep other vacuum batches out during the rest, but release the writer for foreground work.
    const pacedBatch = Effect.fnUntraced(function* (pages: number) {
      const { freed, heldMs } = yield* reclaimBatch(pages);
      if (freed > 0) yield* Effect.sleep(Math.max(2, heldMs * RECLAIM_REST_FACTOR));
      return { freed, heldMs };
    }, permit.withPermit);
    return Effect.gen(function* () {
      const { pages: limit, bounded } = yield* plan;
      const startedAt = yield* Clock.monotonicTimeNanos;
      let batchSize = RECLAIM_MIN_BATCH_SIZE;
      let publishedAt = startedAt;
      let walCheckedAt: bigint | undefined;
      while (reclaimed < limit) {
        const now = yield* Clock.monotonicTimeNanos;
        if (bounded && now - startedAt >= RECLAIM_PASS_BUDGET_NANOS) break;
        // Giving back a backlog can take hours. Settings shows it shrink.
        if (now - publishedAt >= 60_000_000_000n) {
          yield* publishStatus;
          publishedAt = now;
        }
        const batch = Math.min(batchSize, limit - reclaimed);
        // A foreground write can reuse free pages between batches.
        const { freed, heldMs } = yield* pacedBatch(batch);
        if (freed < batch) break;
        // Draining a backlog faster hands one checkpoint more pages, and writes can wait seconds for its sync.
        // Doubling a batch about doubles its hold, so grow only from under half the target.
        if (bounded && heldMs < RECLAIM_BATCH_TARGET_MS / 2) {
          batchSize = Math.min(RECLAIM_MAX_BATCH_SIZE, batchSize * 2);
        } else if (heldMs > RECLAIM_BATCH_TARGET_MS) {
          batchSize = Math.max(RECLAIM_MIN_BATCH_SIZE, batchSize / 2);
        }
        // While a reader holds a snapshot, as the launcher's backup before an update does, the WAL only
        // grows. Checked after a batch, because it takes a commit to shrink the file once the reader ends.
        if (walCheckedAt === undefined || now - walCheckedAt >= 1_000_000_000n) {
          walCheckedAt = now;
          if (reclaimed < limit && (yield* walOverLimit)) {
            return { bounded, reclaimed, walPaused: true };
          }
        }
      }
      return { bounded, reclaimed, walPaused: false };
    }).pipe(
      Effect.scoped,
      Effect.ensuring(
        Effect.suspend(() => Effect.annotateCurrentSpan("db.reclaimed_pages", reclaimed)),
      ),
      // The pass owns the span; tracing each batch floods the server trace.
      Effect.withTracerEnabled(false),
      Effect.withSpan("DatabaseStorage.reclaim", { attributes: { "db.schema": schema } }),
    );
  });
});
