# 0038 Sora サーバーに依存しない UI テストを追加する

- Priority: Medium
- Created: 2026-06-08
- Completed: {YYYY-MM-DD}
- Model: DeepSeek V4 Pro
- Branch: feature/add-sora-independent-ui-tests
- Polished: 2026-12-17
- Deps-Closed: 0037, 0063

## 目的

Sora サーバーに依存せず Playwright だけで完結するブラウザ UI テストを追加し、URL パラメータ → フォーム値の反映、ロール切り替えによる UI の表示/非表示、Collapse セクションの開閉と太字状態、Copy URL ボタン、Media type ラジオ切り替えのリグレッションを防止する。

## 優先度根拠

`tests/` 配下には Sora 接続を必要とする e2e と Sora 不要のテストが混在しているが、URL パラメータ → フォーム値の反映、ロール切り替えによる UI の表示/非表示、Collapse セクションの開閉と太字状態、Copy URL ボタン、Media type ラジオ切り替えの 5 系統を Playwright で検証するテストはまだ存在しない。本 issue で追加するテストは Sora サーバー無しで実行できるため CI / 開発者ローカルどちらでも常に実行され、UI のリグレッション検出に有効。 #0037 は完了済みで、本 issue は #0037 が導入した `DevtoolsPage` を拡張する。優先度が Medium なのは、UI のリグレッション検出という独立した価値を持つ一方、他 issue のブロッカーではないため。

## 現状

- `tests/` 配下には Sora 接続を必要とする e2e ( `sendrecv` / `sendonly` / `recvonly` / `session-*` / `sessions-page` / `messaging-receiver-connection-list` 等) と、Sora 不要のテスト ( `noise-suppression-lazy-load` / `mp4-media-stream-lazy-load` / `routing` / `footer-layout` / `messaging-layout` / `preview-update-mediastream` / `fake-media-camera-audio-toggle` 等) が存在する
- ただし、URL パラメータ → フォーム値の反映、ロール切り替えによる UI の表示/非表示、Collapse セクションの開閉と太字状態、Copy URL ボタン、Media type ラジオ切り替えの 5 系統を Playwright で検証するテストはまだ存在しない
- URL パラメータがフォームに反映されるかは `src/utils.test.ts` / `src/app/app.test.ts` の Vitest 単体テストで `parseQueryString` の signal 値だけを検証している段階
- `src/components/Header/CopyUrlButton.ct.tsx` のコンポーネントテストは Copy URL ボタンのクリック後に LocationProvider の URL が address bar と一致することを検証している
- 関連コンポーネントの実配置 (issue 本文の引用元):
  - `src/components/Header/CopyUrlButton.tsx`
  - `src/components/ui/Collapse.tsx`
  - `src/components/DevtoolsPane/CollapseLink.tsx`
  - `src/components/DevtoolsPane/MediaTypeForm.tsx`
  - `src/components/DevtoolsPane/SelectForm.tsx`
  - `src/components/DevtoolsPane/AudioForm.tsx` / `VideoForm.tsx`
  - `src/components/DevtoolsPane/AudioBitRateForm.tsx` / `VideoBitRateForm.tsx` (これらは `<select>` ではなく `<FormInput type="text"> + <Dropdown>` 構成)
  - `src/components/DevtoolsPane/index.tsx`
  - `src/components/Video/RemoteVideos.tsx` (`RemoteVideos` のルート要素は他の `row` クラス要素と区別できる属性を持たないため、本 issue で `data-testid="remote-videos"` を追加する)

## 設計方針

### スコープ

本 issue は以下のみを対象とする。

