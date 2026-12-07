/** Little-endian readers and writers over plain byte arrays. */

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength)

export const readU8 = (b: Uint8Array, at: number) => b[at]
export const readU16 = (b: Uint8Array, at: number) => view(b).getUint16(at, true)
export const readU32 = (b: Uint8Array, at: number) => view(b).getUint32(at, true)
export const readI32 = (b: Uint8Array, at: number) => view(b).getInt32(at, true)
export const readU64 = (b: Uint8Array, at: number) => view(b).getBigUint64(at, true)
export const readI64 = (b: Uint8Array, at: number) => view(b).getBigInt64(at, true)

export function u16le(n: number): Uint8Array {
  const out = new Uint8Array(2)
  view(out).setUint16(0, n, true)
  return out
}
export function u32le(n: number): Uint8Array {
  const out = new Uint8Array(4)
  view(out).setUint32(0, n, true)
  return out
}
export function u64le(n: bigint): Uint8Array {
  const out = new Uint8Array(8)
  view(out).setBigUint64(0, n, true)
  return out
}

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

export function fromBase64(text: string): Uint8Array {
  const bin = atob(text)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export function toBase64(bytes: Uint8Array): string {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin)
}
