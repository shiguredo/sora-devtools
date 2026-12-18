# 変更履歴

- CHANGE
  - 下位互換のない変更
- UPDATE
  - 下位互換がある変更
- ADD
  - 下位互換がある追加
- FIX
  - バグ修正

## develop

- [CHANGE] Sessions 機能をビルド時にデフォルト無効化し、環境変数で有効化できるようにする
  - @voluntas
- [CHANGE] /sessions の削除確認 UI をレイアウトを動かさないオーバーレイにやり直す
  - @voluntas
- [ADD] timeline / notify / signaling / log / push を DuckDB-Wasm + OPFS に永続化し /sessions 詳細で確認できるようにする
  - @voluntas
- [ADD] /sessions にセッション行の削除と履歴削除（OPFS 再作成）を追加する
  - @voluntas
- [ADD] /sessions ページに過去セッション一覧・詳細・フィルタ UI を実装する
  - @voluntas
- [ADD] uPlot を導入して Sessions の時系列チャートを 1 秒単位で描画する
  - @voluntas
- [ADD] Sessions の生データを stats_type 別にグラフ表示できるようにする
  - @voluntas
- [UPDATE] Sessions の生データ表示をストリーム選択 + 差分メトリクスに試行変更する
  - @voluntas
- [ADD] WebRTC stats を DuckDB-Wasm + OPFS に永続化する
  - @voluntas
- [ADD] DuckDB-Wasm + OPFS でセッション・接続メタデータを永続化する
  - @voluntas
- [ADD] preact-iso を導入して /sessions ページへのルーティング基盤を追加する
  - @voluntas
- [ADD] Messaging タブで宛先の connection_id を参加中接続の一覧から選んで DataChannel メッセージを送信できるようにする
  - `receiver_connection_id_list` を宣言した label でのみ宛先の選択 UI を表示し、宛先が未選択のときは送信ボタンを無効にする
  - @miosakuma
- [UPDATE] Sessions ボタンをトグルにして /sessions と DevTools を往復できるようにする
  - @voluntas
- [UPDATE] sora-js-sdk のバージョンを 2026.2.0-canary.1 に上げる
  - @miosakuma
- [UPDATE] sora-js-sdk のバージョンを 2026.2.0-canary.2 に上げる
  - sendMessageToReceivers が利用できるようにする
  - @miosakuma
- [UPDATE] Preact を 11.1.0 に更新する
  - `@preact/signals` を 2.11.4 に更新する
  - @voluntas
- [FIX] DuckDB 初期化完了前の接続でセッションが永続化されない競合を修正する
  - @voluntas
- [FIX] LocalVideo に映像トラックの無効化ワークアラウンドを適用しないようにする
  - Windows Chrome で NVIDIA を利用した H.265 の映像送信が止まるケースがある問題についての対応
  - @miosakuma
- [FIX] `Enable mic device` のトグルが接続中の音声トラックを停止しない問題を修正する
  - `getUserMedia` / `fakeMedia` でトグル変更時に音声トラックを停止・削除する
  - @miosakuma
- [FIX] `Enable camera device` のトグルが接続中の映像トラックを停止しない問題を修正する
  - `getUserMedia` / `fakeMedia` でトグル変更時に映像トラックを停止・削除する
  - @miosakuma
- [FIX] main と footer の間に隙間ができる問題を修正する
  - フッターを通常フロー配置にし、ルートを縦フレックスで構成してフッターの高さを余白計算から排除する
  - @tnamao
- [FIX] ブラウザ幅を狭めるとフッターの GitHub リンクが表示されなくなる問題を修正する
  - フッターの Navbar から折りたたみ境界を外し、GitHub リンクをどの幅でも常時表示する
  - @tnamao
- [FIX] fakeMedia のカメラ切り替えで音声が停止する問題を修正する
  - `Enable camera device` を off から on に戻してカメラ映像だけを再生成するときは、フェイク音声の AudioContext / GainNode を維持する
  - @miosakuma
- [FIX] プレビュー状態で update-mediastream を押すとローカルメディアが消える問題を修正する
  - Sora 接続前のプレビュー状態では切断競合の中断ガードを発動させず、音声・映像を新しいメディアに置き換える
  - プレビュー状態の update-mediastream と audioInput / videoInput 切替を検証する e2e テストを追加する
  - @miosakuma
- [FIX] getUserMedia が OverconstrainedError で失敗したときアラートに失敗理由が表示されない問題を修正する
  - `name` が `Error` 以外のエラーは message が空文字列でも name を表示し、再接続と `request media` のアラート・ログにも反映する
  - @miosakuma
- [FIX] Messaging タブの clear ボタンがメッセージ定義の表示と重なる問題を修正する
  - メッセージ定義の表示の下に clear ボタンを並べ、定義の JSON は枠内でスクロールさせる
  - 定義の枠の高さは画面の高さに合わせて縮め、ペインが低くても clear ボタンが画面外に出ないようにする
  - タブヘッダーと Debug ペイン右端に出ていた不要な縦スクロールバーを表示しないようにする
  - @miosakuma

### misc

- [ADD] e2e テストに Page Object Model と環境変数読み込みヘルパーを導入する
  - @voluntas
- [ADD] e2e テストで E2E_TEST_SORA_SIGNALING_URL 未設定時に即座に失敗させる requireSoraConnectionEnv を追加する
  - @voluntas
- [UPDATE] Node.js を 26.15.1 に更新する
  - @miosakuma
- [UPDATE] package を更新する
  - vite (vite-plus-core): 1.4.0 -> 8.3.8000
  - vite-plus: 1.4.0 -> 1.7.0
  - vitest: 5.0.5 -> 5.1.0
  - @vitest/browser-playwright: 5.0.5 -> 5.1.0
  - vitest-browser-preact: 1.1.0 -> 2.0.0
  - preact: 11.1.0 -> 11.2.0
  - @playwright/test: 1.64.1 -> 1.65.1
  - jsdom: 30.1.3 -> 31.0.1
  - tailwindcss: 4.3.3 -> 4.3.5
  - @tailwindcss/vite: 4.3.3 -> 4.3.5
  - @types/node: 26.6.5 -> 26.6.6
  - @preact/signals-agent-vite: 0.1.3 -> 0.1.4
  - @miosakuma
- [UPDATE] tsconfig を app と worker に分割し、 Web Worker を `lib.webworker` で型チェックする
  - `tsconfig.json` を solution 構成にし、 `tsconfig.app.json` と `tsconfig.worker.json` で lib と types を分ける
  - `unicorn/prefer-global-this` を `error` に戻し、 fakeVideo worker の `self` を `globalThis` に置き換える
  - @miosakuma

## 2026.1.1

**リリース日**: 2026-11-06

- [FIX] RPC タブでサーバーが返したエラーの code / message / data を表示できない問題を修正する
  - sora-js-sdk を 2026.1.1 に上げ、Error の cause に設定された JSON-RPC エラーを RPC Results に記録し、サーバーの message をアラートに表示する
  - @miosakuma

## 2026.1.0

**リリース日**: 2026-06-18

- [CHANGE] Fake Video を `Worker` ベースに書き換える
  - `OffscreenCanvas` を使用して `Worker` 内で描画
  - `Chrome` / `Edge` / `Safari` 対応（`Firefox` 非対応）
  - @voluntas
- [CHANGE] Fake Video の表示を改善する
  - 経過時間を `mmmm:ss.SSS` 形式（ストップウォッチ形式）で表示
  - 開始日時を上部に表示
  - `channel_id` / `session_id` / `connection_id` を下部に表示
  - `channel_id` は 10 文字を超える場合は先頭 10 文字 + `"..."` で省略
  - 解像度に応じてフォントサイズを動的に調整
  - @voluntas
- [CHANGE] デバッグパネルで長い文字列を折り返し表示にする
  - @voluntas
- [CHANGE] `DebugPane` の `API` タブを削除する
  - `DEBUG_TYPES` から `api` を削除する。`debugType=api` は無効になる
  - 未使用の `Api.tsx` を削除する
  - @voluntas
- [CHANGE] `forwardingFilter`（単数形）を削除し `forwardingFilters`（複数形）に統一する
  - 2024.2.0 で追加した単数形の `forwardingFilter` を削除するため後方互換のない変更になる
  - @voluntas
- [CHANGE] `connectSora` の `soraConnection.stream = null` ハックを削除する
  - `sora-js-sdk` 2025.2.0 では `disconnect` で `stream` を停止しないため不要
  - @voluntas
