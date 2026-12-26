/**
 * 簽署者序號：同一身分的訊息序號、入房序號與聊天序號共用的嚴格遞增計數。序號一段一段向持久儲存預留，預留成功之後才
 * 使用；使用中的紀錄只在記憶體。
 */
import type { PeerId } from '@open4wd/interfaces';
import type { RandomId, SignerStamp } from './protocol-stamps';

/** 一次預留的序號數量。 */
export const SIGNER_SEQUENCE_RANGE_SIZE = 256;

/** 剩餘序號不多於這個數量時在背景預留下一段。 */
export const SIGNER_SEQUENCE_LOW_WATER = 64;

/** 一段已寫入持久儲存、只由取得者使用的序號：first 到 last，含兩端。 */
export interface SignerSequenceRange {
  readonly incarnation: RandomId;
  readonly first: number;
  readonly last: number;
}

/** 序號預留的持久儲存。 */
export interface SignerSequenceStore {
  /**
   * 以單一交易預留 size 個大於 above 的序號，寫入完成後才 resolve。同一身分每次預留的範圍互不重疊；沒有紀錄時產生新的
   * incarnation。
   */
  reserve(peerId: PeerId, size: number, above: number): Promise<SignerSequenceRange>;
}

/** 沒有可用的序號，而且預留沒有完成；cause 為儲存的錯誤。 */
export class SignerSequenceUnavailableError extends Error {
  constructor(cause: unknown) {
    super('signer sequence reservation failed', { cause });
    this.name = 'SignerSequenceUnavailableError';
  }
}

/** 頭尾都是安全整數、開頭大於 above、結尾不小於開頭。 */
const isUsable = ({ first, last }: SignerSequenceRange, above: number): boolean =>
  Number.isSafeInteger(first) && Number.isSafeInteger(last) && first > above && last >= first;

/** 一個分頁對一個身分的簽署者序號。 */
export class SignerSequence {
  /** 已預留的序號，依使用的先後排列。 */
  #ranges: SignerSequenceRange[] = [];
  /** 進行中的預留。 */
  #pending: Promise<void> | null = null;

  constructor(
    /** 序號預留的持久儲存。 */
    private readonly store: SignerSequenceStore,
    /** 使用這份序號的節點身分。 */
    private readonly peerId: PeerId,
  ) {}

  /** 建立並預留第一段。 */
  static async open(store: SignerSequenceStore, peerId: PeerId): Promise<SignerSequence> {
    const sequence = new SignerSequence(store, peerId);
    await sequence.#reserve(0);
    return sequence;
  }

  /** 已預留而未使用的序號數量。 */
  get remaining(): number {
    return this.#ranges.reduce((total, { first, last }) => total + last - first + 1, 0);
  }

  /**
   * 取下一個大於 above 的序號，不大於 above 的已預留序號略過；沒有可用的序號時等候預留。
   *
   * @throws above 不是安全整數時拋出 RangeError，已預留的序號不變。
   * @throws 預留失敗時拋出 SignerSequenceUnavailableError；之後的呼叫會重新預留。
   */
  async take(above = 0): Promise<SignerStamp> {
    if (!Number.isSafeInteger(above)) throw new RangeError('above must be a safe integer');
    for (;;) {
      const stamp = this.#draw(above);
      if (stamp !== null) {
        // 背景預留的失敗由用完之後的下一次取用回報。
        if (this.remaining <= SIGNER_SEQUENCE_LOW_WATER) this.#reserve(0).catch(() => undefined);
        return stamp;
      }
      await this.#reserve(above);
    }
  }

  /** 由已預留的序號取第一個大於 above 的；沒有時為 null。 */
  #draw(above: number): SignerStamp | null {
    this.#ranges = this.#ranges.filter(({ last }) => last > above);
    const [range, ...rest] = this.#ranges;
    if (range === undefined) return null;
    const signerSeq = Math.max(range.first, above + 1);
    const left = { ...range, first: signerSeq + 1 };
    this.#ranges = left.first > left.last ? rest : [left, ...rest];
    return { incarnation: range.incarnation, signerSeq };
  }

  /** 預留一段；同時只有一次進行中的預留，進行中時等候同一次。 */
  #reserve(above: number): Promise<void> {
    this.#pending ??= this.#load(above).finally(() => {
      this.#pending = null;
    });
    return this.#pending;
  }

  /** 向儲存預留並收下大於 above 的一段。 */
  async #load(above: number): Promise<void> {
    try {
      const range = await this.store.reserve(this.peerId, SIGNER_SEQUENCE_RANGE_SIZE, above);
      if (!isUsable(range, above)) throw new RangeError('signer sequence range is invalid');
      this.#ranges.push(range);
    } catch (error) {
      throw new SignerSequenceUnavailableError(error);
    }
  }
}
