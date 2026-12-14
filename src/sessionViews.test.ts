import { assert, test } from "vite-plus/test";

import { buildSessionViewsSql, isSessionTableName } from "./sessionViews.ts";

// セグメントがない場合でも、各生ビューを空のビューとして作る
test("buildSessionViewsSql はセグメントがないテーブルに空のビューを作る", () => {
  const statements = buildSessionViewsSql({});
  // 生ビュー 8 個 + sessions + connections + 追記専用テーブル 6 個
  assert.equal(statements.length, 16);
  for (const statement of statements) {
    assert.match(statement, /CREATE OR REPLACE VIEW/u);
  }
  const sessionEventsView = statements.find((statement) =>
    statement.includes('VIEW "session_events"'),
  );
  assert.ok(sessionEventsView !== undefined);
  assert.ok(sessionEventsView.includes("WHERE false"));
  assert.ok(sessionEventsView.includes('CAST(NULL AS BIGINT) AS "session_db_id"'));
});

// セグメントがある場合は read_parquet で Parquet を直接読む
test("buildSessionViewsSql はセグメントがあるテーブルに read_parquet のビューを作る", () => {
  const statements = buildSessionViewsSql({
    session_events: ["segment-a.parquet"],
    webrtc_stats: ["segment-b.parquet", "segment-c.parquet"],
  });
  const sessionEventsView = statements.find((statement) =>
    statement.includes('VIEW "session_events"'),
  );
  assert.ok(sessionEventsView !== undefined);
  assert.ok(sessionEventsView.includes("read_parquet(['segment-a.parquet']"));
  assert.ok(sessionEventsView.includes("union_by_name = true"));
  // Ake が追加する _ake_partition_start_ms を取り込まないよう、宣言したカラムだけを読む
  assert.ok(
    sessionEventsView.includes(
      'SELECT "session_db_id", "version", "recorded_at_ms", "kind", "deleted"',
    ),
  );
  assert.ok(!sessionEventsView.includes("_ake_partition_start_ms"));
  assert.ok(!sessionEventsView.includes("SELECT *"));

  const statsView = statements.find((statement) => statement.includes('VIEW "webrtc_stats_raw"'));
  assert.ok(statsView !== undefined);
  assert.ok(statsView.includes("read_parquet(['segment-b.parquet', 'segment-c.parquet']"));
  assert.ok(statsView.includes('SELECT "id", "session_db_id", "session_id"'));
  assert.ok(!statsView.includes("_ake_partition_start_ms"));
  assert.ok(!statsView.includes("SELECT *"));
});

// ファイル名のシングルクォートは SQL の文字列リテラルとしてエスケープする
test("buildSessionViewsSql はファイル名のシングルクォートをエスケープする", () => {
  const statements = buildSessionViewsSql({
    session_events: ["it's-a-segment.parquet"],
  });
  const sessionEventsView = statements.find((statement) =>
    statement.includes('VIEW "session_events"'),
  );
  assert.ok(sessionEventsView !== undefined);
  assert.ok(sessionEventsView.includes("'it''s-a-segment.parquet'"));
});

// sessions ビューはイベント行から最新状態を再構築し、削除済みを除外する
test("buildSessionViewsSql の sessions ビューは最新状態を再構築して削除済みを除外する", () => {
  const statements = buildSessionViewsSql({});
  const sessionsView = statements.find((statement) => statement.includes("VIEW sessions AS"));
  assert.ok(sessionsView !== undefined);
  assert.ok(sessionsView.includes("arg_max(channel_id, version)"));
  assert.ok(sessionsView.includes("max(CASE WHEN deleted THEN 1 ELSE 0 END)"));
  assert.ok(sessionsView.includes("WHERE deleted = 0"));
  // E2E ヘルパーが sessions.connection_id を参照するため、外側の SELECT でも公開する
  const outerSelect = sessionsView.slice(sessionsView.lastIndexOf("SELECT"));
  assert.ok(outerSelect.includes("connection_id"));
});

// 追記専用テーブルのビューは削除済みセッションの行を除外する
test("buildSessionViewsSql の追記専用ビューは削除済みセッションを除外する", () => {
  const statements = buildSessionViewsSql({});
  for (const view of [
    "webrtc_stats",
    "timeline_messages",
    "notify_messages",
    "signaling_messages",
    "log_messages",
    "push_messages",
  ]) {
    const statement = statements.find((candidate) => candidate.includes(`VIEW ${view} AS`));
    assert.ok(statement !== undefined);
    assert.ok(statement.includes("session_db_id IN (SELECT id FROM sessions)"));
  }
});

// Ake のテーブル名だけを認識する
test("isSessionTableName は Ake のテーブル名だけを true にする", () => {
  assert.equal(isSessionTableName("session_events"), true);
  assert.equal(isSessionTableName("webrtc_stats"), true);
  assert.equal(isSessionTableName("sessions"), false);
  assert.equal(isSessionTableName("unknown"), false);
});
