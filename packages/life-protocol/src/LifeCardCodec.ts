// UTF-8. 100% Clean-Room LifeGenome v1 Portable Codec:
// 1. Ultra-compact binary CRC32 URL/QR Share Code (`MWL2_<base64url>`, ~195 chars -> QR 45x45!)
//    with 100% backward-compatible `MWL1_` JSON decoding
// 2. Pure-TS Zero-CDN Offline ISO/IEC 18004 QR Code Matrix & SVG Generator
// 3. Lossless PNG `mwGN` Chunk & 2-LSB RGB Pixel Steganography (Alpha=255 untouched)

import { base64UrlToBytes, bytesToBase64Url } from '@monster-world/engine-core/binary/base64url';
import { crc32 } from '@monster-world/engine-core/binary/crc32';
import {
  extractPngAncillaryChunk,
  extractPngAncillaryChunks,
  injectPngAncillaryChunk,
} from '@monster-world/engine-core/binary/png-chunks';
import {
  QR_MAX_PAYLOAD_BYTES,
  generateQrMatrix,
  renderQrSvgWithMeta,
} from '@monster-world/engine-core/binary/qr-svg';
import {
  embedRgba2LsbPayload,
  extractRgba2LsbPayload,
} from '@monster-world/engine-core/binary/rgba-lsb-stego';
import {
  sanitizeLifeGenome,
  type LifeGenomeV1,
  type LifeNodeKind,
  type LifeOrganMountV1,
  type LifeSkeletonNodeV1,
  type LifeSymmetryMode,
} from './LifeGenome';

export { extractPngAncillaryChunk, injectPngAncillaryChunk };

const KIND_TO_CODE: Record<LifeNodeKind, number> = {
  spine: 0,
  neck: 1,
  tail: 2,
  limb: 3,
  wing: 4,
  branch: 5,
};
const CODE_TO_KIND: readonly LifeNodeKind[] = ['spine', 'neck', 'tail', 'limb', 'wing', 'branch'];

const SYM_TO_CODE: Record<LifeSymmetryMode, number> = {
  center: 0,
  bilateral: 1,
  left: 2,
  right: 3,
};
const CODE_TO_SYM: readonly LifeSymmetryMode[] = ['center', 'bilateral', 'left', 'right'];

const ORGAN_PALETTE = [
  'mw:horn/curved_v1',
  'mw:crest/fin_v1',
  'mw:ear/leaf_v1',
  'mw:tail/blade_v1',
] as const;

const STEGO_MAGIC = new Uint8Array([0x4d, 0x57, 0x4c, 0x47, 0x4e, 0x30, 0x31, 0x21]); // "MWLGN01!"

export const crc32Life = crc32;

