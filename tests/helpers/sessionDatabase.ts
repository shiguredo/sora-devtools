import type { Page } from "@playwright/test";

// アプリ側 sessionDatabase モジュールの URL（Vite が配信するソース）
const SESSION_DATABASE_MODULE_URL = "/src/sessionDatabase.ts";

// E2E で参照するセッション行の最小形状
export interface SessionRow {
  id: number;
  session_id: string | null;
  connection_id: string | null;
  channel_id: string | null;
  role: string | null;
  ended_at: string | null;
}

// E2E で参照する接続行の最小形状
export interface ConnectionRow {
  id: number;
  session_db_id: number;
  session_id: string | null;
  connection_id: string | null;
  channel_id: string | null;
  ended_at: string | null;
}

// アプリ側シングルトンの初期化完了を待つ
export async function awaitSessionDatabaseReady(page: Page): Promise<void> {
  await page.evaluate(async (moduleUrl) => {
    const loaded: unknown = await import(/* @vite-ignore */ moduleUrl);
    const mod = loaded as {
      createSessionDatabase: () => Promise<void>;
      whenReady: () => Promise<void>;
    };
    await mod.createSessionDatabase();
    await mod.whenReady();
  }, SESSION_DATABASE_MODULE_URL);
}

// アプリ側シングルトンを close する（未確定の行をコミットしてストアを閉じる）
export async function closeAppSessionDatabase(page: Page): Promise<void> {
  await page.evaluate(async (moduleUrl) => {
    const loaded: unknown = await import(/* @vite-ignore */ moduleUrl);
    const mod = loaded as {
      close: () => Promise<void>;
    };
    await mod.close();
  }, SESSION_DATABASE_MODULE_URL);
}

// Ake のストアを削除する（close 後に呼ぶ）
export async function deleteSessionDatabaseFiles(page: Page): Promise<void> {
  await page.evaluate(async (moduleUrl) => {
    const loaded: unknown = await import(/* @vite-ignore */ moduleUrl);
    const mod = loaded as {
      deleteSessionDatabaseFiles: () => Promise<void>;
    };
    await mod.deleteSessionDatabaseFiles();
  }, SESSION_DATABASE_MODULE_URL);
}

// アプリ側 close → ストア削除。既存 E2E の teardown からも利用する
export async function cleanupSessionDatabase(page: Page): Promise<void> {
  // Vite の /src/* を解決できるよう、アプリオリジンへ遷移してから操作する
  const currentUrl = page.url();
  if (!currentUrl.startsWith("http://localhost:3333")) {
    await page.goto("http://localhost:3333/devtools/");
  }
  // アプリ側の動的 import による初期化が close 後に走る競合を避けるため、
  // 先に初期化を完了させてから close する
  await awaitSessionDatabaseReady(page);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await closeAppSessionDatabase(page);
    await page.waitForTimeout(50);
    const available = await page.evaluate(async (moduleUrl) => {
      const loaded: unknown = await import(/* @vite-ignore */ moduleUrl);
      const mod = loaded as {
        isSessionDatabaseAvailable: () => boolean;
      };
      return mod.isSessionDatabaseAvailable();
    }, SESSION_DATABASE_MODULE_URL);
    if (!available) {
      await deleteSessionDatabaseFiles(page);
      return;
    }
  }
  throw new Error("Failed to close session store for cleanup");
}

// sessions 全行を取得する
export async function listSessionRows(page: Page): Promise<SessionRow[]> {
  const rows = await page.evaluate(async (moduleUrl) => {
    const loaded: unknown = await import(/* @vite-ignore */ moduleUrl);
    const mod = loaded as {
      listSessions: () => Promise<
        Array<{
          id: number;
          session_id: string | null;
          connection_id: string | null;
          channel_id: string | null;
          role: string | null;
          ended_at: string | null;
        }>
      >;
    };
    return mod.listSessions();
  }, SESSION_DATABASE_MODULE_URL);
  return rows.toSorted((left, right) => left.id - right.id);
}

// connections 全行を取得する
export async function listConnectionRows(page: Page): Promise<ConnectionRow[]> {
  return page.evaluate(async (moduleUrl) => {
    const loaded: unknown = await import(/* @vite-ignore */ moduleUrl);
    const mod = loaded as {
      listConnectionRowsForE2e: () => Promise<ConnectionRow[]>;
    };
    return mod.listConnectionRowsForE2e();
  }, SESSION_DATABASE_MODULE_URL);
}