- [CHANGE] 未使用コード・コメント・`lint` ディレクティブを削除する
  - `CustomHTMLCanvasElement` / `testVideoResolutionPattern` / `utils` 版 `isFormDisabled` を削除
  - `SoraDevtoolsState` の `Omit` から存在しない `localTestMediaStream` を削除
  - 不要な `eslint-disable` / `biome-ignore` ディレクティブを削除
  - `RTCInboundRtpStreamStats` の口語コメントを削除
  - `utils.pbt.test.ts` の `Cline` 自動生成コメントを削除
  - @voluntas
- [CHANGE] 到達不能な `switch` の `default` 節を整理する
  - `TimelineMessages.tsx` の `logType` `switch` の到達不能な `default` 節を削除し、`sora-js-sdk` が新しい `logType` を追加した際に `exhaustiveness-check` で検出できるようにする
  - `utils.ts` の `getBlurRadiusNumber` の `default` 節を `const _exhaustiveCheck: never = blurRadius;` パターンに置き換え、新しい `blur radius` が追加された際にコンパイル時に検出できるようにする
  - @voluntas
- [ADD] `fakeVideoShowChannelId` オプションを追加する
  - Fake Video 上の `channel_id` 表示を切り替え可能にする
  - `URL` パラメータ対応
  - @voluntas
- [ADD] `signalingUrlCandidates` の設定モーダルを追加する
  - `OPFS` を使用してブラウザに `URL` 設定を永続化
  - 複数 URL の有効/無効を切り替え可能
  - @voluntas
- [ADD] デバッグパネルのタイムラインに全開/全閉トグルボタンを追加する
  - @voluntas
- [ADD] デバッグパネルの `notify` メッセージの最大保持件数を設定可能にする
  - デフォルト 1000 件、100/500/1000/5000 から選択可能
  - `URL` パラメータ `maxNotifyMessages` に対応
  - @voluntas
- [ADD] `getErrorMessage` ユーティリティを追加して `error instanceof Error ? error.message : String(error)` を一元化する
  - `src/utils.ts` に `getErrorMessage(error: unknown): string` を追加する
  - `actions.ts` 9 箇所と `Rpc.tsx` 1 箇所をこの関数の呼び出しに置き換える
  - @voluntas
- [ADD] `setTrackContentHint` ユーティリティを追加して `contentHint` の機能検出を一元化する
  - `src/utils.ts` に `setTrackContentHint(track, hint)` を追加する
  - `actions.ts` の `applyTrackSettings` / `createDisplayMediaStream`、`signals.ts` の `setAudioContentHint` / `setVideoContentHint` から重複した `"contentHint" in track` の機能検出と `Firefox` 非対応コメントを削除して同関数に置き換える
  - @voluntas
- [ADD] テストカバレッジを拡充する
  - `utils.pbt.test.ts` を `utils.prop.ts` にリネームし命名規約に揃える
  - `vite.config.ts` の `test.include` を `src/**/*.test.ts` / `src/**/*.prop.ts` に変更する
  - `parseBooleanString` / `formatUnixtime` / `parseMetadata` / `getVideoSizeByResolution` の `PBT` テストを追加する
  - @voluntas
- [ADD] `connection.destroyed` 判定とメディア掃除のテストを追加する
  - `connection.destroyed` 判定を `isConnectionDestroyedNotify` 型ガードに切り出して `export` する
  - `cleanupSoraMediaState` を `export` し初期状態の冪等性をテストする
  - @voluntas
- [ADD] noise-suppression の遅延読み込みを Playwright e2e テストで検証する
  - @voluntas
- [UPDATE] `@shiguredo/mp4-media-stream` JS チャンクを MP4 ファイル選択時に動的ダウンロードする
  - 動的 import に切り替え `import("@shiguredo/mp4-media-stream")` で遅延ロードする
  - `AudioDecoder` / `VideoDecoder` の有無でサポート判定する
  - @voluntas
- [UPDATE] `switch` フォームのラベルクリックで `switch` を切り替え可能にする
  - @voluntas
- [UPDATE] `@shiguredo/noise-suppression` JS チャンクを `mediaProcessorsNoiseSuppression` 有効化時に動的ダウンロードする
  - 動的 import に切り替え `import("@shiguredo/noise-suppression")` で遅延ロードする
  - `mediaProcessorsNoiseSuppression` チェック ON でモジュールの事前読み込みを開始する
  - プロセッサの生成は `getUserMedia` 時に遅延実行する
  - `startProcessing` / `stopProcessing` をロックで直列化し並行実行を防止する
  - @voluntas
- [UPDATE] `tooltip` 付きフォームラベルのカーソルを `?` マークから通常カーソルに変更する
  - @voluntas
- [UPDATE] sora-js-sdk のバージョンを 2026.1.0 に上げる
  - @voluntas
- [FIX] `noise-suppression` の処理を直列化し、失敗時のトラックリークを防止する
  - `NoiseSuppressionProcessor` の開始・停止をロックで直列化する
  - `getUserMedia()` 後の失敗時に取得済みトラックを確実に停止する
  - 処理済みの音声トラックを `dispose` / `disconnect` / デバイス更新でも停止する
  - PBT でロック機構の直列化保証を検証する (`src/noiseSuppression.prop.ts`)
  - `createUserMediaStream` から `processAudioTrack` / `processVideoTrack` を抽出し複雑度を低減する
  - @voluntas
- [FIX] `stopLocalVideoTrack` の `getVideoTracks()` の `live collection` 反復で待機中に新規トラックが巻き込まれる問題を修正する
  - `getVideoTracks()` の戻り値を最初に配列にコピーしてからループするように変更する
  - 100ms 待機中に `updateMediaStream` などが新規トラックを追加した場合でも対象が固定されるようにする
  - @voluntas
- [FIX] `Video.tsx` の `setSinkId` が複数箇所で重複呼び出しされる問題を修正する
  - `render` 時・`ResizeObserver` 用 `useEffect` からの `setSinkId` 呼び出しを削除する
  - `setSinkId` は `srcObject` 設定後の `useEffect` 1 箇所に集約する
  - @voluntas
- [FIX] `requestMedia` の `no-op` `catch` を削除する
  - `createMediaStream(state).catch((error) => { throw error; })` の `catch` ハンドラがエラーをそのまま再スローしているだけで実質何もしていなかったため削除する
  - 直後の `try`/`catch` が同じエラーを捕捉するため挙動は変わらない
  - @voluntas
- [FIX] アラートメッセージが `RPC` メソッドのボタンより背面に表示される問題を修正する
  - @voluntas
- [FIX] `DebugPane` の `Notify` タブのタイポ (`Notfiy`) を修正する
  - @voluntas
- [FIX] `Rpc.tsx` の `console.error` を `setRPCErrorAlertMessage` によるアラート通知に置き換える
  - @voluntas
- [FIX] エラーメッセージとアラートメッセージを規約に準拠させる
  - 小文字始まり、末尾ピリオドなし、英語に統一する
  - `SignalingUrlModal` の日本語メッセージを英語化する
  - @voluntas
- [FIX] `rpc.ts` の `conn.rpcMethods` への型安全でないアクセスを修正する
  - `Array.isArray` による型ガードで `rpcMethods` が `undefined` のときも安全に処理する
  - @voluntas
- [FIX] `copy2clipboard` 失敗時にユーザーへ通知されない問題を修正する
  - `copyToClipboard` にリネームし戻り値を `Promise<boolean>` に変更する
  - 失敗時に `setAPIErrorAlertMessage` で通知する
  - `copyURL` を `async` 関数に変更しコピー完了を待ってから `history` を更新する
  - @voluntas
- [FIX] `parseMetadata` が `JSON` パース失敗時に生文字列を返していた問題を修正する
  - `JSON` パース失敗時は `undefined` を返すようにする
  - `parseMetadata` の単体テストを追加する
  - @voluntas
- [FIX] `updateMediaStream` の `replaceTrack` のエラーが捕捉されない問題を修正する
  - `Promise.allSettled` で並列実行し失敗件数をアラートで通知する
  - @voluntas
- [FIX] `connecting` / `preparing` 状態で `disconnectSora` が無視される問題を修正する
  - `connected` 以外の連結中状態でも切断と状態リセットを行うようにする
  - `sora` が `null` の場合でも `disconnected` に戻し `reconnecting` フラグも解除する
  - @voluntas
