# 0061-add-replace-video-track-verification-ui

- Priority: Medium
- Created: 2026-06-11
- Completed: {YYYY-MM-DD}
- Model: Opus 4.7
- Branch: feature/add-replace-video-track-verification-ui
- Polished: 2026-12-18
- Reporter: @voluntas

## 目的

shiguredo/sora-js-sdk リポジトリの pending issue `issues/pending/0013-bug-fix-replace-track-loses-simulcast-encodings.md` ( 別リポジトリ) で議論されている「`replaceVideoTrack` 後に simulcast の encodings ( rid / active 等) が保持されるか」という仮説を、実利用者が手元のブラウザで簡単に検証できる UI を sora-devtools に追加する。

sora-js-sdk の pending issue では、 仕様準拠ブラウザでは encodings が保持されると想定されているが、 非準拠実装の有無は再現未確定で本番観測ログ・ユーザ報告も無い。 sora-devtools は実利用者が広いブラウザ・OS マトリクスで手動検証できるため、 本仮説の再現報告を上げられる導線を作る。

### 既存実装との関係

`src/app/actions.ts` の `setCameraDeviceAction` 内で既に `soraValue.replaceVideoTrack(localMediaStreamValue, mediaStream.getVideoTracks()[0])` が呼ばれており、 ユーザーがカメラデバイスを切り替えると `replaceVideoTrack` が実行される経路は存在する。 ただし以下の理由で「専用の検証 UI」が別途必要:

- 既存経路 (`setCameraDeviceAction`) はカメラ切替を主目的としており、 encodings 比較表示・連続実行・統計収集の UI を持たない
- 副作用 ( `setCameraDevice` signal 更新、 `setFakeContentsAudio` 等) が多く、 検証ノイズが大きい
- 連続 replace ループや時系列統計を取る仕組みが無い
- 検証結果の構造化されたコピー機能が無い

本 issue は「`replaceVideoTrack` 実行 + 前後比較表示のみ」を Phase 1 として実装し、 連続ループ・時系列統計・クリップボードコピーは Phase 2 以降に分離する (詳細は下記「スコープと Phase 分割」を参照)。

## 優先度根拠

Medium。

- sora-js-sdk pending 0013 が pending 化されているため、 本 UI が無いと再現報告が上がらず該当 issue が永久 pending になる
- 一方で本番運用上の障害は未確認のため High ではない
- devtools の他機能と独立に追加できる検証ツールで、技術的リスクも低い

## 現状

sora-devtools の現状 UI には:

- simulcast 接続パラメータ ( `simulcast` / `simulcastRid` / `simulcastRequestRid` ) を設定する Form は揃っている ( `src/components/DevtoolsPane/` 配下、 `src/app/signals.ts` で `setSimulcast` / `setSimulcastRid` / `setSimulcastRequestRid` を export)
- 接続中の Stats / SignalingMessages 表示は DebugPane にある ( `src/components/DebugPane/Stats.tsx` 等)
- カメラ切替経由の `replaceVideoTrack` は `src/app/actions.ts` の `setCameraDeviceAction` で実行されるが、 専用検証 UI ( replace 前後 encodings 比較表示・連続実行ボタン等) は存在しない
- `Sora.connection` が返す接続インスタンスの `replaceVideoTrack` は、 既存の `setCameraDeviceAction` で `await soraValue.replaceVideoTrack(localMediaStreamValue, mediaStream.getVideoTracks()[0])` として呼び出されている。 引数は MediaStream と MediaStreamTrack の 2 つ。 sender の取得は `soraValue.pc.getSenders()` 経由で行う ( `src/app/actions.ts` の `updateMediaStreamImpl` 内で同じパターンを既に使用している。 `pc` プロパティは sora-js-sdk が公開する PeerConnection 参照)

## 設計方針

### スコープと Phase 分割

本 issue では Phase 1 のみを実装する。 Phase 2 以降は別 issue として後続で起票する。

**Phase 1 (本 issue)**:

- 新規コンポーネント `SimulcastVerificationPane.tsx` ( `src/components/DebugPane/` 配下) を追加
- 「Replace video track」ボタンと encodings 比較表 (replace 前後の rid / active / scaleResolutionDownBy / maxBitrate) を 1 つのパネルで完結させる
- `simulcast.value === "true"` かつ `role` が `"sendonly"` / `"sendrecv"` かつ接続中 (`connectionStatus.value === "connected"` かつ `sora.value !== null`) のときだけボタンと比較表を表示する

**Phase 2 以降 (別 issue で起票)**:

