import { Vector3 } from 'three';
import type { SurfaceAtlas, SurfaceFace } from './Atlas.js';
export type PaintFace = Pick<SurfaceFace, 'p' | 'normal' | 'uv' | 'chart' | 'neighbors'>;
export interface PaintSurface {
  size: number;
  faces: ArrayLike<PaintFace>;
}
export type Bary = [number, number, number];
export interface SurfacePoint {
  face: number;
  bary: Bary;
}
export function surfacePosition(atlas: PaintSurface, point: SurfacePoint) {
  const p = atlas.faces[point.face]!.p;
  return p[0]
    .clone()
    .multiplyScalar(point.bary[0])
    .addScaledVector(p[1], point.bary[1])
    .addScaledVector(p[2], point.bary[2]);
}
function barycentric(f: PaintFace, p: Vector3): Bary {
  const a = new Vector3().subVectors(f.p[1], f.p[0]),
    b = new Vector3().subVectors(f.p[2], f.p[0]),
    v = p.clone().sub(f.p[0]);
  const aa = a.dot(a),
    ab = a.dot(b),
    bb = b.dot(b),
    av = v.dot(a),
    bv = v.dot(b),
    det = aa * bb - ab * ab;
  const y = (av * bb - bv * ab) / det,
    z = (bv * aa - av * ab) / det;
  return [1 - y - z, y, z];
}
export function locateOnFace(atlas: PaintSurface, face: number, position: Vector3): SurfacePoint {
  return { face, bary: barycentric(atlas.faces[face]!, position) };
}
export function hinge(
  a: Pick<PaintFace, 'p' | 'normal'>,
  b: Pick<PaintFace, 'p' | 'normal'>,
  side: number,
) {
  const origin = a.p[(side + 1) % 3]!,
    axis = new Vector3().subVectors(a.p[(side + 2) % 3]!, origin).normalize();
  const angle = Math.atan2(
    axis.dot(new Vector3().crossVectors(a.normal, b.normal)),
    a.normal.dot(b.normal),
  );
  return { origin, axis, angle };
}
/** A virtual cut can have two UV copies inside a single connected chart (for instance, an annulus slit). */
export function isUvCut(a: PaintFace, b: PaintFace, side: number) {
  if (a.chart !== b.chart) return true;
  for (const k of [(side + 1) % 3, (side + 2) % 3]) {
    const other = b.p.findIndex((p) => p.equals(a.p[k]!));
    if (other < 0 || !b.uv[other]!.equals(a.uv[k]!)) return true;
  }
  return false;
}
export function walkSurface(atlas: PaintSurface, start: SurfacePoint, tangent: Vector3, distance: number) {
  if (!Number.isFinite(distance) || distance < 0) throw new RangeError('Invalid distance');
  let face = start.face,
    point = surfacePosition(atlas, start),
    remaining = distance;
  let f = atlas.faces[face]!;
  const direction = tangent.clone().addScaledVector(f.normal, -tangent.dot(f.normal)).normalize();
  let crossed = 0,
    uvCuts = 0,
    reason = 'complete',
    zeroSteps = 0;
  if (!direction.lengthSq() && remaining > 0) reason = 'zero-tangent';
  while (remaining > 0 && reason === 'complete') {
    f = atlas.faces[face]!;
    const startB = barycentric(f, point),
      endB = barycentric(f, point.clone().add(direction));
    let length = Infinity,
      side = -1;
    for (let k = 0; k < 3; k++) {
      const d = endB[k]! - startB[k]!;
      if (d >= -1e-12) continue;
      const t = Math.max(0, -startB[k]! / d);
      if (t < length) {
        length = t;
        side = k;
      }
    }
    if (length >= remaining) {
      point.addScaledVector(direction, remaining);
      remaining = 0;
      break;
    }
    point.addScaledVector(direction, length);
    remaining -= length;
    const next = f.neighbors[side] ?? -1;
    if (next < 0) {
      reason = 'boundary';
      break;
    }
    if (isUvCut(f, atlas.faces[next]!, side)) uvCuts++;
    const h = hinge(f, atlas.faces[next]!, side);
    direction.applyAxisAngle(h.axis, h.angle).normalize();
    face = next;
    crossed++;
    zeroSteps = length < 1e-12 ? zeroSteps + 1 : 0;
    if (zeroSteps > atlas.faces.length || crossed > 100000) {
      reason = 'vertex-limit';
      break;
    }
  }
  return {
    point: locateOnFace(atlas, face, point),
    direction,
    crossed,
    uvCuts,
    travelled: distance - remaining,
    remaining,
    reason,
  };
}

