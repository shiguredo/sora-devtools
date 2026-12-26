// Ake によるセッション・接続メタデータの永続化
//
// 書き込みも読み取りも Ake（OPFS 上の Parquet、追記専用）をそのまま使う。
// 読み取り時はイベント行から TypeScript のビューで最新状態を再構築する。
// 未初期化・初期化失敗時は各 API を no-op とし、既存の接続・デバッグ機能を継続させる。

import type { DroppedRows, Store } from "@shiguredo/ake";

import { setSoraErrorAlertMessage } from "@/app/signals";
import type { CodecCapabilityEntry } from "@/codecCapabilities";
import {
  closeSessionStore,
  commitSessionStore,
  getSessionStore,
  getSessionTables,
  isSessionStoreOpen,
  openSessionStore,
  removeSessionStoreDirectory,
  SESSION_TABLE_NAMES,
  tryAcquireExclusiveStoreOpenLock,
} from "@/sessionStorage";
import type { SessionTableName } from "@/sessionStorage";
import { buildConnectionsView, buildSessionsView } from "@/sessionViews";
import type {
  ConnectionEventRow,
  ConnectionViewRow,
  SessionEventRow,
  SessionViewRow,
} from "@/sessionViews";
import type { NormalizedWebrtcStat } from "@/webrtcStatsNormalizer";
import type {
  DataChannelMessage,
  Json,
  LogMessage,
  NotifyMessage,
  PushMessage,
  RpcObject,
  SignalingMessage,
  TimelineMessage,
} from "@/types";

// 読み取り API の戻り型（時刻は ISO 相当の文字列）
export interface SessionListRow {
  id: number;
  session_id: string | null;
  channel_id: string | null;
  role: string | null;
  connection_id: string | null;
  started_at: string | null;
  ended_at: string | null;
}

export interface ConnectionListRow {
  id: number;
  session_db_id: number;
  session_id: string | null;
  connection_id: string | null;
  sora_client_id: string | null;
  channel_id: string | null;
  signaling_url: string | null;
  started_at: string | null;
  ended_at: string | null;
}

export interface SessionDetail {
  session: SessionListRow;
  connections: ConnectionListRow[];
}

export interface SessionListFilter {
  sessionId?: string;
  connectionId?: string;
  channelId?: string;
  from?: string;
  to?: string;
}

// メッセージ種別。timeline / notify / signaling / log / push の 5 種
export type MessageKind = "timeline" | "notify" | "signaling" | "log" | "push";

export interface MessagePageOptions {
  limit?: number;
  offset?: number;
}

export interface TimelineMessagePageRow {
  id: number;
  session_db_id: number;
  connection_id: string | null;
  timestamp_ms: number;
  type: string | null;
  log_type: string | null;
  payload_json: Json;
}

export interface TimelineMessagePageResult {
  rows: TimelineMessagePageRow[];
  totalCount: number;
}

export interface NotifyMessagePageRow {
  id: number;
  session_db_id: number;
  connection_id: string | null;
  timestamp_ms: number;
  event_type: string | null;
  transport_type: string | null;
  payload_json: Json;
}

export interface NotifyMessagePageResult {
  rows: NotifyMessagePageRow[];
  totalCount: number;
}

export interface SignalingMessagePageRow {
  id: number;
  session_db_id: number;
  connection_id: string | null;
  timestamp_ms: number;
  type: string | null;
  transport_type: string | null;
  payload_json: Json;
}

export interface SignalingMessagePageResult {
  rows: SignalingMessagePageRow[];
  totalCount: number;
}

export interface LogMessagePageRow {
  id: number;
  session_db_id: number;
  connection_id: string | null;
  timestamp_ms: number;
  title: string | null;
  payload_json: Json;
}

export interface LogMessagePageResult {
  rows: LogMessagePageRow[];
  totalCount: number;
}

export interface PushMessagePageRow {
  id: number;
  session_db_id: number;
  connection_id: string | null;
  timestamp_ms: number;
  transport_type: string | null;
  payload_json: Json;
}

export interface PushMessagePageResult {
  rows: PushMessagePageRow[];
  totalCount: number;
}

// 同一原因の永続化失敗 alert を連打しないための簡易デバウンス
const ALERT_DEBOUNCE_MS = 5000;

// 機密キー判定用。大文字小文字・スネーク / ケバブ / キャメルを正規化して比較する
const SENSITIVE_KEY_NORMALIZED = new Set([
  "apikey",
  "xapikey",
  "authorization",
  "auth",
  "token",
  "accesstoken",
  "refreshtoken",
  "password",
  "secret",
  "credential",
  "credentials",
]);

// webrtc_stats バッチ用。session_db_id 単位のバッファ
const STATS_FLUSH_COUNT = 1000;
const STATS_FLUSH_INTERVAL_MS = 5000;

// メッセージの追記をまとめてコミットするまでの遅延
const MESSAGE_COMMIT_DELAY_MS = 1000;

interface StatsBufferState {
  rows: NormalizedWebrtcStat[];
  firstEnqueueAt: number | null;
  flushTimerId: ReturnType<typeof setTimeout> | null;
}

const statsBuffers = new Map<number, StatsBufferState>();

// connections の書き込みで使う、接続試行の内部 ID と最新バージョン
interface ConnectionWriteState {
  readonly connectionDbId: bigint;
  readonly sessionDbId: bigint;
  version: bigint;
}

// モジュールレベルシングルトン状態
let currentSessionDbId: number | null = null;
// connections 追記時の connection_id。disconnect 明示パス用（SDK は callback 前に null 化する）
let currentConnectionId: string | null = null;
let lastAlertMessage: string | null = null;
let lastAlertAt = 0;
let messageCommitTimerId: ReturnType<typeof setTimeout> | null = null;
let initStarted = false;
// 履歴削除（ストア再作成）の実行中。この間書き込み API は処理しない
let resetInProgress = false;
// 書き込みと読み取りを直列化する（Ake のスナップショットとコミットの競合を避ける）
let writeChain: Promise<void> = Promise.resolve();

// session_db_id ごとの最新イベントバージョン
const sessionVersions = new Map<number, bigint>();
// connection_id ごとの書き込み状態
const connectionWriteStates = new Map<string, ConnectionWriteState>();

// whenReady() 用の共有 Promise。成功・失敗いずれでも settle する
let readyResolve: (() => void) | null = null;
let readyPromise = new Promise<void>((resolve) => {
  readyResolve = resolve;
});

function resetReadyPromise(): void {
  readyPromise = new Promise<void>((resolve) => {
    readyResolve = resolve;
  });
}

function settleReady(): void {
  if (readyResolve !== null) {
    readyResolve();
    readyResolve = null;
  }
}

// キー名を小文字化し、`_` / `-` を除去して機密キー集合と照合する
function normalizeMetadataKey(key: string): string {
  return key.toLowerCase().replaceAll(/[_-]/gu, "");
}

function isSensitiveMetadataKey(key: string): boolean {
  return SENSITIVE_KEY_NORMALIZED.has(normalizeMetadataKey(key));
}

// 機密キー配下の値をマスクする。文字列は "***"、オブジェクト（配列含む）は {"masked": true}
function maskSensitiveValue(value: Json): Json {
  if (typeof value === "string") {
    return "***";
  }
  if (typeof value === "object" && value !== null) {
    return { masked: true };
  }
  // number / boolean / null も機密値として残さない
  return "***";
}

// metadata 内の機密情報を再帰的にマスクする純粋関数
export function maskSensitiveMetadata(metadata: unknown): Json {
  if (metadata === null || typeof metadata !== "object") {
    if (
      metadata === null ||
      typeof metadata === "boolean" ||
      typeof metadata === "number" ||
      typeof metadata === "string"
    ) {
      return metadata;
    }
    return null;
  }

  if (Array.isArray(metadata)) {
    return metadata.map((item) => maskSensitiveMetadata(item));
  }

  const result: Record<string, Json | undefined> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (value === undefined) {
      continue;
    }
    if (isSensitiveMetadataKey(key)) {
      result[key] = maskSensitiveValue(value as Json);
      continue;
    }
    result[key] = maskSensitiveMetadata(value);
  }
  return result;
}

