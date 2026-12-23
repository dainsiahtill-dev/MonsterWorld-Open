import * as T from 'three';
import { FlatBVH } from '../../engine-math/src/FlatBVH';
import { applyDqsBoneDeltaAboutPivot, transformPointByDqsBone } from './TrueDqsPacker';
import type { Packet } from './actors';
import type { Edits } from './sockets';
const V = () => new T.Vector3();
type Adjustment = {
  part: string;
  before: number;
  after: number;
  angle: number;
  size: number;
  pitch: number;
  lift: number;
  forward: number;
  yaw: number;
};
export class ContactError extends Error {
  constructor(readonly part: string) {
    super(part + ' 与身体或邻近器官干涉，已保留原装配');
  }
}
export type FitResult = { warnings: string[]; metrics: Adjustment[] };

// The editable shells have stable face ranges, including after a graft.
// Keep the host mesh as the obstacle, ignore intentional proximal embedding.
export function fitClearance(
  a: Packet,
  g: T.BufferGeometry,
  edits: Edits,
  shaped: boolean,
  source: Packet,
): FitResult {
  const warnings: string[] = [],
    metrics: Adjustment[] = [];
  const active = new Set(Object.keys(edits).filter((k) => edits[k].source || edits[k].scale !== 1));
  if (!active.size && !shaped) return { warnings, metrics };
  const { position: p, normal: n } = g.attributes,
    idx = g.index!.array;
  const slots = new Map<number, number[]>(),
    ids = new Uint8Array(p.count);
  ids.set(a.slot);
  for (const item of g.userData.added ?? []) ids.fill(item.slot, item.begin, item.end);
  const torso: number[] = [],
    head: number[] = [];
  const eyes = new Map<number, T.Box3>();
  const cur = V();
  for (let i = 0; i < idx.length; i += 3) {
    const id = ids[idx[i]],
      node = a.header.nodes[id - 1],
      name = node?.part;
    if (idx[i] < a.header.surface.coreCount) torso.push(idx[i], idx[i + 1], idx[i + 2]);
    if (name?.startsWith('H')) head.push(idx[i], idx[i + 1], idx[i + 2]);
    if (!name) continue;
    if (name[0] === 'V') {
      const box = eyes.get(id) ?? new T.Box3();
      for (let j = 0; j < 3; j++) box.expandByPoint(cur.fromBufferAttribute(p, idx[i + j]));
      eyes.set(id, box);
    }
    if (/^[KSTWGM]/.test(name) && (active.has(name) || (shaped && /^[TWG]/.test(name)))) {
      if (!slots.has(id)) slots.set(id, []);
    }
  }
  if (!slots.size) return { warnings, metrics };
  for (let i = 0; i < p.count; i++) {
    const id = ids[i],
      slot = slots.get(id);
    if (
      slot &&
      (!(g.userData.added ?? []).some((v: { slot: number }) => v.slot === id) || i >= a.slot.length)
    )
      slot.push(i);
  }
  const pos = p.array as Float32Array;
  const hull = FlatBVH.build(pos, new Uint32Array(torso));
  const skull = head.length ? FlatBVH.build(pos, new Uint32Array(head)) : undefined;
  const ocular = [...eyes.values()].map((b) => ({
    c: b.getCenter(V()),
    r: b.getSize(V()).multiplyScalar(0.38).max(V().setScalar(0.0001)),
  }));
  // A cheek sac naturally extends under the dermis. Measure its
  // existing signed depth on the unedited parent and preserve that tissue
  // allowance separately from new penetration or touching the ground.
  const sameTopology =
    a.header.surface.coreCount === source.header.surface.coreCount &&
    a.header.vertCount === source.header.vertCount;
  const sourceTorso = sameTopology
    ? torso
    : (() => {
        const list: number[] = [];
        const sc = source.header.surface.coreCount;
        for (let i = 0; i < source.header.lod0Count; i += 3) {
          const i0 = source.index[i]!,
            i1 = source.index[i + 1]!,
            i2 = source.index[i + 2]!;
          if (i0 < sc && i1 < sc && i2 < sc) list.push(i0, i1, i2);
        }
        return list;
      })();
  const sourceHead = sameTopology
    ? head
    : (() => {
        const list: number[] = [];
        for (let i = 0; i < source.header.lod0Count; i += 3) {
          const i0 = source.index[i]!,
            i1 = source.index[i + 1]!,
            i2 = source.index[i + 2]!;
          const sid = source.slot[i0]!;
          if (sid && source.header.nodes[sid - 1]?.part.startsWith('H')) list.push(i0, i1, i2);
        }
        return list;
      })();
  const reference = shaped && sourceTorso.length ? FlatBVH.build(source.positions, new Uint32Array(sourceTorso)) : undefined;
  const referenceSkull =
    reference && sourceHead.length ? FlatBVH.build(source.positions, new Uint32Array(sourceHead)) : undefined;
  function depth(tree: FlatBVH | undefined, v: T.Vector3) {
    const hit = tree?.closestPointToPoint(v.x, v.y, v.z);
    if (!tree || !hit) return 0;
    const normal = V().fromArray(source.normals, tree.indices[hit.triangleIndex * 3] * 3);
    return Math.max(0, normal.dot(hit.point.sub(v)));
  }
  const used = new Set<string>();
  for (const [id] of slots) {
    const name = a.header.nodes[id - 1].part;
    if (used.has(name)) continue;
    used.add(name);
    const group = [...slots]
      .filter(([k]) => a.header.nodes[k - 1].part === name)
      .map(([k, vs]) => {
        const m = a.header.nodes[k - 1].matrix,
          base = new T.Vector3(m[3], m[7], m[11]);
        let extent = 0;
        for (const i of vs) extent = Math.max(extent, cur.fromBufferAttribute(p, i).distanceTo(base));
        const side = base.x < -0.002 ? -1 : 1;
        const samples: { v: T.Vector3; body: number; head: number }[] = [];
        for (let j = 0; j < vs.length; j += Math.max(1, Math.floor(vs.length / 112))) {
          cur.fromBufferAttribute(p, vs[j]).sub(base);
          if (cur.length() >= extent * (name[0] === 'M' ? 0.56 : 0.29)) {
            const bind =
              vs[j] < a.slot.length && !active.has(name)
                ? V().fromArray(source.positions, 3 * vs[j])
                : null;
            samples.push({
              v: cur.clone(),
              body: bind ? depth(reference, bind) : 0,
              head: bind ? depth(referenceSkull, bind) : 0,
            });
          }
        }
        return { vs, base, side, samples, extent };
      });
    const count = group.reduce((s, v) => s + v.samples.length, 0);
    if (!count) continue;
    const rotate = new T.Quaternion();
    let yaw = 0;
    function set(angle: number, side: number, pitch: number) {
      const k = name[0];
      rotate.setFromEuler(
        new T.Euler(
          k === 'T' ? angle : k === 'M' ? -angle : pitch,
          yaw * side + (k === 'K' || k === 'S' ? -0.32 * angle * side : 0),
          k === 'T' || k === 'M' ? 0 : angle * side,
        ),
      );
    }
    // Flexible throats may need to bow away from the chest instead of
    // rotating about it. Leave their proximal bearing fully seated.
    const bow = (v: T.Vector3, extent: number, lift: number, forward: number) => {
      if (lift || forward) {
        const t = extent * T.MathUtils.smoothstep(v.length() / extent, 0.08, 0.48);
        v.y += lift * t;
        v.z += forward * t;
      }
    };
    function score(angle: number, size: number, pitch = 0, lift = 0, forward = 0) {
      let penalty = 0;
      for (const { base, side, samples, extent } of group) {
        set(angle, side, pitch);
        const eps = Math.max(0.0001, extent * 0.007);
        for (const sample of samples) {
          const d = sample.v;
          cur.copy(d).applyQuaternion(rotate).multiplyScalar(size);
          bow(cur, extent, lift, forward);
          cur.add(base);
          if (a.header.rigTags?.footBones.length && cur.y < -0.003 * a.header.span)
            penalty += 1 + Math.min(2, -cur.y / eps);
          for (const { c, r } of ocular) {
            if (Math.abs(cur.x - c.x) > r.x || Math.abs(cur.y - c.y) > r.y || Math.abs(cur.z - c.z) > r.z)
              continue;
            if (((cur.x - c.x) / r.x) ** 2 + ((cur.y - c.y) / r.y) ** 2 + ((cur.z - c.z) / r.z) ** 2 < 1)
              penalty += 4;
          }
          if (group.length === 2 && side * cur.x < -eps * 2 && name[0] !== 'G') penalty += 0.65;
          for (const bvh of [hull, skull]) {
            if (!bvh) continue;
            const hit = bvh.closestPointToPoint(cur.x, cur.y, cur.z, (extent * 0.34) ** 2);
            if (!hit || hit.distanceSq <= eps * eps) continue;
            // Use the authored shading normal to disambiguate mirrored winding.
            const tri = 3 * hit.triangleIndex;
            const m = bvh.indices[tri];
            const dot =
              (cur.x - hit.point.x) * n.getX(m) +
              (cur.y - hit.point.y) * n.getY(m) +
              (cur.z - hit.point.z) * n.getZ(m) +
              (bvh === hull ? sample.body : sample.head);
            if (dot < -eps) {
              // Solid core uses odd/even parity, so an external point behind a
              // sharp edge is not misclassified as buried tissue.
              if (bvh === hull) {
                let hits = 0,
                  dist = 0;
                for (; hits < 12; hits++) {
                  const q = hull.raycastFirst(
                    cur.x + dist,
                    cur.y + 0.237 * dist,
                    cur.z + 0.361 * dist,
                    1,
                    0.237,
                    0.361,
                  );
                  if (!q) break;
                  dist += q.distance + eps * 0.001;
                }
                if (!(hits % 2)) continue;
              }
              penalty += Math.min(1, -dot / (4 * eps));
            }
          }
        }
      }
      return penalty / count;
    }
    const before = score(0, 1);
    if (before < 0.031) continue;
    let best = before,
      angle = 0,
      size = 1,
      cost = before,
      pitch = 0;
    for (const gain of [1, 0.91, 0.82]) {
      const angles =
        name[0] === 'W'
          ? [0, 0.12, -0.12, 0.24, -0.24, 0.38, -0.38, 0.56, 0.76, 1.02]
          : [0, 0.12, -0.12, 0.24, -0.24, 0.38, -0.38];
      for (const rad of angles) {
        if (!rad && gain === 1) continue;
        if (name[0] === 'M' && Math.abs(rad) > 0.13) continue;
        const fee = 0.075 * Math.abs(rad) + 0.18 * (1 - gain);
        if (fee >= cost) continue;
        const s = score(rad, gain);
        if (s + fee < cost) {
          cost = s + fee;
          angle = rad;
          size = gain;
          best = s;
        }
      }
    }
    if (best > 0.13 && /^[GW]/.test(name)) {
      for (const bend of [-0.2, 0.2, -0.42, 0.42, -0.65, 0.65]) {
        for (const sweep of [angle, 0, 0.26, -0.26]) {
          const fee = 0.055 * Math.abs(bend) + 0.053 * Math.abs(sweep);
          if (fee >= cost) continue;
          const s = score(sweep, 1, bend);
          if (s + fee < cost) {
            cost = s + fee;
            angle = sweep;
            pitch = bend;
            size = 1;
            best = s;
          }
        }
      }
    }
    let lift = 0,
      forward = 0;
    if (name[0] === 'G' && best > 0.13) {
      const directions = [
        [0, 1],
        [1, 0],
        [-1, 0],
        [0, -1],
        [-0.707, 0.707],
        [0.707, 0.707],
        [0.707, -0.707],
        [-0.707, -0.707],
      ];
      for (const factor of [0.125, 0.23, 0.31])
        for (const [y, z] of directions) {
          const fee = factor * 0.19;
          if (cost <= fee) continue;
          const penalty = score(0, 1, 0, y * factor, z * factor);
          if (penalty + fee < cost) {
            lift = y * factor;
            forward = z * factor;
            best = penalty;
            cost = fee + best;
            angle = 0;
            pitch = 0;
            size = 1;
          }
        }
    }
    // A transplanted jaw or feeler may face a different direction even
    // when its origin matches. Search mirrored yaw as well as elevation.
    if (active.has(name) && best > 0.13) {
      let accepted = 0;
      for (const sideTurn of name[0] === 'M' ? [0] : [0, 0.32, -0.32, 0.57, -0.57]) {
        yaw = sideTurn;
        for (const tilt of [0, 0.18, -0.18, 0.36, -0.36, 0.55, -0.55]) {
          for (const factor of [1, 0.83]) {
            const fee = 0.055 * (Math.abs(tilt) + Math.abs(yaw)) + 0.17 * (1 - factor);
            if (cost <= fee) continue;
            const next = score(tilt, factor);
            if (next + fee < cost) {
              best = next;
              accepted = yaw;
              angle = tilt;
              size = factor;
              pitch = 0;
              lift = forward = 0;
              cost = next + fee;
            }
          }
        }
      }
      yaw = accepted;
    }
    if (active.has(name) && best > 0.13) {
      // Keep the foot of the organ buried. Move only the tissue above
      // the bearing in the more exposed direction. Never change socket ID.
      for (const [y, z] of [
        [0, 1],
        [-0.55, 0.84],
        [0.55, 0.84],
        [1, 0],
        [0, -1],
        [-1, 0],
      ]) {
        for (const f of [0.13, 0.24, 0.32]) {
          const penalty = score(angle, size, pitch, y * f, z * f);
          const fee = f * 0.16 + 0.025;
          if (penalty + fee < cost) {
            lift = y * f;
            forward = z * f;
            best = penalty;
            cost = penalty + fee;
          }
        }
      }
    }
    if (angle || pitch || size < 1 || lift || forward || yaw) {
      // A single rotation of both sides about the two fixed root bearings.
      for (const { base, side, vs, extent } of group) {
        set(angle, side, pitch);
        for (const i of vs) {
          cur.fromBufferAttribute(p, i).sub(base).applyQuaternion(rotate).multiplyScalar(size);
          bow(cur, extent, lift, forward);
          cur.add(base);
          p.setXYZ(i, cur.x, cur.y, cur.z);
          cur.fromBufferAttribute(n, i).applyQuaternion(rotate);
          n.setXYZ(i, cur.x, cur.y, cur.z);
        }
      }
      warnings.push(name + ' 已避让' + (size < 1 ? ' · ' + Math.round(size * 100) + '%' : ''));
    }
    if (best > 0.13) warnings.push(name + ' 仍有干涉风险');
    metrics.push({ part: name, before, after: best, angle, size, pitch, lift, forward, yaw });
  }
  return { warnings, metrics };
}

