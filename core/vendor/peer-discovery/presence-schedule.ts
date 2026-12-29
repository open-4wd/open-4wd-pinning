/**
 * 在線狀態訊息的發布時機：開啟時發布、週期刷新、回前景補刷新與頁面離開。發布依要求的先後逐一進行；內容由使用者提供。
 */
import type { Unsubscribe } from '@open4wd/interfaces';
import { ROOM_REANNOUNCE_INTERVAL_MS } from './lease-timing';

/** 週期刷新的計時器。 */
export interface RoomPresenceTimers {
  setInterval(handler: () => void, milliseconds: number): unknown;
  clearInterval(handle: unknown): void;
}

/** 發布時機使用的內容與通知來源。 */
export interface PresenceSchedulePorts {
  /** 發布目前的公告或租約。 */
  readonly publish: () => Promise<void>;
  /** 頁面離開時發布離開訊息；省略時頁面離開不發布。 */
  readonly depart?: () => Promise<void>;
  /** 刷新間隔與失敗起點使用的時鐘；省略時為牆鐘。 */
  readonly now?: () => number;
  readonly timers?: RoomPresenceTimers;
  /** 頁面前景狀態的通知來源；省略時監聽瀏覽器。 */
  readonly onVisibilityChange?: (handler: (visible: boolean) => void) => Unsubscribe;
  /** 頁面離開的通知來源；省略時不監聽。 */
  readonly onPageHide?: (handler: () => void) => Unsubscribe;
}

const DEFAULT_TIMERS: RoomPresenceTimers = {
  setInterval: (handler, milliseconds) => globalThis.setInterval(handler, milliseconds),
  clearInterval: (handle) =>
    globalThis.clearInterval(handle as ReturnType<typeof globalThis.setInterval>),
};

function onBrowserVisibilityChange(handler: (visible: boolean) => void): Unsubscribe {
  if (typeof document === 'undefined') return () => undefined;
  const listener = (): void => handler(document.visibilityState === 'visible');
  document.addEventListener('visibilitychange', listener);
  return () => document.removeEventListener('visibilitychange', listener);
}

/** 一個在線狀態的發布時機。 */
export class PresenceSchedule {
  /** 週期刷新的計時器實作。 */
  readonly #timers: RoomPresenceTimers;
  /** 週期刷新的計時器。 */
  readonly #interval: unknown;
  /** 解除前景狀態與頁面離開的監聽。 */
  readonly #releases: readonly Unsubscribe[];
  /** 最後一次要求的發布；之後的發布排在它完成之後。 */
  #pending: Promise<void> = Promise.resolve();
  /** 回前景可以再次刷新的最早時間。 */
  #nextRefreshAt = Number.NEGATIVE_INFINITY;
  /** 目前這一連串發布失敗中第一次失敗的時間；最近一次成功時為 null。 */
  #failingSince: number | null = null;
  /** 停止之後為 true。 */
  #stopped = false;

  constructor(
    /** 發布的內容與通知來源。 */
    private readonly ports: PresenceSchedulePorts,
  ) {
    this.#timers = ports.timers ?? DEFAULT_TIMERS;
    this.#interval = this.#timers.setInterval(() => {
      this.refresh(true).catch(() => undefined);
    }, ROOM_REANNOUNCE_INTERVAL_MS);
    const watchVisibility = ports.onVisibilityChange ?? onBrowserVisibilityChange;
    this.#releases = [
      watchVisibility((visible) => {
        if (visible) this.refresh().catch(() => undefined);
      }),
      ports.onPageHide?.(() => {
        this.#depart().catch(() => undefined);
      }) ?? ((): void => undefined),
    ];
  }

  get stopped(): boolean {
    return this.#stopped;
  }

  /** 公告或租約連續發布失敗時第一次失敗的時間；最近一次成功時為 null。 */
  get failingSince(): number | null {
    return this.#failingSince;
  }

  /**
   * 發布一次，排在進行中的發布之後；停止後不發布。force 為 false 時，距上一次刷新未滿一個間隔就不發布，回傳目前最後一次的
   * 發布。
   */
  refresh(force = false): Promise<void> {
    if (this.#stopped) return this.#pending;
    const requestedAt = this.#now();
    if (!force && requestedAt < this.#nextRefreshAt) return this.#pending;
    this.#nextRefreshAt = requestedAt + ROOM_REANNOUNCE_INTERVAL_MS;
    return this.#enqueue(async () => {
      try {
        await this.ports.publish();
      } catch (error) {
        this.#failingSince ??= this.#now();
        throw error;
      }
      this.#failingSince = null;
    });
  }

  /** 停止刷新並解除監聽，每一項各自進行；回傳進行中的發布，不論成敗都會完成。 */
  stop(): Promise<void> {
    this.#stopped = true;
    const releases = [() => this.#timers.clearInterval(this.#interval), ...this.#releases];
    for (const release of releases) {
      try {
        release();
      } catch {
        // 一項釋放失敗時，其餘照常釋放。
      }
    }
    return this.#pending.catch(() => undefined);
  }

  /** 頁面離開：發布離開訊息；下一次刷新之前回到前景時立即刷新。 */
  #depart(): Promise<void> {
    const { depart } = this.ports;
    if (this.#stopped || depart === undefined) return Promise.resolve();
    this.#nextRefreshAt = Number.NEGATIVE_INFINITY;
    return this.#enqueue(depart);
  }

  /** 排在最後一次要求之後執行；輪到時已停止就不執行。 */
  #enqueue(work: () => Promise<void>): Promise<void> {
    this.#pending = this.#pending
      .catch(() => undefined)
      .then(() => (this.#stopped ? undefined : work()));
    return this.#pending;
  }

  /** 刷新間隔與失敗起點使用的目前時間。 */
  #now(): number {
    return (this.ports.now ?? Date.now)();
  }
}