// 空文字列を NULL 用の null に変換する純粋関数
export function normalizeNullableString(value: string): string | null {
  if (value === "") {
    return null;
  }
  return value;
}

// LogMessage.message.description（stringify 済み JSON 文字列）をマスクする純粋関数
// JSON.parse に失敗した場合（すでにプレーンな文字列の場合）はそのまま返す
export function maskLogDescription(description: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(description);
  } catch {
    return description;
  }
  const masked = maskSensitiveMetadata(parsed);
  return JSON.stringify(masked);
}

// 種別ごとにマスク済み payload_json を組み立てる純粋関数
// timeline / notify / signaling / push はメッセージ全体をそのままマスクする
// （data が文字列の場合、maskSensitiveMetadata は非機密キーの文字列値をそのまま返すため identity になる）
// log は description が stringify 済み文字列のため maskLogDescription を個別に適用する
export function buildMaskedMessagePayload(kind: "timeline", message: TimelineMessage): Json;
export function buildMaskedMessagePayload(kind: "notify", message: NotifyMessage): Json;
export function buildMaskedMessagePayload(kind: "signaling", message: SignalingMessage): Json;
export function buildMaskedMessagePayload(kind: "log", message: LogMessage): Json;
export function buildMaskedMessagePayload(kind: "push", message: PushMessage): Json;
export function buildMaskedMessagePayload(
  kind: MessageKind,
  message: TimelineMessage | NotifyMessage | SignalingMessage | LogMessage | PushMessage,
): Json {
  if (kind === "log") {
    const logMessage = message as LogMessage;
    return {
      title: logMessage.message.title,
      description: maskLogDescription(logMessage.message.description),
    };
  }
  return maskSensitiveMetadata(message);
}

// Json を Ake の string カラムへ入れるテキストにする
function toJsonText(value: Json): string {
  return JSON.stringify(value);
}

export function getCurrentSessionDbId(): number | null {
  return currentSessionDbId;
}

// connections 追記時に保持する connection_id。SDK は disconnect コールバック前に
// soraConnection.connectionId を null 化するため、明示パス・フックはこの値を使う
export function getCurrentConnectionId(): string | null {
  return currentConnectionId;
}

export async function whenReady(): Promise<void> {
  return readyPromise;
}

// 初期化試行後にストアが利用可能か。whenReady() 後に呼ぶこと
export function isSessionDatabaseAvailable(): boolean {
  return isSessionStoreOpen();
}

function warnUnavailable(action: string): void {
  console.warn(`Session database is unavailable; skipped ${action}`);
}

// 書き込み API / 読み取り API を 1 本のチェーンに載せて並行実行を防ぐ
async function enqueueWrite<T>(fn: () => Promise<T>): Promise<T> {
  const previous = writeChain;
  let release!: () => void;
  writeChain = new Promise<void>((resolve) => {
    release = resolve;
  });
  return (async () => {
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  })();
}

function notifyPersistenceError(message: string): void {
  const now = Date.now();
  if (lastAlertMessage === message && now - lastAlertAt < ALERT_DEBOUNCE_MS) {
    return;
  }
  lastAlertMessage = message;
  lastAlertAt = now;
  setSoraErrorAlertMessage(message);
}

function isOpfsSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    "storage" in navigator &&
    typeof navigator.storage.getDirectory === "function"
  );
}

// Ake がワーカー側で行を捨てたときに通知する
function handleDroppedRows(dropped: DroppedRows): void {
  const message = `Dropped ${String(dropped.rows)} rows from ${dropped.table}: ${dropped.reason}`;
  console.warn(message);
  notifyPersistenceError(message);
}

// Ake の自動コミットが失敗したときに通知する
// 失敗したデータは Ake が次の周期で再試行する
function handleCommitError(error: Error): void {
  const message = `Failed to commit session store: ${error.message}`;
  console.warn(message);
  notifyPersistenceError(message);
}

// メッセージの追記後に、一定時間まとめてコミットする
// 追記のたびにコミットするとセグメントが増えすぎるため、遅延させて 1 回にまとめる
function scheduleMessageCommit(): void {
  if (messageCommitTimerId !== null) {
    return;
  }
  messageCommitTimerId = setTimeout(() => {
    messageCommitTimerId = null;
    void enqueueWrite(async () => {
      if (!isSessionStoreOpen()) {
        return;
      }
      try {
        await commitSessionStore();
      } catch (error) {
        const message =
          error instanceof Error
            ? `Failed to commit session store: ${error.message}`
            : "Failed to commit session store";
        console.warn(message);
        notifyPersistenceError(message);
      }
    });
  }, MESSAGE_COMMIT_DELAY_MS);
}

async function initializeSessionStore(): Promise<void> {
  if (!isOpfsSupported()) {
    console.warn("OPFS is not supported; session persistence is disabled");
    return;
  }
  try {
    await openSessionStore(handleDroppedRows, handleCommitError);
  } catch (firstError) {
    const firstMessage = firstError instanceof Error ? firstError.message : String(firstError);
    console.warn(`Failed to open session store; recreating it: ${firstMessage}`);
    // 壊れたディレクトリや互換性のないデータで開けない場合は、作り直して 1 度だけ再試行する
    // ほかのタブがストアを開いている場合は削除しない
    const releaseRecreateLock = await tryAcquireExclusiveStoreOpenLock();
    if (releaseRecreateLock === null) {
      throw firstError;
    }
    try {
      await removeSessionStoreDirectory();
    } finally {
      releaseRecreateLock();
    }
    await openSessionStore(handleDroppedRows, handleCommitError);
  }
}

// App マウント時に呼ぶ。失敗しても既存機能は継続する
export async function createSessionDatabase(): Promise<void> {
  if (initStarted) {
    await readyPromise;
    return;
  }
  // close 後の再初期化では、既に settle 済みの Promise を差し替える
  if (readyResolve === null) {
    resetReadyPromise();
  }
  initStarted = true;
  try {
    await initializeSessionStore();
  } catch (error) {
    const message =
      error instanceof Error
        ? `Failed to initialize session database: ${error.message}`
        : "Failed to initialize session database";
    console.warn(message);
    // 次に createSessionDatabase() が呼ばれたときに再試行できるようにする
    initStarted = false;
  } finally {
    settleReady();
  }
}

// 衝突を避けるため、暗号学的乱数から 53 bit の ID を作る
// id は並び順の決定にのみ使うため、時刻に依存させない
function createEntityId(): number {
  const values = crypto.getRandomValues(new Uint32Array(2));
  const combined = (BigInt(values[0]) << 32n) | BigInt(values[1]);
  const value = Number(combined & ((1n << 53n) - 1n));
  // 0 は URL の sessionDbId として不正扱いになるため、1 に置き換える
  return value === 0 ? 1 : value;
}

// 指定した条件に一致するイベント行の最大バージョンを返す
// 既に書き込みキューの中から呼ぶこと（enqueueWrite を再度呼ぶとデッドロックする）
async function queryMaxEventVersionUnlocked(
  table: "session_events" | "connection_events",
  column: "session_db_id" | "connection_id",
  value: number | string,
): Promise<bigint> {
  const store = getSessionStore();
  if (store === null) {
    return 0n;
  }
  let maxVersion = 0n;
  for await (const row of store.readStream(table)) {
    if (column === "session_db_id") {
      if (typeof value !== "number" || toFiniteNumber(row.session_db_id) !== value) {
        continue;
      }
    } else if (toNullableString(row.connection_id) !== value) {
      continue;
    }
    const version = requireBigInt(row.version, `${table}.version`);
    if (version > maxVersion) {
      maxVersion = version;
    }
  }
  return maxVersion;
}

// セッションの最新イベントバージョンを返す
async function resolveSessionVersion(sessionDbId: number): Promise<bigint> {
  const known = sessionVersions.get(sessionDbId);
  if (known !== undefined) {
    return known;
  }
  const version = await queryMaxEventVersionUnlocked(
    "session_events",
    "session_db_id",
    sessionDbId,
  );
  sessionVersions.set(sessionDbId, version);
  return version;
}

