import { assert, test } from "vite-plus/test";

import type { ConnectionPublisher } from "sora-js-sdk";

import type { SoraNotifyMessage } from "../types.ts";
import {
  cleanupSoraMediaState,
  handleTrackEvent,
  isConnectionDestroyedNotify,
  updateChannelConnections,
} from "./actions.ts";
import {
  channelConnections,
  fakeContents,
  localMediaStream,
  noiseSuppressionProcessor,
  remoteClients,
  removeAllChannelConnections,
  sora,
  timelineMessages,
  virtualBackgroundProcessor,
} from "./signals.ts";

test("isConnectionDestroyedNotify は connection.destroyed かつ connection_id が string のとき true を返す", () => {
  const message = {
    type: "notify",
    event_type: "connection.destroyed",
    connection_id: "abc",
  } as SoraNotifyMessage;
  assert.equal(isConnectionDestroyedNotify(message), true);
});

test("isConnectionDestroyedNotify は connection_id が無いとき false を返す", () => {
  const message = {
    type: "notify",
    event_type: "connection.destroyed",
  } as SoraNotifyMessage;
  assert.equal(isConnectionDestroyedNotify(message), false);
});

test("isConnectionDestroyedNotify は connection_id が string でないとき false を返す", () => {
  const message = {
    type: "notify",
    event_type: "connection.destroyed",
    connection_id: 123,
  } as unknown as SoraNotifyMessage;
  assert.equal(isConnectionDestroyedNotify(message), false);
});

test("isConnectionDestroyedNotify は別の event_type のとき false を返す", () => {
  const message = {
    type: "notify",
    event_type: "connection.created",
    connection_id: "abc",
  } as SoraNotifyMessage;
  assert.equal(isConnectionDestroyedNotify(message), false);
});

// async 化後も呼び元が await できることと、初期状態 (null・空) では cleanup が状態を変えないこと
test("cleanupSoraMediaState は初期状態で await しても例外を投げない", async () => {
  remoteClients.value = [];
  localMediaStream.value = null;
  virtualBackgroundProcessor.value = null;
  noiseSuppressionProcessor.value = null;
  fakeContents.value = { worker: null, gainNode: null, audioContext: null };
  await cleanupSoraMediaState();
  assert.equal(localMediaStream.value, null);
  assert.equal(remoteClients.value.length, 0);
});

// 戻り値が Promise<void> である型上の契約を確認する (await が型エラーにならないこと自体が契約)
test("cleanupSoraMediaState は await 完了後に localMediaStream が null である", async () => {
  remoteClients.value = [];
  localMediaStream.value = null;
  virtualBackgroundProcessor.value = null;
  noiseSuppressionProcessor.value = null;
  fakeContents.value = { worker: null, gainNode: null, audioContext: null };
  await cleanupSoraMediaState();
  assert.equal(localMediaStream.value, null);
});

// async 化後も remoteClients 側の同期掃除 (clearRemoteMediaClients) が消失していないこと
test("cleanupSoraMediaState は await 完了後に remoteClients が空である", async () => {
  remoteClients.value = [];
  localMediaStream.value = null;
  virtualBackgroundProcessor.value = null;
  noiseSuppressionProcessor.value = null;
  fakeContents.value = { worker: null, gainNode: null, audioContext: null };
  await cleanupSoraMediaState();
  assert.equal(remoteClients.value.length, 0);
});

// disconnectSora 冒頭の await と SDK 主導 disconnect ハンドラの fire-and-forget が直列で重なる経路の冪等性
// in-flight (1 回目の完了前に 2 回目起動) の冪等性は本テストでは検証しない
test("cleanupSoraMediaState を 2 回連続で await しても例外を投げない", async () => {
  remoteClients.value = [];
  localMediaStream.value = null;
  virtualBackgroundProcessor.value = null;
  noiseSuppressionProcessor.value = null;
  fakeContents.value = { worker: null, gainNode: null, audioContext: null };
  await cleanupSoraMediaState();
  await cleanupSoraMediaState();
  assert.equal(localMediaStream.value, null);
  assert.equal(remoteClients.value.length, 0);
});

// handleTrackEvent の空配列ガードのテスト
// RTCTrackEvent は jsdom にコンストラクタが無いため、必須プロパティのみのリテラルを型キャストして渡す
test("handleTrackEvent は streams が空配列のとき例外を投げない", () => {
  remoteClients.value = [];
  timelineMessages.value = [];
  const emptyEvent = {
    streams: [],
    track: { id: "t1", kind: "audio" },
  } as unknown as RTCTrackEvent;
  // assert.doesNotThrow で「例外を投げない」契約を直接表現する
  assert.doesNotThrow(() => {
    handleTrackEvent(emptyEvent, null, null);
  });
});

test("handleTrackEvent は streams が空配列のとき remoteClients を変更しない", () => {
  remoteClients.value = [];
  timelineMessages.value = [];
  const emptyEvent = {
    streams: [],
    track: { id: "t1", kind: "audio" },
  } as unknown as RTCTrackEvent;
  handleTrackEvent(emptyEvent, null, null);
  assert.equal(remoteClients.value.length, 0);
});

