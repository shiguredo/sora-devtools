// 選択したセッションの Ake テーブルを Iceberg 形式の無圧縮 tar にまとめる
//
// 保存側のストアとは別の一時ストアへ、選択したセッションの行だけを書き直す。
// Ake の Iceberg の組み立て API で metadata.json と manifest を作り、tar の
// ルートに `tables/<テーブル名>/metadata/` と `tables/<テーブル名>/data/` の形で
// 入れる。展開するとそのまま Iceberg のテーブルとして読める。行が 1 行も無い
// テーブルは含めない。
//
// 根拠: Apache Iceberg Table Spec の "Table Metadata" と "Manifests"。metadata には
// 保存側のストアと同じ場所を書くため、展開先へ移動したテーブルとして読み手で解決する
// (DuckDB では `allow_moved_paths = true`)。

import { Store } from "@shiguredo/ake";
import type { CatalogSnapshot, RowOf, Schema, Table } from "@shiguredo/ake";
import { buildIcebergTable } from "@shiguredo/ake/api";
import type { IcebergTableData } from "@shiguredo/ake/api";

import { rewriteAvroManifestPaths } from "@/sessionAvro";
import { readSessionArchiveRows } from "@/sessionDatabase";
import { createTar } from "@/sessionTar";
import {
  CODEC_CAPABILITIES_SCHEMA,
  CONNECTION_EVENTS_SCHEMA,
  DATA_CHANNEL_MESSAGES_SCHEMA,
  LOG_MESSAGES_SCHEMA,
  NOTIFY_MESSAGES_SCHEMA,
  PUSH_MESSAGES_SCHEMA,
  RPC_OBJECTS_SCHEMA,
  SESSION_DIRECTORY,
  SESSION_EVENTS_SCHEMA,
  SIGNALING_MESSAGES_SCHEMA,
  TIMELINE_MESSAGES_SCHEMA,
  WEBRTC_STATS_SCHEMA,
} from "@/sessionStorage";
import type { SessionTableName } from "@/sessionStorage";

/** 書き出した metadata に書くストアの場所 */
const ARCHIVE_STORE_PATH = `opfs://${SESSION_DIRECTORY}`;

/**
 * 書き出しを組み立てる間だけ使うストアの場所
 *
 * Ake はデータファイルを p/ に置く。tar でも data/ に移すため manifest のパスを
 * 書き換えるとファイルの長さが変わる。manifest list の manifest_length と食い違わない
 * よう、組み立て時だけストアの場所を 3 バイト長くし、p/ (3 バイト) を data/ (6 バイト) に
 * 置き換えても長さが変わらないようにする。
 */
const ARCHIVE_BUILD_STORE_PATH = `${ARCHIVE_STORE_PATH}/v1`;

/** tar のルートに置くテーブルのディレクトリ */
const TABLE_DIRECTORY_PREFIX = "tables/";

/** 書き出し用の一時ストアのディレクトリ名に付ける接頭辞 */
const TEMPORARY_STORE_PREFIX = "sora-devtools-export-";

/** 1 つのテーブルを書き出すための定義 */
interface ArchiveTableDefinition {
  readonly name: SessionTableName;
  readonly schema: Schema;
}

/** 書き出す 11 テーブル。tar にもこの順で入れる */
const ARCHIVE_TABLES: readonly ArchiveTableDefinition[] = [
  { name: "session_events", schema: SESSION_EVENTS_SCHEMA },
  { name: "connection_events", schema: CONNECTION_EVENTS_SCHEMA },
  { name: "webrtc_stats", schema: WEBRTC_STATS_SCHEMA },
  { name: "timeline_messages", schema: TIMELINE_MESSAGES_SCHEMA },
  { name: "notify_messages", schema: NOTIFY_MESSAGES_SCHEMA },
  { name: "signaling_messages", schema: SIGNALING_MESSAGES_SCHEMA },
  { name: "log_messages", schema: LOG_MESSAGES_SCHEMA },
  { name: "push_messages", schema: PUSH_MESSAGES_SCHEMA },
  { name: "data_channel_messages", schema: DATA_CHANNEL_MESSAGES_SCHEMA },
  { name: "rpc_objects", schema: RPC_OBJECTS_SCHEMA },
  { name: "codec_capabilities", schema: CODEC_CAPABILITIES_SCHEMA },
];

/** 選択したセッションの Iceberg テーブルをまとめた tar */
export interface SessionIcebergArchive {
  readonly blob: Blob;
  readonly fileName: string;
}

/** ファイル名に使う UTC の時刻を秒まででまとめる */
export function formatArchiveTimestamp(date: Date): string {
  return `${date.toISOString().slice(0, 19).replaceAll("-", "").replaceAll(":", "")}Z`;
}

/** セッションの Iceberg テーブルをまとめた tar のファイル名を返す */
export function sessionIcebergArchiveFileName(sessionDbId: number, now: Date): string {
  return `sora-devtools-session-${sessionDbId}-${formatArchiveTimestamp(now)}.tar`;
}

