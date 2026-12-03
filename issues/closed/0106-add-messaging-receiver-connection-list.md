# DataChannel メッセージングで宛先の connection_id を一覧から選んで送信できるようにする

- Created: 2026-11-25
- Completed: 2026-12-03
- Branch: feature/add-messaging-receiver-connection-list
- Reporter: @voluntas

## 目的

sora-js-sdk に、宛先の connection_id を指定して DataChannel メッセージを送る `sendMessageToReceivers` が experimental として追加された。

devtools からもこの送信を試せるようにし、特定の参加者にだけ届くメッセージングの挙動をブラウザ上で確認できる状態にする。

宛先の connection_id を手打ちさせると打ち間違いが起きやすく、 26 バイトの ID を目視で確認するのも現実的ではない。チャネルに参加している接続の一覧を devtools が持ち、そこから選択できるようにする。

## 現状

- `src/components/DebugPane/SendDataChannelMessagingMessage.tsx` の `SendDataChannelMessagingMessage` は label の選択と本文の入力だけを持ち、 `sora.sendMessage(label, bytes)` を呼ぶ。宛先は指定できない
- `src/app/signals.ts` の `soraDataChannels` (型 `DataChannelConfiguration`) は送信側の設定であり、 offer の `header` を含まない
- offer の `data_channels` は `src/app/actions.ts` の `soraConnection.on("signaling")` で `event.data` として受け取っているが、 `persistSignalingMessage` に渡すだけで `header` を保持していない
- `src/app/signals.ts` の `remoteClients` (型 `RemoteClient`) は、 `src/app/actions.ts` の `handleTrackEvent` が track を受信したときにしか追加しない。映像表示のための一覧であり、参加中の接続の一覧ではない
  - recvonly で接続した相手や、メッセージング用の DataChannel だけを持つ接続は track を送らないため、この一覧には現れない
- 参加中の接続の情報は `connection.created` / `connection.destroyed` のシグナリング通知で受け取れるが、 devtools はどちらも一覧としては保持していない
- sora-js-sdk の `sendMessage` は、 `header` に `receiver_connection_id_list` を宣言した label では送信前に例外を投げる。逆に `sendMessageToReceivers` は、宣言していない label では例外を投げる
- devtools が固定している `sora-js-sdk` の `2026.2.0-canary.1` には `sendMessageToReceivers` が含まれていない
- sora-js-sdk の `signaling` コールバックは `createSignalingEvent` が `new Event(eventType)` でイベントを作るため、 `Event.type` に `onmessage-offer` などの SDK 内部のイベント名が入る。この文字列は SDK の公開定数ではない

## シグナリング通知の仕様

Sora のドキュメント (SIGNALING_NOTIFY) で確認した仕様を以下にまとめる。

- `connection.created` は、チャネルに接続があったときに自分を含む全員へ通知される
  - 自身の接続時の通知にも `data` が入り、チャネルにすでに参加している接続の一覧が並ぶ。チャネル内で 1 つ目の接続の場合、 `data` は空のリストになる
  - `data` は接続開始後の初回の `connection.created` にのみ入る
  - `data` の各要素には `client_id` / `bundle_id` / `connection_id` / `timestamp` / メタデータが入る。どの項目が入るかは `sora.conf` の `signaling_notify_client_id` / `signaling_notify_bundle_id` / `signaling_notify_connection_id` / `signaling_notify_connection_created_timestamp` / `signaling_notify_metadata` の設定に依存し、すべて `false` の場合は `data` 自体が含まれない
- `connection.destroyed` は、チャネルに切断があったときに自分以外の全員へ通知される
  - 自身の切断は通知されない
  - `connection_id` は `signaling_notify_connection_id = false` のとき省略される
- `connection.created` / `connection.destroyed` ともに、 `bundle_id` が等しいクライアントには通知されず、 `data` からも除外される
- `audio` / `video` は `signaling_notify_media = false` のとき省略される
- `connection.updated` は 1 分間隔で自身にのみ通知される。参加者一覧の維持には使わない

## メッセージングの仕様

MESSAGING で確認した仕様を以下にまとめる。

