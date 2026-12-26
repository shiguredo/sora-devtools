// @shiguredo/ake によるセッション永続化のストア管理
//
// Ake は OPFS に Parquet、IndexedDB に Iceberg のカタログを保存する。
// アプリは追記専用として扱い、行の更新・削除は行わない。
// sessions / connections の状態変化はイベント行の追記で表し、読み取り時に
// TypeScript のビューで最新状態を再構築する。削除は tombstone イベント、全履歴の削除は
// Store.destroy() による OPFS ディレクトリと IndexedDB カタログの削除で行う。

import { Store } from "@shiguredo/ake";
import type { DroppedRows, Schema, Table } from "@shiguredo/ake";

// OPFS 上に作るストアディレクトリの名前
export const SESSION_DIRECTORY = "sora-devtools-sessions";

// アプリ本体と E2E 用クライアントで共有するストア設定
// 同じディレクトリを開く場合、Ake はリテンションなどの設定が一致していることを要求する
const SESSION_STORE_OPTIONS = {
  directory: SESSION_DIRECTORY,
} as const;

// アプリのストアを開いているタブを調整するためのロック
// 履歴削除は、ほかのタブがストアを開いていないことをこのロックで確認してから行う
const STORE_OPEN_LOCK = "sora-devtools-sessions:open";
// 排他ロックの取得を待つ時間と再試行の間隔
const STORE_OPEN_LOCK_TIMEOUT_MS = 1000;
const STORE_OPEN_LOCK_RETRY_MS = 20;

// ロックを取得できない環境向けの、何もしない解放関数
const NOOP_RELEASE = (): void => {};

// sessions テーブルのイベント行
//
// kind は "started" / "identified" / "ended" / "deleted" のいずれかである。
// 更新は行の置き換えではなく、version を増やしたイベント行の追記で表す。
export const SESSION_EVENTS_SCHEMA = {
  session_db_id: "int64",
  version: "int64",
  recorded_at_ms: "float64",
  kind: "string",
  deleted: "boolean",
  channel_id: "string?",
  role: "string?",
  session_id: "string?",
  connection_id: "string?",
  started_at_ms: "float64?",
  ended_at_ms: "float64?",
  metadata_json: "string?",
} as const satisfies Schema;

// connections テーブルのイベント行
//
// kind は "started" / "ended" のいずれかである。
export const CONNECTION_EVENTS_SCHEMA = {
  connection_db_id: "int64",
  session_db_id: "int64",
  version: "int64",
  recorded_at_ms: "float64",
  kind: "string",
  session_id: "string?",
  connection_id: "string?",
  sora_client_id: "string?",
  channel_id: "string?",
  signaling_url: "string?",
  started_at_ms: "float64?",
  ended_at_ms: "float64?",
} as const satisfies Schema;

// WebRTC stats の行。stats は追記のみで更新しない
export const WEBRTC_STATS_SCHEMA = {
  id: "int64",
  session_db_id: "int64",
  session_id: "string?",
  connection_id: "string?",
  channel_id: "string",
  timestamp_ms: "float64",
  stats_type: "string",
  stats_id: "string",
  kind: "string?",
  ssrc: "int64?",
  track_identifier: "string?",
  transport_id: "string?",
  codec_id: "string?",
  mid: "string?",
  remote_id: "string?",
  packets_received: "int64?",
  packets_lost: "int64?",
  packets_sent: "int64?",
  bytes_received: "int64?",
  bytes_sent: "int64?",
  header_bytes_sent: "int64?",
  retransmitted_packets_sent: "int64?",
  retransmitted_bytes_sent: "int64?",
  total_packet_send_delay: "float64?",
  nack_count: "int64?",
  frame_width: "int32?",
  frame_height: "int32?",
  frames_per_second: "float64?",
  frames_received: "int64?",
  round_trip_time: "float64?",
  total_round_trip_time: "float64?",
  available_outgoing_bitrate: "float64?",
  available_incoming_bitrate: "float64?",
  local_candidate_id: "string?",
  remote_candidate_id: "string?",
  candidate_pair_state: "string?",
  nominated: "boolean?",
  selected_candidate_pair_id: "string?",
  raw_json: "string",
} as const satisfies Schema;

