// Ake が OPFS に保存した Parquet セグメントを DuckDB-Wasm で解析する
//
// DuckDB-Wasm は OPFS のデータベースを開かず、メモリ上のデータベースに Ake の
// セグメントを File として登録し、Parquet を直接読む。永続化は Ake が担う。

import { DuckDBDataProtocol } from "@duckdb/duckdb-wasm";
import type { AsyncDuckDB, AsyncDuckDBConnection } from "@duckdb/duckdb-wasm";
import type { Snapshot } from "@shiguredo/ake";

import { buildSessionViewsSql, isSessionTableName } from "@/sessionViews";
import type { SessionTableFiles } from "@/sessionViews";

// DuckDB-Wasm のデータベースと接続
interface DuckdbHandle {
  readonly database: AsyncDuckDB;
  readonly connection: AsyncDuckDBConnection;
}

// DuckDB-Wasm に登録済みのセグメント。キーはセグメントのパス、値は登録した名前である
const registeredFiles = new Map<string, string>();

// DuckDB-Wasm に登録したファイルの通し番号
let registeredFileSequence = 0;

// アプリ用の DuckDB-Wasm。初回の読み取りまで初期化しない
let duckdbPromise: Promise<DuckdbHandle> | null = null;

// DuckDB-Wasm の bundle URL を読み込む
async function loadDuckDBBundleUrls(): Promise<{
  mvpWasm: string;
  mvpWorker: string;
  ehWasm: string;
  ehWorker: string;
}> {
  // Vite では WASM / Worker を ?url import で URL 文字列として渡す
  const mvpWasmModule = await import("@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url");
  const mvpWorkerModule = await import("@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url");
  const ehWasmModule = await import("@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url");
  const ehWorkerModule = await import("@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url");
  return {
    mvpWasm: mvpWasmModule.default,
    mvpWorker: mvpWorkerModule.default,
    ehWasm: ehWasmModule.default,
    ehWorker: ehWorkerModule.default,
  };
}

// DuckDB-Wasm を初期化する
async function startDuckdb(): Promise<DuckdbHandle> {
  const duckdb = await import("@duckdb/duckdb-wasm");
  const urls = await loadDuckDBBundleUrls();

  const bundle = await duckdb.selectBundle({
    mvp: {
      mainModule: urls.mvpWasm,
      mainWorker: urls.mvpWorker,
    },
    eh: {
      mainModule: urls.ehWasm,
      mainWorker: urls.ehWorker,
    },
  });

  // DuckDBBundle.mainWorker は string | null
  const { mainWorker } = bundle;
  if (mainWorker === null || mainWorker === "") {
    throw new Error("DuckDB-Wasm bundle mainWorker is missing");
  }

  const worker = new Worker(mainWorker);
  const logger = new duckdb.ConsoleLogger();
  const database = new duckdb.AsyncDuckDB(logger, worker);
  await database.instantiate(bundle.mainModule, bundle.pthreadWorker);
  const connection = await database.connect();
  return { database, connection };
}

// アプリ用の DuckDB-Wasm を返す。初期化に失敗した場合は次回に再試行する
export async function getSessionDuckdb(): Promise<DuckdbHandle> {
  duckdbPromise ??= startDuckdb();
  try {
    return await duckdbPromise;
  } catch (error) {
    duckdbPromise = null;
    throw error;
  }
}

// 登録済みのセグメントをすべて取り消す
export async function forgetRegisteredFiles(): Promise<void> {
  if (duckdbPromise === null || registeredFiles.size === 0) {
    return;
  }
  const names = [...registeredFiles.values()];
  registeredFiles.clear();
  try {
    const { database } = await duckdbPromise;
    for (const name of names) {
      try {
        await database.dropFile(name);
      } catch {
        // すでに登録が消えている場合は無視する
      }
    }
  } catch {
    // DuckDB-Wasm の初期化に失敗していた場合は登録も存在しない
  }
}

