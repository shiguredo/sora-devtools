# DataChannel メッセージングで宛先の connection_id を一覧から選んで送信できるようにする

- Created: 2026-11-25
- Completed: {YYYY-MM-DD}
- Branch: feature/add-messaging-receiver-connection-list
- Polished: {YYYY-MM-DD}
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
- devtools が現在固定している `sora-js-sdk` のバージョンには `sendMessageToReceivers` が含まれていない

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

一覧の維持に影響する制約は次の 3 点で、いずれも devtools 側では補えない。

- bundle_id が等しい接続は通知が来ないため一覧に現れない
- 通知する値が全て無効にされている設定では、 `data` が含まれないため既存参加者を一覧に積めない
- `connection_id` が通知されない設定では、そもそも宛先を特定できない

## 設計方針

### 参加中接続の一覧

- `connection.created` を処理する `handleConnectionCreatedNotify` で、一覧を更新する
  - 自身の接続時の通知 (`data` を含む初回の通知) では、 `data` の各要素の `connection_id` を一覧に積む
  - 他の接続が参加した時の通知では、通知本体の `connection_id` を一覧に積む
  - 自身の `connection_id` は一覧に積まない
- `connection.destroyed` を処理する経路で、通知本体の `connection_id` を一覧から取り除く
- 一覧の要素は `connectionId` / `clientId` / `bundleId` を持たせる。 `client_id` / `bundle_id` は通知設定によっては入らないため nullable とする
- `connection_id` が含まれない通知は、宛先を特定できないため一覧に積まない。取り除きも該当 ID がないため行わない
- 一覧はチャネルへの参加ごとに作り直す。接続・切断・再接続のいずれの経路でも、切断時の掃除処理で空にする
- 一覧はメモリ上のみで保持し、 `signaling_messages` などの永続化には含めない

### offer の header

- offer の `data_channels` から **label と `header` をペアで** 保持する。保持先は `src/app/signals.ts` に追加する signal とし、 `signaling` コールバックで `type: "offer"` のときだけ更新する
  - `src/types.ts` の `SignalingMessage.data` は `Record<string, unknown>` のため、必要な形へ絞り込む型ガードを用意する
  - 保持するのはメモリ上のみとし、 `signaling_messages` への永続化ペイロードは変更しない

### 送信フォーム

- 送信フォームは 1 つに統合し、選択中の label の `header` に `receiver_connection_id_list` があるかで挙動を変える
  - 宣言あり: 宛先を選択する UI を表示し、選択された connection_id を `sendMessageToReceivers` に渡す
  - 宣言なし: 従来どおり `sendMessage` を呼び、宛先の選択 UI は表示しない
- 宛先の選択 UI は、参加中接続の一覧を **複数選択できる** 形にする。選択肢には `connection_id` を表示し、 `client_id` が分かる場合は併記する
- 宛先として選択した接続が一覧から消えた場合 (接続が切断された場合) は、選択からも外す
- 宛先の件数 (1 件から 255 件) や connection_id のバイト数などの事前検証は devtools 側では行わず、 sora-js-sdk の検証に任せる。エラーは sora-js-sdk の例外を既存の alert 表示に載せる
- sora-js-sdk を `sendMessageToReceivers` を含むバージョンへ上げる作業は本 issue に含めない。本 issue の前提として別途行う

## 完了条件

- `receiver_connection_id_list` を宣言した label を選択すると、参加中接続の一覧から宛先を選択する UI が表示される
- 一覧から複数の connection_id を選択して送信すると、選択した接続にだけメッセージが届く
- 選択していない接続にはメッセージが届かない
- recvonly で接続した相手や、映像を送らない接続も一覧に現れて選択できる
- 他接続が参加すると一覧に追加され、切断すると一覧から消える
- 選択済みの接続が切断された場合、選択からも外れる
- `receiver_connection_id_list` を宣言していない label では宛先の選択 UI が表示されず、従来どおり `sendMessage` で送信できる
- `signaling_notify_connection_id = false` の設定で `connection_id` が含まれない通知が来ても、一覧の操作が壊れない
- 既存の `remoteClients` を使う映像表示の挙動が変わらない
- 新しいテストを追加する
- 既存の単体テスト、型チェック、lint、ビルドが成功する

## 解決方法

- `src/app/signals.ts` に、参加中接続の一覧を保持する signal と、追加・削除・一括クリアの setter を追加する
- `src/app/signals.ts` に、 offer の `data_channels` から作った label と `header` の組を保持する signal と setter を追加する
- `src/app/actions.ts` の `handleConnectionCreatedNotify` で、自身の接続時の `data` と他接続の参加通知の両方から一覧へ追加する
- `src/app/actions.ts` の `notify` コールバックで、 `connection.destroyed` の `connection_id` を一覧から削除する
- `src/app/actions.ts` の切断時の掃除処理で一覧を空にする
- `src/app/actions.ts` の `soraConnection.on("signaling")` で、 `type: "offer"` のとき `data_channels` から label と `header` を抜き出して保持する
- `src/components/DebugPane/SendDataChannelMessagingMessage.tsx` で、選択中の label に `receiver_connection_id_list` の宣言があるかを判定し、宛先の選択 UI の表示と `sendMessageToReceivers` への分岐を実装する
- 一覧の操作と、宛先の選択状態の同期を単体テストで確認する
- 宣言ありの label で複数の接続に送ったときに、選択した接続にだけ届くことを Sora 実機を用いた e2e テストで確認する
