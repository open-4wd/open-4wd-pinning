/**
 * 房間訊息共用的值：隨機識別、摘要、簽署者序號、題目回帶、接任識別，以及封閉 schema 與 Gossip 封包形狀的檢查。
 */
import * as dagCbor from '@ipld/dag-cbor';
import { sha256 } from '@noble/hashes/sha2.js';
import type { PeerId, SignedPayload } from '@open4wd/interfaces';
import { Network, Protocol } from '@open4wd/system-constants';
import { lowercaseHex } from '../encoding/bytes';
import { type ChallengeEcho } from './challenge-freshness';
import { isRandomId } from './random-id';
import { parseRoomId, type RoomId } from '../room-identity';

export { ROOM_TTL_MAX_MS, type ChallengeEcho } from './challenge-freshness';
export { isRandomId, RANDOM_ID_BYTES } from './random-id';
export type { MonotonicMs, RandomId, SignerStamp } from '../security/protocol-stamps';

/** SHA-256 的小寫十六進位，固定 64 字。 */
export type Digest = string;

/**
 * 一位房主的一次接任：身分、房主世代與憑據（takeoverBasisOf）。世代 0 以房號辨認，沒有憑據；世代大於 0 而來源沒有記載憑據
 * 時為 undefined。
 */
export interface HostInstance {
  readonly host: PeerId;
  readonly epoch: number;
  readonly basis: string | undefined;
}

/** 指名一次接任；世代 0 省略憑據，世代大於 0 必附。 */
export interface HostInstanceRef {
  hostPeerId: PeerId;
  hostEpoch: number;
  hostBasis?: Digest;
}

/** 一個欄位的檢查。 */
export type FieldCheck = (value: unknown) => boolean;

/** 欄位名稱對應的檢查。 */
export type FieldChecks = Readonly<Record<string, FieldCheck>>;

/** 純物件（非陣列、非 null、非位元組）。 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    !ArrayBuffer.isView(value)
  );
}

/** 封閉 schema：required 的欄位都在且通過檢查，optional 的欄位存在時通過檢查，沒有其他欄位。 */
export function isClosed(
  value: unknown,
  required: FieldChecks,
  optional: FieldChecks = {},
): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const checks = new Map([...Object.entries(required), ...Object.entries(optional)]);
  return (
    Object.keys(required).every((key) => Object.hasOwn(value, key)) &&
    Object.entries(value).every(([key, field]) => checks.get(key)?.(field) === true)
  );
}

/** 只接受列出的值。 */
export const oneOf =
  (...allowed: readonly unknown[]): FieldCheck =>
  (value) =>
    allowed.includes(value);

/** min（預設為 1）至 max 筆的陣列，而且每一筆都通過 item。 */
export const listOf =
  (item: FieldCheck, max: number, min = 1): FieldCheck =>
  (value) =>
    Array.isArray(value) && value.length >= min && value.length <= max && value.every(item);

/** 長度 1 至 max 的字串。 */
export const textUpTo =
  (max: number): FieldCheck =>
  (value) =>
    typeof value === 'string' && value.length >= 1 && value.length <= max;

/** min 至 max 的安全整數。 */
export const integerIn =
  (min: number, max = Number.MAX_SAFE_INTEGER): FieldCheck =>
  (value) =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;

/** 布林值。 */
export const isFlag: FieldCheck = (value) => typeof value === 'boolean';

/** 節點身分字串：長度 1 至簽署者長度上限。 */
export const isPeer: FieldCheck = textUpTo(Protocol.security.P2P_MESSAGE_SIGNER_MAX_CHARS);

/** 正規房號。 */
export const isRoom: FieldCheck = (value) => parseRoomId(value) !== null;

/** 0 以上的安全整數。 */
export const isCount: FieldCheck = integerIn(0);

/** 1 以上的安全整數。 */
export const isSequence: FieldCheck = integerIn(1);

/** 摘要的正規表示。 */
export const isDigest: FieldCheck = (value) =>
  typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

/** 簽署者序號的兩個必填欄位。 */
export const STAMP_FIELDS: FieldChecks = { incarnation: isRandomId, signerSeq: isSequence };

/** 最初房主（世代 0 的房主）的身分；世代 0 的訊息另以 hasMatchingFounder 檢查。 */
export const FOUNDER_FIELD: FieldChecks = { founderPeerId: isPeer };

/** 世代 0 的房主 host 就是最初房主；其餘世代恆為 true。 */
export function hasMatchingFounder(value: Record<string, unknown>, host: unknown): boolean {
  return value['hostEpoch'] !== 0 || value['founderPeerId'] === host;
}

/** 接任識別的必填欄位；憑據另以 BASIS_FIELD 與 hasMatchingBasis 檢查。 */
export const HOST_FIELDS: FieldChecks = { hostPeerId: isPeer, hostEpoch: isCount };

/** 接任憑據欄位。 */
export const BASIS_FIELD: FieldChecks = { hostBasis: isDigest };

/** 接任的憑據：世代 0 沒有，世代大於 0 時為小寫十六進位的 SHA-256 摘要。 */
export function isHostBasis(value: unknown, hostEpoch: number): value is string | undefined {
  return hostEpoch === 0
    ? value === undefined
    : typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
}

