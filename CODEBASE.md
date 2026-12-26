# sora-devtools

- 後方互換性は考慮しないこと
- 一時的な修正はしないこと
- 変数名を省略しないこと
- 何か変更をする場合はテストを先に修正すること
- エラーメッセージは英語にすること
  - 末尾にピリオドをつけないこと
  - 具体的な情報を含めること
  - 期待値と実際の値を示すこと
  - 技術的だが簡潔にすること
- コメントに末尾コメントを利用しないこと

## 依存ライブラリ

### `@shiguredo/ake`

- バージョンは `2026.1.0-canary.8` に固定して指定すること
  - Ake は破壊的変更を継続して行うため、更新時は必ず ake リポジトリの `skills/ake-js/SKILL.md` と `docs/API.md` を読むこと
- Sessions の永続化に利用する。Iceberg v3 のテーブルとして OPFS に Parquet、IndexedDB にカタログを保存する
- アプリは追記専用として扱い、行の更新・削除は行わないこと
- sessions / connections の状態変化はイベント行の追記で表し、読み取り時に DuckDB-Wasm のビューで最新状態を再構築すること
- セッションの削除は tombstone イベント、全履歴の削除は `Store.destroy()` による OPFS ディレクトリと IndexedDB カタログの削除で行うこと
- `Store.openTable()` は非同期であるため、登録が解決するまで待ってからテーブルを使うこと
- `Store.snapshot()` は公開済みのスナップショットだけを返す。未公開の行は読み取りに出てこない
- データファイルには Ake が `_ake_partition_start` カラムを追加するため、DuckDB のビューでは宣言済みのカラムを明示して読むこと
- SharedWorker と Wasm を含むため、Sessions 無効ビルドでは動的 import ごとデッドコード除去されるようにすること
- 追記専用のため stats / メッセージの物理削除は行わない。容量が問題になった場合は圧縮・期間制限を別途検討すること

### `@duckdb/duckdb-wasm`

- Sessions の解析（Ake が保存した Parquet ファイルのクエリ）にのみ利用すること
- OPFS 上のデータベースは開かないこと

## デバッグについて

- かならず timeout を指定する事
- timeout は最大でも 10 秒以内に収めること

## テスト

- モックやスタブは絶対にりようしないこと
- Vitest の Chai API である test / assert を利用すること
- Jest API は利用しないこと
  - it / describe / expect は利用しないこと

### fast-check

- `*.prop.ts` というファイル名にすること

## Preact

### Components

- Tailwind CSS v4 を利用すること
- グローバルな CSS（App.css など）にコンポーネント固有のスタイルを書かないこと
- スタイルの適用方法 (優先順):
  1. Tailwind のユーティリティクラス
  2. Arbitrary Values `[値]` や Arbitrary Properties `[プロパティ:値]`
     - CSS 変数は `(--変数名)` の省略記法も可
  3. 複雑な場合は CSS Modules (`ComponentName.module.css`)
- カスタムユーティリティを追加する場合は `@utility` を使用する
- ボタンのテキストが状態によって変わる場合（例: "copy URL" → "copied!"）、ボタンの幅を固定して変わらないようにすること