// 接続の書き込み状態を返す。見つからない場合は null
async function resolveConnectionWriteState(
  connectionId: string,
): Promise<ConnectionWriteState | null> {
  const known = connectionWriteStates.get(connectionId);
  if (known !== undefined) {
    return known;
  }
  const store = getSessionStore();
  if (store === null) {
    return null;
  }
  let latest: ConnectionWriteState | null = null;
  for await (const row of store.readStream("connection_events")) {
    if (toNullableString(row.connection_id) !== connectionId) {
      continue;
    }
    const version = requireBigInt(row.version, "connection_events.version");
    if (latest !== null && version <= latest.version) {
      continue;
    }
    latest = {
      connectionDbId: requireBigInt(row.connection_db_id, "connection_events.connection_db_id"),
      sessionDbId: requireBigInt(row.session_db_id, "connection_events.session_db_id"),
      version,
    };
  }
  if (latest !== null) {
    connectionWriteStates.set(connectionId, latest);
  }
  return latest;
}

export async function insertSession(
  channelId: string,
  role: string,
  metadata: Json | undefined,
): Promise<number | null> {
  // 初期化完了前の Connect で no-op にならないよう、書き込み前に初期化を待つ
  await whenReady();
  return enqueueWrite(async () => {
    if (!isSessionStoreOpen() || resetInProgress) {
      warnUnavailable("insertSession");
      return null;
    }
    try {
      const id = createEntityId();
      const now = Date.now();
      const metadataJson =
        metadata === undefined ? undefined : toJsonText(maskSensitiveMetadata(metadata));
      const tables = getSessionTables();
      tables.sessionEvents.append({
        session_db_id: BigInt(id),
        version: 1n,
        recorded_at_ms: now,
        kind: "started",
        deleted: false,
        channel_id: channelId,
        role,
        started_at_ms: now,
        metadata_json: metadataJson,
      });
      sessionVersions.set(id, 1n);
      await commitSessionStore();
      currentSessionDbId = id;
      return id;
    } catch (error) {
      const message =
        error instanceof Error
          ? `Failed to insert session: ${error.message}`
          : "Failed to insert session";
      console.warn(message);
      notifyPersistenceError(message);
      return null;
    }
  });
}

export async function updateSessionIdAndConnectionId(
  id: number,
  sessionId: string,
  connectionId: string,
): Promise<void> {
  await whenReady();
  await enqueueWrite(async () => {
    if (!isSessionStoreOpen() || resetInProgress) {
      warnUnavailable("updateSessionIdAndConnectionId");
      return;
    }
    try {
      const version = await resolveSessionVersion(id);
      // 履歴削除と遅延書き込みが競合した場合、新しいストアには対象のセッションが無い
      if (version === 0n) {
        warnUnavailable("updateSessionIdAndConnectionId");
        return;
      }
      const nextVersion = version + 1n;
      getSessionTables().sessionEvents.append({
        session_db_id: BigInt(id),
        version: nextVersion,
        recorded_at_ms: Date.now(),
        kind: "identified",
        deleted: false,
        session_id: sessionId,
        connection_id: connectionId,
      });
      sessionVersions.set(id, nextVersion);
      await commitSessionStore();
    } catch (error) {
      const message =
        error instanceof Error
          ? `Failed to update session identifiers: ${error.message}`
          : "Failed to update session identifiers";
      console.warn(message);
      notifyPersistenceError(message);
    }
  });
}

export async function insertConnection(
  sessionDbId: number,
  sessionId: string,
  connectionId: string,
  soraClientId: string,
  channelId: string,
  signalingUrl: string,
): Promise<boolean> {
  await whenReady();
  return enqueueWrite(async () => {
    if (!isSessionStoreOpen() || resetInProgress) {
      warnUnavailable("insertConnection");
      return false;
    }
    try {
      const now = Date.now();
      const connectionDbId = BigInt(createEntityId());
      const normalizedSignalingUrl = normalizeNullableString(signalingUrl);
      getSessionTables().connectionEvents.append({
        connection_db_id: connectionDbId,
        session_db_id: BigInt(sessionDbId),
        version: 1n,
        recorded_at_ms: now,
        kind: "started",
        session_id: sessionId,
        connection_id: connectionId,
        sora_client_id: soraClientId,
        channel_id: channelId,
        signaling_url: normalizedSignalingUrl ?? undefined,
        started_at_ms: now,
      });
      await commitSessionStore();
      connectionWriteStates.set(connectionId, {
        connectionDbId,
        sessionDbId: BigInt(sessionDbId),
        version: 1n,
      });
      currentConnectionId = connectionId;
      return true;
    } catch (error) {
      const message =
        error instanceof Error
          ? `Failed to insert connection: ${error.message}`
          : "Failed to insert connection";
      console.warn(message);
      notifyPersistenceError(message);
      return false;
    }
  });
}

export async function updateSessionEndedAt(id: number): Promise<void> {
  await whenReady();
  await enqueueWrite(async () => {
    if (!isSessionStoreOpen() || resetInProgress) {
      warnUnavailable("updateSessionEndedAt");
      return;
    }
    try {
      const version = await resolveSessionVersion(id);
      // 履歴削除と遅延書き込みが競合した場合、新しいストアには対象のセッションが無い
      if (version === 0n) {
        warnUnavailable("updateSessionEndedAt");
        return;
      }
      const now = Date.now();
      const nextVersion = version + 1n;
      getSessionTables().sessionEvents.append({
        session_db_id: BigInt(id),
        version: nextVersion,
        recorded_at_ms: now,
        kind: "ended",
        deleted: false,
        ended_at_ms: now,
      });
      sessionVersions.set(id, nextVersion);
      await commitSessionStore();
      // 成功時、当該 id が current と一致するときだけ clear する（無条件 clear 禁止）
      if (currentSessionDbId === id) {
        currentSessionDbId = null;
      }
    } catch (error) {
      const message =
        error instanceof Error
          ? `Failed to update session ended_at: ${error.message}`
          : "Failed to update session ended_at";
      console.warn(message);
      notifyPersistenceError(message);
    }
  });
}

export async function updateConnectionEndedAt(connectionId: string): Promise<void> {
  if (!connectionId) {
    return;
  }
  await whenReady();
  await enqueueWrite(async () => {
    if (!isSessionStoreOpen() || resetInProgress) {
      warnUnavailable("updateConnectionEndedAt");
      return;
    }
    try {
      const state = await resolveConnectionWriteState(connectionId);
      if (state === null) {
        warnUnavailable("updateConnectionEndedAt");
        return;
      }
      const now = Date.now();
      const nextVersion = state.version + 1n;
      getSessionTables().connectionEvents.append({
        connection_db_id: state.connectionDbId,
        session_db_id: state.sessionDbId,
        version: nextVersion,
        recorded_at_ms: now,
        kind: "ended",
        connection_id: connectionId,
        ended_at_ms: now,
      });
      connectionWriteStates.set(connectionId, {
        connectionDbId: state.connectionDbId,
        sessionDbId: state.sessionDbId,
        version: nextVersion,
      });
      await commitSessionStore();
      if (currentConnectionId === connectionId) {
        currentConnectionId = null;
      }
    } catch (error) {
      const message =
        error instanceof Error
          ? `Failed to update connection ended_at: ${error.message}`
          : "Failed to update connection ended_at";
      console.warn(message);
      notifyPersistenceError(message);
    }
  });
}

