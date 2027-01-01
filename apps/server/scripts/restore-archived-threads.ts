// Temporary, offline conversion of published fork archives. See FORK.md.
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
// oxlint-disable effecttsgo/node-builtin-import -- Synchronous offline recovery under one exclusive SQLite lock.
import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeZlib from "node:zlib";
import * as NodeProcess from "node:process";
import { cjkSearchPairs, readableSearchText } from "../src/orchestration-v2/messageSearchIndex.ts";
import { isInlineWorkOutput } from "../src/orchestration-v2/ProjectionStore.ts";
import { stripUnservedToolOutputImageBytes } from "../src/orchestration-v2/toolOutputImageBytes.ts";

const tables = new Set([
  "orchestration_v2_projection_runs",
  "orchestration_v2_projection_run_attempts",
  "orchestration_v2_projection_nodes",
  "orchestration_v2_projection_provider_turns",
  "orchestration_v2_projection_runtime_requests",
  "orchestration_v2_projection_messages",
  "orchestration_v2_projection_plans",
  "orchestration_v2_projection_turn_items",
  "orchestration_v2_turn_item_positions",
  "orchestration_v2_projection_checkpoint_scopes",
  "orchestration_v2_projection_checkpoints",
  "orchestration_v2_projection_context_handoffs",
  "orchestration_events",
  "projection_thread_messages",
  "orchestration_command_receipts",
]);

// Removed by the published DropUnusedV1Projections migration.
const obsolete = new Set([
  "projection_thread_activities",
  "projection_thread_proposed_plans",
  "projection_turns",
  "projection_pending_approvals",
]);

type Row = Record<string, NodeSqlite.SQLInputValue>;

function upgrade(table: string, row: Row) {
  const raw = row.payload_json;
  if (typeof raw !== "string") return;
  if (table === "orchestration_v2_projection_messages" && row.streaming === 0) {
    const { text } = JSON.parse(raw) as { text?: string };
    if (typeof text === "string") {
      row.search_text = readableSearchText(text);
      row.cjk_bigrams = cjkSearchPairs(row.search_text ?? text);
    }
  }
  if (table === "orchestration_v2_projection_turn_items" && row.type === "dynamic_tool") {
    if (isInlineWorkOutput(raw)) row.inline_work_output = 1;
  } else if (
    table !== "orchestration_events" ||
    row.application_event_version !== 2 ||
    row.event_type !== "turn-item.updated"
  )
    return;
  if (raw.includes("image")) {
    const item = JSON.parse(raw) as OrchestrationV2TurnItem;
    if (item.type === "dynamic_tool") {
      const stripped = stripUnservedToolOutputImageBytes(item);
      if (item !== stripped) row.payload_json = JSON.stringify(stripped);
    }
  }
}

function restoreAttachment(dir: string, name: string, data: Buffer) {
  NodeAssert.ok(
    name && !/[\\/:\0]/.test(name) && name !== "." && name !== "..",
    "Unsafe attachment name",
  );
  NodeFS.mkdirSync(dir, { recursive: true });
  NodeAssert.ok(NodeFS.lstatSync(dir).isDirectory());
  const file = NodePath.join(dir, name);
  if (NodeFS.existsSync(file)) {
    NodeAssert.ok(
      NodeFS.lstatSync(file).isFile() && NodeFS.readFileSync(file).equals(data),
      `Attachment conflict: ${name}`,
    );
  } else {
    NodeFS.writeFileSync(file, data, { flag: "wx" });
  }
}

