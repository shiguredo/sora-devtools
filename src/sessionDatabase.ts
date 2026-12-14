// Ake + DuckDB-Wasm によるセッション・接続メタデータの永続化
//
// 書き込みは Ake（OPFS 上の Parquet、追記専用）、読み取りは Ake のスナップショットを
// DuckDB-Wasm のメモリ上のデータベースに登録して行う。
// 未初期化・初期化失敗時は各 API を no-op とし、既存の接続・デバッグ機能を継続させる。

import type { AsyncDuckDBConnection } from "@duckdb/duckdb-wasm";
import type { DroppedRows, Snapshot, Store } from "@shiguredo/ake";

import { setSoraErrorAlertMessage } from "@/app/signals";
import {
  arrowTableToRecords,
  forgetRegisteredFiles,
  prepareSessionViews,
  querySnapshotForE2e,
  terminateSessionDuckdb,
} from "@/sessionDuckdb";
import {
  closeSessionStore,
  commitSessionStore,
  getSessionStore,
  getSessionTables,
  isSessionStoreOpen,
  openSessionStore,
  openTemporarySessionStore,
  removeSessionStoreDirectory,
  tryAcquireExclusiveStoreOpenLock,
} from "@/sessionStorage";
import { computeStatsAggregates, computeStatsTimeseries } from "@/statsQuery";
import type { StatsAggregates, StatsSourceRow, StatsTimeseriesPoint } from "@/statsQuery";
import { computeStreamTimeseriesForId, listStatsStreams } from "@/statsStreamQuery";
import type {
  StatsStreamSummary,
  StatsStreamTimeseriesPoint,
  StreamSourceRow,
} from "@/statsStreamQuery";
import type {
  Json,
  LogMessage,
  NotifyMessage,
  PushMessage,
  SignalingMessage,
  TimelineMessage,
} from "@/types";
import type { NormalizedWebrtcStat } from "@/webrtcStatsNormalizer";

// 読み取り API の戻り型（時刻は ISO 相当の文字列）
export interface SessionListRow {
  id: number;
  session_id: string | null;
  channel_id: string | null;
  role: string | null;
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

export interface StatsPageRow {
  id: number;
  timestamp_ms: number;
  stats_type: string | null;
  stats_id: string | null;
  kind: string | null;
  packets_received: number | null;
  packets_sent: number | null;
  bytes_received: number | null;
  bytes_sent: number | null;
  round_trip_time: number | null;
}

export interface StatsPageResult {
  rows: StatsPageRow[];
  totalCount: number;
}

export interface StatsTimeseriesOptions {
  intervalSec?: number;
}

export interface StatsPageOptions {
  limit?: number;
  offset?: number;
  // 指定時は stats_type で絞り込む
  statsType?: string;
  // 指定時は stats_id で絞り込む（statsType と併用可）
  statsId?: string;
}

export type StatsRawMetric =
  | "bytes_sent"
  | "bytes_received"
  | "packets_sent"
  | "packets_received"
  | "round_trip_time";

export interface StatsRawSeriesOptions {
  metric: StatsRawMetric;
  statsType: string;
  // 省略時は当該 type の全 stats_id（描画側で上限あり）
  statsId?: string;
}

export interface StatsRawSeriesPoint {
  timestamp_ms: number;
  stats_id: string;
  value: number;
}

export type { StatsAggregates, StatsTimeseriesPoint } from "@/statsQuery";
export type {
  StatsStreamSummary,
  StatsStreamTimeseriesPoint,
  StatsStreamType,
} from "@/statsStreamQuery";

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

// 旧 DuckDB 実装が OPFS に作っていたデータベースファイルの名前
// Ake へ移行しても不要になるため、履歴削除時にあわせて削除する
const LEGACY_DB_FILE_NAMES = [
  "sora-devtools-sessions.db",
  "sora-devtools-sessions.db.wal",
  "sora-devtools-sessions.db.tmp",
];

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

// 集計・時系列で一度にメモリへ読み込む stats 行数の上限
// 古い実装は 10,000 行を超えた分を間引いて削除していたため、同程度の上限を読み取り側に設ける
const STATS_READ_LIMIT = 20_000;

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
// 書き込みと読み取りを直列化する（DuckDB-Wasm の同一接続への並行 query を避ける）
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

// 旧 DuckDB 実装の OPFS ファイルを削除する
async function deleteLegacySessionDatabaseFiles(): Promise<void> {
  if (!isOpfsSupported()) {
    return;
  }
  const root = await navigator.storage.getDirectory();
  for (const name of LEGACY_DB_FILE_NAMES) {
    try {
      await root.removeEntry(name, { recursive: true });
    } catch {
      // 存在しない場合は無視する
    }
  }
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

// コンパクションで置き換えられたセグメントを読もうとしたときのエラーかどうか
function isMissingSnapshotFileError(error: unknown): boolean {
  if (
    typeof DOMException !== "undefined" &&
    error instanceof DOMException &&
    error.name === "NotFoundError"
  ) {
    return true;
  }
  return error instanceof Error && error.message.includes("NotFoundError");
}

interface PreparedSessionSnapshot {
  readonly snapshot: Snapshot;
  readonly connection: AsyncDuckDBConnection;
}

// スナップショットを取得してビューを作る
// 取得とファイル登録の間に自動コンパクションが走るとファイルが消えるため、作り直して再試行する
async function prepareSessionSnapshot(store: Store): Promise<PreparedSessionSnapshot> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const snapshot = await store.snapshot();
    try {
      return { snapshot, connection: await prepareSessionViews(snapshot) };
    } catch (error) {
      await snapshot.close();
      lastError = error;
      if (!isMissingSnapshotFileError(error)) {
        throw error;
      }
    }
  }
  if (lastError instanceof Error) {
    throw lastError;
  }
  throw new Error("Failed to prepare session views");
}

