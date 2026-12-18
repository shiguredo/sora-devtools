# 0039 Sora サーバーを必要とする e2e テストを拡充する

- Priority: Low
- Created: 2026-06-08
- Completed: {YYYY-MM-DD}
- Model: DeepSeek V4 Pro
- Branch: feature/add-sora-dependent-e2e
- Polished: 2026-12-18
- Deps-Open: 0038
- Deps-Closed: 0037, 0063

## 目的

Sora サーバーを必要とする e2e テストのシナリオを拡充し、 (1) 接続失敗時のエラー UI 復帰、 (2) 手動切断 → 再接続サイクル、 (3) `debug=true` 表示時のデバッグペイン (Timeline / Signaling / Notify タブ) のエントリ表示の 3 系統のリグレッションを検出する。

## 優先度根拠

本 issue が追加するテストは `E2E_TEST_SORA_SIGNALING_URL` が設定された環境でのみ実行可能で、 CI / 開発者ローカルどちらでも常時実行できる #0038 と比べてリグレッション検出機会が限定される。一方で WebRTC 接続自体を壊す変更や `AlertMessages` の挙動・`DebugPane` の表示制御の検出は #0038 (Sora 不要 UI テスト) では不可能なため補完的価値はあるが、 #0038 ほど高頻度の検出は望めないため Low とする。

## 現状

- Sora サーバーに接続する既存 e2e テストは `tests/sendrecv.test.ts` / `tests/sendonly.test.ts` / `tests/recvonly.test.ts` の 3 件に加え、 `tests/messaging-receiver-connection-list.test.ts` / `tests/routing.test.ts` / `tests/session-database.test.ts` / `tests/session-debug-messages.test.ts` / `tests/session-persist-before-ready.test.ts` / `tests/sessions-page.test.ts` / `tests/webrtc-stats-persistence.test.ts` などが存在する。ただし、接続失敗時のエラー UI 復帰、手動切断 → 再接続サイクル、 `debug=true` 表示時の DebugPane の Timeline / Signaling / Notify タブのエントリ表示を検証するテストは存在しない
- `tests/pages/DevtoolsPage.ts` は #0037 で導入済みで、 `DebugType` 型、 `ConnectionParams` の `debug?: boolean` / `debugType?: DebugType`、 `navigate` の `debug` / `debugType` URL 組み立てが実装済みである。一方、本 issue が必要とするエラー UI・再接続・デバッグペイン読み取り用のメソッドは存在しない。 #0038 は `DevtoolsPage.ts` に UI テスト用メソッドを追加する予定であり、本 issue はさらに Sora 依存 e2e 用のメソッドを追加する
- `tests/helpers/env.ts` の `requireSoraConnectionEnv()` は #0063 で導入済みである
- `src/components/AlertMessages.tsx` の `Alert` 関数の `Toast` には `data-testid` / `role="alert"` が無く、 Toast は `autohide delay={5000}` で 5 秒後に自動消滅する
- `src/components/ui/Tabs.tsx` の `Tabs` コンポーネントの `<button role="tab">` は `aria-selected={isActive}` を出力するが、 `<div role="tabpanel">` との間に `aria-labelledby` / `aria-controls` / `id` の相互参照が無いため `getByRole("tabpanel", { name })` ではタブパネルを特定できない。非アクティブなタブパネルは `class="hidden"` で DOM 上は常に存在する
- `src/components/DebugPane/Message.tsx` の `Message` コンポーネントのルート要素には `data-testid` は無く、 `data-title={title}` のみ保持する
- `src/components/DebugPane/index.tsx` の `DebugPane` コンポーネントは `debug=true` 時に 9 タブ (timeline / signaling / notify / push / stats / log / messaging / rpc / codec) を常時描画する

## 設計方針

### スコープ