- [FIX] `aspectRatio` 21:9 で 20/9 (≈2.222) の誤った値を返していた問題を修正する
  - 21:9 を選んだ際に 21/9 (≈2.333) を返すよう修正する
  - `getValueByAspectRatio` の 4:3 / 16:9 / 21:9 / 未対応値の単体テストを追加する
  - @voluntas
- [FIX] アラートメッセージの配列トリミングロジックの不具合を修正する
  - ループ条件が変動する `length` に依存していたため期待件数より残るバグを修正する
  - `MAX_ALERT_MESSAGES` 定数で最大保持件数を明示し `slice` で確実にトリミングする
  - @voluntas
- [FIX] `reconnectSora` と `disconnect` コールバックでの `unhandled promise rejection` を修正する
  - `reconnectSora` 内の `createMediaStream` 失敗時に `try`/`catch` で捕捉して `disconnected` 状態へ戻す
  - `disconnect` コールバック内の `stopLocalVideoTrack` に `try`/`catch` を追加する
  - `setMicDeviceAction` / `setCameraDeviceAction` の `void` 呼び出しに `catch` ハンドラを追加する
  - @voluntas
- [FIX] `getDisplayMedia` 利用時に `cameraDevice=false` で画面共有が行われない問題を修正する
  - `createDisplayMediaStream` のガード条件から `cameraDevice` チェックを除外する
  - @voluntas
- [FIX] `StatsReport` タイマーの並行呼び出し蓄積・二重起動・即時停止できない問題を修正する
  - `setInterval` から `setTimeout` チェーンに変更し `getStats` 完了後に次回をスケジュールする
  - `stopStatsReportTimer` を新設し `disconnect` / `disconnect` コールバックで即時停止する
  - `startStatsReportTimer` の先頭で既存タイマーを停止し再接続時のタイマー増殖を防ぐ
  - @voluntas
- [FIX] `fakeMedia` 利用時に `AudioContext` がリークしてハードウェアコンテキスト上限に達する問題を修正する
  - `createFakeMediaStream` の戻り値に `audioContext` を追加し `signal` で保持する
  - 解像度変更や再接続などで `MediaStream` を作り直す際に旧 `AudioContext` を `close` する
  - `disposeMedia` / `disconnect` / `resetState` で確実に `close` する
  - @voluntas
- [FIX] `JitterBuffer` の `jitterBufferEmittedCount` が 0 の場合のゼロ除算で `NaN` が表示される問題を修正する
  - ガードを追加し `jitterBufferEmittedCount === 0` の場合は描画しない
  - @voluntas
- [FIX] `replaceAudioTrack` / `removeAudioTrack` / `removeVideoTrack` のエラーハンドリングを `try`/`catch` に統一する
  - `setMicDeviceAction` の `replaceAudioTrack` に `try`/`catch` を追加する
  - `removeAudioTrack` / `removeVideoTrack` の `.catch()` を `try`/`await`/`catch` に変更する
  - `error.toString()` を `error.message` に統一する
  - @voluntas
- [FIX] `AudioContext` コンストラクタが未定義の環境でクラッシュする問題を修正する
  - `VolumeVisualizer` / `createFakeMediaStream` に `undefined` ガードを追加する
  - 変数名を `AudioContextCtor` から `AudioContextConstructor` に変更する
  - @voluntas
- [FIX] `Video.tsx` の `loadedmetadata` リスナーがアンマウント時に解除されず蓄積する問題を修正する
  - `useEffect` の `cleanup` に `removeEventListener` を追加する
  - 名前付き関数化して参照の一貫性を確保する
  - @voluntas
- [FIX] `attemptReconnection` で `signals.sora` が `connect()` 前に更新されず再接続時のクライアント誤認識を引き起こす問題を修正する
  - `connect()` の前に `signals.setSora()` を追加する
  - 失敗時に `signals.setSora(null)` でリセットする
  - @voluntas
- [FIX] `setMicDeviceAction` / `setCameraDeviceAction` でトラックが生成されなかった場合の `AudioContext` リークを修正する
  - `mediaStream.getTracks().length === 0` 時に `audioContext.close()` する
  - `micDevice=false` 時に `closeFakeContentsAudio()` を追加する
  - @voluntas
- [FIX] `MutedVisualizer` の `height` 変更時にキャンバスが再描画されない問題を修正する
  - `useEffect` の依存配列に `props.height` を追加する
  - @voluntas
- [FIX] 切断後もリモート / ローカル映像が `UI` に残る問題を修正する
  - `cleanupSoraMediaState` / `clearRemoteMediaClients` を抽出し、`disconnect` ハンドラ / `disconnectSora` / `connectSora` 冒頭・`catch` / `reconnectSora` の各経路から呼ぶ
  - `connection.destroyed` `notify` でリモートクライアントを削除する
  - リモート `track` の `ended` イベントでクライアントを削除し `removetrack` を補完する
  - `disconnected` 状態で `Disconnect` を押した場合も残留メディアを掃除する
  - `ConnectButton` の `preparing` 中の二重押下を防止する
  - @voluntas
- [FIX] dev 環境で `.env` の `VITE_SORA_SIGNALING_URL` が反映されなかった問題を修正する
  - `createSignalingURL` の dev 用フォールバック分岐で参照していた `import.meta.env.NODE_ENV` を `import.meta.env.DEV` に置き換える
  - `import.meta.env.NODE_ENV` は Vite がクライアントに注入しないキーであり常に `undefined` を返すため `.env` の上書きが無効化されていた
  - @voluntas
- [FIX] `cleanupSoraMediaState` を async 化して呼び出し元が完了を待てる形にする
  - `Disconnect` 操作・再接続失敗・`connectSora` 失敗時の各経路でタイムラインに古い `stop` ログが混入する問題を解消する
  - `stopLocalAudioTrack` の rejection もログに残す（旧来は audio 側のみ無視）
  - @voluntas
- [FIX] Log タブの `description` の `JSON.parse` 失敗で `DebugPane` が壊れる問題を修正する
  - デバイス切替・接続切断時にエラーメッセージ素文字列が `description` に入り render が落ちていた経路を `parseLogDescription` の `try` / `catch` で防御する
  - @voluntas
- [FIX] `updateMediaStream` の `await` 中に切断された場合に signal を上書きしてリソースリークする問題を修正する
  - 末尾の signal 更新前にガードを追加し、`soraValue` の同一性 / `localMediaStream` / `connectionStatus` から中断を検出する
  - 中断時は新規生成した `MediaStream` の全 track を `stop()` し、`AudioContext` があれば `close()` してから return する
  - @voluntas
- [FIX] `reconnectSora` の `attemptReconnection` 全失敗パスで新規 `MediaStream` / `AudioContext` がリークする問題を修正する
  - 失敗 return 直前で新規生成した `mediaStream` の全 track を `stop()` し `audioContext` を `close()` する
  - キャンセル経路（Reconnect Toast を閉じる）でも同じガードに入りリークしない
  - 失敗 / キャンセル時に停止した track はタイムラインに記録してデバッグ時に追えるようにする
  - @voluntas
- [FIX] `setSoraCallbacks` の各リスナーに自己同一性チェックを追加し、古い接続からの遅延発火が新セッションを破壊する問題を修正する
  - `sora-js-sdk` にリスナー解除 API が無いため、ハンドラ側で `signals.sora.value === soraConnection` を判定する
  - `disconnect` / `notify` / `track` / `removetrack` の状態破壊リスクのあるハンドラを必須でガードし、`log` / `push` / `signaling` / `timeline` / `message` / `datachannel` / `switched` / `connected` も整合性のため同パターンを適用する
  - @voluntas
- [FIX] `reconnectSora` の二重起動を防止する
  - `<Reconnect />` の `useEffect` 起動を撤廃し、abend ハンドラから直接 `reconnectSora` を呼び出すように集約する
  - `reconnectSora` 自体にもモジュールローカルな in-flight `Promise` によるガードを追加する
  - @voluntas
- [FIX] `fakeVideo` Worker の描画ループが `frameRate` 0 / 負数 / 小数で過剰再帰描画に陥る問題を修正する
  - `createFakeMediaConstraints` で `parsedFrameRate` を「有限正数のみ受理、上限 60 にクランプ」に厳格化する
  - 0 / 負数 / 小数 / 16 進数表記は 30 にフォールバックし、60 超は 60 にクランプする
  - `fakeVideo.worker.ts` の `init` ハンドラでも `[1, 60]` にクランプして二重防御する
  - @voluntas
