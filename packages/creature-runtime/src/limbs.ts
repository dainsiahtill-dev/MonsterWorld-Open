import * as T from 'three';
import { coreGraph } from './tissue';
import { anatomy, xyz, type Anatomy, type Structure } from './structure';
import type { Packet } from './actors';
import { applyDqsBoneDeltaAboutPivot } from './TrueDqsPacker';
import { cavity } from './valley';

type Leg = Anatomy['legs'][number];
type Patch = { tris: number[]; ring: number[]; center: T.Vector3; radius: number };
type Clone = { source: Leg; delta: T.Vector3; map: Map<number, number>; phase: number };
const V = () => new T.Vector3();
const fail = () => {
  throw Error('此处没有足够的连续皮肤，请先拉开前后腿或增加体长');
};

// Return the single oriented boundary of a disc in the welded body.
// Two holes, a pinched loop or a disconnected island are not valid sockets.
function patch(tris: number[], faces: Uint32Array, p: Float32Array): Patch | undefined {
  if (!tris.length) return;
  const edges = new Map<number, number>(),
    verts = new Set<number>();
  const span = p.length / 3;
  for (const j of tris)
    for (let k = 0; k < 3; k++) {
      const x = faces[j + k],
        y = faces[j + ((k + 1) % 3)];
      verts.add(x);
      if (!edges.delete(y * span + x)) edges.set(x * span + y, y);
    }
  if (edges.size < 5 || edges.size > 135 || 2 * verts.size !== tris.length + edges.size + 2) return;
  const follow = new Map<number, number>();
  for (const [key, y] of edges) follow.set(Math.floor(key / span), y);
  if (follow.size !== edges.size) return;
  const ring: number[] = [];
  const start = follow.keys().next().value!;
  let i = start;
  const center = V();
  do {
    if (!follow.has(i)) return;
    ring.push(i);
    center.add(xyz(p, i));
    const next = follow.get(i)!;
    follow.delete(i);
    i = next;
  } while (i !== start);
  if (follow.size) return;
  center.divideScalar(ring.length);
  const radius = ring.reduce((n, i) => n + xyz(p, i).distanceTo(center), 0) / ring.length;
  return { ring, tris, center, radius };
}
function legPatch(l: Leg, a: Packet, faces: Uint32Array, adding: boolean) {
  const limb = new Set([...l.leg, ...l.feet]);
  const heat = new Float32Array(a.header.surface.coreCount);
  for (let i = 0; i < heat.length; i++)
    for (let k = i * 4; k < i * 4 + 4; k++) if (limb.has(a.bones[k])) heat[i] += a.weights[k];
  for (const cutoff of adding
    ? [125, 146, 160, 174, 195, 216, 230, 100, 86, 70, 54, 34, 245]
    : [139, 149, 161, 180, 200, 213, 223, 238, 245]) {
    const tri: number[] = [];
    for (let k = 0; k < faces.length; k += 3)
      if (heat[faces[k]] + heat[faces[k + 1]] + heat[faces[k + 2]] > cutoff * 3) tri.push(k);
    const result = patch(tri, faces, a.positions);
    if (result) return result;
    // Ignore isolated speckles of remote skin weight. Trace a complete
    // connected component through shared edges, never across a vertex.
    const parent = new Map<number, number>(),
      owner = new Map<number, number>();
    function find(i: number): number {
      const k = parent.get(i);
      if (k === undefined) return i;
      const root = find(k);
      parent.set(i, root);
      return root;
    }
    for (const i of tri)
      for (let k = 0; k < 3; k++) {
        const x = faces[i + k],
          y = faces[i + ((k + 1) % 3)],
          e = Math.min(x, y) * heat.length + Math.max(x, y);
        if (owner.has(e)) {
          const a = find(owner.get(e)!),
            b = find(i);
          if (a !== b) parent.set(a, b);
        } else owner.set(e, i);
      }
    const regions = new Map<number, number[]>();
    for (const i of tri) {
      const key = find(i);
      if (!regions.has(key)) regions.set(key, []);
      regions.get(key)!.push(i);
    }
    const main = [...regions.values()].sort((x, y) => y.length - x.length)[0];
    if (main && main.length < tri.length && main.length > 0.82 * tri.length) {
      const body = patch(main, faces, a.positions);
      if (body) return body;
    }
  }
  return fail();
}
// Zipper two oriented rings without a fixed sample count. The zipper and
// native triangles reference the very same vertices on both sides.
function bridge(
  body: number[],
  limb: number[],
  point: (i: number) => T.Vector3,
  add: (x: number, y: number, z: number) => void,
) {
  const n = body.length,
    m = limb.length;
  let offset = 0,
    min = Infinity;
  for (let k = 0; k < m; k++) {
    let s = 0;
    for (let i = 0; i < n; i++)
      s += point(body[i]).distanceToSquared(point(limb[(Math.round((i * m) / n) + k) % m]));
    if (s < min) {
      min = s;
      offset = k;
    }
  }
  let i = 0,
    j = 0;
  while (i < n || j < m) {
    const x = body[i % n],
      y = limb[(j + offset) % m];
    if (j === m || (i < n && (i + 1) / n < (j + 1) / m)) {
      add(x, body[++i % n], y);
    } else add(x, limb[(++j + offset) % m], y);
  }
}
function extraTracks(a: Packet, count: number, clones: Clone[]) {
  const h = a.header,
    old = h.boneCount,
    frames = a.tracks.length / (old * 8);
  const dest = new Float32Array(frames * count * 8);
  const walk = h.walkFrames - (h.runFrames || 0),
    run = h.runFrames || 0;
  const q = new T.Quaternion(),
    dx = V();
  for (let f = 0; f < frames; f++) {
    const k = f * count * 8;
    dest.set(a.tracks.subarray(f * old * 8, (f + 1) * old * 8), k);
    for (const c of clones) {
      const gait = f >= h.restFrames && f < h.restFrames + h.walkFrames;
      const fast = f >= h.restFrames + walk;
      const size = fast ? run : walk,
        start = h.restFrames + (fast ? walk : 0);
      const index = gait
        ? start + ((f - start + Math.round((c.phase * size) / Math.max(1, h.gaitCycles))) % size)
        : f;
      for (const [src, id] of c.map) {
        const r = index * old * 8 + src * 8;
        dest.set(a.tracks.subarray(r, r + 8), k + id * 8);
        q.fromArray(a.tracks, r);
        const scale = q.length();
        dx.copy(c.delta).applyQuaternion(q.normalize()).multiplyScalar(-scale).add(c.delta);
        applyDqsBoneDeltaAboutPivot(dest, f * count + id, 0, 0, 0, 0, 0, 0, 1, dx.x, dx.y, dx.z);
      }
    }
  }
  return dest;
}
export function changeSupport(a: Packet, g: T.BufferGeometry, goal: number, shape?: Structure) {
  const h = a.header,
    t = h.rigTags!,
    basis = anatomy(a),
    legs = basis.legs,
    orig = legs.length / 2;
  if (!orig || goal === orig) return;
  if (!Number.isInteger(orig) || goal < 1 || goal > 4 || legs.filter((l) => l.side > 0).length !== orig)
    return fail();
  const { ids, faces, count } = coreGraph(a);
  const p = a.positions;
  const attr = g.attributes;
  const current = g.index!.array;
  const remove = new Set<number>(),
    removed = new Set<number>(),
    reserved = new Set<number>();
  const edits: number[] = [],
    extraFaces: number[] = [],
    keys = [...g.userData.extra],
    addedCore: number[] = [];
  const extra = new Map<string, number[]>();
  for (const k in attr) extra.set(k, []);
  const clones: Clone[] = [];
  const byLeg = new Map<number, Leg>();
  for (const l of legs) for (const b of [...l.leg, ...l.feet]) byLeg.set(b, l);
  let verts = attr.position.count,
    bones = h.boneCount;
  const mean = (ring: number[], key: string, k: number) =>
    ring.reduce((s, i) => s + attr[key].array[i * attr[key].itemSize + k], 0) / ring.length;
  const point = (i: number) =>
    i < attr.position.count
      ? xyz(attr.position.array, i)
      : xyz(extra.get('position')!, i - attr.position.count);
  function copy(src: number, v: T.Vector3, map?: Map<number, number>, carrier?: number) {
    for (const key in attr) {
      const arr = extra.get(key)!,
        c = attr[key];
      if (key === 'position') {
        arr.push(...v.toArray());
        continue;
      }
      for (let k = 0; k < c.itemSize; k++) {
        let val = c.array[src * c.itemSize + k];
        if (key === 'mwJoint' && map) val = map.get(val) ?? carrier!;
        arr.push(val);
      }
    }
    if (src < count) addedCore.push(verts);
    return verts++;
  }
  const drop = orig > goal;
  const kept = new Set<number>();
  if (drop) {
    if (goal === 1) kept.add(orig - 1);
    else for (let i = 0; i < goal; i++) kept.add(Math.round((i * (orig - 1)) / (goal - 1)));
  }
  let faceNumber = 0;
  function add(i: number, j: number, k: number) {
    edits.push(i, j, k);
    extraFaces.push(-keys.length * 1e6 - faceNumber++);
  }
  const coreTris: number[] = [];
  for (let i = 0; i < current.length; i += 3) if (current[i] < count) coreTris.push(i);
  if (coreTris.length * 3 !== faces.length) return fail();
  for (const side of [-1, 1]) {
    const line = legs.filter((l) => l.side === side).sort((a, b) => a.pair - b.pair);
    const patches = line.map((l, i) => {
      // Do not slice retained hips. A compound hind limb can have more
      // than one contact loop while the cloned front shaft is a disc.
      if (drop && kept.has(i)) return { ring: [], tris: [], radius: 0, center: basis.bones[l.leg[0]] };
      if (!drop && i > 0) {
        const center = basis.bones[l.leg[0]].clone();
        const near = basis.bones[l.leg[1]];
        if (near) center.lerp(near, 0.18);
        return { ring: [], tris: [], radius: 0, center };
      }
      return legPatch(l, a, faces, !drop);
    });
    if (drop)
      for (const [j, l] of line.entries()) {
        if (kept.has(j)) continue;
        const { ring, tris, center } = patches[j];
        for (const k of [...l.leg, ...l.feet]) removed.add(k);
        for (const f of tris) {
          if (remove.has(coreTris[f / 3])) return fail();
          remove.add(coreTris[f / 3]);
        }
        const carrier = nearestSpine(basis, center);
        const mid = copy(ring[0], center, new Map(), carrier);
        for (const key of ['color', 'mwSurface', 'normal']) {
          const c = attr[key],
            arr = extra.get(key)!;
          for (let k = 0; k < c.itemSize; k++) arr[arr.length - c.itemSize + k] = mean(ring, key, k);
        }
        keys.push('cap-' + side + '-' + j);
        faceNumber = 0;
        for (let i = 0; i < ring.length; i++) add(ring[i], ring[(i + 1) % ring.length], mid);
      }
    if (drop) continue;
    for (let j = 0; j < goal - orig; j++) {
      const gap = goal - orig;
      let src = 0,
        target: T.Vector3,
        ideal: T.Vector3 | undefined;
      if (orig === 1) {
        const start = patches[0].center.z;
        const front = Math.max(...basis.spine.map((v) => v.z)) - start;
        const back = start - Math.min(...basis.spine.map((v) => v.z));
        const forward = front >= back ? 1 : -1;
        const wide = Math.max(front, back),
          narrow = Math.min(front, back);
        target = patches[0].center.clone();
        const extraOnShort = gap > 1 && narrow > basis.axial * 0.205;
        if (extraOnShort && j === gap - 1)
          target.z -= forward * Math.min(0.55 * narrow, 0.275 * basis.axial);
        else
          target.z +=
            forward *
            (j + 1) *
            Math.min((0.76 * wide) / (gap - (extraOnShort ? 1 : 0)), 0.32 * basis.axial);
      } else {
        const u = ((j + 1) * (orig - 1)) / (gap + 1);
        const left = orig === 3 ? 0 : Math.floor(u);
        const t = orig === 3 ? 0.5 : u - left;
        src = left;
        target = patches[left].center.clone().lerp(patches[left + 1].center, t);
        ideal = line[left].point.clone().lerp(line[left + 1].point, t);
      }
      const l = line[src],
        from = patches[src];
      const pin = shape?.limbs[orig + j] ?? [0, 0, 0];
      const origin = from.center,
        r = from.radius,
        vertical = Math.abs(l.point.y - origin.y) > Math.abs(l.point.x - origin.x) * 0.9;
      const axis = origin.clone().sub(l.point).normalize();
      const options: { key: number; score: number }[] = [];
      for (let k = 0; k < count; k++) {
        if (ids[k] !== k || reserved.has(k)) continue;
        const v = xyz(p, k);
        if (
          Math.hypot(origin.x - l.point.x, origin.z - l.point.z, v.y - l.point.y) <
          origin.distanceTo(l.point) * 0.38
        )
          continue;
        if (
          vertical &&
          v.y < Math.max(0.12 * basis.legHeight, l.point.y + 0.39 * (origin.y - l.point.y) + 0.55 * r)
        )
          continue;
        if (side * v.x <= r * 0.58 || patches.some((m) => m.center.distanceToSquared(v) < (r * 1.02) ** 2))
          continue;
        if (
          !ideal &&
          clones.some(
            (c) =>
              c.source.side === side &&
              Math.abs(c.source.point.z + c.delta.z - (l.point.z + v.z - origin.z)) <
                Math.max(0.063 * basis.axial, r * 1.3),
          )
        )
          continue;
        let legWeight = 0;
        for (let j = k * 4; j < k * 4 + 4; j++) if (byLeg.has(a.bones[j])) legWeight += a.weights[j];
        if (legWeight > 70) continue;
        const normal = xyz(a.normals, k);
        const score =
          v.distanceToSquared(target) + 3 * (v.z - target.z) ** 2 + r * r * (1 + normal.dot(axis)) * 1.8;
        if (Math.abs(v.z - target.z) <= Math.max(0.92 * r, basis.axial * 0.11))
          options.push({ key: k, score });
      }
      let site: Patch | undefined;
      const cp = V(),
        cy = V(),
        cz = V();
      for (const { key: seed } of options.sort((x, y) => x.score - y.score).slice(0, 24)) {
        const at = xyz(p, seed);
        for (const mul of [1.15, 0.95, 0.72, 0.56, 0]) {
          const hole: number[] = [];
          for (let k = 0; k < faces.length; k += 3) {
            const x = faces[k],
              y = faces[k + 1],
              z = faces[k + 2];
            if (
              x === seed ||
              y === seed ||
              z === seed ||
              (mul > 0 &&
                cp
                  .fromArray(p, 3 * x)
                  .add(cy.fromArray(p, 3 * y))
                  .add(cz.fromArray(p, 3 * z))
                  .divideScalar(3)
                  .distanceTo(at) <
                  mul * r)
            )
              hole.push(k);
          }
          const candidate = patch(hole, faces, p);
          if (
            candidate &&
            !hole.some((k) => [faces[k], faces[k + 1], faces[k + 2]].some((v) => reserved.has(v)))
          ) {
            site = candidate;
            break;
          }
        }
        if (site) break;
      }
      if (!site) return fail();
      for (const k of site.tris) {
        remove.add(coreTris[k / 3]);
        for (let j = 0; j < 3; j++) reserved.add(faces[k + j]);
      }
      keys.push('extra-' + side + '-' + j);
      faceNumber = 0;
      const map = new Map<number, number>();
      for (const old of [...l.leg, ...l.feet]) map.set(old, bones++);
      if (bones > 128) return fail();
      const carrier = nearestSpine(basis, site.center);
      const delta = site.center.clone().sub(origin);
      delta.y = 0;
      if (ideal) {
        delta.x = ideal.x - l.point.x;
        delta.z = ideal.z - l.point.z;
      }
      if (!vertical) delta.x += side * r * 0.45;
      delta.x += side * pin[0] * basis.axial;
      delta.z += pin[2] * basis.axial;
      const foot = l.point.clone().add(delta);
      const margin = Math.max(0.047 * basis.axial, Math.min(r * 1.28, 0.11 * basis.axial));
      const near = [
        ...line.map((v) => v.point),
        ...clones.filter((c) => c.source.side === side).map((c) => c.source.point.clone().add(c.delta)),
      ];
      for (const v of near) {
        const sep = Math.hypot(v.z - foot.z, v.x - foot.x);
        if (sep >= margin) continue;
        const shift =
          side * (Math.sqrt(Math.max(0, margin ** 2 - (foot.z - v.z) ** 2)) + 0.012 * basis.axial) +
          v.x -
          foot.x;
        if (Math.abs(shift) > 0.14 * basis.axial) return fail();
        delta.x += shift;
        foot.x += shift;
        g.userData.adjustments?.push('新增足已向外错开');
      }
      const base = site.center.clone().addScaledVector(axis, -r * 0.85);
      const end = foot.clone(),
        bottom = l.point.clone();
      const along = bottom.clone().sub(origin);
      const reach = along.lengthSq();
      if (reach < r * r * 0.99 || base.distanceTo(end) < Math.sqrt(reach) * 0.35) return fail();
      const vertex = new Map<number, number>();
      function addCore(i: number) {
        if (vertex.has(i)) return vertex.get(i)!;
        const orig = xyz(p, i),
          rel = orig.clone().sub(origin);
        const u = T.MathUtils.clamp(rel.dot(along) / reach, 0, 1);
        const v = orig
          .clone()
          .add(delta)
          .addScaledVector(base.clone().sub(origin).sub(delta), 1 - T.MathUtils.smoothstep(u, 0.01, 0.78));
        v.z += Math.sin(u * Math.PI) * pin[1] * basis.axial;
        const id = copy(i, v, map, carrier);
        vertex.set(i, id);
        return id;
      }
      const cloneRing = from.ring.map(addCore);
      for (const f of from.tris) add(addCore(faces[f]), addCore(faces[f + 1]), addCore(faces[f + 2]));
      bridge(site.ring, cloneRing, point, add);
      function addFoot(i: number) {
        if (!vertex.has(i)) vertex.set(i, copy(i, point(i).add(delta), map, carrier));
        return vertex.get(i)!;
      }
      for (let i = 0; i < current.length; i += 3) {
        const x = current[i];
        if (x < count || x >= a.slot.length || byLeg.get(a.bones[x * 4]) !== l) continue;
        add(addFoot(x), addFoot(current[i + 1]), addFoot(current[i + 2]));
      }
      clones.push({ source: l, delta, map, phase: (j + 1) / (gap + 1) });
    }
  }
  const keep: number[] = [],
    saved: number[] = [];
  const footMap = removed.size ? new Set<number>([...removed]) : null;
  for (let i = 0; i < current.length; i += 3) {
    if (remove.has(i)) continue;
    if (
      footMap &&
      current[i] >= count &&
      current[i] < a.slot.length &&
      footMap.has(a.bones[4 * current[i]])
    )
      continue;
    keep.push(current[i], current[i + 1], current[i + 2]);
    saved.push(g.userData.faces[i / 3]);
  }
  // Removed shafts must not continue to move vertices on the new belly.
  for (let i = 0; i < count; i++)
    for (let k = i * 4; k < i * 4 + 4; k++)
      if (removed.has(attr.mwJoint.array[k])) attr.mwJoint.array[k] = nearestSpine(basis, xyz(p, i));
  for (const key in attr) {
    const src = attr[key],
      out =
        key === 'mwJoint' ? new Uint8Array(verts * src.itemSize) : new Float32Array(verts * src.itemSize);
    out.set(src.array);
    out.set(extra.get(key)!, src.array.length);
    g.setAttribute(key, new T.BufferAttribute(out, src.itemSize));
  }
  g.setIndex(keep.concat(edits));
  g.userData.faces = Int32Array.from(saved.concat(extraFaces));
  g.userData.extra = keys;
  g.userData.support = { goal, addedCore, removed: [...removed], clones: clones.map((c) => [...c.map]), phases: clones.map((c) => c.phase) };
  const footBones = t.footBones.filter((b) => !removed.has(b.bone));
  for (const c of clones)
    for (const b of t.footBones)
      if (c.map.has(b.bone)) {
        footBones.push({
          ...b,
          bone: c.map.get(b.bone)!,
          chain: b.chain!.map((k) => c.map.get(k)!),
          x: b.x + c.delta.x,
          z: b.z + c.delta.z,
        });
      }
  const rigTags = { ...t, footBones };
  const positions = g.attributes.position.array as Float32Array<ArrayBuffer>;
  const live: Packet = {
    ...a,
    positions,
    header: { ...h, boneCount: bones, vertCount: verts, rigTags },
    bones: g.attributes.mwJoint.array as Uint8Array<ArrayBuffer>,
    weights: Uint8Array.from(g.attributes.mwWeight.array, (x) => Math.round(255 * x)),
    tracks: clones.length ? extraTracks(a, bones, clones) : a.tracks,
  };
  g.computeBoundingBox();
  g.computeBoundingSphere();
  cavity(g);
  return live;
}
function nearestSpine(an: Anatomy, p: T.Vector3) {
  let score = Infinity,
    best = 0;
  for (const bone of an.a.header.rigTags!.spineBones) {
    const d = an.bones[bone].distanceToSquared(p);
    if (d < score) {
      score = d;
      best = bone;
    }
  }
  return best;
}
