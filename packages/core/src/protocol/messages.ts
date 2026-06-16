import type {
  ChannelDef,
  ChannelId,
  Identity,
  Millis,
  PlayerId,
  PlayerInfo,
  RoundId,
} from './types';

// --- Handshake ---------------------------------------------------------------

export interface HelloMsg {
  t: 'hello';
  protocolVersion: number;
  game: string;
  identity: Identity;
}

export interface WelcomeMsg {
  t: 'welcome';
  protocolVersion: number;
  playerId: PlayerId;
  channels: ChannelDef[];
  roster: PlayerInfo[];
  state: unknown;
  stateRev: number;
}

export interface RejectMsg {
  t: 'reject';
  reason: string;
}

// --- Clock sync (SNTP-style) -------------------------------------------------

export interface TimeReqMsg {
  t: 'time-req';
  id: number;
  t0: Millis; // client send time
}

export interface TimeRespMsg {
  t: 'time-resp';
  id: number;
  t0: Millis; // echoed client send time
  t1: Millis; // host receive time
  t2: Millis; // host send time
}

// --- Lobby / roster ----------------------------------------------------------

export interface ReadyMsg {
  t: 'ready';
  ready: boolean;
}

export interface RosterMsg {
  t: 'roster';
  roster: PlayerInfo[];
}

// --- App events --------------------------------------------------------------

/** Client -> host: an application event on a channel, stamped in session time. */
export interface EventMsg {
  t: 'event';
  channel: ChannelId;
  seq: number;
  stamp: Millis;
  payload: unknown;
}

/** Host -> clients: an ordered re-broadcast of an event. */
export interface EventBroadcastMsg {
  t: 'evt';
  from: PlayerId;
  channel: ChannelId;
  seq: number;
  stamp: Millis;
  order: number; // host-assigned global order
  payload: unknown;
}

// --- Replicated state --------------------------------------------------------

export interface StateSnapshotMsg {
  t: 'state';
  rev: number;
  state: unknown;
}

export interface StateDeltaMsg {
  t: 'state-delta';
  rev: number;
  patch: Record<string, unknown>;
}

// --- Buzzer / race -----------------------------------------------------------

export interface BuzzerOpenMsg {
  t: 'buzz-open';
  roundId: RoundId;
  fairnessWindowMs: Millis;
}

export interface BuzzMsg {
  t: 'buzz';
  roundId: RoundId;
  stamp: Millis; // synced source time of the press
}

export interface BuzzerResultEntry {
  playerId: PlayerId;
  stamp: Millis;
  offsetMs: Millis; // stamp − winner's stamp
  rank: number; // 1-based
  late?: boolean;
}

export interface BuzzerResolvedMsg {
  t: 'buzz-resolved';
  roundId: RoundId;
  ranking: BuzzerResultEntry[];
}

// --- Liveness ----------------------------------------------------------------

export interface PingMsg {
  t: 'ping';
  ts: Millis;
}
export interface PongMsg {
  t: 'pong';
  ts: Millis;
}

export type WireMessage =
  | HelloMsg
  | WelcomeMsg
  | RejectMsg
  | TimeReqMsg
  | TimeRespMsg
  | ReadyMsg
  | RosterMsg
  | EventMsg
  | EventBroadcastMsg
  | StateSnapshotMsg
  | StateDeltaMsg
  | BuzzerOpenMsg
  | BuzzMsg
  | BuzzerResolvedMsg
  | PingMsg
  | PongMsg;

export type WireMessageType = WireMessage['t'];
