import { assert, test } from "vite-plus/test";
import { createTar } from "./sessionTar";

/** 固定長の 8 進数フィールドを読む */
function readOctalField(block: Uint8Array, offset: number, length: number): number {
  const text = new TextDecoder().decode(block.subarray(offset, offset + length));
  return Number.parseInt(text.replace(/\0.*$/u, "").trim(), 8);
}

/** チェックサム欄を空白で埋めたヘッダーの全バイトの合計を返す */
function computeHeaderChecksum(header: Uint8Array): number {
  const copy = [...header];
  copy.fill(0x20, 148, 156);
  return copy.reduce((sum, byte) => sum + byte, 0);
}

/**
 * tar のヘッダーのテスト
 *
 * ustar のヘッダーは 512 バイトで、ファイルの内容を 512 バイト境界までゼロで埋め、
 * 終端に 2 つのゼロブロックを置く。長いパスは prefix と name に分ける。
 */

test("createTar はパスの昇順に ustar ヘッダーとパディングと終端ブロックを書き出す", () => {
  const content = new TextEncoder().encode("hello");
  // 入力順をわざと逆にして、パスの昇順に並べ替えることを確かめる
  const entries = new Map<string, Uint8Array>([
    ["tables/b/data/empty.parquet", new Uint8Array(0)],
    ["tables/a/metadata/v1.metadata.json", content],
  ]);
  const bytes = createTar(entries);
  // metadata のヘッダー 512 + データ 5 + パディング 507、空ファイルのヘッダー 512、
  // 終端のゼロブロック 1024
  assert.equal(bytes.byteLength, 512 + 512 + 512 + 1024);
  const decoder = new TextDecoder();
  const header = bytes.subarray(0, 512);
  const metadataPath = "tables/a/metadata/v1.metadata.json";
  const emptyPath = "tables/b/data/empty.parquet";
  assert.equal(decoder.decode(header.subarray(0, metadataPath.length)), metadataPath);
  assert.equal(readOctalField(header, 100, 8), 0o644);
  assert.equal(readOctalField(header, 108, 8), 0);
  assert.equal(readOctalField(header, 116, 8), 0);
  assert.equal(readOctalField(header, 124, 12), content.byteLength);
  assert.equal(readOctalField(header, 136, 12), 0);
  assert.equal(header[156], 0x30);
  assert.equal(decoder.decode(header.subarray(257, 262)), "ustar");
  assert.equal(header[262], 0);
  assert.equal(decoder.decode(header.subarray(263, 265)), "00");
  // チェックサムはチェックサム欄を空白にした状態で全バイトを合計した値になる
  assert.equal(readOctalField(header, 148, 8), computeHeaderChecksum(header));
  assert.deepEqual(bytes.subarray(512, 517), content);
  assert.isTrue(bytes.subarray(517, 1024).every((byte) => byte === 0));
  // 2 番目のエントリーは空ファイルで、データのパディングは無い
  assert.equal(decoder.decode(bytes.subarray(1024, 1024 + emptyPath.length)), emptyPath);
  assert.equal(readOctalField(bytes.subarray(1024, 1536), 124, 12), 0);
  // 終端の 2 ブロックはゼロ
  assert.isTrue(bytes.subarray(1536).every((byte) => byte === 0));
  assert.equal(bytes.byteLength - 1536, 1024);
});

test("createTar は 100 バイトを超えるパスを prefix と name に分ける", () => {
  const name = `${"b".repeat(60)}.json`;
  const prefix = `tables/${"a".repeat(60)}/metadata`;
  const path = `${prefix}/${name}`;
  const bytes = createTar(new Map([[path, new Uint8Array([1, 2, 3])]]));
  const decoder = new TextDecoder();
  const header = bytes.subarray(0, 512);
  assert.equal(decoder.decode(header.subarray(0, name.length)), name);
  assert.equal(decoder.decode(header.subarray(345, 345 + prefix.length)), prefix);
  // ヘッダーのチェックサムも prefix を含めた値になっている
  assert.equal(readOctalField(header, 148, 8), computeHeaderChecksum(header));
});

test("createTar は親ディレクトリを参照するパスを拒否する", () => {
  assert.throws(
    () => createTar(new Map([["tables/../secret", new Uint8Array(1)]])),
    /tar entry path is invalid/u,
  );
});
