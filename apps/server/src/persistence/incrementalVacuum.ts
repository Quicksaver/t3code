import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { WAL_SIZE_LIMIT_BYTES } from "./Sqlite.ts";

// A bigger batch costs about as much per page and only makes foreground writes wait longer.
export const RECLAIM_BATCH_SIZE = 4;
// Freeing a page can take 0.02 ms or over 1 ms. Resting 3x as long holds the writer 25% of the time.
const RECLAIM_REST_FACTOR = 3;

// Periodic and lifecycle passes share the same writer, including attached databases.
const vacuumPermits = new WeakMap<SqlClient.SqlClient, Semaphore.Semaphore>();

export const makeIncrementalVacuum = Effect.fn("Sqlite.makeIncrementalVacuum")(function* ({
  schema,
  dbPath,
  pageLimit,
  publishStatus = Effect.void,
}: {
  readonly schema: "main" | "cold_archive";
  readonly dbPath: string;
  readonly pageLimit: Effect.Effect<number, SqlError.SqlError>;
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
      return freed;
    }, permit.withPermit);
    return Effect.gen(function* () {
      const limit = yield* pageLimit;
      let publishedAt = yield* Clock.monotonicTimeNanos;
      let walCheckedAt: bigint | undefined;
      while (reclaimed < limit) {
        const now = yield* Clock.monotonicTimeNanos;
        // Giving back a backlog can take hours. Settings shows it shrink.
        if (now - publishedAt >= 60_000_000_000n) {
          yield* publishStatus;
          publishedAt = now;
        }
        const batch = Math.min(RECLAIM_BATCH_SIZE, limit - reclaimed);
        // A foreground write can reuse free pages between batches.
        if ((yield* pacedBatch(batch)) < batch) break;
        // While a reader holds a snapshot, as the launcher's backup before an update does, the WAL only
        // grows. Checked after a batch, because it takes a commit to shrink the file once the reader ends.
        if (walCheckedAt === undefined || now - walCheckedAt >= 1_000_000_000n) {
          walCheckedAt = now;
          if (reclaimed < limit && (yield* walOverLimit)) return "wal-paused" as const;
        }
      }
      return "done" as const;
    }).pipe(
      Effect.ensuring(
        Effect.suspend(() => Effect.annotateCurrentSpan("db.reclaimed_pages", reclaimed)),
      ),
      // The pass owns the span; tracing each batch floods the server trace.
      Effect.withTracerEnabled(false),
      Effect.withSpan("DatabaseStorage.reclaim", { attributes: { "db.schema": schema } }),
    );
  });
});