// timeline メッセージの行
export const TIMELINE_MESSAGES_SCHEMA = {
  id: "int64",
  session_db_id: "int64",
  connection_id: "string?",
  timestamp_ms: "float64",
  type: "string?",
  log_type: "string?",
  payload_json: "string",
} as const satisfies Schema;

// notify メッセージの行
export const NOTIFY_MESSAGES_SCHEMA = {
  id: "int64",
  session_db_id: "int64",
  connection_id: "string?",
  timestamp_ms: "float64",
  event_type: "string?",
  transport_type: "string?",
  payload_json: "string",
} as const satisfies Schema;

// signaling メッセージの行
export const SIGNALING_MESSAGES_SCHEMA = {
  id: "int64",
  session_db_id: "int64",
  connection_id: "string?",
  timestamp_ms: "float64",
  type: "string?",
  transport_type: "string?",
  payload_json: "string",
} as const satisfies Schema;

// log メッセージの行
export const LOG_MESSAGES_SCHEMA = {
  id: "int64",
  session_db_id: "int64",
  connection_id: "string?",
  timestamp_ms: "float64",
  title: "string?",
  payload_json: "string",
} as const satisfies Schema;

// push メッセージの行
export const PUSH_MESSAGES_SCHEMA = {
  id: "int64",
  session_db_id: "int64",
  connection_id: "string?",
  timestamp_ms: "float64",
  transport_type: "string?",
  payload_json: "string",
} as const satisfies Schema;

// DataChannel メッセージの行
export const DATA_CHANNEL_MESSAGES_SCHEMA = {
  id: "int64",
  session_db_id: "int64",
  connection_id: "string?",
  timestamp_ms: "float64",
  label: "string",
  direction: "string",
  data: "binary?",
} as const satisfies Schema;

// RPC の結果の行
export const RPC_OBJECTS_SCHEMA = {
  id: "int64",
  session_db_id: "int64",
  connection_id: "string?",
  timestamp_ms: "float64",
  method: "string",
  payload_json: "string",
} as const satisfies Schema;

// Codec タブに表示する capability の行
export const CODEC_CAPABILITIES_SCHEMA = {
  id: "int64",
  session_db_id: "int64",
  timestamp_ms: "float64",
  title: "string",
  payload_json: "string",
} as const satisfies Schema;

// アプリが扱う生テーブルの名前。tar の書き出しでもこの順に処理する
export const SESSION_TABLE_NAMES = [
  "session_events",
  "connection_events",
  "webrtc_stats",
  "timeline_messages",
  "notify_messages",
  "signaling_messages",
  "log_messages",
  "push_messages",
  "data_channel_messages",
  "rpc_objects",
  "codec_capabilities",
] as const;

// アプリが扱う生テーブルの名前
export type SessionTableName = (typeof SESSION_TABLE_NAMES)[number];

// Ake の Store から取得するテーブルの束
export interface SessionTables {
  readonly sessionEvents: Table<typeof SESSION_EVENTS_SCHEMA>;
  readonly connectionEvents: Table<typeof CONNECTION_EVENTS_SCHEMA>;
  readonly webrtcStats: Table<typeof WEBRTC_STATS_SCHEMA>;
  readonly timelineMessages: Table<typeof TIMELINE_MESSAGES_SCHEMA>;
  readonly notifyMessages: Table<typeof NOTIFY_MESSAGES_SCHEMA>;
  readonly signalingMessages: Table<typeof SIGNALING_MESSAGES_SCHEMA>;
  readonly logMessages: Table<typeof LOG_MESSAGES_SCHEMA>;
  readonly pushMessages: Table<typeof PUSH_MESSAGES_SCHEMA>;
  readonly dataChannelMessages: Table<typeof DATA_CHANNEL_MESSAGES_SCHEMA>;
  readonly rpcObjects: Table<typeof RPC_OBJECTS_SCHEMA>;
  readonly codecCapabilities: Table<typeof CODEC_CAPABILITIES_SCHEMA>;
}