- [FIX] `createConnectOptions` で `parseMetadata` 戻り値の型検証が漏れていた問題を修正する
  - `videoVP9Params` / `videoAV1Params` / `videoH264Params` / `videoH265Params` / `signalingNotifyMetadata` は object（非 null・非 array）のみ受理する
  - object 以外を SDK 経由でサーバに送って `connect.failed` を引き起こすのを防ぐ
  - @voluntas
- [FIX] `signalingUrlCandidates` の URL クエリ経路で配列要素の型検証が漏れていた問題を修正する
  - `parseQueryString` で `Array.isArray` に加えて `every((item) => typeof item === "string")` を要求する
  - 不正要素を含む場合は `undefined` に落とし、SDK 側 `new WebSocket(_)` の `SyntaxError` を回避する
  - @voluntas
- [FIX] `loadUrlEntries` の OPFS 読み込みで要素の型検証が漏れていた問題を修正する
  - `{ url: string; enabled: boolean }` の構造を `every` で検証し、不正な要素を含む場合は空配列を返す
  - `JSON.parse` + 型検証を `parseUrlEntriesFromText` に切り出してユニットテスト可能にする
  - @voluntas
- [FIX] `RequestMediaButton` / `DisposeMediaButton` の `disabled` 条件に `localMediaStream` の状態を反映する
  - `RequestMediaButton` は `localMediaStream` が取得済みのとき無効化し、重複した `getUserMedia` 呼び出しによる権限プロンプト再表示を防ぐ
  - `DisposeMediaButton` は `localMediaStream` が null のとき無効化し、無意味な空打ちを防ぐ
  - @voluntas
- [FIX] `UpdateMediaStreamButton` の `disabled` と `updateMediaStream` の in-flight ガードを追加する
  - `updateMediaStream` をモジュールローカルな in-flight Promise でガードし、連打 / `AudioInputForm` / `VideoInputForm` の onChange と重なっても同時に複数走らないようにする
  - `UpdateMediaStreamButton` の `disabled` に `localMediaStream === null` および `preparing` / `connecting` / `disconnecting` の過渡状態を反映し、対象が無い / 過渡状態での押下を防ぐ（`connected` 中はデバイス切替が主用途のため enable のまま）
  - @voluntas
- [FIX] `connectSora` の `preparing` / `connecting` 中に Disconnect を押されたときに接続が確立してしまう問題を修正する
  - `connectSora` 内の 5 箇所の `await` 直後で `connectionStatus === "disconnected"` を検知し、放棄時にローカル変数の `mediaStream` / `audioContext` / `soraConnection` を解放する
  - 検知時に `event-connect-cancelled` の timeline メッセージを記録する
  - `preparing` / `connecting` 中の Disconnect を意図的にサポートする既存設計は維持する
  - @voluntas
- [FIX] `track` イベントで `event.streams` が空配列のときの防御を追加する
  - @voluntas
- [FIX] `DownloadReportButton` の `Blob URL` がリークする問題を修正する
  - `URL.createObjectURL` で発行した `Blob URL` を `useRef` で保持し、次回押下時に `URL.revokeObjectURL` で解放する
  - `useEffect` cleanup でアンマウント時の最終 `Blob URL` も解放する
  - @voluntas

### misc

- [CHANGE] `CLAUDE.md` 違反を解消する
  - `DownloadReportButton.tsx` / `Rpc.tsx` の英語 `JSX` コメントを日本語化する
  - `fakeVideo.worker.ts` の末尾コメントを直前行のコメントに移動する
  - `Video.tsx` の `c.f.` を `参照:` に置き換える
  - @voluntas
- [CHANGE] `React` から `Preact` に移行する
  - @voluntas
- [CHANGE] `Bootstrap` / `react-bootstrap` から `Tailwind CSS` に移行する
  - @voluntas
- [CHANGE] `Biome` から `Oxc` (`oxlint` / `oxfmt`) に移行する
  - @voluntas
- [CHANGE] `Vite` / `Vitest` / `oxlint` / `oxfmt` から `Vite+` に移行する
  - `vite-plus` を導入し `vp` コマンドに統一する
  - `vitest.config.ts` を `vite.config.ts` に統合する
  - `GitHub Actions` を `setup-vp` に移行する
  - `pre-commit` のコマンドを `vp` に変更する
  - @voluntas
- [CHANGE] `pnpm scripts` を `vp check` に統合する
  - `fmt` / `lint` / `lint:fix` / `typecheck` を削除し `check` / `check:fix` に置き換える
  - `CI` から `vp check` と重複する `tsc --noEmit` を削除する
  - @voluntas
- [CHANGE] `.oxlintrc.jsonc` / `.oxfmtrc.jsonc` を `vite.config.ts` に集約する
  - `vite-plus` は `.oxlintrc.*` / `.oxfmtrc.*` を参照せず `vite.config.ts` の `lint` / `fmt` が唯一の設定源のため、設定本体を移植して旧ファイルを削除する
  - @voluntas
- [CHANGE] 対応 `Node.js` のバージョンを 26 以上にする
  - @voluntas
- [ADD] `prek` (`pre-commit` の `Rust` 実装) を導入してコミット前に検査を実行する
  - `vp check` / `vp test run` をコミット前に実行する
  - `builtin` フックでマージコンフリクト・秘密鍵・大型ファイルの追加を検証する
  - `check-toml` / `check-yaml` / `check-json5` で設定ファイルの構文を検証する
  - @voluntas
- [UPDATE] `vite-plus` を 0.1.24 に更新し `oxlint` 強化への対応を行う
  - プロジェクト方針と合わないルールを無効化または限定する
  - @voluntas

## 2025.2.1

**リリース日**: 2025-12-12

- [FIX] RPC 機能を利用した `RequestSimulcastRid` の引数が `sender_connection_id` ではなく `send_connection_id` になっていた問題を修正する
  - @voluntas

## 2025.2.0

**リリース日**: 2025-12-09

- [CHANGE] role が sendonly の場合は simulcastRequestRid / simulcastRid を表示しないようにする
  - @voluntas
- [CHANGE] RequestSpotlightRid / ResetSpotlightRid を API から RPC に変更する
  - RPC 呼び出し時に rpc_methods に含まれていないメソッドの場合はアラートを表示する
  - @voluntas
- [CHANGE] RequestSimulcastRid を API から RPC に変更する
  - RPC 呼び出し時に rpc_methods に含まれていないメソッドの場合はアラートを表示する
  - @voluntas
- [CHANGE] 録画開始/停止ボタンを削除
  - API タブで録画の開始/停止ができるようになったため
  - @voluntas
- [CHANGE] Immer 11 で state が凍結され sora-js-sdk の Connection オブジェクトが動作しない問題を修正する
  - `setAutoFreeze(false)` を設定して凍結を無効化
  - @voluntas
- [UPDATE] sora-js-sdk のバージョンを 2025.2.0 に上げる
  - @voluntas
- [ADD] debug ペインに RPC タブを追加
  - Sora 2025.2.0 で追加された RPC 機能を確認できるようにする
  - RPC メソッド選択で rpc_methods に含まれているメソッドをハイライト表示する
  - @voluntas
- [ADD] debug ペインに API タブを追加
  - Sora の API 機能をテストできるようにする
  - URL、メソッド、params、timeout を指定して API を実行できる
  - リクエスト/レスポンスのヘッダーとボディを表示
  - 過去の実行結果から Reuse ボタンで再実行可能
  - @voluntas
- [ADD] Stats タブの JSON 表示を JsonTree コンポーネントで実装し、 1 秒ごとの更新時に範囲選択がしやすくなるようにする
  - 差分更新により変更されていない部分の DOM を維持し、テキスト選択を保持
  - 変更された部分は 1 秒間ハイライト表示
  - @voluntas
- [ADD] debug ペイン内のタブ状態を query string で管理できるようにする
  - タブを切り替えると URL に `debugType` パラメータが追加される
  - Copy URL で現在のタブ状態を含めた URL をコピーできる
  - URL から直接特定のタブを開いた状態で表示できる
  - @voluntas
- [ADD] sora-js-sdk 2025.2.0 で追加された `switched` / `connected` コールバックを timeline に記録するようにする
  - @voluntas
- [FIX] debug ボタンのマウスオーバー時の色を修正する
  - @voluntas

### misc

- [ADD] タグリリース時にビルド済みパッケージを生成するようにする
  - @voluntas
- [ADD] immer を依存に追加する
  - zustand/immer を利用するため
  - @voluntas
