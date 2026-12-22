// UTF-8. Zero-dependency scalar math, interpolation, easing, simplex projection, and polyline simplification.

export const DEG_TO_RAD = Math.PI / 180;
export const RAD_TO_DEG = 180 / Math.PI;

export function degToRad(deg: number): number {
  return deg * DEG_TO_RAD;
}

export function radToDeg(rad: number): number {
  return rad * RAD_TO_DEG;
}

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function inverseLerp(a: number, b: number, value: number): number {
  const span = b - a;
  return Math.abs(span) > 1e-12 ? clamp01((value - a) / span) : 0;
}

export function remap(inMin: number, inMax: number, outMin: number, outMax: number, value: number): number {
  return lerp(outMin, outMax, inverseLerp(inMin, inMax, value));
}

export function modPositive(value: number, period: number): number {
  return ((value % period) + period) % period;
}

export function smooth01(t: number): number {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

/**
 * GLSL-ordered Hermite smoothstep(edge0, edge1, x).
 * Note: argument order is `(edge0, edge1, x)` — intentionally distinct from `THREE.MathUtils.smoothstep(x, min, max)`.
 */
export function smoothstep(edge0: number, edge1: number, x: number): number {
  const span = edge1 - edge0;
  if (Math.abs(span) <= 1e-12) return x >= edge1 ? 1 : 0;
  const t = clamp01((x - edge0) / span);
  return t * t * (3 - 2 * t);
}

export function smootherstep(edge0: number, edge1: number, x: number): number {
  const span = edge1 - edge0;
  if (Math.abs(span) <= 1e-12) return x >= edge1 ? 1 : 0;
  const t = clamp01((x - edge0) / span);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

export function easeInCubic(t: number): number {
  const x = clamp01(t);
  return x * x * x;
}

export function easeOutCubic(t: number): number {
  const x = 1 - clamp01(t);
  return 1 - x * x * x;
}

export function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/**
 * Exact Euclidean projection of `row[offset .. offset + m)` onto the unit probability simplex
 * `{ w >= 0, sum(w) = 1 }` in O(m log m) time (Duchi et al., ICML 2008).
 */
export function projectOntoSimplex(
  row: Float32Array,
  offset = 0,
  m = row.length - offset,
  scratch?: Float32Array,
): void {
  if (m <= 0) return;
  const sorted = scratch && scratch.length >= m ? scratch.subarray(0, m) : new Float32Array(m);
  for (let j = 0; j < m; j++) sorted[j] = row[offset + j]!;
  sorted.sort((a, b) => b - a);

  let cssv = 0;
  let rho = 0;
  for (let j = 0; j < m; j++) {
    cssv += sorted[j]!;
    const t = (cssv - 1) / (j + 1);
    if (sorted[j]! - t > 0) rho = j;
  }
  let sumRho = 0;
  for (let j = 0; j <= rho; j++) sumRho += sorted[j]!;
  const theta = (sumRho - 1) / (rho + 1);

  let total = 0;
  for (let j = 0; j < m; j++) {
    const v = Math.max(0, row[offset + j]! - theta);
    row[offset + j] = v;
    total += v;
  }
  if (total > 1e-12) {
    const inv = 1 / total;
    for (let j = 0; j < m; j++) row[offset + j] = row[offset + j]! * inv;
  }
}

export function pointToSegmentDistance3D(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
): number {
  const vx = bx - ax;
  const vy = by - ay;
  const vz = bz - az;
  const len2 = vx * vx + vy * vy + vz * vz;
  const t = len2 > 1e-10 ? clamp01(((px - ax) * vx + (py - ay) * vy + (pz - az) * vz) / len2) : 0;
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy), pz - (az + t * vz));
}

/**
 * Ramer-Douglas-Peucker 2D polyline simplification for touch/pen stroke capture.
 */
export function rdpSimplifyPolyline2D<T extends { readonly x: number; readonly y: number }>(
  points: readonly T[],
  epsilon: number,
): T[] {
  if (points.length <= 2 || !(epsilon > 0)) return [...points];
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const epsSq = epsilon * epsilon;
  const stack: [number, number][] = [[0, points.length - 1]];

  while (stack.length > 0) {
    const [i0, i1] = stack.pop()!;
    if (i1 - i0 <= 1) continue;
    const a = points[i0]!;
    const b = points[i1]!;
    const vx = b.x - a.x;
    const vy = b.y - a.y;
    const lenSq = vx * vx + vy * vy;

    let maxDistSq = -1;
    let split = -1;
    for (let i = i0 + 1; i < i1; i++) {
      const p = points[i]!;
      const t = lenSq > 1e-12 ? clamp01(((p.x - a.x) * vx + (p.y - a.y) * vy) / lenSq) : 0;
      const dx = p.x - (a.x + t * vx);
      const dy = p.y - (a.y + t * vy);
      const dSq = dx * dx + dy * dy;
      if (dSq > maxDistSq) {
        maxDistSq = dSq;
        split = i;
      }
    }
    if (maxDistSq > epsSq && split > i0) {
      keep[split] = 1;
      stack.push([i0, split], [split, i1]);
    }
  }

  const out: T[] = [];
  for (let i = 0; i < points.length; i++) {
    if (keep[i]) out.push(points[i]!);
  }
  return out;
}

/**
 * Ramer-Douglas-Peucker 3D polyline simplification for medial skeleton curve extraction.
 */
export function rdpSimplifyPolyline3D(
  points: readonly (readonly [number, number, number])[],
  epsilon: number,
): [number, number, number][] {
  if (points.length <= 2 || !(epsilon > 0)) {
    return points.map((p) => [p[0], p[1], p[2]]);
  }
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];

  while (stack.length > 0) {
    const [i0, i1] = stack.pop()!;
    if (i1 - i0 <= 1) continue;
    const a = points[i0]!;
    const b = points[i1]!;
    let maxDist = -1;
    let split = -1;
    for (let i = i0 + 1; i < i1; i++) {
      const p = points[i]!;
      const d = pointToSegmentDistance3D(p[0], p[1], p[2], a[0], a[1], a[2], b[0], b[1], b[2]);
      if (d > maxDist) {
        maxDist = d;
        split = i;
      }
    }
    if (maxDist > epsilon && split > i0) {
      keep[split] = 1;
      stack.push([i0, split], [split, i1]);
    }
  }

  const out: [number, number, number][] = [];
  for (let i = 0; i < points.length; i++) {
    if (keep[i]) {
      const p = points[i]!;
      out.push([p[0], p[1], p[2]]);
    }
  }
  return out;
}