- 連続 replace ループ (3 / 5 / 10 回) ボタン
- rid 別 outbound-rtp 時系列統計表示
- 検証結果のクリップボードコピー ( ブラウザ・OS・観測値の structured text 出力)
- 非 simulcast 接続向けの汎用 `replaceTrack` 検証 UI

理由: Phase 1 だけでも sora-js-sdk pending 0013 の最低限の再現報告が可能 ( replace 前後の rid 比較で encodings 維持確認ができる)。 Phase 2 以降は再現確度が必要になった段階で個別 issue として磨いて起票する方が、 各成果物の粒度を保てる。

### `SimulcastVerificationPane.tsx` の仕様

新規ファイル `src/components/DebugPane/SimulcastVerificationPane.tsx` を追加する。 DebugPane に新タブ `Replace Video Track` ( eventKey `"replaceVideoTrack"` ) として追加する ( `src/components/DebugPane/index.tsx` の `<Tabs>` に新 `<Tab>` を追加し、 `src/constants.ts` の `DEBUG_TYPES` にも `"replaceVideoTrack"` を追加する)。

```tsx
// src/components/DebugPane/SimulcastVerificationPane.tsx (新規)
// replaceVideoTrack 後の simulcast encodings 維持を検証するパネル。
// sora-js-sdk の replaceVideoTrack 後に encodings が保持されるかを手動で確認するために使う。
import { useSignal } from "@preact/signals";

import { Button } from "@/components/ui";
// 本パネルは多数の signal を参照・更新するため namespace import で signals.* 形式に統一する
// ( actions.ts と同じスタイル)。 named import との混在は避ける。
import * as signals from "@/app/signals";
import { getErrorMessage } from "@/utils";

// rid 別 encodings の表示用型 ( RTCRtpEncodingParameters の必要フィールドのみ抜粋)
interface EncodingSnapshot {
  rid: string | undefined;
  active: boolean | undefined;
  scaleResolutionDownBy: number | undefined;
  maxBitrate: number | undefined;
}

export function SimulcastVerificationPane() {
  // replace 前後の encodings を保持する。 undefined は「未取得」を意味する。
  const beforeEncodings = useSignal<EncodingSnapshot[] | undefined>(undefined);
  const afterEncodings = useSignal<EncodingSnapshot[] | undefined>(undefined);
  // 表示条件: simulcast 接続中の sendonly / sendrecv のみボタンと比較表を表示する
  const canReplace =
    signals.simulcast.value === "true" &&
    (signals.role.value === "sendonly" || signals.role.value === "sendrecv") &&
    signals.connectionStatus.value === "connected" &&
    signals.sora.value !== null;

  const onClickReplace = async (): Promise<void> => {
    const soraValue = signals.sora.value;
    if (!soraValue?.pc) {
      return;
    }
    // 既存パターン ( actions.ts の updateMediaStreamImpl) に倣い soraValue.pc.getSenders() から video sender を取得
    const videoSender = soraValue.pc.getSenders().find((s) => s.track?.kind === "video");
    if (!videoSender) {
      return;
    }
    // 前回の after が残らないようにクリアする
    afterEncodings.value = undefined;
    // replace 前の encodings をスナップショット
    beforeEncodings.value = videoSender.getParameters().encodings.map((e) => ({
      rid: e.rid,
      active: e.active,
      scaleResolutionDownBy: e.scaleResolutionDownBy,
      maxBitrate: e.maxBitrate,
    }));
    // 既存 localMediaStream を再利用する
    const localMediaStream = signals.localMediaStream.value;
    if (!localMediaStream) {
      return;
    }
    // 新しい getUserMedia({ video: true }) を取得する
    let newTrack: MediaStreamTrack;
    try {
      const newStream = await navigator.mediaDevices.getUserMedia({ video: true });
      const videoTrack = newStream.getVideoTracks()[0];
      if (!videoTrack) {
        return;
      }
      newTrack = videoTrack;
    } catch (error) {
      // getUserMedia の失敗も LogMessages に通知する
      signals.setLogMessages({
        title: "REPLACE_VIDEO_TRACK_VERIFICATION",
        description: getErrorMessage(error),
      });
      return;
    }
    // video track のみ差し替える ( setCameraDeviceAction と同じパターン)
    try {
      await soraValue.replaceVideoTrack(localMediaStream, newTrack);
    } catch (error) {
      // エラー時は after を更新せず早期リターンする (差分表示は before のみ残る)
      // 既存の setCameraDeviceAction の catch と同じパターンで LogMessages に通知する
      signals.setLogMessages({
        title: "REPLACE_VIDEO_TRACK_VERIFICATION",
        description: getErrorMessage(error),
      });
      return;
    }
    // replace 後の sender を再取得する ( replaceVideoTrack 内部で removeTrack/addTrack が
    // 走る可能性があるため、 同一 sender インスタンスを前提にしない)
    const afterSender = soraValue.pc.getSenders().find((s) => s.track?.kind === "video");
    if (!afterSender) {
      return;
    }
    afterEncodings.value = afterSender.getParameters().encodings.map((e) => ({
      rid: e.rid,
      active: e.active,
      scaleResolutionDownBy: e.scaleResolutionDownBy,
      maxBitrate: e.maxBitrate,
    }));
  };

  // 条件を満たさない場合は案内テキストのみを表示し、 ボタンと比較表は表示しない
  if (!canReplace) {
    return <p>Simulcast 接続中に切り替えると本パネルが有効化されます</p>;
  }

  return (
    <div>
      <Button onClick={onClickReplace}>Replace video track</Button>
      {/* rid ごとに before / after の active / scaleResolutionDownBy / maxBitrate を並べ、
          値が異なるセルをハイライトする table を表示する */}
    </div>
  );
}
```