/** 書き出し用の一時ストアのディレクトリ名を作る */
function temporaryStoreDirectory(): string {
  return `${TEMPORARY_STORE_PREFIX}${crypto.randomUUID()}`;
}

/** Ake から読み取った行を、同じスキーマの一時テーブルへ書き戻す */
function appendArchiveRows<TableSchema extends Schema>(
  table: Table<TableSchema>,
  rows: ReadonlyArray<Record<string, unknown>>,
): void {
  for (const row of rows) {
    // Ake から読み取った行をそのまま書き戻す。スキーマは書き込み元と同一
    table.append(row as unknown as RowOf<TableSchema>);
  }
}

/**
 * Iceberg のパスを tar の中のパスにする
 *
 * metadata と manifest にはストアの場所を含むパスが書かれる。tar はストアのルートを
 * 基準にした構成にするため、ストアの場所の接頭辞を取り除く。
 */
function archiveEntryPath(storePath: string, path: string): string {
  const prefix = `${storePath}/`;
  if (!path.startsWith(prefix)) {
    throw new Error(`iceberg path is outside the archive store: path=${path}, store=${storePath}`);
  }
  const relativePath = path.slice(prefix.length);
  if (!relativePath.startsWith(TABLE_DIRECTORY_PREFIX)) {
    throw new Error(`iceberg path is outside the tables directory: path=${path}`);
  }
  return relativePath;
}

/** Iceberg の相対パスが tar の tables ディレクトリの下にあることを確かめる */
function archiveDataPath(relativePath: string): string {
  if (!relativePath.startsWith(TABLE_DIRECTORY_PREFIX)) {
    throw new Error(`iceberg data file is outside the tables directory: path=${relativePath}`);
  }
  return relativePath;
}

/**
 * Ake のパーティションディレクトリを tar の data ディレクトリへ移した相対パスを返す
 *
 * DuckDB の allow_moved_paths は manifest のデータファイルのパスを /data/ の位置で
 * テーブルの場所へ付け替える。そのため書き出しでは Ake の p/ ではなく data/ に置く。
 */
function archiveDataRelativePath(relativePath: string, tableName: string): string {
  const partitionPrefix = `${TABLE_DIRECTORY_PREFIX}${tableName}/p/`;
  if (!relativePath.startsWith(partitionPrefix)) {
    throw new Error(
      `iceberg data file is outside the table partition directory: path=${relativePath}`,
    );
  }
  return archiveDataPath(
    `${TABLE_DIRECTORY_PREFIX}${tableName}/data/${relativePath.slice(partitionPrefix.length)}`,
  );
}

/** manifest list のエントリーのうち、manifest のファイル数を数えるために使う部分 */
interface ManifestListEntrySummary {
  readonly content: number;
  readonly manifestPath: string;
  readonly manifestLength: string;
  readonly addedDataFiles: number;
  readonly existingDataFiles: number;
}

/** metadata.json に書かれた組み立て時のストアの場所を、書き出すストアの場所へ変える */
function rewriteMetadataStorePath(metadataBytes: Uint8Array, tableName: string): Uint8Array {
  const decoder = new TextDecoder();
  const text = decoder.decode(metadataBytes);
  if (!text.includes(`${ARCHIVE_BUILD_STORE_PATH}/`)) {
    throw new Error(`metadata does not contain the build store path: table=${tableName}`);
  }
  const rewritten = text.replaceAll(`${ARCHIVE_BUILD_STORE_PATH}/`, `${ARCHIVE_STORE_PATH}/`);
  if (rewritten.includes(ARCHIVE_BUILD_STORE_PATH)) {
    throw new Error(`metadata still contains the build store path: table=${tableName}`);
  }
  const metadata = JSON.parse(rewritten) as { readonly location?: unknown };
  if (metadata.location !== `${ARCHIVE_STORE_PATH}/${TABLE_DIRECTORY_PREFIX}${tableName}`) {
    throw new Error(
      `metadata location is invalid: table=${tableName}, location=${String(metadata.location)}`,
    );
  }
  return new TextEncoder().encode(rewritten);
}

