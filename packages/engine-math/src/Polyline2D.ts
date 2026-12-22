// UTF-8. Zero-Dependency 2D Polyline & Sketch Curve Geometry Operators.
// Provides arc-length measurement, bounding boxes, point-to-segment distance,
// Douglas-Peucker simplification, uniform arc-length resampling, and Binomial smoothing.

export interface Point2DLike {
  readonly x: number;
  readonly y: number;
}

export interface Bounds2D {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly w: number;
  readonly h: number;
  readonly cx: number;
  readonly cy: number;
}

export function polylineArcLength2D<T extends Point2DLike>(pts: readonly T[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    len += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y);
  }
  return len;
}

export function polylineBounds2D<T extends Point2DLike>(pts: readonly T[]): Bounds2D {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return {
    minX,
    maxX,
    minY,
    maxY,
    w: maxX - minX,
    h: maxY - minY,
    cx: (minX + maxX) * 0.5,
    cy: (minY + maxY) * 0.5,
  };
}

export function pointSegmentDistance2D(p: Point2DLike, a: Point2DLike, b: Point2DLike): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-9) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Classic Douglas-Peucker 2D polyline simplification within perpendicular tolerance `epsilon`. */
export function simplifyPolylineDouglasPeucker2D<T extends Point2DLike>(
  points: readonly T[],
  epsilon = 0.018,
): T[] {
  if (points.length <= 2) return [...points];
  let maxDist = -1;
  let maxIdx = 0;
  const first = points[0]!;
  const last = points[points.length - 1]!;
  for (let i = 1; i < points.length - 1; i++) {
    const d = pointSegmentDistance2D(points[i]!, first, last);
    if (d > maxDist) {
      maxDist = d;
      maxIdx = i;
    }
  }
  if (maxDist > epsilon) {
    const left = simplifyPolylineDouglasPeucker2D(points.slice(0, maxIdx + 1), epsilon);
    const right = simplifyPolylineDouglasPeucker2D(points.slice(maxIdx), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

/**
 * Resamples an arbitrary 2D polyline at `count` uniformly spaced arc-length stations.
 * Optional `interpolate` constructs custom point records (e.g. carrying stroke width `w`).
 */
export function resamplePolyline2D<T extends Point2DLike>(
  pts: readonly T[],
  count: number,
  interpolate?: (a: T, b: T, t: number, x: number, y: number) => T,
): T[] {
  if (pts.length === 0) return [];
  const cloneFirst = (): T =>
    interpolate ? interpolate(pts[0]!, pts[0]!, 0, pts[0]!.x, pts[0]!.y) : ({ ...pts[0]! } as T);
  if (pts.length === 1 || count <= 1) return [cloneFirst()];

  const cum: number[] = [0];
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1]! + Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y));
  }
  const total = cum[cum.length - 1]!;
  if (total < 1e-6) {
    return Array.from({ length: count }, cloneFirst);
  }

  const out: T[] = [];
  let seg = 0;
  for (let i = 0; i < count; i++) {
    const target = (i / (count - 1)) * total;
    while (seg < cum.length - 2 && cum[seg + 1]! < target) seg++;
    const span = Math.max(1e-6, cum[seg + 1]! - cum[seg]!);
    const t = Math.max(0, Math.min(1, (target - cum[seg]!) / span));
    const a = pts[seg]!;
    const b = pts[seg + 1]!;
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;
    out.push(interpolate ? interpolate(a, b, t, x, y) : ({ ...a, x, y } as T));
  }
  return out;
}

/** Endpoint-preserving `[0.25, 0.5, 0.25]` binomial 2D polyline smoother. */
export function smoothPolyline2D<T extends Point2DLike>(
  pts: readonly T[],
  iterations = 2,
  blendExtra?: (prev: T, curr: T, next: T, x: number, y: number) => T,
): T[] {
  let cur = pts.map((p) => ({ ...p }));
  for (let iter = 0; iter < iterations; iter++) {
    if (cur.length < 3) break;
    const next: T[] = [{ ...cur[0]! }];
    for (let i = 1; i < cur.length - 1; i++) {
      const a = cur[i - 1]!;
      const b = cur[i]!;
      const c = cur[i + 1]!;
      const x = a.x * 0.25 + b.x * 0.5 + c.x * 0.25;
      const y = a.y * 0.25 + b.y * 0.5 + c.y * 0.25;
      next.push(blendExtra ? blendExtra(a, b, c, x, y) : ({ ...b, x, y } as T));
    }
    next.push({ ...cur[cur.length - 1]! });
    cur = next;
  }
  return cur;
}