設計上の注意:

- `soraValue.pc.getSenders()` を直接参照するのは既存パターン ( `src/app/actions.ts` の `updateMediaStreamImpl` 内) と同じ手法。 `pc` プロパティは sora-js-sdk が公開する PeerConnection 参照で、 SDK バージョンアップ時に破壊的変更がないか PR 時に確認する
- replace 用の新 stream は `getUserMedia({ video: true })` のみ呼び、 audio は変更しない ( audio simulcast は不在のため対象外)
- replace 失敗は既存の `setCameraDeviceAction` の catch と同じパターンに倣い `setLogMessages({ title: "REPLACE_VIDEO_TRACK_VERIFICATION", description: getErrorMessage(error) })` で LogMessages タブに通知する。 `setAlertMessages` 系には流さない (検証用の操作のため、 接続失敗等の重大エラーと分けて DebugPane 内で確認する)
- `getUserMedia` の失敗も同じ title で LogMessages に通知する
- encodings 比較表は `rid` ごとの行で `active` / `scaleResolutionDownBy` / `maxBitrate` の before と after を隣り合う列に並べる。 before / after の encodings は `rid` で対応付け、 片方にしか存在しない `rid` の行は存在しない側を空欄にして表示する。 `rid` が `undefined` の場合は配列のインデックスで対応付ける。 before と after で値が異なるセル、 または片方にしか存在しない `rid` のセルを背景色等で視覚的にハイライトする。 `encodings` が空配列の場合は「encodings なし」と表示する
- タブヘッダー ( `<Tab title="Replace Video Track">` ) は他タブと同様に常時表示する ( DebugPane の既存タブは条件付きレンダリングを行わない設計のため踏襲する)。 タブの中身 ( `SimulcastVerificationPane` ) 側で表示条件を判定し、 `simulcast.value !== "true"` または `role` が `"recvonly"` または `connectionStatus.value !== "connected"` または `sora.value === null` の場合は「Simulcast 接続中に切り替えると本パネルが有効化されます」という案内テキストのみを表示し、 ボタンと比較表は表示しない ( `resetSimulcastSpotlightState` で `simulcastRid` がリセットされた状態でも、 本 UI は `signals.simulcast.value === "true"` を見るため影響なし)
- `replaceVideoTrack` 検証時に渡す MediaStream は **既存 `signals.localMediaStream.value` をそのまま渡す** ( `setCameraDeviceAction` と同じパターン)。 sora-js-sdk の `replaceVideoTrack` が渡した MediaStream の video track を差し替える前提で、 検証実行後の `localMediaStream` の video track は新 track に置き換わる。 これは検証 UI 自体の意図 ( ユーザーが手動で track 入れ替えを起こして encodings を観測する) と一致する。 「元の track に戻す」処理は本 issue では行わない (検証完了後は通常の `setCameraDeviceAction` 等で元の状態に戻せるため別 issue で扱う)。 `setCameraDevice` 等の signal は本 UI から触らない (純粋に sender encodings を比較する観測 UI に責務を限定する)
- `videoSender` インスタンスは replace 前後で **再取得する** ( `replaceVideoTrack` 内部で `pc.removeTrack` / `pc.addTrack` が走る可能性があるため、 同一 sender インスタンスを前提にしない)。 after 取得時に `soraValue.pc.getSenders().find((s) => s.track?.kind === "video")` を再度呼ぶ。 同一 sender が返ることが多いが、 仕様で保証されていないため再取得で防御する
- encodings 取得タイミング: `await soraValue.replaceVideoTrack(...)` の Promise が resolve した直後に `getParameters()` を呼ぶ。 `getParameters()` は同期 API で「reapply 後の状態を返すか」は実装依存だが、 `replaceVideoTrack` の resolve 後は SDK 側で reapply が完了している前提とする。 この前提は sora-js-sdk の実装に依存するため、 実装時に SDK の挙動を確認する。 もし `replaceVideoTrack` 直後の `getParameters().encodings` が空配列を返すブラウザがあれば、 それ自体が検証対象の再現候補となるため検証結果として記録する

