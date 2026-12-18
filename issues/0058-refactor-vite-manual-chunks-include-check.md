# 0058-refactor-vite-manual-chunks-include-check

- Priority: Low
- Created: 2026-06-09
- Completed: YYYY-MM-DD
- Model: Opus 4.7
- Branch: feature/refactor-vite-manual-chunks-include-check
- Polished: 2026-12-18

## 目的

`vite.config.ts` の `manualChunks` 判定が `moduleId.includes("node_modules/preact")` のような **包含一致** で実装されているため、`preact-render-to-string` 等の同プレフィックスのサードパーティが誤マッチして意図しない chunk に巻き込まれる。本 issue は **現状の依存グラフでは発火していない予防的修正** であり、将来の依存追加時の地雷を未然に塞ぐ。実際、 `pnpm-lock.yaml` には `preact-render-to-string@6.8.1` が `preact-iso@2.12.2` の peer 依存として既に存在するが、現状のアプリは `preact-render-to-string` を import しておらず、 `preact-iso` の `prerender` も使っていないためバンドルには含まれていない。末尾スラッシュ付きの境界一致 (`includes("/node_modules/${mod}/")`) に厳格化する。

## 優先度根拠

- 現状の `pnpm-lock.yaml` には `preact-render-to-string@6.8.1` が `preact-iso@2.12.2` の peer 依存として存在するが、アプリは `preact-render-to-string` を import しておらず、 `preact-iso` の `prerender` も使っていないためバンドルには含まれない。現状の chunk 分割は壊れていない。即時の致命ではないため High ではない。
- 遅延ロード対象の `@shiguredo/mp4-media-stream` と `@shiguredo/noise-suppression` は、chunk 分割が崩れて preact chunk に巻き込まれた場合に `tests/mp4-media-stream-lazy-load.test.ts` と `tests/noise-suppression-lazy-load.test.ts` のリクエスト URL の確認で検知できる。`@shiguredo/virtual-background` には対応する遅延ロードテストがない。chunk 分割の境界そのものは既存テストでは検証していない。
- 依存追加（特に preact 関連や @shiguredo 派生ライブラリ）のタイミングで突然壊れうる「将来の地雷」。High ではない。
- 修正は数文字、影響範囲は `vite.config.ts` の 1 関数のみ。
- 予防的修正のため Low で確定する。

## 現状の問題

行番号は陳腐化するため記載しない。各箇所はファイル名（`vite.config.ts`）と関数名（`manualChunks`）で特定する。

### 該当コード

`vite.config.ts` の `manualChunks` 関数:

```ts
output: {
  manualChunks(moduleId) {
    // より長いパッケージ名を先に置き、moduleId.includes の誤マッチを防ぐ
    const chunks: Record<string, string[]> = {
      "duckdb-wasm": ["@duckdb/duckdb-wasm"],
      "apache-arrow": ["apache-arrow"],
      "preact-iso": ["preact-iso"],
      preact: ["preact"],
      "mp4-media-stream": ["@shiguredo/mp4-media-stream"],
      "noise-suppression": ["@shiguredo/noise-suppression"],
      "virtual-background": ["@shiguredo/virtual-background"],
      "sora-js-sdk": ["sora-js-sdk"],
      uplot: ["uplot"],
    };
    const matched = Object.entries(chunks).find(([, modules]) =>
      modules.some((mod) => moduleId.includes(`node_modules/${mod}`)),
    );
    return matched?.[0];
  },
},
```

`moduleId.includes("node_modules/preact")` は `node_modules/preact-render-to-string` / `node_modules/preact-iso` / `node_modules/preact-router` 等にもマッチする。ただし現行の `chunks` では `preact-iso` が `preact` より先に定義されているため、`preact-iso` は現状 `preact-iso` chunk にマッチし、`preact` chunk には入らない。

### 誤マッチ候補一覧

各 chunk 設定値で、包含一致時に誤マッチする可能性のあるパッケージ:

