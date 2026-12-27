/** 隨機識別的產生與格式檢查。 */
import { base64UrlToBytes, bytesToBase64Url } from '../encoding/base64url';
import type { RandomId } from '../security/protocol-stamps';

/** 隨機識別的位元組數。 */
export const RANDOM_ID_BYTES = 16;

/** 以密碼學亂數產生新的隨機識別。 */
export const newRandomId = (): RandomId =>
  bytesToBase64Url(crypto.getRandomValues(new Uint8Array(RANDOM_ID_BYTES)));

/** 隨機識別的正規表示。 */
export const isRandomId = (value: unknown): boolean =>
  base64UrlToBytes(value, RANDOM_ID_BYTES) !== null;
