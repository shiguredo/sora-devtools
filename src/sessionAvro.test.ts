import { assert, test } from "vite-plus/test";
import { rewriteAvroManifestPaths } from "./sessionAvro";

/**
 * manifest のデータファイルのパスを書き換えるテスト
 *
 * Avro の Object Container File は、ヘッダーの後にブロックが続く。ブロックの中は
 * 文字列の前に長さの varint があり、文字列の長さが変わるとブロックの大きさも変わる。
 * ここでは 2 つのデータファイルを持つ最小の manifest を作り、パスの長さが変わる
 * 書き換えでも前後の長さとブロックが正しく更新されることを確かめる。
 */

// 2 つのデータファイルのパスを持つ Avro の Object Container File。
// スキーマは status (int) と data_file (file_path の string, file_size_in_bytes の long)。
// 同期マーカーは 0x00 から 0x0f までの 16 バイト。
const AVRO_MANIFEST_FIXTURE_BASE64 =
  "T2JqAQQWYXZyby5zY2hlbWHSA3sidHlwZSI6InJlY29yZCIsIm5hbWUiOiJtYW5pZmVzdF9lbnRyeSIsImZpZWxkcyI6W3sibmFt" +
  "ZSI6InN0YXR1cyIsInR5cGUiOiJpbnQifSx7Im5hbWUiOiJkYXRhX2ZpbGUiLCJ0eXBlIjp7InR5cGUiOiJyZWNvcmQiLCJuYW1l" +
  "IjoicjIiLCJmaWVsZHMiOlt7Im5hbWUiOiJmaWxlX3BhdGgiLCJ0eXBlIjoic3RyaW5nIn0seyJuYW1lIjoiZmlsZV9zaXplX2lu" +
  "X2J5dGVzIiwidHlwZSI6ImxvbmcifV19fV19FGF2cm8uY29kZWMIbnVsbAAAAQIDBAUGBwgJCgsMDQ4PBKgCAooBb3BmczovL21v" +
  "cXQtZGV2dG9vbHMvdGFibGVzL21vcXRfc3RhdHMvcC8xNzk4MDc0MDAwMDAwLzAwMDAwMC5wYXJxdWV0pBMCigFvcGZzOi8vbW9x" +
  "dC1kZXZ0b29scy90YWJsZXMvbW9xdF9zdGF0cy9wLzE3OTgwNzQwMDAwMDAvMDAwMDAxLnBhcnF1ZXTcWAABAgMEBQYHCAkKCwwN" +
  "Dg8=";

/** バイト列を UTF-8 のテキストとして読む */
function bytesToText(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

/** バイト列の中に指定したテキストが含まれるか確かめる */
function containsText(bytes: Uint8Array, text: string): boolean {
  return bytesToText(bytes).includes(text);
}

test("Avro の manifest のデータファイルパスを長さごと書き換える", () => {
  const fixture = Uint8Array.from(atob(AVRO_MANIFEST_FIXTURE_BASE64), (character) =>
    character.codePointAt(0)!,
  );
  const oldPrefix = "opfs://moqt-devtools/tables/moqt_stats/p/";
  const newPrefix = "opfs://moqt-devtools/tables/moqt_stats/data/";
  const rewritten = rewriteAvroManifestPaths(fixture, oldPrefix, newPrefix, ".parquet", 2);

  assert.isTrue(containsText(rewritten, `${newPrefix}1798074000000/000000.parquet`));
  assert.isTrue(containsText(rewritten, `${newPrefix}1798074000000/000001.parquet`));
  assert.isFalse(containsText(rewritten, oldPrefix));

  // パスが 3 バイトずつ長くなるため、ブロックの大きさも 6 バイト増える
  assert.equal(rewritten.byteLength, fixture.byteLength + 6);
  assert.equal(bytesToText(rewritten.subarray(0, 4)), "Obj\u0001");

  // 短くなる書き換えでは、逆に 2 バイトずつ減る
  const shortened = rewriteAvroManifestPaths(
    fixture,
    oldPrefix,
    "opfs://moqt-devtools/tables/moqt_stats/",
    ".parquet",
    2,
  );
  assert.equal(shortened.byteLength, fixture.byteLength - 4);
});

test("Avro の manifest の書き換えたファイル数が期待と違えば失敗する", () => {
  const fixture = Uint8Array.from(atob(AVRO_MANIFEST_FIXTURE_BASE64), (character) =>
    character.codePointAt(0)!,
  );
  assert.throws(() => {
    rewriteAvroManifestPaths(
      fixture,
      "opfs://moqt-devtools/tables/moqt_stats/p/",
      "opfs://moqt-devtools/tables/moqt_stats/data/",
      ".parquet",
      1,
    );
  }, /expected=1, actual=2/u);
});