- [ADD] Cloudflare R2 へのデプロイを追加する
  - <https://sora-devtools.shiguredo.app/>
    - master ブランチ
  - <https://canary.sora-devtools.shiguredo.app/>
    - develop ブランチ
  - @voluntas
- [CHANGE] `tsconfig.json` の `moduleResolution` を `bundler` に変更する
  - @voluntas
- [CHANGE] 型チェックコマンドを `typecheck` に変更する
  - @voluntas
- [CHANGE] GitHub Pages へのデプロイを削除する
  - @voluntas
- [CHANGE] redux から zustand を利用する
  - @voluntas
- [CHANGE] 対応 Node.js のバージョンを 24 以上にする
  - @voluntas
- [UPDATE] actions/checkout を v5 に上げる
  - @miosakuma

## 2025.1.0

**リリース日**: 2025-06-12

- [CHANGE] `react-draggable` の依存を削除
  - Region Capture 機能を実現するために利用していたため
  - @voluntas
- [CHANGE] Region Capture 機能を削除する
  - 将来的に別の形で復活させる可能性はあり
  - @voluntas
- [CHANGE] テキストボックスにオーバーレイしたボタンに背景色をつける
  - `pretty format` と `load template` のオーバーレイボタン
  - @tnamao
- [CHANGE] multistream 項目を削除する
  - @voluntas
- [CHANGE] 対応 Node.js のバージョンを 22 以上にする
  - @voluntas
- [CHANGE] index.html にあったリンク集を削除する
  - @voluntas
- [UPDATE] @shiguredo/noise-suppression のバージョンを 2025.1.0 に上げる
  - @voluntas
- [UPDATE] sora-js-sdk のバージョンを 2025.1.0 に上げる
  - @voluntas
- [CHANGE] `@shiguredo/light-adjustment` の依存を削除
  - @voluntas
  - @tnamao
- [ADD] `forceStereoOutput` の設定を追加する
  - 受信した音声を出力する際にステレオを強制する
  - role が `sendrecv` か `recvonly` の時に設定可能になる
  - @tnamao

### misc

- [CHANGE] `query-string` の依存を削除する
  - @voluntas
- [CHANGE] GitHub Actions の ubuntu-latest を ubuntu-24.04 に変更する
  - @voluntas
- [CHANGE] `Next.js` を `package.json` から削除する
  - @voluntas
- [CHANGE] `Next.js` から `Vite` / `React` へ移行する
  - @voluntas
- [CHANGE] `.gitignore` に `dist` を追加する
  - @voluntas
- [CHANGE] `biome` の設定で `src/` と `tests/` を `include` する
  - @voluntas
- [ADD] GitHub Actions の nodejs に 24 を追加する
  - @voluntas
- [ADD] PBT 用に `fast-check` を `devDependencies` に追加する
  - @voluntas
- [ADD] `fast-check` を `vitest` で利用できるようにするため `@fast-check/vitest` を `devDependencies` に追加する
  - @voluntas
- [ADD] 下位互換維持のため `/devtools.html` を生成するようにする
  - @voluntas
- [ADD] `vite` を `devDependencies` に追加する
  - @voluntas
- [ADD] `@types/react-dom` を `devDependencies` に追加する
  - @voluntas
- [UPDATE] pnpm 10 系に上げる
  - @voluntas
- [UPDATE] @shiguredo/mp4-media-stream のバージョンを 2024.3.0 に上げる
  - H.265 / VP8 / VP9 / AV1 / AAC が対応コーデックに追加された
  - @sile

## 2024.2.3

**リリース日**: 2024-11-29

- [FIX] sora-js-sdk のバージョンを 2024.2.2 に上げる
  - @voluntas

## 2024.2.2

**リリース日**: 2024-11-29

- [FIX] ビルドミスを修正する
  - @voluntas

## 2024.2.1

**リリース日**: 2024-11-29

- [FIX] sora-js-sdk のバージョンを 2024.2.1 に上げる
  - @voluntas

## 2024.2.0

**リリース日**: 2024-11-29

- [CHANGE] JSON を入力する欄に機能を追加する
  - 対象の項目は以下
    - `metadata`
    - `signalingNotifyMetadata`
    - `forwardingFilters`
    - `forwardingFilter`
    - `dataChannels`
    - `videoVP9Params`
    - `videoAV1Params`
    - `videoH264Params`
    - `videoH265Params`
  - JSON の整形を行う `pretty format` ボタンを追加する
    - 入力値が JSON として正しい時に有効になる
  - 入力内容が JSON として正しくない場合に入力欄の枠線を赤くする
  - @tnamao
- [CHANGE] audioBitRate と videoBitRate を自由に設定できるようにする
  - 自由入力にし、選択肢以外のビットレートでも Sora の接続パラメータとして使用できるようにする
  - @tnamao
- [CHANGE] index ページのサイマルキャストのリンクのうち `resolution` の値の指定に誤りがあったので修正する
  - `720p (1280x720)` を解像度のみの `1280x720` に修正する
  - @tnamao
- [UPDATE] sora-js-sdk のバージョンを 2024.2.0 に上げる
  - @voluntas
- [ADD] Devtools の初期化処理に Service Worker の登録解除処理を追加する
  - 以前 Sora Devtools 内で使用していた Service Worker の登録を解除するため
  - @tnamao
- [ADD] forwardingFilters の入力項目を新規追加する
  - 既存の forwardingFilter も残しており、両方設定した場合はシグナリング時に両方のパラメータを送信する
  - @tnamao
- [ADD] mediaType に mp4Media を追加する
  - 指定された H.264 + Opus の MP4 ファイルからメディアストリームを取得して配信できるようにするもの
  - ファイルの終端に達した場合には、先頭に戻って繰り返し再生する
  - 制限:
    - Chrome / Edge のみで利用可能
    - B フレームを含んだ H.264 は正常に再生できない
  - @sile
- [ADD] @shiguredo/mp4-media-stream (2024.2.0) を依存パッケージに追加する
  - @sile
- [ADD] 音声ビットレートの選択肢に 384 kbps を追加する
  - @blaue-fuchs

### misc

## 2024.1.6

**リリース日**: 2024-07-09

- [FIX] sora-js-sdk のバージョンを 2024.1.2 に上げる
  - @voluntas
- [FIX] AudioCodecTypeForm の `controlId` を `audioCodecType` に直す
  - `audioBitRate` となっていた
  - @tnamao

## 2024.1.5

**リリース日**: 2024-06-20

- [FIX] 映像のオーバーレイ表示の `z-index` を調整する
  - @tnamao
- [FIX] LocalVideo の overflow-y を hidden に設定し RemoteVideo とスタイルを揃える
  - @tnamao

## 2024.1.4

**リリース日**: 2024-06-17

- [FIX] LocalVideo のスポットライトフォーカス時の表示を修正する
  - CSS クラスの指定が正しくなかった
  - @tnamao

## 2024.1.3

**リリース日**: 2024-06-17

- [FIX] リリースミスを修正する
  - @voluntas

## 2024.1.2

**リリース日**: 2024-06-17

- [FIX] sora-js-sdk のバージョンを 2024.1.1 に上げる
  - @voluntas

## 2024.1.1

**リリース日**: 2024-06-10

- [FIX] サイマルキャスト時の Media Stats の表示ができない問題を修正する
  - rid 毎に切り替え可能にする
  - @tnamao

## 2024.1.0

**リリース日**: 2024-06-07

- [UPDATE] sora-js-sdk のバージョンを 2024.1.0 に上げる
  - @voluntas
- [CHANGE] ヘッダーの接続先 URL の表示の初期値を変更する
  - `未接続` を `Signaling URL` `TURN URL` に変更する
  - @tnamao
- [ADD] ヘッダーに接続中の TURN URL を表示する
  - `local-candidate` の RTCStats に `url` が含まれる場合に表示する
  - `local-candidate` が複数存在する場合は、最初に取得できる `url` を表示する
  - `url` が取得できない場合は `不明` と表示する
  - @tnamao
- [CHANGE] `.env.example` を `.env.template` に揃える
  - @voluntas
- [CHANGE] `resolution` `displayResolution` `frameRate` を任意の値を入力できるようにする
  - 元々のプルダウンで指定できた値は Dropdown ボタンのメニューから選択可能になります
  - `resolution` と `displayResolution` はこの修正前後で保持するパラメータの互換性が無くなり、破壊的変更になります
  - 解像度が `{width}x{height}` ではない形式や数字を期待する箇所に数字以外が入った場合は、`未指定` と同じ扱いになります
  - frameRate に数値以外が設定された場合は、`未指定` と同じ扱いになります
  - @tnamao
