import { fitClearance } from './clearance';
import { cavity } from './valley';
import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { FlatBVH } from '../../engine-math/src/FlatBVH';
import { World, defineComponent } from '../../engine-ecs/src/World';
import type { Packet } from './actors';

export type Edit = { scale: number; hidden: boolean; source?: string; part?: string };
export type Edits = Record<string, Edit>;
type Socket = { code: string; indices: number[]; edit: Edit };
const mount = defineComponent<Socket>('mount');
export const untouched = (): Edit => ({ scale: 1, hidden: false });
export function available(a: Packet) {
  const h = a.header,
    locked = new Set<number>(),
    present = new Set(a.slot);
  const parents = new Set(h.nodes.map((m) => m.parent));
  for (let j = 0; j < h.lod0Count; j += 3) {
    const x = a.slot[a.index[j]],
      y = a.slot[a.index[j + 1]],
      z = a.slot[a.index[j + 2]];
    if (x !== y || y !== z) {
      locked.add(x);
      locked.add(y);
      locked.add(z);
    }
  }
  const groups = new Map<string, number[]>();
  for (const [j, m] of h.nodes.entries()) {
    if (!/^[KSWDGVMTAP]/.test(m.part)) continue;
    const slots = groups.get(m.part) ?? [];
    if (parents.has(m.id) || !present.has(j + 1)) locked.add(j + 1);
    slots.push(j + 1);
    groups.set(m.part, slots);
  }
  return [...groups]
    .filter(([, slots]) => slots.length <= 2 && slots.every((n) => !locked.has(n)))
    .map(([code, indices]) => ({
      code,
      indices: indices.sort((x, y) => h.nodes[x - 1].matrix[3] - h.nodes[y - 1].matrix[3]),
    }));
}
export function anchor(a: Packet, slot: number) {
  const m = a.header.nodes[slot - 1].matrix;
  return new T.Vector3(m[3], m[7], m[11]);
}
// Keep the socket footprint unchanged when editing the length of a tip.
function extend(v: T.Vector3, gain: number, size: number) {
  return v.multiplyScalar(1 + (gain - 1) * T.MathUtils.smoothstep(v.length() / size, 0.045, 0.43));
}
export function extract(a: Packet, slot: number) {
  const pivot = anchor(a, slot),
    p = new T.Vector3(),
    c = new T.Vector3(),
    v: number[] = [],
    tri: number[] = [];
  let extent = 0;
  for (let i = 0; i < a.slot.length; i++)
    if (a.slot[i] === slot) {
      v.push(i);
      p.fromArray(a.positions, i * 3).sub(pivot);
      c.add(p);
      extent = Math.max(extent, p.length());
    }
  for (let i = 0; i < a.header.lod0Count; i += 3)
    if (a.slot[a.index[i]] === slot) {
      if (a.slot[a.index[i + 1]] !== slot || a.slot[a.index[i + 2]] !== slot)
        throw Error('不可拆分的连接面');
      tri.push(a.index[i], a.index[i + 1], a.index[i + 2]);
    }
  if (!tri.length || !(extent > 0.0001)) throw Error('没有可用的安装面');
  const node = a.header.nodes[slot - 1],
    parent = a.header.nodes.find((m) => m.id === node.parent)!;
  const headScale = Math.hypot(...parent.matrix.filter((_, j) => j % 4 !== 3)) / Math.sqrt(3);
  const rootSpan = v.map((i) => p.fromArray(a.positions, i * 3).distanceTo(pivot)).sort((a, b) => a - b)[
    Math.floor(v.length * 0.1)
  ];
  return { pivot, extent, axis: c.normalize(), v, tri, headScale, rootSpan, kind: node.part[0] };
}
type Region = ReturnType<typeof extract>;
export function localOrgan(data: Packet, src: Region) {
  const g = new T.BufferGeometry(),
    n = src.v.length,
    ids = new Uint32Array(data.slot.length);
  const pos = new Float32Array(n * 3),
    normals = new Float32Array(n * 3),
    colors = new Float32Array(n * 3),
    surface = new Float32Array(n * 2);
  const tmp = new T.Vector3();
  for (let j = 0; j < n; j++) {
    const i = src.v[j];
    ids[i] = j;
    tmp
      .fromArray(data.positions, i * 3)
      .sub(src.pivot)
      .toArray(pos, 3 * j);
    for (let k = 0; k < 3; k++) {
      normals[3 * j + k] = data.normals[i * 3 + k];
      colors[3 * j + k] = (data.pigment[4 * i + k] / 255) ** 2.2;
    }
    surface[j * 2] = data.regions[i];
    surface[2 * j + 1] = data.pigment[i * 4 + 3] / 255;
  }
  g.setAttribute('position', new T.BufferAttribute(pos, 3));
  g.setAttribute('normal', new T.BufferAttribute(normals, 3));
  g.setAttribute('color', new T.BufferAttribute(colors, 3));
  g.setAttribute('mwSurface', new T.BufferAttribute(surface, 2));
  g.setIndex(src.tri.map((i) => ids[i]));
  return g;
}
// Transfer the recipient organ's blended skin weights by barycentric
// interpolation on its nearest triangle. Bone numbers never cross rigs.
export function retarget(a: Packet, dst: Region, donor: Packet, src: Region, scale: number) {
  const g = localOrgan(donor, src),
    p = g.attributes.position,
    n = g.attributes.normal;
  const bvh = FlatBVH.build(a.positions, new Uint32Array(dst.tri));
  const joint = new Uint8Array(p.count * 4),
    weights = new Float32Array(p.count * 4);
  const tri = new T.Triangle(),
    bary = new T.Vector3(),
    v = new T.Vector3(),
    t = new T.Vector3();
  const rot = new T.Quaternion().setFromUnitVectors(src.axis, dst.axis);
  // A curled horn and a branching antler have very different spreads, even
  // at the same head size. Do not inflate a short horn to the full antler span.
  let fit = dst.extent / src.extent;
  if (dst.kind === 'K' || dst.kind === 'S') {
    const host = dst.headScale / Math.max(0.01, src.headScale);
    const root = dst.rootSpan / Math.max(0.001, src.rootSpan);
    const native = 0.78 * host + 0.22 * T.MathUtils.clamp(root, 0.72 * host, 1.26 * host);
    fit = T.MathUtils.clamp(native, fit * 0.38, fit * 1.18);
    rot.identity().slerp(new T.Quaternion().setFromUnitVectors(src.axis, dst.axis), 0.38);
  }
  const ids = [0, 0, 0],
    influences = new Map<number, number>();
  for (let j = 0; j < p.count; j++) {
    v.fromBufferAttribute(p, j).applyQuaternion(rot).multiplyScalar(fit);
    t.copy(v).add(dst.pivot);
    const hit = bvh.closestPointToPoint(t.x, t.y, t.z)!;
    for (let k = 0; k < 3; k++) ids[k] = dst.tri[hit.triangleIndex * 3 + k];
    tri.a.fromArray(a.positions, ids[0] * 3);
    tri.b.fromArray(a.positions, ids[1] * 3);
    tri.c.fromArray(a.positions, ids[2] * 3);
    if (!tri.getBarycoord(hit.point, bary)) bary.set(1, 0, 0);
    influences.clear();
    for (let k = 0; k < 3; k++)
      for (let t = 4 * ids[k]; t < 4 * ids[k] + 4; t++) {
        const w = a.colors[t] * Math.max(0, bary.getComponent(k));
        if (w > 0) influences.set(a.bones[t], (influences.get(a.bones[t]) ?? 0) + w);
      }
    const best = [...influences].sort((a, b) => b[1] - a[1]).slice(0, 4),
      total = best.reduce((x, v) => x + v[1], 0);
    if (!total) throw Error('缺失宿主权重');
    best.forEach(([bone, w], k) => {
      joint[4 * j + k] = bone;
      weights[4 * j + k] = w / total;
    });
    // Fit the proximal root to the actual socket even for a recessed donor hinge.
    const seat = 1 - T.MathUtils.smoothstep(v.length() / (src.extent * fit), 0.024, 0.13);
    t.copy(hit.point).sub(dst.pivot);
    extend(v, scale, src.extent * fit)
      .lerp(t, seat * 0.75)
      .add(dst.pivot)
      .toArray(p.array, 3 * j);
    t.fromBufferAttribute(n, j)
      .applyQuaternion(rot)
      .normalize()
      .toArray(n.array, 3 * j);
  }
  g.setAttribute('mwJoint', new T.BufferAttribute(joint, 4));
  g.setAttribute('mwWeight', new T.BufferAttribute(weights, 4));
  return g;
}
export function validateEdit(code: string, e: Edit) {
  const face = /^[VM]/.test(code);
  if (
    !e ||
    !Number.isFinite(e.scale) ||
    e.scale < (face ? 0.87 : 0.65) ||
    e.scale > (face ? 1.16 : 1.44) ||
    typeof e.hidden !== 'boolean' ||
    (face && e.hidden)
  )
    throw Error('无效零件调整');
  if (e.source !== undefined || e.part !== undefined) {
    if (
      !e.source ||
      !e.part ||
      !/^([CFN])\d{3}$/.test(e.source) ||
      !/^[A-Z]\d{2}$/.test(e.part) ||
      e.part[0] !== code[0]
    )
      throw Error('零件类型不匹配');
  }
}
export class Wardrobe {
  readonly world = new World();
  readonly slots: ReturnType<typeof available>;
  constructor(
    readonly data: Packet,
    readonly rest: T.BufferGeometry,
    readonly original: Packet = data,
  ) {
    this.slots = available(data);
    for (const s of this.slots)
      this.world.addComponent(this.world.spawn(), mount, { ...s, edit: untouched() });
  }
  build(edits: Edits, packets: Map<string, Packet>, shaped = false) {
    const a = this.data,
      base = this.rest.clone(),
      p = base.attributes.position;
    const hidden = new Set<number>(),
      extras: T.BufferGeometry[] = [],
      faceKeys: string[] = [],
      extraIds: number[] = [],
      v = new T.Vector3();
    this.world.forEach1(mount, (_, s) => {
      const e = edits[s.code] ?? untouched();
      validateEdit(s.code, e);
      s.edit = e;
      if (e.hidden) {
        s.indices.forEach((n) => hidden.add(n));
        return;
      }
      if (!e.source && e.scale === 1) return;
      const donor = e.source ? packets.get(e.source) : undefined;
      const slots = donor ? available(donor).find((k) => k.code === e.part)?.indices : undefined;
      if (e.source && (!donor || slots?.length !== s.indices.length)) throw Error('供体的对称安装位不匹配');
      for (const [k, id] of s.indices.entries()) {
        const dst = extract(a, id);
        if (donor && slots) {
          hidden.add(id);
          const extra = retarget(a, dst, donor, extract(donor, slots[k]), e.scale);
          extras.push(extra);
          extraIds.push(id);
          faceKeys.push(s.code + '-' + id + '-' + e.source + '-' + e.part);
        } else
          for (const j of dst.v) {
            v.fromBufferAttribute(p, j).sub(dst.pivot);
            extend(v, e.scale, dst.extent)
              .add(dst.pivot)
              .toArray(p.array, j * 3);
          }
      }
    });
    base.deleteAttribute('mwCavity');
    const retained: number[] = [],
      faces: number[] = [];
    for (let i = 0; i < a.header.lod0Count; i += 3) {
      if (hidden.has(a.slot[a.index[i]])) continue;
      retained.push(a.index[i], a.index[i + 1], a.index[i + 2]);
      faces.push(i / 3);
    }
    base.setIndex(retained);
    for (const [k, m] of extras.entries())
      for (let j = 0; j < m.index!.count / 3; j++) faces.push(-(k + 1) * 1000000 - j);
    const g = extras.length ? mergeGeometries([base, ...extras], false) : base;
    if (!g) throw Error('合并器官失败');
    if (extras.length) {
      base.dispose();
      for (const ex of extras) ex.dispose();
    }
    g.userData.faces = Int32Array.from(faces);
    g.userData.extra = faceKeys;
    let start = this.data.header.vertCount;
    g.userData.added = extras.map((x, i) => {
      const begin = start;
      start += x.attributes.position.count;
      return { begin, end: start, slot: extraIds[i] };
    });
    const fit = fitClearance(a, g, edits, shaped, this.original);
    g.userData.adjustments = fit.warnings;
    g.userData.clearance = fit.metrics;
    g.computeBoundingSphere();
    cavity(g);
    return g;
  }
  dispose() {
    this.world.clear();
    this.rest.dispose();
  }
}
