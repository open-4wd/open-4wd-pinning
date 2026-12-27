/** URL 安全的 base64 字母表。 */
const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** 以正規、不補位的 base64url 編碼位元組。 */
export function bytesToBase64Url(bytes: Uint8Array): string {
  let out = '';
  let index = 0;
  for (; index + 2 < bytes.length; index += 3) {
    const block = (bytes[index]! << 16) | (bytes[index + 1]! << 8) | bytes[index + 2]!;
    out +=
      BASE64URL_ALPHABET[(block >>> 18) & 63]! +
      BASE64URL_ALPHABET[(block >>> 12) & 63]! +
      BASE64URL_ALPHABET[(block >>> 6) & 63]! +
      BASE64URL_ALPHABET[block & 63]!;
  }
  const rest = bytes.length - index;
  if (rest === 1) {
    const block = bytes[index]! << 16;
    out += BASE64URL_ALPHABET[(block >>> 18) & 63]! + BASE64URL_ALPHABET[(block >>> 12) & 63]!;
  } else if (rest === 2) {
    const block = (bytes[index]! << 16) | (bytes[index + 1]! << 8);
    out +=
      BASE64URL_ALPHABET[(block >>> 18) & 63]! +
      BASE64URL_ALPHABET[(block >>> 12) & 63]! +
      BASE64URL_ALPHABET[(block >>> 6) & 63]!;
  }
  return out;
}

/** 解碼正規、不補位且恰好 length 位元組的 base64url；任何其他表示回傳 null。 */
export function base64UrlToBytes(value: unknown, length: number): Uint8Array | null {
  if (typeof value !== 'string' || value.length !== Math.ceil((length * 4) / 3)) return null;
  const bytes = new Uint8Array(length);
  let buffer = 0;
  let bits = 0;
  let written = 0;
  for (const character of value) {
    const digit = BASE64URL_ALPHABET.indexOf(character);
    if (digit < 0) return null;
    buffer = ((buffer << 6) | digit) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      if (written >= length) return null;
      bytes[written++] = (buffer >>> bits) & 0xff;
    }
  }
  if (written !== length) return null;
  return bytesToBase64Url(bytes) === value ? bytes : null;
}