/** 組み立てた Iceberg テーブルのファイルを tar のエントリーへ入れる */
async function addIcebergTableEntries(
  entries: Map<string, Uint8Array>,
  built: IcebergTableData,
  snapshot: CatalogSnapshot,
  tableName: string,
): Promise<void> {
  const put = (path: string, bytes: Uint8Array): void => {
    entries.set(archiveEntryPath(ARCHIVE_BUILD_STORE_PATH, path), bytes);
  };
  const manifestSummaries = JSON.parse(
    built.manifestEntriesJson,
  ) as readonly ManifestListEntrySummary[];
  const manifestSummariesByPath = new Map<string, ManifestListEntrySummary>();
  for (const summary of manifestSummaries) {
    if (summary.content === 0) {
      manifestSummariesByPath.set(summary.manifestPath, summary);
    }
  }
  put(built.metadataPath, rewriteMetadataStorePath(built.metadataBytes, tableName));
  put(
    built.manifestListPath,
    rewriteAvroManifestPaths(
      built.manifestListBytes,
      `${ARCHIVE_BUILD_STORE_PATH}/${TABLE_DIRECTORY_PREFIX}${tableName}/metadata/`,
      `${ARCHIVE_STORE_PATH}/${TABLE_DIRECTORY_PREFIX}${tableName}/metadata/`,
      ".avro",
      manifestSummaries.length,
    ),
  );
  for (const manifest of built.manifests) {
    const summary = manifestSummariesByPath.get(manifest.path);
    if (summary === undefined) {
      throw new Error(`missing manifest list entry for manifest: path=${manifest.path}`);
    }
    const rewrittenManifest = rewriteAvroManifestPaths(
      manifest.bytes,
      `${ARCHIVE_BUILD_STORE_PATH}/${TABLE_DIRECTORY_PREFIX}${tableName}/p/`,
      `${ARCHIVE_STORE_PATH}/${TABLE_DIRECTORY_PREFIX}${tableName}/data/`,
      ".parquet",
      summary.addedDataFiles + summary.existingDataFiles,
    );
    const expectedManifestLength = Number(summary.manifestLength);
    if (
      Number.isNaN(expectedManifestLength) ||
      rewrittenManifest.byteLength !== expectedManifestLength
    ) {
      throw new Error(
        `manifest length changed after rewriting paths: path=${manifest.path}, expected=${expectedManifestLength}, actual=${rewrittenManifest.byteLength}`,
      );
    }
    put(manifest.path, rewrittenManifest);
  }
  for (const manifest of built.deleteManifests) {
    put(manifest.path, manifest.bytes);
  }
  if (built.deleteManifestPath !== undefined && built.deleteManifestBytes !== undefined) {
    put(built.deleteManifestPath, built.deleteManifestBytes);
  }
  for (const deleteFile of built.deleteFiles ?? []) {
    const file = await snapshot.getDeleteFile(deleteFile);
    entries.set(
      archiveDataPath(deleteFile.puffinRelativePath),
      new Uint8Array(await file.arrayBuffer()),
    );
  }
  put(built.versionHintPath, new TextEncoder().encode(built.versionHint));
  for (const dataFile of built.dataFiles) {
    const data = new Uint8Array(await dataFile.file.arrayBuffer());
    entries.set(archiveDataRelativePath(dataFile.relativePath, tableName), data);
  }
}

/**
 * 選択したセッションの Iceberg テーブルを無圧縮 tar にまとめる
 *
 * 一時ストアは処理の成否にかかわらず閉じて破棄する。tar には選択したセッションの
 * 行だけを持つテーブルが入り、行が無いテーブルと他のセッションの行は入らない。
 */
export async function createSessionIcebergArchive(
  sessionDbId: number,
  now: Date = new Date(),
): Promise<SessionIcebergArchive> {
  const data = await readSessionArchiveRows(sessionDbId);
  const hasRows = ARCHIVE_TABLES.some((definition) => data[definition.name].length > 0);
  if (!hasRows) {
    throw new Error(`no rows to export for session: sessionDbId=${sessionDbId}`);
  }

  const directory = temporaryStoreDirectory();
  const entries = new Map<string, Uint8Array>();
  let store: Store | null = null;
  try {
    store = await Store.open({ directory });
    for (const definition of ARCHIVE_TABLES) {
      const rows = data[definition.name];
      if (rows.length === 0) {
        continue;
      }
      const table = await store.openTable(definition.name, definition.schema);
      appendArchiveRows(table, rows);
    }
    await store.commit();
    await store.withSnapshot(async (snapshot) => {
      for (const definition of ARCHIVE_TABLES) {
        const rows = data[definition.name];
        const record = snapshot.records.get(definition.name);
        if (record === undefined) {
          if (rows.length === 0) {
            continue;
          }
          throw new Error(`missing snapshot catalog record for table: table=${definition.name}`);
        }
        const built = await buildIcebergTable({
          directory,
          storePath: ARCHIVE_BUILD_STORE_PATH,
          table: definition.name,
          schema: definition.schema,
          snapshot,
        });
        await addIcebergTableEntries(entries, built, snapshot, definition.name);
      }
    });
  } finally {
    try {
      if (store !== null) {
        await store.close();
      }
    } finally {
      if (store !== null) {
        await Store.destroy(directory);
      }
    }
  }

  // Parquet は既に Zstandard で圧縮されているため、tar でも再圧縮しない (無圧縮)
  const tarBytes = createTar(entries);
  return {
    blob: new Blob([new Uint8Array(tarBytes)], { type: "application/x-tar" }),
    fileName: sessionIcebergArchiveFileName(sessionDbId, now),
  };
}