// E2E クリーンアップおよび明示的 teardown 用。beforeunload では呼ばない
// 未確定の行をコミットしてからストアを閉じる
export async function close(): Promise<void> {
  // 初期化中に close すると、初期化完了後にストアが開いたままになるため待つ
  if (initStarted) {
    await readyPromise;
  }
  // E2E の list 経路が close するため、未 flush の stats を先に書き出してから解放する
  await flushStatsBuffer();
  // 進行中の書き込みを待ってからハンドルを解放する
  await enqueueWrite(async () => {
    currentSessionDbId = null;
    currentConnectionId = null;
    // 同一ドキュメントで再初期化できるようにする（whenReady は settle 済みのまま）
    initStarted = false;
    for (const buffer of statsBuffers.values()) {
      if (buffer.flushTimerId !== null) {
        clearTimeout(buffer.flushTimerId);
      }
    }
    if (messageCommitTimerId !== null) {
      clearTimeout(messageCommitTimerId);
      messageCommitTimerId = null;
    }
    statsBuffers.clear();
    sessionVersions.clear();
    connectionWriteStates.clear();

    if (isSessionStoreOpen()) {
      try {
        await closeSessionStore();
      } catch (error) {
        console.warn(
          error instanceof Error
            ? `Failed to close session store: ${error.message}`
            : "Failed to close session store",
        );
      }
    }
  });
}

function getOrCreateStatsBuffer(sessionDbId: number): StatsBufferState {
  const existing = statsBuffers.get(sessionDbId);
  if (existing !== undefined) {
    return existing;
  }
  const created: StatsBufferState = {
    rows: [],
    firstEnqueueAt: null,
    flushTimerId: null,
  };
  statsBuffers.set(sessionDbId, created);
  return created;
}

function scheduleStatsFlush(sessionDbId: number): void {
  const buffer = statsBuffers.get(sessionDbId);
  if (buffer === undefined || buffer.flushTimerId !== null) {
    return;
  }
  buffer.flushTimerId = setTimeout(() => {
    buffer.flushTimerId = null;
    void flushStatsBuffer(sessionDbId);
  }, STATS_FLUSH_INTERVAL_MS);
}

// 正規化済み stats を session_db_id 単位バッファへ追加する
export function enqueueStats(
  normalizedStats: NormalizedWebrtcStat[],
  sessionDbId: number,
  sessionId: string | null,
  connectionId: string | null,
  channelId: string,
): void {
  if (normalizedStats.length === 0) {
    return;
  }
  if (!isSessionStoreOpen() && !initStarted) {
    warnUnavailable("enqueueStats");
    return;
  }
  const buffer = getOrCreateStatsBuffer(sessionDbId);
  for (const row of normalizedStats) {
    buffer.rows.push({
      ...row,
      session_db_id: sessionDbId,
      session_id: sessionId,
      connection_id: connectionId,
      channel_id: channelId,
    });
  }
  if (buffer.firstEnqueueAt === null) {
    buffer.firstEnqueueAt = Date.now();
    scheduleStatsFlush(sessionDbId);
  }
  if (buffer.rows.length >= STATS_FLUSH_COUNT) {
    void flushStatsBuffer(sessionDbId);
  }
}

function toNullableBigInt(value: number | null): bigint | null {
  if (value === null) {
    return null;
  }
  return BigInt(value);
}

// 正規化済み stats を Ake のテーブルへカラム単位で追記する
// commit は呼び出し側で行う
function appendStatsRowsUnlocked(rows: NormalizedWebrtcStat[]): void {
  if (rows.length === 0) {
    return;
  }
  const tables = getSessionTables();
  tables.webrtcStats.appendBatch({
    id: BigInt64Array.from(rows, () => BigInt(createEntityId())),
    session_db_id: BigInt64Array.from(rows, (row) => BigInt(row.session_db_id)),
    session_id: rows.map((row) => row.session_id),
    connection_id: rows.map((row) => row.connection_id),
    channel_id: rows.map((row) => row.channel_id),
    timestamp_ms: Float64Array.from(rows, (row) => row.timestamp_ms),
    stats_type: rows.map((row) => row.stats_type),
    stats_id: rows.map((row) => row.stats_id),
    kind: rows.map((row) => row.kind),
    ssrc: rows.map((row) => toNullableBigInt(row.ssrc)),
    track_identifier: rows.map((row) => row.track_identifier),
    transport_id: rows.map((row) => row.transport_id),
    codec_id: rows.map((row) => row.codec_id),
    mid: rows.map((row) => row.mid),
    remote_id: rows.map((row) => row.remote_id),
    packets_received: rows.map((row) => toNullableBigInt(row.packets_received)),
    packets_lost: rows.map((row) => toNullableBigInt(row.packets_lost)),
    packets_sent: rows.map((row) => toNullableBigInt(row.packets_sent)),
    bytes_received: rows.map((row) => toNullableBigInt(row.bytes_received)),
    bytes_sent: rows.map((row) => toNullableBigInt(row.bytes_sent)),
    header_bytes_sent: rows.map((row) => toNullableBigInt(row.header_bytes_sent)),
    retransmitted_packets_sent: rows.map((row) => toNullableBigInt(row.retransmitted_packets_sent)),
    retransmitted_bytes_sent: rows.map((row) => toNullableBigInt(row.retransmitted_bytes_sent)),
    total_packet_send_delay: rows.map((row) => row.total_packet_send_delay),
    nack_count: rows.map((row) => toNullableBigInt(row.nack_count)),
    frame_width: rows.map((row) => row.frame_width),
    frame_height: rows.map((row) => row.frame_height),
    frames_per_second: rows.map((row) => row.frames_per_second),
    frames_received: rows.map((row) => toNullableBigInt(row.frames_received)),
    round_trip_time: rows.map((row) => row.round_trip_time),
    total_round_trip_time: rows.map((row) => row.total_round_trip_time),
    available_outgoing_bitrate: rows.map((row) => row.available_outgoing_bitrate),
    available_incoming_bitrate: rows.map((row) => row.available_incoming_bitrate),
    local_candidate_id: rows.map((row) => row.local_candidate_id),
    remote_candidate_id: rows.map((row) => row.remote_candidate_id),
    candidate_pair_state: rows.map((row) => row.candidate_pair_state),
    nominated: rows.map((row) => row.nominated),
    selected_candidate_pair_id: rows.map((row) => row.selected_candidate_pair_id),
    raw_json: rows.map((row) => toJsonText(row.raw_json)),
  });
}

async function flushOneStatsBuffer(targetId: number, buffer: StatsBufferState): Promise<void> {
  if (buffer.rows.length === 0) {
    return;
  }
  if (buffer.flushTimerId !== null) {
    clearTimeout(buffer.flushTimerId);
    buffer.flushTimerId = null;
  }
  const { rows } = buffer;
  buffer.rows = [];
  buffer.firstEnqueueAt = null;
  await enqueueWrite(async () => {
    // 削除済み session の抽出済みバッチは追記しない（孤児行を残さない）
    if (!statsBuffers.has(targetId)) {
      return;
    }
    if (!isSessionStoreOpen()) {
      warnUnavailable("flushStatsBuffer");
      buffer.rows = [...rows, ...buffer.rows];
      scheduleStatsFlush(targetId);
      return;
    }
    try {
      appendStatsRowsUnlocked(rows);
    } catch (error) {
      const message =
        error instanceof Error
          ? `Failed to flush webrtc stats: ${error.message}`
          : "Failed to flush webrtc stats";
      console.warn(message);
      notifyPersistenceError(message);
      // 追記できなかった行は破棄する。同じ行を再追記すると重複する可能性があるため
      return;
    }
    try {
      await commitSessionStore();
    } catch (error) {
      const message =
        error instanceof Error
          ? `Failed to commit webrtc stats: ${error.message}`
          : "Failed to commit webrtc stats";
      console.warn(message);
      notifyPersistenceError(message);
      // commit 失敗では一部の行が公開済みの可能性があるため、再追記しない
    }
  });
}

// バッファをまとめて追記する。sessionDbId 省略時は全バッファ
export async function flushStatsBuffer(sessionDbId?: number): Promise<void> {
  let targets: number[];
  if (sessionDbId === undefined) {
    targets = [...statsBuffers.keys()];
  } else if (statsBuffers.has(sessionDbId)) {
    targets = [sessionDbId];
  } else {
    targets = [];
  }
  for (const targetId of targets) {
    const buffer = statsBuffers.get(targetId);
    if (buffer === undefined) {
      continue;
    }
    await flushOneStatsBuffer(targetId, buffer);
  }
}

