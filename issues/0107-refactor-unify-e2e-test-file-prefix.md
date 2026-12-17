# 0107 既存 e2e テストファイル名の prefix を規約に揃える

- Priority: Low
- Created: 2026-12-17
- Completed: {YYYY-MM-DD}
- Branch: feature/refactor-unify-e2e-test-file-prefix
- Polished: {YYYY-MM-DD}

## 目的

既存の Playwright テストファイル名の prefix をカテゴリごとに揃え、 `--grep` やファイル指定での実行を分かりやすくする。

## 現状

- Sora 依存の既存 e2e テストは `tests/sendrecv.test.ts` / `tests/sendonly.test.ts` / `tests/recvonly.test.ts` のように prefix の無い名前で、 `e2e-*` prefix 規約と揃っていない
- Sora 非依存の lazy-load テストは `tests/noise-suppression-lazy-load.test.ts` / `tests/mp4-media-stream-lazy-load.test.ts` のように対象モジュール名が先頭にあり、 `lazy-load-*` prefix に揃っていない

## 設計方針

### スコープ

- `tests/sendrecv.test.ts` を `tests/e2e-sendrecv.test.ts` にリネームする
- `tests/sendonly.test.ts` を `tests/e2e-sendonly.test.ts` にリネームする
- `tests/recvonly.test.ts` を `tests/e2e-recvonly.test.ts` にリネームする
- `tests/noise-suppression-lazy-load.test.ts` を `tests/lazy-load-noise-suppression.test.ts` にリネームする
- `tests/mp4-media-stream-lazy-load.test.ts` を `tests/lazy-load-mp4-media-stream.test.ts` にリネームする
- テストの内容とテスト名は変更しない

以下はスコープ外とする。

- テストシナリオの追加や変更
- `tests/pages/` / `tests/helpers/` の変更

## 完了条件

- 上記 5 ファイルがリネームされている
- `pnpm check` が通過すること
- `.env.local` に `E2E_TEST_SORA_SIGNALING_URL` を設定した状態で `pnpm test:e2e` が通過すること
- `pnpm exec playwright test --grep lazy-load` で lazy-load テスト 2 件が通過すること