// fire-and-forget の ended_at 更新が反映されるまで待つ
export async function waitForEndedAt(
  page: Page,
  options: {
    connectionId: string;
    timeoutMs?: number;
  },
): Promise<{ session: SessionRow; connection: ConnectionRow }> {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const deadline = Date.now() + timeoutMs;
  let lastSession: SessionRow | undefined;
  let lastConnection: ConnectionRow | undefined;

  while (Date.now() < deadline) {
    const sessions = await listSessionRows(page);
    const connections = await listConnectionRows(page);
    lastSession = sessions.find((row) => row.connection_id === options.connectionId);
    lastConnection = connections.find((row) => row.connection_id === options.connectionId);
    if (lastSession?.ended_at && lastConnection?.ended_at) {
      return { session: lastSession, connection: lastConnection };
    }
    await page.waitForTimeout(200);
  }

  throw new Error(
    `ended_at was not set within ${timeoutMs}ms ` +
      `(session=${String(lastSession?.ended_at)}, connection=${String(lastConnection?.ended_at)})`,
  );
}

// webrtc_stats 行の最小形状
export interface WebrtcStatsRow {
  id: number;
  session_db_id: number;
  session_id: string | null;
  connection_id: string | null;
  channel_id: string | null;
  stats_type: string | null;
}

// webrtc_stats 全行を取得する
export async function listWebrtcStatsRows(page: Page): Promise<WebrtcStatsRow[]> {
  return page.evaluate(async (moduleUrl) => {
    const loaded: unknown = await import(/* @vite-ignore */ moduleUrl);
    const mod = loaded as {
      listWebrtcStatsRowsForE2e: () => Promise<WebrtcStatsRow[]>;
    };
    return mod.listWebrtcStatsRowsForE2e();
  }, SESSION_DATABASE_MODULE_URL);
}

// 指定テーブルの現在有効なセッションの行を取得する
export async function listSessionTableRows(
  page: Page,
  tableName: string,
): Promise<Array<Record<string, unknown>>> {
  return page.evaluate(
    async ({ moduleUrl, name }) => {
      const loaded: unknown = await import(/* @vite-ignore */ moduleUrl);
      const mod = loaded as {
        listSessionTableRowsForE2e: (tableName: string) => Promise<Array<Record<string, unknown>>>;
      };
      return mod.listSessionTableRowsForE2e(name);
    },
    { moduleUrl: SESSION_DATABASE_MODULE_URL, name: tableName },
  );
}

// 切断後の flush 反映を待つ（Ake に追記された件数）
export async function waitForWebrtcStats(
  page: Page,
  options: {
    connectionId?: string;
    sessionDbId?: number;
    channelId?: string;
    minCount?: number;
    timeoutMs?: number;
  },
): Promise<WebrtcStatsRow[]> {
  if (options.connectionId === undefined && options.sessionDbId === undefined) {
    throw new Error("waitForWebrtcStats requires connectionId or sessionDbId");
  }
  const minCount = options.minCount ?? 1;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const deadline = Date.now() + timeoutMs;
  let matched: WebrtcStatsRow[] = [];

  while (Date.now() < deadline) {
    // 明示 flush（切断フックの fire-and-forget を補完する）
    await page.evaluate(async (moduleUrl) => {
      const loaded: unknown = await import(/* @vite-ignore */ moduleUrl);
      const mod = loaded as {
        flushStatsBuffer: () => Promise<void>;
      };
      await mod.flushStatsBuffer();
    }, SESSION_DATABASE_MODULE_URL);
    const rows = await listWebrtcStatsRows(page);
    matched = rows.filter((row) => {
      if (options.connectionId !== undefined && row.connection_id !== options.connectionId) {
        return false;
      }
      if (options.sessionDbId !== undefined && row.session_db_id !== options.sessionDbId) {
        return false;
      }
      if (options.channelId !== undefined && row.channel_id !== options.channelId) {
        return false;
      }
      return true;
    });
    if (matched.length >= minCount) {
      return matched;
    }
    await page.waitForTimeout(200);
  }

  throw new Error(
    `webrtc_stats count was below ${minCount} within ${timeoutMs}ms ` +
      `(got ${matched.length} for connectionId=${String(options.connectionId)} ` +
      `sessionDbId=${String(options.sessionDbId)})`,
  );
}