// 指定 session_db_id のバッファを破棄する（flush せず捨ててよい場合のみ）
export function clearStatsBuffers(sessionDbId: number): void {
  const buffer = statsBuffers.get(sessionDbId);
  if (buffer === undefined) {
    return;
  }
  if (buffer.flushTimerId !== null) {
    clearTimeout(buffer.flushTimerId);
  }
  statsBuffers.delete(sessionDbId);
}

// --- メッセージ永続化 API (timeline / notify / signaling / log / push) ---
//
// バッファは持たず、都度 1 行追記する。
// コミットは行わず、切断時のコミットにまとめる。

// notify メッセージから event_type を実行時に取り出す（無ければ null）
function extractNotifyEventType(message: NotifyMessage["message"]): string | null {
  const eventType = (message as unknown as Record<string, unknown>).event_type;
  if (typeof eventType === "string") {
    return eventType;
  }
  return null;
}

function buildMessageInsertErrorMessage(action: string, error: unknown): string {
  if (error instanceof Error) {
    return `Failed to insert ${action}: ${error.message}`;
  }
  return `Failed to insert ${action}`;
}

export async function insertTimelineMessage(
  sessionDbId: number,
  connectionId: string | null,
  message: TimelineMessage,
): Promise<void> {
  await whenReady();
  await enqueueWrite(async () => {
    if (!isSessionStoreOpen() || resetInProgress) {
      warnUnavailable("insertTimelineMessage");
      return;
    }
    try {
      const payloadJson = toJsonText(buildMaskedMessagePayload("timeline", message));
      getSessionTables().timelineMessages.append({
        id: BigInt(createEntityId()),
        session_db_id: BigInt(sessionDbId),
        connection_id: connectionId ?? undefined,
        timestamp_ms: message.timestamp,
        type: message.type,
        log_type: message.logType,
        payload_json: payloadJson,
      });
      scheduleMessageCommit();
    } catch (error) {
      const errorMessage = buildMessageInsertErrorMessage("timeline message", error);
      console.warn(errorMessage);
      notifyPersistenceError(errorMessage);
    }
  });
}

export async function insertNotifyMessage(
  sessionDbId: number,
  connectionId: string | null,
  message: NotifyMessage,
): Promise<void> {
  await whenReady();
  await enqueueWrite(async () => {
    if (!isSessionStoreOpen() || resetInProgress) {
      warnUnavailable("insertNotifyMessage");
      return;
    }
    try {
      const payloadJson = toJsonText(buildMaskedMessagePayload("notify", message));
      getSessionTables().notifyMessages.append({
        id: BigInt(createEntityId()),
        session_db_id: BigInt(sessionDbId),
        connection_id: connectionId ?? undefined,
        timestamp_ms: message.timestamp,
        event_type: extractNotifyEventType(message.message) ?? undefined,
        transport_type: message.transportType,
        payload_json: payloadJson,
      });
      scheduleMessageCommit();
    } catch (error) {
      const errorMessage = buildMessageInsertErrorMessage("notify message", error);
      console.warn(errorMessage);
      notifyPersistenceError(errorMessage);
    }
  });
}

export async function insertSignalingMessage(
  sessionDbId: number,
  connectionId: string | null,
  message: SignalingMessage,
): Promise<void> {
  await whenReady();
  await enqueueWrite(async () => {
    if (!isSessionStoreOpen() || resetInProgress) {
      warnUnavailable("insertSignalingMessage");
      return;
    }
    try {
      const payloadJson = toJsonText(buildMaskedMessagePayload("signaling", message));
      getSessionTables().signalingMessages.append({
        id: BigInt(createEntityId()),
        session_db_id: BigInt(sessionDbId),
        connection_id: connectionId ?? undefined,
        timestamp_ms: message.timestamp,
        type: message.type,
        transport_type: message.transportType,
        payload_json: payloadJson,
      });
      scheduleMessageCommit();
    } catch (error) {
      const errorMessage = buildMessageInsertErrorMessage("signaling message", error);
      console.warn(errorMessage);
      notifyPersistenceError(errorMessage);
    }
  });
}

export async function insertLogMessage(
  sessionDbId: number,
  connectionId: string | null,
  message: LogMessage,
): Promise<void> {
  await whenReady();
  await enqueueWrite(async () => {
    if (!isSessionStoreOpen() || resetInProgress) {
      warnUnavailable("insertLogMessage");
      return;
    }
    try {
      const payloadJson = toJsonText(buildMaskedMessagePayload("log", message));
      getSessionTables().logMessages.append({
        id: BigInt(createEntityId()),
        session_db_id: BigInt(sessionDbId),
        connection_id: connectionId ?? undefined,
        timestamp_ms: message.timestamp,
        title: message.message.title,
        payload_json: payloadJson,
      });
      scheduleMessageCommit();
    } catch (error) {
      const errorMessage = buildMessageInsertErrorMessage("log message", error);
      console.warn(errorMessage);
      notifyPersistenceError(errorMessage);
    }
  });
}

export async function insertPushMessage(
  sessionDbId: number,
  connectionId: string | null,
  message: PushMessage,
): Promise<void> {
  await whenReady();
  await enqueueWrite(async () => {
    if (!isSessionStoreOpen() || resetInProgress) {
      warnUnavailable("insertPushMessage");
      return;
    }
    try {
      const payloadJson = toJsonText(buildMaskedMessagePayload("push", message));
      getSessionTables().pushMessages.append({
        id: BigInt(createEntityId()),
        session_db_id: BigInt(sessionDbId),
        connection_id: connectionId ?? undefined,
        timestamp_ms: message.timestamp,
        transport_type: message.transportType,
        payload_json: payloadJson,
      });
      scheduleMessageCommit();
    } catch (error) {
      const errorMessage = buildMessageInsertErrorMessage("push message", error);
      console.warn(errorMessage);
      notifyPersistenceError(errorMessage);
    }
  });
}

// DataChannel メッセージを Ake へ追記する
export async function insertDataChannelMessage(
  sessionDbId: number,
  connectionId: string | null,
  message: DataChannelMessage,
): Promise<void> {
  await whenReady();
  await enqueueWrite(async () => {
    if (!isSessionStoreOpen() || resetInProgress) {
      warnUnavailable("insertDataChannelMessage");
      return;
    }
    try {
      getSessionTables().dataChannelMessages.append({
        id: BigInt(createEntityId()),
        session_db_id: BigInt(sessionDbId),
        connection_id: connectionId ?? undefined,
        timestamp_ms: message.timestamp,
        label: message.label,
        direction: message.direction,
        data: message.data === undefined ? undefined : new Uint8Array(message.data),
      });
      scheduleMessageCommit();
    } catch (error) {
      const errorMessage = buildMessageInsertErrorMessage("data channel message", error);
      console.warn(errorMessage);
      notifyPersistenceError(errorMessage);
    }
  });
}

// RPC の結果を Ake へ追記する
export async function insertRpcObject(
  sessionDbId: number,
  connectionId: string | null,
  rpcObject: RpcObject,
): Promise<void> {
  await whenReady();
  await enqueueWrite(async () => {
    if (!isSessionStoreOpen() || resetInProgress) {
      warnUnavailable("insertRpcObject");
      return;
    }
    try {
      const payloadJson = toJsonText(maskSensitiveMetadata(rpcObject));
      getSessionTables().rpcObjects.append({
        id: BigInt(createEntityId()),
        session_db_id: BigInt(sessionDbId),
        connection_id: connectionId ?? undefined,
        timestamp_ms: rpcObject.timestamp,
        method: rpcObject.method,
        payload_json: payloadJson,
      });
      scheduleMessageCommit();
    } catch (error) {
      const errorMessage = buildMessageInsertErrorMessage("RPC object", error);
      console.warn(errorMessage);
      notifyPersistenceError(errorMessage);
    }
  });
}

