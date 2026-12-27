/**
 * 房主繼任的簽名事實：繼任名冊、房主承認的格式，以及接任憑據。
 */
import type { PeerId } from '@open4wd/interfaces';
import { Protocol } from '@open4wd/system-constants';
import type { RoomId } from '../room-identity';
import {
  BASIS_FIELD,
  digestOf,
  hasMatchingBasis,
  HOST_FIELDS,
  isClosed,
  isCount,
  isDigest,
  isPeer,
  isRoom,
  isSequence,
  listOf,
  oneOf,
  type Digest,
  type HostInstanceRef,
  type RandomId,
} from './protocol-values';

/** 名冊上的一位成員。 */
export interface RosterMember {
  peerId: PeerId;
  /** 這位成員目前這次成員資格的入房序號，由他本人產生。 */
  joinSeq: number;
}

/** 房主簽署的繼任名冊；名單每次變動都重簽。 */
export interface RoomSuccessionRosterPayload extends HostInstanceRef {
  type: 'room-succession-roster';
  roomId: RoomId;
  /** 同一次接任內嚴格遞增。 */
  rosterSeq: number;
  /** 同一次接任內不遞減；移出成員時加 1。 */
  exclusionSeq: number;
  /** 參賽者依進房順序排列，含房主。 */
  members: RosterMember[];
}

/** 參賽者簽給房主一次接任的承認。 */
export interface RoomHostAckPayload extends HostInstanceRef {
  type: 'room-host-ack';
  roomId: RoomId;
  /** 簽署承認的成員。 */
  peerId: PeerId;
  /** 與這次入房請求、房主名冊上本人的值相同。 */
  joinSeq: number;
  /** 簽署當時看過的、hostPeerId 在同一房號簽過的承認中入房序號最大一份的摘要；沒有看過時省略。 */
  seenAck?: Digest;
}

/** 名冊 payload 的封閉 schema：名單 1 至每場人數上限位、身分不重複且含簽署的房主。 */
export function isRosterPayload(value: unknown): value is RoomSuccessionRosterPayload {
  const member = (entry: unknown): boolean =>
    isClosed(entry, { peerId: isPeer, joinSeq: isSequence });
  if (
    !isClosed(
      value,
      {
        ...HOST_FIELDS,
        type: oneOf('room-succession-roster'),
        roomId: isRoom,
        rosterSeq: isCount,
        exclusionSeq: isCount,
        members: listOf(member, Protocol.matchmaking.PLAYERS_PER_RACE_MAX),
      },
      BASIS_FIELD,
    ) ||
    !hasMatchingBasis(value)
  )
    return false;
  const people = (value['members'] as RosterMember[]).map(({ peerId }) => peerId);
  return new Set(people).size === people.length && people.includes(value['hostPeerId'] as PeerId);
}

/** 房主承認 payload 的封閉 schema：成員與房主是不同的身分。 */
export function isHostAckPayload(value: unknown): value is RoomHostAckPayload {
  return (
    isClosed(
      value,
      {
        ...HOST_FIELDS,
        type: oneOf('room-host-ack'),
        roomId: isRoom,
        peerId: isPeer,
        joinSeq: isSequence,
      },
      { ...BASIS_FIELD, seenAck: isDigest },
    ) &&
    hasMatchingBasis(value) &&
    value['peerId'] !== value['hostPeerId']
  );
}

/** 一次接任的憑據所涵蓋的內容。 */
export interface TakeoverTerms {
  readonly roomId: RoomId;
  readonly successor: PeerId;
  /** 接任後的世代：前任世代加 1。 */
  readonly hostEpoch: number;
  /** 接任所憑的前任名冊的摘要。 */
  readonly rosterDigest: Digest;
  readonly rank: number;
  readonly takeoverId: RandomId;
}

/** 一次接任的憑據。前任是哪一次接任由名冊摘要涵蓋。 */
export function takeoverBasisOf(terms: TakeoverTerms): Digest {
  const { roomId, successor, hostEpoch, rosterDigest, rank, takeoverId } = terms;
  return digestOf({
    domain: 'open4wd-room-takeover',
    version: 1,
    roomId,
    successor,
    hostEpoch,
    rosterDigest,
    rank,
    takeoverId,
  });
}
