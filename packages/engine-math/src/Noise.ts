/**
 * Deterministic Procedural Noise Suite for MonsterWorld Engine:
 * - Seeded Mulberry32 PRNG (re-exported from `./Rng.ts`)
 * - 2D & 3D Simplex Noise (Gustavson / Perlin)
 * - 2D & 3D Worley / Voronoi Cellular Noise (F1, F2, F2-F1 edge distance for scales/plates/spots)
 * - Seamless Periodic 2D Value / fBm / Ridged / Voronoi & 3D Trilinear Lattice Noise
 */

import { hashLattice2D, hashLattice3D } from './Hash.ts';
import { mulberry32 } from './Rng.ts';
import { modPositive } from './Scalar.ts';

export { mulberry32 };

const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;
const F3 = 1 / 3;
const G3 = 1 / 6;

const GRAD3: readonly [number, number, number][] = [
  [1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0],
  [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1],
  [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1],
];

export interface WorleySample {
  /** Distance to closest feature point (spots/cells). */
  f1: number;
  /** Distance to second closest feature point. */
  f2: number;
  /** Border/ridge distance `f2 - f1` (scales/cracks/plates). */
  edge: number;
  /** Deterministic cell ID hash in [0, 1]. */
  cellHash: number;
}

export class ProceduralNoise {
  private readonly perm = new Uint8Array(512);
  private readonly permMod12 = new Uint8Array(512);