// Codec タブに表示する capability の一覧を Ake へ追記する
export async function insertCodecCapabilities(
  sessionDbId: number,
  entries: readonly CodecCapabilityEntry[],
): Promise<void> {
  if (entries.length === 0) {
    return;
  }
  await whenReady();
  await enqueueWrite(async () => {
    if (!isSessionStoreOpen() || resetInProgress) {
      warnUnavailable("insertCodecCapabilities");
      return;
    }
    try {
      const tables = getSessionTables();
      const timestampMs = Date.now();
      for (const entry of entries) {
        tables.codecCapabilities.append({
          id: BigInt(createEntityId()),
          session_db_id: BigInt(sessionDbId),
          timestamp_ms: timestampMs,
          title: entry.title,
          payload_json: JSON.stringify(entry.codecs),
        });
      }
      scheduleMessageCommit();
    } catch (error) {
      const errorMessage = buildMessageInsertErrorMessage("codec capabilities", error);
      console.warn(errorMessage);
      notifyPersistenceError(errorMessage);
    }
  });
}

// E2E ヘルパーから Ake のストアを削除するために export する
export async function deleteSessionDatabaseFiles(): Promise<void> {
  if (isSessionStoreOpen()) {
    throw new Error("Cannot delete session database files while the session store is open");
  }
  const releaseExclusiveLock = await tryAcquireExclusiveStoreOpenLock();
  if (releaseExclusiveLock === null) {
    throw new Error("Cannot delete session database files: another tab has the session store open");
  }
  try {
    await removeSessionStoreDirectory();
  } finally {
    releaseExclusiveLock();
  }
}

// 当該 session_db_id を削除済みにする
//
// Ake は追記専用のため、行を物理削除せずに tombstone イベントを追記する。
// 読み取りビューは tombstone の付いたセッションを除外する。
export async function deleteSession(sessionDbId: number): Promise<void> {
  await whenReady();
  if (sessionDbId === getCurrentSessionDbId()) {
    throw new Error(`Cannot delete session: sessionDbId ${sessionDbId} is the current session`);
  }
  await enqueueWrite(async () => {
    if (!isSessionStoreOpen()) {
      throw new Error("Cannot delete session: session database is unavailable");
    }
    clearStatsBuffers(sessionDbId);
    const version = await resolveSessionVersion(sessionDbId);
    const nextVersion = version + 1n;
    getSessionTables().sessionEvents.append({
      session_db_id: BigInt(sessionDbId),
      version: nextVersion,
      recorded_at_ms: Date.now(),
      kind: "deleted",
      deleted: true,
    });
    sessionVersions.set(sessionDbId, nextVersion);
    await commitSessionStore();
  });
}

// ストアを削除して空のストアを開き直す
export async function resetSessionDatabase(): Promise<void> {
  if (getCurrentSessionDbId() !== null) {
    throw new Error("Cannot reset session database: a session is in progress");
  }
  resetInProgress = true;
  try {
    await close();
    // ほかのタブがストアを開いている間に削除すると、そのタブの書き込みが失われる
    const releaseExclusiveLock = await tryAcquireExclusiveStoreOpenLock();
    if (releaseExclusiveLock === null) {
      await createSessionDatabase();
      await whenReady();
      throw new Error("Cannot reset session database: another tab has the session store open");
    }
    try {
      await removeSessionStoreDirectory();
    } finally {
      releaseExclusiveLock();
    }
    await createSessionDatabase();
    await whenReady();
    if (!isSessionDatabaseAvailable()) {
      throw new Error("Cannot reset session database: failed to reopen empty database");
    }
  } finally {
    resetInProgress = false;
  }
}

// --- 読み取り API（書き込みと同じ直列化キュー経由） ---

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "bigint") {
    const asNumber = Number(value);
    if (!Number.isFinite(asNumber)) {
      return null;
    }
    return asNumber;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  return null;
}

function toNullableString(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "string") {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }
  return null;
}

function requireNumber(value: unknown, label: string): number {
  const numberValue = toFiniteNumber(value);
  if (numberValue === null) {
    throw new Error(`${label} is not a finite number: ${JSON.stringify(value)}`);
  }
  return numberValue;
}

function requireBigInt(value: unknown, label: string): bigint {
  if (typeof value === "bigint") {
    return value;
  }
  if (typeof value === "number" && Number.isInteger(value)) {
    return BigInt(value);
  }
  throw new Error(`${label} is not an integer: ${JSON.stringify(value)}`);
}

// 1 つの Ake テーブルから公開済みの行をすべて読む
async function readSessionTableRows(
  store: Store,
  tableName: SessionTableName,
): Promise<Array<Record<string, unknown>>> {
  const rows: Array<Record<string, unknown>> = [];
  for await (const row of store.readStream(tableName)) {
    rows.push({ ...row });
  }
  return rows;
}

// ストアが開いていれば読み取りを実行し、開いていなければ fallback を返す
async function withSessionStore<T>(
  fallback: T,
  operation: (store: Store) => Promise<T>,
): Promise<T> {
  return enqueueWrite(async () => {
    const store = getSessionStore();
    if (store === null) {
      return fallback;
    }
    return operation(store);
  });
}

// session_events の行をビューの入力へ変換する
function parseSessionEventRow(record: Record<string, unknown>): SessionEventRow {
  return {
    session_db_id: requireBigInt(record.session_db_id, "session_events.session_db_id"),
    version: requireBigInt(record.version, "session_events.version"),
    deleted: record.deleted === true,
    channel_id: toNullableString(record.channel_id),
    role: toNullableString(record.role),
    session_id: toNullableString(record.session_id),
    connection_id: toNullableString(record.connection_id),
    started_at_ms: toFiniteNumber(record.started_at_ms),
    ended_at_ms: toFiniteNumber(record.ended_at_ms),
  };
}

// connection_events の行をビューの入力へ変換する
function parseConnectionEventRow(record: Record<string, unknown>): ConnectionEventRow {
  return {
    connection_db_id: requireBigInt(record.connection_db_id, "connection_events.connection_db_id"),
    session_db_id: requireBigInt(record.session_db_id, "connection_events.session_db_id"),
    version: requireBigInt(record.version, "connection_events.version"),
    session_id: toNullableString(record.session_id),
    connection_id: toNullableString(record.connection_id),
    sora_client_id: toNullableString(record.sora_client_id),
    channel_id: toNullableString(record.channel_id),
    signaling_url: toNullableString(record.signaling_url),
    started_at_ms: toFiniteNumber(record.started_at_ms),
    ended_at_ms: toFiniteNumber(record.ended_at_ms),
  };
}

// 現在有効な sessions / connections ビューを読み取る
async function loadSessionViews(
  store: Store,
): Promise<{ sessions: SessionViewRow[]; connections: ConnectionViewRow[] }> {
  const sessionEventRows = await readSessionTableRows(store, "session_events");
  const connectionEventRows = await readSessionTableRows(store, "connection_events");
  const sessions = buildSessionsView(sessionEventRows.map((row) => parseSessionEventRow(row)));
  const sessionIds = new Set(sessions.map((session) => session.id));
  const connections = buildConnectionsView(
    connectionEventRows.map((row) => parseConnectionEventRow(row)),
    sessionIds,
  );
  return { sessions, connections };
}

// 削除されていないセッションの id を返す
async function loadActiveSessionIds(store: Store): Promise<Set<number>> {
  const rows = await readSessionTableRows(store, "session_events");
  return new Set(
    buildSessionsView(rows.map((row) => parseSessionEventRow(row))).map((session) => session.id),
  );
}