| chunk 設定値                    | 同プレフィックスで誤マッチする可能性のあるパッケージ                                    |
| ------------------------------- | --------------------------------------------------------------------------------------- |
| `preact`                        | `preact-render-to-string` / `preact-iso` / `preact-router` / `preact-custom-element` 等 |
| `@shiguredo/mp4-media-stream`   | `@shiguredo/mp4-media-stream-worker` 等の派生名                                         |
| `@shiguredo/noise-suppression`  | `@shiguredo/noise-suppression-*` 派生                                                   |
| `@shiguredo/virtual-background` | `@shiguredo/virtual-background-*` 派生                                                  |
| `sora-js-sdk`                   | `sora-js-sdk-types` / `sora-js-sdk-react` 等の派生名                                    |

`@preact/signals` は `node_modules/@preact/signals` (スコープ付き) に解決され、`node_modules/preact` (スコープ無し) に対する `includes` ではマッチしない。スコープ違いの誤マッチは起きない。

### pnpm 環境での `moduleId` 形状

本リポジトリは pnpm を使用。pnpm では `node_modules/preact` は `.pnpm/preact@<version>/node_modules/preact/` への symlink で、Rolldown / Vite が `manualChunks` に渡す `moduleId` は resolve 後の実パスになる:

- npm / yarn: `/abs/path/node_modules/preact/dist/preact.module.js`
- pnpm: `/abs/path/node_modules/.pnpm/preact@<version>/node_modules/preact/dist/preact.module.js`

どちらの場合も `/node_modules/preact/` 部分が含まれるため、末尾 `/` 付き `includes("/node_modules/preact/")` は pnpm 環境でも正しく境界を検出できる。`startsWith("/node_modules/preact/")` は pnpm では `moduleId` が `.../node_modules/.pnpm/<resolved>/node_modules/preact/...` の形になるためマッチせず、使えない。

## 設計方針

### `/node_modules/<pkg>/` の境界一致への厳格化

`vite.config.ts` の `manualChunks` 関数:

**before**:

```ts
output: {
  manualChunks(moduleId) {
    // より長いパッケージ名を先に置き、moduleId.includes の誤マッチを防ぐ
    const chunks: Record<string, string[]> = {
      "duckdb-wasm": ["@duckdb/duckdb-wasm"],
      "apache-arrow": ["apache-arrow"],
      "preact-iso": ["preact-iso"],
      preact: ["preact"],
      "mp4-media-stream": ["@shiguredo/mp4-media-stream"],
      "noise-suppression": ["@shiguredo/noise-suppression"],
      "virtual-background": ["@shiguredo/virtual-background"],
      "sora-js-sdk": ["sora-js-sdk"],
      uplot: ["uplot"],
    };
    const matched = Object.entries(chunks).find(([, modules]) =>
      modules.some((mod) => moduleId.includes(`node_modules/${mod}`)),
    );
    return matched?.[0];
  },
},
```

**after**:

```ts
output: {
  manualChunks(moduleId) {
    // パッケージ名で chunk を分割する。
    // 包含一致 (`includes("node_modules/preact")`) では `preact-render-to-string` 等の
    // 同プレフィックスの別パッケージが誤マッチするため、前後を `/` で挟んだ境界を要求する。
    // pnpm の場合 moduleId は `.../node_modules/.pnpm/<resolved>/node_modules/preact/...`
    // のように `.pnpm/<resolved>/node_modules/<pkg>/...` 形式になり、`/node_modules/<pkg>/`
    // 境界で真のパッケージ境界を検出できる。
    const chunks: Record<string, string[]> = {
      "duckdb-wasm": ["@duckdb/duckdb-wasm"],
      "apache-arrow": ["apache-arrow"],
      "preact-iso": ["preact-iso"],
      preact: ["preact"],
      "mp4-media-stream": ["@shiguredo/mp4-media-stream"],
      "noise-suppression": ["@shiguredo/noise-suppression"],
      "virtual-background": ["@shiguredo/virtual-background"],
      "sora-js-sdk": ["sora-js-sdk"],
      uplot: ["uplot"],
    };
    const matched = Object.entries(chunks).find(([, modules]) =>
      modules.some((mod) => moduleId.includes(`/node_modules/${mod}/`)),
    );
    return matched?.[0];
  },
},
```

`startsWith` ヘルパー案は不採用 (pnpm では `moduleId` が `.../node_modules/.pnpm/<resolved>/node_modules/<pkg>/...` の形になり、`startsWith("/node_modules/<pkg>/")` がマッチしないため、`includes` で十分)。

