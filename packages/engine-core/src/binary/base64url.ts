// UTF-8. Pure Byte-Table RFC 4648 Base64 & Base64URL Codec.
// Zero `btoa` / `atob` / `Buffer` globals — works identically in Browser, Worker, Node, and Mini Game.

const B64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

const B64_DECODE_LUT = (() => {
  const lut = new Int8Array(128).fill(-1);
  for (let i = 0; i < B64URL_ALPHABET.length; i++) {
    lut[B64URL_ALPHABET.charCodeAt(i)] = i;
  }
  // Accept standard Base64 `+` (62) and `/` (63) as well
  lut[43] = 62; // '+'
  lut[47] = 63; // '/'
  return lut;
})();

/** Encodes raw bytes to URL-safe Base64URL without `=` padding. */
export function bytesToBase64Url(bytes: Uint8Array): string {
  const len = bytes.length;
  let out = '';
  let i = 0;
  for (; i + 2 < len; i += 3) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    out +=
      B64URL_ALPHABET[(n >>> 18) & 63]! +
      B64URL_ALPHABET[(n >>> 12) & 63]! +
      B64URL_ALPHABET[(n >>> 6) & 63]! +
      B64URL_ALPHABET[n & 63]!;
  }
  const rem = len - i;
  if (rem === 1) {
    const n = bytes[i]!;
    out += B64URL_ALPHABET[(n >>> 2) & 63]! + B64URL_ALPHABET[(n & 3) << 4]!;
  } else if (rem === 2) {
    const n = (bytes[i]! << 8) | bytes[i + 1]!;
    out +=
      B64URL_ALPHABET[(n >>> 10) & 63]! +
      B64URL_ALPHABET[(n >>> 4) & 63]! +
      B64URL_ALPHABET[(n & 15) << 2]!;
  }
  return out;
}

/** Decodes a Base64URL (or standard Base64) string into raw bytes, throwing on invalid characters. */
export function base64UrlToBytes(input: string): Uint8Array {
  const clean = input.trim().replace(/=+$/g, '');
  const len = clean.length;
  if (len === 0) return new Uint8Array(0);
  if (len % 4 === 1) {
    throw new Error('Invalid Base64URL length');
  }
  const fullGroups = Math.floor(len / 4);
  const rem = len % 4;
  const outLen = fullGroups * 3 + (rem === 2 ? 1 : rem === 3 ? 2 : 0);
  const out = new Uint8Array(outLen);

  const sextet = (idx: number): number => {
    const code = clean.charCodeAt(idx);
    const val = code < 128 ? B64_DECODE_LUT[code]! : -1;
    if (val < 0) throw new Error(`Invalid Base64URL character at index ${idx}`);
    return val;
  };

  let src = 0;
  let dst = 0;
  for (let g = 0; g < fullGroups; g++) {
    const n =
      (sextet(src) << 18) |
      (sextet(src + 1) << 12) |
      (sextet(src + 2) << 6) |
      sextet(src + 3);
    out[dst++] = (n >>> 16) & 0xff;
    out[dst++] = (n >>> 8) & 0xff;
    out[dst++] = n & 0xff;
    src += 4;
  }
  if (rem === 2) {
    const n = (sextet(src) << 6) | sextet(src + 1);
    out[dst] = (n >>> 4) & 0xff;
  } else if (rem === 3) {
    const n = (sextet(src) << 12) | (sextet(src + 1) << 6) | sextet(src + 2);
    out[dst++] = (n >>> 10) & 0xff;
    out[dst] = (n >>> 2) & 0xff;
  }
  return out;
}

export function encodeUtf8Base64Url(text: string): string {
  return bytesToBase64Url(new TextEncoder().encode(text));
}

export function decodeUtf8Base64Url(encoded: string): string {
  return new TextDecoder('utf-8', { fatal: true }).decode(base64UrlToBytes(encoded));
}