- `receiver_connection_id_list` を宣言できるのは `direction` が `sendrecv` または `sendonly` の label のみ
- メッセージを送れるかどうかは `direction` だけに影響され、接続の `role` には影響されない。 `role` が `recvonly` の接続でも、 `direction` が `sendrecv` の label なら送信できる
- この機能には DataChannel シグナリングが有効になっている必要がある。加えて Sora 側の `sora.conf` で `data_channel_messaging` を `true` にする必要がある。どちらかが無効の場合、メッセージング用の DataChannel が作られないため送信できない
- 宛先ヘッダーの `count` が 0、バイト数が足りない、空のメッセージを送信した場合、 Sora は送信者を切断する
- 自身の `connection_id` を指定しても自身には届かない

一覧の維持に影響する制約は次の 3 点で、いずれも devtools 側では補えない。

- bundle_id が等しい接続は通知が来ないため一覧に現れない
- 通知する値が全て無効にされている設定では、 `data` が含まれないため既存参加者を一覧に積めない
- `connection_id` が通知されない設定では、そもそも宛先を特定できない

## 設計方針

### 参加中接続の一覧

- `src/app/actions.ts` の `updateChannelConnections` で一覧を更新する。 notify コールバックから呼ぶ
  - `connection.created` の `data` の各要素の `connection_id` を一覧に積む
  - 通知本体の `connection_id` も積む。自身の `connection_id` は宛先にできないため積まない
  - `connection.destroyed` では通知本体の `connection_id` を一覧から取り除く
- 一覧の要素 (型 `ChannelConnection`) は `connectionId` / `clientId` を持つ。 `client_id` は通知設定によっては入らないため nullable とする
- `connection_id` が含まれない通知は、宛先を特定できないため一覧に積まない
- 自身の `connection_id` は、 SDK が disconnect コールバックの前に `sora.value.connectionId` を null 化するため使わない。 `connection.created` 時点の値を保持している `signals.connectionId` と比較する
- 一覧は接続オブジェクトが変わるたびに作り直す。 `setSora` で新しい接続を設定する場合も null を設定する場合も空にする
- 一覧はメモリ上のみで保持し、 `signaling_messages` などの永続化には含めない

### offer の header

- `src/dataChannelMessaging.ts` の `extractDataChannelHeaderInfos` で、 offer の `data_channels` から label と `receiver_connection_id_list` の宣言有無を抽出する。保持する型は `DataChannelHeaderInfo`
- 保持先は `src/app/signals.ts` の `dataChannelHeaderInfos` とし、 `signaling` コールバックで `Event.type` が `onmessage-offer` のときだけ更新する
  - SDK の `signaling` コールバックは `new Event(eventType)` で作られるため、 `Event.type` に SDK 内部のイベント名が入る。この文字列は SDK が公開していないため、 `src/constants.ts` の `SIGNALING_EVENT_TYPE_ONMESSAGE_OFFER` として devtools 側で保持する
  - `data_channels` を含まないシグナリングでは `extractDataChannelHeaderInfos` が `null` を返し、保持済みの情報を上書きしない
  - 保持するのはメモリ上のみとし、 `signaling_messages` への永続化ペイロードは変更しない
- `sora-js-sdk` を `sendMessageToReceivers` を含む `2026.2.0-canary.2` に上げる

### 送信フォーム

- 送信フォームは 1 つに統合し、選択中の label の `header` に `receiver_connection_id_list` があるかで挙動を変える
  - 宣言あり: 宛先を選択する UI を表示し、選択された connection_id を `sendMessageToReceivers` に渡す
  - 宣言なし: 従来どおり `sendMessage` を呼び、宛先の選択 UI は表示しない
- 宛先の選択 UI は、参加中接続の一覧を **複数選択できる** チェックボックスの縦並びにする。選択肢には `connection_id` を表示し、 `client_id` が分かる場合は併記する
  - 接続が多いときにフォームがペインを超えないよう、一覧の中だけでスクロールさせる
- 宛先として選択した接続が一覧から消えた場合 (接続が切断された場合) は、選択からも外す
- 送信可否の判定は 1 か所にまとめ、送信ボタンの無効化と送信処理の両方で同じ判定を使う。判定がずれると「押せるのに何も起きない」状態になるため
  - 接続していない (接続中 / 切断中を含む) 場合は押せない
  - 宛先指定の label で宛先が 1 件も選ばれていない場合は押せない
