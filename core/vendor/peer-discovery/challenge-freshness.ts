/**
 * 題目、回帶與紀錄逾期的判定：時間一律是本機單調時鐘量到的「產生或收到之後過了多久」。
 */
import type { PeerId } from '@open4wd/interfaces';
import type { MonotonicMs, RandomId } from '../security/protocol-stamps';
import { ROOM_PRESENCE_LEASE_TTL_MS, ROOM_REANNOUNCE_INTERVAL_MS } from './room-discovery';

/** 一則訊息的回帶筆數上限。 */
export const ROOM_ECHOES_MAX = 16;

/** 公告與租約從收到起算的有效時間上限。 */
export const ROOM_RECORD_TTL_MAX_MS = ROOM_PRESENCE_LEASE_TTL_MS;

/** 更換題目的間隔：等於公告與租約的重發間隔。 */
export const ROOM_CHALLENGE_ROTATE_MS = ROOM_REANNOUNCE_INTERVAL_MS;

/** 自己出的題目與一次直接確認的有效時間：租約的有效時間加一次重發間隔。 */
export const ROOM_CHALLENGE_VALID_MS = ROOM_RECORD_TTL_MAX_MS + ROOM_CHALLENGE_ROTATE_MS;

/** 敲門專用題目的有效時間；與房間合併保留一個合併群組的上限 MERGE_STAGE_HOLD_MS 同值，由測試核對。 */
export const KNOCK_CHALLENGE_VALID_MS = 40_000;

/** 回帶一位收訊者出過的題目。 */
export interface ChallengeEcho {
  to: PeerId;
  challenge: RandomId;
}

/** 本機出過的一個題目。 */
export interface IssuedChallenge {
  readonly value: RandomId;
  readonly issuedAt: MonotonicMs;
  /** 從產生起算的有效時間。 */
  readonly validMs: number;
}

/** value 是本機出過、而且還在有效時間內的題目。 */
export function isLiveChallenge(
  issued: readonly IssuedChallenge[],
  value: RandomId,
  now: MonotonicMs,
): boolean {
  return issued.some(
    (challenge) => challenge.value === value && now - challenge.issuedAt < challenge.validMs,
  );
}

/** 訊息的回帶中有一筆寄給 self，而且是 self 有效期內的題目。 */
export function answersChallenge(
  echoes: readonly ChallengeEcho[] | undefined,
  self: PeerId,
  issued: readonly IssuedChallenge[],
  now: MonotonicMs,
): boolean {
  return (echoes ?? []).some(
    ({ to, challenge }) => to === self && isLiveChallenge(issued, challenge, now),
  );
}

/** 公告或租約逾期的單調時間：從收到起算，取訊息所載的有效時間與上限中較短者。 */
export function expiresAt(receivedAt: MonotonicMs, ttl: number): MonotonicMs {
  return (receivedAt + Math.min(ttl, ROOM_RECORD_TTL_MAX_MS)) as MonotonicMs;
}

/** 公告或租約在 now 已逾期。 */
export function isExpired(receivedAt: MonotonicMs, ttl: number, now: MonotonicMs): boolean {
  return now >= expiresAt(receivedAt, ttl);
}

/** 已確認：最近一次直接確認還在有效時間內。 */
export function isConfirmed(confirmedAt: MonotonicMs | null, now: MonotonicMs): boolean {
  return confirmedAt !== null && now - confirmedAt < ROOM_CHALLENGE_VALID_MS;
}

/**
 * 直接確認的依據：回帶、收到當時通過身分驗證的連線、目前房主經房間連線作證，以及這個分頁自己發布。
 */
export type ConfirmationBasis = 'echo' | 'link' | 'host' | 'local';

/**
 * 收到同一份計數的下一則訊息之後的確認時間：有直接依據時為這一則的收到時間，沒有時沿用原值。confirmedAt 為 null 代表
 * 沒有直接確認過。
 */
export function confirmedAtAfter(
  confirmedAt: MonotonicMs | null,
  basis: ConfirmationBasis | null,
  receivedAt: MonotonicMs,
): MonotonicMs | null {
  return basis === null ? confirmedAt : receivedAt;
}