先頭 `/` を含める判断根拠: `node_modules-foo/` のように `node_modules` を prefix に持つ偽ディレクトリ名 (実在の脅威ではないが将来の地雷) を弾くため、`/node_modules/${mod}/` のように前後を `/` で挟んで真のディレクトリ境界を要求する。`node_modules` 単独 (prefix 無し) のディレクトリも稀に作られる可能性があり、そのときに `node_modules/${mod}/` だけで判定すると path 上の文字列偶然一致を許容してしまう。

## テスト戦略

- **単体テスト追加なし**: `manualChunks` 関数は `vite.config.ts` の inline 関数で export されておらず、独立 import 可能な純粋関数に切り出すには `vite.config.ts` の構造変更が必要。本 issue では構造変更を行わないため追加しない。
- **PBT 追加なし**: `moduleId` の形状は環境依存（pnpm / npm / yarn で異なる）でプロパティ化に向かない。
- **e2e 追加なし**: 既存 `tests/mp4-media-stream-lazy-load.test.ts` / `tests/noise-suppression-lazy-load.test.ts` は「動的 import がネットワークを介して遅延ロードされる」ことを URL 文字列の正規表現で確認するもので、chunk 分割の境界そのものは検証していない。本 issue の予防的修正でも既存テストの動作は変わらず、追加 e2e も不要（chunk 分割の本質確認は検証手順 B の手動検証で行う）。
- **手動検証**: 後述「検証手順」で `vp build` 後の `dist/assets/*.js` のファイル名一覧と、`preact-render-to-string` 一時追加時の chunk 分布を確認する。

## CHANGES.md エントリ

本修正は現状の依存グラフでは chunk 分割の結果を変えない予防的修正であり、ユーザーから見える挙動は変わらない。 `shiguredo-changelog` スキルの「機能に直接影響しない変更（ドキュメント追加、リファクタリング等）は `### misc` サブセクションに記載すること」に従い、`[FIX]` ではなく `### misc` セクションに追記する。

`CHANGES.md` の `## develop` 内 `### misc` セクションの `[UPDATE]` 群末尾に以下を追記する。担当者行を忘れないこと。この変更は後方互換がある内部実装の変更なので `[UPDATE]` を付け、種別順（CHANGE → ADD → UPDATE → FIX）に従う。

```
- [UPDATE] `vite.config.ts` の `manualChunks` 判定を `/node_modules/<pkg>/` の境界一致に厳格化する
  - 従来の `includes("node_modules/preact")` だと `preact-render-to-string` 等の同プレフィックス別パッケージが誤マッチするため、`includes("/node_modules/preact/")` 等に修正する
  - 現状の依存グラフでは挙動変化なし、将来の依存追加時の予防策
  - @voluntas
```

## スコープ外

下記は本 issue では扱わない:

- **`manualChunks` 関数の `vite.config.ts` 外への切り出し / 単体テスト基盤導入**: 構造変更を伴うため本 issue では扱わない。
- **`chunks` 設定の拡充**: `@preact/signals` 等を独立 chunk にする最適化は本 issue では扱わない。
- **遅延ロード対象パッケージリストの追加**: 本 issue は判定ロジックの厳格化のみで、対象パッケージリストの変更は本 issue では扱わない。

## 関連 issue

- #0066: preact-iso を導入して /sessions ページへのルーティング基盤を追加する（closed。`#0058` 未マージのため `preact-iso` を `preact` より先に置くワークアラウンドを実施済み）
- #0067: DuckDB-Wasm + OPFS でセッション・接続メタデータを永続化する（closed。`#0058` と同型の問題として、より長いパッケージ名を先に置くワークアラウンドを実施済み）
- #0065: DuckDB-Wasm + OPFS で過去セッションの stats / メタデータを永続化し /sessions ページで確認できるようにする（open。`#0058` に言及）
- 遅延ロード e2e の参考: `tests/mp4-media-stream-lazy-load.test.ts` / `tests/noise-suppression-lazy-load.test.ts`。
- `CHANGES.md` の `## 2026.1.0` の `[CHANGE] Fake Video を Worker ベースに書き換える` は worker chunk 化と関連するが、本 issue の修正範囲外（`fakeVideo.worker.ts` は Vite の `?worker` import で別経路で chunk 化される）。

