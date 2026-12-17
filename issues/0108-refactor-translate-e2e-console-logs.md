# 0108 既存 e2e テストの console.log を日本語にする

- Priority: Low
- Created: 2026-12-17
- Completed: {YYYY-MM-DD}
- Branch: feature/refactor-translate-e2e-console-logs
- Polished: {YYYY-MM-DD}

## 目的

AGENTS.md の「テストのログメッセージは全て日本語にすること」に合わせ、既存の Sora 接続テストに残っている英語の `console.log` を日本語にする。

## 現状

- `tests/sendrecv.test.ts` / `tests/sendonly.test.ts` / `tests/recvonly.test.ts` の `console.log("Connection ID:", connectionId)` が英語のログメッセージになっている
- 上記 3 ファイルは同一のテンプレートであり、英語のログメッセージも 3 ファイルで同じ

## 設計方針

### スコープ

- 上記 3 ファイルの `console.log` を `console.log("接続 ID:", connectionId)` のような日本語のログメッセージに変更する
- ログメッセージ以外のテスト内容と検証項目は変更しない

以下はスコープ外とする。

- テストの内容やシナリオの変更
- ファイル名の変更

## 完了条件

- 3 ファイルの `console.log` が日本語になっている
- `pnpm check` が通過すること
