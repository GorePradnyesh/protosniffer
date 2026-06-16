import type { Millis } from '../clock/clock';

export type PlayerId = string;
export type ChannelId = string;
export type RoundId = string;

/**
 * Quality of service for an event channel.
 * - `reliable-ordered`: every message arrives, in order (buzzers, lobby, state).
 * - `unreliable-sequenced`: latest-wins; out-of-order/stale messages are dropped
 *   (cursor positions, gyroscope). Maps to an unreliable transport lane when one
 *   is available; over WebSocket it degrades gracefully to app-layer stale-drop.
 */
export type Qos = 'reliable-ordered' | 'unreliable-sequenced';

/** Reserved transport channel for protocol control messages. */
export const CTRL_CHANNEL: ChannelId = '$ctrl';

/** Synthetic sender id for events the host originates itself. */
export const HOST_SENDER: PlayerId = '$host';

export interface ChannelDef {
  id: ChannelId;
  qos: Qos;
}

/** App-defined player identity. `name` is required; everything else is free-form. */
export interface Identity {
  name: string;
  color?: string;
  [key: string]: unknown;
}

export interface PlayerInfo {
  id: PlayerId;
  identity: Identity;
  ready: boolean;
}

export type { Millis };
