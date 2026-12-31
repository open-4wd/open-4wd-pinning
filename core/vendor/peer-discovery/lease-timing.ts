/** 房間公告與成員租約的時間。 */

/** 房主端週期重公告的間隔（每 30s 重新公告覆蓋 ttl、同間隔掃過期） */
export const ROOM_REANNOUNCE_INTERVAL_MS = 30_000;

/** 公告／presence lease：涵蓋一分鐘級背景節流再保留一次喚醒與網路延遲餘裕。 */
export const ROOM_PRESENCE_LEASE_TTL_MS = 4 * ROOM_REANNOUNCE_INTERVAL_MS;
