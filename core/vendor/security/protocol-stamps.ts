/**
 * 簽章訊息共用的名義型別：兩種時鐘的毫秒數、隨機識別與簽署者序號。
 */
import type { Timestamp } from '@open4wd/interfaces';

declare const monotonicBrand: unique symbol;
declare const wallClockBrand: unique symbol;

/** 本機單調時鐘的毫秒數；與牆鐘時戳是不同的型別。 */
export type MonotonicMs = number & { readonly [monotonicBrand]: true };

/** 本機牆鐘的毫秒數；可以當作簽章時戳使用，與單調時間是不同的型別。 */
export type WallClockMs = Timestamp & { readonly [wallClockBrand]: true };

/** 16 個隨機位元組的正規、不補位 base64url，固定 22 字。 */
export type RandomId = string;

/** 每位簽署者在自己的訊息上附的序號；由外層簽章涵蓋。 */
export interface SignerStamp {
  /** 產生這份計數的本機儲存；儲存遺失後重新產生。 */
  incarnation: RandomId;
  /** 同一 incarnation 內嚴格遞增；1 以上的安全整數。 */
  signerSeq: number;
}