  constructor(seed = 1337) {
    const rng = mulberry32(seed);
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = p[i]!;
      p[i] = p[j]!;
      p[j] = tmp;
    }
    for (let i = 0; i < 512; i++) {
      this.perm[i] = p[i & 255]!;
      this.permMod12[i] = this.perm[i]! % 12;
    }
  }

  /** Returns 2D Simplex noise in [-1, 1]. */
  simplex2D(xin: number, yin: number): number {
    const perm = this.perm;
    const permMod12 = this.permMod12;
    const s = (xin + yin) * F2;
    const i = Math.floor(xin + s);
    const j = Math.floor(yin + s);
    const t = (i + j) * G2;
    const x0 = xin - (i - t);
    const y0 = yin - (j - t);

    const i1 = x0 > y0 ? 1 : 0;
    const j1 = x0 > y0 ? 0 : 1;

    const x1 = x0 - i1 + G2;
    const y1 = y0 - j1 + G2;
    const x2 = x0 - 1 + 2 * G2;
    const y2 = y0 - 1 + 2 * G2;

    const ii = i & 255;
    const jj = j & 255;

    let n0 = 0, n1 = 0, n2 = 0;
    let t0 = 0.5 - x0 * x0 - y0 * y0;
    if (t0 >= 0) {
      const g = GRAD3[permMod12[ii + perm[jj]!]!]!;
      t0 *= t0;
      n0 = t0 * t0 * (g[0] * x0 + g[1] * y0);
    }
    let t1 = 0.5 - x1 * x1 - y1 * y1;
    if (t1 >= 0) {
      const g = GRAD3[permMod12[ii + i1 + perm[jj + j1]!]!]!;
      t1 *= t1;
      n1 = t1 * t1 * (g[0] * x1 + g[1] * y1);
    }
    let t2 = 0.5 - x2 * x2 - y2 * y2;
    if (t2 >= 0) {
      const g = GRAD3[permMod12[ii + 1 + perm[jj + 1]!]!]!;
      t2 *= t2;
      n2 = t2 * t2 * (g[0] * x2 + g[1] * y2);
    }

    return 70 * (n0 + n1 + n2);
  }

  /** Returns 3D Simplex noise in [-1, 1]. */
  simplex3D(xin: number, yin: number, zin: number): number {
    const perm = this.perm;
    const permMod12 = this.permMod12;
    const s = (xin + yin + zin) * F3;
    const i = Math.floor(xin + s);
    const j = Math.floor(yin + s);
    const k = Math.floor(zin + s);
    const t = (i + j + k) * G3;
    const x0 = xin - (i - t);
    const y0 = yin - (j - t);
    const z0 = zin - (k - t);

    let i1: number, j1: number, k1: number, i2: number, j2: number, k2: number;
    if (x0 >= y0) {
      if (y0 >= z0) { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 1; k2 = 0; }
      else if (x0 >= z0) { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 0; k2 = 1; }
      else { i1 = 0; j1 = 0; k1 = 1; i2 = 1; j2 = 0; k2 = 1; }
    } else {
      if (y0 < z0) { i1 = 0; j1 = 0; k1 = 1; i2 = 0; j2 = 1; k2 = 1; }
      else if (x0 < z0) { i1 = 0; j1 = 1; k1 = 0; i2 = 0; j2 = 1; k2 = 1; }
      else { i1 = 0; j1 = 1; k1 = 0; i2 = 1; j2 = 1; k2 = 0; }
    }

    const x1 = x0 - i1 + G3, y1 = y0 - j1 + G3, z1 = z0 - k1 + G3;
    const x2 = x0 - i2 + 2 * G3, y2 = y0 - j2 + 2 * G3, z2 = z0 - k2 + 2 * G3;
    const x3 = x0 - 1 + 3 * G3, y3 = y0 - 1 + 3 * G3, z3 = z0 - 1 + 3 * G3;

    const ii = i & 255, jj = j & 255, kk = k & 255;

    let n0 = 0, n1 = 0, n2 = 0, n3 = 0;
    let t0 = 0.6 - x0 * x0 - y0 * y0 - z0 * z0;
    if (t0 >= 0) {
      const g = GRAD3[permMod12[ii + perm[jj + perm[kk]!]!]!]!;
      t0 *= t0;
      n0 = t0 * t0 * (g[0] * x0 + g[1] * y0 + g[2] * z0);
    }
    let t1 = 0.6 - x1 * x1 - y1 * y1 - z1 * z1;
    if (t1 >= 0) {
      const g = GRAD3[permMod12[ii + i1 + perm[jj + j1 + perm[kk + k1]!]!]!]!;
      t1 *= t1;
      n1 = t1 * t1 * (g[0] * x1 + g[1] * y1 + g[2] * z1);
    }
    let t2 = 0.6 - x2 * x2 - y2 * y2 - z2 * z2;
    if (t2 >= 0) {
      const g = GRAD3[permMod12[ii + i2 + perm[jj + j2 + perm[kk + k2]!]!]!]!;
      t2 *= t2;
      n2 = t2 * t2 * (g[0] * x2 + g[1] * y2 + g[2] * z2);
    }
    let t3 = 0.6 - x3 * x3 - y3 * y3 - z3 * z3;
    if (t3 >= 0) {
      const g = GRAD3[permMod12[ii + 1 + perm[jj + 1 + perm[kk + 1]!]!]!]!;
      t3 *= t3;
      n3 = t3 * t3 * (g[0] * x3 + g[1] * y3 + g[2] * z3);
    }

    return 32 * (n0 + n1 + n2 + n3);
  }

  /** Fractal Brownian Motion (fBm) in [-1, 1]. */
  fbm3D(x: number, y: number, z: number, octaves = 4, lacunarity = 2.02, gain = 0.5): number {
    let sum = 0;
    let amp = 0.5;
    let norm = 0;
    let freq = 1;
    for (let o = 0; o < octaves; o++) {
      sum += amp * this.simplex3D(x * freq, y * freq, z * freq);
      norm += amp;
      freq *= lacunarity;
      amp *= gain;
    }
    return norm > 0 ? sum / norm : 0;
  }

  /** Ridged Multifractal noise in [0, 1] — ideal for mountain ridges and armored carapace plates. */
  ridged3D(x: number, y: number, z: number, octaves = 4, lacunarity = 2.1, gain = 0.5): number {
    let sum = 0;
    let amp = 0.5;
    let norm = 0;
    let freq = 1;
    for (let o = 0; o < octaves; o++) {
      const n = 1 - Math.abs(this.simplex3D(x * freq, y * freq, z * freq));
      sum += amp * n * n;
      norm += amp;
      freq *= lacunarity;
      amp *= gain;
    }
    return norm > 0 ? sum / norm : 0;
  }

  /** Domain-warped organic pattern value in [-1, 1]. */
  warped3D(x: number, y: number, z: number, warpStrength = 0.65, octaves = 3): number {
    const wx = this.fbm3D(x + 5.2, y + 1.3, z + 3.7, octaves);
    const wy = this.fbm3D(x - 2.8, y + 8.1, z - 4.4, octaves);
    const wz = this.fbm3D(x + 9.1, y - 6.3, z + 1.9, octaves);
    return this.fbm3D(x + warpStrength * wx, y + warpStrength * wy, z + warpStrength * wz, octaves);
  }

  /** 3D Worley / Voronoi cellular distance fields (F1, F2, edge distance). */
  worley3D(x: number, y: number, z: number, jitter = 0.85): WorleySample {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const zi = Math.floor(z);
    const perm = this.perm;

    let f1 = Infinity;
    let f2 = Infinity;
    let bestHash = 0;

    for (let dz = -1; dz <= 1; dz++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const cx = xi + dx;
          const cy = yi + dy;
          const cz = zi + dz;
          const h0 = perm[(cx & 255) + perm[(cy & 255) + perm[cz & 255]!]!]!;
          const h1 = perm[(h0 + 73) & 255]!;
          const h2 = perm[(h1 + 151) & 255]!;
          const px = cx + 0.5 + (h0 / 255 - 0.5) * jitter;
          const py = cy + 0.5 + (h1 / 255 - 0.5) * jitter;
          const pz = cz + 0.5 + (h2 / 255 - 0.5) * jitter;
          const dist = Math.hypot(x - px, y - py, z - pz);
          if (dist < f1) {
            f2 = f1;
            f1 = dist;
            bestHash = h0 / 255;
          } else if (dist < f2) {
            f2 = dist;
          }
        }
      }
    }

    return { f1, f2, edge: Math.max(0, f2 - f1), cellHash: bestHash };
  }
}

