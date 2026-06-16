import type { ChannelDef } from '@protosniffer/core';

/** Game identity — must match between host and clients (handshake gate). */
export const GAME = { name: 'drawing-party', protocolVersion: 1 };

/** Channel ids used by the app. */
export const CH = {
  CURSOR: 'cursor',
  STROKE: 'stroke',
  CONTROL: 'control',
} as const;

/** Channel QoS definitions — authoritative on the host, learned by clients. */
export const CHANNELS: ChannelDef[] = [
  { id: CH.CURSOR, qos: 'unreliable-sequenced' }, // high-frequency, latest-wins
  { id: CH.STROKE, qos: 'reliable-ordered' }, // every stroke must arrive
  { id: CH.CONTROL, qos: 'reliable-ordered' }, // round control / clear
];

export const INITIAL_STATE: Record<string, unknown> = {
  phase: 'lobby',
  prompt: null,
  round: 0,
};

export const PROMPTS = [
  'a cat astronaut',
  'a haunted house',
  'a pizza party',
  'a robot dancing',
  "a dragon's breakfast",
  'a city underwater',
];
