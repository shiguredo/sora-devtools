// Ake の Parquet セグメントを DuckDB-Wasm で読むためのビュー定義
//
// Ake は追記専用のため、sessions / connections はイベント行から最新状態を再構築する。
// webrtc_stats とメッセージは追記専用の行をそのままビューにするが、削除済みセッションに
// 属する行は sessions ビューとの結合で除外する。

import type { Schema } from "@shiguredo/ake";

import {
  CONNECTION_EVENTS_SCHEMA,
  LOG_MESSAGES_SCHEMA,
  NOTIFY_MESSAGES_SCHEMA,
  PUSH_MESSAGES_SCHEMA,
  SESSION_EVENTS_SCHEMA,
  SIGNALING_MESSAGES_SCHEMA,
  TIMELINE_MESSAGES_SCHEMA,
  WEBRTC_STATS_SCHEMA,
} from "@/sessionStorage";
import type { SessionTableName } from "@/sessionStorage";

// Ake のテーブル 1 つ分の定義
interface RawTableDefinition {
  readonly table: SessionTableName;
  // DuckDB 上で Parquet をそのまま読むビューの名前
  readonly rawView: string;
  readonly schema: Schema;
}

// DuckDB 上に作る生ビューの定義。作成順は依存関係を持たない順にしている
const RAW_TABLE_DEFINITIONS: readonly RawTableDefinition[] = [
  {
    table: "session_events",
    rawView: "session_events",
    schema: SESSION_EVENTS_SCHEMA,
  },
  {
    table: "connection_events",
    rawView: "connection_events",
    schema: CONNECTION_EVENTS_SCHEMA,
  },
  {
    table: "webrtc_stats",
    rawView: "webrtc_stats_raw",
    schema: WEBRTC_STATS_SCHEMA,
  },
  {
    table: "timeline_messages",
    rawView: "timeline_messages_raw",
    schema: TIMELINE_MESSAGES_SCHEMA,
  },
  {
    table: "notify_messages",
    rawView: "notify_messages_raw",
    schema: NOTIFY_MESSAGES_SCHEMA,
  },
  {
    table: "signaling_messages",
    rawView: "signaling_messages_raw",
    schema: SIGNALING_MESSAGES_SCHEMA,
  },
  {
    table: "log_messages",
    rawView: "log_messages_raw",
    schema: LOG_MESSAGES_SCHEMA,
  },
  {
    table: "push_messages",
    rawView: "push_messages_raw",
    schema: PUSH_MESSAGES_SCHEMA,
  },
];

// sessions ビュー。イベント行から最新の状態を再構築し、削除済みを除外する
const SESSIONS_VIEW_SQL = `
CREATE OR REPLACE VIEW sessions AS
WITH aggregated AS (
  SELECT
    session_db_id AS id,
    arg_max(channel_id, version) FILTER (WHERE channel_id IS NOT NULL) AS channel_id,
    arg_max(role, version) FILTER (WHERE role IS NOT NULL) AS role,
    arg_max(session_id, version) FILTER (WHERE session_id IS NOT NULL) AS session_id,
    arg_max(connection_id, version) FILTER (WHERE connection_id IS NOT NULL) AS connection_id,
    arg_max(metadata_json, version) FILTER (WHERE metadata_json IS NOT NULL) AS metadata_json,
    min(started_at_ms) FILTER (WHERE started_at_ms IS NOT NULL) AS started_at_ms,
    max(ended_at_ms) FILTER (WHERE ended_at_ms IS NOT NULL) AS ended_at_ms,
    max(CASE WHEN deleted THEN 1 ELSE 0 END) AS deleted
  FROM session_events
  GROUP BY session_db_id
)
SELECT
  id,
  session_id,
  channel_id,
  role,
  connection_id,
  CAST(epoch_ms(CAST(started_at_ms AS BIGINT)) AS VARCHAR) AS started_at,
  CAST(epoch_ms(CAST(ended_at_ms AS BIGINT)) AS VARCHAR) AS ended_at,
  started_at_ms,
  ended_at_ms,
  metadata_json,
  deleted
FROM aggregated
WHERE deleted = 0
`;

// connections ビュー。イベント行から最新の状態を再構築し、削除済みセッションを除外する
const CONNECTIONS_VIEW_SQL = `
CREATE OR REPLACE VIEW connections AS
WITH aggregated AS (
  SELECT
    connection_db_id AS id,
    arg_max(session_db_id, version) AS session_db_id,
    arg_max(session_id, version) FILTER (WHERE session_id IS NOT NULL) AS session_id,
    arg_max(connection_id, version) FILTER (WHERE connection_id IS NOT NULL) AS connection_id,
    arg_max(sora_client_id, version) FILTER (WHERE sora_client_id IS NOT NULL) AS sora_client_id,
    arg_max(channel_id, version) FILTER (WHERE channel_id IS NOT NULL) AS channel_id,
    arg_max(signaling_url, version) FILTER (WHERE signaling_url IS NOT NULL) AS signaling_url,
    min(started_at_ms) FILTER (WHERE started_at_ms IS NOT NULL) AS started_at_ms,
    max(ended_at_ms) FILTER (WHERE ended_at_ms IS NOT NULL) AS ended_at_ms
  FROM connection_events
  GROUP BY connection_db_id
)
SELECT
  id,
  session_db_id,
  session_id,
  connection_id,
  sora_client_id,
  channel_id,
  signaling_url,
  CAST(epoch_ms(CAST(started_at_ms AS BIGINT)) AS VARCHAR) AS started_at,
  CAST(epoch_ms(CAST(ended_at_ms AS BIGINT)) AS VARCHAR) AS ended_at,
  started_at_ms,
  ended_at_ms
FROM aggregated
WHERE session_db_id IN (SELECT id FROM sessions)
`;

