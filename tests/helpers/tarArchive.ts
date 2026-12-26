import type { Download } from "@playwright/test";

/** tar のブロック長 (バイト) */
const BLOCK_SIZE = 512;

/** tar の name フィールドの長さ (バイト) */
const NAME_FIELD_SIZE = 100;

/** tar の prefix フィールドの長さ (バイト) */
const PREFIX_FIELD_SIZE = 155;

/** tar の終端に置くゼロブロックの数 */
const END_OF_ARCHIVE_ZERO_BLOCKS = 2;

/** tar のヘッダーのマジック (ustar) */
const USTAR_MAGIC = "ustar\0";

/** tar のヘッダーのバージョン */
const USTAR_VERSION = "00";

/** ダウンロードしたファイルのバイト列をすべて読む */
export async function readDownloadBytes(download: Download): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  const stream = (await download.createReadStream()) as AsyncIterable<Uint8Array>;
  for await (const chunk of stream) {
    chunks.push(Uint8Array.from(chunk));
  }
  const length = chunks.reduce((total, chunk) => total + chunk.byteLength, 0);
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** 固定長の NUL 終端文字列を読む */
function readStringField(block: Uint8Array, offset: number, length: number): string {
  const end = block.indexOf(0, offset);
  const fieldEnd = end === -1 || end > offset + length ? offset + length : end;
  return new TextDecoder().decode(block.subarray(offset, fieldEnd));
}

/** 固定長の 8 進数フィールドを読む */
function readOctalField(block: Uint8Array, offset: number, length: number): number {
  let value = 0;
  let hasDigit = false;
  for (let index = offset; index < offset + length; index += 1) {
    const byte = block[index] ?? 0;
    if (byte === 0 || byte === 0x20) {
      if (hasDigit) {
        break;
      }
      continue;
    }
    if (byte < 0x30 || byte > 0x37) {
      throw new Error(`tar の 8 進数フィールドが壊れている: offset=${offset}`);
    }
    value = value * 8 + (byte - 0x30);
    hasDigit = true;
  }
  if (!hasDigit) {
    throw new Error(`tar の 8 進数フィールドが空: offset=${offset}`);
  }
  return value;
}

/** 512 バイトのブロックがすべてゼロか */
function isZeroBlock(block: Uint8Array): boolean {
  for (const byte of block) {
    if (byte !== 0) {
      return false;
    }
  }
  return true;
}

/** ヘッダーのチェックサムを確かめる */
function verifyChecksum(block: Uint8Array, offset: number): void {
  const storedChecksum = readOctalField(block, 148, 8);
  let sum = 0;
  for (let index = 0; index < block.byteLength; index += 1) {
    sum += index >= 148 && index < 156 ? 0x20 : (block[index] ?? 0);
  }
  if (sum !== storedChecksum) {
    throw new Error(
      `tar のヘッダーのチェックサムが一致しない: offset=${offset}, stored=${storedChecksum}, actual=${sum}`,
    );
  }
}

/**
 * 無圧縮の ustar 形式の tar を読み、エントリーのパスからバイト列への対応を返す
 *
 * ダウンロードした tar の検証に使う。全エントリーが通常ファイルで、ヘッダーの
 * チェックサムとパディングが正しいこと、終端に 2 つのゼロブロックがあることを確かめる。
 */
export function readTarEntries(bytes: Uint8Array): Map<string, Uint8Array> {
  const entries = new Map<string, Uint8Array>();
  let offset = 0;
  while (offset + BLOCK_SIZE <= bytes.byteLength) {
    const block = bytes.subarray(offset, offset + BLOCK_SIZE);
    if (isZeroBlock(block)) {
      const remaining = bytes.byteLength - offset;
      if (remaining < END_OF_ARCHIVE_ZERO_BLOCKS * BLOCK_SIZE) {
        throw new Error(`tar の終端のゼロブロックが足りない: remaining=${remaining}`);
      }
      for (let index = offset; index < bytes.byteLength; index += 1) {
        if (bytes[index] !== 0) {
          throw new Error(`tar の終端の後に余分なデータがある: offset=${index}`);
        }
      }
      return entries;
    }
    verifyChecksum(block, offset);
    const magic = new TextDecoder().decode(block.subarray(257, 263));
    const version = new TextDecoder().decode(block.subarray(263, 265));
    if (magic !== USTAR_MAGIC || version !== USTAR_VERSION) {
      throw new Error(
        `tar のヘッダーが ustar 形式ではない: offset=${offset}, magic=${magic}, version=${version}`,
      );
    }
    const typeflag = block.at(156);
    if (typeflag !== 0x30) {
      throw new Error(`tar のエントリーが通常ファイルではない: offset=${offset}, type=${typeflag}`);
    }
    const name = readStringField(block, 0, NAME_FIELD_SIZE);
    const prefix = readStringField(block, 345, PREFIX_FIELD_SIZE);
    const path = prefix === "" ? name : `${prefix}/${name}`;
    if (name === "") {
      throw new Error(`tar のエントリーの名前が空: offset=${offset}`);
    }
    const size = readOctalField(block, 124, 12);
    const dataStart = offset + BLOCK_SIZE;
    const dataEnd = dataStart + size;
    if (dataEnd > bytes.byteLength) {
      throw new Error(`tar のエントリーのデータがファイルの外にある: path=${path}`);
    }
    const padding = (BLOCK_SIZE - (size % BLOCK_SIZE)) % BLOCK_SIZE;
    for (let index = dataEnd; index < dataEnd + padding; index += 1) {
      if (bytes[index] !== 0) {
        throw new Error(`tar のエントリーのパディングがゼロではない: path=${path}`);
      }
    }
    if (entries.has(path)) {
      throw new Error(`tar に同じパスのエントリーが 2 つある: path=${path}`);
    }
    entries.set(path, bytes.slice(dataStart, dataEnd));
    offset = dataEnd + padding;
  }
  throw new Error("tar の終端のゼロブロックが見つからない");
}
