import * as T from 'three';
import { FlatBVH } from '../../engine-math/src/FlatBVH';
import { hinge } from '../../webgl-manifold-paint/src/Particles';
import { scarStyles, scarHeight, scarNormal, type ScarStyle } from '../../fur-and-scars/src/Scars';
import { posed } from './skin';

export type Mark = {
  face: number;
  slot: string;
  u: number;
  v: number;
  radius: number;
  color: string;
  style: 'ink' | ScarStyle;
  /** Optional bind-space anchor used to reproject marks across implicit core topology rebuilds. */
  pos?: [number, number, number];
};
type Face = { p: [T.Vector3, T.Vector3, T.Vector3]; normal: T.Vector3 };
export function validMark(s: Mark) {
  return (
    !!s &&
    Number.isSafeInteger(s.face) &&
    s.face >= 0 &&
    s.face < 1000000 &&
    typeof s.slot === 'string' &&
    s.slot.length < 40 &&
    Number.isFinite(s.u) &&
    Number.isFinite(s.v) &&
    Number.isFinite(s.radius) &&
    s.u >= -0.001 &&
    s.v >= -0.001 &&
    s.u + s.v <= 1.001 &&
    s.radius >= 0.01 &&
    s.radius <= 0.16 &&
    typeof s.color === 'string' &&
    /^#[0-9a-f]{6}$/i.test(s.color) &&
    (s.style === 'ink' || scarStyles.includes(s.style)) &&
    (s.pos === undefined ||
      (Array.isArray(s.pos) && s.pos.length === 3 && s.pos.every(Number.isFinite)))
  );
}
// Work in bind-space after a deformed BVH hit. Pairs of coincident edges
// across texture islands are welded. A mere overlap in screen space has no
// topological relationship and can never receive ink.
export class Brush {
  private links: Int32Array;
  private cache = new Map<number, Face>();
  private map?: Map<number, number>;
  private bvh?: FlatBVH;
  private rest?: FlatBVH;
  private original: Record<string, T.TypedArray> = {};
  constructor(
    readonly g: T.BufferGeometry,
    readonly span: number,
  ) {
    const pos = g.attributes.position,
      idx = g.index!.array,
      edges = new Map<number, number>();
    this.links = new Int32Array(idx.length).fill(-1);
    const seam = new Map<string, number>(),
      alias = new Uint32Array(pos.count);
    const res = 1e6 / span;
    for (let i = 0; i < pos.count; i++) {
      const key =
        Math.round(pos.getX(i) * res) +
        ',' +
        Math.round(pos.getY(i) * res) +
        ',' +
        Math.round(pos.getZ(i) * res);
      if (!seam.has(key)) seam.set(key, i);
      alias[i] = seam.get(key)!;
    }
    for (let j = 0; j < idx.length; j += 3)
      for (let k = 0; k < 3; k++) {
        const x = alias[idx[j + ((k + 1) % 3)]],
          y = alias[idx[j + ((k + 2) % 3)]];
        if (x === y) continue;
        const e = Math.min(x, y) * pos.count + Math.max(x, y);
        const prev = edges.get(e);
        if (prev === undefined) edges.set(e, j + k);
        else if (this.links[prev] === -1) {
          this.links[prev] = j / 3;
          this.links[j + k] = Math.floor(prev / 3);
        }
      }
    const faces = g.userData.faces as Int32Array | undefined;
    if (faces) this.map = new Map(Array.from(faces, (key, i) => [key, i]));
    for (const k of ['color', 'normal', 'mwSurface'])
      if (g.attributes[k]) this.original[k] = g.attributes[k].array.slice();
  }
  reset() {
    for (const [k, arr] of Object.entries(this.original)) {
      this.g.attributes[k].array.set(arr);
      this.g.attributes[k].needsUpdate = true;
    }
  }
  prepare(palette: Float32Array) {
    const g = this.g,
      p = posed(g, palette, new Float32Array(g.attributes.position.count * 3));
    this.bvh = FlatBVH.build(p, new Uint32Array(g.index!.array));
  }
  pick(ray: T.Ray) {
    const hit = this.bvh?.intersectRay(ray);
    if (!hit) return;
    const face = this.g.userData.faces?.[hit.triangleIndex] ?? hit.triangleIndex;
    const slot = face < 0 ? this.g.userData.extra[Math.floor(-face / 1e6) - 1] : '';
    return { face: face < 0 ? -face % 1e6 : face, slot, u: hit.u, v: hit.v };
  }
  point(s: Mark) {
    const f = this.face(s.face);
    return f.p[0]
      .clone()
      .multiplyScalar(1 - s.u - s.v)
      .addScaledVector(f.p[1], s.u)
      .addScaledVector(f.p[2], s.v);
  }
  project(s: Mark, target: T.Vector3) {
    this.rest ??= FlatBVH.fromGeometry(this.g);
    const hit = this.rest.closestPointToPoint(target.x, target.y, target.z);
    if (!hit) return;
    const tri = this.face(hit.triangleIndex);
    const q = T.Triangle.getBarycoord(hit.point, ...tri.p, new T.Vector3());
    if (q) return { ...s, face: hit.triangleIndex, u: q.y, v: q.z };
  }
  private face(i: number) {
    if (this.cache.has(i)) return this.cache.get(i)!;
    const idx = this.g.index!.array;
    const p = [0, 1, 2].map((k) =>
      new T.Vector3().fromBufferAttribute(this.g.attributes.position, idx[i * 3 + k]),
    ) as Face['p'];
    const normal = T.Triangle.getNormal(...p, new T.Vector3());
    const f = { p, normal };
    this.cache.set(i, f);
    return f;
  }
  stamp(s: Mark) {
    if (!validMark(s)) throw Error('画笔参数超出范围');
    const slot = s.slot ? ((this.g.userData.extra as string[] | undefined)?.indexOf(s.slot) ?? -1) : 0;
    const key = s.slot ? -(slot + 1) * 1e6 - s.face : s.face;
    if (slot < 0) return 0;
    const start = this.map ? this.map.get(key) : key;
    if (start === undefined || start >= this.links.length / 3) return 0;
    const f = this.face(start),
      center = f.p[0]
        .clone()
        .multiplyScalar(1 - s.u - s.v)
        .addScaledVector(f.p[1], s.u)
        .addScaledVector(f.p[2], s.v);
    const g = this.g,
      idx = g.index!.array,
      color = new T.Color(s.color);
    const seed = Math.abs(f.normal.y) < 0.92 ? new T.Vector3(0, 1, 0) : new T.Vector3(0, 0, 1);
    const tangent = seed.cross(f.normal).normalize();
    const items = [{ id: start, c: center, x: tangent }];
    const seen = new Set([start]),
      painted = new Set<number>(),
      r = s.radius * this.span;
    const dir = new T.Vector3(),
      near = new T.Vector3(),
      n = new T.Vector3(),
      rgb = new T.Color();
    for (let j = 0; j < items.length; j++) {
      const { id, c, x } = items[j],
        q = this.face(id),
        y = new T.Vector3().crossVectors(q.normal, x);
      for (let k = 0; k < 3; k++) {
        const i = idx[3 * id + k];
        if (painted.has(i)) continue;
        dir.subVectors(q.p[k], c);
        const dist = dir.length() / r;
        if (dist >= 1) continue;
        const a = dir.dot(x) / r,
          b = dir.dot(y) / r;
        let amount = 0.95 * (1 - T.MathUtils.smoothstep(dist, 0.48, 1));
        if (s.style !== 'ink') {
          const height = scarHeight(s.style, a, b);
          const grad = scarNormal(s.style, a, b, 0.46);
          n.fromBufferAttribute(g.attributes.normal, i)
            .addScaledVector(x, grad[0] * amount)
            .addScaledVector(y, grad[1] * amount)
            .normalize();
          n.toArray(g.attributes.normal.array, i * 3);
          amount *= Math.min(1, Math.abs(height) * 17);
        }
        if (amount > 0.002) {
          rgb
            .fromBufferAttribute(g.attributes.color as T.BufferAttribute, i)
            .lerp(color, amount)
            .toArray(g.attributes.color.array, i * 3);
          const m = g.attributes.mwSurface;
          if (m) m.setY(i, m.getY(i) * (1 - amount));
          painted.add(i);
        }
      }
      for (let k = 0; k < 3; k++) {
        const next = this.links[id * 3 + k];
        if (next < 0 || seen.has(next)) continue;
        const p = q.p[(k + 1) % 3];
        dir.subVectors(q.p[(k + 2) % 3], p);
        near.subVectors(c, p);
        if (
          near
            .addScaledVector(dir, -T.MathUtils.clamp(near.dot(dir) / Math.max(1e-14, dir.lengthSq()), 0, 1))
            .lengthSq() >
          r * r
        )
          continue;
        const h = hinge(q, this.face(next), k);
        items.push({
          id: next,
          c: c.clone().sub(h.origin).applyAxisAngle(h.axis, h.angle).add(h.origin),
          x: x.clone().applyAxisAngle(h.axis, h.angle),
        });
        seen.add(next);
      }
    }
    for (const k of Object.keys(this.original)) g.attributes[k].needsUpdate = true;
    return painted.size;
  }
}