// アプリ側 deleteSession を呼ぶ（UI ではなく API 直叩きの DB 層テスト用）
export async function callDeleteSession(page: Page, sessionDbId: number): Promise<void> {
  await page.evaluate(
    async ({ moduleUrl, id }) => {
      const loaded: unknown = await import(/* @vite-ignore */ moduleUrl);
      const mod = loaded as {
        deleteSession: (sessionDbId: number) => Promise<void>;
      };
      await mod.deleteSession(id);
    },
    { moduleUrl: SESSION_DATABASE_MODULE_URL, id: sessionDbId },
  );
}

// timeline / notify / signaling / log / push の 5 メッセージテーブル名
export type MessageTableName =
  | "timeline_messages"
  | "notify_messages"
  | "signaling_messages"
  | "log_messages"
  | "push_messages";

// 指定メッセージテーブル・session_db_id の件数を取得する
export async function countMessageRows(
  page: Page,
  table: MessageTableName,
  sessionDbId: number,
): Promise<number> {
  return page.evaluate(
    async ({ moduleUrl, tableName, id }) => {
      const loaded: unknown = await import(/* @vite-ignore */ moduleUrl);
      const mod = loaded as {
        queryTimelineMessagesPage: (
          sessionDbId: number,
          options: { limit: number },
        ) => Promise<{ totalCount: number }>;
        queryNotifyMessagesPage: (
          sessionDbId: number,
          options: { limit: number },
        ) => Promise<{ totalCount: number }>;
        querySignalingMessagesPage: (
          sessionDbId: number,
          options: { limit: number },
        ) => Promise<{ totalCount: number }>;
        queryLogMessagesPage: (
          sessionDbId: number,
          options: { limit: number },
        ) => Promise<{ totalCount: number }>;
        queryPushMessagesPage: (
          sessionDbId: number,
          options: { limit: number },
        ) => Promise<{ totalCount: number }>;
      };
      const queries = {
        timeline_messages: mod.queryTimelineMessagesPage,
        notify_messages: mod.queryNotifyMessagesPage,
        signaling_messages: mod.querySignalingMessagesPage,
        log_messages: mod.queryLogMessagesPage,
        push_messages: mod.queryPushMessagesPage,
      };
      const query = queries[tableName];
      const result = await query(id, { limit: 1 });
      return result.totalCount;
    },
    { moduleUrl: SESSION_DATABASE_MODULE_URL, tableName: table, id: sessionDbId },
  );
}

// fire-and-forget のメッセージ INSERT が反映されるまで件数が minCount 以上になるのを待つ
export async function waitForMessageRows(
  page: Page,
  table: MessageTableName,
  sessionDbId: number,
  minCount: number,
  timeoutMs = 10_000,
): Promise<number> {
  if (timeoutMs > 10_000) {
    throw new Error(`timeoutMs must be <= 10000, got ${String(timeoutMs)}`);
  }
  const deadline = Date.now() + timeoutMs;
  let lastCount = 0;

  while (Date.now() < deadline) {
    lastCount = await countMessageRows(page, table, sessionDbId);
    if (lastCount >= minCount) {
      return lastCount;
    }
    await page.waitForTimeout(200);
  }

  throw new Error(
    `${table} count was below ${String(minCount)} within ${String(timeoutMs)}ms ` +
      `(got ${String(lastCount)} for sessionDbId=${String(sessionDbId)})`,
  );
}

// アプリ側 resetSessionDatabase を呼ぶ
export async function callResetSessionDatabase(page: Page): Promise<void> {
  await page.evaluate(async (moduleUrl) => {
    const loaded: unknown = await import(/* @vite-ignore */ moduleUrl);
    const mod = loaded as {
      resetSessionDatabase: () => Promise<void>;
    };
    await mod.resetSessionDatabase();
  }, SESSION_DATABASE_MODULE_URL);
}

// アプリ側 getCurrentSessionDbId を読む
export async function readCurrentSessionDbId(page: Page): Promise<number | null> {
  return page.evaluate(async (moduleUrl) => {
    const loaded: unknown = await import(/* @vite-ignore */ moduleUrl);
    const mod = loaded as {
      getCurrentSessionDbId: () => number | null;
    };
    return mod.getCurrentSessionDbId();
  }, SESSION_DATABASE_MODULE_URL);
}
