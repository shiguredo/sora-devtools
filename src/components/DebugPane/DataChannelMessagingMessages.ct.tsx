import { afterEach, assert, test, vi } from "vite-plus/test";
import { render } from "vitest-browser-preact";

import { resetState, setDataChannelMessage, setSoraDataChannels } from "@/app/signals";

import { DataChannelMessagingMessages } from "./DataChannelMessagingMessages.tsx";
import { SendDataChannelMessagingMessage } from "./SendDataChannelMessagingMessage.tsx";

// Messaging タブの並び (送信フォーム + メッセージ定義 + clear ボタン + 一覧) を再現する
//
// 実機のタブ領域はタブヘッダーを差し引いた高さになり、狭いときは flex の縮小が起きる。
// 縮小が起きた状態でも clear ボタンが定義の表示に重ならないことを確認するため、
// 中身が収まりきらない高さに固定する
const TAB_HEIGHT_PX = 150;

function MessagingTab() {
  return (
    <div className="flex flex-col flex-1 min-h-0" style={{ height: `${TAB_HEIGHT_PX}px` }}>
      <SendDataChannelMessagingMessage />
      <DataChannelMessagingMessages />
    </div>
  );
}

// メッセージ定義 (DataChannel 定義) の表示要素
// 実装が変わったらこのセレクタの見直しが必要
const DATA_CHANNEL_DEFINITION_SELECTOR = "pre";

afterEach(() => {
  resetState();
});

test("Messaging: clear ボタンがメッセージ定義の下に表示され、重ならない", async () => {
  // メッセージ定義の表示が出るよう DataChannel を 1 件登録する
  setSoraDataChannels({ label: "#devtools", direction: "sendrecv" });

  const screen = await render(<MessagingTab />);
  const clearButton = screen.getByRole("button", { name: "clear" });

  await vi.waitFor(
    () => {
      assert.isNotNull(clearButton.element());
    },
    { timeout: 5000 },
  );

  const definition = document.querySelector(DATA_CHANNEL_DEFINITION_SELECTOR);
  assert.isNotNull(definition);
  const definitionRect = definition.getBoundingClientRect();
  const clearRect = clearButton.element().getBoundingClientRect();

  // 定義の表示の下端より下に clear ボタンの上端があること (重なりが無いこと)
  assert.isAtLeast(clearRect.top, definitionRect.bottom);
  // タブ領域の中に収まっていること (はみ出して他の要素と重ならないこと)
  assert.isAtMost(clearRect.bottom, document.body.getBoundingClientRect().bottom);
});

test("Messaging: clear ボタンを押すとメッセージ一覧が空になる", async () => {
  // メッセージを 1 件登録してから、 clear で消えることを確認する
  setDataChannelMessage({
    timestamp: 1_700_000_000_000,
    label: "#devtools",
    data: new TextEncoder().encode("clear-test").buffer,
  });

  const screen = await render(<MessagingTab />);

  // 一覧にメッセージが表示されていることを先に確認する
  // 本文のデコード表示 (clear-test) が出ていることを確認する
  await vi.waitFor(
    () => {
      assert.include(document.body.textContent, "(clear-test)");
    },
    { timeout: 5000 },
  );

  await screen.getByRole("button", { name: "clear" }).click();

  // clear 後は一覧からメッセージが消えること
  // ラベル名は送信フォームの選択肢にも出るため、本文のデコード表示の有無で確認する
  await vi.waitFor(
    () => {
      assert.notInclude(document.body.textContent, "(clear-test)");
    },
    { timeout: 5000 },
  );
});
