import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE INDEX orchestration_v2_effect_outbox_failed_cascade_idx
    ON orchestration_v2_effect_outbox (effect_type)
    WHERE status = 'failed' AND effect_type = 'subagent-threads.cascade'
  `;
});
