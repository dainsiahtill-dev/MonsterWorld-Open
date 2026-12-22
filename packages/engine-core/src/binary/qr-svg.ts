// UTF-8. Pure-TypeScript Zero-CDN Offline ISO/IEC 18004 QR Code Matrix & SVG Generator
// (Byte Mode, ECC Level-L, Versions 1..20, Mask 0).

export interface QrVersionInfo {
  readonly ver: number;
  readonly size: number;
  readonly dataCodewords: number;
  readonly ecPerBlock: number;
  readonly blocks: number;
  readonly align: readonly number[];
}

export interface QrMatrixResult {
  readonly size: number;
  readonly modules: boolean[][];
  readonly truncated: boolean;
}

export interface QrSvgResult {
  readonly svg: string;
  readonly truncated: boolean;
  readonly moduleSize: number;
}

const QR_VERSIONS: readonly QrVersionInfo[] = [
  { ver: 1, size: 21, dataCodewords: 19, ecPerBlock: 7, blocks: 1, align: [] },
  { ver: 2, size: 25, dataCodewords: 34, ecPerBlock: 10, blocks: 1, align: [6, 18] },
  { ver: 3, size: 29, dataCodewords: 55, ecPerBlock: 15, blocks: 1, align: [6, 22] },
  { ver: 4, size: 33, dataCodewords: 80, ecPerBlock: 20, blocks: 1, align: [6, 26] },
  { ver: 5, size: 37, dataCodewords: 108, ecPerBlock: 26, blocks: 1, align: [6, 30] },
  { ver: 6, size: 41, dataCodewords: 136, ecPerBlock: 18, blocks: 2, align: [6, 34] },
  { ver: 7, size: 45, dataCodewords: 156, ecPerBlock: 20, blocks: 2, align: [6, 22, 38] },
  { ver: 8, size: 49, dataCodewords: 194, ecPerBlock: 24, blocks: 2, align: [6, 24, 42] },
  { ver: 10, size: 57, dataCodewords: 274, ecPerBlock: 18, blocks: 4, align: [6, 28, 50] },
  { ver: 12, size: 65, dataCodewords: 370, ecPerBlock: 24, blocks: 4, align: [6, 32, 58] },
  { ver: 15, size: 77, dataCodewords: 523, ecPerBlock: 22, blocks: 6, align: [6, 26, 48, 70] },
  { ver: 18, size: 89, dataCodewords: 721, ecPerBlock: 30, blocks: 6, align: [6, 30, 56, 82] },
  { ver: 20, size: 97, dataCodewords: 861, ecPerBlock: 28, blocks: 8, align: [6, 34, 62, 90] },
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]!;
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function rsRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  let gen = new Uint8Array([1]);
  for (let i = 0; i < ecCount; i++) {
    const next = new Uint8Array(gen.length + 1);
    const root = GF_EXP[i]!;
    for (let j = 0; j < gen.length; j++) {
      next[j] = next[j]! ^ gen[j]!;
      next[j + 1] = next[j + 1]! ^ gfMul(gen[j]!, root);
    }
    gen = next;
  }
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i]! ^ rem[0]!;
    for (let j = 0; j < ecCount - 1; j++) rem[j] = rem[j + 1]!;
    rem[ecCount - 1] = 0;
    for (let j = 0; j < ecCount; j++) rem[j] = rem[j]! ^ gfMul(gen[j + 1]!, factor);
  }
  return rem;
}

/** Version 20 Level-L holds 861 data codewords; 850 leaves room for Byte-mode + count header. */
export const QR_MAX_PAYLOAD_BYTES = 850;

/**
 * Generates an ISO/IEC 18004 QR Code matrix (`boolean[][]`, `true = dark module`) completely offline.
 */