/** Seamless periodic 2D value noise in [0, 1) over integer period `(periodX, periodY)`. */
export function periodicValueNoise2D(
  x: number,
  y: number,
  periodX: number,
  periodY: number,
  seed = 0,
): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const x0 = modPositive(xi, periodX);
  const y0 = modPositive(yi, periodY);
  const x1 = x0 + 1 >= periodX ? 0 : x0 + 1;
  const y1 = y0 + 1 >= periodY ? 0 : y0 + 1;
  const c00 = hashLattice2D(x0, y0, seed);
  const c10 = hashLattice2D(x1, y0, seed);
  const c01 = hashLattice2D(x0, y1, seed);
  const c11 = hashLattice2D(x1, y1, seed);
  const a = c00 + (c10 - c00) * u;
  const b = c01 + (c11 - c01) * u;
  return a + (b - a) * v;
}

/** Seamless periodic 2D fBm in [0, 1). */
export function periodicFbm2D(
  x: number,
  y: number,
  octaves: number,
  periodX: number,
  periodY: number,
  seed = 0,
  lacunarity = 2,
  gain = 0.5,
): number {
  let sum = 0;
  let amplitude = 0.5;
  let norm = 0;
  let frequency = 1;
  let px = periodX;
  let py = periodY;
  for (let octave = 0; octave < octaves; octave++) {
    sum +=
      amplitude *
      periodicValueNoise2D(
        x * frequency,
        y * frequency,
        Math.max(1, Math.round(px)),
        Math.max(1, Math.round(py)),
        seed + octave * 0x9e37,
      );
    norm += amplitude;
    amplitude *= gain;
    frequency *= lacunarity;
    px *= lacunarity;
    py *= lacunarity;
  }
  return norm > 0 ? sum / norm : 0;
}

/** Seamless periodic 2D ridged multifractal in [0, 1]. */
export function periodicRidged2D(
  x: number,
  y: number,
  octaves: number,
  periodX: number,
  periodY: number,
  seed = 0,
): number {
  let sum = 0;
  let amplitude = 0.5;
  let norm = 0;
  let frequency = 1;
  let px = periodX;
  let py = periodY;
  for (let octave = 0; octave < octaves; octave++) {
    const n = periodicValueNoise2D(
      x * frequency,
      y * frequency,
      Math.max(1, Math.round(px)),
      Math.max(1, Math.round(py)),
      seed + octave * 0x85eb,
    );
    const ridge = 1 - Math.abs(n * 2 - 1);
    sum += amplitude * ridge * ridge;
    norm += amplitude;
    amplitude *= 0.5;
    frequency *= 2;
    px *= 2;
    py *= 2;
  }
  return norm > 0 ? sum / norm : 0;
}

export interface PeriodicVoronoiSample {
  f1: number;
  f2: number;
  cell: number;
}

/** Seamless periodic 2D Voronoi cellular distances `(f1, f2, cell)`. */
export function periodicVoronoi2D(
  x: number,
  y: number,
  periodX: number,
  periodY: number,
  seed = 0,
  out: PeriodicVoronoiSample = { f1: 0, f2: 0, cell: 0 },
): PeriodicVoronoiSample {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const halfX = periodX * 0.5;
  const halfY = periodY * 0.5;
  let f1 = 8;
  let f2 = 8;
  let cell = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = xi + dx;
      const cy = yi + dy;
      const wx = modPositive(cx, periodX);
      const wy = modPositive(cy, periodY);
      const px = cx + hashLattice2D(wx, wy, seed);
      const py = cy + hashLattice2D(wx, wy, seed + 0x1656);
      let ddx = px - x;
      let ddy = py - y;
      if (ddx > halfX) ddx -= periodX;
      else if (ddx < -halfX) ddx += periodX;
      if (ddy > halfY) ddy -= periodY;
      else if (ddy < -halfY) ddy += periodY;
      const d = ddx * ddx + ddy * ddy;
      if (d < f1) {
        f2 = f1;
        f1 = d;
        cell = hashLattice2D(wx, wy, seed + 0x27d4);
      } else if (d < f2) {
        f2 = d;
      }
    }
  }
  out.f1 = Math.sqrt(f1);
  out.f2 = Math.sqrt(f2);
  out.cell = cell;
  return out;
}

/** Fast trilinear-interpolated 3D value noise in [0, 1) for rock/flora vertex displacement. */
export function latticeNoise3D(x: number, y: number, z: number, seed = 0): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const fx = x - xi, fy = y - yi, fz = z - zi;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  const c00 = l(hashLattice3D(xi, yi, zi, seed), hashLattice3D(xi + 1, yi, zi, seed), ux);
  const c10 = l(hashLattice3D(xi, yi + 1, zi, seed), hashLattice3D(xi + 1, yi + 1, zi, seed), ux);
  const c01 = l(hashLattice3D(xi, yi, zi + 1, seed), hashLattice3D(xi + 1, yi, zi + 1, seed), ux);
  const c11 = l(hashLattice3D(xi, yi + 1, zi + 1, seed), hashLattice3D(xi + 1, yi + 1, zi + 1, seed), ux);
  return l(l(c00, c10, uy), l(c01, c11, uy), uz);
}
