import { BufferAttribute, BufferGeometry, Vector3 } from 'three';

export interface GroomOptions {
  min: Vector3;
  max: Vector3;
  size: readonly [number, number, number];
  sdf: (p: Vector3) => number;
  comb: (p: Vector3) => Vector3;
  lift?: number;
}
/** Sample distance and a tangent comb projected against the SDF gradient. */
export class GroomVolume {
  readonly distances: Float32Array;
  readonly flow: Float32Array;
  readonly min: Vector3;
  readonly max: Vector3;
  readonly size: readonly [number, number, number];
  readonly step: Vector3;
  constructor(options: GroomOptions) {
    this.min = options.min.clone();
    this.max = options.max.clone();
    this.size = [...options.size];
    const [nx, ny, nz] = this.size;
    if (!this.size.every((n) => Number.isInteger(n) && n >= 2) || nx * ny * nz > 16_777_216)
      throw new RangeError('Invalid volume resolution');
    this.step = this.max
      .clone()
      .sub(this.min)
      .divide(new Vector3(nx - 1, ny - 1, nz - 1));
    if (!this.step.toArray().every((s) => Number.isFinite(s) && s > 0))
      throw new RangeError('Invalid volume bounds');
    this.distances = new Float32Array(nx * ny * nz);
    this.flow = new Float32Array(3 * nx * ny * nz);
    const p = new Vector3(),
      normal = new Vector3();
    for (let z = 0, i = 0; z < nz; z++)
      for (let y = 0; y < ny; y++)
        for (let x = 0; x < nx; x++, i++) {
          p.set(x, y, z).multiply(this.step).add(this.min);
          this.distances[i] = options.sdf(p);
          if (!Number.isFinite(this.distances[i])) throw new RangeError('SDF returned a nonfinite value');
        }
    const at = (x: number, y: number, z: number) => this.distances[(z * ny + y) * nx + x]!;
    for (let z = 0, i = 0; z < nz; z++)
      for (let y = 0; y < ny; y++)
        for (let x = 0; x < nx; x++, i++) {
          const lo = [Math.max(0, x - 1), Math.max(0, y - 1), Math.max(0, z - 1)],
            hi = [Math.min(nx - 1, x + 1), Math.min(ny - 1, y + 1), Math.min(nz - 1, z + 1)];
          normal
            .set(
              (at(hi[0]!, y, z) - at(lo[0]!, y, z)) / ((hi[0]! - lo[0]!) * this.step.x),
              (at(x, hi[1]!, z) - at(x, lo[1]!, z)) / ((hi[1]! - lo[1]!) * this.step.y),
              (at(x, y, hi[2]!) - at(x, y, lo[2]!)) / ((hi[2]! - lo[2]!) * this.step.z),
            )
            .normalize();
          p.set(x, y, z).multiply(this.step).add(this.min);
          const tangent = options.comb(p).clone();
          if (!tangent.toArray().every(Number.isFinite))
            throw new RangeError('Comb returned a nonfinite vector');
          tangent.addScaledVector(normal, -normal.dot(tangent));
          tangent
            .normalize()
            .addScaledVector(normal, options.lift ?? 0.35)
            .normalize()
            .toArray(this.flow, 3 * i);
        }
  }
  sample(p: Vector3, out = new Vector3()) {
    const g = p.clone().sub(this.min).divide(this.step),
      [nx, ny, nz] = this.size;
    g.clamp(new Vector3(), new Vector3(nx - 1, ny - 1, nz - 1));
    const x = Math.min(nx - 2, Math.floor(g.x)),
      y = Math.min(ny - 2, Math.floor(g.y)),
      z = Math.min(nz - 2, Math.floor(g.z));
    const u = g.x - x,
      v = g.y - y,
      w = g.z - z;
    let distance = 0;
    out.set(0, 0, 0);
    for (let k = 0; k < 8; k++) {
      const a = k & 1,
        b = (k >> 1) & 1,
        c = k >> 2,
        i = ((z + c) * ny + y + b) * nx + x + a,
        weight = (a ? u : 1 - u) * (b ? v : 1 - v) * (c ? w : 1 - w);
      distance += weight * this.distances[i]!;
      out.x += weight * this.flow[3 * i]!;
      out.y += weight * this.flow[3 * i + 1]!;
      out.z += weight * this.flow[3 * i + 2]!;
    }
    return { direction: out.normalize(), distance };
  }
}

