// Clock & scheduling seams
export type { Clock, Scheduler, Millis, Cancel } from './clock/clock';
export { systemClock, systemScheduler } from './clock/clock';
export { ClockSync } from './clock/sync';
export type { SyncSample, ClockSyncOptions } from './clock/sync';

// Transport seam
export type { Transport, PeerId, IncomingMessage, Unsubscribe } from './transport/transport';

// Protocol
export type {
  PlayerId,
  ChannelId,
  RoundId,
  Qos,
  ChannelDef,
  Identity,
  PlayerInfo,
} from './protocol/types';
export { CTRL_CHANNEL, HOST_SENDER } from './protocol/types';
export type { Codec } from './protocol/codec';
export { jsonCodec } from './protocol/codec';
export type {
  WireMessage,
  WireMessageType,
  BuzzerResultEntry,
} from './protocol/messages';

// Ordering / buzzer
export { BuzzerRound } from './ordering/buzzer';
export type { BuzzerRoundOptions } from './ordering/buzzer';

// Sessions
export { Host, createHost } from './session/host';
export type { HostOptions, HostEvents, HostEvent } from './session/host';
export { Client, joinSession } from './session/client';
export type {
  ClientOptions,
  ClientEvents,
  ClientEvent,
  ClientSyncOptions,
} from './session/client';

// Utilities
export { Emitter } from './util/emitter';
export type { Listener } from './util/emitter';
export { randomId, makeRoomCode, hash32 } from './util/ids';