// アプリ本体のストア。未初期化時は null
let sessionStore: Store | null = null;
let sessionTables: SessionTables | null = null;

// ストアを開いている間保持する共有ロック
interface StoreOpenLockHandle {
  // ロックの解放を要求する
  readonly release: () => void;
  // ロックが実際に解放されるまで解決しない Promise
  readonly released: Promise<unknown>;
}

// ロックを取得できない環境向けの、何もしないハンドル
const NOOP_STORE_OPEN_LOCK: StoreOpenLockHandle = {
  release: NOOP_RELEASE,
  released: Promise.resolve(),
};

// ストアを開いている間保持している共有ロック
let storeOpenLock: StoreOpenLockHandle | null = null;

// Web Locks API が使えるかどうか
function hasWebLocks(): boolean {
  return (
    typeof navigator !== "undefined" &&
    "locks" in navigator &&
    typeof navigator.locks.request === "function"
  );
}

// ストアを開いている間保持する共有ロックを取得する
async function holdStoreOpenLock(): Promise<StoreOpenLockHandle> {
  if (!hasWebLocks()) {
    return NOOP_STORE_OPEN_LOCK;
  }
  return new Promise<StoreOpenLockHandle>((resolve, reject) => {
    const released = Promise.withResolvers<boolean>();
    const request = navigator.locks.request(STORE_OPEN_LOCK, { mode: "shared" }, async () => {
      const held = Promise.withResolvers<boolean>();
      resolve({
        release: () => {
          held.resolve(true);
        },
        released: released.promise,
      });
      await held.promise;
    });
    void (async () => {
      try {
        await request;
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      } finally {
        released.resolve(true);
      }
    })();
  });
}

// 排他ロックを 1 回だけ試す。取得できなければ null
async function tryAcquireStoreOpenLockOnce(): Promise<(() => void) | null> {
  if (!hasWebLocks()) {
    return NOOP_RELEASE;
  }
  return new Promise<(() => void) | null>((resolve) => {
    const request = navigator.locks.request(
      STORE_OPEN_LOCK,
      { mode: "exclusive", ifAvailable: true },
      async (lock) => {
        if (lock === null) {
          resolve(null);
          return;
        }
        const held = Promise.withResolvers<boolean>();
        resolve(() => {
          held.resolve(true);
        });
        await held.promise;
      },
    );
    void (async () => {
      try {
        await request;
      } catch {
        resolve(null);
      }
    })();
  });
}

// ほかのタブがストアを開いていないことを確認するための排他ロックを取得する
// 取得できなかった場合は null を返す
export async function tryAcquireExclusiveStoreOpenLock(): Promise<(() => void) | null> {
  if (!hasWebLocks()) {
    return NOOP_RELEASE;
  }
  const deadline = Date.now() + STORE_OPEN_LOCK_TIMEOUT_MS;
  for (;;) {
    const release = await tryAcquireStoreOpenLockOnce();
    if (release !== null) {
      return release;
    }
    if (Date.now() >= deadline) {
      return null;
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, STORE_OPEN_LOCK_RETRY_MS);
    });
  }
}

// ストアが開いているかどうか
export function isSessionStoreOpen(): boolean {
  return sessionStore !== null;
}

// 開いているストアを返す。未初期化時は null
export function getSessionStore(): Store | null {
  return sessionStore;
}

// テーブルの束を返す。未初期化時は例外を投げる
export function getSessionTables(): SessionTables {
  if (sessionTables === null) {
    throw new Error("Session store is not open");
  }
  return sessionTables;
}

