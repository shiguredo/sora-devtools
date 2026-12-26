/**
 * 無圧縮の tar (ustar 形式) を組み立てる
 *
 * すべてのエントリーを通常ファイルとして格納し、ヘッダー 512 バイトとデータの
 * 512 バイト境界へのパディング、終端の 2 つのゼロブロックを持つ tar を 1 つの
 * バイト列にする。圧縮は行わない。
 *
 * 根拠: POSIX.1-1988 の ustar 形式の tar ヘッダー。name は 100 バイト、prefix は
 * 155 バイトで、長いパスは prefix と name に分ける。形式は将来変更される可能性がある。
 */

/** tar のブロック長 (バイト) */
const BLOCK_SIZE = 512;

/** name フィールドの長さ (バイト) */
const NAME_FIELD_SIZE = 100;

/** prefix フィールドの長さ (バイト) */
const PREFIX_FIELD_SIZE = 155;

/** 終端に置くゼロブロックの数 */
const END_OF_ARCHIVE_ZERO_BLOCKS = 2;

/** 通常ファイルの typeflag */
const REGULAR_FILE_TYPE = 0x30;

/** 通常ファイルのパーミッション */
const REGULAR_FILE_MODE = 0o644;

/** ustar の形式を表すマジック */
const USTAR_MAGIC = "ustar\0";

/** ustar のバージョン */
const USTAR_VERSION = "00";

/** 8 進数で表せる size フィールドの最大値 */
const MAXIMUM_OCTAL_SIZE = 0o777_7777_7777;

/** UTF-8 のエンコーダー */
const TEXT_ENCODER = new TextEncoder();

/** tar に入れるエントリーのパスの分割結果 */
interface TarPath {
  readonly name: Uint8Array;
  readonly prefix: Uint8Array;
}

/** 文字列を ASCII としてヘッダーへ書く */
function writeAscii(target: Uint8Array, offset: number, text: string): void {
  for (let index = 0; index < text.length; index += 1) {
    target[offset + index] = text.codePointAt(index) ?? 0;
  }
}

/** 数値を 8 進数の固定長フィールドへ書く (最後のバイトは NUL) */
function writeOctalField(target: Uint8Array, offset: number, width: number, value: number): void {
  const text = value.toString(8).padStart(width - 1, "0");
  if (text.length > width - 1) {
    throw new Error(`tar numeric field overflow: value=${value}, width=${width}`);
  }
  writeAscii(target, offset, text);
  target[offset + width - 1] = 0;
}

/** パスを ustar の prefix と name に分ける */
function splitTarPath(path: string): TarPath {
  if (path.length === 0 || path.startsWith("/") || path.split("/").includes("..")) {
    throw new Error(`tar entry path is invalid: path=${path}`);
  }
  const pathBytes = TEXT_ENCODER.encode(path);
  if (pathBytes.byteLength <= NAME_FIELD_SIZE) {
    return { name: pathBytes, prefix: new Uint8Array(0) };
  }
  let splitIndex = path.lastIndexOf("/");
  while (splitIndex > 0) {
    const prefix = path.slice(0, splitIndex);
    const name = path.slice(splitIndex + 1);
    const prefixBytes = TEXT_ENCODER.encode(prefix);
    const nameBytes = TEXT_ENCODER.encode(name);
    if (
      nameBytes.byteLength > 0 &&
      nameBytes.byteLength <= NAME_FIELD_SIZE &&
      prefixBytes.byteLength <= PREFIX_FIELD_SIZE
    ) {
      return { name: nameBytes, prefix: prefixBytes };
    }
    splitIndex = path.lastIndexOf("/", splitIndex - 1);
  }
  throw new Error(`tar entry path is too long: path=${path}`);
}

/** 1 エントリー分の tar ヘッダーを作る */
function createTarHeader(path: TarPath, size: number): Uint8Array {
  if (size > MAXIMUM_OCTAL_SIZE) {
    throw new Error(`tar entry is too large: size=${size}`);
  }
  const header = new Uint8Array(BLOCK_SIZE);
  header.set(path.name, 0);
  writeOctalField(header, 100, 8, REGULAR_FILE_MODE);
  writeOctalField(header, 108, 8, 0);
  writeOctalField(header, 116, 8, 0);
  writeOctalField(header, 124, 12, size);
  writeOctalField(header, 136, 12, 0);
  // チェックサムは空白で埋めた状態で全バイトを合計して求める
  header.fill(0x20, 148, 156);
  header[156] = REGULAR_FILE_TYPE;
  writeAscii(header, 257, USTAR_MAGIC);
  writeAscii(header, 263, USTAR_VERSION);
  writeOctalField(header, 329, 8, 0);
  writeOctalField(header, 337, 8, 0);
  header.set(path.prefix, 345);
  let checksum = 0;
  for (const byte of header) {
    checksum += byte;
  }
  const checksumText = checksum.toString(8).padStart(6, "0");
  writeAscii(header, 148, checksumText);
  header[154] = 0;
  header[155] = 0x20;
  return header;
}

/** データの後ろに付ける 512 バイト境界までのゼロパディングの長さ */
function paddingLength(size: number): number {
  return (BLOCK_SIZE - (size % BLOCK_SIZE)) % BLOCK_SIZE;
}

/** tar のエントリーパスを辞書順で比較する */
function compareTarPaths(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}

/**
 * エントリーを無圧縮の tar にまとめる
 *
 * @param entries - tar に入れるファイルのパスと内容。パスの昇順に並べて書き出す
 */
export function createTar(entries: ReadonlyMap<string, Uint8Array>): Uint8Array {
  const sortedEntries = [...entries.entries()].toSorted(([left], [right]) =>
    compareTarPaths(left, right),
  );
  const prepared = sortedEntries.map(([path, bytes]) => {
    const pathInfo = splitTarPath(path);
    if (bytes.byteLength > MAXIMUM_OCTAL_SIZE) {
      throw new Error(`tar entry is too large: path=${path}, size=${bytes.byteLength}`);
    }
    return { path, bytes, pathInfo };
  });
  let totalSize = END_OF_ARCHIVE_ZERO_BLOCKS * BLOCK_SIZE;
  for (const entry of prepared) {
    totalSize += BLOCK_SIZE + entry.bytes.byteLength + paddingLength(entry.bytes.byteLength);
    if (!Number.isSafeInteger(totalSize)) {
      throw new TypeError(`tar archive is too large: path=${entry.path}`);
    }
  }
  const tarBytes = new Uint8Array(totalSize);
  let offset = 0;
  for (const entry of prepared) {
    const header = createTarHeader(entry.pathInfo, entry.bytes.byteLength);
    tarBytes.set(header, offset);
    offset += BLOCK_SIZE;
    tarBytes.set(entry.bytes, offset);
    offset += entry.bytes.byteLength;
    offset += paddingLength(entry.bytes.byteLength);
  }
  // 残りは Uint8Array の初期値 0 のまま、終端のゼロブロックになる
  return tarBytes;
}