### 操作ガード

- パネル表示条件: `simulcast.value === "true"` かつ `(role.value === "sendonly" || role.value === "sendrecv")` かつ `connectionStatus.value === "connected"` かつ `sora.value !== null` ( `simulcast` signal の値は文字列リテラル `"true"` / `"false"` / `""` のいずれかで管理されている。 `src/app/signals.ts` の `setSimulcast` と `src/constants.ts` の `SIMULCAST` 参照)
- 条件を満たさない場合は「Simulcast 接続中に切り替えると本パネルが有効化されます」という案内テキストのみを表示し、 ボタンと比較表は表示しない

### 機密情報の取り扱い

本 Phase では encodings の値 ( rid / active 等の数値) のみを UI 上に表示する。 `connectionId` / `channelId` / `sessionId` 等のユーザー識別情報はパネル上で表示しない (Phase 2 のクリップボードコピー機能で別途検討する際に、 ホワイトリスト形式で「コピーに含める情報」を限定する)。

## 影響範囲

- 新規: `src/components/DebugPane/SimulcastVerificationPane.tsx`
- 修正: `src/components/DebugPane/index.tsx` ( `<Tabs>` に新 `<Tab eventKey="replaceVideoTrack" title="Replace Video Track">` を追加。 加えて同ファイルの `onSelect` ハンドラ内の `key === "log" || key === "notify" || ...` 文字列リテラル白リストに `key === "replaceVideoTrack"` を追加する。 これを忘れるとタブクリック時に `setDebugType` も URL の `?debugType=replaceVideoTrack` 反映も発火しない)
- 修正: `src/constants.ts` ( `DEBUG_TYPES` に `"replaceVideoTrack"` を追加)
- 修正: `CHANGES.md` の `## develop` 内 `[ADD]` セクション末尾に以下を追記 ( `shiguredo-changelog` 規約に従う):
  ```
  - [ADD] simulcast 接続中の `replaceVideoTrack` 前後で encodings ( rid / active 等) を比較表示する DebugPane タブ ( Replace Video Track ) を追加する
    - sora-js-sdk の `replaceVideoTrack` 後に simulcast の encodings が保持されるかを確認するために利用する
    - @voluntas
  ```

## テスト戦略

- コンポーネントテスト (`src/components/DebugPane/SimulcastVerificationPane.ct.tsx` を新規作成): 既存の `vitest.ct.config.ts` と `vitest-browser-preact` (実ブラウザ / Playwright Chromium) の基盤で、 signals を直接操作してボタンの表示条件と表示条件外の案内テキストを検証する。 モックやスタブは使わない
- `replaceVideoTrack` の実行経路: 実 Sora 接続が必要なためコンポーネントテストでは扱わず、 手動検証で確認する
- Playwright e2e: simulcast 接続 + replaceVideoTrack の e2e 検証は別 issue で扱う ( `?simulcast=true&role=sendrecv` で Sora 接続が必要)
- 手動検証: 後述「検証手順」で Chrome / Firefox / Safari の最新版での挙動を確認する

## 検証手順

### A. 修正前の確認 ( develop ブランチで実施)

1. `vp run dev` で起動し `?role=sendrecv&simulcast=true&debug=true&debugType=timeline` で Sora 接続する。
2. DebugPane のタブ一覧に `Replace Video Track` タブが存在しないことを確認する。

### B. 修正後の確認 ( Phase 1 のスコープ)

