/**
 * 把一個已建立的 libp2p 節點掛到 Helia：Helia 上的 `libp2p` 欄位就是這個節點，Helia 啟動時
 * 登錄以該節點查找內容與節點的路由並啟動節點，Helia 停止時一併停止節點。
 */

/** 掛載時使用的 libp2p 節點生命週期。 */
export interface AttachableLibp2p {
  /** 啟動節點；對已啟動的節點呼叫不產生變化。 */
  start(): Promise<void> | void;
  /** 停止節點。 */
  stop(): Promise<void> | void;
}

/** 掛載時使用的 Helia 介面：路由登錄與隨啟停執行的擴充。 */
export interface Libp2pAttachableHelia {
  /** 指定名稱的路由是否已登錄。 */
  hasRouter(name: string): boolean;
  /** 登錄一個路由。 */
  addRouter(router: never): void;
  /** 登錄隨 Helia 啟動與停止執行的擴充。 */
  addMixin(mixin: {
    name: string;
    start?(helia: never): Promise<void> | void;
    stop?(helia: never): Promise<void> | void;
  }): void;
}

/** 以 libp2p 節點建立的 Helia 路由所用的名稱（與 `@helia/libp2p` 的路由同名）。 */
export const LIBP2P_ROUTER_NAME = 'libp2p-router';

/**
 * 把 libp2p 節點掛到 Helia。
 *
 * @param helia 未啟動的 Helia。
 * @param libp2p 要掛上的 libp2p 節點。
 * @param createRouter 以 libp2p 節點建立 Helia 路由的函式（`@helia/libp2p/light` 的 `libp2pRouting`）。
 * @returns 同一個 Helia 物件，帶有 `libp2p` 欄位。
 */
export function attachLibp2p<H extends Libp2pAttachableHelia, N extends AttachableLibp2p>(
  helia: H,
  libp2p: N,
  createRouter: (libp2p: N) => unknown,
): H & { libp2p: N } {
  Object.defineProperty(helia, 'libp2p', { value: libp2p, enumerable: true, configurable: true });
  helia.addMixin({
    name: 'libp2p',
    start: async () => {
      if (!helia.hasRouter(LIBP2P_ROUTER_NAME)) helia.addRouter(createRouter(libp2p) as never);
      await libp2p.start();
    },
    stop: async () => {
      await libp2p.stop();
    },
  });
  return helia as H & { libp2p: N };
}