本 issue は以下のみを対象とする。 `src/` 配下の変更はテスト容易化のための属性付与のみで挙動を変更しない (#0038 と同じ方針)。

- `tests/pages/DevtoolsPage.ts` への Sora 依存 e2e 用メソッドの追加 ( #0037 で導入済みの Page Object をさらに拡張する。 #0038 が追加する UI テスト用メソッドとは別のメソッドを追加する。既存の `DebugType` 型、 `ConnectionParams` の `debug?: boolean` / `debugType?: DebugType`、 `navigate` の URL 組み立ては変更しない)
- `tests/e2e-error-handling.test.ts` / `tests/e2e-reconnect.test.ts` / `tests/e2e-debug-pane.test.ts` の新規作成 ( #0038 の `ui-*` prefix とは別系統で Sora 依存テストを `e2e-*` prefix で揃える)
- `src/components/ui/Toast.tsx` への `dataTestId?: string` optional props 追加 ( Toast 本体の `<div>` に `data-testid={dataTestId}` を出力する。 `Toast` は `src/components/AlertMessages.tsx` でしか使われていない (`grep -rn 'import.*Toast' src/` で確認済み) ため import 経路への影響なし。 wrapper `<div>` を追加すると Toast 全体クリックで onClose する UX の挙動範囲が変わるため、 wrap ではなく Toast 本体に属性を出力する案を採用する)
- `src/components/AlertMessages.tsx` の `Alert` 関数で `` <Toast dataTestId={`alert-message-${props.type}`}>...</Toast> `` を渡す (`props.type` は `"info"` または `"error"`)。同関数の `ToastHeader` 内 `<strong>` に `data-testid="alert-message-title"` を追加する
- `src/components/DebugPane/Message.tsx` のルート要素 ( `<div className="border ..." data-title={title}>` ) に `data-testid="debug-pane-message"` を追加する ( 既存の `data-title` 属性は維持する。 Timeline / Signaling / Notify を含む大多数のタブのエントリは `Message.tsx` を使うため 1 箇所修正で対象タブに適用される。他テストで `getByTestId("debug-pane-message")` を直接使う場合は必ず `getByTestId("debug-pane-tabpanel-...")` 配下で scoping する規約とする)
- `src/components/ui/Tabs.tsx` の `<div role="tabpanel">` に `` data-testid={`${dataTestIdPrefix}-tabpanel-${eventKey}`} `` を追加する (`Tabs` は現状 DebugPane のみで使われているため `debug-pane-` prefix を付ける。他コンポーネントで Tabs を使う場合に testid を出さないため、 `dataTestIdPrefix?: string` optional props を追加し、未指定時は `data-testid` を出力しない設計とする)
- `src/components/DebugPane/index.tsx` の `<Tabs>` に `dataTestIdPrefix="debug-pane"` を渡す

上記の `src/` 配下の変更とテストファイル新規追加はすべて同一ブランチ・同一コミットでまとめる。

以下はスコープ外とする。

- Sora 不要 UI テスト ( #0038 で扱う)
- 既存の Sora 接続テスト 3 件 ( `sendrecv` / `sendonly` / `recvonly` ) の変更
- `tests/noise-suppression-lazy-load.test.ts` / `tests/mp4-media-stream-lazy-load.test.ts` の変更
- `playwright.config.ts` の変更
- `src/components/` 配下の上記 `data-testid` / `dataTestId` props 関連以外の変更
- `Reconnect` Toast (`src/components/AlertMessages.tsx` の `Reconnect` コンポーネント) への `data-testid` 追加 (本 issue では再接続 Toast の検証を行わないため不要)
- 自動再接続 ( `reconnect=true` URL パラメータ + Sora 側 abend) のテスト ( `src/app/actions.ts` の `setSoraCallbacks` 内の `disconnect` イベントハンドラにある `event.type === "abend" && reconnectValue` 条件は Sora プロセスを e2e 内で制御しない方針のため対象外)
- 手動再接続のうち「1 回目失敗 → 2 回目成功」シナリオ ( 本 issue は接続成功サイクルの繰り返しのみ検証する)
- エラーハンドリングテストにおける「失敗 → 復帰 → 再試行成功」シナリオ ( 本 issue はエラー UI 表示と Connect ボタン enabled 復帰のみ検証する)
- 「無効なトークン」シナリオ ( Sora 側で Auth Webhook 設定が必要で再現不能)
- simulcast / spotlight の数値的検証 ( 別 issue で扱う)
- 他者参加 notify の検証 ( 単独接続では再現不能)
- DataChannelMessaging / RPC / Stats / Push / Log / Messaging / Codec タブの内容検証
- Sora 側ステート (channel 列挙等) を変更する API 呼び出しを含むテスト

### 禁止ルール

- `tests/` 配下から `@/` パスエイリアスや相対パスでの `src/` 参照を行わない ( #0037 / #0038 と同じ規約)
- import 方針・コメント (日本語)・エラーメッセージ (英語・末尾にピリオドなし・期待値と実値を含める) は #0037 / #0038 で確立した規約を継承する
- テスト名は #0038 で規定する「半角コロン区切り (例: `"e2e-error-handling: ..."`) で前半は ASCII カテゴリ識別子、後半は日本語可」規約を採用する。 `pnpm exec playwright test --grep e2e-error-handling` のような prefix grep を可能にするため前半 ASCII を維持する ( #0037 が既存テスト名 ( `"sendrecv"` 等) を維持するという指針は、新規追加テストへの規約ではなく既存テストへの限定的な指針として読む)
- 新規追加するテストの `console.log` および `test.step` のラベルは日本語にする (AGENTS.md「テストのログメッセージは全て日本語にすること」)
- 各テストファイルの `test()` コールバック先頭で `requireSoraConnectionEnv()` ( #0063 で導入済み) を呼ぶ。 1 ファイル 1 test 原則のため `describe` ブロックや `test.beforeEach` は使わない。 1 test 内に複数の検証ステップがある場合は `test.step()` でラップして HTML レポート上の失敗箇所を判別可能にする
- `isConnectButtonEnabled()` のように即値を返す Page Object メソッドは、テスト側で `expect.poll` を使って状態遷移を待つ

### channelId 衝突回避

各テストで渡す `channelId` はファイル間並列実行の衝突回避と複数開発者の同時実行回避の両方を考慮する。 `env.channelIdPrefix` (複数開発者間の衝突を防ぐ) と ASCII 固定のテストファイル別 suffix (ファイル間衝突を防ぐ) を組み合わせる。

- `tests/e2e-error-handling.test.ts`: `` `${env.channelIdPrefix}e2e-error-handling` ``
- `tests/e2e-reconnect.test.ts`: `` `${env.channelIdPrefix}e2e-reconnect` ``
- `tests/e2e-debug-pane.test.ts`: `` `${env.channelIdPrefix}e2e-debug-pane` ``

```typescript
const channelId = `${env.channelIdPrefix}e2e-error-handling`;
```

### `tests/pages/DevtoolsPage.ts` への追加 API 仕様

現行の `tests/pages/DevtoolsPage.ts` には `DebugType` 型、 `ConnectionParams` (`debug?: boolean` / `debugType?: DebugType`)、 `navigate` の `debug` / `debugType` URL 組み立てが既に実装済みである。本 issue ではこれらを変更せず、以下の追加 API のみを実装する。既存テスト ( `sendrecv.test.ts` 等) は `debug` / `debugType` を渡さないため影響しない。

```typescript
// 現行の `tests/pages/DevtoolsPage.ts` に存在する型と ConnectionParams (本 issue では変更しない)
export type DebugType =
  | "log"
  | "notify"
  | "push"
  | "stats"
  | "timeline"
  | "signaling"
  | "messaging"
  | "rpc"
  | "codec";

export interface ConnectionParams {
  role: Role;
  channelId: string;
  signalingUrlCandidates: string[];
  accessToken: string;
  videoCodecType?: VideoCodecType;
  dataChannels?: string;
  debug?: boolean;
  debugType?: DebugType;
}

// DebugPane のタブ key (本 issue では timeline / signaling / notify のみを扱う)
export type DebugTabKey = "timeline" | "signaling" | "notify";

// DebugTabKey から Tabs.tsx の title 文字列へのマップ
// 汎用 capitalize だと "rpc" → "Rpc" などの irregular で破綻するため明示マップを使う
// Page Object モジュール内に閉じた const として宣言 (export しない)
// DebugTabKey に新値を追加する場合は本マップも同時に更新する
const DEBUG_TAB_TITLE: Record<DebugTabKey, string> = {
  timeline: "Timeline",
  signaling: "Signaling",
  notify: "Notify",
};

export class DevtoolsPage {
  // 既存 (#0037 / #0038): navigate / connect / disconnect / waitForConnection / getConnectionId / navigateForUi / toggleCollapse / clickCopyUrl / selectMediaType / 他

  // エラー Toast が出現するまで待つ
  // 内部で page.getByTestId("alert-message-error").first().waitFor({ state: "visible", timeout }) を呼ぶ
  // デフォルト timeout は 3000 ms (Chromium kRestrictedPorts に含まれない 65535 ポート (https://chromium.googlesource.com/chromium/src/+/refs/heads/main/net/base/port_util.cc 参照) への WSS 接続失敗は通常 1 秒以内に判定される。 CI 環境を考慮して余裕を見て 3000 ms)
  async waitForErrorAlert(timeoutMs?: number): Promise<void>;

  // type="error" の AlertMessages の title を DOM 出現順で取得する
  // 内部で page.getByTestId("alert-message-error").getByTestId("alert-message-title").allTextContents() を呼ぶ
  // signals.ts の setAlertMessagesAndLogMessages は unshift で先頭挿入するため、戻り値は新しいエラーが先頭
  // 本 issue では type="error" のみ扱う。 type="info" は対象外
  // allTextContents は textContent ベースで前後空白を含む可能性があるため、検証側で trim する規約とする (例: titles.some(t => t.trim() === "Sora error"))
  async getErrorAlertTitles(): Promise<string[]>;

  // Connect ボタンが押下可能かを判定する
  // 内部で既存の `CONNECT_BUTTON_SELECTOR` を使い page.locator(CONNECT_BUTTON_SELECTOR).isEnabled() を呼ぶ
  // (`getByRole("button", { name: "connect" })` は部分一致で `disconnect` ボタンにも match して strict mode violation になるため、既存の `button[name="connect"]` セレクタを使う)
  // isEnabled() は即値判定のため、テスト側は expect.poll(() => devtools.isConnectButtonEnabled(), { timeout: 3000 }).toBe(true) で待つ
  async isConnectButtonEnabled(): Promise<boolean>;

  // DebugPane の指定タブを選択する
  // 内部で page.getByRole("tab", { name: DEBUG_TAB_TITLE[tab], exact: true }).click() を呼んだ後
  // page.getByRole("tab", { name: DEBUG_TAB_TITLE[tab], exact: true, selected: true }).waitFor({ state: "visible", timeout: 3000 }) で
  // aria-selected="true" 属性への切替完了 (= signal 更新と DOM 再描画完了) を待つ
  // (transition-colors duration-150 は見栄え遷移のみで aria-selected の値変化とは同期しないため待機対象外)
  // timeout は CODEBASE.md の上限 10 秒以内かつデフォルト 3000 ms を指定する
  // Page Object 内で expect は呼ばず locator.waitFor で完結させる
  async selectDebugTab(tab: DebugTabKey): Promise<void>;

  // 指定 DebugPane タブ内のエントリ数を即値で返す
  // selectDebugTab → 本メソッドの順で呼ぶ規約 (タブ切替の UI 動作も併せて検証する目的)
  // 内部で page.getByTestId(`debug-pane-tabpanel-${tab}`).getByTestId("debug-pane-message").count() を呼ぶ
  // Tabs.tsx は非アクティブ tabpanel も DOM に hidden で残すため、 tabpanel 指定でアクティブタブのエントリのみを数える
  // count() は即値返却のため、テスト側は expect.poll(() => devtools.getDebugTabEntryCount(tab), { timeout: 3000 }).toBeGreaterThanOrEqual(1) で polling する規約とする
  async getDebugTabEntryCount(tab: DebugTabKey): Promise<number>;
}
```

設計上の注意 (URL 組み立て):

- `debug` は現行の型 `debug?: boolean` を使う。 `navigate` は `debug === true` のときだけ URL に `debug=true` をセットし、 `false` または未指定のときはセットしない
- `debugType` が undefined の場合は URL に乗せない
- テストでは `debug: true` と `debugType` を必ず併記する (`debug` が false / 未指定のときは `DebugPane` が `null` を返し (`src/components/DebugPane/index.tsx` の `DebugPane` コンポーネント冒頭の `if (!debugValue) return null;`)、 `debugType` 指定が無効になるため)
- `parseQueryString` (`src/utils.ts`) が `debugType` を `DEBUG_TYPES` (`src/constants.ts`) でホワイトリスト検証する。 9 値 (log / notify / push / stats / timeline / signaling / messaging / rpc / codec) のいずれかでなければ無視される

### 追加するテスト

1. `tests/e2e-error-handling.test.ts` (接続失敗時のエラー UI 復帰): **1 test**
   - テスト名: `"e2e-error-handling: 接続失敗時にエラー Toast が表示され Connect ボタンが復帰する"` (単一 ASCII 規約に沿った半角コロン区切り、後半は日本語可)
   - `requireSoraConnectionEnv()` を `test()` コールバック先頭で呼ぶ
   - `channelId` は `` `${env.channelIdPrefix}e2e-error-handling` `` とする
   - `role: "recvonly"`, `signalingUrlCandidates: ["wss://127.0.0.1:65535/signaling"]`, `accessToken: env.accessToken` で `navigate` し、意図的に接続失敗を発生させる ( 65535 は Chromium の kRestrictedPorts に含まれないため `ERR_UNSAFE_PORT` を回避でき、 localhost なので DNS 解決も不要で失敗判定が短時間で完了する)
   - `connect` を呼び、次の検証を `test.step` でラップして実行する:
     - `test.step("エラー Toast が表示される")`: `waitForErrorAlert(3000)` でエラー Toast を待機し、直後に `getErrorAlertTitles()` の戻り値の各要素を `.trim()` した結果に `"Sora error"` が含まれることを確認する ( `src/app/signals.ts` の `setSoraErrorAlertMessage` の title 固定値、 `src/app/actions.ts` の `connectSora` の catch ブロックで `` signals.setSoraErrorAlertMessage(`failed to connect Sora: ${error.message}`) `` が呼ばれる)。 Toast は autohide delay=5000 ms で消滅するため、待機後すぐに取得する
     - `test.step("Connect ボタンが復帰する")`: `await expect.poll(() => devtools.isConnectButtonEnabled(), { timeout: 3000 }).toBe(true)` で Connect ボタンが enabled に戻ることを確認する。 `signals.setSoraConnectionStatus("disconnected")` は `setSoraErrorAlertMessage` の後で非同期の cleanup を挟んで設定されるため、即値ではなく `expect.poll` で待つ
   - エラー本文 (Toast の body) は OS / ブラウザ / SDK 内部メッセージで変動するため検証しない
2. `tests/e2e-reconnect.test.ts` (手動 connect → disconnect → connect サイクル): **1 test**
   - テスト名: `"e2e-reconnect: 手動切断後に再接続して新しい connection ID を取得する"`
   - `requireSoraConnectionEnv()` を `test()` コールバック先頭で呼ぶ
   - `channelId` は `` `${env.channelIdPrefix}e2e-reconnect` `` とする
   - `role=sendrecv` の正常な signaling URL で以下の `test.step` を実行する:
     - `test.step("1 回目の接続")`: `navigate` → `connect` → `waitForConnection` → 1 回目の `getConnectionId` を取得し、非 null かつ空文字でないことを確認する
     - `test.step("切断と connection ID の消滅待ち")`: `disconnect` を呼び、クライアント側の disconnect 反映 (= `#local-video-connection-id` 要素の消滅) を `await page.waitForFunction(() => !document.querySelector("#local-video-connection-id"), null, { timeout: 3000 })` で待つ (`signals.setSoraConnectionId(null)` が `src/app/actions.ts` の `setSoraCallbacks` 内の `disconnect` イベントハンドラで呼ばれる挙動を待つ)
     - `test.step("2 回目の接続と connection ID の比較")`: `connect` → `waitForConnection` → 2 回目の `getConnectionId` を取得し、非 null かつ空文字でなく、1 回目と 2 回目の connection ID が異なることを確認する (Sora は接続ごとに新規 connection ID を発行する仕様)
   - Sora サーバー側のセッション破棄完了はクライアント側からは観測できないため、本テストでは保証しない。同一 channelId で連続テスト実行する CI 環境で接続が失敗する場合は、Sora 側の設定や前セッションの破棄完了との関係を別 issue で扱う
   - 本テストの multistream 前提: sora-js-sdk 2024.1.0 以降で multistream がデフォルト有効 ( `CHANGES.md` 参照) のため URL パラメータ指定なしで multistream で動作する
3. `tests/e2e-debug-pane.test.ts` (デバッグペイン表示検証): **1 test (3 test.step を含む)**
   - テスト名: `"e2e-debug-pane: debug=true で Timeline / Signaling / Notify タブにエントリが表示される"`
   - `requireSoraConnectionEnv()` を `test()` コールバック先頭で呼ぶ
   - `channelId` は `` `${env.channelIdPrefix}e2e-debug-pane` `` とする
   - `navigate({ role: "sendrecv", channelId, signalingUrlCandidates: [env.signalingUrl], accessToken: env.accessToken, debug: true, debugType: "timeline" })` で DebugPane を有効化した状態で接続する
   - `connect` → `waitForConnection` で接続成功後、 1 test 内で 3 タブを `test.step()` でラップして順次検証する (3 タブ検証は同一 Sora 接続を共有してテスト全体の実行時間を短縮するため 1 test にまとめる)
     - `test.step("Timeline タブ")`: `selectDebugTab("timeline")` → `await expect.poll(() => devtools.getDebugTabEntryCount("timeline"), { timeout: 3000 }).toBeGreaterThanOrEqual(1)` (接続成功時に複数のタイムラインエントリが表示される。具体的な event 名は sora-js-sdk バージョン依存のため検証しない)
     - `test.step("Signaling タブ")`: `selectDebugTab("signaling")` → `expect.poll` で `getDebugTabEntryCount("signaling") >= 1` (シグナリングメッセージが少なくとも 1 件)
     - `test.step("Notify タブ")`: `selectDebugTab("notify")` → `expect.poll` で `getDebugTabEntryCount("notify") >= 1` (Sora が自身の `connection.created` 等の notify を返す環境であることが前提。既存の `tests/session-debug-messages.test.ts` には「notify は環境によっては出ないことがあるため必須にはしない」という記述があるため、Sora の notify 設定が有効な環境で実行する。具体的な event 名は SDK / Sora バージョン依存のため検証しない)

## 影響範囲

- 修正: `tests/pages/DevtoolsPage.ts` (本 issue 用メソッドの追加。既存の `DebugType` 型、 `ConnectionParams` の `debug?: boolean` / `debugType?: DebugType`、 `navigate` の URL 組み立ては変更しない)
- 修正: `src/components/ui/Toast.tsx` (`ToastProps` に `dataTestId?: string` を追加し、 Toast 本体の `<div>` に `data-testid={dataTestId}` を出力する。 `dataTestId` 未指定時は属性を出力しない)
- 修正: `src/components/AlertMessages.tsx` (`Alert` 関数の `<Toast>` に `` dataTestId={`alert-message-${props.type}`} `` を渡し、 `ToastHeader` 内 `<strong>` に `data-testid="alert-message-title"` を追加)
- 修正: `src/components/DebugPane/Message.tsx` (ルート要素に `data-testid="debug-pane-message"` を追加)
- 修正: `src/components/ui/Tabs.tsx` (`TabsProps` に `dataTestIdPrefix?: string` を追加し、 `<div role="tabpanel">` に `` data-testid={`${dataTestIdPrefix}-tabpanel-${eventKey}`} `` を出力する。 `dataTestIdPrefix` 未指定時は属性を出力しない)
- 修正: `src/components/DebugPane/index.tsx` (`<Tabs activeKey={...}>` に `dataTestIdPrefix="debug-pane"` を渡す)
- 新規追加: `tests/e2e-error-handling.test.ts` / `tests/e2e-reconnect.test.ts` / `tests/e2e-debug-pane.test.ts`
- `CHANGES.md` の `## develop` 配下の `### misc` サブセクション内で、種別順 (CHANGE → ADD → UPDATE → FIX) を守って #0038 が追加する `[ADD] Sora サーバーに依存しない Playwright UI テストを 5 系統追加する` の直後、 `[UPDATE] package を更新する` の前に `[ADD] Sora サーバーを必要とする e2e テスト (エラーハンドリング / 再接続 / デバッグペイン表示) を 3 系統追加する` と次行の `  - @voluntas` を追記する ( #0038 が先行マージされる前提。 `shiguredo-changelog` スキル参照)

## 完了条件

### 静的検証

- `tests/pages/DevtoolsPage.ts` の追加メソッドが上記 API 仕様に従って実装され、各メソッドに日本語コメントが付与されている
- 既存の `DebugType` 型、 `ConnectionParams` の `debug?: boolean` / `debugType?: DebugType`、 `navigate` の `debug` / `debugType` URL 組み立てを変更していない
- `src/components/ui/Toast.tsx` の `ToastProps` に `dataTestId?: string` が追加され、 `<div data-testid={dataTestId}>` が出力される (未指定時は属性を出力しない)
- `src/components/AlertMessages.tsx` の `Alert` 関数で `` <Toast dataTestId={`alert-message-${props.type}`}> `` が指定され、 `ToastHeader` 内 `<strong>` に `data-testid="alert-message-title"` が出力される
- `src/components/DebugPane/Message.tsx` のルート要素に `data-testid="debug-pane-message"` が出力される
- `src/components/ui/Tabs.tsx` の `TabsProps` に `dataTestIdPrefix?: string` が追加され、 `` <div role="tabpanel" data-testid={`${dataTestIdPrefix}-tabpanel-${eventKey}`}> `` が出力される (未指定時は属性を出力しない)
- `src/components/DebugPane/index.tsx` の `<Tabs>` に `dataTestIdPrefix="debug-pane"` が指定されている
- 新規追加コードで non-null assertion ( `!` ) や `as` キャストを使わない
- `tests/` 配下から `src/` 配下への import を行っていない
  - `grep -rE "from ['\"](@/|(\\.\\./)+src/)" tests/pages/ tests/e2e-*.test.ts` が 0 件
- `pnpm check` が通過すること
- `pnpm test` が通過すること (既存単体テストへの影響なし)

### 動的検証

- `.env.local` に `E2E_TEST_SORA_SIGNALING_URL` を設定した状態で `pnpm test:e2e` を実行したとき、本 issue で追加する 3 ファイルが全件通過すること
- `pnpm exec playwright test --list tests/e2e-error-handling.test.ts tests/e2e-reconnect.test.ts tests/e2e-debug-pane.test.ts` で 3 件 (3 ファイル × 各 1 test) のテストが列挙されること
- `.env.local` に `E2E_TEST_SORA_SIGNALING_URL` が未設定の状態で `pnpm test:e2e` を実行したとき、 #0063 の `requireSoraConnectionEnv()` により本 issue 追加分 3 ファイルが `E2E_TEST_SORA_SIGNALING_URL is not set` で即座に fail すること
- `pnpm exec playwright test --grep "noise-suppression|mp4-media-stream"` で `noise-suppression-lazy-load.test.ts` / `mp4-media-stream-lazy-load.test.ts` の通過状態が追加前後で変わらないこと (回帰確認)

## エッジケース

- 接続失敗テストで Toast が autohide で消滅した後に検証する場合: `waitForErrorAlert` の `state: "visible"` 待機後すぐに `getErrorAlertTitles` を呼ぶことで autohide 完了前にスナップショットを取る。 3000 ms の待機後さらに `allTextContents` が空配列を返した場合は autohide で消えた可能性があるため、テスト側で「Toast が表示されてから autohide まで」のウィンドウ内に検証を完了させる必要がある
- 再接続テストで Sora 側のセッション破棄が遅延する環境: `disconnect` 後の `#local-video-connection-id` 消滅待ち (timeout 3000 ms) で吸収する。 3000 ms で消滅しない環境は別の問題があるためテストとして失敗扱いとする
- DebugPane の Notify タブで notify が届かない環境: 既存の `tests/session-debug-messages.test.ts` には「notify は環境によっては出ないことがあるため必須にはしない」という記述があるため、本 issue の Notify タブ検証は Sora の notify 設定が有効な環境を前提とする。 CI の Sora で notify が届かない場合は `expect.poll` の timeout 3000 ms で失敗するため、Sora の設定を確認する。やむを得ずスキップが必要な場合は別 issue で扱う
- Connect ボタンの enabled 復帰は `signals.setSoraConnectionStatus("disconnected")` が `connectSora` の catch ブロック内で cleanup の await の後に設定されるため、即値ではなく `expect.poll` で待つ

## 依存

- #0037 (Page Object と env helper の導入) は closed 済み
- #0063 (未設定時の即座 fail / `requireSoraConnectionEnv`) は closed 済み
- #0038 (Page Object 拡張 / UI テスト) は open。 `tests/pages/DevtoolsPage.ts` を本 issue と別メソッドで拡張する。編集競合を避けるため 0038 → 0039 の順で進める
- `@playwright/test` のバージョンは `package.json` を正とする (執筆時点で `1.65.1`)
