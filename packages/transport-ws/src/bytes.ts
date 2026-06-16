/**
 * Normalize the many shapes a WebSocket "message" can take (string, ArrayBuffer,
 * Node Buffer, or a Buffer[] fragment list) into a single Uint8Array.
 * Browser-safe: uses only `TextEncoder` and standard typed arrays.
 */
export function toBytes(data: unknown): Uint8Array | null {
  if (typeof data === 'string') return new TextEncoder().encode(data);
  if (data instanceof Uint8Array) return data; // includes Node Buffer
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  if (Array.isArray(data)) {
    const parts = data.map((d) =>
      d instanceof Uint8Array ? d : new Uint8Array(d as ArrayBufferLike),
    );
    const total = parts.reduce((n, p) => n + p.byteLength, 0);
    const out = new Uint8Array(total);
    let off = 0;
    for (const p of parts) {
      out.set(p, off);
      off += p.byteLength;
    }
    return out;
  }
  return null;
}
