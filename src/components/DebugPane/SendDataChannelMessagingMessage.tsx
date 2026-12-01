import { useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";

import {
  channelConnections,
  connectionStatus,
  dataChannelHeaderInfos,
  setAPIErrorAlertMessage,
  sora,
  soraDataChannels,
} from "@/app/signals";
import { filterAvailableReceiverConnectionIds, getErrorMessage } from "@/utils";

// 宛先に選べる接続の選択肢を組み立てる
//
// 一覧の connection_id は 26 バイトの文字列で、 client_id が分かる場合は併記して識別しやすくする
function connectionOptionLabel(clientId: string | null, connectionId: string): string {
  if (clientId === null || clientId === connectionId) {
    return connectionId;
  }
  return `${connectionId} (${clientId})`;
}

export function SendDataChannelMessagingMessage() {
  const inputRef = useRef<HTMLInputElement>(null);
  // 送信先の label。未選択なら一覧の先頭を使う
  const selectedLabel = useSignal<string | null>(null);
  // 宛先として選択済みの connection_id
  const selectedReceiverConnectionIds = useSignal<string[]>([]);
  const soraValue = sora.value;
  const connectionStatusValue = connectionStatus.value;
  const dataChannelsValue = soraDataChannels.value;
  const channelConnectionsValue = channelConnections.value;
  const headerInfosValue = dataChannelHeaderInfos.value;

  // 未選択なら一覧の先頭の label を使う。 dataChannels が空なら宛先を決められない
  const firstDataChannelLabel: string | null =
    dataChannelsValue.length > 0 ? dataChannelsValue[0].label : null;
  const currentLabel: string | null = selectedLabel.value ?? firstDataChannelLabel;

  // 選択中の接続が一覧から消えたら選択からも外す
  useEffect(() => {
    const available = filterAvailableReceiverConnectionIds(
      selectedReceiverConnectionIds.value,
      channelConnectionsValue,
    );
    if (available.length !== selectedReceiverConnectionIds.value.length) {
      selectedReceiverConnectionIds.value = available;
    }
  }, [channelConnectionsValue, selectedReceiverConnectionIds]);

  // offer の data_channels で receiver_connection_id_list を宣言したラベルだけが宛先指定に対応する
  const canSpecifyReceivers =
    currentLabel !== null &&
    headerInfosValue.some(
      (headerInfo) => headerInfo.label === currentLabel && headerInfo.hasReceiverConnectionIdList,
    );
  // 宛先指定のラベルで宛先が 1 件も選ばれていない場合は送信できない
  // 送信しても sora-js-sdk が宛先 0 件として例外を投げるだけになるため、ボタンを押させない
  const isSendDisabled =
    dataChannelsValue.length === 0 ||
    (canSpecifyReceivers && selectedReceiverConnectionIds.value.length === 0);

  const toggleReceiver = (connectionId: string, checked: boolean): void => {
    if (checked) {
      if (selectedReceiverConnectionIds.value.includes(connectionId)) {
        return;
      }
      selectedReceiverConnectionIds.value = [...selectedReceiverConnectionIds.value, connectionId];
      return;
    }
    selectedReceiverConnectionIds.value = selectedReceiverConnectionIds.value.filter(
      (selectedConnectionId) => selectedConnectionId !== connectionId,
    );
  };

  const handleSendMessage = async (): Promise<void> => {
    if (inputRef.current === null) {
      return;
    }
    if (!soraValue || connectionStatusValue !== "connected") {
      return;
    }
    const label = currentLabel;
    if (label === null) {
      return;
    }
    // 宛先指定のラベルで宛先が 0 件なら送らない。 sora-js-sdk は例外を投げ、
    // Sora は count が 0 の宛先ヘッダーを受けると送信者を切断するため、送る前に止める
    if (canSpecifyReceivers && selectedReceiverConnectionIds.value.length === 0) {
      return;
    }
    const message = new TextEncoder().encode(inputRef.current.value);
    // 宛先指定のラベルでは sendMessage が例外になるため宣言の有無で呼び分ける。
    // 例外を捨てると送信できなかったことが利用者に伝わらないので alert に載せる
    try {
      if (canSpecifyReceivers) {
        await soraValue.sendMessageToReceivers(label, message, selectedReceiverConnectionIds.value);
        return;
      }
      await soraValue.sendMessage(label, message);
    } catch (error) {
      setAPIErrorAlertMessage(`failed to send message: label=${label}, ${getErrorMessage(error)}`);
    }
  };

  // flex-shrink-0 を付け、後続のメッセージ一覧が増えてもフォームや
  // メッセージ定義の表示が潰れて clear ボタンと重ならないようにする
  // メッセージ定義の表示は、定義が少ないときは中身に合わせて枠が縮み、
  // 枠が高さの上限を超えると pre の中でスクロールさせる。 overflow を指定しないと
  // 文字が枠の外に漏れる。上限は定義の表示に必要な 270px を基本とし、ペインが
  // 低いときは下に並ぶ clear ボタンが画面外に出ないよう画面の高さに合わせて抑える
  return (
    <div className="flex-shrink-0">
      <div className="flex mt-2">
        <div className="mr-1">
          <select
            name="sendDataChannelMessageLabel"
            value={currentLabel ?? ""}
            onChange={(event) => {
              selectedLabel.value = event.currentTarget.value;
            }}
            className="block w-full px-3 py-1.5 pr-8 text-base leading-normal text-gray-900 bg-white border border-gray-300 rounded-md appearance-none cursor-pointer focus:outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-400/25"
          >
            {dataChannelsValue.map((datachannel) => (
              <option key={datachannel.label} value={datachannel.label}>
                {datachannel.label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex-grow mr-1">
          <input
            className="block w-full px-3 py-1.5 text-base leading-normal text-gray-900 bg-white border border-gray-300 rounded-md focus:outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-400/25"
            placeholder="sendDataChannelMessageを指定"
            type="text"
            ref={inputRef}
          />
        </div>
        <button
          type="button"
          className="px-3 py-1.5 text-base bg-gray-600 text-white border border-gray-600 rounded-md hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed"
          onClick={handleSendMessage}
          disabled={isSendDisabled}
        >
          send
        </button>
      </div>
      {canSpecifyReceivers ? (
        <div className="mt-2">
          <div className="mb-1" style={{ color: "#fff" }}>
            <strong>宛先 (複数選択可):</strong>
          </div>
          {channelConnectionsValue.length > 0 ? (
            /* 縦に積む。 connection_id は 26 バイトの長い文字列で、
               横並びにすると 1 行あたりに収まる件数が少なく見比べにくい */
            <div className="flex flex-col gap-y-1 mb-1">
              {channelConnectionsValue.map((channelConnection) => (
                <label
                  key={channelConnection.connectionId}
                  className="inline-flex w-fit items-center gap-2 cursor-pointer"
                  style={{ color: "#fff" }}
                >
                  <input
                    type="checkbox"
                    name="sendDataChannelMessageReceiver"
                    value={channelConnection.connectionId}
                    checked={selectedReceiverConnectionIds.value.includes(
                      channelConnection.connectionId,
                    )}
                    onChange={(event) => {
                      toggleReceiver(channelConnection.connectionId, event.currentTarget.checked);
                    }}
                    className="appearance-none cursor-pointer rounded focus:outline-none focus:ring-2 focus:ring-bs-primary/25"
                    style={{
                      width: "16px",
                      height: "16px",
                      border: selectedReceiverConnectionIds.value.includes(
                        channelConnection.connectionId,
                      )
                        ? "1px solid #0d6efd"
                        : "1px solid #dee2e6",
                      backgroundColor: selectedReceiverConnectionIds.value.includes(
                        channelConnection.connectionId,
                      )
                        ? "#0d6efd"
                        : "#fff",
                      backgroundImage: selectedReceiverConnectionIds.value.includes(
                        channelConnection.connectionId,
                      )
                        ? `url("data:image/svg+xml,%3csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20'%3e%3cpath fill='none' stroke='%23fff' stroke-linecap='round' stroke-linejoin='round' stroke-width='3' d='m6 10 3 3 6-6'/%3e%3c/svg%3e")`
                        : "none",
                      backgroundRepeat: "no-repeat",
                      backgroundPosition: "center",
                      backgroundSize: "contain",
                    }}
                  />
                  <span className="font-mono text-sm">
                    {connectionOptionLabel(
                      channelConnection.clientId,
                      channelConnection.connectionId,
                    )}
                  </span>
                </label>
              ))}
            </div>
          ) : (
            <p style={{ color: "#ccc" }}>参加中の接続はありません</p>
          )}
          <p style={{ color: "#aaa", fontSize: "0.85rem" }}>
            選択件数: {selectedReceiverConnectionIds.value.length}
          </p>
        </div>
      ) : null}
      {dataChannelsValue.length > 0 ? (
        <pre
          className="mt-2 p-3 rounded-md overflow-y-auto max-h-[min(270px,calc(100vh-300px))]"
          style={{
            color: "#fff",
            backgroundColor: "#222222",
          }}
        >
          {JSON.stringify(dataChannelsValue, null, 2)}
        </pre>
      ) : null}
    </div>
  );
}
