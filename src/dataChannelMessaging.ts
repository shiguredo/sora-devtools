// DataChannel メッセージングで宛先を指定するための判定

import type { ChannelConnection, DataChannelHeaderInfo } from "@/types";

// offer の data_channels から label と header の情報を取り出す
//
// data_channels は Sora が offer で返す配列で、各要素は label / header などを持つ。
// header は [{ type: "receiver_connection_id_list" }, ...] の形式で、この宣言があるラベルでは
// sendMessage ではなく sendMessageToReceivers を使う必要がある。
// SignalingMessage.data は Record<string, unknown> のため、必要な項目だけを実行時に検証して取り出す。
// data_channels を持たないシグナリング (answer / notify など) では null を返し、
// 呼び出し側が保持済みの情報を上書きしないようにする
export function extractDataChannelHeaderInfos(
  data: Record<string, unknown> | undefined,
): DataChannelHeaderInfo[] | null {
  if (data === undefined) {
    return null;
  }
  const dataChannels = data.data_channels;
  if (!Array.isArray(dataChannels)) {
    return null;
  }
  const result: DataChannelHeaderInfo[] = [];
  for (const dataChannel of dataChannels) {
    if (typeof dataChannel !== "object" || dataChannel === null) {
      continue;
    }
    const { label } = dataChannel as Record<string, unknown>;
    if (typeof label !== "string") {
      continue;
    }
    const { header } = dataChannel as Record<string, unknown>;
    const hasReceiverConnectionIdList =
      Array.isArray(header) &&
      header.some((field) => {
        if (typeof field !== "object" || field === null) {
          return false;
        }
        return (field as Record<string, unknown>).type === "receiver_connection_id_list";
      });
    result.push({ label, hasReceiverConnectionIdList });
  }
  return result;
}

// 選択中の宛先の connection_id のうち、参加中接続の一覧に残っているものだけを返す
//
// 宛先に選んだ接続が切断されると一覧から消えるため、選択状態も同期して外す必要がある。
// 存在しない connection_id を sendMessageToReceivers に渡すと宛先がいないまま送信しようとするので、
// 一覧との積集合を取ってから送信に使う
export function filterAvailableReceiverConnectionIds(
  selectedConnectionIds: readonly string[],
  channelConnections: readonly ChannelConnection[],
): string[] {
  const availableConnectionIds = new Set(
    channelConnections.map((channelConnection) => channelConnection.connectionId),
  );
  return selectedConnectionIds.filter((connectionId) => availableConnectionIds.has(connectionId));
}