function restore(db: NodeSqlite.DatabaseSync, archive: NodeSqlite.DatabaseSync, dir: string) {
  const head = db
    .prepare(
      "SELECT migration_id, name FROM effect_sql_migrations ORDER BY migration_id DESC LIMIT 1",
    )
    .get();
  NodeAssert.ok(
    head?.migration_id === 214 && head.name === "ArchiveFolderRuns",
    "Expected fork schema 214",
  );
  NodeAssert.ok(
    !db
      .prepare(`SELECT 1 FROM orchestration_v2_effect_outbox
    WHERE effect_type IN ('thread.cold-archive', 'thread.storage-purge')
    AND status IN ('pending','running','failed') LIMIT 1`)
      .get(),
    "Finish pending storage work first",
  );
  NodeAssert.ok(
    !db
      .prepare(
        "SELECT 1 FROM thread_archive_manifests WHERE status NOT IN ('cold','purged','kept-hot') LIMIT 1",
      )
      .get(),
    "Finish pending restores first",
  );
  const manifests = db
    .prepare(`SELECT m.thread_id, m.archived_at, m.original_bytes, m.compressed_bytes,
      t.archived_at AS actual, t.deleted_at
    FROM thread_archive_manifests m LEFT JOIN orchestration_v2_projection_threads t USING(thread_id)
    WHERE m.status = 'cold'`)
    .all();
  if (manifests.length === 0) return { restored: 0 };
  const header = archive.prepare("SELECT * FROM archive_threads WHERE thread_id = ?");
  const chunks = archive.prepare(
    "SELECT * FROM archive_thread_chunks WHERE thread_id = ? ORDER BY chunk_index",
  );
  const inserts = new Map<string, NodeSqlite.StatementSync>();
  const totals = new Map<string, number>();
  let restored = 0;
  let files = 0;
  for (const manifest of manifests) {
    const id = manifest.thread_id;
    NodeAssert.ok(
      typeof id === "string" &&
        manifest.actual &&
        manifest.actual === manifest.archived_at &&
        manifest.deleted_at === null,
    );
    const bundle = header.get(id);
    NodeAssert.ok(
      bundle?.archive_version === 1 &&
        bundle.archived_at === manifest.archived_at &&
        bundle.original_bytes === manifest.original_bytes &&
        bundle.compressed_bytes === manifest.compressed_bytes,
      `Invalid archive header for ${id}`,
    );
    let index = 0;
    let original = 0;
    let compressed = 0;
    for (const chunk of chunks.iterate(id)) {
      const { kind, data } = chunk;
      NodeAssert.ok(
        typeof kind === "string" && data instanceof Uint8Array && chunk.chunk_index === index++,
      );
      const raw = NodeZlib.gunzipSync(data);
      original += raw.length;
      compressed += data.length;
      if (kind.startsWith("attachment:")) {
        NodeAssert.ok(chunk.row_count === 1);
        restoreAttachment(NodePath.join(dir, "attachments"), kind.slice("attachment:".length), raw);
        files++;
        continue;
      }
      NodeAssert.ok(kind.startsWith("table:"));
      const table = kind.slice(6);
      const rows = JSON.parse(raw.toString("utf8")) as Row[];
      NodeAssert.ok(Array.isArray(rows) && rows.length === chunk.row_count);
      if (obsolete.has(table)) continue;
      NodeAssert.ok(tables.has(table), `Unexpected table ${table}`);
      for (const row of rows) {
        NodeAssert.ok(
          (row.thread_id ?? row.stream_id ?? row.aggregate_id) === id,
          `Wrong thread in ${table}`,
        );
        upgrade(table, row);
        const columns = Object.keys(row);
        const key = table + ":" + columns.join(",");
        let insert = inserts.get(key);
        if (!insert) {
          NodeAssert.ok(columns.every((name) => /^[a-z_][a-z_0-9]*$/.test(name)));
          insert = db.prepare(
            `INSERT INTO ${table} (${columns.join(",")}) VALUES (${columns.map(() => "?").join(",")})`,
          );
          inserts.set(key, insert);
        }
        insert.run(
          ...columns.map((name) => {
            const value: unknown = row[name];
            if (
              value !== null &&
              typeof value === "object" &&
              "__t3_archive_binary_base64" in value
            ) {
              NodeAssert.ok(typeof value.__t3_archive_binary_base64 === "string");
              return Buffer.from(value.__t3_archive_binary_base64, "base64");
            }
            return row[name]!;
          }),
        );
      }
      totals.set(table, (totals.get(table) ?? 0) + rows.length);
    }
    NodeAssert.ok(
      original === manifest.original_bytes && compressed === manifest.compressed_bytes,
      `Incomplete bundle for ${id}`,
    );
    if (++restored % 1000 === 0)
      NodeProcess.stdout.write(`Restored ${restored}/${manifests.length}\n`);
  }
  db.exec("DELETE FROM thread_archive_manifests WHERE status IN ('cold','kept-hot')");
  return { restored, files, rows: Object.fromEntries(totals) };
}

const [flag, path, ...extra] = NodeProcess.argv.slice(2);
NodeAssert.ok(
  flag === "--offline-userdata" && path && !extra.length,
  "Specify --offline-userdata <stopped fork userdata directory>",
);
const dir = NodeFS.realpathSync(path);
const archive = new NodeSqlite.DatabaseSync(
  NodeFS.realpathSync(NodePath.join(dir, "archivev2.sqlite")),
  { readOnly: true },
);
const db = new NodeSqlite.DatabaseSync(NodeFS.realpathSync(NodePath.join(dir, "statev2.sqlite")));
try {
  archive.exec("BEGIN");
  db.exec("PRAGMA locking_mode=EXCLUSIVE; PRAGMA cache_size=-262144; BEGIN EXCLUSIVE");
  const result = restore(db, archive, dir);
  db.exec("COMMIT");
  NodeProcess.stdout.write(JSON.stringify(result) + "\n");
} finally {
  db.close();
  archive.close();
}
