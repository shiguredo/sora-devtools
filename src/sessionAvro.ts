/**
 * Avro の Object Container File に書かれた manifest のパスを書き換える
 *
 * Ake のストアはデータファイルを `tables/<テーブル名>/p/<パーティション>/` に置くが、
 * 書き出した Iceberg テーブルでは一般的な `data/` に置く。manifest と manifest list の
 * パスは Avro の string として長さ付きで書かれているため、文字列の長さとブロックの
 * 大きさを更新する。
 *
 * 根拠: Apache Avro Specification の "Object Container Files"、"Primitive Types" の
 * long と string。format の変更で壊れる可能性がある。Iceberg の manifest entry の
 * file_path は Apache Iceberg Table Spec の "Manifests" にある。
 */

/** Avro の Object Container File のマジックバイト */
const AVRO_OCF_MAGIC: readonly number[] = [79, 98, 106, 1];

/** Avro の Object Container File の同期マーカーのバイト数 */
const AVRO_SYNC_MARKER_SIZE = 16;

/** Avro の long を表すバイト列の最大長 */
const AVRO_LONG_MAXIMUM_BYTES = 10;

/** Avro の long を読んだ結果 */
interface AvroLong {
  readonly value: bigint;
  readonly nextOffset: number;
}

/** Avro の Object Container File のヘッダー */
interface AvroContainerHeader {
  readonly headerEnd: number;
  readonly syncMarker: Uint8Array;
  readonly codec: string | null;
}

/** Avro の Object Container File のブロック */
interface AvroContainerBlock {
  readonly recordCount: bigint;
  readonly data: Uint8Array;
}