export class SurfacePaint<T extends PaintSurface = SurfaceAtlas> {
  readonly pixels: Uint8Array;
  private coverage: Uint8Array;
  constructor(
    readonly atlas: T,
    readonly size = atlas.size,
    background: readonly number[] = [28, 58, 66, 255],
    initialPixels?: Uint8Array,
  ) {
    if (!Number.isInteger(size) || size < 2) throw new RangeError('Invalid texture size');
    if (initialPixels && initialPixels.length !== size * size * 4)
      throw new RangeError('Invalid paint buffer');
    this.pixels = initialPixels ?? new Uint8Array(size * size * 4);
    this.coverage = new Uint8Array(size * size);
    if (!initialPixels) for (let i = 0; i < this.pixels.length; i += 4) this.pixels.set(background, i);
  }
  /** Unfold neighbouring faces across their shared hinges. A disconnected close surface receives no ink. */
  stamp(point: SurfacePoint, radius: number, color: readonly [number, number, number], opacity = 1) {
    if (!(radius > 0 && Number.isFinite(radius)) || !(opacity >= 0 && opacity <= 1))
      throw new RangeError('Invalid brush');
    const centres = new Map<number, Vector3>([[point.face, surfacePosition(this.atlas, point)]]),
      queue = [point.face],
      touched = new Set<number>();
    this.coverage.fill(0);
    for (let n = 0; n < queue.length; n++) {
      const id = queue[n]!,
        f = this.atlas.faces[id]!,
        c = centres.get(id)!;
      const [a, b, d] = f.uv,
        denom = (b.y - d.y) * (a.x - d.x) + (d.x - b.x) * (a.y - d.y);
      const xs = f.uv.map((p) => p.x * this.size),
        ys = f.uv.map((p) => p.y * this.size);
      const sample = new Vector3();
      for (
        let y = Math.max(0, Math.floor(Math.min(...ys)));
        y < Math.min(this.size, Math.ceil(Math.max(...ys)));
        y++
      )
        for (
          let x = Math.max(0, Math.floor(Math.min(...xs)));
          x < Math.min(this.size, Math.ceil(Math.max(...xs)));
          x++
        ) {
          const u = (x + 0.5) / this.size,
            v = (y + 0.5) / this.size,
            wa = ((b.y - d.y) * (u - d.x) + (d.x - b.x) * (v - d.y)) / denom;
          const wb = ((d.y - a.y) * (u - d.x) + (a.x - d.x) * (v - d.y)) / denom,
            wc = 1 - wa - wb;
          if (Math.min(wa, wb, wc) < -1e-8) continue;
          sample.copy(f.p[0]).multiplyScalar(wa).addScaledVector(f.p[1], wb).addScaledVector(f.p[2], wc);
          const dist = sample.distanceTo(c);
          if (dist >= radius) continue;
          const k = y * this.size + x;
          this.coverage[k] = Math.max(
            this.coverage[k]!,
            Math.round(255 * opacity * Math.min(1, (1 - dist / radius) * 5)),
          );
          touched.add(k);
        }
      for (let side = 0; side < 3; side++) {
        const next = f.neighbors[side]!;
        if (next < 0 || centres.has(next)) continue;
        const e = f.p[(side + 1) % 3]!,
          edge = f.p[(side + 2) % 3]!.clone().sub(e),
          dv = c.clone().sub(e);
        const t = Math.max(0, Math.min(1, dv.dot(edge) / edge.lengthSq()));
        if (dv.addScaledVector(edge, -t).length() > radius) continue;
        const h = hinge(f, this.atlas.faces[next]!, side);
        centres.set(next, c.clone().sub(h.origin).applyAxisAngle(h.axis, h.angle).add(h.origin));
        queue.push(next);
      }
    }
    for (const i of touched) {
      const a = this.coverage[i]! / 255;
      const oldAlpha = this.pixels[4 * i + 3]! / 255,
        newAlpha = a + oldAlpha * (1 - a);
      if (newAlpha > 0)
        for (let k = 0; k < 3; k++)
          this.pixels[4 * i + k] = Math.round(
            (this.pixels[4 * i + k]! * oldAlpha * (1 - a) + color[k]! * a) / newAlpha,
          );
      this.pixels[4 * i + 3] = Math.round(255 * newAlpha);
    }
    return {
      texels: touched.size,
      faces: queue.length,
      chartIds: [...new Set(queue.map((i) => this.atlas.faces[i]!.chart))],
      charts: new Set(queue.map((i) => this.atlas.faces[i]!.chart)).size,
    };
  }
}