export function generateQrMatrix(text: string): QrMatrixResult {
  let rawBytes = new TextEncoder().encode(text);
  const truncated = rawBytes.length > QR_MAX_PAYLOAD_BYTES;
  if (truncated) rawBytes = rawBytes.subarray(0, QR_MAX_PAYLOAD_BYTES);

  const spec =
    QR_VERSIONS.find((v) => v.dataCodewords >= rawBytes.length + (v.ver >= 10 ? 3 : 2)) ??
    QR_VERSIONS[QR_VERSIONS.length - 1]!;

  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(rawBytes.length, spec.ver >= 10 ? 16 : 8);
  for (let i = 0; i < rawBytes.length; i++) pushBits(rawBytes[i]!, 8);

  const maxBits = spec.dataCodewords * 8;
  for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  let padToggle = 0;
  while (bits.length < maxBits) {
    pushBits(padToggle % 2 === 0 ? 0xec : 0x11, 8);
    padToggle++;
  }

  const dataWords = new Uint8Array(spec.dataCodewords);
  for (let i = 0; i < spec.dataCodewords; i++) {
    let b = 0;
    for (let k = 0; k < 8; k++) b = (b << 1) | (bits[i * 8 + k] ?? 0);
    dataWords[i] = b;
  }

  const shortLen = Math.floor(spec.dataCodewords / spec.blocks);
  const numLong = spec.dataCodewords % spec.blocks;
  const numShort = spec.blocks - numLong;
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let cursor = 0;
  for (let b = 0; b < spec.blocks; b++) {
    const bLen = b < numShort ? shortLen : shortLen + 1;
    const slice = dataWords.subarray(cursor, cursor + bLen);
    cursor += bLen;
    dataBlocks.push(slice);
    ecBlocks.push(rsRemainder(slice, spec.ecPerBlock));
  }

  const stream: number[] = [];
  const maxDataLen = shortLen + (numLong > 0 ? 1 : 0);
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) if (i < blk.length) stream.push(blk[i]!);
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const blk of ecBlocks) stream.push(blk[i]!);
  }

  const size = spec.size;
  const modules: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const reserved: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));

  const setFn = (r: number, c: number, dark: boolean) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    modules[r]![c] = dark;
    reserved[r]![c] = true;
  };

  const drawFinder = (r0: number, c0: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dark =
          inBox &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFn(r0 + dr, c0 + dc, dark);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i++) {
    setFn(6, i, i % 2 === 0);
    setFn(i, 6, i % 2 === 0);
  }

  for (const ar of spec.align) {
    for (const ac of spec.align) {
      if (reserved[ar]![ac]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const d = Math.max(Math.abs(dr), Math.abs(dc));
          setFn(ar + dr, ac + dc, d !== 1);
        }
      }
    }
  }

  for (let i = 0; i <= 8; i++) {
    if (!reserved[8]![i]) setFn(8, i, false);
    if (!reserved[i]![8]) setFn(i, 8, false);
  }
  for (let i = size - 8; i < size; i++) {
    if (!reserved[8]![i]) setFn(8, i, false);
    if (!reserved[i]![8]) setFn(i, 8, false);
  }
  setFn(size - 8, 8, true);

  if (spec.ver >= 7) {
    let rem = spec.ver;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const vBits = (spec.ver << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = ((vBits >>> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFn(a, b, bit);
      setFn(b, a, bit);
    }
  }

  let bitIdx = 0;
  let upward = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = col - dx;
        if (reserved[r]![c]) continue;
        const word = stream[bitIdx >> 3] ?? 0;
        const rawBit = ((word >>> (7 - (bitIdx & 7))) & 1) === 1;
        bitIdx++;
        modules[r]![c] = rawBit !== ((r + c) % 2 === 0);
      }
    }
    upward = !upward;
  }

  const fmt = 0x77c4; // ECC-L + Mask 0
  for (let i = 0; i <= 5; i++) setFn(8, i, ((fmt >>> (14 - i)) & 1) === 1);
  setFn(8, 7, ((fmt >>> 8) & 1) === 1);
  setFn(8, 8, ((fmt >>> 7) & 1) === 1);
  setFn(7, 8, ((fmt >>> 6) & 1) === 1);
  for (let i = 9; i < 15; i++) setFn(14 - i, 8, ((fmt >>> (14 - i)) & 1) === 1);
  for (let i = 0; i < 8; i++) setFn(8, size - 1 - i, ((fmt >>> i) & 1) === 1);
  for (let i = 0; i < 7; i++) setFn(size - 7 + i, 8, ((fmt >>> (14 - i)) & 1) === 1);

  return { size, modules, truncated };
}

/** Renders an offline QR Code SVG alongside `{ truncated, moduleSize }` metadata. */
export function renderQrSvgWithMeta(text: string, pxSize = 188): QrSvgResult {
  const { size, modules, truncated } = generateQrMatrix(text);
  const quiet = 3;
  const total = size + quiet * 2;
  const paths: string[] = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r]![c]) paths.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${pxSize}" height="${pxSize}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${paths.join('')}" fill="#0f172a"/></svg>`;
  return { svg, truncated, moduleSize: size };
}

/** Renders an offline QR Code SVG string. */
export function renderQrSvg(text: string, pxSize = 180): string {
  return renderQrSvgWithMeta(text, pxSize).svg;
}