// 読み取りパスで使うビューを作って接続を返す
async function withSessionConnection<T>(
  fallback: T,
  operation: (connection: AsyncDuckDBConnection) => Promise<T>,
): Promise<T> {
  return enqueueWrite(async () => {
    const store = getSessionStore();
    if (store === null) {
      return fallback;
    }
    const prepared = await prepareSessionSnapshot(store);
    try {
      return await operation(prepared.connection);
    } finally {
      await prepared.snapshot.close();
    }
  });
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
  const prepared = await prepareSessionSnapshot(store);
  try {
    const statement = await prepared.connection.prepare(
      `SELECT COALESCE(max(version), 0) AS version FROM ${table} WHERE ${column} = ?`,
    );
    try {
      const result = await statement.query(value);
      const records = arrowTableToRecords(result);
      const rawVersion = records[0]?.version;
      if (typeof rawVersion === "bigint") {
        return rawVersion;
      }
      if (typeof rawVersion === "number") {
        return BigInt(rawVersion);
      }
      return 0n;
    } finally {
      await statement.close();
    }
  } finally {
    await prepared.snapshot.close();
  }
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
  const prepared = await prepareSessionSnapshot(store);
  try {
    const statement = await prepared.connection.prepare(`
      SELECT connection_db_id, session_db_id, max(version) AS version
      FROM connection_events
      WHERE connection_id = ?
      GROUP BY connection_db_id, session_db_id
      ORDER BY version DESC
      LIMIT 1
    `);
    try {
      const result = await statement.query(connectionId);
      const records = arrowTableToRecords(result);
      if (records.length === 0) {
        return null;
      }
      const [first] = records;
      const connectionDbId = requireBigInt(
        first.connection_db_id,
        "connection_events.connection_db_id",
      );
      const sessionDbId = requireBigInt(first.session_db_id, "connection_events.session_db_id");
      const version = requireBigInt(first.version, "connection_events.version");
      const state: ConnectionWriteState = {
        connectionDbId,
        sessionDbId,
        version,
      };
      connectionWriteStates.set(connectionId, state);
      return state;
    } finally {
      await statement.close();
    }
  } finally {
    await prepared.snapshot.close();
  }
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
    if (!isSessionStoreOpen()) {
      warnUnavailable("updateSessionIdAndConnectionId");
      return;
    }
    try {
      const version = await resolveSessionVersion(id);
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
    if (!isSessionStoreOpen()) {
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
    if (!isSessionStoreOpen()) {
      warnUnavailable("updateSessionEndedAt");
      return;
    }
    try {
      const version = await resolveSessionVersion(id);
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
    if (!isSessionStoreOpen()) {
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

    await forgetRegisteredFiles();
    await terminateSessionDuckdb();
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
// stats のようなバッファは持たず、都度 1 行追記する。
// コミットは行わず、stats の flush や切断時のコミットにまとめる。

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

// E2E 専用: アプリ側とは別の DuckDB-Wasm で、Ake のスナップショットへ SQL を実行する
export async function querySessionDatabaseForE2e(
  sql: string,
): Promise<Array<Record<string, unknown>>> {
  return enqueueWrite(async () => {
    const store = getSessionStore();
    // アプリ側のストアが開いている場合は、その DuckDB-Wasm とスナップショットを使う
    if (store !== null) {
      const prepared = await prepareSessionSnapshot(store);
      try {
        const table = await prepared.connection.query(sql);
        return arrowTableToRecords(table);
      } finally {
        await prepared.snapshot.close();
      }
    }

    // アプリ側のストアが閉じている場合は、一時クライアントでスナップショットを読む
    const temporaryStore = await openTemporarySessionStore();
    try {
      const snapshot = await temporaryStore.snapshot();
      try {
        return await querySnapshotForE2e(snapshot, sql);
      } finally {
        await snapshot.close();
      }
    } finally {
      await temporaryStore.close();
    }
  });
}

// E2E ヘルパーから Ake のストアと旧 DuckDB ファイルを削除するために export する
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
    await deleteLegacySessionDatabaseFiles();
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
      await deleteLegacySessionDatabaseFiles();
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
  // DuckDB の TIMESTAMP が Date で返る場合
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

function mapSessionListRow(record: Record<string, unknown>): SessionListRow {
  return {
    id: requireNumber(record.id, "sessions.id"),
    session_id: toNullableString(record.session_id),
    channel_id: toNullableString(record.channel_id),
    role: toNullableString(record.role),
    started_at: toNullableString(record.started_at),
    ended_at: toNullableString(record.ended_at),
  };
}

function mapConnectionListRow(record: Record<string, unknown>): ConnectionListRow {
  return {
    id: requireNumber(record.id, "connections.id"),
    session_db_id: requireNumber(record.session_db_id, "connections.session_db_id"),
    session_id: toNullableString(record.session_id),
    connection_id: toNullableString(record.connection_id),
    sora_client_id: toNullableString(record.sora_client_id),
    channel_id: toNullableString(record.channel_id),
    signaling_url: toNullableString(record.signaling_url),
    started_at: toNullableString(record.started_at),
    ended_at: toNullableString(record.ended_at),
  };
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

const SESSION_LIST_SELECT = `
  SELECT
    id,
    session_id,
    channel_id,
    role,
    started_at,
    ended_at
  FROM sessions
`;

// 一覧（session 行単位）。未初期化時は空配列
export async function listSessions(filter: SessionListFilter = {}): Promise<SessionListRow[]> {
  return withSessionConnection<SessionListRow[]>([], async (connection) => {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (filter.sessionId !== undefined) {
      conditions.push("session_id = ?");
      params.push(filter.sessionId);
    }
    if (filter.channelId !== undefined) {
      conditions.push("channel_id = ?");
      params.push(filter.channelId);
    }
    if (filter.from !== undefined) {
      conditions.push("started_at_ms >= ?");
      params.push(dateOnlyToUtcStartMs(filter.from));
    }
    if (filter.to !== undefined) {
      conditions.push("started_at_ms < ?");
      params.push(dateOnlyToExclusiveEndMs(filter.to));
    }
    if (filter.connectionId !== undefined) {
      conditions.push(`EXISTS (
        SELECT 1 FROM connections c
        WHERE c.session_db_id = sessions.id AND c.connection_id = ?
      )`);
      params.push(filter.connectionId);
    }
    let sql = SESSION_LIST_SELECT;
    if (conditions.length > 0) {
      sql += ` WHERE ${conditions.join(" AND ")}`;
    }
    sql += " ORDER BY started_at DESC NULLS LAST, id DESC";
    const statement = await connection.prepare(sql);
    try {
      const table = await statement.query(...params);
      return arrowTableToRecords(table).map((record) => mapSessionListRow(record));
    } finally {
      await statement.close();
    }
  });
}

// 詳細（session + connections）。無ければ null。未初期化時も null
export async function getSession(sessionDbId: number): Promise<SessionDetail | null> {
  return withSessionConnection<SessionDetail | null>(null, async (connection) => {
    const sessionStatement = await connection.prepare(`
      ${SESSION_LIST_SELECT}
      WHERE id = ?
    `);
    let sessionRow: SessionListRow | null = null;
    try {
      const sessionTable = await sessionStatement.query(sessionDbId);
      const sessionRecords = arrowTableToRecords(sessionTable);
      if (sessionRecords.length === 0) {
        return null;
      }
      const [first] = sessionRecords;
      sessionRow = mapSessionListRow(first);
    } finally {
      await sessionStatement.close();
    }

    const connectionStatement = await connection.prepare(`
      SELECT
        id,
        session_db_id,
        session_id,
        connection_id,
        sora_client_id,
        channel_id,
        signaling_url,
        started_at,
        ended_at
      FROM connections
      WHERE session_db_id = ?
      ORDER BY started_at ASC NULLS LAST, id ASC
    `);
    try {
      const connectionTable = await connectionStatement.query(sessionDbId);
      const connections = arrowTableToRecords(connectionTable).map((record) =>
        mapConnectionListRow(record),
      );
      return { session: sessionRow, connections };
    } finally {
      await connectionStatement.close();
    }
  });
}

async function loadStatsSourceRowsUnlocked(
  connection: AsyncDuckDBConnection,
  sessionDbId: number,
): Promise<StatsSourceRow[]> {
  const statement = await connection.prepare(`
    SELECT
      id,
      timestamp_ms,
      stats_type,
      stats_id,
      packets_received,
      packets_lost,
      packets_sent,
      bytes_received,
      bytes_sent,
      round_trip_time
    FROM webrtc_stats
    WHERE session_db_id = ?
    ORDER BY timestamp_ms DESC, id DESC
    LIMIT ${STATS_READ_LIMIT}
  `);
  try {
    const table = await statement.query(sessionDbId);
    const rows = arrowTableToRecords(table).map((record) => {
      const statsType = toNullableString(record.stats_type);
      const statsId = toNullableString(record.stats_id);
      return {
        id: requireNumber(record.id, "webrtc_stats.id"),
        timestamp_ms: requireNumber(record.timestamp_ms, "webrtc_stats.timestamp_ms"),
        stats_type: statsType ?? "",
        stats_id: statsId ?? "",
        packets_received: toFiniteNumber(record.packets_received),
        packets_lost: toFiniteNumber(record.packets_lost),
        packets_sent: toFiniteNumber(record.packets_sent),
        bytes_received: toFiniteNumber(record.bytes_received),
        bytes_sent: toFiniteNumber(record.bytes_sent),
        round_trip_time: toFiniteNumber(record.round_trip_time),
      };
    });
    // クエリは新しい順で返るため、時系列処理用に古い順へ戻す
    rows.reverse();
    return rows;
  } finally {
    await statement.close();
  }
}

// 集計値。未初期化時は全フィールド null
export async function queryStatsAggregates(sessionDbId: number): Promise<StatsAggregates> {
  return withSessionConnection<StatsAggregates>(computeStatsAggregates([]), async (connection) => {
    const rows = await loadStatsSourceRowsUnlocked(connection, sessionDbId);
    return computeStatsAggregates(rows);
  });
}

// 時系列サンプリング。intervalSec は 1 / 10 / 60（省略時 1。収集間隔に合わせた 1 秒が既定）
export async function queryStatsTimeseries(
  sessionDbId: number,
  options: StatsTimeseriesOptions = {},
): Promise<StatsTimeseriesPoint[]> {
  const intervalSec = options.intervalSec ?? 1;
  if (intervalSec !== 1 && intervalSec !== 10 && intervalSec !== 60) {
    throw new Error(`intervalSec must be 1, 10, or 60, got ${String(intervalSec)}`);
  }
  return withSessionConnection<StatsTimeseriesPoint[]>([], async (connection) => {
    const rows = await loadStatsSourceRowsUnlocked(connection, sessionDbId);
    return computeStatsTimeseries(rows, intervalSec);
  });
}

// ページネーション付き生データ
export async function queryStatsPage(
  sessionDbId: number,
  options: StatsPageOptions = {},
): Promise<StatsPageResult> {
  const limit = options.limit ?? 50;
  const offset = options.offset ?? 0;
  const { statsType } = options;
  const { statsId } = options;
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new Error(`limit must be an integer in 1..200, got ${String(limit)}`);
  }
  if (!Number.isInteger(offset) || offset < 0) {
    throw new Error(`offset must be a non-negative integer, got ${String(offset)}`);
  }
  if (statsType !== undefined && statsType === "") {
    throw new Error("statsType must be a non-empty string when provided");
  }
  if (statsId !== undefined && statsId === "") {
    throw new Error("statsId must be a non-empty string when provided");
  }
  return withSessionConnection<StatsPageResult>({ rows: [], totalCount: 0 }, async (connection) => {
    const filters: string[] = ["session_db_id = ?"];
    const filterParams: Array<number | string> = [sessionDbId];
    if (statsType !== undefined) {
      filters.push("stats_type = ?");
      filterParams.push(statsType);
    }
    if (statsId !== undefined) {
      filters.push("stats_id = ?");
      filterParams.push(statsId);
    }
    const whereClause = filters.join(" AND ");

    const countStatement = await connection.prepare(`
      SELECT COUNT(*) AS total_count
      FROM webrtc_stats
      WHERE ${whereClause}
    `);
    let totalCount = 0;
    try {
      const countTable = await countStatement.query(...filterParams);
      const countRecords = arrowTableToRecords(countTable);
      if (countRecords.length > 0) {
        const [first] = countRecords;
        totalCount = requireNumber(first.total_count, "webrtc_stats total_count");
      }
    } finally {
      await countStatement.close();
    }

    const pageStatement = await connection.prepare(`
      SELECT
        id,
        timestamp_ms,
        stats_type,
        stats_id,
        kind,
        packets_received,
        packets_sent,
        bytes_received,
        bytes_sent,
        round_trip_time
      FROM webrtc_stats
      WHERE ${whereClause}
      ORDER BY timestamp_ms ASC, id ASC
      LIMIT ?
      OFFSET ?
    `);
    try {
      const pageTable = await pageStatement.query(...filterParams, limit, offset);
      const rows = arrowTableToRecords(pageTable).map((record): StatsPageRow => ({
        id: requireNumber(record.id, "webrtc_stats.id"),
        timestamp_ms: requireNumber(record.timestamp_ms, "webrtc_stats.timestamp_ms"),
        stats_type: toNullableString(record.stats_type),
        stats_id: toNullableString(record.stats_id),
        kind: toNullableString(record.kind),
        packets_received: toFiniteNumber(record.packets_received),
        packets_sent: toFiniteNumber(record.packets_sent),
        bytes_received: toFiniteNumber(record.bytes_received),
        bytes_sent: toFiniteNumber(record.bytes_sent),
        round_trip_time: toFiniteNumber(record.round_trip_time),
      }));
      return { rows, totalCount };
    } finally {
      await pageStatement.close();
    }
  });
}

const RAW_METRIC_COLUMNS: Record<StatsRawMetric, string> = {
  bytes_sent: "bytes_sent",
  bytes_received: "bytes_received",
  packets_sent: "packets_sent",
  packets_received: "packets_received",
  round_trip_time: "round_trip_time",
};

// 生データグラフ用: 指定 type / metric の時系列（最大 20000 点）
export async function queryStatsRawSeries(
  sessionDbId: number,
  options: StatsRawSeriesOptions,
): Promise<StatsRawSeriesPoint[]> {
  const column = RAW_METRIC_COLUMNS[options.metric];
  if (options.statsType === "") {
    throw new Error("statsType must be a non-empty string");
  }
  if (options.statsId !== undefined && options.statsId === "") {
    throw new Error("statsId must be a non-empty string when provided");
  }
  const hasStatsId = options.statsId !== undefined;
  return withSessionConnection<StatsRawSeriesPoint[]>([], async (connection) => {
    // カラム名はホワイトリスト済み。プレースホルダには入れられない
    const sql = hasStatsId
      ? `
      SELECT timestamp_ms, stats_id, ${column} AS value
      FROM webrtc_stats
      WHERE session_db_id = ?
        AND stats_type = ?
        AND stats_id = ?
        AND ${column} IS NOT NULL
      ORDER BY timestamp_ms ASC, id ASC
      LIMIT 20000
    `
      : `
      SELECT timestamp_ms, stats_id, ${column} AS value
      FROM webrtc_stats
      WHERE session_db_id = ?
        AND stats_type = ?
        AND ${column} IS NOT NULL
      ORDER BY timestamp_ms ASC, id ASC
      LIMIT 20000
    `;
    const statement = await connection.prepare(sql);
    try {
      const table = hasStatsId
        ? await statement.query(sessionDbId, options.statsType, options.statsId)
        : await statement.query(sessionDbId, options.statsType);
      const points: StatsRawSeriesPoint[] = [];
      for (const record of arrowTableToRecords(table)) {
        const statsId = toNullableString(record.stats_id);
        const value = toFiniteNumber(record.value);
        if (statsId === null || value === null) {
          continue;
        }
        points.push({
          timestamp_ms: requireNumber(record.timestamp_ms, "webrtc_stats.timestamp_ms"),
          stats_id: statsId,
          value,
        });
      }
      return points;
    } finally {
      await statement.close();
    }
  });
}

// セッション内の stats_type 一覧（生データ絞り込み用）
export async function listStatsTypes(sessionDbId: number): Promise<string[]> {
  return withSessionConnection<string[]>([], async (connection) => {
    const statement = await connection.prepare(`
      SELECT DISTINCT stats_type
      FROM webrtc_stats
      WHERE session_db_id = ?
        AND stats_type IS NOT NULL
      ORDER BY stats_type ASC
    `);
    try {
      const table = await statement.query(sessionDbId);
      const types: string[] = [];
      for (const record of arrowTableToRecords(table)) {
        const statsType = toNullableString(record.stats_type);
        if (statsType !== null) {
          types.push(statsType);
        }
      }
      return types;
    } finally {
      await statement.close();
    }
  });
}

// 指定 stats_type 内の stats_id 一覧
export async function listStatsIds(sessionDbId: number, statsType: string): Promise<string[]> {
  if (statsType === "") {
    throw new Error("statsType must be a non-empty string");
  }
  return withSessionConnection<string[]>([], async (connection) => {
    const statement = await connection.prepare(`
      SELECT DISTINCT stats_id
      FROM webrtc_stats
      WHERE session_db_id = ?
        AND stats_type = ?
        AND stats_id IS NOT NULL
      ORDER BY stats_id ASC
    `);
    try {
      const table = await statement.query(sessionDbId, statsType);
      const ids: string[] = [];
      for (const record of arrowTableToRecords(table)) {
        const statsId = toNullableString(record.stats_id);
        if (statsId !== null) {
          ids.push(statsId);
        }
      }
      return ids;
    } finally {
      await statement.close();
    }
  });
}

async function loadStreamSourceRowsUnlocked(
  connection: AsyncDuckDBConnection,
  sessionDbId: number,
): Promise<StreamSourceRow[]> {
  const statement = await connection.prepare(`
    SELECT
      id,
      timestamp_ms,
      stats_type,
      stats_id,
      kind,
      packets_received,
      packets_sent,
      bytes_received,
      bytes_sent,
      round_trip_time
    FROM webrtc_stats
    WHERE session_db_id = ?
      AND stats_type IN ('outbound-rtp', 'inbound-rtp', 'candidate-pair')
    ORDER BY timestamp_ms DESC, id DESC
    LIMIT ${STATS_READ_LIMIT}
  `);
  try {
    const table = await statement.query(sessionDbId);
    const rows = arrowTableToRecords(table).map((record) => {
      const statsType = toNullableString(record.stats_type);
      const statsId = toNullableString(record.stats_id);
      return {
        id: requireNumber(record.id, "webrtc_stats.id"),
        timestamp_ms: requireNumber(record.timestamp_ms, "webrtc_stats.timestamp_ms"),
        stats_type: statsType ?? "",
        stats_id: statsId ?? "",
        kind: toNullableString(record.kind),
        packets_received: toFiniteNumber(record.packets_received),
        packets_sent: toFiniteNumber(record.packets_sent),
        bytes_received: toFiniteNumber(record.bytes_received),
        bytes_sent: toFiniteNumber(record.bytes_sent),
        round_trip_time: toFiniteNumber(record.round_trip_time),
      };
    });
    // クエリは新しい順で返るため、時系列処理用に古い順へ戻す
    rows.reverse();
    return rows;
  } finally {
    await statement.close();
  }
}

// ストリーム一覧（outbound / inbound / candidate-pair）
export async function queryStatsStreams(sessionDbId: number): Promise<StatsStreamSummary[]> {
  return withSessionConnection<StatsStreamSummary[]>([], async (connection) => {
    const rows = await loadStreamSourceRowsUnlocked(connection, sessionDbId);
    return listStatsStreams(rows);
  });
}

// 1 ストリームの差分時系列
export async function queryStatsStreamTimeseries(
  sessionDbId: number,
  statsId: string,
): Promise<StatsStreamTimeseriesPoint[]> {
  if (statsId === "") {
    throw new Error("statsId must be a non-empty string");
  }
  return withSessionConnection<StatsStreamTimeseriesPoint[]>([], async (connection) => {
    const rows = await loadStreamSourceRowsUnlocked(connection, sessionDbId);
    return computeStreamTimeseriesForId(rows, statsId);
  });
}

// --- メッセージ読み取り API (timeline / notify / signaling / log / push) ---
//
// 命名・契約は queryStatsPage / StatsPageRow に揃えるが、並びは
// ORDER BY timestamp_ms DESC, id DESC（デバッグ閲覧は新しい順。queryStatsPage の ASC とは意図的に異なる）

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

async function countMessagesUnlocked(
  connection: AsyncDuckDBConnection,
  table: string,
  sessionDbId: number,
): Promise<number> {
  const statement = await connection.prepare(
    `SELECT COUNT(*) AS total_count FROM ${table} WHERE session_db_id = ?`,
  );
  try {
    const countTable = await statement.query(sessionDbId);
    const records = arrowTableToRecords(countTable);
    if (records.length === 0) {
      return 0;
    }
    const [first] = records;
    return requireNumber(first.total_count, `${table} total_count`);
  } finally {
    await statement.close();
  }
}

// timeline_messages のページネーション付き読み取り。未初期化時は空
export async function queryTimelineMessagesPage(
  sessionDbId: number,
  options: MessagePageOptions = {},
): Promise<TimelineMessagePageResult> {
  const { limit, offset } = validateMessagePageOptions(options);
  return withSessionConnection<TimelineMessagePageResult>(
    { rows: [], totalCount: 0 },
    async (connection) => {
      const totalCount = await countMessagesUnlocked(connection, "timeline_messages", sessionDbId);
      const statement = await connection.prepare(`
        SELECT id, session_db_id, connection_id, timestamp_ms, type, log_type, payload_json
        FROM timeline_messages
        WHERE session_db_id = ?
        ORDER BY timestamp_ms DESC, id DESC
        LIMIT ?
        OFFSET ?
      `);
      try {
        const pageTable = await statement.query(sessionDbId, limit, offset);
        const rows = arrowTableToRecords(pageTable).map((record): TimelineMessagePageRow => ({
          id: requireNumber(record.id, "timeline_messages.id"),
          session_db_id: requireNumber(record.session_db_id, "timeline_messages.session_db_id"),
          connection_id: toNullableString(record.connection_id),
          timestamp_ms: requireNumber(record.timestamp_ms, "timeline_messages.timestamp_ms"),
          type: toNullableString(record.type),
          log_type: toNullableString(record.log_type),
          payload_json: normalizePayloadJson(record.payload_json),
        }));
        return { rows, totalCount };
      } finally {
        await statement.close();
      }
    },
  );
}

// notify_messages のページネーション付き読み取り。未初期化時は空
export async function queryNotifyMessagesPage(
  sessionDbId: number,
  options: MessagePageOptions = {},
): Promise<NotifyMessagePageResult> {
  const { limit, offset } = validateMessagePageOptions(options);
  return withSessionConnection<NotifyMessagePageResult>(
    { rows: [], totalCount: 0 },
    async (connection) => {
      const totalCount = await countMessagesUnlocked(connection, "notify_messages", sessionDbId);
      const statement = await connection.prepare(`
        SELECT id, session_db_id, connection_id, timestamp_ms, event_type, transport_type, payload_json
        FROM notify_messages
        WHERE session_db_id = ?
        ORDER BY timestamp_ms DESC, id DESC
        LIMIT ?
        OFFSET ?
      `);
      try {
        const pageTable = await statement.query(sessionDbId, limit, offset);
        const rows = arrowTableToRecords(pageTable).map((record): NotifyMessagePageRow => ({
          id: requireNumber(record.id, "notify_messages.id"),
          session_db_id: requireNumber(record.session_db_id, "notify_messages.session_db_id"),
          connection_id: toNullableString(record.connection_id),
          timestamp_ms: requireNumber(record.timestamp_ms, "notify_messages.timestamp_ms"),
          event_type: toNullableString(record.event_type),
          transport_type: toNullableString(record.transport_type),
          payload_json: normalizePayloadJson(record.payload_json),
        }));
        return { rows, totalCount };
      } finally {
        await statement.close();
      }
    },
  );
}

// signaling_messages のページネーション付き読み取り。未初期化時は空
export async function querySignalingMessagesPage(
  sessionDbId: number,
  options: MessagePageOptions = {},
): Promise<SignalingMessagePageResult> {
  const { limit, offset } = validateMessagePageOptions(options);
  return withSessionConnection<SignalingMessagePageResult>(
    { rows: [], totalCount: 0 },
    async (connection) => {
      const totalCount = await countMessagesUnlocked(connection, "signaling_messages", sessionDbId);
      const statement = await connection.prepare(`
        SELECT id, session_db_id, connection_id, timestamp_ms, type, transport_type, payload_json
        FROM signaling_messages
        WHERE session_db_id = ?
        ORDER BY timestamp_ms DESC, id DESC
        LIMIT ?
        OFFSET ?
      `);
      try {
        const pageTable = await statement.query(sessionDbId, limit, offset);
        const rows = arrowTableToRecords(pageTable).map((record): SignalingMessagePageRow => ({
          id: requireNumber(record.id, "signaling_messages.id"),
          session_db_id: requireNumber(record.session_db_id, "signaling_messages.session_db_id"),
          connection_id: toNullableString(record.connection_id),
          timestamp_ms: requireNumber(record.timestamp_ms, "signaling_messages.timestamp_ms"),
          type: toNullableString(record.type),
          transport_type: toNullableString(record.transport_type),
          payload_json: normalizePayloadJson(record.payload_json),
        }));
        return { rows, totalCount };
      } finally {
        await statement.close();
      }
    },
  );
}

// log_messages のページネーション付き読み取り。未初期化時は空
export async function queryLogMessagesPage(
  sessionDbId: number,
  options: MessagePageOptions = {},
): Promise<LogMessagePageResult> {
  const { limit, offset } = validateMessagePageOptions(options);
  return withSessionConnection<LogMessagePageResult>(
    { rows: [], totalCount: 0 },
    async (connection) => {
      const totalCount = await countMessagesUnlocked(connection, "log_messages", sessionDbId);
      const statement = await connection.prepare(`
        SELECT id, session_db_id, connection_id, timestamp_ms, title, payload_json
        FROM log_messages
        WHERE session_db_id = ?
        ORDER BY timestamp_ms DESC, id DESC
        LIMIT ?
        OFFSET ?
      `);
      try {
        const pageTable = await statement.query(sessionDbId, limit, offset);
        const rows = arrowTableToRecords(pageTable).map((record): LogMessagePageRow => ({
          id: requireNumber(record.id, "log_messages.id"),
          session_db_id: requireNumber(record.session_db_id, "log_messages.session_db_id"),
          connection_id: toNullableString(record.connection_id),
          timestamp_ms: requireNumber(record.timestamp_ms, "log_messages.timestamp_ms"),
          title: toNullableString(record.title),
          payload_json: normalizePayloadJson(record.payload_json),
        }));
        return { rows, totalCount };
      } finally {
        await statement.close();
      }
    },
  );
}

// push_messages のページネーション付き読み取り。未初期化時は空
export async function queryPushMessagesPage(
  sessionDbId: number,
  options: MessagePageOptions = {},
): Promise<PushMessagePageResult> {
  const { limit, offset } = validateMessagePageOptions(options);
  return withSessionConnection<PushMessagePageResult>(
    { rows: [], totalCount: 0 },
    async (connection) => {
      const totalCount = await countMessagesUnlocked(connection, "push_messages", sessionDbId);
      const statement = await connection.prepare(`
        SELECT id, session_db_id, connection_id, timestamp_ms, transport_type, payload_json
        FROM push_messages
        WHERE session_db_id = ?
        ORDER BY timestamp_ms DESC, id DESC
        LIMIT ?
        OFFSET ?
      `);
      try {
        const pageTable = await statement.query(sessionDbId, limit, offset);
        const rows = arrowTableToRecords(pageTable).map((record): PushMessagePageRow => ({
          id: requireNumber(record.id, "push_messages.id"),
          session_db_id: requireNumber(record.session_db_id, "push_messages.session_db_id"),
          connection_id: toNullableString(record.connection_id),
          timestamp_ms: requireNumber(record.timestamp_ms, "push_messages.timestamp_ms"),
          transport_type: toNullableString(record.transport_type),
          payload_json: normalizePayloadJson(record.payload_json),
        }));
        return { rows, totalCount };
      } finally {
        await statement.close();
      }
    },
  );
}