// DuckDB-Wasm を終了して状態を初期化する
export async function terminateSessionDuckdb(): Promise<void> {
  const promise = duckdbPromise;
  duckdbPromise = null;
  registeredFiles.clear();
  if (promise === null) {
    return;
  }
  try {
    const { database, connection } = await promise;
    try {
      await connection.close();
    } catch {
      // 接続の close 失敗は terminate に任せる
    }
    await database.terminate();
  } catch {
    // 初期化に失敗していた場合は終了するものが無い
  }
}

// スナップショットのセグメントを DuckDB-Wasm に登録し、登録済みの名前を返す
async function registerSnapshotSegments(
  snapshot: Snapshot,
  database: AsyncDuckDB,
  registered: Map<string, string>,
  nextSequence: () => number,
): Promise<SessionTableFiles> {
  const filesByTable = new Map<string, string[]>();
  for (const segment of snapshot.segments) {
    if (!isSessionTableName(segment.table)) {
      continue;
    }
    let name = registered.get(segment.path);
    if (name === undefined) {
      const file = await snapshot.getFile(segment);
      name = `ake-segment-${nextSequence()}.parquet`;
      await database.registerFileHandle(name, file, DuckDBDataProtocol.BROWSER_FILEREADER, true);
      registered.set(segment.path, name);
    }
    const names = filesByTable.get(segment.table);
    if (names === undefined) {
      filesByTable.set(segment.table, [name]);
    } else {
      names.push(name);
    }
  }
  return Object.fromEntries(filesByTable);
}

// スナップショットのセグメントからビューを作る
async function createSessionViews(
  snapshot: Snapshot,
  database: AsyncDuckDB,
  connection: AsyncDuckDBConnection,
  registered: Map<string, string>,
  nextSequence: () => number,
): Promise<void> {
  const filesByTable = await registerSnapshotSegments(snapshot, database, registered, nextSequence);
  for (const sql of buildSessionViewsSql(filesByTable)) {
    await connection.query(sql);
  }
}

// アプリ用の DuckDB-Wasm にスナップショットのビューを作り、接続を返す
export async function prepareSessionViews(snapshot: Snapshot): Promise<AsyncDuckDBConnection> {
  const { database, connection } = await getSessionDuckdb();

  // コンパクションで置き換えられたセグメントは、もう読まないため登録を取り消す
  const currentPaths = new Set(snapshot.segments.map((segment) => segment.path));
  for (const [path, name] of registeredFiles) {
    if (!currentPaths.has(path)) {
      try {
        await database.dropFile(name);
      } catch {
        // 登録がすでに消えている場合は無視する
      }
      registeredFiles.delete(path);
    }
  }

  const nextSequence = (): number => {
    registeredFileSequence += 1;
    return registeredFileSequence;
  };
  await createSessionViews(snapshot, database, connection, registeredFiles, nextSequence);
  return connection;
}

// Arrow のテーブルをプレーンなレコードの配列にする
export function arrowTableToRecords(table: {
  toArray: () => unknown[];
}): Array<Record<string, unknown>> {
  return table.toArray().map((row) => {
    if (typeof row !== "object" || row === null) {
      return {};
    }
    if ("toJSON" in row && typeof (row as { toJSON?: unknown }).toJSON === "function") {
      const json: unknown = (row as { toJSON: () => unknown }).toJSON();
      if (typeof json === "object" && json !== null) {
        return json as Record<string, unknown>;
      }
    }
    return row as Record<string, unknown>;
  });
}

// E2E 用に、スナップショットのビューを作って SQL を実行する
//
// アプリ用の DuckDB-Wasm とは別のインスタンスを使い、アプリ側の登録状態に影響を与えない。
export async function querySnapshotForE2e(
  snapshot: Snapshot,
  sql: string,
): Promise<Array<Record<string, unknown>>> {
  const { database, connection } = await startDuckdb();
  try {
    const registered = new Map<string, string>();
    let sequence = 0;
    await createSessionViews(snapshot, database, connection, registered, () => {
      sequence += 1;
      return sequence;
    });
    const table = await connection.query(sql);
    return arrowTableToRecords(table);
  } finally {
    try {
      await connection.close();
    } catch {
      // E2E 用の接続の close 失敗は終了処理に任せる
    }
    await database.terminate();
  }
}
