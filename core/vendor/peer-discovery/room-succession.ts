/** 房主繼任的共用基礎：Gossip 內嵌簽章（nonce 與簽章以 base64url 字串承載）、名冊的順位與取代規則，以及接任的鍵。 */
import type { PeerId, Signature, SignedPayload } from '@open4wd/interfaces';
import { Protocol } from '@open4wd/system-constants';
import { base64UrlToBytes, bytesToBase64Url } from '../encoding/base64url';
import { verifySignedPayload } from '../key-manager/signed-payload';
import { isHostBasis, type HostInstance } from './protocol-values';
import type {
  RoomHostAckPayload,
  RoomSuccessionRosterPayload,
  RosterMember,
} from './succession-records';

export { base64UrlToBytes, bytesToBase64Url };
export { isHostBasis, type HostInstance };
export type { RoomHostAckPayload, RoomSuccessionRosterPayload };

/**
 * Gossip payload 內嵌的簽章 envelope：欄位與 SignedPayload 相同，nonce 與簽章以正規、不補位的
 * base64url 字串表示。
 */
export interface EmbeddedSigned<T> {
  payload: T;
  /** 毫秒 epoch。 */
  timestamp: number;
  signer: PeerId;
  /** 16 位元組 nonce 的 base64url。 */
  nonce: string;
  /** 64 位元組 Ed25519 簽章的 base64url。 */
  signature: string;
}

/** 公告區保存的房主承認份數上限。 */
export const ROOM_HOST_ACKS_MAX = 64;

/** 字串長度介於 1 與上限之間。 */
function isBoundedString(value: unknown, maxChars: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maxChars;
}

/** 合法的節點身分字串。 */
function isPeerId(value: unknown): value is PeerId {
  return isBoundedString(value, Protocol.security.P2P_MESSAGE_SIGNER_MAX_CHARS);
}

/** 非負安全整數。 */
function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** 純物件（非陣列、非 null）。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 物件恰好只有指定的鍵。 */
function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const own = Object.keys(value);
  return (
    own.length === keys.length &&
    keys.every((key) => Object.prototype.hasOwnProperty.call(value, key))
  );
}

/** 有憑據時帶 hostBasis 欄位的物件；沒有時為空物件。 */
export function hostBasisField(basis: string | undefined): { hostBasis?: string } {
  return basis === undefined ? {} : { hostBasis: basis };
}

/** 內嵌簽章 envelope 的封閉 schema；payload 由呼叫端提供的判斷式檢查。 */
export function isEmbeddedSigned<T>(
  value: unknown,
  isPayload: (payload: unknown) => payload is T,
): value is EmbeddedSigned<T> {
  return (
    isRecord(value) &&
    hasExactKeys(value, ['payload', 'timestamp', 'signer', 'nonce', 'signature']) &&
    isPayload(value['payload']) &&
    isNonNegativeInteger(value['timestamp']) &&
    isPeerId(value['signer']) &&
    base64UrlToBytes(value['nonce'], Protocol.security.P2P_MESSAGE_NONCE_BYTES) !== null &&
    base64UrlToBytes(value['signature'], Protocol.security.ED25519_SIGNATURE_BYTES) !== null
  );
}

/** 將已簽 envelope 轉為可放進 Gossip payload 的內嵌形式，不重新簽署。 */
export function embedSigned<T>(signed: SignedPayload<T>): EmbeddedSigned<T> {
  return {
    payload: signed.payload,
    timestamp: signed.timestamp,
    signer: signed.signer,
    nonce: bytesToBase64Url(signed.nonce),
    signature: bytesToBase64Url(signed.signature),
  };
}

/**
 * 還原內嵌簽章並驗證簽章（不檢查時效、不收錄 nonce）；編碼不正規或簽章不符回傳 null。
 */
export function verifyEmbeddedSigned<T>(embedded: EmbeddedSigned<T>): SignedPayload<T> | null {
  const nonce = base64UrlToBytes(embedded.nonce, Protocol.security.P2P_MESSAGE_NONCE_BYTES);
  const signature = base64UrlToBytes(embedded.signature, Protocol.security.ED25519_SIGNATURE_BYTES);
  if (nonce === null || signature === null) return null;
  const signed: SignedPayload<T> = {
    payload: embedded.payload,
    timestamp: embedded.timestamp,
    nonce,
    signer: embedded.signer,
    signature: signature as Signature,
  };
  try {
    return verifySignedPayload(signed) ? signed : null;
  } catch {
    return null;
  }
}

/** 名冊上的身分，依名冊順序。 */
export function rosterPeers({ members }: { readonly members: readonly RosterMember[] }): PeerId[] {
  return members.map(({ peerId }) => peerId);
}

/**
 * 名冊上排在 predecessor 之後第 rank 位的成員（循環序，rank 從 1 起算）；predecessor 不在名冊或
 * rank 不在 1 到名冊人數減一之間時回傳 null。
 */
export function successorAt(
  members: readonly PeerId[],
  predecessor: PeerId,
  rank: number,
): PeerId | null {
  const start = members.indexOf(predecessor);
  if (start < 0 || !Number.isSafeInteger(rank) || rank < 1 || rank >= members.length) return null;
  return members[(start + rank) % members.length] ?? null;
}

/**
 * payload 可取代手上的名冊 held：手上沒有名冊；held 屬於別的房號或別的房主；或屬於同一位房主，而 payload 的房主世代
 * 較大，或世代相同而出自另一次接任，或同一次接任中名冊序號較大且移出序號不較小。簽署者是不是目前的房主由呼叫端
 * 檢查。
 */
export function replacesRoster(
  payload: RoomSuccessionRosterPayload,
  held: RoomSuccessionRosterPayload | undefined,
): boolean {
  return (
    held === undefined ||
    held.roomId !== payload.roomId ||
    held.hostPeerId !== payload.hostPeerId ||
    held.hostEpoch < payload.hostEpoch ||
    (held.hostEpoch === payload.hostEpoch &&
      (held.hostBasis !== payload.hostBasis ||
        (payload.rosterSeq > held.rosterSeq && payload.exclusionSeq >= held.exclusionSeq)))
  );
}

/** 一次接任的鍵：房主世代，有憑據時附憑據。 */
export function hostKey(host: PeerId, epoch: number, basis?: string): string {
  return `${epoch}:${host}${basis === undefined ? '' : `:${basis}`}`;
}