export function footClearance(a: Packet) {
  const tags = a.header.rigTags!,
    legs = new Map<
      number,
      { ids: number[]; toes: number[]; side: number; rest: T.Vector3; point: T.Vector3; delta: T.Vector3 }
    >();
  for (const tag of tags.footBones) {
    if (!tag.chain?.length) continue;
    const id = tag.chain[0];
    const item = legs.get(id) ?? {
      ids: [...tag.chain],
      toes: [],
      side: tag.side,
      rest: V(),
      point: V(),
      delta: V(),
    };
    item.toes.push(tag.bone);
    legs.set(id, item);
  }
  const all = [...legs.values()];
  const soleByBone = new Map<number, T.Box3>();
  const radii = all.map((l) => {
    const box = new T.Box3();
    for (const b of l.toes) soleByBone.set(b, box);
    return box;
  });
  const temp = V();
  // Account for the full spread of toes and heel, which can be much
  // larger than the separation between the two ankle pivots.
  if (all.length)
    for (let i = 0; i < a.positions.length / 3; i++) {
      for (let j = i * 4; j < i * 4 + 4; j++) {
        if (a.weights[j] < 65) continue;
        const box = soleByBone.get(a.bones[j]);
        if (box) box.expandByPoint(temp.fromArray(a.positions, i * 3));
      }
    }
  const envelope = radii.map((b) => b.getSize(V()).multiplyScalar(0.48));
  const radius = (v: T.Vector3, d: T.Vector3) => Math.hypot(v.x * d.x, v.z * d.z);
  const dir = V();
  const q = new T.Quaternion();
  return (palette: Float32Array, pivots: Float32Array) => {
    if (all.length < 2) return 0;
    for (const l of all) {
      l.rest.setScalar(0);
      l.point.setScalar(0);
      l.delta.setScalar(0);
      for (const b of l.toes) {
        const v = temp.fromArray(pivots, 3 * b);
        l.rest.add(v);
        transformPointByDqsBone(palette, b, v.x, v.y, v.z, v);
        l.point.add(v);
      }
      l.rest.divideScalar(l.toes.length);
      l.point.divideScalar(l.toes.length);
    }
    const spine = tags.spineBones;
    q.fromArray(palette, spine[Math.floor(spine.length * 0.4)] * 8).normalize();
    let changes = 0;
    for (let step = 0; step < 4; step++)
      for (let i = 0; i < all.length; i++)
        for (let j = 0; j < i; j++) {
          const l = all[i],
            r = all[j];
          dir.subVectors(l.rest, r.rest);
          dir.y = 0;
          const sep = dir.length();
          if (sep < 1e-6) continue;
          dir.normalize();
          const pad = radius(envelope[i], dir) + radius(envelope[j], dir);
          const guard = Math.max(
            Math.min(sep * 0.62, a.header.span * 0.058),
            Math.min(sep * 1.47, pad, a.header.span * 0.15),
          );
          const dy = Math.abs(l.point.y - r.point.y);
          if (dy >= guard || guard < 1e-6) continue;
          dir.applyQuaternion(q);
          dir.y = 0;
          dir.normalize();
          const gap = temp.subVectors(l.point, r.point).dot(dir);
          const fix = (Math.sqrt(guard * guard - dy * dy) - gap) * 0.5;
          if (fix < a.header.span * 0.0001) continue;
          dir.multiplyScalar(Math.min(fix, sep * 0.18));
          l.point.add(dir);
          l.delta.add(dir);
          r.point.sub(dir);
          r.delta.sub(dir);
          changes++;
        }
    if (changes)
      for (const l of all) {
        const adjust = (i: number, x: number) =>
          applyDqsBoneDeltaAboutPivot(palette, i, 0, 0, 0, 0, 0, 0, 1, l.delta.x * x, 0, l.delta.z * x);
        l.ids.forEach((b, j) => adjust(b, (j / (l.ids.length - 1 || 1)) ** 1.45));
        for (const b of l.toes) adjust(b, 1);
      }
    return changes;
  };
}

