import { expect, test } from "@playwright/test";

import { requireSoraConnectionEnv } from "./helpers/env.ts";
import {
  awaitSessionDatabaseReady,
  callDeleteSession,
  cleanupSessionDatabase,
  countMessageRows,
  listSessionTableRows,
  waitForEndedAt,
  waitForMessageRows,
} from "./helpers/sessionDatabase.ts";
import { DevtoolsPage } from "./pages/DevtoolsPage.ts";

const BASE_URL = "http://localhost:3333";

// OPFS 上の DB はオリジン共有のため永続化テストは直列実行する
test.describe.configure({ mode: "serial" });

test.describe("session debug message persistence", () => {
  test.beforeEach(async ({ page }) => {
    await cleanupSessionDatabase(page);
  });

  test.afterEach(async ({ page }) => {
    await cleanupSessionDatabase(page);
  });

  test("接続切断後に timeline / signaling が保存され /sessions 詳細と delete で確認できる", async ({
    page,
  }) => {
    // 必須環境変数が無い場合は即 fail する
    const env = requireSoraConnectionEnv();
    const channelId = `${env.channelIdPrefix}session-db-debug-messages`;

    const devtools = new DevtoolsPage(page);
    await devtools.navigate({
      role: "sendrecv",
      channelId,
      signalingUrlCandidates: [env.signalingUrl],
      accessToken: env.accessToken,
      videoCodecType: "VP9",
    });
    await awaitSessionDatabaseReady(page);
    await devtools.connect();
    await devtools.waitForConnection();
    const connectionId = await devtools.getConnectionId();
    expect(connectionId).toBeTruthy();
    if (!connectionId) {
      throw new Error("expected non-empty connection ID");
    }

    await page.waitForTimeout(1000);
    await devtools.disconnect();
    const { session } = await waitForEndedAt(page, { connectionId });

    // 接続試行中に記録された timeline / signaling が 1 件以上あること
    await waitForMessageRows(page, "timeline_messages", session.id, 1, 10_000);
    await waitForMessageRows(page, "signaling_messages", session.id, 1, 10_000);

    // notify は環境によっては出ないことがあるため必須にはしない
    const notifyCount = await countMessageRows(page, "notify_messages", session.id);
    // ログだけ出して柔らく確認する（0 件でもテストは続行）
    // eslint 禁止のためコメントで意図を残す
    void notifyCount;

    // リロード後も /sessions 詳細のメッセージ UI から読めること
    await page.goto(`${BASE_URL}/sessions`);
    await page.getByTestId(`session-row-${session.id}`).click();
    await page.getByTestId("session-detail").waitFor({ timeout: 10_000 });
    await page.getByTestId("session-messages-tab-timeline").click();
    await expect(page.getByTestId("session-messages-list")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("session-messages-empty")).toHaveCount(0, { timeout: 10_000 });
    await expect(page.getByTestId("session-messages-list").locator("tbody tr").first()).toBeVisible(
      { timeout: 10_000 },
    );

    await page.getByTestId("session-messages-tab-signaling").click();
    await expect(page.getByTestId("session-messages-list")).toBeVisible({ timeout: 10_000 });

    // deleteSession 後は削除済みセッションとして 5 メッセージテーブルいずれも読み取り対象から外れる
    await callDeleteSession(page, session.id);
    expect(await countMessageRows(page, "timeline_messages", session.id)).toBe(0);
    expect(await countMessageRows(page, "notify_messages", session.id)).toBe(0);
    expect(await countMessageRows(page, "signaling_messages", session.id)).toBe(0);
    expect(await countMessageRows(page, "log_messages", session.id)).toBe(0);
    expect(await countMessageRows(page, "push_messages", session.id)).toBe(0);
  });

  test("Codec capability と RPC の結果がセッションへ保存される", async ({ page }) => {
    const env = requireSoraConnectionEnv();
    const channelId = `${env.channelIdPrefix}session-db-codec-rpc`;

    const devtools = new DevtoolsPage(page);
    await devtools.navigate({
      role: "sendrecv",
      channelId,
      signalingUrlCandidates: [env.signalingUrl],
      accessToken: env.accessToken,
      videoCodecType: "VP9",
      debug: true,
      debugType: "codec",
    });
    await awaitSessionDatabaseReady(page);
    await devtools.connect();
    await devtools.waitForConnection();
    const connectionId = await devtools.getConnectionId();
    expect(connectionId).toBeTruthy();
    if (!connectionId) {
      throw new Error("expected non-empty connection ID");
    }

    // 接続時に Codec タブの capability が保存される
    await expect
      .poll(
        async () => {
          const rows = await listSessionTableRows(page, "codec_capabilities");
          return rows.length;
        },
        {
          timeout: 10_000,
        },
      )
      .toBeGreaterThan(0);
    const codecRows = await listSessionTableRows(page, "codec_capabilities");
    expect(codecRows.some((row) => row.title === "Video RTCRtpSender CapabilitiesCodec")).toBe(
      true,
    );

    // RPC タブに表示される結果が保存される。機密キーはマスクされる
    await page.evaluate(async () => {
      const actionsUrl = "/src/app/actions.ts";
      const loaded: unknown = await import(/* @vite-ignore */ actionsUrl);
      const actions = loaded as {
        setRpcObject: (rpcObject: Record<string, unknown>) => void;
      };
      actions.setRpcObject({
        timestamp: Date.now(),
        method: "rpc.test",
        params: { token: "secret-value", value: 1 },
        result: { ok: true },
        duration: 12,
      });
    });
    await expect
      .poll(
        async () => {
          const rows = await listSessionTableRows(page, "rpc_objects");
          return rows.length;
        },
        {
          timeout: 10_000,
        },
      )
      .toBeGreaterThan(0);
    const rpcRows = await listSessionTableRows(page, "rpc_objects");
    expect(rpcRows.some((row) => row.method === "rpc.test")).toBe(true);
    const rpcPayload = String(rpcRows.find((row) => row.method === "rpc.test")?.payload_json);
    expect(rpcPayload).toContain('"token":"***"');
    expect(rpcPayload).not.toContain("secret-value");

    await page.waitForTimeout(1000);
    await devtools.disconnect();
    await waitForEndedAt(page, { connectionId });
  });
});
