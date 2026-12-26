import { expect, test } from "@playwright/test";

import { requireSoraConnectionEnv } from "./helpers/env.ts";
import { listSessionTableRows } from "./helpers/sessionDatabase.ts";
import { DevtoolsPage } from "./pages/DevtoolsPage.ts";

// DataChannel メッセージングで宛先を指定して送れることを確認する e2e
//
// 3 つの接続を同じチャネルに繋ぎ、送信者から宛先 1 件だけに送る。
// 宛先には届き、宛先に指定していない接続には届かないことを確認する。
// receiver_connection_id_list に対応した Sora が必要

// 宛先指定の対象にする DataChannel の label
const MESSAGING_LABEL = "#devtools";

test.describe("messaging receiver connection id list", () => {
  test("宛先に指定した接続にだけメッセージが届く", async ({ browser }) => {
    // Sora の接続情報が未設定なら即 fail する
    const env = requireSoraConnectionEnv();
    const channelId = `${env.channelIdPrefix}messaging-receiver-list`;

    // receiver_connection_id_list を宣言した DataChannel を 3 接続すべてに持たせる
    // 宣言が無いと sora-js-sdk が送信前に例外を投げる
    const dataChannels = JSON.stringify([
      {
        label: MESSAGING_LABEL,
        direction: "sendrecv",
        header: [{ type: "receiver_connection_id_list" }],
      },
    ]);

    // 接続ごとに独立したページを使う
    // 同一ブラウザの別コンテキスト同士は WebRTC で接続できる
    const senderContext = await browser.newContext();
    const receiverContext = await browser.newContext();
    const otherContext = await browser.newContext();
    const senderPage = await senderContext.newPage();
    const receiverPage = await receiverContext.newPage();
    const otherPage = await otherContext.newPage();

    const sender = new DevtoolsPage(senderPage);
    const receiver = new DevtoolsPage(receiverPage);
    const other = new DevtoolsPage(otherPage);

    try {
      // 宛先の 2 接続を先に繋いでから送信者を繋ぐ
      // 送信者の接続時に参加者一覧が data に入るため、この順で送信者の一覧が揃う
      // 受信側は受信したメッセージを確認するため Messaging タブを開いておく
      await receiver.navigate({
        role: "sendrecv",
        channelId,
        signalingUrlCandidates: [env.signalingUrl],
        accessToken: env.accessToken,
        dataChannels,
        debug: true,
        debugType: "messaging",
      });
      await receiverPage.locator('button[name="connect"]').waitFor({ timeout: 10_000 });
      await receiver.connect();
      await receiver.waitForConnection(10_000);
      const receiverConnectionId = await receiver.getConnectionId();
      if (!receiverConnectionId) {
        throw new Error("expected non-empty receiver connection id");
      }

      // 宛先に指定しない接続もメッセージの有無を確認するため Messaging タブを開いておく
      await other.navigate({
        role: "recvonly",
        channelId,
        signalingUrlCandidates: [env.signalingUrl],
        accessToken: env.accessToken,
        dataChannels,
        debug: true,
        debugType: "messaging",
      });
      await otherPage.locator('button[name="connect"]').waitFor({ timeout: 10_000 });
      await other.connect();
      await other.waitForConnection(10_000);

      // 送信者は Messaging タブを開いた状態で接続する
      await sender.navigate({
        role: "sendrecv",
        channelId,
        signalingUrlCandidates: [env.signalingUrl],
        accessToken: env.accessToken,
        dataChannels,
        debug: true,
        debugType: "messaging",
      });
      await senderPage.locator('button[name="connect"]').waitFor({ timeout: 10_000 });
      await sender.connect();
      await sender.waitForConnection(10_000);

      // 宛先のチェックボックスが表示されるまで待つ
      const receiverCheckbox = senderPage.locator(
        `#sendDataChannelMessageReceiver-${receiverConnectionId}`,
      );
      await expect(receiverCheckbox).toBeVisible({ timeout: 10_000 });
      await receiverCheckbox.check();

      // 送信する
      await senderPage.fill('input[placeholder="sendDataChannelMessageを指定"]', "hello receiver");
      // CODEBASE.md の timeout 上限 10 秒に合わせて明示する (省略すると Playwright の既定 30 秒になる)
      await senderPage
        .getByRole("button", { name: "send", exact: true })
        .click({ timeout: 10_000 });

      // 宛先にだけ届くこと
      await expect(receiverPage.getByText("hello receiver")).toBeVisible({ timeout: 10_000 });
      // 受信した DataChannel メッセージがセッションへ保存される
      await expect
        .poll(
          async () => {
            const rows = await listSessionTableRows(receiverPage, "data_channel_messages");
            return rows.length;
          },
          {
            timeout: 10_000,
          },
        )
        .toBeGreaterThan(0);
      const dataChannelMessageRows = await listSessionTableRows(
        receiverPage,
        "data_channel_messages",
      );
      expect(
        dataChannelMessageRows.some(
          (row) => row.label === MESSAGING_LABEL && row.direction === "received",
        ),
      ).toBe(true);
      // 送信側のメッセージも保存される
      await expect
        .poll(
          async () => {
            const rows = await listSessionTableRows(senderPage, "data_channel_messages");
            return rows.some((row) => row.label === MESSAGING_LABEL && row.direction === "sent");
          },
          {
            timeout: 10_000,
          },
        )
        .toBe(true);
      // 宛先に指定していない接続には届かないこと
      await expect(otherPage.getByText("hello receiver")).toHaveCount(0, { timeout: 5000 });
    } finally {
      await senderContext.close();
      await receiverContext.close();
      await otherContext.close();
    }
  });

  test("宣言の無い label では宛先の選択 UI が出ず、宛先を指定せずに送信できる", async ({
    browser,
  }) => {
    // Sora の接続情報が未設定なら即 fail する
    const env = requireSoraConnectionEnv();
    const channelId = `${env.channelIdPrefix}messaging-no-receiver-list`;

    // receiver_connection_id_list を宣言していない DataChannel だけを持つ
    const dataChannels = JSON.stringify([{ label: MESSAGING_LABEL, direction: "sendrecv" }]);

    // 送信者と受信者を別コンテキストで用意する
    const senderContext = await browser.newContext();
    const receiverContext = await browser.newContext();
    const senderPage = await senderContext.newPage();
    const receiverPage = await receiverContext.newPage();
    const sender = new DevtoolsPage(senderPage);
    const receiver = new DevtoolsPage(receiverPage);

    try {
      await receiver.navigate({
        role: "sendrecv",
        channelId,
        signalingUrlCandidates: [env.signalingUrl],
        accessToken: env.accessToken,
        dataChannels,
        debug: true,
        debugType: "messaging",
      });
      await receiverPage.locator('button[name="connect"]').waitFor({ timeout: 10_000 });
      await receiver.connect();
      await receiver.waitForConnection(10_000);

      await sender.navigate({
        role: "sendrecv",
        channelId,
        signalingUrlCandidates: [env.signalingUrl],
        accessToken: env.accessToken,
        dataChannels,
        debug: true,
        debugType: "messaging",
      });
      await senderPage.locator('button[name="connect"]').waitFor({ timeout: 10_000 });
      await sender.connect();
      await sender.waitForConnection(10_000);

      // 宛先の選択 UI は表示されないこと
      await expect(senderPage.locator('input[name="sendDataChannelMessageReceiver"]')).toHaveCount(
        0,
        { timeout: 10_000 },
      );
      // 従来どおり本文の入力欄と送信ボタンは使えること
      await expect(
        senderPage.locator('input[placeholder="sendDataChannelMessageを指定"]'),
      ).toBeVisible({ timeout: 10_000 });

      // 宛先を指定せずに送信すると、宣言の無い label では sendMessage が使われて全員に届くこと
      await senderPage.fill('input[placeholder="sendDataChannelMessageを指定"]', "hello all");
      await senderPage
        .getByRole("button", { name: "send", exact: true })
        .click({ timeout: 10_000 });
      await expect(receiverPage.getByText("hello all")).toBeVisible({ timeout: 10_000 });
    } finally {
      await senderContext.close();
      await receiverContext.close();
    }
  });
});