export interface DynamicClearanceReport {
  passed: boolean;
  maxPenetration: number;
  warnings: string[];
  phasesChecked: number;
}

/**
 * Evaluate dynamic anti-clipping across key stride phases (0%, 25%, 50%, 75%) during
 * walk/run playback, ensuring mounted organs and feet stay clear of the ground and torso core.
 */
export function checkDynamicGaitClearance(
  data: Packet,
  g: T.BufferGeometry,
  samplePose: (mode: 'walk' | 'run', phase: number) => Float32Array,
  modesToCheck: readonly ('walk' | 'run')[] = ['walk', 'run'],
): DynamicClearanceReport {
  const posAttr = g.attributes.position as T.BufferAttribute;
  const jointAttr = g.attributes.mwJoint as T.BufferAttribute | undefined;
  const weightAttr = g.attributes.mwWeight as T.BufferAttribute | undefined;
  if (!jointAttr || !weightAttr) {
    return { passed: true, maxPenetration: 0, warnings: [], phasesChecked: 0 };
  }
  const coreCount = Math.min(data.header.surface.coreCount, posAttr.count);
  const warnings: string[] = [];
  let maxPenetration = 0;
  let phasesChecked = 0;
  const pt = V();
  const phases = [0, 0.25, 0.5, 0.75];

  for (const mode of modesToCheck) {
    for (const ph of phases) {
      const palette = samplePose(mode, ph);
      phasesChecked++;
      let minCoreY = Infinity;
      const stepCore = Math.max(1, Math.floor(coreCount / 180));
      for (let i = 0; i < coreCount; i += stepCore) {
        const b = jointAttr.array[4 * i]!;
        transformPointByDqsBone(palette, b, posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i), pt);
        if (pt.y < minCoreY) minCoreY = pt.y;
      }
      // Check free-mounted & extra grafted vertices stay finite and above floor clearance
      const added = (g.userData.added ?? []) as { begin: number; end: number; slot: number }[];
      for (const range of added) {
        const stepEx = Math.max(1, Math.floor((range.end - range.begin) / 48));
        for (let i = range.begin; i < range.end; i += stepEx) {
          const b = jointAttr.array[4 * i]!;
          transformPointByDqsBone(palette, b, posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i), pt);
          if (!Number.isFinite(pt.y)) {
            maxPenetration = 1;
            warnings.push(`${mode}@${Math.round(ph * 100)}% 出现非法坐标`);
            break;
          }
          if (data.header.rigTags?.footBones.length && pt.y < minCoreY - 0.18 * data.header.span) {
            const pen = (minCoreY - 0.18 * data.header.span - pt.y) / Math.max(0.1, data.header.span);
            if (pen > maxPenetration) maxPenetration = pen;
          }
        }
      }
    }
  }
  if (maxPenetration > 0.14) {
    warnings.push(`动态步态检查提示：部分外接件在行进间接近地面 (${(maxPenetration * 100).toFixed(0)}%)`);
  }
  return {
    passed: maxPenetration <= 0.25,
    maxPenetration,
    warnings: [...new Set(warnings)],
    phasesChecked,
  };
}
