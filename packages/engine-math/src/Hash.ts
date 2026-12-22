// UTF-8. Deterministic 32-bit hash primitives (FNV-1a and Murmur3 avalanche mixers).
// Note: Standard FNV-1a performs XOR-then-multiply on raw code units. Keep domain-specific
// lowercase multiply-then-XOR FNV-1 separate in `@monster-world/engine-formats`.

export const FNV1A_32_OFFSET = 0x811c9dc5;
export const FNV1A_32_PRIME = 0x01000193;

/**
 * Standard 32-bit FNV-1a hash (`(h ^ c) * native block >>> 0`) over UTF-16 code units or byte arrays.
 */
export function fnv1a32(input: string | Uint8Array, seed = FNV1A_32_OFFSET): number {
  let h = seed >>> 0;
  if (typeof input === 'string') {
    for (let i = 0; i < input.length; i++) {
      h ^= input.charCodeAt(i);
      h = Math.imul(h, FNV1A_32_PRIME);
    }
  } else {
    for (let i = 0; i < input.length; i++) {
      h ^= input[i]!;
      h = Math.imul(h, FNV1A_32_PRIME);
    }
  }
  return h >>> 0;
}

export function fnv1aHex(input: string | Uint8Array, seed = FNV1A_32_OFFSET): string {
  return fnv1a32(input, seed).toString(16).padStart(8, '0');
}

/**
 * MurmurHash3 32-bit finalizer (fmix32) producing full bit avalanche.
 */
export function murmurMix32(value: number): number {
  let h = value | 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Deterministic 2D integer lattice hash in [0, 1) (bit-exact across Node.js and WebGL2). */
export function hashLattice2D(ix: number, iy: number, seed = 0): number {
  let h = Math.imul(ix | 0, 0x27d4eb2d) ^ Math.imul(iy | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b9);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) * 2.3283064365386963e-10;
}

/** Deterministic 3D integer lattice hash in [0, 1). */
export function hashLattice3D(ix: number, iy: number, iz: number, seed = 0): number {
  const mixed =
    Math.imul(ix | 0, 374761393) ^
    Math.imul(iy | 0, 668265263) ^
    Math.imul(iz | 0, 2147483647) ^
    Math.imul(seed | 0, 0x9e3779b9);
  return murmurMix32(mixed) * 2.3283064365386963e-10;
}