/** 世代 0 沒有憑據，世代大於 0 時有憑據。 */
export function hasMatchingBasis(value: Record<string, unknown>): boolean {
  return isHostBasis(value['hostBasis'], value['hostEpoch'] as number);
}

/** 接任識別的封閉 schema。 */
export function isHostInstanceRef(value: unknown): value is HostInstanceRef {
  return isClosed(value, HOST_FIELDS, BASIS_FIELD) && hasMatchingBasis(value);
}

/** 題目回帶的封閉 schema：1 至 ROOM_ECHOES_MAX 筆，對象不重複，不含 self。 */
export function areEchoes(value: unknown, self: unknown): value is ChallengeEcho[] {
  if (
    !listOf(
      (echo) => isClosed(echo, { to: isPeer, challenge: isRandomId }),
      Network.peerDiscovery.ROOM_ECHOES_MAX,
    )(value)
  )
    return false;
  const targets = (value as ChallengeEcho[]).map(({ to }) => to);
  return new Set(targets).size === targets.length && !targets.includes(self as PeerId);
}

/** 訊息欄位形式的接任識別轉為判定用的形式。 */
export function hostInstanceOf(ref: HostInstanceRef): HostInstance {
  return { host: ref.hostPeerId, epoch: ref.hostEpoch, basis: ref.hostBasis };
}

/** 判定用的接任識別轉為訊息欄位形式。 */
export function hostInstanceRef({ host, epoch, basis }: HostInstance): HostInstanceRef {
  return {
    hostPeerId: host,
    hostEpoch: epoch,
    ...(basis === undefined ? {} : { hostBasis: basis }),
  };
}

/** 同一次接任：身分、世代與憑據三者相同。 */
export function isSameInstance(a: HostInstance, b: HostInstance): boolean {
  return a.host === b.host && a.epoch === b.epoch && a.basis === b.basis;
}

/** 內容摘要：dag-cbor 編碼取 SHA-256，以小寫十六進位表示。 */
export function digestOf(value: unknown): Digest {
  return lowercaseHex(sha256(encodeCbor(value)));
}

/** dag-cbor 編碼；輸出是目前執行環境的 Uint8Array。 */
export function encodeCbor(value: unknown): Uint8Array {
  const encoded = dagCbor.encode(value);
  return new Uint8Array(encoded.buffer, encoded.byteOffset, encoded.byteLength);
}

/** 以位元組承載 nonce 與簽章的簽章信封；payload 由 isPayload 檢查。不驗簽章。 */
export function isSignedRecord<T>(
  value: unknown,
  isPayload: (payload: unknown) => payload is T,
): value is SignedPayload<T> {
  const bytes =
    (length: number): FieldCheck =>
    (field) =>
      ArrayBuffer.isView(field) && field.byteLength === length;
  return isClosed(value, {
    payload: isPayload,
    timestamp: isCount,
    nonce: bytes(Protocol.security.P2P_MESSAGE_NONCE_BYTES),
    signer: isPeer,
    signature: bytes(Protocol.security.ED25519_SIGNATURE_BYTES),
  });
}

/** 這份名冊、承認或關房所載的房號等於 roomId，而且所載的接任是 instance。 */
export function pointsAt(
  payload: HostInstanceRef & { roomId: RoomId },
  roomId: RoomId,
  instance: HostInstance,
): boolean {
  return payload.roomId === roomId && isSameInstance(hostInstanceOf(payload), instance);
}

/** 一則 Gossip payload 的形狀：走訪的節點數、巢狀深度與最長字串的 UTF-8 位元組數。 */
export interface GossipShape {
  readonly entries: number;
  readonly depth: number;
  readonly longestString: number;
}

/** 量測 payload 的形狀：根的深度為 0，每進一層加 1；含有 JSON 以外的值時為 null。 */
export function gossipShapeOf(root: unknown): GossipShape | null {
  let entries = 0;
  let depth = 0;
  let longestString = 0;
  const encoder = new TextEncoder();
  for (let level: unknown[] = [root]; level.length > 0;) {
    const next: unknown[] = [];
    for (const value of level) {
      if (typeof value === 'string')
        longestString = Math.max(longestString, encoder.encode(value).byteLength);
      else if (Array.isArray(value)) for (const child of value) next.push(child);
      else if (isRecord(value)) for (const child of Object.values(value)) next.push(child);
      else if (value !== null && typeof value !== 'boolean' && !Number.isFinite(value)) return null;
    }
    entries += next.length;
    if (next.length > 0) depth++;
    level = next;
  }
  return { entries, depth, longestString };
}

/** payload 的形狀在 Gossip 封包的節點數、深度與字串長度上限內。 */
export function fitsGossipShape(payload: unknown): boolean {
  const shape = gossipShapeOf(payload);
  return (
    shape !== null &&
    shape.entries <= Network.peerDiscovery.GOSSIP_PAYLOAD_MAX_ENTRIES &&
    shape.depth <= Network.peerDiscovery.GOSSIP_PAYLOAD_MAX_DEPTH &&
    shape.longestString <= Network.peerDiscovery.GOSSIP_STRING_MAX_BYTES
  );
}
