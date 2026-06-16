import type { WireMessage } from './messages';

/**
 * Wire (de)serializer. Pluggable so the format can evolve (msgpack/CBOR) without
 * touching the protocol. v1 defaults to JSON for debuggability; a MessagePack
 * codec is a drop-in upgrade once wire size is profiled (see plan, M2).
 */
export interface Codec {
  readonly name: string;
  encode(msg: WireMessage): Uint8Array;
  decode(bytes: Uint8Array): WireMessage;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const jsonCodec: Codec = {
  name: 'json',
  encode(msg) {
    return encoder.encode(JSON.stringify(msg));
  },
  decode(bytes) {
    return JSON.parse(decoder.decode(bytes)) as WireMessage;
  },
};