## 検証手順

### A. 修正前後で chunk 分割結果が変わらないことの確認（回帰防止）

1. 作業ブランチで `vp install && vp build` を実行し、`dist/assets/*.js` のファイル名一覧（hash 部分は無視）を控える（現状: `fakeVideo.worker-*.js` / `index-*.js` / `mp4-media-stream-*.js` / `noise-suppression-*.js` / `preact-*.js` / `preact-iso-*.js` / `rolldown-runtime-*.js` / `sora-js-sdk-*.js` / `virtual-background-*.js`。 `VITE_ENABLE_SESSIONS` 無効時のビルドでは `duckdb-wasm` / `apache-arrow` / `uplot` の chunk は生成されない）。
2. 本修正を入れた後、再度 `vp install && vp build` を実行し、ファイル名一覧（hash 部分は無視）が変わらないことを確認する。

### B. `preact-render-to-string` 追加時の誤マッチ防止の確認 (修正の本質確認)

3. 一時的に `preact-render-to-string` を devDependencies に追加する。 `preact-render-to-string@6.8.1` は既に `pnpm-lock.yaml` に `preact-iso` の peer 依存として存在するため、`vp add -D preact-render-to-string@6.8.1` で追加できる（`minimumReleaseAge` の一時回避は不要）。
4. `src/main.tsx` に named import と実際の参照を追加してバンドル対象に含める:

   ```ts
   import { renderToString } from "preact-render-to-string";
   console.log(renderToString);
   ```

   `import "preact-render-to-string";` の side-effect import だけではバンドルに含まれないため、必ず named import と実際の参照を使う。
5. 修正前の `vite.config.ts` で `vp build` を実行し、`dist/assets/preact-*.js` のファイルサイズを控える。次に設計方針 after の修正を入れて再度 `vp build` を実行する。
6. 修正前後で `dist/assets/preact-*.js` のファイルサイズを比較する (`ls -la dist/assets/preact-*.js` の数値出力)。`vite.config.ts` で `minify: "oxc"` が指定されているため module 名 `preact-render-to-string` 等の識別子文字列は minify で消える可能性があり、grep による文字列確認は不正確な判定になりうる。ファイルサイズ差分による判定を主とする:
   - 修正前: `preact-*.js` のファイルサイズが `preact-render-to-string` 追加によって約 7 KB 規模で増加する（実測では minified で 17.70 kB から 24.93 kB、unminified で 24.04 kB から 34.23 kB）。`preact-render-to-string` が `preact` chunk に巻き込まれている = 誤マッチ発生。
   - 修正後: `preact-*.js` のファイルサイズが `preact-render-to-string` 追加前後で変わらない（`preact-render-to-string` が `preact` chunk に巻き込まれない = 誤マッチ解消）。
   - 同時に `dist/assets/index-*.js` のサイズが `preact-render-to-string` 分増加していることを確認する（実測では修正後に `index-*.js` に移る）。
7. 検証完了後、 `vp remove preact-render-to-string` と import の削除を行う。

### C. 遅延ロード e2e の非退行

8. `vp run test:e2e tests/mp4-media-stream-lazy-load.test.ts tests/noise-suppression-lazy-load.test.ts` を実行し、2 テストが pass すること（Sora 接続は不要。chunk 分割の境界そのものは検証しないが、動的 import のリクエスト発火が引き続き行われていることを確認）。

### D. テスト

9. `vp test run` が pass すること（既存テストのリグレッション確認）。

## 完了条件

- 検証手順 A-D すべてが通過すること。
- 修正後コード（設計方針 after）と一致して実装されていること（`includes("/node_modules/${mod}/")` の `/node_modules/<pkg>/` 境界一致になっていること）。
- `CHANGES.md` の `## develop` の `### misc` セクションの `[UPDATE]` 群末尾に上記エントリが追記され、担当者行が付いていること。
- 既存テスト（`vp test run`）および遅延ロード e2e 2 件（`tests/mp4-media-stream-lazy-load.test.ts` / `tests/noise-suppression-lazy-load.test.ts`）が pass すること。
