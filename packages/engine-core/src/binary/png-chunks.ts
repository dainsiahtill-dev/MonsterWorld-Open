// UTF-8. Canonical RFC 2083 PNG Ancillary Chunk Injector, Extractor & Builder.
// Always verifies big-endian ISO 3309 CRC-32 on every extracted chunk!

import { crc32 } from './crc32';

export const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

export function isPngSignature(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
}

/** Builds a single framed PNG chunk: `[u32be length][4-byte ASCII type][payload][u32be CRC32(type+payload)]`. */
export function makePngChunk(fourCC: string, payload: Uint8Array): Uint8Array {
  if (fourCC.length !== 4) {
    throw new RangeError(`PNG chunk fourCC must be 4 ASCII chars, got "${fourCC}"`);
  }
  const out = new Uint8Array(12 + payload.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, payload.length, false);
  for (let i = 0; i < 4; i++) {
    out[4 + i] = fourCC.charCodeAt(i) & 0xff;
  }
  out.set(payload, 8);
  view.setUint32(8 + payload.length, crc32(out.subarray(4, 8 + payload.length)), false);
  return out;
}

export interface InjectPngChunkOptions {
  /** If true, removes any existing chunks with the same `fourCC` before inserting. */
  readonly replaceExisting?: boolean;
  /** If true, returns `pngBytes` unchanged when no `IEND` chunk is found (default: false -> appends before tail). */
  readonly requireIend?: boolean;
}

/**
 * Inserts a custom ancillary chunk right before `IEND` in `pngBytes`.
 * Returns `pngBytes` unchanged if the input does not start with a valid 8-byte PNG signature.
 */
export function injectPngAncillaryChunk(
  pngBytes: Uint8Array,
  fourCC: string,
  payload: Uint8Array,
  options?: InjectPngChunkOptions,
): Uint8Array {
  if (pngBytes.length < 20 || !isPngSignature(pngBytes)) return pngBytes;
  const chunk = makePngChunk(fourCC, payload);
  const dv = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength);

  const keptSlices: Uint8Array[] = [pngBytes.subarray(0, 8)];
  let iendSlice: Uint8Array | null = null;
  let offset = 8;

  while (offset + 12 <= pngBytes.length) {
    const len = dv.getUint32(offset, false);
    const total = 12 + len;
    if (offset + total > pngBytes.length) break;
    const type = String.fromCharCode(
      pngBytes[offset + 4]!,
      pngBytes[offset + 5]!,
      pngBytes[offset + 6]!,
      pngBytes[offset + 7]!,
    );
    if (type === 'IEND') {
      iendSlice = pngBytes.subarray(offset);
      break;
    }
    if (!(options?.replaceExisting && type === fourCC)) {
      keptSlices.push(pngBytes.subarray(offset, offset + total));
    }
    offset += total;
  }

  if (!iendSlice) {
    if (options?.requireIend) return pngBytes;
    if (offset < pngBytes.length) keptSlices.push(pngBytes.subarray(offset));
  }

  let outLen = chunk.length + (iendSlice ? iendSlice.length : 0);
  for (const s of keptSlices) outLen += s.length;
  const out = new Uint8Array(outLen);
  let cursor = 0;
  for (const s of keptSlices) {
    out.set(s, cursor);
    cursor += s.length;
  }
  out.set(chunk, cursor);
  cursor += chunk.length;
  if (iendSlice) out.set(iendSlice, cursor);
  return out;
}

/**
 * Extracts all CRC32-verified ancillary chunk payloads matching `fourCC` from `pngBytes`.
 * Chunks whose CRC32 fails verification are strictly rejected.
 */
export function extractPngAncillaryChunks(pngBytes: Uint8Array, fourCC: string): Uint8Array[] {
  if (pngBytes.length < 20 || !isPngSignature(pngBytes)) return [];
  const dv = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength);
  const matches: Uint8Array[] = [];
  let offset = 8;
  while (offset + 12 <= pngBytes.length) {
    const len = dv.getUint32(offset, false);
    if (offset + 12 + len > pngBytes.length) break;
    const type = String.fromCharCode(
      pngBytes[offset + 4]!,
      pngBytes[offset + 5]!,
      pngBytes[offset + 6]!,
      pngBytes[offset + 7]!,
    );
    if (type === fourCC) {
      const expectedCrc = dv.getUint32(offset + 8 + len, false);
      const actualCrc = crc32(pngBytes.subarray(offset + 4, offset + 8 + len));
      if (actualCrc === expectedCrc) {
        matches.push(pngBytes.subarray(offset + 8, offset + 8 + len));
      }
    }
    if (type === 'IEND') break;
    offset += 12 + len;
  }
  return matches;
}

/** Extracts the first CRC32-verified ancillary chunk payload matching `fourCC`, or `undefined`. */
export function extractPngAncillaryChunk(pngBytes: Uint8Array, fourCC: string): Uint8Array | undefined {
  return extractPngAncillaryChunks(pngBytes, fourCC)[0];
}