// epoch ミリ秒を UTC の TIMESTAMP 表記（YYYY-MM-DD HH:MM:SS.SSS）の文字列にする
function formatTimestamp(ms: number | null): string | null {
  if (ms === null) {
    return null;
  }
  const iso = new Date(ms).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 23)}`;
}

// sessions ビューの行を一覧 API の戻り型へ変換する
function mapSessionViewRow(session: SessionViewRow): SessionListRow {
  return {
    id: session.id,
    session_id: session.session_id,
    channel_id: session.channel_id,
    role: session.role,
    connection_id: session.connection_id,
    started_at: formatTimestamp(session.started_at_ms),
    ended_at: formatTimestamp(session.ended_at_ms),
  };
}

// connections ビューの行を一覧 API の戻り型へ変換する
function mapConnectionViewRow(connection: ConnectionViewRow): ConnectionListRow {
  return {
    id: connection.id,
    session_db_id: connection.session_db_id,
    session_id: connection.session_id,
    connection_id: connection.connection_id,
    sora_client_id: connection.sora_client_id,
    channel_id: connection.channel_id,
    signaling_url: connection.signaling_url,
    started_at: formatTimestamp(connection.started_at_ms),
    ended_at: formatTimestamp(connection.ended_at_ms),
  };
}

// セッション一覧の並び（started_at 降順、同値なら id 降順、NULL は末尾）
function compareSessionViewRows(left: SessionViewRow, right: SessionViewRow): number {
  if (left.started_at_ms !== right.started_at_ms) {
    if (left.started_at_ms === null) {
      return 1;
    }
    if (right.started_at_ms === null) {
      return -1;
    }
    return right.started_at_ms - left.started_at_ms;
  }
  return right.id - left.id;
}

// 接続一覧の並び（started_at 昇順、同値なら id 昇順、NULL は末尾）
function compareConnectionViewRows(left: ConnectionViewRow, right: ConnectionViewRow): number {
  if (left.started_at_ms !== right.started_at_ms) {
    if (left.started_at_ms === null) {
      return 1;
    }
    if (right.started_at_ms === null) {
      return -1;
    }
    return left.started_at_ms - right.started_at_ms;
  }
  return left.id - right.id;
}

// YYYY-MM-DD を UTC 当日 00:00:00 の epoch ミリ秒にする
function dateOnlyToUtcStartMs(dateOnly: string): number {
  const match = /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})$/u.exec(dateOnly);
  if (match?.groups === undefined) {
    throw new Error(`Invalid date-only value: ${dateOnly}`);
  }
  return Date.UTC(
    Number(match.groups.year),
    Number(match.groups.month) - 1,
    Number(match.groups.day),
  );
}

// YYYY-MM-DD の翌日 00:00:00 UTC（to の exclusive end）の epoch ミリ秒
function dateOnlyToExclusiveEndMs(dateOnly: string): number {
  const match = /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})$/u.exec(dateOnly);
  if (match?.groups === undefined) {
    throw new Error(`Invalid date-only value: ${dateOnly}`);
  }
  return Date.UTC(
    Number(match.groups.year),
    Number(match.groups.month) - 1,
    Number(match.groups.day) + 1,
  );
}

// 一覧（session 行単位）。未初期化時は空配列
export async function listSessions(filter: SessionListFilter = {}): Promise<SessionListRow[]> {
  return withSessionStore<SessionListRow[]>([], async (store) => {
    const { sessions, connections } = await loadSessionViews(store);
    let filtered = sessions;
    if (filter.sessionId !== undefined) {
      filtered = filtered.filter((session) => session.session_id === filter.sessionId);
    }
    if (filter.channelId !== undefined) {
      filtered = filtered.filter((session) => session.channel_id === filter.channelId);
    }
    if (filter.from !== undefined) {
      const fromMs = dateOnlyToUtcStartMs(filter.from);
      filtered = filtered.filter(
        (session) => session.started_at_ms !== null && session.started_at_ms >= fromMs,
      );
    }
    if (filter.to !== undefined) {
      const toMs = dateOnlyToExclusiveEndMs(filter.to);
      filtered = filtered.filter(
        (session) => session.started_at_ms !== null && session.started_at_ms < toMs,
      );
    }
    if (filter.connectionId !== undefined) {
      const matchingSessionIds = new Set(
        connections
          .filter((connection) => connection.connection_id === filter.connectionId)
          .map((connection) => connection.session_db_id),
      );
      filtered = filtered.filter((session) => matchingSessionIds.has(session.id));
    }
    return filtered.toSorted(compareSessionViewRows).map((session) => mapSessionViewRow(session));
  });
}

// 詳細（session + connections）。無ければ null。未初期化時も null
export async function getSession(sessionDbId: number): Promise<SessionDetail | null> {
  return withSessionStore<SessionDetail | null>(null, async (store) => {
    const { sessions, connections } = await loadSessionViews(store);
    const session = sessions.find((candidate) => candidate.id === sessionDbId);
    if (session === undefined) {
      return null;
    }
    const sessionConnections = connections
      .filter((connection) => connection.session_db_id === sessionDbId)
      .toSorted(compareConnectionViewRows)
      .map((connection) => mapConnectionViewRow(connection));
    return { session: mapSessionViewRow(session), connections: sessionConnections };
  });
}

// --- メッセージ読み取り API (timeline / notify / signaling / log / push) ---
//
// 並びは timestamp_ms 降順、同値なら id 降順（デバッグ閲覧は新しい順）

function validateMessagePageOptions(options: MessagePageOptions): {
  limit: number;
  offset: number;
} {
  const limit = options.limit ?? 50;
  const offset = options.offset ?? 0;
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new Error(`limit must be an integer in 1..200, got ${String(limit)}`);
  }
  if (!Number.isInteger(offset) || offset < 0) {
    throw new Error(`offset must be a non-negative integer, got ${String(offset)}`);
  }
  return { limit, offset };
}

// payload_json を Json へ正規化する。文字列なら JSON.parse を試み、失敗時は文字列のまま返す
function normalizePayloadJson(value: unknown): Json {
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as Json;
    } catch {
      return value;
    }
  }
  if (value === null || value === undefined) {
    return null;
  }
  return value as Json;
}

// 指定した有効なセッションのメッセージ行を読む
async function readSessionMessageRows(
  store: Store,
  tableName: SessionTableName,
  sessionDbId: number,
): Promise<Array<Record<string, unknown>>> {
  const activeSessionIds = await loadActiveSessionIds(store);
  if (!activeSessionIds.has(sessionDbId)) {
    return [];
  }
  const rows = await readSessionTableRows(store, tableName);
  return rows.filter((record) => toFiniteNumber(record.session_db_id) === sessionDbId);
}

// メッセージ行を timestamp_ms 降順、同値なら id 降順で比較する
function compareMessageRowsDesc(
  left: { timestamp_ms: number; id: number },
  right: { timestamp_ms: number; id: number },
): number {
  if (left.timestamp_ms !== right.timestamp_ms) {
    return right.timestamp_ms - left.timestamp_ms;
  }
  return right.id - left.id;
}

// メッセージ行を並べ替えてページを切り出す
function pageMessageRows<Row extends { id: number; timestamp_ms: number }>(
  rows: Row[],
  limit: number,
  offset: number,
): { rows: Row[]; totalCount: number } {
  const sorted = rows.toSorted(compareMessageRowsDesc);
  return { rows: sorted.slice(offset, offset + limit), totalCount: sorted.length };
}

// timeline_messages のページネーション付き読み取り。未初期化時は空
export async function queryTimelineMessagesPage(
  sessionDbId: number,
  options: MessagePageOptions = {},
): Promise<TimelineMessagePageResult> {
  const { limit, offset } = validateMessagePageOptions(options);
  return withSessionStore<TimelineMessagePageResult>({ rows: [], totalCount: 0 }, async (store) => {
    const records = await readSessionMessageRows(store, "timeline_messages", sessionDbId);
    const rows = records.map((record): TimelineMessagePageRow => ({
      id: requireNumber(record.id, "timeline_messages.id"),
      session_db_id: requireNumber(record.session_db_id, "timeline_messages.session_db_id"),
      connection_id: toNullableString(record.connection_id),
      timestamp_ms: requireNumber(record.timestamp_ms, "timeline_messages.timestamp_ms"),
      type: toNullableString(record.type),
      log_type: toNullableString(record.log_type),
      payload_json: normalizePayloadJson(record.payload_json),
    }));
    return pageMessageRows(rows, limit, offset);
  });
}

// notify_messages のページネーション付き読み取り。未初期化時は空
export async function queryNotifyMessagesPage(
  sessionDbId: number,
  options: MessagePageOptions = {},
): Promise<NotifyMessagePageResult> {
  const { limit, offset } = validateMessagePageOptions(options);
  return withSessionStore<NotifyMessagePageResult>({ rows: [], totalCount: 0 }, async (store) => {
    const records = await readSessionMessageRows(store, "notify_messages", sessionDbId);
    const rows = records.map((record): NotifyMessagePageRow => ({
      id: requireNumber(record.id, "notify_messages.id"),
      session_db_id: requireNumber(record.session_db_id, "notify_messages.session_db_id"),
      connection_id: toNullableString(record.connection_id),
      timestamp_ms: requireNumber(record.timestamp_ms, "notify_messages.timestamp_ms"),
      event_type: toNullableString(record.event_type),
      transport_type: toNullableString(record.transport_type),
      payload_json: normalizePayloadJson(record.payload_json),
    }));
    return pageMessageRows(rows, limit, offset);
  });
}

// signaling_messages のページネーション付き読み取り。未初期化時は空
export async function querySignalingMessagesPage(
  sessionDbId: number,
  options: MessagePageOptions = {},
): Promise<SignalingMessagePageResult> {
  const { limit, offset } = validateMessagePageOptions(options);
  return withSessionStore<SignalingMessagePageResult>(
    { rows: [], totalCount: 0 },
    async (store) => {
      const records = await readSessionMessageRows(store, "signaling_messages", sessionDbId);
      const rows = records.map((record): SignalingMessagePageRow => ({
        id: requireNumber(record.id, "signaling_messages.id"),
        session_db_id: requireNumber(record.session_db_id, "signaling_messages.session_db_id"),
        connection_id: toNullableString(record.connection_id),
        timestamp_ms: requireNumber(record.timestamp_ms, "signaling_messages.timestamp_ms"),
        type: toNullableString(record.type),
        transport_type: toNullableString(record.transport_type),
        payload_json: normalizePayloadJson(record.payload_json),
      }));
      return pageMessageRows(rows, limit, offset);
    },
  );
}

// log_messages のページネーション付き読み取り。未初期化時は空
export async function queryLogMessagesPage(
  sessionDbId: number,
  options: MessagePageOptions = {},
): Promise<LogMessagePageResult> {
  const { limit, offset } = validateMessagePageOptions(options);
  return withSessionStore<LogMessagePageResult>({ rows: [], totalCount: 0 }, async (store) => {
    const records = await readSessionMessageRows(store, "log_messages", sessionDbId);
    const rows = records.map((record): LogMessagePageRow => ({
      id: requireNumber(record.id, "log_messages.id"),
      session_db_id: requireNumber(record.session_db_id, "log_messages.session_db_id"),
      connection_id: toNullableString(record.connection_id),
      timestamp_ms: requireNumber(record.timestamp_ms, "log_messages.timestamp_ms"),
      title: toNullableString(record.title),
      payload_json: normalizePayloadJson(record.payload_json),
    }));
    return pageMessageRows(rows, limit, offset);
  });
}

// push_messages のページネーション付き読み取り。未初期化時は空
export async function queryPushMessagesPage(
  sessionDbId: number,
  options: MessagePageOptions = {},
): Promise<PushMessagePageResult> {
  const { limit, offset } = validateMessagePageOptions(options);
  return withSessionStore<PushMessagePageResult>({ rows: [], totalCount: 0 }, async (store) => {
    const records = await readSessionMessageRows(store, "push_messages", sessionDbId);
    const rows = records.map((record): PushMessagePageRow => ({
      id: requireNumber(record.id, "push_messages.id"),
      session_db_id: requireNumber(record.session_db_id, "push_messages.session_db_id"),
      connection_id: toNullableString(record.connection_id),
      timestamp_ms: requireNumber(record.timestamp_ms, "push_messages.timestamp_ms"),
      transport_type: toNullableString(record.transport_type),
      payload_json: normalizePayloadJson(record.payload_json),
    }));
    return pageMessageRows(rows, limit, offset);
  });
}

// --- E2E 用の読み取り API ---

// E2E 用: 全 connections を id 昇順で返す
export async function listConnectionRowsForE2e(): Promise<ConnectionListRow[]> {
  return withSessionStore<ConnectionListRow[]>([], async (store) => {
    const { connections } = await loadSessionViews(store);
    return connections
      .toSorted((left, right) => left.id - right.id)
      .map((connection) => mapConnectionViewRow(connection));
  });
}

// E2E 用: 全 webrtc_stats の最小カラムを id 昇順で返す
export async function listWebrtcStatsRowsForE2e(): Promise<
  Array<{
    id: number;
    session_db_id: number;
    session_id: string | null;
    connection_id: string | null;
    channel_id: string | null;
    stats_type: string | null;
  }>
> {
  return withSessionStore<
    Array<{
      id: number;
      session_db_id: number;
      session_id: string | null;
      connection_id: string | null;
      channel_id: string | null;
      stats_type: string | null;
    }>
  >([], async (store) => {
    const activeSessionIds = await loadActiveSessionIds(store);
    const rows = await readSessionTableRows(store, "webrtc_stats");
    return rows
      .map((record) => ({
        id: requireNumber(record.id, "webrtc_stats.id"),
        session_db_id: requireNumber(record.session_db_id, "webrtc_stats.session_db_id"),
        session_id: toNullableString(record.session_id),
        connection_id: toNullableString(record.connection_id),
        channel_id: toNullableString(record.channel_id),
        stats_type: toNullableString(record.stats_type),
      }))
      .filter((row) => activeSessionIds.has(row.session_db_id))
      .toSorted((left, right) => left.id - right.id);
  });
}

// E2E 用: 指定テーブルの現在有効なセッションの行を id 昇順で返す
export async function listSessionTableRowsForE2e(
  tableName: SessionTableName,
): Promise<Array<Record<string, unknown>>> {
  return withSessionStore<Array<Record<string, unknown>>>([], async (store) => {
    const activeSessionIds = await loadActiveSessionIds(store);
    const rows = await readSessionTableRows(store, tableName);
    return rows
      .filter((record) => {
        const sessionDbId = toFiniteNumber(record.session_db_id);
        return sessionDbId !== null && activeSessionIds.has(sessionDbId);
      })
      .map((record) => {
        const normalized = record;
        if (typeof normalized.id === "bigint") {
          normalized.id = Number(normalized.id);
        }
        if (typeof normalized.session_db_id === "bigint") {
          normalized.session_db_id = Number(normalized.session_db_id);
        }
        if (normalized.data instanceof Uint8Array) {
          normalized.data = [...normalized.data];
        }
        return normalized;
      })
      .toSorted((left, right) => Number(left.id) - Number(right.id));
  });
}

// --- tar 書き出し用の読み取り API ---

// tar に含める全テーブルの行
export type SessionArchiveRows = Readonly<
  Record<SessionTableName, ReadonlyArray<Record<string, unknown>>>
>;

// 空の書き出しデータを作る
function createEmptyArchiveRows(): Record<SessionTableName, Array<Record<string, unknown>>> {
  return {
    session_events: [],
    connection_events: [],
    webrtc_stats: [],
    timeline_messages: [],
    notify_messages: [],
    signaling_messages: [],
    log_messages: [],
    push_messages: [],
    data_channel_messages: [],
    rpc_objects: [],
    codec_capabilities: [],
  };
}

/**
 * 選択したセッションの全テーブルの行を読み取る
 *
 * stats のバッファと未コミットのメッセージを先に書き出してから、session_db_id が
 * 一致する行だけを返す。削除済み・存在しないセッションは例外にする。
 */
export async function readSessionArchiveRows(sessionDbId: number): Promise<SessionArchiveRows> {
  await flushStatsBuffer(sessionDbId);
  return enqueueWrite(async () => {
    const store = getSessionStore();
    if (store === null) {
      throw new Error("Cannot export session: session store is not open");
    }
    await commitSessionStore();
    const activeSessionIds = await loadActiveSessionIds(store);
    if (!activeSessionIds.has(sessionDbId)) {
      throw new Error(`Cannot export session: session not found: sessionDbId=${sessionDbId}`);
    }
    const result = createEmptyArchiveRows();
    for (const tableName of SESSION_TABLE_NAMES) {
      const rows = await readSessionTableRows(store, tableName);
      result[tableName] = rows.filter(
        (record) => toFiniteNumber(record.session_db_id) === sessionDbId,
      );
    }
    return result;
  });
}
