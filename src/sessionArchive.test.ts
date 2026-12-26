import { assert, test } from "vite-plus/test";

import { formatArchiveTimestamp, sessionIcebergArchiveFileName } from "./sessionArchive.ts";

/**
 * Iceberg tar のファイル名のテスト
 *
 * ダウンロードのファイル名は、同じセッションでもダウンロードするたびに重ならないよう
 * UTC の秒までを含める。ブラウザのタイムゾーンで変わらないことも確かめる。
 */

test("Iceberg tar のファイル名はセッション ID と UTC の時刻から作る", () => {
  const now = new Date(Date.UTC(2026, 11, 24, 1, 2, 3));
  assert.equal(formatArchiveTimestamp(now), "20261224T010203Z");
  assert.equal(
    sessionIcebergArchiveFileName(123, now),
    "sora-devtools-session-123-20261224T010203Z.tar",
  );
});
