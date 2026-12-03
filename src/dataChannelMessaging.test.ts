import { assert, test } from "vite-plus/test";

import {
  extractDataChannelHeaderInfos,
  filterAvailableReceiverConnectionIds,
} from "./dataChannelMessaging.ts";

test("extractDataChannelHeaderInfos: data_channels が無ければ null を返す", () => {
  // offer 以外のシグナリングでは data_channels が無いため、 null を返すこと
  // 呼び出し側が保持済みの header 情報を上書きしないための区別
  const noData: Record<string, unknown> | undefined = undefined;
  assert.isNull(extractDataChannelHeaderInfos(noData));
  assert.isNull(extractDataChannelHeaderInfos({}));
  assert.isNull(extractDataChannelHeaderInfos({ data_channels: "invalid" }));
});

test("extractDataChannelHeaderInfos: receiver_connection_id_list の宣言を抽出する", () => {
  // label と header の宣言をペアで取り出せること
  const result = extractDataChannelHeaderInfos({
    data_channels: [
      {
        label: "#devtools",
        header: [{ type: "receiver_connection_id_list" }],
        compress: false,
        ordered: true,
        direction: "sendrecv",
      },
    ],
  });
  assert.deepEqual(result, [{ label: "#devtools", hasReceiverConnectionIdList: true }]);
});

test("extractDataChannelHeaderInfos: 宣言の無いラベルは false になる", () => {
  // header が無い、あるいは sender_connection_id だけのラベルは宛先指定に対応しないこと
  const result = extractDataChannelHeaderInfos({
    data_channels: [
      { label: "#notify", direction: "sendrecv" },
      { label: "#push", header: [{ type: "sender_connection_id" }] },
    ],
  });
  assert.deepEqual(result, [
    { label: "#notify", hasReceiverConnectionIdList: false },
    { label: "#push", hasReceiverConnectionIdList: false },
  ]);
});

test("extractDataChannelHeaderInfos: label が文字列でない要素は無視する", () => {
  // 想定外の形が来ても例外を投げず、有効な要素だけを取り出すこと
  const result = extractDataChannelHeaderInfos({
    data_channels: [
      { header: [{ type: "receiver_connection_id_list" }] },
      null,
      { label: "#devtools", header: [{ type: "receiver_connection_id_list" }] },
    ],
  });
  assert.deepEqual(result, [{ label: "#devtools", hasReceiverConnectionIdList: true }]);
});

test("filterAvailableReceiverConnectionIds: 一覧に残っている接続だけを返す", () => {
  // 切断された接続は一覧から消えるため、選択状態からも外れること
  const result = filterAvailableReceiverConnectionIds(
    ["AAAA", "BBBB"],
    [{ connectionId: "AAAA", clientId: "client1" }],
  );
  assert.deepEqual(result, ["AAAA"]);
});

test("filterAvailableReceiverConnectionIds: 選択が空なら空配列を返す", () => {
  // 宛先を選んでいなければ何も返さないこと
  assert.deepEqual(
    filterAvailableReceiverConnectionIds([], [{ connectionId: "AAAA", clientId: null }]),
    [],
  );
});

test("filterAvailableReceiverConnectionIds: 一覧が空なら選択も空になる", () => {
  // 接続が全て切れたら選択も空になること
  assert.deepEqual(filterAvailableReceiverConnectionIds(["AAAA"], []), []);
});
