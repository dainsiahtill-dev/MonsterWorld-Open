// UTF-8. Deterministic zero-dependency Pseudo-Random Number Generators (Mulberry32, LCG, Xorshift32).

import { fnv1a32 } from './Hash.ts';

/** Canonical 32-bit Weyl sequence increment used by Mulberry32. */
export const MULBERRY32_WEYL = 0x6d2b79f5;

/** Pure 32-bit Mulberry32 output mixer mapping a stepped 32-bit state word to `[0, 1)`. */
export function mulberry32MixWord(word: number): number {
  let t = Math.imul(word ^ (word >>> 15), 1 | word);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/**
 * Deterministic 32-bit Mulberry32 PRNG returning floats in [0, 1).
 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + MULBERRY32_WEYL) | 0;
    return mulberry32MixWord(a);
  };
}

/** Numerical Recipes 32-bit Linear Congruential Generator step (`(1664525 * state + 1013904223) >>> 0`). */
export function lcgNext(state: number): number {
  return (Math.imul(state >>> 0, 1664525) + 1013904223) >>> 0;
}

export function createLcg(seed: number): () => number {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Marsaglia 32-bit Xorshift PRNG returning floats in [0, 1). */
export function xorshift32(seed: number): () => number {
  let x = (seed >>> 0) || 0x12345678;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x / 4294967296;
  };
}

export interface SeededRng {
  /** Uniform float in [0, 1). */
  next(): number;
  /** Uniform float in [min, max). */
  float(min: number, max: number): number;
  /** Inclusive integer in [min, maxIncl]. */
  int(min: number, maxIncl: number): number;
  /** True with probability `p` in [0, 1]. */
  chance(p: number): boolean;
  /** Uniform element pick from a non-empty array. */
  pick<T>(items: readonly T[]): T;
  /** Fisher-Yates copy shuffle. */
  shuffle<T>(items: readonly T[]): T[];
  /** Derives an independent child RNG salted by string or integer. */
  fork(salt: string | number): SeededRng;
  /** Serializable 32-bit internal Mulberry32 state word for snapshot/lockstep persistence. */
  getState(): number;
  /** Restores 32-bit internal Mulberry32 state word. */
  setState(nextState: number): void;
}

export function createRng(seed: number | string): SeededRng {
  let state = (typeof seed === 'string' ? fnv1a32(seed) : seed) >>> 0;
  if (state === 0) state = 0x9e3779b9;

  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  return {
    next,
    float(min: number, max: number): number {
      return min + (max - min) * next();
    },
    int(min: number, maxIncl: number): number {
      if (maxIncl <= min) return min;
      return min + Math.floor(next() * (maxIncl - min + 1));
    },
    chance(p: number): boolean {
      if (p <= 0) return false;
      if (p >= 1) return true;
      return next() < p;
    },
    pick<T>(items: readonly T[]): T {
      if (items.length === 0) throw new RangeError('SeededRng.pick called on empty array');
      return items[Math.floor(next() * items.length)]!;
    },
    shuffle<T>(items: readonly T[]): T[] {
      const out = [...items];
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        const tmp = out[i]!;
        out[i] = out[j]!;
        out[j] = tmp;
      }
      return out;
    },
    fork(salt: string | number): SeededRng {
      const saltHash = typeof salt === 'number' ? salt >>> 0 : fnv1a32(salt);
      const childSeed = (Math.imul(state ^ saltHash, 0x85ebca6b) + 0x9e3779b9) >>> 0;
      return createRng(childSeed);
    },
    getState(): number {
      return state >>> 0;
    },
    setState(nextState: number): void {
      state = nextState >>> 0;
    },
  };
}