3. 同じ URL で Sora 接続する。
4. DebugPane のタブ一覧に `Replace Video Track` タブが追加され、 タブを開くと「Replace video track」ボタンが表示されていることを確認する。
5. ボタンを押下 → 新しい `getUserMedia({ video: true })` が走り、 video track が差し替わる。 UI のローカル映像が一瞬切り替わる。
6. 比較表が表示され、 rid ごとに replace 前後の active / scaleResolutionDownBy / maxBitrate を視覚的に比較できることを確認する。
7. Chrome / Firefox 最新版で before と after の encodings ( rid 配列、 active) が一致することを確認する。 以下の判定基準は sora-js-sdk の pending issue で議論されている仮説に基づく期待値であり、 一次資料による裏付けは本 issue では確認していない:
   - **期待値 (準拠の想定)**: before / after ともに `encodings.length >= 1` で、 各 entry の `rid` が `"r0"` / `"r1"` / `"r2"` のような simulcast 用識別子で一致し、 `active` フラグも一致する
   - **異常値 (非準拠)**: after で `encodings.length === 0` になる、 または `rid` が `undefined` になる、 または `active` の値が before と一致しない
   - **異常値を観測した場合**は sora-js-sdk pending 0013 の再現候補として、 該当ブラウザ ( name + version + OS) と encodings の before / after 値を `shiguredo/sora-js-sdk` リポジトリの該当 issue にコメントする

### C. 操作ガード

8. `?role=recvonly` で接続 → `Replace Video Track` タブを開くと案内テキストのみが表示され、 ボタンと比較表は表示されないことを確認する。
9. `?role=sendrecv&simulcast=false` で接続 → 同上。
10. 切断状態 → 同上。

### D. 非準拠実装の検出 ( Phase 1 のクライマックス)

11. Chrome 旧版 / Firefox 旧版 / Safari ( デスクトップ / モバイル) で B の手順を実行し、 encodings が変化するブラウザがあれば sora-js-sdk pending 0013 の再現報告として `shiguredo/sora-js-sdk` リポジトリの該当 issue にコメントする。

### E. テスト

12. `vp test run` が pass すること。
13. 既存の Playwright e2e が GitHub Actions の e2e-test ワークフローで pass すること。

## 完了条件

- 検証手順 A-E すべてが通過すること。
- DebugPane に `Replace Video Track` タブが追加され、 タブを開くと `simulcast.value === "true"` かつ `role` が `"sendonly"` / `"sendrecv"` かつ接続中のときだけボタンと比較表が表示され、 条件を満たさないときは案内テキストのみが表示されること。
- replace 前後の sender encodings ( rid / active / scaleResolutionDownBy / maxBitrate) を UI 上で並べて比較できること。
- 差分のあるセルが視覚的にハイライトされること。
- `CHANGES.md` の `## develop` の `[ADD]` セクション末尾に上記エントリが追記され、 担当者行が付いていること。
- 既存テスト ( `vp test run` ) および GitHub Actions の e2e-test ワークフローの既存 Playwright e2e が pass すること。

## スコープ外 ( Phase 2 以降で扱う)

- 連続 replace ループ (3 / 5 / 10 回) ボタン: 別 issue で扱う
- rid 別 outbound-rtp 時系列統計表示 ( `bytesSent` / `packetsSent` / `framesEncoded`): 別 issue で扱う
- 検証結果のクリップボードコピー: 別 issue で扱う。 機密情報 ( `connectionId` / `channelId` / `sessionId`) を含まないことを明示するためのホワイトリスト設計が必要
- sora-js-sdk pending 0013 の修正そのもの: 本 UI は検証のみで、 修正は sora-js-sdk 側 issue で扱う
- `replaceAudioTrack` 系: audio simulcast が不在のため対象外
- 非 simulcast 接続での `replaceVideoTrack` 検証 UI: 本 issue は simulcast 検証用に絞る。 汎用 replaceTrack 検証は別 issue が必要なら別途切る
- sora-js-sdk pending 0013 ( `shiguredo/sora-js-sdk` リポジトリ) への「本 UI を参照する旨」の追記: 別リポジトリへの編集 PR となるため本 issue のスコープ外。 本 issue マージ後、 sora-js-sdk リポジトリで別 PR として作業する

## 関連 issue

- `shiguredo/sora-js-sdk` リポジトリの `issues/pending/0013-bug-fix-replace-track-loses-simulcast-encodings.md` ( 別リポジトリ): 本 UI の検証対象となる pending issue
- `issues/closed/0010-fix-copy-clipboard-failure.md`: 既存のクリップボードコピーパターン ( `navigator.clipboard.writeText` + `setAPIErrorAlertMessage` フォールバック)。 Phase 2 のクリップボードコピー実装時に踏襲する
