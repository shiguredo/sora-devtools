import { afterEach, assert, test, vi } from "vite-plus/test";
import { render } from "vitest-browser-preact";

import {
  resetState,
  setChannelConnection,
  setDataChannelHeaderInfos,
  setSoraDataChannels,
} from "@/app/signals";

import { SendDataChannelMessagingMessage } from "./SendDataChannelMessagingMessage.tsx";

// 送信ボタンを探すための名前
const SEND_BUTTON_NAME = "send";

// 宛先チェックボックスの name
const RECEIVER_CHECKBOX_NAME = "sendDataChannelMessageReceiver";

afterEach(() => {
  resetState();
});

// 送信ボタンの disabled を読み取る
//
// element() の戻り値は HTMLElement | SVGElement なので、 button であることを確かめてから読む
function isSendButtonDisabled(sendButton: { element: () => HTMLElement | SVGElement }): boolean {
  const element = sendButton.element();
  assert.instanceOf(element, HTMLButtonElement);
  return element.disabled;
}

// 宛先指定に対応した label を 1 件登録し、参加中接続も 1 件積む
function setupReceiverSelectableLabel(receiverConnectionId: string): void {
  setSoraDataChannels({ label: "#devtools", direction: "sendrecv" });
  setDataChannelHeaderInfos([{ label: "#devtools", hasReceiverConnectionIdList: true }]);
  setChannelConnection({
    connectionId: receiverConnectionId,
    clientId: null,
    bundleId: null,
  });
}

test("Messaging: 宛先指定のラベルで宛先が未選択なら送信ボタンが無効になる", async () => {
  // 宛先を選ばないまま送信すると sora-js-sdk が宛先 0 件として例外を投げるため、
  // 押せない状態にしておくこと
  setupReceiverSelectableLabel("AAAA0000000000000000000000");

  const screen = await render(<SendDataChannelMessagingMessage />);
  const sendButton = screen.getByRole("button", { name: SEND_BUTTON_NAME });

  await vi.waitFor(
    () => {
      assert.isTrue(isSendButtonDisabled(sendButton));
    },
    { timeout: 5000 },
  );
});

test("Messaging: 宛先を選択すると送信ボタンが有効になる", async () => {
  // 宛先を 1 件でも選べば送信できること
  const receiverConnectionId = "BBBB0000000000000000000000";
  setupReceiverSelectableLabel(receiverConnectionId);

  const screen = await render(<SendDataChannelMessagingMessage />);
  const sendButton = screen.getByRole("button", { name: SEND_BUTTON_NAME });

  // 宛先のチェックボックスが出るまで待ってから選択する
  await vi.waitFor(
    () => {
      assert.isNotNull(document.querySelector(`input[name="${RECEIVER_CHECKBOX_NAME}"]`));
    },
    { timeout: 5000 },
  );
  const checkbox = document.querySelector<HTMLInputElement>(
    `input[name="${RECEIVER_CHECKBOX_NAME}"]`,
  );
  assert.isNotNull(checkbox);
  checkbox.click();

  await vi.waitFor(
    () => {
      assert.isFalse(isSendButtonDisabled(sendButton));
    },
    { timeout: 5000 },
  );
});

test("Messaging: 宛先指定の宣言が無い label では宛先が未選択でも送信ボタンが有効になる", async () => {
  // receiver_connection_id_list を宣言していないラベルは sendMessage で送れるため、
  // 宛先の選択状態に関係なく押せること
  setSoraDataChannels({ label: "#devtools", direction: "sendrecv" });
  setDataChannelHeaderInfos([{ label: "#devtools", hasReceiverConnectionIdList: false }]);

  const screen = await render(<SendDataChannelMessagingMessage />);
  const sendButton = screen.getByRole("button", { name: SEND_BUTTON_NAME });

  await vi.waitFor(
    () => {
      assert.isFalse(isSendButtonDisabled(sendButton));
    },
    { timeout: 5000 },
  );

  // 宛先の選択 UI 自体が出ていないこと
  assert.isNull(document.querySelector(`input[name="${RECEIVER_CHECKBOX_NAME}"]`));
});