test("handleTrackEvent は streams が空配列のとき event-on-track の timeline メッセージを 2 件追加する", () => {
  remoteClients.value = [];
  timelineMessages.value = [];
  const beforeLength = timelineMessages.value.length;
  const emptyEvent = {
    streams: [],
    track: { id: "t1", kind: "audio" },
  } as unknown as RTCTrackEvent;
  handleTrackEvent(emptyEvent, null, null);
  const after = timelineMessages.value.slice(beforeLength);
  // 差分 2 件: 冒頭の無条件 event-on-track と空配列ガード時の event-on-track (data 付き)
  assert.equal(after.length, 2);
  // 1 件目: type === "event-on-track" かつ data === undefined
  assert.equal(after[0].type, "event-on-track");
  assert.equal(after[0].data, undefined);
  // 2 件目: type === "event-on-track" かつ data オブジェクトで emptyStreams / trackId / kind を持つ
  assert.equal(after[1].type, "event-on-track");
  const secondData = after[1].data;
  // TimelineMessage.data は Record<string, unknown> | undefined のため、まず undefined でないことを確認してから個別キーをアサートする
  assert.exists(secondData);
  assert.equal(secondData.emptyStreams, true);
  assert.equal(secondData.trackId, "t1");
  assert.equal(secondData.kind, "audio");
});

// 参加中接続の一覧のテストで使う共通の後始末
// 一覧は signal に保持されるため、テストごとに空に戻す
function resetChannelConnections(): void {
  removeAllChannelConnections();
}

// 自身の接続として扱う connection_id を sora signal に設定する
//
// 自身の判定は sora.value.connectionId との比較で行うため、テストでも同じ状態を作る
function setSelfConnectionId(connectionId: string): void {
  sora.value = { connectionId } as unknown as ConnectionPublisher;
}

test("updateChannelConnections は自身の接続時の data から既存参加者を一覧に積む", () => {
  // 自分が参加したときの通知には、すでに参加している接続の一覧が data に入る
  // recvonly で接続した相手もここに入るため、映像の受信有無に関わらず一覧に載ること
  resetChannelConnections();
  setSelfConnectionId("SELF");
  const message = {
    type: "notify",
    event_type: "connection.created",
    connection_id: "SELF",
    client_id: "self",
    data: [
      { connection_id: "AAAA", client_id: "client1", bundle_id: "AAAA" },
      { connection_id: "BBBB", client_id: "client2" },
    ],
  } as unknown as SoraNotifyMessage;

  updateChannelConnections(message);

  assert.deepEqual(channelConnections.value, [
    { connectionId: "AAAA", clientId: "client1", bundleId: "AAAA" },
    { connectionId: "BBBB", clientId: "client2", bundleId: null },
  ]);
  resetChannelConnections();
  sora.value = null;
});

test("updateChannelConnections は自身を一覧に積まない", () => {
  // 自身は宛先にはできないため一覧に載せないこと
  resetChannelConnections();
  setSelfConnectionId("SELF");
  const message = {
    type: "notify",
    event_type: "connection.created",
    connection_id: "SELF",
    client_id: "self",
  } as unknown as SoraNotifyMessage;

  updateChannelConnections(message);

  assert.deepEqual(channelConnections.value, []);
  resetChannelConnections();
  sora.value = null;
});

test("updateChannelConnections は他接続の参加通知を一覧に積む", () => {
  // 後から参加した相手の connection.created でも一覧に入ること
  resetChannelConnections();
  const message = {
    type: "notify",
    event_type: "connection.created",
    connection_id: "CCCC",
    client_id: "client3",
  } as unknown as SoraNotifyMessage;

  updateChannelConnections(message);

  assert.deepEqual(channelConnections.value, [
    { connectionId: "CCCC", clientId: "client3", bundleId: null },
  ]);
  resetChannelConnections();
});

test("updateChannelConnections は同じ接続を二重に積まない", () => {
  // 同じ connection_id の通知が複数回来ても一覧の要素は増えないこと
  resetChannelConnections();
  const message = {
    type: "notify",
    event_type: "connection.created",
    connection_id: "CCCC",
    client_id: "client3",
  } as unknown as SoraNotifyMessage;

  updateChannelConnections(message);
  updateChannelConnections(message);

  assert.equal(channelConnections.value.length, 1);
  resetChannelConnections();
});

test("updateChannelConnections は connection.destroyed で一覧から削除する", () => {
  // 切断通知が来たら該当の接続を一覧から外すこと
  resetChannelConnections();
  updateChannelConnections({
    type: "notify",
    event_type: "connection.created",
    connection_id: "CCCC",
    client_id: "client3",
  } as unknown as SoraNotifyMessage);

  updateChannelConnections({
    type: "notify",
    event_type: "connection.destroyed",
    connection_id: "CCCC",
    client_id: "client3",
  } as unknown as SoraNotifyMessage);

  assert.deepEqual(channelConnections.value, []);
  resetChannelConnections();
});

test("updateChannelConnections は connection_id が無い通知を無視する", () => {
  // signaling_notify_connection_id = false の設定では connection_id が含まれないため、
  // 宛先を特定できない通知は一覧に積まないこと
  resetChannelConnections();
  updateChannelConnections({
    type: "notify",
    event_type: "connection.created",
    client_id: "client3",
  } as unknown as SoraNotifyMessage);

  assert.deepEqual(channelConnections.value, []);
  resetChannelConnections();
});

test("cleanupSoraMediaState は参加中接続の一覧を空にする", async () => {
  // 切断時の掃除で一覧が残らないこと
  resetChannelConnections();
  updateChannelConnections({
    type: "notify",
    event_type: "connection.created",
    connection_id: "CCCC",
    client_id: "client3",
  } as unknown as SoraNotifyMessage);
  assert.equal(channelConnections.value.length, 1);

  await cleanupSoraMediaState();

  assert.deepEqual(channelConnections.value, []);
});
