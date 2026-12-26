import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { awaitSessionDatabaseReady, cleanupSessionDatabase } from "./helpers/sessionDatabase.ts";
import { readDownloadBytes, readTarEntries } from "./helpers/tarArchive.ts";

// OPFS 上のストアはオリジン共有のため、Sessions UI テストは直列実行する
test.describe.configure({ mode: "serial" });

const BASE_URL = "http://localhost:3333";
const SESSION_DATABASE_MODULE_URL = "/src/sessionDatabase.ts";

// 書き出した Iceberg の metadata.json の必要な部分
interface IcebergMetadata {
  readonly "format-version": number;
  readonly location: string;
  readonly snapshots: ReadonlyArray<{
    readonly "manifest-list": string;
    readonly summary: Readonly<Record<string, string>>;
  }>;
}

// tar の中からテーブルの metadata.json を読む
function readIcebergMetadata(
  entries: ReadonlyMap<string, Uint8Array>,
  table: string,
): IcebergMetadata {
  const bytes = entries.get(`tables/${table}/metadata/v1.metadata.json`);
  expect(bytes, `${table} の metadata.json が tar にある`).not.toBeUndefined();
  if (bytes === undefined) {
    throw new Error(`metadata.json が無い: table=${table}`);
  }
  return JSON.parse(new TextDecoder().decode(bytes)) as IcebergMetadata;
}

// tar に入っている Iceberg のテーブル名を集める
function tableNamesOf(entries: ReadonlyMap<string, Uint8Array>): string[] {
  const tableNames = new Set<string>();
  for (const path of entries.keys()) {
    const match = /^tables\/(?<tableName>[^/]+)\//u.exec(path);
    const tableName = match?.groups?.tableName;
    if (tableName === undefined) {
      throw new Error(`tar のエントリーがテーブルのディレクトリにない: path=${path}`);
    }
    tableNames.add(tableName);
  }
  return [...tableNames].toSorted();
}

// 実リレーなしで確かめるため、アプリと同じ Ake のストアへ 2 セッション分の行を書き込む
async function seedSessions(page: Page): Promise<{ firstId: number; secondId: number }> {
  await page.goto(`${BASE_URL}/sessions`);
  await awaitSessionDatabaseReady(page);
  return page.evaluate(async (moduleUrl) => {
    const loaded: unknown = await import(/* @vite-ignore */ moduleUrl);
    const mod = loaded as {
      createSessionDatabase: () => Promise<void>;
      whenReady: () => Promise<void>;
      insertSession: (channelId: string, role: string, metadata: unknown) => Promise<number | null>;
      updateSessionIdAndConnectionId: (
        id: number,
        sessionId: string,
        connectionId: string,
      ) => Promise<void>;
      insertConnection: (
        sessionDbId: number,
        sessionId: string,
        connectionId: string,
        soraClientId: string,
        channelId: string,
        signalingUrl: string,
      ) => Promise<boolean>;
      updateConnectionEndedAt: (connectionId: string) => Promise<void>;
      updateSessionEndedAt: (id: number) => Promise<void>;
    };
    await mod.createSessionDatabase();
    await mod.whenReady();
    const firstId = await mod.insertSession("channel-archive", "sendrecv", null);
    if (firstId === null) {
      throw new Error("failed to insert the first session");
    }
    await mod.updateSessionIdAndConnectionId(firstId, "session-archive", "connection-archive");
    const insertedConnection = await mod.insertConnection(
      firstId,
      "session-archive",
      "connection-archive",
      "client-archive",
      "channel-archive",
      "wss://example.com/signaling",
    );
    if (!insertedConnection) {
      throw new Error("failed to insert the first connection");
    }
    await mod.updateConnectionEndedAt("connection-archive");
    await mod.updateSessionEndedAt(firstId);

    const secondId = await mod.insertSession("channel-other", "sendonly", null);
    if (secondId === null) {
      throw new Error("failed to insert the second session");
    }
    await mod.updateSessionIdAndConnectionId(secondId, "session-other", "connection-other");
    await mod.insertConnection(
      secondId,
      "session-other",
      "connection-other",
      "client-other",
      "channel-other",
      "wss://example.com/signaling",
    );
    await mod.updateConnectionEndedAt("connection-other");
    await mod.updateSessionEndedAt(secondId);
    return { firstId, secondId };
  }, SESSION_DATABASE_MODULE_URL);
}

