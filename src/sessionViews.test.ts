import { assert, test } from "vite-plus/test";

import { buildConnectionsView, buildSessionsView } from "./sessionViews.ts";
import type { ConnectionEventRow, SessionEventRow } from "./sessionViews.ts";

/**
 * イベント行から最新状態を再構築するテスト
 *
 * sessions / connections は追記専用で、カラムごとに version が最大の非 NULL 値が
 * 最新状態になる。started_at_ms は最小、ended_at_ms は最大、deleted は一度でも true
 * なら削除済みとして扱う。
 */

// 最新の非 NULL 値と最小・最大の時刻を採用し、削除済みを除外する
test("buildSessionsView は version ごとの最新の非 NULL 値と時刻の範囲からセッションを組み立てる", () => {
  const rows: SessionEventRow[] = [
    {
      session_db_id: 1n,
      version: 1n,
      deleted: false,
      channel_id: "channel-a",
      role: "sendrecv",
      session_id: null,
      connection_id: null,
      started_at_ms: 1000,
      ended_at_ms: null,
    },
    {
      session_db_id: 1n,
      version: 2n,
      deleted: false,
      channel_id: null,
      role: "sendrecv",
      session_id: "session-a",
      connection_id: "connection-a",
      started_at_ms: 1100,
      ended_at_ms: 5000,
    },
    {
      session_db_id: 1n,
      version: 3n,
      deleted: false,
      channel_id: "channel-b",
      role: null,
      session_id: null,
      connection_id: null,
      started_at_ms: null,
      ended_at_ms: 4000,
    },
  ];
  assert.deepEqual(buildSessionsView(rows), [
    {
      id: 1,
      session_id: "session-a",
      channel_id: "channel-b",
      role: "sendrecv",
      connection_id: "connection-a",
      started_at_ms: 1000,
      ended_at_ms: 5000,
    },
  ]);
});

// tombstone が追記されたセッションは一覧から除外する
test("buildSessionsView は deleted が一度でも true になったセッションを除外する", () => {
  const rows: SessionEventRow[] = [
    {
      session_db_id: 2n,
      version: 1n,
      deleted: false,
      channel_id: "channel",
      role: "sendonly",
      session_id: "session",
      connection_id: "connection",
      started_at_ms: 1000,
      ended_at_ms: 2000,
    },
    {
      session_db_id: 2n,
      version: 2n,
      deleted: true,
      channel_id: null,
      role: null,
      session_id: null,
      connection_id: null,
      started_at_ms: null,
      ended_at_ms: null,
    },
  ];
  assert.deepEqual(buildSessionsView(rows), []);
});

// 接続の最新状態を組み立て、削除済みセッションに属する接続は除外する
test("buildConnectionsView は接続の最新状態を組み立てて削除済みセッションを除外する", () => {
  const rows: ConnectionEventRow[] = [
    {
      connection_db_id: 10n,
      session_db_id: 1n,
      version: 1n,
      session_id: "session-a",
      connection_id: "connection-a",
      sora_client_id: "client-a",
      channel_id: "channel-a",
      signaling_url: "wss://example.com/signaling",
      started_at_ms: 1000,
      ended_at_ms: null,
    },
    {
      connection_db_id: 10n,
      session_db_id: 1n,
      version: 2n,
      session_id: null,
      connection_id: "connection-a",
      sora_client_id: null,
      channel_id: null,
      signaling_url: null,
      started_at_ms: null,
      ended_at_ms: 3000,
    },
    {
      connection_db_id: 11n,
      session_db_id: 2n,
      version: 1n,
      session_id: "session-b",
      connection_id: "connection-b",
      sora_client_id: "client-b",
      channel_id: "channel-b",
      signaling_url: null,
      started_at_ms: 2000,
      ended_at_ms: 4000,
    },
  ];
  assert.deepEqual(buildConnectionsView(rows, new Set([1])), [
    {
      id: 10,
      session_db_id: 1,
      session_id: "session-a",
      connection_id: "connection-a",
      sora_client_id: "client-a",
      channel_id: "channel-a",
      signaling_url: "wss://example.com/signaling",
      started_at_ms: 1000,
      ended_at_ms: 3000,
    },
  ]);
});