- [ADD] `resolution` と `displayResolution` のプルダウンに `540p (960x540)` を追加する
  - @tnamao
- [CHANGE] index ページのリンクに指定していた `multistream` パラメータを全て削除する
  - multistream はデフォルト有効になり、明示的な指定は不要となったため
  - @tnamao
- [ADD] 映像のコーデックなどの情報を映像にオーバーレイ表示する `Show media stats` のトグルを追加する
  - Firefox での制限
    - 複数の RemoteVideo を受信しているときに RTCPeerConnection の getStats から取得できるコーデック情報がおかしくなってしまうため、正しい動画のコーデック情報を表示できません
    - Firefox では RemoteVideo の MediaStreamTrack から解像度や FPS の取得できないため、項目の値の表示は `undefined` になります
  - @tnamao
- [ADD] 受信している接続のクライアント ID の表示に対応する
  - `notify` で受け取ったクライアント ID を表示に使用するため、state の `soraContents.remoteMediaStream` を `soraContents.remoteClient` に変更し、MediaStream の他に `connectionId` と `client_id` を保持できる型に変更する
  - この変更に伴ってリモートの `MediaStream` を使用した関数、変数の名前を `Client` に変更する
  - @tnamao
- [CHANGE] `Session ID` と自身の `Connection ID` `Client ID` の表示を `type: notify` の `connection.created` を受け取ったタイミングでの表示に変更する
  - この変更に伴い、Sora Devtools の Sora 接続状態の確認は state の `soraContents.connectionStatus` の値の確認も追加する
  - @tnamao
- [CHANGE] オーディオコーデック `LYRA` の設定を削除する
  - 関連するコードと `service-worker.js` の削除
  - next.config.js から不要な設定の削除
  - @tnamao
- [CHANGE] `multistream` の初期値を `未指定` に変更する
  - querystring にパラメータが存在しない場合に `true` になるのを防ぐため
  - @tnamao
- [CHANGE] `getDisplayMedia` 使用時の MediaConstraints に audio も含めるようにする
  - gDM に渡す MediaConstraint の `audio` パラメータは audio のトグルの状態や `Media options` の設定と連動している
  - @tnamao
- [CHANGE] role が `sendonly` の時に `Audio Output` のフォームを非表示にする
  - @tnamao
- [ADD] LocalVideo でサイマルキャストの rid を変更するボタンにラベルとツールチップを追加する
  - @tnamao
- [ADD] Playwright を利用した E2E テストを追加する
  - @voluntas

## 2023.2.0

- [FIX] `audioStreamingLanguageCode` のトグルを有効に設定した時に `Advanced signaling options` が強調されない問題を修正する
  - @tnamao
- [ADD] `h265_params` のフォームを追加する
  - @tnamao
- [ADD] コネクション ID とクライアント ID の表示にラベルを追加する
  - @tnamao
- [ADD] Sora 接続後にセッション ID の表示を追加する
  - Sora 2023.2.0 以降は sora-js-sdk が `type: offer` から取得したセッション ID を表示に使用する
  - それ以外の場合は notify の `connection.created` イベントで取得したセッション ID を表示に使用する
  - @tnamao
- [FIX] `audio` `video` がともに無効な状態で Sora への接続時に getUserMedia を呼び出してしまう問題を修正する
  - @tnamao
- [ADD] `dataChannels` のフォームにテンプレート読み込みボタンを追加する
  - テキストエリアに挿入されるテンプレートは placeholder の内容と同じ
  - @tnamao
- [UPDATE] `signalingUrlCandidates` の placeholder に設定例を追加する
  - @tnamao
- [CHANGE] fmt / lint を biome に変更する
  - @voluntas
- [CHANGE] 録画 API のバージョンを `20231220` に変更する
  - @voluntas
- [ADD] Debug Pane に `Codec` のタブを追加する
  - RTCRtpSender と RTCRtpReceiver の RTCRtpCapabilities の codec 一覧を表示する
  - @tnamao
- [CHANGE] mic / camera の gUM 呼び出しを 1 回で済むように処理を変更する
  - Chrome のみ gUM の呼び出しが連続すると許可ダイアログの表示に時間がかかるため、まとめて許可を取るようにポリシーを変更する
  - @tnamao
- [CHANGE] videoAV1Params の表示位置をを変更し、`videoVP9Params` の下に表示する
  - @tnamao
- [CHANGE] videoCodecType の `AV1` の表示順を変更し、`VP9` の下に表示する
  - @tnamao
- [FIX] `request media` `connect` を実行した後に、`Enable mic device` `Enable camera device` のトグルでデバイスを無効化した時に Media Processor が保持している Track の停止漏れを修正する
  - トグル切替でマイクやカメラのデバイスを無効化してもカメラ等のデバイスが使用中の状態のままになってしまっていた
  - @tnamao
- [ADD] Sora とは接続せず Audio / Video デバイスの表示確認と停止を行う `request media` `dispose media` 機能を追加する
  - 現状の設定項目を利用するため、`request media` の実行中は `role` や `mediaType` を disabled にする
  - @tnamao
- [CHANGE] `request media` 機能で取得した MediaStream をそのまま Sora の接続に利用できるようにしたため、新たに `preparing` の状態を追加する
  - `connecting` の状態は MediaStream を取得後、実際に Sora との接続処理を行う時の状態として意味を変更する
  - @tnamao
- [CHANGE] mediaType が getUserMedia 以外の場合は audioInput / videoInput のフォームを表示しないように修正する
  - @tnamao
- [CHANGE] mediaType が getUserMedia 以外の場合は、copy URL をクリックした時にクリップボードにコピーする URL のパラメータに audioInput / videoInput を含めないように修正する
  - @tnamao
- [CHANGE] Node.js 16 系を落とす
  - @voluntas
- [CHANGE] GA の main.yml を ci.yml に変更する
  - @voluntas
- [CHANGE] 一時的に ; ありにする
  - @voluntas
- [UPDATE] sora-js-sdk のバージョンを 2023.2.0-canary.15 に上げる
  - @voluntas
- [UPDATE] @shiguredo/virtual-background のバージョンを 2023.2.0 に上げる
  - @sile
- [CHANGE] vitest へ切り替える
  - jest をやめる
  - @voluntas
- [FIX] テストを実行できるようにする
  - @voluntas
- [FIX] index ページの受信のみのリンクから、ビデオコーデック関連のパラメータを削除する
  - 受信時に `videoCodecType` `videoBitRate` は不要なため
  - @tnamao

## 2023.1.0

- [UPDATE] sora-js-sdk を 2023.1.0 に更新する
  - @voluntas
- [CHANGE] `Advanced options` を `Advanced signaling options` に変更する
  - @tnamao
- [CHANGE] `videoCodecType` の初期値をブラウザから自動判別した値から `未指定` に変更する
  - @tnamao
- [CHANGE] index ページのマルチストリームのリンクに `videoCodecType=VP9` を追加する
  - 初期値変更に伴う URL パラメータの追加
  - @tnamao
- [CHANGE] ローカル開発用と本番用で成果物の主力先を分ける
  - `process.env.NODE_ENV` が `production` のときは `dist` に、それ以外は `dev` に出力する
  - @voluntas
- [CHANGE] `lyraParamsBitrate` を `audioLyraParamsBitrate` に変更
  - querystring 上のパラメータ名も変わるので注意
  - @tnamao
- [ADD] シグナリング時のビデオコーデックパラメータ `videoVP9Params` `videoH264Params` `videoAV1Params` を追加
  - 項目は Advanced options 内に追加
  - @tnamao
- [UPDATE] sora-js-sdk を 2023.1.0-canary.6 に更新
  - @tnamao
- [CHANGE] eslint に `"@typescript-eslint/no-extra-semi": "off"` を追加
  - @voluntas
- [ADD] .prettierignore を追加
  - @voluntas
- [CHANGE] .prettierrc を変更する
  - `"singleQuote": true`
  - `"semi": false`
  - `"trailingComma": "all"`
  - `"tabWidth": 2`
  - `"printWidth": 100`
  - @voluntas
- [CHANGE] next export が廃止されたので next.config.js に設定を追加
  - `output: "export"`
  - `distDir: 'dist'`
    - 出力を out から dist に変更する
