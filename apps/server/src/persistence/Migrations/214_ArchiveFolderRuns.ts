import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE INDEX idx_thread_archive_folder_runs
    ON thread_archive_manifests(
      status,
      CASE WHEN json_valid(shell_json) THEN json_extract(shell_json, '$.folderRuns.until') END,
      updated_at
    )
    WHERE status IN ('moving', 'cold')
  `;
});