// 追記専用テーブルの最終ビュー。削除済みセッションの行を除外する
const FILTERED_VIEW_SQL: readonly string[] = [
  `
CREATE OR REPLACE VIEW webrtc_stats AS
SELECT * FROM webrtc_stats_raw
WHERE session_db_id IN (SELECT id FROM sessions)
`,
  `
CREATE OR REPLACE VIEW timeline_messages AS
SELECT * FROM timeline_messages_raw
WHERE session_db_id IN (SELECT id FROM sessions)
`,
  `
CREATE OR REPLACE VIEW notify_messages AS
SELECT * FROM notify_messages_raw
WHERE session_db_id IN (SELECT id FROM sessions)
`,
  `
CREATE OR REPLACE VIEW signaling_messages AS
SELECT * FROM signaling_messages_raw
WHERE session_db_id IN (SELECT id FROM sessions)
`,
  `
CREATE OR REPLACE VIEW log_messages AS
SELECT * FROM log_messages_raw
WHERE session_db_id IN (SELECT id FROM sessions)
`,
  `
CREATE OR REPLACE VIEW push_messages AS
SELECT * FROM push_messages_raw
WHERE session_db_id IN (SELECT id FROM sessions)
`,
];

// Ake のカラム型を DuckDB の型名にする
function duckdbTypeOf(type: string): string {
  const base = type.endsWith("?") ? type.slice(0, -1) : type;
  if (base === "boolean") {
    return "BOOLEAN";
  }
  if (base === "int32") {
    return "INTEGER";
  }
  if (base === "int64") {
    return "BIGINT";
  }
  if (base === "float32") {
    return "REAL";
  }
  if (base === "float64") {
    return "DOUBLE";
  }
  if (base === "binary") {
    return "BLOB";
  }
  if (base === "string") {
    return "VARCHAR";
  }
  throw new Error(`Unsupported Ake column type: ${type}`);
}

// SQL の識別子を引用する
function quoteIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

// SQL の文字列リテラルを作る
function quoteString(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

// セグメントがないテーブルの空ビューを作る
function buildEmptyRawViewSql(definition: RawTableDefinition): string {
  const columns = Object.entries(definition.schema)
    .map(([name, type]) => `CAST(NULL AS ${duckdbTypeOf(type)}) AS ${quoteIdentifier(name)}`)
    .join(", ");
  return `CREATE OR REPLACE VIEW ${quoteIdentifier(definition.rawView)} AS SELECT ${columns} WHERE false`;
}

// セグメントがあるテーブルの生ビューを作る
function buildRawViewSql(
  definition: RawTableDefinition,
  registeredNames: readonly string[],
): string {
  const source = registeredNames.map((name) => quoteString(name)).join(", ");
  // スキーマはセグメントごとに決まるため、カラム名で突き合わせて読む
  // Ake はユーザーのカラムの後ろに `_ake_partition_start_ms` を追加するため、
  // 宣言したカラムだけを明示して読む
  const columns = Object.keys(definition.schema)
    .map((name) => quoteIdentifier(name))
    .join(", ");
  return `CREATE OR REPLACE VIEW ${quoteIdentifier(definition.rawView)} AS SELECT ${columns} FROM read_parquet([${source}], union_by_name = true)`;
}

// 生テーブルごとの、DuckDB に登録済みの Parquet ファイル名
export type SessionTableFiles = Partial<Record<SessionTableName, readonly string[]>>;

// Ake の Parquet ファイルから DuckDB のビューを作る SQL を組み立てる
//
// 生ビューをすべて作ってから、sessions / connections と削除済みセッションを除外する
// 追記専用テーブルのビューを作る。
export function buildSessionViewsSql(files: SessionTableFiles): string[] {
  const statements: string[] = [];
  for (const definition of RAW_TABLE_DEFINITIONS) {
    const registeredNames = files[definition.table] ?? [];
    if (registeredNames.length === 0) {
      statements.push(buildEmptyRawViewSql(definition));
    } else {
      statements.push(buildRawViewSql(definition, registeredNames));
    }
  }
  statements.push(SESSIONS_VIEW_SQL, CONNECTIONS_VIEW_SQL, ...FILTERED_VIEW_SQL);
  return statements;
}

// Ake のテーブル名かどうかを判定する
export function isSessionTableName(name: string): name is SessionTableName {
  return RAW_TABLE_DEFINITIONS.some((definition) => definition.table === name);
}