- 宛先の件数 (1 件から 255 件) や connection_id のバイト数などの事前検証は devtools 側では行わず、 sora-js-sdk の検証に任せる。送信時の例外は sora-js-sdk 由来のため `setSoraErrorAlertMessage` で表示する
- DataChannel の宣言が無い label で選択中の label が残らないよう、接続が切れて DataChannel が無くなったら選択中の label を捨てる

## 完了条件

- `receiver_connection_id_list` を宣言した label を選択すると、参加中接続の一覧から宛先を選択する UI が表示される
- 一覧から複数の connection_id を選択して送信すると、選択した接続にだけメッセージが届く
- 選択していない接続にはメッセージが届かない
- 接続の一覧が空のときは、宛先を選べないことが分かる表示になる
- 他接続が参加すると一覧に追加され、切断すると一覧から消える
- 選択済みの接続が切断された場合、選択からも外れる
- `receiver_connection_id_list` を宣言していない label では宛先の選択 UI が表示されず、従来どおり `sendMessage` で送信できる
- `signaling_notify_connection_id = false` の設定で `connection_id` が含まれない通知が来ても、一覧に積まずに動作を続ける
- 接続していない、または宛先指定の label で宛先が未選択のときは送信ボタンが無効になる
- 送信に失敗した場合は `Sora error` の alert が表示される
- 既存の `remoteClients` を使う映像表示の挙動が変わらない
- 新しいテストを追加する
- 既存の単体テスト、型チェック、lint、ビルドが成功する

## 解決方法

- `src/types.ts` に `ChannelConnection` と `DataChannelHeaderInfo` を追加する
- `src/app/signals.ts` に参加中接続の一覧 (`channelConnections`) と offer の header 情報 (`dataChannelHeaderInfos`) の signal と、追加・削除・一括クリア・差し替えの setter を追加する。 `setSora` で一覧と header 情報を空にする
- `src/app/actions.ts` に `createChannelConnection` と `updateChannelConnections` を追加し、 notify コールバックから呼ぶ。 `connection.created` の `data` と通知本体から積み、 `connection.destroyed` から削除する
- `src/app/actions.ts` の `signaling` コールバックで、 `Event.type` が `SIGNALING_EVENT_TYPE_ONMESSAGE_OFFER` のとき `extractDataChannelHeaderInfos` の結果を保持する
- `src/dataChannelMessaging.ts` に `extractDataChannelHeaderInfos` と `filterAvailableReceiverConnectionIds` を追加する
- `src/constants.ts` に `SIGNALING_EVENT_TYPE_ONMESSAGE_OFFER` を追加する
- `src/components/DebugPane/SendDataChannelMessagingMessage.tsx` で、宛先の選択 UI の表示、送信可否の判定、 `sendMessageToReceivers` と `sendMessage` の呼び分け、例外の alert 表示を実装する
- `sora-js-sdk` を `2026.2.0-canary.2` に上げる
- テストを追加する
  - 単体テスト: 一覧の更新 (自身の除外、二重登録の防止、切断による削除、 `connection_id` 欠落の無視)、 `setSora` によるクリア、 header の抽出、宛先選択の絞り込み
  - コンポーネントテスト: 送信ボタンの有効 / 無効、接続していない状態での無効化、接続切断時の label のリセット
  - e2e: Sora 実機で 3 接続を繋ぎ、選択した接続にだけ届くこと、宣言の無い label では宛先 UI が出ないことを確認する

### 実装後の補足

- `extractDataChannelHeaderInfos` と `filterAvailableReceiverConnectionIds` は `src/utils.ts` ではなく `src/dataChannelMessaging.ts` に置いた。メッセージング専用の判定で汎用のユーティリティではないため
- 宛先の一覧は `connection.created` の `data` と通知本体の両方から積む。 自身の判定は `connection.created` 時点で保持した `signals.connectionId` を使う。 sora-js-sdk が disconnect コールバックの前に `sora.value.connectionId` を null にするため
- 送信可否の判定は `canSendMessage` 1 か所にまとめ、送信ボタンの無効化と送信処理の両方で同じ判定を使う
- 宛先として選択した接続が一覧から消えた場合は `useSignalEffect` で選択から外す
- `sora-js-sdk` の `2026.2.0-canary.2` に `sendMessageToReceivers` が含まれていることを確認した