- [CHANGE] pnpm 化
  - GitHub Actions に pnpm/action-setup を追加
  - devDependencies に以下を追加
    - rimraf
    - @types/jest
  - dependencies に以下を追加
    - redux
    - redux-thunk
  - packageManager に pnpm を指定
  - engines に node `>=16.20.0` を指定
  - @voluntas
- [CHANGE] Node 14 対応を終了する
  - @voluntas
- [CHANGE] Node 20 対応を追加する
  - @voluntas
- [CHANGE] tsconfig の moduleResolution を bundler にする
  - [TypeScript で"moduleResolution": "Node"は使わないほうがいい](https://blog.s2n.tech/articles/dont-use-moduleresolution-node)
  - @voluntas
- [ADD] Media options にライト調整機能用の lightAdjustment 設定を追加する
  - 値は「未設定」、「weak」、「medium」、「strong」の中から選択
  - @sile
- [ADD] @shiguredo/light-adjustment (2023.2.0) を依存パッケージに追加する
  - @sile
- [UPDATE] @shiguredo/virtual-background を 2023.1.0 に上げる
  - @sile
- [UPDATE] TypeScript を 5 系に上げる
  - @voluntas
- [UPDATE] シグナリング時に転送フィルターを指定できるようにする
  - @sile
- [UPDATE] sora-js-sdk を 2023.1.0-canary.5 に更新
  - @sile
- [UPDATE] sora-js-sdk を 2023.1.0-canary.1 に更新
  - SDP 再利用対応の取り込み
  - @sile
- [UPDATE] sora-js-sdk を 2023.1.0-canary.0 に更新
  - Lyra 音声コーデックの Safari 対応の取り込み
  - @sile
- [FIX] sora_demo を sora_devtools に修正する
  - @voluntas

### role が recvonly かつ multistream 利用時の表示と挙動の変更

- [CHANGE] video/audio のコーデックとビットレートの項目を表示しない
  - @tnamao
- [CHANGE] `Advanced signaling options` の表示をしない
  - @tnamao
- [CHANGE] シグナリング時のパラメータから次のパラメータを含めず接続する
  - `audioBitRate`
  - `audioCodecType`
  - `videoBitRate`
  - `videoCodecType`
  - `audioStreamingLanguageCode`
  - `audioLyraParamsBitrate`
  - `videoVP9Params`
  - `videoH264Params`
  - `videoAV1params`
  - @tnamao
- [CHANGE] `copy URL` でコピーする URL に次のパラメータを含めない
  - `audioBitRate`
  - `audioCodecType`
  - `videoBitRate`
  - `videoCodecType`
  - `audioStreamingLanguageCode`
  - `audioLyraParamsBitrate`
  - `videoVP9Params`
  - `videoH264Params`
  - `videoAV1params`
  - @tnamao

## 2022.5.3

- [UPDATE] sora-js-sdk を 2022.3.2 に更新する
  - @voluntas
- [FIX] Enable camera device と Enable audio track を false に設定しても "copy URL" に反映されない問題を修正
  - @torikizi
- [FIX] lyraParamsBitrate を設定しても Advanced options が bold にならなかったのを修正
  - @torikizi
- [FIX] "copy URL" ボタンを押しても lyraParamsBitrate の値が URL に反映されない問題を修正
  - @sile
- [FIX] 接続中には「lyraParamsBitrate」設定を変更不可にする
  - @sile

## 2022.5.2

- [FIX] dist/ 以下の生成物が更新されていなかったのを修正
  - @sile

## 2022.5.1

- [UPDATE] sora-js-sdk を 2022.3.1 に更新する
  - @sile

## 2022.5.0

- [UPDATE] sora-js-sdk を 2022.3.0 に更新する
  - @sile
- [CHANGE] E2EE の Wasm ダウンロード URL を変更する
  - @voluntas

## 2022.4.0

- [ADD] /devtools ページ読み込み時に service worker を登録
  - Lyra で SharedArrayBuffer を使っているので、それを有効にするために COOP および COEP ヘッダを設定している
  - @sile
- [ADD] Advanced options に lyraParamsBitrate リストボックスを追加
  - @sile
- [ADD] audioCodecType の選択肢に LYRA を追加
  - @sile
- [ADD] audioStreamingLanguageCode を入力できるようにする
  - @melpon
- [FIX] jitter が動作していなかったのを修正
  - @melpon

## 2022.3.0

- [UPDATE] media-processors/virtual-background を 2022.6.1 に更新する
  - <https://github.com/shiguredo/media-processors/releases/tag/virtual-background-2022.6.1>
  - @sile
- [UPDATE] メディアオプションに facingMode を追加する
  - @yuitowest

## 2022.2.0

- [UPDATE] media-processors/virtual-background を 2022.6.0 に更新する
  - Safari での仮想背景処理に対応
  - @yuitowest

## 2022.1.0

- [UPDATE] copy URL クリック時にブラウザの URL バーも同一の URL に変更するように修正する
  - @yuitowest
- [UPDATE] パラメーターのラベルをマウスオーバー時に説明文を表示するように修正する
  - @yuitowest
- [UPDATE] 接続オプションに bundleId を追加する
  - @yuitowest
- [CHANGE] ページの統合
  - index.html, devtools.html の 2 ページのみにする
  - role / multistream / simulcast / spotlight フラグをページ内で選択可能にする
  - role / multistream / simulcast / spotlight フラグを URL パラメーターから指定可能にする
  - role / multistream / simulcast / spotlight フラグを URL パラメーターから指定可能にする
  - devtools.html の初期値を role: sendrecv, multistream: true にする
- [UPDATE] スポットライトページで simulcast フラグを選択可能にする
  - @yuitowest
- [UPDATE] audioInput, audioOutput, videoInput に未指定のオプションを追加する
  - @yuitowest
- [UPDATE] package を更新する
  - @reduxjs/toolkit: 1.6.2, -> 1.7.2
  - query-string: 7.0.1 -> 7.1.1
  - react-bootstrap: 2.0.3 -> 2.1.2
  - next: 12.0.10 -> 12.1.0
  - @yuitowest
- [UPDATE] media-processors を追加する
  - @shiguredo/noise-suppression パッケージを使用した mediaProcessorsNoiseSuppression を設定項目に追加する
  - @shiguredo/virtual-background パッケージを使用した blurRadius を設定項目に追加する
  - @yuitowest
- [UPDATE] fakeVolume の step を 0.1 から 0.25 に変更する
  - @yuitowest
- [UPDATE] MediaStream オプションに aspectRatio と resizeMode を追加する
  - @yuitowest
- [UPDATE] mediaType getDisplayMedia 時に width, height, frameRate を指定できるようにする

## 2021.2.5

- [FIX] sora-js-sdk のバージョンを 2021.2.3 に更新する
  - <https://github.com/shiguredo/sora-js-sdk/releases/tag/2021.2.3>
  - @yuitowest

## 2021.2.4

- [FIX] replace track 後に volume visualizer が動作しない問題を修正する
  - @yuitowest

## 2021.2.3

- [FIX] sora-js-sdk のバージョンを 2021.2.2 に更新する
  - <https://github.com/shiguredo/sora-js-sdk/releases/tag/2021.2.2>
  - @yuitowest

## 2021.2.2

- [FIX] sora-js-sdk のバージョンを 2021.2.1 に更新する
  - <https://github.com/shiguredo/sora-js-sdk/releases/tag/2021.2.1>
  - @yuitowest

## 2021.2.1

- [FIX] サーバからの正常切断時に devtools の connectionStatate が 'disconnect' にならない場合がある問題を修正する
  - @yuitowest

## 2021.2.0

- [ADD] Debug モードに messaging タブを追加する
  - @yuitowest
- [CHANGE] 再接続処理を実装する
  - @yuitowest
- [CHANGE] sora-demo を sora-devtools へ変更する
  - @voluntas
- [ADD] MediaStreamTrack Content Hints 実装を追加する
  - @yuitowest
- [ADD] DataChannel Messaging only ページを作成する
  - @yuitowest
- [ADD] Debug モードにフィルター機能を追加する
  - @yuitowest
- [UPDATE] package を更新する
  - Debug モード切り替えボタンをモバイルとデスクトップで表示位置を変える
  - ダウンロードレポートのレポート内容を修正する
  - @yuitowest
- [UPDATE] package を更新する
  - react-bootstrap: 1.6.1, -> 2.0.0-beta.6
  - bootstrap: 4.5.3 -> 5.1.1
  - typescript: 4.3.5 -> 4.4.3
  - @yuitowest
- [UPDATE] モバイル表示でも画面タイトルが表示されるように修正する
  - @yuitowest
- [ADD] 複数シグナリング URL 対応を追加する
  - signalingUrlCandidates を設定できるようにする
  - 現在接続中のシグナリング URL をヘッダーに表示する機能を追加する
  - @yuitowest
- [UPDATE] navigator.mediaDevices が undefined の場合の例外メッセージをわかりやすくする
  - @yuitowest
- [UPDATE] Debug 関連の UI/UX を変更する
  - header の debug checkbox を削除して右下に常駐のボタンを設置する
  - width がモバイルサイズの場合、通常表示とデバッグ表示はトグル切り替えになるように修正する
  - @yuitowest
- [CHANGE] spotlight_legacy を削除する
  - @yuitowest

## 2021.1.6

- [FIX] sora-js-sdk のバージョンを 2021.1.6 に更新する
  - <https://github.com/shiguredo/sora-js-sdk/releases/tag/2021.1.6>
  - @yuitowest

## 2021.1.5

- [FIX] sora-js-sdk のバージョンを 2021.1.5 に更新する
  - <https://github.com/shiguredo/sora-js-sdk/releases/tag/2021.1.5>
  - @yuitowest

## 2021.1.4

- [FIX] sora-js-sdk のバージョンを 2021.1.4 に更新する
  - <https://github.com/shiguredo/sora-js-sdk/releases/tag/2021.1.4>
  - @yuitowest

## 2021.1.3

- [FIX] sora-js-sdk のバージョンを 2021.1.3 に更新する
  - <https://github.com/shiguredo/sora-js-sdk/releases/tag/2021.1.2>
  - <https://github.com/shiguredo/sora-js-sdk/releases/tag/2021.1.3>
  - @yuitowest

## 2021.1.2

- [FIX] "videoTrack on/off" を off の状態で connect した場合に videoTrack が off にならない問題を修正する
  - @yuitowest

## 2021.1.1

- [FIX] sora-js-sdk のバージョンを 2021.1.1 に更新する
  - <https://github.com/shiguredo/sora-js-sdk/releases/tag/2021.1.1>
  - @yuitowest

## 2021.1.0

- [FIX] http で recvonly を使用した場合に正常に動かなかった問題を修正する
  - @yuitowest
- [CHANGE] spotlight_legacy_sendonly を削除する
  - @yuitowest
- [CHANGE] Video component に渡される stream が null の場合は videoElement.srcObject に null をセットする
  - @yuitowest
- [UPDATE] Debug mode のコピーボタンを押した時のテキストの扱いを修正する
  - @yuitowest
- [ADD] Debug Mode 時の DataChannel タブを Timeline タブに変更する
  - @yuitowest
- [CHANGE] デバイス一覧を更新するボタンを作成する
  - @yuitowest
- [CHANGE] 接続/切断の最中には connect / disconnect ボタンを押せないようにする
  - @yuitowest
- [UPDATE] Debug log 表示で詳細が存在しない場合は折りたたみを表示しないように修正する
  - @yuitowest
- [UPDATE] GitHub Actions で利用する Node.js バージョン 10 を落とす
- [UPDATE] GitHub Actions で利用する Node.js バージョン 16 を追加する
- [UPDATE] Spotlight 関連のデザイン修正をする
  - Spotlight focused の枠が表示された場合に Vidoe box 全体のサイズが変わらないようにする
  - Fake volume meter の位置を Form MediaType の横に移動する
  - @yuitowest
- [ADD] DataChannel 対応を追加する
  - Debug Mode 時に Signaling タブと DataChannel タブを追加する
  - dataChannelSignaling / ignoreDisconnectWebSocket を from から指定できるようにする
  - @yuitowest
- [ADD] spotlight_focus_rid / spotlight_unfocus_rid を form から指定できるようにする
  - @yuitowest
- [UPDATE] package を更新する
  - next: 10.0.2 -> 10.0.9
- [ADD] 映像枠の width/height 固定機能を全ページに追加する
  - @yuitowest
- [ADD] jitter buffer delay を画面上に表示する機能を追加する
  - @yuitowest
- [ADD] stream の stats report を映像の横に表示する機能を追加する
  - @yuitowest
- [FIX] 存在しないデバイス ID を URL パラメーターから渡した場合に getUserMedia が失敗する問題を修正する
  - @yuitowest
- [UPDATE] AV1 を有効にする
  - @yuitowest
- [UPDATE] videoCodecType の初期値をブラウザに応じて変更するように修正する
  - @yuitowest
- [UPDATE] Debug で表示されるログの文字列をダブルクォートで囲むようにする
  - @yuitowest
- [UPDATE] spotlight focused / spotlight unfocused 時に映像枠を表示する
  - @yuitowest
- [UPDATE] camera/mic の on/off を Sora helpers を使うように修正する
  - @yuitowest

## 2020.6.3

- [FIX] audioOutput に設定したデバイスが使用されない問題を修正する
  - @yuitowest

## 2020.6.2

- [FIX] sora-js-sdk のバージョンを 2020.6.2 に更新する
  - @yuitowest

## 2020.6.1

- [FIX] sora-js-sdk のバージョンを 2020.6.1 に更新する
  - @yuitowest

## 2020.6.0

- [FIX] Sora connect 時のエラーメッセージが "{}" になる場合があるので対応する
  - @yuitowest

## 2020.5.0

- [UPDATE] E2EE wasm URL 読み込み処理を修正する
  - NEXT_PUBLIC_E2EE_WASM_URL に URL を設定する
  - E2EE checkbox に wasm 読み込み時表示される Spinner を追加する
  - @yuitowest

## 2020.4.0

- [UPDATE] sora-js-sdk のバージョンを 2020.6.0 に更新する
  - @yuitowest
- [ADD] 各ページに footer を追加する
  - @yuitowest
- [ADD] client_id を form から指定できるようにする
  - @yuitowest
- [ADD] metadata checkbox にチェックがない場合は sora metadata に undefined を渡すように修正する
  - @yuitowest
- [ADD] 映像枠の width/height 固定機能を spotlight page に追加する
  - @yuitowest
- [ADD] connection id コピーボタンを追加する
  - @yuitowest
- [ADD] log コピーボタンを追加する
  - @yuitowest
- [ADD] signaling_notify_metadata を form から指定できるようにする
  - @yuitowest
- [UPDATE] ダウンロードレポートに sora-demo のバージョンと sora-js-sdk のバージョンを入れる
  - @yuitowest
- [CHANGE] .env.local.example を .env.example に変更する
  - @yuitowest
- [ADD] e2ee フラグを追加する
  - @yuitowest
- [CHANGE] simulcast quality を simulcast rid に変更する
  - changeSimulcastQuality, resetSpotlightQuality API を requestRtpStream, resetRtpStream API に変更する
  - simulcastQuality を simulcastRid に変更する
  - low / middle / high を r0 /r1 / r2 に変更する
  - @voluntas
- [UPDATE] package を更新する
  - bootstrap: 4.5.2 -> 4.5.3
  - query-string: 6.13.5 -> 6.13.7
  - react: 16.13.1 -> 17.0.1
  - react-bootstrap: 1.3.0 -> 1.4.0
  - react-dom: 16.13.1 -> 17.0.1
  - react-redux: 7.2.1 -> 7.2.2
  - next: 10.0.0 -> 10.0.2
  - typescript: 4.0.3 -> 4.1.2
  - @yuitowest
- [UPDATE] next を 10.0.0 に更新する
  - @voluntas
- [UPDATE] sora-js-sdk のバージョンを 2020.3.0 に更新する
  - @voluntas

## 2020.3.0

- [UPDATE] package を更新する
  - next: 9.5.3 -> 9.5.4
  - query-string: 6.13.4 -> 6.13.5
  - @yuitowest
- [UPDATE] Toasts 表示の追加する
  - API の成功/失敗をトーストを使って表示
  - 全体のエラーハンドリング時の出力先をトーストに変更
  - @yuitowest

## 2020.2.0

- [UPDATE] sora-js-sdk のバージョンを 2020.3.0 に更新する
  - Safari の Simulcast 対応
  - @yuitowest
- [ADD] Form から metadata を指定できる機能を追加する
  - @yuitowest
- [UPDATE] PeerConnection getStats のレポートを componet 内から Redux state へ移動する
  - Download Report から出力される json に最後に取得した PeerConnection getStats のレポートを記載
  - @yuitowest
- [ADD] Debug カラムに push message を表示するタブを追加する
  - @yuitowest

## 2020.1.0

**祝リリース**