function hexToRgbBytes(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.replace('#', ''), 16);
  if (!Number.isFinite(n)) return [90, 190, 190];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbBytesToHex(r: number, g: number, b: number): string {
  const h = (v: number) => (v & 255).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function clampI16(v: number): number {
  return Math.max(-32000, Math.min(32000, Math.round(v)));
}

/**
 * Encodes a `LifeGenomeV1` into an ultra-compact binary CRC32-authenticated `MWL2_<base64url>`
 * share code (~180–240 chars total, producing low-density Version 6–8 QR codes easily scannable
 * on any museum smartphone!).
 */
export function encodeLifeGenomeCode(genome: LifeGenomeV1): string {
  const g = sanitizeLifeGenome(genome as unknown as Record<string, unknown>);
  const enc = new TextEncoder();
  const idBytes = enc.encode(g.id.slice(0, 24));
  const nameBytes = enc.encode(g.name.slice(0, 24));
  const creatorBytes = enc.encode(g.creatorName.slice(0, 20));
  const nodes = g.skeleton.nodes.slice(0, 32);
  const organs = g.organs.slice(0, 8);
  const idIndex = new Map<string, number>();
  nodes.forEach((n, idx) => idIndex.set(n.id, idx));

  const hasTuring = g.integument.turing ? 1 : 0;
  const payloadSize =
    1 + // version = 2
    4 + // seed u32
    1 + // generation u8
    1 + // age01 * 100 u8
    1 + idBytes.length +
    1 + nameBytes.length +
    1 + creatorBytes.length +
    9 + // base/accent/belly RGB
    2 + // roughness, iridescence
    1 + (hasTuring ? 5 : 0) +
    1 + nodes.length * 9 + // parent i8 + kindSym u8 + x,y,z i16 + radius u8
    1 + organs.length * 7; // anchor u8 + organCode u8 + ox,oy,oz i8 + scale u8 + mirror u8

  const payload = new Uint8Array(payloadSize);
  const dv = new DataView(payload.buffer);
  let off = 0;

  payload[off++] = 2;
  dv.setUint32(off, g.seed >>> 0, false); off += 4;
  payload[off++] = clampByte(g.generation);
  payload[off++] = clampByte(g.lifeHistory.age01 * 100);

  payload[off++] = idBytes.length; payload.set(idBytes, off); off += idBytes.length;
  payload[off++] = nameBytes.length; payload.set(nameBytes, off); off += nameBytes.length;
  payload[off++] = creatorBytes.length; payload.set(creatorBytes, off); off += creatorBytes.length;

  const [br, bg, bb] = hexToRgbBytes(g.integument.baseHex);
  const [ar, ag, ab] = hexToRgbBytes(g.integument.accentHex);
  const [vr, vg, vb] = hexToRgbBytes(g.integument.bellyHex);
  payload[off++] = br; payload[off++] = bg; payload[off++] = bb;
  payload[off++] = ar; payload[off++] = ag; payload[off++] = ab;
  payload[off++] = vr; payload[off++] = vg; payload[off++] = vb;
  payload[off++] = clampByte(g.integument.roughness * 100);
  payload[off++] = clampByte(g.integument.iridescence * 100);

  payload[off++] = hasTuring;
  if (g.integument.turing) {
    dv.setUint16(off, Math.round(g.integument.turing.feed * 10000), false); off += 2;
    dv.setUint16(off, Math.round(g.integument.turing.kill * 10000), false); off += 2;
    payload[off++] = clampByte(g.integument.turing.anisotropy * 100);
  }

  payload[off++] = nodes.length;
  for (const n of nodes) {
    const pIdx = n.parentId ? (idIndex.get(n.parentId) ?? -1) : -1;
    dv.setInt8(off++, pIdx);
    payload[off++] = ((KIND_TO_CODE[n.kind] & 0x0f) << 4) | (SYM_TO_CODE[n.symmetry] & 0x0f);
    dv.setInt16(off, clampI16(n.position[0] * 100), false); off += 2;
    dv.setInt16(off, clampI16(n.position[1] * 100), false); off += 2;
    dv.setInt16(off, clampI16(n.position[2] * 100), false); off += 2;
    payload[off++] = clampByte(n.radius * 100);
  }

  payload[off++] = organs.length;
  for (const o of organs) {
    payload[off++] = clampByte(idIndex.get(o.anchorNodeId) ?? 0);
    const oIdx = ORGAN_PALETTE.indexOf(o.organId as (typeof ORGAN_PALETTE)[number]);
    payload[off++] = oIdx >= 0 ? oIdx : 0;
    dv.setInt8(off++, Math.max(-127, Math.min(127, Math.round(o.localOffset[0] * 50))));
    dv.setInt8(off++, Math.max(-127, Math.min(127, Math.round(o.localOffset[1] * 50))));
    dv.setInt8(off++, Math.max(-127, Math.min(127, Math.round(o.localOffset[2] * 50))));
    payload[off++] = clampByte(o.scale * 100);
    payload[off++] = o.mirror ? 1 : 0;
  }

  const framed = new Uint8Array(4 + payload.length);
  new DataView(framed.buffer).setUint32(0, crc32Life(payload), false);
  framed.set(payload, 4);
  return `MWL2_${bytesToBase64Url(framed)}`;
}

function decodeBinaryV2(payload: Uint8Array): LifeGenomeV1 | undefined {
  if (payload.length < 24 || payload[0] !== 2) return undefined;
  const dv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const dec = new TextDecoder();
  let off = 1;

  const seed = dv.getUint32(off, false); off += 4;
  const generation = payload[off++]!;
  const age01 = payload[off++]! / 100;

  const idLen = payload[off++]!;
  const id = dec.decode(payload.subarray(off, off + idLen)); off += idLen;
  const nameLen = payload[off++]!;
  const name = dec.decode(payload.subarray(off, off + nameLen)); off += nameLen;
  const creatorLen = payload[off++]!;
  const creatorName = dec.decode(payload.subarray(off, off + creatorLen)); off += creatorLen;

  const baseHex = rgbBytesToHex(payload[off++]!, payload[off++]!, payload[off++]!);
  const accentHex = rgbBytesToHex(payload[off++]!, payload[off++]!, payload[off++]!);
  const bellyHex = rgbBytesToHex(payload[off++]!, payload[off++]!, payload[off++]!);
  const roughness = payload[off++]! / 100;
  const iridescence = payload[off++]! / 100;

  const hasTuring = payload[off++]! !== 0;
  let turing: { feed: number; kill: number; anisotropy: number } | undefined;
  if (hasTuring) {
    const feed = dv.getUint16(off, false) / 10000; off += 2;
    const kill = dv.getUint16(off, false) / 10000; off += 2;
    const anisotropy = payload[off++]! / 100;
    turing = { feed, kill, anisotropy };
  }

  const nodeCount = payload[off++]!;
  const nodes: LifeSkeletonNodeV1[] = [];
  const nodeIds = Array.from({ length: nodeCount }, (_, i) => (i === 0 ? 'root' : `n${i}`));
  for (let i = 0; i < nodeCount; i++) {
    const pIdx = dv.getInt8(off++);
    const ks = payload[off++]!;
    const kind = CODE_TO_KIND[(ks >>> 4) & 0x0f] ?? 'spine';
    const symmetry = CODE_TO_SYM[ks & 0x0f] ?? 'center';
    const x = dv.getInt16(off, false) / 100; off += 2;
    const y = dv.getInt16(off, false) / 100; off += 2;
    const z = dv.getInt16(off, false) / 100; off += 2;
    const radius = payload[off++]! / 100;
    nodes.push({
      id: nodeIds[i]!,
      parentId: pIdx >= 0 && pIdx < nodeCount ? nodeIds[pIdx]! : null,
      kind,
      symmetry,
      position: [x, y, z],
      radius,
    });
  }

  const organCount = payload[off++] ?? 0;
  const organs: LifeOrganMountV1[] = [];
  for (let i = 0; i < organCount && off + 7 <= payload.length; i++) {
    const anchorIdx = payload[off++]!;
    const oCode = payload[off++]!;
    const ox = dv.getInt8(off++) / 50;
    const oy = dv.getInt8(off++) / 50;
    const oz = dv.getInt8(off++) / 50;
    const scale = payload[off++]! / 100;
    const mirror = payload[off++]! !== 0;
    organs.push({
      organId: ORGAN_PALETTE[oCode] ?? ORGAN_PALETTE[0],
      anchorNodeId: nodeIds[anchorIdx] ?? nodeIds[0] ?? 'root',
      localOffset: [ox, oy, oz],
      rotationQuat: [0, 0, 0, 1],
      scale,
      mirror,
    });
  }

  return sanitizeLifeGenome({
    schema: 'monster-world.life-genome/v1',
    id,
    name,
    creatorName,
    seed,
    generation,
    lineageIds: [],
    skeleton: { nodes },
    organs,
    integument: { baseHex, accentHex, bellyHex, roughness, iridescence, turing },
    lifeHistory: { age01, scars: [] },
  });
}

/**
 * Decodes either `MWL2_...` (compact binary) or legacy `MWL1_...` (compact JSON) code / URL,
 * strictly validating the CRC32 checksum.
 */
export function decodeLifeGenomeCode(codeOrUrl: string): LifeGenomeV1 | undefined {
  let token = codeOrUrl.trim();
  if (token.includes('genome=')) {
    try {
      const url = new URL(token);
      token = url.searchParams.get('genome') ?? new URLSearchParams(url.hash.replace(/^#/, '')).get('genome') ?? token;
    } catch {
      const m = token.match(/genome=([A-Za-z0-9_\-]+)/);
      if (m?.[1]) token = m[1];
    }
  }

  if (token.startsWith('MWL2_')) {
    try {
      const framed = base64UrlToBytes(token.slice(5));
      if (framed.length < 8) return undefined;
      const dv = new DataView(framed.buffer, framed.byteOffset, framed.byteLength);
      const expected = dv.getUint32(0, false);
      const payload = framed.subarray(4);
      if (crc32Life(payload) !== expected) return undefined;
      return decodeBinaryV2(payload);
    } catch {
      return undefined;
    }
  }

  if (!token.startsWith('MWL1_')) return undefined;
  try {
    const framed = base64UrlToBytes(token.slice(5));
    if (framed.length < 8) return undefined;
    const view = new DataView(framed.buffer, framed.byteOffset, framed.byteLength);
    const expectedCrc = view.getUint32(0, false);
    const payload = framed.subarray(4);
    if (crc32Life(payload) !== expectedCrc) return undefined;

    const c = JSON.parse(new TextDecoder().decode(payload)) as Record<string, unknown>;
    if (c.v !== 1 || !Array.isArray(c.sk) || !Array.isArray(c.in)) return undefined;

    const rawNodes = c.sk as (string | number)[][];
    const nodeIds = rawNodes.map((row, idx) => (typeof row[0] === 'string' ? row[0] : `n${idx}`));
    const nodes = rawNodes.map((row, idx) => {
      const pIdx = Number(row[1] ?? -1);
      return {
        id: nodeIds[idx]!,
        parentId: pIdx >= 0 && pIdx < nodeIds.length ? nodeIds[pIdx]! : null,
        kind: CODE_TO_KIND[Number(row[2] ?? 0)] ?? 'spine',
        symmetry: CODE_TO_SYM[Number(row[3] ?? 0)] ?? 'center',
        position: [Number(row[4] ?? 0) / 100, Number(row[5] ?? 0) / 100, Number(row[6] ?? 50) / 100] as const,
        radius: Number(row[7] ?? 20) / 100,
        shapeExponent: row[8] !== undefined && Number(row[8]) !== 20 ? Number(row[8]) / 10 : undefined,
      };
    });

    const organs = Array.isArray(c.or)
      ? (c.or as (string | number)[][]).map((row) => {
          const aIdx = Number(row[1] ?? 0);
          return {
            organId: String(row[0] ?? 'mw:horn/curved_v1'),
            anchorNodeId: nodeIds[aIdx] ?? nodeIds[0] ?? 'root',
            localOffset: [Number(row[2] ?? 0) / 100, Number(row[3] ?? 0) / 100, Number(row[4] ?? 0) / 100] as const,
            rotationQuat: [0, 0, 0, 1] as const,
            scale: Number(row[5] ?? 100) / 100,
            mirror: Number(row[6] ?? 1) !== 0,
          };
        })
      : [];

    const ind = c.in as unknown[];
    const turingRaw = Array.isArray(ind[5]) ? (ind[5] as number[]) : null;

    return sanitizeLifeGenome({
      schema: 'monster-world.life-genome/v1',
      id: String(c.i ?? 'life_decoded'),
      name: String(c.n ?? '纪念活兽'),
      creatorName: String(c.c ?? '造物师'),
      seed: Number(c.s ?? 1),
      generation: Number(c.g ?? 1),
      lineageIds: Array.isArray(c.l) ? (c.l as string[]) : [],
      skeleton: { nodes },
      organs,
      integument: {
        baseHex: String(ind[0] ?? '#5bc0be'),
        accentHex: String(ind[1] ?? '#f4a261'),
        bellyHex: String(ind[2] ?? '#edf6f9'),
        roughness: Number(ind[3] ?? 56) / 100,
        iridescence: Number(ind[4] ?? 8) / 100,
        turing: turingRaw
          ? {
              feed: Number(turingRaw[0] ?? 35) / 1000,
              kill: Number(turingRaw[1] ?? 62) / 1000,
              anisotropy: Number(turingRaw[2] ?? 0) / 100,
            }
          : undefined,
      },
      lifeHistory: { age01: Number(c.a ?? 72) / 100, scars: [] },
    });
  } catch {
    return undefined;
  }
}

// ---- PNG `mwGN` Ancillary Chunk Codec (Lossless & Backward Compatible) ------

export function injectPngLifeChunk(pngBytes: Uint8Array, genome: LifeGenomeV1): Uint8Array {
  if (pngBytes.length < 33) return pngBytes;
  const payload = new TextEncoder().encode(encodeLifeGenomeCode(genome));
  return injectPngAncillaryChunk(pngBytes, 'mwGN', payload);
}

export function extractPngLifeChunk(pngBytes: Uint8Array): LifeGenomeV1 | undefined {
  if (pngBytes.length < 33) return undefined;
  for (const payload of extractPngAncillaryChunks(pngBytes, 'mwGN')) {
    const decoded = decodeLifeGenomeCode(new TextDecoder().decode(payload));
    if (decoded) return decoded;
  }
  return undefined;
}

// ---- 2-LSB RGB Pixel Steganography (Alpha=255 untouched) --------------------

export function embedLifeGenomeInRgba(
  rgba: Uint8ClampedArray,
  genome: LifeGenomeV1,
): { ok: boolean; bytesEmbedded: number } {
  const payload = new TextEncoder().encode(encodeLifeGenomeCode(genome));
  return embedRgba2LsbPayload(rgba, payload, STEGO_MAGIC);
}

export function extractLifeGenomeFromRgba(rgba: Uint8ClampedArray): LifeGenomeV1 | undefined {
  const payload = extractRgba2LsbPayload(rgba, STEGO_MAGIC);
  if (!payload) return undefined;
  return decodeLifeGenomeCode(new TextDecoder().decode(payload));
}

/**
 * Universal Browser/Worker PNG Blob decoder:
 * 1. Tries lossless `mwGN` PNG ancillary chunk first (zero pixel decode overhead).
 * 2. Falls back to `createImageBitmap` + Canvas 2-LSB RGBA pixel steganography extraction.
 */
export async function decodeLifeGenomeFromPngBlob(blob: Blob): Promise<LifeGenomeV1 | undefined> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const fromChunk = extractPngLifeChunk(bytes);
  if (fromChunk) return fromChunk;

  if (typeof createImageBitmap !== 'function') return undefined;
  let bmp: ImageBitmap | undefined;
  try {
    bmp = await createImageBitmap(blob);
    let rgba: Uint8ClampedArray | undefined;
    if (typeof OffscreenCanvas === 'function') {
      const oc = new OffscreenCanvas(bmp.width, bmp.height);
      const ctx = oc.getContext('2d');
      if (ctx) {
        ctx.drawImage(bmp, 0, 0);
        rgba = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
      }
    } else if (typeof document !== 'undefined') {
      const c = document.createElement('canvas');
      c.width = bmp.width;
      c.height = bmp.height;
      const ctx = c.getContext('2d');
      if (ctx) {
        ctx.drawImage(bmp, 0, 0);
        rgba = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
      }
    }
    return rgba ? extractLifeGenomeFromRgba(rgba) : undefined;
  } catch {
    return undefined;
  } finally {
    bmp?.close();
  }
}

// ---- Pure-TS Zero-CDN Offline ISO/IEC 18004 QR Code Generator ---------------

export const LIFE_QR_MAX_BYTES = QR_MAX_PAYLOAD_BYTES;
export const generateLifeQrMatrix = generateQrMatrix;
export const renderLifeQrSvg = renderQrSvgWithMeta;
