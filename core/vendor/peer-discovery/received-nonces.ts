/**
 * 一個來源的 nonce 去重紀錄：以本機收到的單調時間淘汰，容量滿時淘汰最早收到的一筆。
 */
import { Network } from '@open4wd/system-constants';
import { lowercaseHex } from '../encoding/bytes';
import type { MonotonicMs } from '../security/protocol-stamps';
import { ROOM_CHALLENGE_VALID_MS } from './challenge-freshness';

/** 有界的 nonce 去重紀錄。 */
export class ReceivedNonces {
  /** nonce 對應第一次收到的時間；依收到的先後排列。 */
  readonly #received = new Map<string, MonotonicMs>();

  constructor(readonly limit: number = Network.peerDiscovery.GOSSIP_NONCES_PER_SOURCE_MAX) {
    if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('limit 必須是正整數');
  }

  /** 收錄一個已驗證訊息的 nonce；保留期間內收過同一個時回傳 false，第一次收到的時間不變。 */
  admit(nonce: Uint8Array, now: MonotonicMs): boolean {
    this.#dropExpired(now);
    const key = lowercaseHex(nonce);
    if (this.#received.has(key)) return false;
    if (this.#received.size >= this.limit) {
      const [oldest] = this.#received.keys();
      this.#received.delete(oldest!);
    }
    this.#received.set(key, now);
    return true;
  }

  /** 保留中的筆數；含上次收錄之後才滿保留期間的紀錄。 */
  get size(): number {
    return this.#received.size;
  }

  /** 在 now 沒有保留期間內的紀錄。 */
  isIdle(now: MonotonicMs): boolean {
    this.#dropExpired(now);
    return this.#received.size === 0;
  }

  /** 移除滿保留期間的紀錄。 */
  #dropExpired(now: MonotonicMs): void {
    for (const [held, receivedAt] of this.#received)
      if (now - receivedAt >= ROOM_CHALLENGE_VALID_MS) this.#received.delete(held);
  }
}