// ストアを開き、テーブルを定義する
// onDropped は Ake がワーカー側で行を捨てたときに呼ばれる
// onCommitError は Ake の自動コミットが失敗したときに呼ばれる
export async function openSessionStore(
  onDropped: (dropped: DroppedRows) => void,
  onCommitError: (error: Error) => void,
): Promise<void> {
  if (sessionStore !== null) {
    return;
  }
  // 履歴削除と競合しないよう、ストアを開く前に共有ロックを取得する
  const openLock = await holdStoreOpenLock();
  let opened: Store;
  try {
    opened = await Store.open(SESSION_STORE_OPTIONS);
  } catch (error) {
    openLock.release();
    await openLock.released;
    throw error;
  }
  try {
    opened.onDropped = onDropped;
    opened.onCommitError = onCommitError;
    sessionTables = await registerSessionTables(opened);
    sessionStore = opened;
    storeOpenLock = openLock;
  } catch (error) {
    sessionStore = null;
    sessionTables = null;
    try {
      await opened.close();
    } catch {
      // 開くこと自体に失敗しているため、close の失敗は無視する
    } finally {
      openLock.release();
      await openLock.released;
    }
    throw error;
  }
}

// アプリが使うテーブルをすべて登録する
// openTable() は登録が終わるまで解決しないため、1 つずつ順に待つ
async function registerSessionTables(store: Store): Promise<SessionTables> {
  const sessionEvents = await store.openTable("session_events", SESSION_EVENTS_SCHEMA);
  const connectionEvents = await store.openTable("connection_events", CONNECTION_EVENTS_SCHEMA);
  const webrtcStats = await store.openTable("webrtc_stats", WEBRTC_STATS_SCHEMA);
  const timelineMessages = await store.openTable("timeline_messages", TIMELINE_MESSAGES_SCHEMA);
  const notifyMessages = await store.openTable("notify_messages", NOTIFY_MESSAGES_SCHEMA);
  const signalingMessages = await store.openTable("signaling_messages", SIGNALING_MESSAGES_SCHEMA);
  const logMessages = await store.openTable("log_messages", LOG_MESSAGES_SCHEMA);
  const pushMessages = await store.openTable("push_messages", PUSH_MESSAGES_SCHEMA);
  const dataChannelMessages = await store.openTable(
    "data_channel_messages",
    DATA_CHANNEL_MESSAGES_SCHEMA,
  );
  const rpcObjects = await store.openTable("rpc_objects", RPC_OBJECTS_SCHEMA);
  const codecCapabilities = await store.openTable("codec_capabilities", CODEC_CAPABILITIES_SCHEMA);
  return {
    sessionEvents,
    connectionEvents,
    webrtcStats,
    timelineMessages,
    notifyMessages,
    signalingMessages,
    logMessages,
    pushMessages,
    dataChannelMessages,
    rpcObjects,
    codecCapabilities,
  };
}

// 未確定の行をコミットする
export async function commitSessionStore(): Promise<void> {
  if (sessionStore === null) {
    return;
  }
  await sessionStore.commit();
}

// 未確定の行をコミットしてストアを閉じる
export async function closeSessionStore(): Promise<void> {
  const opened = sessionStore;
  sessionStore = null;
  sessionTables = null;
  const openLock = storeOpenLock;
  storeOpenLock = null;
  if (opened === null) {
    if (openLock !== null) {
      openLock.release();
      await openLock.released;
    }
    return;
  }
  try {
    await opened.commit();
  } finally {
    try {
      await opened.close();
    } finally {
      if (openLock !== null) {
        openLock.release();
        await openLock.released;
      }
    }
  }
}

// OPFS のストアディレクトリと IndexedDB のカタログを削除する
// ストアを閉じてから呼ぶこと
export async function removeSessionStoreDirectory(): Promise<void> {
  if (
    typeof navigator === "undefined" ||
    !("storage" in navigator) ||
    typeof navigator.storage.getDirectory !== "function"
  ) {
    return;
  }
  await Store.destroy(SESSION_DIRECTORY);
}
