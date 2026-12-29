/**
 * GossipSub topics 與 payload admission。房間文字聊天走 DataChannel；賽中溝通只走
 * participant 原簽章圖示訊息，UGC 目錄由 ledger 推導、不走 gossip。
 * 發現層訊息為 ephemeral（不入帳本、不參與共識推導）。
 */
import type { PeerId } from '@open4wd/interfaces';
import { Network, Protocol } from '@open4wd/system-constants';
import type { ChainId } from '../ledger';
import { chainIdFromLedgerAddress } from '../ledger';
import { isSignalingScope, normalizeSignalMessage } from '../signaling-service/signal-envelope';

/** 已由 TopicNamespace allowlist 建立或驗證的 GossipSub topic。 */
export type Topic = string & { readonly __open4wdTopic: unique symbol };

/**
 * 單一 chain 的 GossipSub wire namespace。
 * grammar：/open4wd/<full-canonical-CID>/topic/v1[/scope]。
 */
export interface TopicNamespace {
  readonly chainId: ChainId;
  readonly rooms: Topic;
  signaling(scope: string): Topic;
  isAllowed(topic: string): topic is Topic;
  isValidPayload(topic: Topic, payload: unknown): boolean;
}

/** rooms topic 的 payload 格式檢查；由定義房間訊息的一層提供。 */
export type RoomPayloadCheck = (payload: unknown) => boolean;

/** 為單一 chain 建立封閉的 rooms 與 signaling topic namespace；rooms 的內容以 isRoomPayload 檢查。 */
export function createTopicNamespace(
  chainId: ChainId,
  isRoomPayload: RoomPayloadCheck,
): TopicNamespace {
  const root = `/open4wd/${chainId}`;
  const rooms = `${root}/rooms/v1` as Topic;
  const signalingPrefix = `${root}/signaling/v1/`;
  const signalingScope = (topic: string): string | null =>
    topic.startsWith(signalingPrefix)
      ? validSignalingScope(topic.slice(signalingPrefix.length))
      : null;
  const namespace: TopicNamespace = {
    chainId,
    rooms,
    signaling(scope) {
      if (!isSignalingScope(scope)) throw new RangeError(`invalid signaling scope: ${scope}`);
      return `${signalingPrefix}${scope}` as Topic;
    },
    isAllowed(topic): topic is Topic {
      return topic === rooms || signalingScope(topic) !== null;
    },
    isValidPayload(topic, payload) {
      if (!hasBoundedShape(payload)) return false;
      if (topic === rooms) return isRoomPayload(payload);
      const scope = signalingScope(topic);
      return scope !== null && isSignalingPayload(scope, payload);
    },
  };
  return Object.freeze(namespace);
}

/** 從 OrbitDB ledger address 推導 chain-bound GossipSub namespace。 */
export function topicNamespaceFromLedgerAddress(
  ledgerAddress: string,
  isRoomPayload: RoomPayloadCheck,
): TopicNamespace {
  return createTopicNamespace(chainIdFromLedgerAddress(ledgerAddress), isRoomPayload);
}

/** 繼任證明附帶的系譜代數上限。 */
export const ROOM_SUCCESSION_LINEAGE_MAX = 4;

/** 一則公告附帶的房主承認份數上限：同一名冊上房主以外的成員數。 */
export const ROOM_ANNOUNCE_ACKS_MAX = Protocol.matchmaking.PLAYERS_PER_RACE_MAX - 1;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isBoundedString(value: unknown, maxChars: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maxChars;
}

function hasBoundedShape(root: unknown): boolean {
  let entries = 0;
  const stack: { value: unknown; depth: number }[] = [{ value: root, depth: 0 }];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current.depth > Network.peerDiscovery.GOSSIP_PAYLOAD_MAX_DEPTH) return false;
    const value = current.value;
    if (typeof value === 'string') {
      if (
        new TextEncoder().encode(value).byteLength > Network.peerDiscovery.GOSSIP_STRING_MAX_BYTES
      )
        return false;
      continue;
    }
    if (
      value === null ||
      typeof value === 'boolean' ||
      (typeof value === 'number' && Number.isFinite(value))
    )
      continue;
    if (typeof value !== 'object' || value instanceof Uint8Array) return false;
    const children = Array.isArray(value) ? value : Object.values(value as Record<string, unknown>);
    entries += children.length;
    if (entries > Network.peerDiscovery.GOSSIP_PAYLOAD_MAX_ENTRIES) return false;
    for (const child of children) stack.push({ value: child, depth: current.depth + 1 });
  }
  return true;
}

function isPeerId(value: unknown): value is PeerId {
  return isBoundedString(value, Protocol.security.P2P_MESSAGE_SIGNER_MAX_CHARS);
}

/** offer 或 answer：通過信令訊息的格式檢查且種類是 sdp-offer 或 sdp-answer。 */
function isSdpSignalMessage(value: unknown): boolean {
  const normalized = normalizeSignalMessage(value);
  return (
    normalized.ok &&
    (normalized.value.type === 'sdp-offer' || normalized.value.type === 'sdp-answer')
  );
}

/** 合併候選的一筆：恰好有 candidate、sdpMid、sdpMLineIndex、usernameFragment 四個欄位。 */
const ICE_CANDIDATE_ENTRY_KEYS = ['candidate', 'sdpMid', 'sdpMLineIndex', 'usernameFragment'];

/**
 * 合併候選：1 到 GOSSIP_ICE_CANDIDATES_PER_MESSAGE_MAX 筆，每筆恰好有四個欄位，且各自通過單筆 ICE
 * candidate 的格式檢查（candidate 為非空字串、長度與型別上限照單筆標準）。
 */
export function isIceCandidateBatch(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= Network.peerDiscovery.GOSSIP_ICE_CANDIDATES_PER_MESSAGE_MAX &&
    value.every(
      (entry) =>
        isRecord(entry) &&
        Object.keys(entry).length === ICE_CANDIDATE_ENTRY_KEYS.length &&
        ICE_CANDIDATE_ENTRY_KEYS.every((key) => key in entry) &&
        normalizeSignalMessage({ type: 'ice-candidate', candidate: entry }).ok,
    )
  );
}

function validSignalingScope(scope: string): string | null {
  return isSignalingScope(scope) ? scope : null;
}

/**
 * signaling topic 的 payload：scope 與 topic 相同、收件者為 PeerId，種類為 signal-v1（offer 或 answer）
 * 或 signal-candidates-v1（合併候選）。
 */
function isSignalingPayload(scope: string, payload: unknown): boolean {
  if (!isRecord(payload) || payload['scope'] !== scope || !isPeerId(payload['target']))
    return false;
  if (payload['type'] === 'signal-v1') return isSdpSignalMessage(payload['message']);
  if (payload['type'] === 'signal-candidates-v1') return isIceCandidateBatch(payload['candidates']);
  return false;
}