- `tests/pages/DevtoolsPage.ts` への UI テスト用メソッドの追加 ( #0037 で導入済みの Page Object を拡張する)
- `tests/ui-url-params.test.ts` / `tests/ui-role-visibility.test.ts` / `tests/ui-collapse.test.ts` / `tests/ui-copy-url.test.ts` / `tests/ui-media-type.test.ts` の新規作成
- `src/components/Header/CopyUrlButton.tsx` の `<button>` に `data-testid="copy-url-button"` を追加 (Header 配下に複数の `<button>` (NavbarToggle / SignalingUrl ボタン / DebugButton / DownloadReportButton / SessionsButton 等) が存在し一意特定が必要なため)
- `src/components/ui/Collapse.tsx` への `dataTestId?: string` props と `data-open` 属性の追加 (`<div data-testid={dataTestId} data-open={String(isOpen)}>` として透過する。`data-open` を追加することで Tailwind class (`opacity-100` / `opacity-0`) への直接依存をやめ、属性ベースで開閉判定する)
- `src/components/DevtoolsPane/CollapseLink.tsx` への `data-enabled` 属性の追加 (`<button data-enabled={String(enabled)}>` として透過する。`font-bold` クラス文字列への直接依存をやめ、属性ベースで太字判定する)
- `src/components/DevtoolsPane/index.tsx` の 3 箇所の `<Collapse>` 呼び出しに `dataTestId` を追加 ( `collapse-signaling-options` / `collapse-advanced-signaling-options` / `collapse-media-options` )
- `src/components/Video/RemoteVideos.tsx` のルート `<div>` に `data-testid="remote-videos"` を追加 (`RemoteVideos` は `remoteClients` が空のとき高さ 0 の `<div className="row my-2">` になり、他の `row` クラス要素とも区別できないため、`toBeVisible` ではなく DOM の有無を `toHaveCount` で判定できるようにするための一意な識別子)
- `src/components/Header/CopyUrlButton.ct.tsx` へのテスト追加 (Copy URL ボタンのテキスト遷移はコンポーネント単体で検証できるため)

上記の `src/` 配下の変更とテストファイル新規追加はすべて同一ブランチ・同一コミットでまとめる ( `shiguredo-git` 規約参照)。 production コードへの変更はテスト容易化のための属性付与のみで、振る舞いを変更しない。

以下はスコープ外とする。

- Sora サーバー接続を伴うテスト ( #0039 で扱う)
- 既存の Sora 接続を必要とするテスト ( `tests/sendrecv.test.ts` / `tests/sendonly.test.ts` / `tests/recvonly.test.ts` / `tests/session-*.test.ts` / `tests/sessions-page.test.ts` / `tests/messaging-receiver-connection-list.test.ts` 等) の変更
- `tests/noise-suppression-lazy-load.test.ts` / `tests/mp4-media-stream-lazy-load.test.ts` 及びその他の既存 Sora 不要テストの変更
- `playwright.config.ts` の変更
- `src/components/` 配下の本 issue で挙げた属性付与と `CopyUrlButton.ct.tsx` へのテスト追加以外の変更
- 環境変数 ( `E2E_TEST_SORA_SIGNALING_URL` 等) への依存 ( #0037 で導入済みの `getSoraConnectionEnv()` / #0063 で導入済みの `requireSoraConnectionEnv()` helper も使用しない)

### 禁止ルール

- `tests/` 配下から `@/` パスエイリアスや相対パスでの `src/` 参照を行わない ( #0037 と同じ規約)
- テスト名は半角コロン区切りとし、前半に ASCII のカテゴリ識別子 ( `ui-url-params` 等)、後半に日本語可の説明を置く (例: `"ui-url-params: role=sendonly で role セレクトが sendonly になる"` / `"ui-role-visibility: recvonly で codec forms が非表示"` )。`pnpm exec playwright test --grep ui-url-params` でファイル別実行できるようにする
- 各テストファイルでは `import { test, expect } from "@playwright/test"` を実値 import する ( `tsconfig.json` の `types: ["vite-plus/test/globals"]` によるグローバル `test` 解決との衝突を避けるため。 #0037 と同じ方針)

### `tests/pages/DevtoolsPage.ts` への追加 API 仕様

本 issue で `Locator` 型を新規に使用するため、ファイル先頭の import 文を以下に拡張する。

```typescript
import type { Locator, Page } from "@playwright/test";
```

追加する型・メソッドは以下のとおり。

```typescript
// e2e テストで指定可能な音声コーデック
// `src/constants.ts` の `AUDIO_CODEC_TYPES` から空文字を除いた値を採用する ( #0037 の `VideoCodecType` と同じ方針)
// 空文字 (= 未指定扱い) を URL に乗せたい場合は `audioCodecType: undefined` を使う
export type AudioCodecType = "OPUS";

// Media type ラジオの値 ( `MediaTypeForm.tsx` の `FormRadio.label` と一致)
export type MediaTypeValue = "getUserMedia" | "getDisplayMedia" | "fakeMedia" | "mp4Media";

// Sora 接続を伴わない UI テスト用の URL パラメータ
// `signalingUrlCandidates` / `metadata` / `accessToken` は含めない (Sora 接続を要求しないため)
// `parseQueryString` が受け付けないキー ( `multistream` 等) は意図的に含めない
// boolean 系パラメータは URL 上の表現に合わせて `"true"` / `"false"` 文字列リテラル型を採用する (Page Object 内で URL を組み立てる時点での型)
export type UiNavigateParams = {
  role?: Role;
  videoCodecType?: VideoCodecType;
  audioCodecType?: AudioCodecType;
  simulcast?: "true" | "false";
  spotlight?: "true" | "false";
  audio?: "true" | "false";
  video?: "true" | "false";
  mediaType?: MediaTypeValue;
  forceStereoOutput?: "true" | "false";
  bundleId?: string;
  reconnect?: "true" | "false";
};

// Collapse セクション名 ( `CollapseLink` button のテキストおよび `dataTestId` の suffix と対応)
export type CollapseSection = "Signaling options" | "Advanced signaling options" | "Media options";

export class DevtoolsPage {
  // 既存 (#0037): navigate / connect / disconnect / waitForConnection / getConnectionId

  // Sora 接続を伴わない navigate (URL パラメータのみ組み立てる)
  // 値が undefined のキーは URL に含めない。`params` が undefined または全キーが undefined の場合はクエリ無しの URL に遷移する
  async navigateForUi(params?: UiNavigateParams): Promise<void>;

  // Collapse セクションを名前指定で開閉する
  // 内部で `page.getByRole("button", { name, exact: true }).click()` を呼ぶ
  // `exact: true` 必須 ( `"Signaling options"` と `"Advanced signaling options"` の部分一致衝突を避ける)
  // クリック後の `data-open` 属性の反映待ちは呼び出し側の `expect.poll` に任せる (CSS の transition は `data-open` の値に影響しない)
  async toggleCollapse(section: CollapseSection): Promise<void>;

  // Collapse セクションが開いているか (`<div data-open="true|false">`) を即値で返す
  // section 名から dataTestId を組み立て (例: `"Signaling options"` → `"collapse-signaling-options"`)
  // 内部で `page.getByTestId(testId).getAttribute("data-open")` を読み `"true"` と等しいかを返す
  // 遷移中の中間状態を避けるため、テスト側は `await expect.poll(() => devtools.isCollapseOpen(section), { timeout: 1000 }).toBe(true)` のように polling して使う
  async isCollapseOpen(section: CollapseSection): Promise<boolean>;

  // Collapse セクションのリンクが太字 (`enabledOptions` が true) かを即値で返す
  // 内部で `page.getByRole("button", { name, exact: true }).getAttribute("data-enabled")` を読み `"true"` と等しいかを返す
  // boolean を即値で返すため、テスト側は `await expect.poll(() => devtools.isCollapseEnabled(section), { timeout: 1000 }).toBe(true)` のように polling して使う
  async isCollapseEnabled(section: CollapseSection): Promise<boolean>;

  // Copy URL ボタンをクリックする (内部で `page.getByTestId("copy-url-button").click()` を呼ぶ)
  async clickCopyUrl(): Promise<void>;

  // Copy URL ボタンの現在のテキストを即値で取得する ( `"Copy URL"` / `"Copied"` のいずれか)
  // 内部で `page.getByTestId("copy-url-button").innerText()` を呼ぶ
  async getCopyUrlButtonText(): Promise<string>;

  // Copy URL ボタンの Locator を取得する (テスト側で `await expect(locator).toHaveText(...)` の自動 retry に使う)
  copyUrlButtonLocator(): Locator;

  // clipboard 内容を即値で取得する
  // 事前に `test.beforeEach` で `context.grantPermissions(["clipboard-read", "clipboard-write"])` が必要
  // 内部で `page.evaluate(() => navigator.clipboard.readText())` を呼ぶ。grant 失敗で reject した場合は例外を呼び出し側に伝播する
  async readClipboardText(): Promise<string>;

  // mediaType ラジオを切り替える
  // 内部で `page.locator(`#${value}`).check()` を呼ぶ ( `MediaTypeForm.tsx` の `FormRadio id={label}` から `<input id="getUserMedia">` 等が出力される実装に依存)
  // `mp4Media` は `mountClient && isMp4MediaStreamSupported()` で動的に表示制御される (詳細はテスト 5 を参照)
  async selectMediaType(value: MediaTypeValue): Promise<void>;

  // mediaType ラジオが表示されているかを即値で返す
  // 内部で `page.locator(`#${value}`).isVisible()` を呼ぶ
  // 主に `mp4Media` ラジオの表示制御判定に使う
  async isMediaTypeRadioVisible(value: MediaTypeValue): Promise<boolean>;
}
```

設計上の注意:

- `audio` / `video` の `<input>` には `id="audio"` / `id="video"` が出力される (`AudioForm.tsx` の `<TooltipFormCheck kind="audio">` 内の `<FormSwitch id={kind}>` (`TooltipFormCheck.tsx`) から `id="audio"`、`VideoForm.tsx` も同様に `id="video"`)。`FormGroup` の `controlId` props は `data-control-id` 属性として出力されるだけで `<input>` の `id` には伝播しないため、テストでは `controlId` ではなく `kind` 由来の `id` セレクタを使う。
- `<input id="getUserMedia">` 等の DOM `id` は `MediaTypeForm.tsx` の実装で固定されており、本 issue のセレクタ戦略はこれに依存する。将来 `MediaTypeForm` 内で `id` 命名規則を変更する場合は本テストの `selectMediaType` セレクタも同時更新する必要がある (本 issue では追加の `data-testid` を入れない判断)。
- `Collapse.tsx` の props 型は以下に拡張する (`dataTestId` を追加し、`<div data-testid={dataTestId} data-open={String(isOpen)} ...>` として透過する):
  ```typescript
  interface CollapseProps {
    in: boolean;
    className?: string;
    dataTestId?: string;
    children: ComponentChildren;
  }
  ```
- `CollapseLink.tsx` には `data-enabled={String(enabled)}` 属性を出力する (Tailwind の `font-bold` クラスを残しつつ属性で判定可能にする)。クラス自体は維持して見た目の太字を保つ。
- `setInitialParameter` (`src/app/actions.ts`) は URL パラメータを signal に反映する非同期処理を含むため、`navigateForUi` 直後の DOM 検証は Playwright の `expect(locator).toBeVisible()` などの auto-retry に任せる。Page Object 側で明示的な完了待ちは追加しない。
- 追加メソッドのセレクタ文字列は、既存の `DevtoolsPage` と同じくクラス内の `private static readonly` に集約する
- 各メソッドに日本語コメントを付ける。エラーメッセージは英語・末尾ピリオドなし・期待値と実値を含める。

### 追加するテスト

1. `tests/ui-url-params.test.ts` (URL パラメータ → フォーム値の反映): **7 test**
   - 各 `test()` で `navigateForUi` 後に対応するセレクタの値を `await expect(locator).toHaveValue(...)` や `await expect(locator).toBeChecked()` で検証する (Locator ベース auto-retry を使う)
   - テスト名は半角コロン区切りとし、前半に ASCII のカテゴリ識別子 `ui-url-params` を置き、後半に日本語の説明を置く (例: `"ui-url-params: role=sendonly で role セレクトが sendonly になる"`)
   - 検証ケース:
     - `role=sendonly` → `select[name="role"]` の値が `sendonly`
     - `videoCodecType=AV1` → `select[name="videoCodecType"]` の値が `AV1` ( `SelectForm` の `<FormSelect name={kind}>` から `name="videoCodecType"` の `<select>` が出力される)
     - `simulcast=true` → `select[name="simulcast"]` の値が `true`
     - `spotlight=true` → `select[name="spotlight"]` の値が `true`
     - `audio=false` → `<input id="audio">` の `checked` が false
     - `video=false` → `<input id="video">` の `checked` が false
     - `mediaType=fakeMedia` → `<input id="fakeMedia">` の `checked` が true ( `fakeMedia` ラジオは `mountClient` に依存せず常時描画されるため安定したケースとして選択)
   - `parseSpecifiedStringParameter` が空文字を valid として扱うキー ( `audioCodecType=""` 等) は本 issue では検証しない (空文字は signal 初期値と同じため、URL パラメータが実際にセットされたか expect で判定できないため)
2. `tests/ui-role-visibility.test.ts` (ロール切り替えによる UI 表示/非表示): **10 test**
   - 各 UI 要素の表示条件を実装 (`src/components/DevtoolsPane/index.tsx` と各フォームコンポーネント) に揃え、role を URL パラメータで指定して該当要素の表示/非表示を検証する。`setInitialParameter` の非同期反映を待つため、Locator の auto-retry (`toBeVisible` / `toBeHidden` / `toHaveCount`) を使う
   - テスト名は半角コロン区切りとし、前半に ASCII のカテゴリ識別子 `ui-role-visibility` を置き、後半に日本語の説明を置く (例: `"ui-role-visibility: recvonly で codec forms が非表示"`)
   - 検証する 10 test の内訳:
     1. `"ui-role-visibility: recvonly で codec forms が非表示"`: `navigateForUi({ role: "recvonly" })` で遷移し、`select[name="audioCodecType"]` と `select[name="videoCodecType"]` が非表示
     2. `"ui-role-visibility: recvonly で media type と media options が非表示"`: `navigateForUi({ role: "recvonly" })` で遷移し、`#getUserMedia` ラジオと `getByRole("button", { name: "Media options", exact: true })` が非表示
     3. `"ui-role-visibility: recvonly で request media と dispose media が非表示"`: `navigateForUi({ role: "recvonly" })` で遷移し、`getByRole("button", { name: "request media" })` と `getByRole("button", { name: "dispose media" })` が非表示
     4. `"ui-role-visibility: recvonly で device forms が非表示"`: `navigateForUi({ role: "recvonly" })` で遷移し、`#micDevice` / `#cameraDevice` / `#audioTrack` / `#videoTrack` が非表示
     5. `"ui-role-visibility: sendonly で audio output form が非表示"`: `navigateForUi({ role: "sendonly" })` で遷移し、`select[name="audioOutput"]` が非表示
     6. `"ui-role-visibility: sendonly で force stereo output form が非表示 (sendrecv では表示)"`: `navigateForUi({ role: "sendonly" })` で遷移し、`toggleCollapse("Advanced signaling options")` で折りたたみを開いた後に `#forceStereoOutput` が非表示であることを確認する。同じ test 内で `navigateForUi({ role: "sendrecv" })` に遷移して折りたたみを開き、`#forceStereoOutput` が表示されることも確認する (`ForceStereoOutputForm` は `RowAdvancedSignalingOptions` の折りたたみ内にあり、折りたたんだままだと `sendrecv` でも `toBeVisible` が false になるため)
     7. `"ui-role-visibility: sendonly で remote videos が非表示 (recvonly / sendrecv では存在)"`: `navigateForUi({ role: "sendonly" })` で遷移し、`getByTestId("remote-videos")` が 0 件 (`toHaveCount(0)`) であることを確認する。同じ test 内で `navigateForUi({ role: "recvonly" })` と `navigateForUi({ role: "sendrecv" })` に遷移し、`getByTestId("remote-videos")` が 1 件 (`toHaveCount(1)`) になることも確認する (`RemoteVideos` は `remoteClients` が空のとき高さ 0 の `<div className="row my-2">` になるため、`toBeVisible` ではなく DOM の有無を `toHaveCount` で判定する)
     8. `"ui-role-visibility: recvonly で audio input と video input form が非表示"`: `navigateForUi({ role: "recvonly" })` で遷移し、`select[name="audioInput"]` と `select[name="videoInput"]` が非表示
     9. `"ui-role-visibility: sendonly で simulcast options が非表示"`: `navigateForUi({ role: "sendonly", simulcast: "true" })` で遷移し、`select[name="simulcastRequestRid"]` と `select[name="simulcastRid"]` が非表示
     10. `"ui-role-visibility: sendrecv で simulcast options が表示"`: `navigateForUi({ role: "sendrecv", simulcast: "true" })` で遷移し、`select[name="simulcastRequestRid"]` と `select[name="simulcastRid"]` が表示
   - 対応表 (表示条件の実装箇所):

     | テスト対象 UI 要素                                                         | 表示条件 (実装箇所のシンボル)                                                                        |
     | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
     | `audioCodecType` / `videoCodecType` の `<select>`                          | `RowGetUserMediaConstraints` の `showCodecForms` (`role !== "recvonly"`)                             |
     | `#getUserMedia` ラジオと `Media options` の `CollapseLink`                 | `DevtoolsPane` の `role.value !== "recvonly"` 判定                                                   |
     | `RequestMediaButton` / `DisposeMediaButton`                                | `RowDevices` の `role.value !== "recvonly"` 判定                                                     |
     | `MicDeviceForm` / `CameraDeviceForm` / `AudioTrackForm` / `VideoTrackForm` | `RowMediaDevices` の `role.value !== "recvonly"` 判定                                                |
     | `AudioOutputForm`                                                          | `RowDevices` の `role.value !== "sendonly"` 判定                                                     |
     | `ForceStereoOutputForm`                                                    | `RowAdvancedSignalingOptions` の `showReceiverParams` (`role !== "sendonly"`) と `Collapse` 内の描画 |
     | `RemoteVideos`                                                             | `DevtoolsPane` の `role.value === "recvonly" \|\| role.value === "sendrecv"` 判定                    |
     | `AudioInputForm` / `VideoInputForm`                                        | `RowDevices` の `role.value !== "recvonly" && mediaType.value === "getUserMedia"` 判定               |
     | `RowSimulcastOptions`                                                      | `RowSimulcastOptions` の `simulcast.value !== "true" \|\| role.value === "sendonly"` 判定            |

   - `AudioBitRateForm` / `VideoBitRateForm` は `<select>` ではなく `<FormInput type="text"> + <Dropdown>` 構成のため、`<select name="audioCodecType">` / `<select name="videoCodecType">` のみを対象とする
   - `AudioForm` / `VideoForm` 自体は role に関係なく常時表示される (`RowGetUserMediaConstraints` は常時描画され、内部の `<AudioForm />` / `<VideoForm />` は `showCodecForms` 判定の外側にある) ため非表示テストの対象外
   - `RowSpotlightOptions` は `spotlight === "true"` 単独条件で role に依存しないため本テスト対象外
3. `tests/ui-collapse.test.ts` (Collapse セクションの開閉と enabled 状態): **7 test**
   - 本テストは role をデフォルトの `sendrecv` で実行する ( `role === "recvonly"` のときは `DevtoolsPane` の `role.value !== "recvonly"` 判定により `<RowMediaOptions />` 自体が描画されないため)
   - テスト名は半角コロン区切りとし、前半に ASCII のカテゴリ識別子 `ui-collapse` を置き、後半に日本語の説明を置く (例: `"ui-collapse: Signaling options が初期状態で閉じている"`)
   - 3 セクション (Signaling options / Advanced signaling options / Media options) ごとに 2 test ずつで **6 test**
     - 初期折りたたみの test: `navigateForUi()` 後に `expect.poll(() => devtools.isCollapseOpen(section), { timeout: 1000 }).toBe(false)` で `data-open="false"` を確認する
     - 開閉トグルの test: `toggleCollapse(section)` で開き `expect.poll(() => devtools.isCollapseOpen(section), { timeout: 1000 }).toBe(true)` を確認し、再度 `toggleCollapse(section)` で閉じて `expect.poll(...).toBe(false)` を確認する
   - **1 test**: URL パラメータでオプションを有効化した状態で `isCollapseEnabled("Signaling options")` が true になることを検証する。例: `navigateForUi({ bundleId: "foo" })` で遷移すると Signaling options の太字フラグが true になる (内部実装としては `activateEnabledFlags()` が `signals.bundleId.value !== ""` を判定して `signals.setEnabledBundleId(true)` を呼ぶ流れだが、本テストでは外部観測可能な `data-enabled="true"` 属性のみを検証する)。`isCollapseEnabled` は即値で boolean を返すため `expect.poll` で待つ
   - `enabledOptions` は CollapseLink の太字フラグのみを制御し、折りたたみ状態 (`collapsed`) には影響しない (`CollapseLink` の `fontWeight` と `arrowRotation` は独立している)
4. `tests/ui-copy-url.test.ts` (Copy URL ボタン): **1 test**
   - Copy URL ボタンのテキスト遷移 (初期テキスト / クリック後 `"Copied"` / 2000 ms 後の `"Copy URL"` への復帰) はコンポーネント単体で検証できるため `src/components/Header/CopyUrlButton.ct.tsx` に 3 test を追加する ( `shiguredo-typescript` の「コンポーネント単体で検証できるものを E2E テストで書かないこと」に従う)
     - 初期状態でボタンのテキストが `"Copy URL"` であること
     - ボタンクリック後にテキストが `"Copied"` に切り替わること (チェックマーク SVG が併記される)
     - 2000 ms 後にテキストが `"Copy URL"` に戻ること。クリック直後に `"Copy URL"` を待つと初期テキストのまま通過してしまうため、まず `"Copied"` になるのを待ってから `vi.waitFor(..., { timeout: 3000 })` で `"Copy URL"` に戻るのを待つ
   - `tests/ui-copy-url.test.ts` はクリップボードへのコピーと URL パラメータの内容に絞る
   - 本テストファイルのみ `test.beforeEach` で `{ context }` fixture を受け取り `await context.grantPermissions(["clipboard-read", "clipboard-write"])` を呼ぶ (Playwright の fixture lifecycle により同じ `test()` 内の `{ page }` に grant が適用される)。`navigateForUi` は各 `test()` 内で呼ぶ
   - `DevtoolsPage` インスタンスは `test()` 内で `const devtools = new DevtoolsPage(page)` で生成する ( `test.beforeEach` 内では生成しない。fixture と Page Object 生成を分離して各テストの初期化を明示する)。他 4 テストファイルも同方針
   - テスト名は半角コロン区切りとし、前半に ASCII のカテゴリ識別子 `ui-copy-url` を置き、後半に日本語の説明を置く (例: `"ui-copy-url: クリップボードにコピーされた URL に role と mediaType が含まれる"`)
   - 検証内容:
     - `navigateForUi({ role: "sendonly", mediaType: "fakeMedia" })` で遷移する
     - `setInitialParameter` 内の `await getDevices()` 等の非同期処理が完了する前に signal が読まれて初期値の URL がクリップボードに乗るのを避けるため、`clickCopyUrl()` 前に `await expect(page.locator('select[name="role"]')).toHaveValue("sendonly")` で signal 反映の完了を待つ
     - `clickCopyUrl()` を呼び、`await expect(devtools.copyUrlButtonLocator()).toHaveText("Copied")` でクリップボードへのコピー完了を待つ ( `CopyUrlButton` の `onClick` は `copyURL()` の成功後にのみ `copied.value = true` にするため、`"Copied"` への切り替わりがコピー完了の同期になる)
     - `readClipboardText()` の戻り値が空でないこと、`URLSearchParams` でパースした結果に `role=sendonly` と `mediaType=fakeMedia` の両方が含まれることを検証する ( `copyURL` (`src/app/actions.ts`) の省略ルールにより初期値と一致するパラメータは URL に含めない)
5. `tests/ui-media-type.test.ts` (Media type 切り替え): **4 test**
   - 本テストは role をデフォルトの `sendrecv` で実行する ( `role === "recvonly"` のときは `RowMediaType` 自体が描画されないため Media type ラジオは存在しない)
   - `navigateForUi({})` 直後は `setInitialParameter` の非同期処理中で `isFormDisabled` が true のことがあるため、`selectMediaType` の `check()` が要素の enabled 化を auto-wait する。テスト側で明示的な待機は追加しない
   - テスト名は半角コロン区切りとし、前半に ASCII のカテゴリ識別子 `ui-media-type` を置き、後半に日本語の説明を置く (例: `"ui-media-type: getUserMedia を選択すると checked になる"`)
   - 4 test の内訳: 4 種類のラジオボタン (`getUserMedia` / `getDisplayMedia` / `fakeMedia` / `mp4Media`) ごとに 1 test を立て、各 test で対象ラジオを `selectMediaType` で選択 → そのラジオの `checked` が true、他 3 ラジオの `checked` が false (排他切り替えの確認)
   - `mp4Media` ラジオは `MediaTypeForm` の `useEffect` で `mountClient.value = true` になってから描画される。`playwright.config.ts` の `projects` は `chromium` のみが対象であり、Chromium headless では `isMp4MediaStreamSupported()` が true を返す (既存の `tests/mp4-media-stream-lazy-load.test.ts` で `#mp4Media` を `check()` できている実績で確認済み)
   - エッジケース: `isMp4MediaStreamSupported()` が将来 false を返す Chromium バージョンになった場合は `selectMediaType("mp4Media")` の test を `test.skip` で除外する想定 (現状は skip しない)

## 影響範囲

- 修正: `tests/pages/DevtoolsPage.ts` (UI テスト用メソッドの追加。 #0037 のクラスを拡張する。冒頭 import を `import type { Locator, Page } from "@playwright/test"` に拡張する)
- 修正: `src/components/Header/CopyUrlButton.tsx` ( `<button>` に `data-testid="copy-url-button"` を追加)
- 修正: `src/components/ui/Collapse.tsx` ( `CollapseProps` に `dataTestId?: string` を追加し、`<div data-testid={dataTestId} data-open={String(isOpen)} ...>` として透過する)
- 修正: `src/components/DevtoolsPane/CollapseLink.tsx` ( `<button data-enabled={String(enabled)}>` 属性を追加。`font-bold` クラスも維持して見た目を保つ)
- 修正: `src/components/DevtoolsPane/index.tsx` (3 箇所の `<Collapse>` に `dataTestId="collapse-signaling-options"` / `dataTestId="collapse-advanced-signaling-options"` / `dataTestId="collapse-media-options"` を追加)
- 修正: `src/components/Video/RemoteVideos.tsx` (ルートの `<div className="row my-2">` に `data-testid="remote-videos"` を追加)
- 修正: `src/components/Header/CopyUrlButton.ct.tsx` (テキスト遷移の 3 test を追加)
- 新規追加: `tests/ui-url-params.test.ts` / `tests/ui-role-visibility.test.ts` / `tests/ui-collapse.test.ts` / `tests/ui-copy-url.test.ts` / `tests/ui-media-type.test.ts`
- `CHANGES.md` の `## develop` 配下の `### misc` サブセクション内で、種別順 (CHANGE → ADD → UPDATE → FIX) を守って `[ADD]` 群の末尾 (現行の `[ADD] e2e テストで E2E_TEST_SORA_SIGNALING_URL 未設定時に即座に失敗させる requireSoraConnectionEnv を追加する` の直後、`[UPDATE] package を更新する` の前) に `[ADD] Sora サーバーに依存しない Playwright UI テストを 5 系統追加する` と次行の `  - @voluntas` を追記する (`shiguredo-changelog` スキル参照)

## 完了条件

### 静的検証

- `tests/pages/DevtoolsPage.ts` の追加メソッドが上記 API 仕様に従って実装され、各メソッドに日本語コメントが付与されている
- `tests/pages/DevtoolsPage.ts` の冒頭 import が `import type { Locator, Page } from "@playwright/test"` に拡張され、追加メソッドのセレクタ文字列がクラス内の `private static readonly` に集約されている
- `src/components/ui/Collapse.tsx` の `CollapseProps` に `dataTestId?: string` が追加され、`<div>` に `data-testid` と `data-open` 属性が出力される
- `src/components/DevtoolsPane/CollapseLink.tsx` の `<button>` に `data-enabled` 属性が出力される
- `src/components/Header/CopyUrlButton.tsx` の `<button>` に `data-testid="copy-url-button"` が出力される
- `src/components/DevtoolsPane/index.tsx` の 3 箇所の `<Collapse>` 呼び出しに `dataTestId` が指定されている
- `src/components/Video/RemoteVideos.tsx` のルート `<div>` に `data-testid="remote-videos"` が出力される
- `src/components/Header/CopyUrlButton.ct.tsx` にテキスト遷移の 3 test (初期テキスト / クリック後 `"Copied"` / 2000 ms 後の `"Copy URL"` への復帰) が追加されている
- 新規追加コードで non-null assertion ( `!` ) や `as` キャストを使わない
- `tests/` 配下から `src/` 配下への import を行っていない
  - `grep -rE "from ['\"](@/|(\.\./)+src/)" tests/pages/ tests/ui-*.test.ts` が 0 件
- `pnpm check` が通過すること
- `pnpm test` が通過すること (既存単体テストへの影響なし)
- `pnpm test:ct` が通過すること (`CopyUrlButton.ct.tsx` の追加 test を含む)

### 動的検証

- `pnpm exec playwright test tests/ui-*.test.ts` で本 issue で追加する 5 ファイルが全件通過すること (Sora 接続を要求しないため `.env.local` の有無に依存しない)
- `pnpm exec playwright test --list tests/ui-*.test.ts` で **29 件** のテストが列挙されること (内訳: ui-url-params 7 + ui-role-visibility 10 + ui-collapse 7 + ui-copy-url 1 + ui-media-type 4)
- 本 issue が触らない既存の Sora 非依存テスト (`tests/noise-suppression-lazy-load.test.ts` / `tests/mp4-media-stream-lazy-load.test.ts` 等) の通過状態が追加前後で変わらないこと (回帰確認)
- `.env.local` に `E2E_TEST_SORA_SIGNALING_URL` を設定した状態で `pnpm test:e2e` を実行したとき、既存の Sora 依存テストと本 issue 追加 5 系統が全件通過すること
- `.env.local` 未設定状態で `pnpm test:e2e` を実行すると、`requireSoraConnectionEnv()` を呼ぶ既存の Sora 依存テストは `E2E_TEST_SORA_SIGNALING_URL is not set` で即座に失敗するが、本 issue の `ui-*.test.ts` は green になる。よって本 issue の動的検証は `tests/ui-*.test.ts` をファイル指定して実行する

## 依存

- #0037 (Page Object と env helper の導入) は closed 済み。`tests/pages/DevtoolsPage.ts` と `tests/helpers/env.ts` が導入済みであり、本 issue は `DevtoolsPage` を拡張する
- #0063 (未設定時の即座 fail / `requireSoraConnectionEnv`) は closed 済み。本 issue のテストは env 不要のため `requireSoraConnectionEnv()` は使用しない
- #0039 とは `DevtoolsPage` の別メソッドを追加するため衝突しないが、編集競合を避けるため 0038 → 0039 の順で進める
- `@playwright/test` のバージョンは `package.json` を正とする (執筆時点で 1.65.1)
