// Ake に追記したイベント行から Sessions の表示用ビューを組み立てる純粋関数
//
// sessions / connections は追記専用のイベント行を version 順に読み、カラムごとに
// 最新の非 NULL 値を採用して最新状態を再構築する。削除済みのセッションは除外する。
// 追記専用テーブルの行は、削除済みセッションに属する行を読み取り側で除外する。

// sessions テーブルのイベント行から組み立てる 1 セッション分の状態
export interface SessionViewRow {
  readonly id: number;
  readonly session_id: string | null;
  readonly channel_id: string | null;
  readonly role: string | null;
  readonly connection_id: string | null;
  readonly started_at_ms: number | null;
  readonly ended_at_ms: number | null;
}

// connections テーブルのイベント行から組み立てる 1 接続分の状態
export interface ConnectionViewRow {
  readonly id: number;
  readonly session_db_id: number;
  readonly session_id: string | null;
  readonly connection_id: string | null;
  readonly sora_client_id: string | null;
  readonly channel_id: string | null;
  readonly signaling_url: string | null;
  readonly started_at_ms: number | null;
  readonly ended_at_ms: number | null;
}

// session_events の行のうち、ビューの組み立てに使うカラム
export interface SessionEventRow {
  readonly session_db_id: bigint;
  readonly version: bigint;
  readonly deleted: boolean;
  readonly channel_id: string | null;
  readonly role: string | null;
  readonly session_id: string | null;
  readonly connection_id: string | null;
  readonly started_at_ms: number | null;
  readonly ended_at_ms: number | null;
}

// connection_events の行のうち、ビューの組み立てに使うカラム
export interface ConnectionEventRow {
  readonly connection_db_id: bigint;
  readonly session_db_id: bigint;
  readonly version: bigint;
  readonly session_id: string | null;
  readonly connection_id: string | null;
  readonly sora_client_id: string | null;
  readonly channel_id: string | null;
  readonly signaling_url: string | null;
  readonly started_at_ms: number | null;
  readonly ended_at_ms: number | null;
}

// version の昇順で比較する
function compareByVersion(left: { version: bigint }, right: { version: bigint }): number {
  if (left.version < right.version) {
    return -1;
  }
  if (left.version > right.version) {
    return 1;
  }
  return 0;
}

// セッションの組み立て途中の状態
interface SessionAccumulator {
  readonly id: bigint;
  session_id: string | null;
  channel_id: string | null;
  role: string | null;
  connection_id: string | null;
  started_at_ms: number | null;
  ended_at_ms: number | null;
  deleted: boolean;
}

// 接続の組み立て途中の状態
interface ConnectionAccumulator {
  readonly id: bigint;
  session_db_id: bigint;
  session_id: string | null;
  connection_id: string | null;
  sora_client_id: string | null;
  channel_id: string | null;
  signaling_url: string | null;
  started_at_ms: number | null;
  ended_at_ms: number | null;
}

// 2 つの時刻の最小値を求める。片方が null なら他方、両方 null なら null
function minTimestamp(left: number | null, right: number | null): number | null {
  if (right === null) {
    return left;
  }
  if (left === null) {
    return right;
  }
  return Math.min(left, right);
}

// 2 つの時刻の最大値を求める。片方が null なら他方、両方 null なら null
function maxTimestamp(left: number | null, right: number | null): number | null {
  if (right === null) {
    return left;
  }
  if (left === null) {
    return right;
  }
  return Math.max(left, right);
}

/**
 * session_events の行から、削除済みを除いた sessions ビューを組み立てる
 *
 * カラムごとに version が最大の非 NULL 値を採用する。started_at_ms は最小値、
 * ended_at_ms は最大値、deleted は一度でも true なら削除済みとする。
 */
export function buildSessionsView(rows: readonly SessionEventRow[]): SessionViewRow[] {
  const sorted = [...rows].toSorted(compareByVersion);
  const accumulators = new Map<bigint, SessionAccumulator>();
  for (const row of sorted) {
    let state = accumulators.get(row.session_db_id);
    if (state === undefined) {
      state = {
        id: row.session_db_id,
        session_id: null,
        channel_id: null,
        role: null,
        connection_id: null,
        started_at_ms: null,
        ended_at_ms: null,
        deleted: false,
      };
      accumulators.set(row.session_db_id, state);
    }
    if (row.session_id !== null) {
      state.session_id = row.session_id;
    }
    if (row.channel_id !== null) {
      state.channel_id = row.channel_id;
    }
    if (row.role !== null) {
      state.role = row.role;
    }
    if (row.connection_id !== null) {
      state.connection_id = row.connection_id;
    }
    state.started_at_ms = minTimestamp(state.started_at_ms, row.started_at_ms);
    state.ended_at_ms = maxTimestamp(state.ended_at_ms, row.ended_at_ms);
    state.deleted ||= row.deleted;
  }
  const result: SessionViewRow[] = [];
  for (const state of accumulators.values()) {
    if (state.deleted) {
      continue;
    }
    result.push({
      id: Number(state.id),
      session_id: state.session_id,
      channel_id: state.channel_id,
      role: state.role,
      connection_id: state.connection_id,
      started_at_ms: state.started_at_ms,
      ended_at_ms: state.ended_at_ms,
    });
  }
  return result;
}

/**
 * connection_events の行から connections ビューを組み立てる
 *
 * カラムごとに version が最大の非 NULL 値を採用する。削除済みセッションに属する
 * 接続は除外する。sessionIds には sessions ビューに残っているセッションの id を渡す。
 */
export function buildConnectionsView(
  rows: readonly ConnectionEventRow[],
  sessionIds: ReadonlySet<number>,
): ConnectionViewRow[] {
  const sorted = [...rows].toSorted(compareByVersion);
  const accumulators = new Map<bigint, ConnectionAccumulator>();
  for (const row of sorted) {
    let state = accumulators.get(row.connection_db_id);
    if (state === undefined) {
      state = {
        id: row.connection_db_id,
        session_db_id: row.session_db_id,
        session_id: null,
        connection_id: null,
        sora_client_id: null,
        channel_id: null,
        signaling_url: null,
        started_at_ms: null,
        ended_at_ms: null,
      };
      accumulators.set(row.connection_db_id, state);
    }
    state.session_db_id = row.session_db_id;
    if (row.session_id !== null) {
      state.session_id = row.session_id;
    }
    if (row.connection_id !== null) {
      state.connection_id = row.connection_id;
    }
    if (row.sora_client_id !== null) {
      state.sora_client_id = row.sora_client_id;
    }
    if (row.channel_id !== null) {
      state.channel_id = row.channel_id;
    }
    if (row.signaling_url !== null) {
      state.signaling_url = row.signaling_url;
    }
    state.started_at_ms = minTimestamp(state.started_at_ms, row.started_at_ms);
    state.ended_at_ms = maxTimestamp(state.ended_at_ms, row.ended_at_ms);
  }
  const result: ConnectionViewRow[] = [];
  for (const state of accumulators.values()) {
    const sessionDbId = Number(state.session_db_id);
    if (!sessionIds.has(sessionDbId)) {
      continue;
    }
    result.push({
      id: Number(state.id),
      session_db_id: sessionDbId,
      session_id: state.session_id,
      connection_id: state.connection_id,
      sora_client_id: state.sora_client_id,
      channel_id: state.channel_id,
      signaling_url: state.signaling_url,
      started_at_ms: state.started_at_ms,
      ended_at_ms: state.ended_at_ms,
    });
  }
  return result;
}