// 1 つのテーブルの Iceberg メタデータと Parquet を tar の中身で確かめる
function verifyIcebergTable(
  entries: ReadonlyMap<string, Uint8Array>,
  table: string,
  records: string,
): void {
  const metadata = readIcebergMetadata(entries, table);
  expect(metadata["format-version"]).toBe(3);
  expect(metadata.location).toBe(`opfs://sora-devtools-sessions/tables/${table}`);

  const metadataBytes = entries.get(`tables/${table}/metadata/v1.metadata.json`);
  expect(metadataBytes, `${table} の metadata.json を読める`).not.toBeUndefined();
  if (metadataBytes !== undefined) {
    expect(new TextDecoder().decode(metadataBytes)).not.toContain(
      "opfs://sora-devtools-sessions/v1",
    );
  }

  const snapshot = metadata.snapshots.at(-1);
  expect(snapshot, `${table} のスナップショットがある`).not.toBeUndefined();
  if (snapshot !== undefined) {
    expect(snapshot.summary["total-records"]).toBe(records);
    const manifestListBytes = entries.get(
      snapshot["manifest-list"].replace("opfs://sora-devtools-sessions/", ""),
    );
    expect(manifestListBytes, `${table} の manifest list が tar にある`).not.toBeUndefined();
    if (manifestListBytes !== undefined) {
      const manifestListText = new TextDecoder().decode(manifestListBytes);
      expect(manifestListText).toContain(`opfs://sora-devtools-sessions/tables/${table}/metadata/`);
      expect(manifestListText).not.toContain("opfs://sora-devtools-sessions/v1");
    }
  }

  const versionHint = entries.get(`tables/${table}/metadata/version-hint.text`);
  expect(versionHint, `${table} の version-hint.text がある`).not.toBeUndefined();
  if (versionHint !== undefined) {
    expect(new TextDecoder().decode(versionHint)).toBe("1");
  }

  const tableEntries = [...entries.keys()].filter((path) => path.startsWith(`tables/${table}/`));
  expect(tableEntries.some((path) => path.endsWith(".avro"))).toBe(true);
  expect(tableEntries.some((path) => path.startsWith(`tables/${table}/p/`))).toBe(false);

  const manifestPath = tableEntries.find((path) => /\/metadata\/[^/]+-m0-[^/]+\.avro$/u.test(path));
  expect(manifestPath, `${table} のデータ manifest がある`).not.toBeUndefined();
  if (manifestPath !== undefined) {
    const manifestBytes = entries.get(manifestPath);
    expect(manifestBytes, `${table} のデータ manifest を読める`).not.toBeUndefined();
    if (manifestBytes !== undefined) {
      const manifestText = new TextDecoder().decode(manifestBytes);
      expect(manifestText).toContain(`opfs://sora-devtools-sessions/tables/${table}/data/`);
      expect(manifestText).not.toContain(`opfs://sora-devtools-sessions/tables/${table}/p/`);
    }
  }

  const dataPath = tableEntries.find(
    (path) => path.startsWith(`tables/${table}/data/`) && path.endsWith(".parquet"),
  );
  expect(dataPath, `${table} の Parquet がある`).not.toBeUndefined();
  if (dataPath !== undefined) {
    const parquet = entries.get(dataPath);
    expect(parquet, `${table} の Parquet を読める`).not.toBeUndefined();
    if (parquet !== undefined) {
      expect(new TextDecoder().decode(parquet.subarray(0, 4))).toBe("PAR1");
    }
  }
}

test.describe("session archive download", () => {
  test.beforeEach(async ({ page }) => {
    await cleanupSessionDatabase(page);
  });

  test.afterEach(async ({ page }) => {
    await cleanupSessionDatabase(page);
  });

  test("選択したセッションの Iceberg テーブルを無圧縮 tar でダウンロードできる", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const { firstId } = await seedSessions(page);

    await page.goto(`${BASE_URL}/sessions?sessionDbId=${String(firstId)}`);
    await page.getByTestId("session-detail").waitFor({ timeout: 10_000 });

    const button = page.getByTestId("download-session-archive");
    await expect(button).toBeEnabled({ timeout: 10_000 });
    await expect(button).toHaveText("Iceberg tar をダウンロード");

    const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);

    expect(download.suggestedFilename()).toMatch(
      new RegExp(`^sora-devtools-session-${String(firstId)}-\\d{8}T\\d{6}Z\\.tar$`, "u"),
    );

    const entries = readTarEntries(await readDownloadBytes(download));

    // 選択したセッションに行がある session_events と connection_events だけが入る
    expect(tableNamesOf(entries)).toEqual(["connection_events", "session_events"]);

    for (const [table, records] of [
      ["session_events", "3"],
      ["connection_events", "2"],
    ] as const) {
      verifyIcebergTable(entries, table, records);
    }

    // 書き出し用の一時ストアは処理の後に残さない
    const leftoverDatabases = await page.evaluate(async () => {
      const databases = await indexedDB.databases();
      return databases
        .map((database) => database.name ?? "")
        .filter((name) => name.startsWith("ake-sora-devtools-export-"));
    });
    expect(leftoverDatabases).toEqual([]);
  });
});