export function traceStrand(field: GroomVolume, root: Vector3, length: number, steps = 8) {
  if (!Number.isInteger(steps) || steps < 1 || !Number.isFinite(length) || length < 0)
    throw new RangeError('Invalid strand');
  const points = [root.clone()],
    p = root.clone(),
    h = length / steps,
    mid = new Vector3(),
    d = new Vector3();
  for (let i = 0; i < steps; i++) {
    field.sample(p, d);
    mid.copy(p).addScaledVector(d, h / 2);
    field.sample(mid, d);
    points.push(p.addScaledVector(d, h).clone());
  }
  return points;
}
export interface Follicle {
  rank: number;
  face: number;
  position: Vector3;
  normal: Vector3;
}
const frac = (x: number) => x - Math.floor(x);
/** Area CDF with independent irrational rotations. Increasing count appends roots to exactly the same sequence. */
export function sampleFollicles(surface: BufferGeometry, count: number, seed = 0): Follicle[] {
  if (!Number.isSafeInteger(count) || count < 0 || !Number.isSafeInteger(seed))
    throw new RangeError('Invalid follicle count or seed');
  const pos = surface.getAttribute('position'),
    idx = surface.index,
    n = Math.floor((idx?.count ?? pos.count) / 3);
  const verts = (i: number) =>
    [0, 1, 2].map((k) => new Vector3().fromBufferAttribute(pos, idx?.getX(3 * i + k) ?? 3 * i + k));
  let sum = 0;
  const cdf = new Float64Array(n);
  const tmp = new Vector3();
  for (let i = 0; i < n; i++) {
    const [a, b, c] = verts(i) as [Vector3, Vector3, Vector3];
    sum += tmp.subVectors(b, a).cross(c.sub(a)).length() * 0.5;
    cdf[i] = sum;
  }
  if (!(sum > 0)) throw new RangeError('Empty follicle surface');
  const phase = frac((seed >>> 0) * 0.00000011920928955078125),
    roots: Follicle[] = [];
  for (let rank = 0; rank < count; rank++) {
    const k = rank + 0.5,
      value = sum * frac(k * 0.6180339887498949 + phase);
    let lo = 0,
      hi = n - 1;
    while (lo < hi) {
      const m = (lo + hi) >>> 1;
      if (cdf[m]! <= value) lo = m + 1;
      else hi = m;
    }
    const [a, b, c] = verts(lo) as [Vector3, Vector3, Vector3],
      s = Math.sqrt(frac(k * Math.SQRT2 + phase)),
      u = frac(k * Math.sqrt(3) + phase);
    const normal = tmp.subVectors(b, a).cross(new Vector3().subVectors(c, a)).normalize().clone();
    const position = a
      .multiplyScalar(1 - s)
      .addScaledVector(b, s * (1 - u))
      .addScaledVector(c, s * u);
    roots.push({ rank, face: lo, position, normal });
  }
  return roots;
}
export function follicleOpacity(rank: number, visible: number, fade = 24) {
  const t = Math.max(0, Math.min(1, (visible - rank) / Math.max(1, fade)));
  return t * t * (3 - 2 * t);
}
/** Root-anchored tapered ribbons. Visible count changes in the shader without resampling. */
export function strandGeometry(
  field: GroomVolume,
  roots: readonly Follicle[],
  length = 0.18,
  width = 0.012,
  steps = 7,
) {
  const position: number[] = [],
    tangent: number[] = [],
    rank: number[] = [],
    along: number[] = [],
    across: number[] = [],
    widthOffset: number[] = [],
    normal: number[] = [],
    indices: number[] = [];
  for (const root of roots) {
    const points = traceStrand(
      field,
      root.position,
      length * (0.8 + 0.4 * frac((root.rank + 0.5) * 0.61803398875)),
      steps,
    );
    let axis = new Vector3(0, 1, 0);
    const base = position.length / 3;
    for (let k = 0; k <= steps; k++) {
      const t = points[Math.min(steps, k + 1)]!.clone()
        .sub(points[Math.max(0, k - 1)]!)
        .normalize();
      if (k === 0)
        axis = (
          Math.abs(t.dot(root.normal)) < 0.98
            ? root.normal
            : new Vector3(Math.abs(t.x) < 0.9 ? 1 : 0, Math.abs(t.x) < 0.9 ? 0 : 1, 0)
        )
          .clone()
          .cross(t);
      axis.addScaledVector(t, -t.dot(axis)).normalize();
      const w = width * (1 - k / steps) * 0.5;
      for (const sign of [-1, 1]) {
        position.push(
          ...points[k]!.clone()
            .addScaledVector(axis, sign * w)
            .toArray(),
        );
        widthOffset.push(axis.x * sign * w, axis.y * sign * w, axis.z * sign * w);
        tangent.push(t.x, t.y, t.z);
        rank.push(root.rank);
        along.push(k / steps);
        across.push(sign);
        normal.push(root.normal.x, root.normal.y, root.normal.z);
      }
      if (k < steps) {
        const j = base + 2 * k;
        indices.push(j, j + 1, j + 2, j + 1, j + 3, j + 2);
      }
    }
  }
  const geometry = new BufferGeometry();
  for (const [name, values, stride] of [
    ['position', position, 3],
    ['strandTangent', tangent, 3],
    ['strandOffset', widthOffset, 3],
    ['rank', rank, 1],
    ['along', along, 1],
    ['across', across, 1],
    ['rootNormal', normal, 3],
  ] as const)
    geometry.setAttribute(name, new BufferAttribute(Float32Array.from(values), stride));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}
