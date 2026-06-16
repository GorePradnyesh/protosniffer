let counter = 0;

/** Reasonably-unique id for in-process use (player ids, request ids). */
export function randomId(prefix = ''): string {
  const rnd = Math.floor(Math.random() * 0xffffffff) >>> 0;
  const seq = (counter = (counter + 1) >>> 0);
  return `${prefix}${rnd.toString(16).padStart(8, '0')}${seq.toString(16)}`;
}

// Crockford-ish alphabet without ambiguous chars (no 0/O/1/I).
const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Short human-friendly room code, e.g. "ABCD". */
export function makeRoomCode(len = 4): string {
  let s = '';
  for (let i = 0; i < len; i++) {
    s += ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)] ?? 'A';
  }
  return s;
}

/** Deterministic 32-bit FNV-1a hash — used for stable, reproducible tie-breaks. */
export function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