/** UTF-8 の文字列をバイト列にする */
function encodeText(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/** バイト列を連結する */
function concatenateBytes(chunks: readonly Uint8Array[]): Uint8Array {
  const length = chunks.reduce((total, chunk) => total + chunk.byteLength, 0);
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * Avro の long を読む
 *
 * long は zigzag 変換した値を 7 ビットずつ下位から並べた可変長のバイト列で表す。
 * 各バイトの最上位ビットが続きがあることを示し、最後のバイトでは 0 になる。
 */
function readAvroLong(bytes: Uint8Array, startOffset: number): AvroLong {
  let raw = 0n;
  let shift = 0n;
  let offset = startOffset;
  for (let index = 0; index < AVRO_LONG_MAXIMUM_BYTES; index += 1) {
    const byte = bytes.at(offset);
    if (byte === undefined) {
      throw new Error(`avro long is truncated: offset=${startOffset}`);
    }
    offset += 1;
    raw |= BigInt(byte & 127) << shift;
    if ((byte & 128) === 0) {
      return { value: (raw >> 1n) ^ -(raw & 1n), nextOffset: offset };
    }
    shift += 7n;
  }
  throw new Error(
    `avro long is longer than ${AVRO_LONG_MAXIMUM_BYTES} bytes: offset=${startOffset}`,
  );
}

/** Avro の long を書く */
function encodeAvroLong(value: bigint): Uint8Array {
  let remaining = value >= 0n ? value * 2n : -value * 2n - 1n;
  const encoded: number[] = [];
  do {
    let byte = Number(remaining & 127n);
    remaining >>= 7n;
    if (remaining > 0n) {
      byte |= 128;
    }
    encoded.push(byte);
  } while (remaining > 0n);
  return Uint8Array.from(encoded);
}

/** Avro の Object Container File のヘッダーを読む */
function readAvroContainerHeader(bytes: Uint8Array): AvroContainerHeader {
  if (bytes.byteLength < AVRO_OCF_MAGIC.length + AVRO_SYNC_MARKER_SIZE) {
    throw new Error("avro object container is truncated");
  }
  for (let index = 0; index < AVRO_OCF_MAGIC.length; index += 1) {
    if (bytes[index] !== AVRO_OCF_MAGIC[index]) {
      throw new Error("avro object container magic mismatch");
    }
  }
  const decoder = new TextDecoder();
  let offset = AVRO_OCF_MAGIC.length;
  let codec: string | null = null;
  for (;;) {
    const countValue = readAvroLong(bytes, offset);
    offset = countValue.nextOffset;
    let count = countValue.value;
    if (count === 0n) {
      break;
    }
    if (count < 0n) {
      // ブロックの大きさが負の count の後ろに付く形式
      count = -count;
      const blockSize = readAvroLong(bytes, offset);
      offset = blockSize.nextOffset;
      if (blockSize.value < 0n) {
        throw new Error(`avro header block size is negative: size=${String(blockSize.value)}`);
      }
    }
    for (let entry = 0n; entry < count; entry += 1n) {
      const keyLength = readAvroLong(bytes, offset);
      offset = keyLength.nextOffset;
      if (keyLength.value < 0n || keyLength.value > BigInt(bytes.byteLength - offset)) {
        throw new Error(`avro header key length is invalid: length=${String(keyLength.value)}`);
      }
      const keyEnd = offset + Number(keyLength.value);
      const key = decoder.decode(bytes.subarray(offset, keyEnd));
      offset = keyEnd;
      const valueLength = readAvroLong(bytes, offset);
      offset = valueLength.nextOffset;
      if (valueLength.value < 0n || valueLength.value > BigInt(bytes.byteLength - offset)) {
        throw new Error(`avro header value length is invalid: length=${String(valueLength.value)}`);
      }
      const valueEnd = offset + Number(valueLength.value);
      if (key === "avro.codec") {
        codec = decoder.decode(bytes.subarray(offset, valueEnd));
      }
      offset = valueEnd;
    }
  }
  const headerEnd = offset + AVRO_SYNC_MARKER_SIZE;
  if (headerEnd > bytes.byteLength) {
    throw new Error("avro object container header is truncated");
  }
  return {
    headerEnd,
    syncMarker: bytes.slice(offset, headerEnd),
    codec,
  };
}

/** Avro の Object Container File のブロックを読む */
function readAvroContainerBlocks(
  bytes: Uint8Array,
  header: AvroContainerHeader,
): AvroContainerBlock[] {
  const blocks: AvroContainerBlock[] = [];
  let offset = header.headerEnd;
  while (offset < bytes.byteLength) {
    const countValue = readAvroLong(bytes, offset);
    offset = countValue.nextOffset;
    if (countValue.value <= 0n) {
      throw new Error(`avro block record count is invalid: count=${String(countValue.value)}`);
    }
    const sizeValue = readAvroLong(bytes, offset);
    offset = sizeValue.nextOffset;
    if (
      sizeValue.value < 0n ||
      sizeValue.value > BigInt(bytes.byteLength - offset - AVRO_SYNC_MARKER_SIZE)
    ) {
      throw new Error(`avro block size is invalid: size=${String(sizeValue.value)}`);
    }
    const dataEnd = offset + Number(sizeValue.value);
    const syncEnd = dataEnd + AVRO_SYNC_MARKER_SIZE;
    for (let index = 0; index < AVRO_SYNC_MARKER_SIZE; index += 1) {
      if (bytes[dataEnd + index] !== header.syncMarker[index]) {
        throw new Error("avro block sync marker mismatch");
      }
    }
    blocks.push({
      recordCount: countValue.value,
      data: bytes.slice(offset, dataEnd),
    });
    offset = syncEnd;
  }
  if (blocks.length === 0) {
    throw new Error("avro object container has no blocks");
  }
  return blocks;
}

/** バイト列の中から指定したバイト列を探す */
function findBytes(haystack: Uint8Array, needle: Uint8Array, startOffset: number): number {
  const lastOffset = haystack.byteLength - needle.byteLength;
  for (let offset = Math.max(0, startOffset); offset <= lastOffset; offset += 1) {
    let matches = true;
    for (let index = 0; index < needle.byteLength; index += 1) {
      if (haystack[offset + index] !== needle[index]) {
        matches = false;
        break;
      }
    }
    if (matches) {
      return offset;
    }
  }
  return -1;
}

/** バイト列の位置から始まる文字列が指定したバイト列で終わるか確かめる */
function endsWithAt(bytes: Uint8Array, endOffset: number, suffix: Uint8Array): boolean {
  const startOffset = endOffset - suffix.byteLength;
  if (startOffset < 0) {
    return false;
  }
  for (let index = 0; index < suffix.byteLength; index += 1) {
    if (bytes[startOffset + index] !== suffix[index]) {
      return false;
    }
  }
  return true;
}

/**
 * Avro の string の長さを表す varint の開始位置を見つける
 *
 * 文字列の直前にある long を読み、その値が文字列のバイト数と一致し、正規の
 * 最短期間のエンコードであることを確かめる。
 */
function findStringLengthStart(
  block: Uint8Array,
  pathOffset: number,
  oldPathPrefix: Uint8Array,
  pathSuffix: Uint8Array,
): { readonly lengthStart: number; readonly length: number } | null {
  const minimumStart = Math.max(0, pathOffset - AVRO_LONG_MAXIMUM_BYTES);
  for (let lengthStart = pathOffset - 1; lengthStart >= minimumStart; lengthStart -= 1) {
    let decoded: AvroLong;
    try {
      decoded = readAvroLong(block, lengthStart);
    } catch {
      continue;
    }
    if (decoded.nextOffset !== pathOffset || decoded.value < 0n) {
      continue;
    }
    if (decoded.value > BigInt(block.byteLength - pathOffset)) {
      continue;
    }
    const encoded = encodeAvroLong(decoded.value);
    if (encoded.byteLength !== pathOffset - lengthStart) {
      continue;
    }
    let sameEncoding = true;
    for (let index = 0; index < encoded.byteLength; index += 1) {
      if (block[lengthStart + index] !== encoded[index]) {
        sameEncoding = false;
        break;
      }
    }
    if (!sameEncoding) {
      continue;
    }
    const length = Number(decoded.value);
    if (length < oldPathPrefix.byteLength) {
      continue;
    }
    if (!endsWithAt(block, pathOffset + length, pathSuffix)) {
      continue;
    }
    let samePrefix = true;
    for (let index = 0; index < oldPathPrefix.byteLength; index += 1) {
      if (block[pathOffset + index] !== oldPathPrefix[index]) {
        samePrefix = false;
        break;
      }
    }
    if (samePrefix) {
      return { lengthStart, length };
    }
  }
  return null;
}

/** Avro のブロックの中のデータファイルのパスを書き換える */
function rewriteAvroBlockPaths(
  block: Uint8Array,
  oldPathPrefix: Uint8Array,
  newPathPrefix: Uint8Array,
  pathSuffix: Uint8Array,
): { readonly bytes: Uint8Array; readonly rewrittenCount: number } {
  const delta = newPathPrefix.byteLength - oldPathPrefix.byteLength;
  const chunks: Uint8Array[] = [];
  let copiedOffset = 0;
  let searchOffset = 0;
  let rewrittenCount = 0;
  for (;;) {
    const pathOffset = findBytes(block, oldPathPrefix, searchOffset);
    if (pathOffset < 0) {
      break;
    }
    const lengthInfo = findStringLengthStart(block, pathOffset, oldPathPrefix, pathSuffix);
    if (lengthInfo === null) {
      throw new Error(`avro manifest string does not match the path: offset=${pathOffset}`);
    }
    const stringEnd = pathOffset + lengthInfo.length;
    const newLength = lengthInfo.length + delta;
    if (newLength < 0) {
      throw new Error(`avro manifest path length is invalid: length=${newLength}`);
    }
    chunks.push(
      block.subarray(copiedOffset, lengthInfo.lengthStart),
      encodeAvroLong(BigInt(newLength)),
      newPathPrefix,
      block.subarray(pathOffset + oldPathPrefix.byteLength, stringEnd),
    );
    copiedOffset = stringEnd;
    searchOffset = stringEnd;
    rewrittenCount += 1;
  }
  chunks.push(block.subarray(copiedOffset));
  return { bytes: concatenateBytes(chunks), rewrittenCount };
}

/**
 * manifest または manifest list の中のパスを書き換える
 *
 * Avro の Object Container File のデータは圧縮なしのブロックに入っている。oldPathPrefix で
 * 始まり pathSuffix で終わる文字列だけを書き換える。パスを含む文字列の長さを更新し、
 * ブロックの大きさも更新する。書き換えた数が expectedPathCount と一致しなければ
 * 失敗させる。
 */
export function rewriteAvroManifestPaths(
  manifestBytes: Uint8Array,
  oldPathPrefix: string,
  newPathPrefix: string,
  pathSuffix: string,
  expectedPathCount: number,
): Uint8Array {
  if (oldPathPrefix.length === 0 || newPathPrefix.length === 0 || pathSuffix.length === 0) {
    throw new Error("avro path prefix and suffix must not be empty");
  }
  const header = readAvroContainerHeader(manifestBytes);
  if (header.codec !== null && header.codec !== "null") {
    throw new Error(`avro object container is compressed: codec=${header.codec}`);
  }
  const blocks = readAvroContainerBlocks(manifestBytes, header);
  const oldPathPrefixBytes = encodeText(oldPathPrefix);
  const newPathPrefixBytes = encodeText(newPathPrefix);
  const pathSuffixBytes = encodeText(pathSuffix);
  const chunks: Uint8Array[] = [manifestBytes.subarray(0, header.headerEnd)];
  let rewrittenCount = 0;
  for (const block of blocks) {
    const rewritten = rewriteAvroBlockPaths(
      block.data,
      oldPathPrefixBytes,
      newPathPrefixBytes,
      pathSuffixBytes,
    );
    rewrittenCount += rewritten.rewrittenCount;
    chunks.push(
      encodeAvroLong(block.recordCount),
      encodeAvroLong(BigInt(rewritten.bytes.byteLength)),
      rewritten.bytes,
      header.syncMarker,
    );
  }
  if (rewrittenCount !== expectedPathCount) {
    throw new Error(
      `avro manifest path count mismatch: expected=${expectedPathCount}, actual=${rewrittenCount}`,
    );
  }
  return concatenateBytes(chunks);
}
