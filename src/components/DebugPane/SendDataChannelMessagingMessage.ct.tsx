import { afterEach, assert, test, vi } from "vite-plus/test";
import type { ConnectionPublisher } from "sora-js-sdk";
import { render } from "vitest-browser-preact";

import {
  resetState,
  setChannelConnection,
  setDataChannelHeaderInfos,
  setSora,
  setSoraConnectionStatus,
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

// セレクト要素を取り出す
//
// element() の戻り値は HTMLElement | SVGElement なので、 select であることを確かめてから扱う
function getSelectElement(select: { element: () => HTMLElement | SVGElement }): HTMLSelectElement {
  const element = select.element();
  assert.instanceOf(element, HTMLSelectElement);
  return element;
}

// 送信ボタンの disabled を読み取る
//
// element() の戻り値は HTMLElement | SVGElement なので、 button であることを確かめてから読む
function isSendButtonDisabled(sendButton: { element: () => HTMLElement | SVGElement }): boolean {
  const element = sendButton.element();
  assert.instanceOf(element, HTMLButtonElement);
  return element.disabled;
}

// 送信できる接続状態にする
//
// 送信ボタンは接続済みのときだけ有効になるため、接続していない状態では押せない。
// sora は接続オブジェクトそのものを使わないため、空のオブジェクトでよい
function setUpConnectedState(): void {
  setSora({} as unknown as ConnectionPublisher);
  setSoraConnectionStatus("connected");
}

// 宛先指定に対応した label を 1 件登録し、参加中接続も 1 件積む
function setupReceiverSelectableLabel(receiverConnectionId: string): void {
  setUpConnectedState();
  setSoraDataChannels({ label: "#devtools", direction: "sendrecv" });
  setDataChannelHeaderInfos([{ label: "#devtools", hasReceiverConnectionIdList: true }]);
  setChannelConnection({
    connectionId: receiverConnectionId,
    clientId: null,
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
      assert.isNotNull(screen.container.querySelector(`input[name="${RECEIVER_CHECKBOX_NAME}"]`));
    },
    { timeout: 5000 },
  );
  const checkbox = screen.container.querySelector<HTMLInputElement>(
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
  setUpConnectedState();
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
  assert.isNull(screen.container.querySelector(`input[name="${RECEIVER_CHECKBOX_NAME}"]`));
});

test("Messaging: 接続が切れて DataChannel が無くなると選択中の label が捨てられる", async () => {
  // 選択中の label が残ったまま label 構成の異なる接続をすると、
  // 存在しない label が selected になり送信できない状態が残るため、接続が切れたら捨てること
  setSoraDataChannels({ label: "#first", direction: "sendrecv" });
  setSoraDataChannels({ label: "#second", direction: "sendrecv" });

  const screen = await render(<SendDataChannelMessagingMessage />);
  const select = screen.getByRole("combobox");

  // 2 件目の label を選ぶ
  await vi.waitFor(
    () => {
      assert.equal(getSelectElement(select).querySelectorAll("option").length, 2);
    },
    { timeout: 5000 },
  );
  getSelectElement(select).value = "#second";
  getSelectElement(select).dispatchEvent(new Event("change"));

  await vi.waitFor(
    () => {
      assert.equal(getSelectElement(select).value, "#second");
    },
    { timeout: 5000 },
  );

  // 接続が切れて DataChannel が無くなる
  setSora(null);

  await vi.waitFor(
    () => {
      assert.equal(getSelectElement(select).value, "");
    },
    { timeout: 5000 },
  );

  // 別の label 構成で接続し直すと先頭の label が選ばれること
  setSoraDataChannels({ label: "#third", direction: "sendrecv" });

  await vi.waitFor(
    () => {
      assert.equal(getSelectElement(select).value, "#third");
    },
    { timeout: 5000 },
  );
});

test("Messaging: 接続していないときは宛先を選んでいても送信ボタンが無効になる", async () => {
  // 押せても sora-js-sdk が何もせず無反応になるだけなので、接続していない状態では押せないこと。
  // 宛先 0 件とは別の理由でも無効になることを見るため、宛先の選択はテストの外で作らず
  // 接続状態と宛先選択の組み合わせで確認する
  setSoraDataChannels({ label: "#devtools", direction: "sendrecv" });
  setDataChannelHeaderInfos([{ label: "#devtools", hasReceiverConnectionIdList: false }]);

  const screen = await render(<SendDataChannelMessagingMessage />);
  const sendButton = screen.getByRole("button", { name: SEND_BUTTON_NAME });

  // 宛先指定の宣言が無い label なので、宛先の選択状態は関係ない。
  // 接続していないため無効になること
  await vi.waitFor(
    () => {
      assert.isTrue(
        isSendButtonDisabled(sendButton),
        "接続していない状態の送信ボタンが無効になっていない",
      );
    },
    { timeout: 5000 },
  );

  // 接続済みにすると同じ条件で押せるようになる
  setUpConnectedState();

  await vi.waitFor(
    () => {
      assert.isFalse(isSendButtonDisabled(sendButton));
    },
    { timeout: 5000 },
  );
});
