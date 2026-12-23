import * as T from 'three';
import { evaluateLifeAllometry } from '../../../packages/life-protocol/src/LifeGenome';
import { computeCalibratedEmbedDepth } from '../../../packages/creature-runtime/src/CreatureMountContract';
import { SecondOrderVector3 } from '../../../packages/dqs-ik-gait/src/SecondOrderDynamics';
import { available, extract, localOrgan } from '../../../packages/creature-runtime/src/sockets';
import { freeMountMatrix } from '../../../packages/creature-runtime/src/free-mount';
import { buildUniversalPartTemplate } from '../../../packages/creature-runtime/src/part-catalog';
import { packet } from '../../../packages/creature-runtime/src/model';
import type { Packet } from '../../../packages/creature-runtime/src/actors';
import type { Design } from './design';
import type { Field } from './field';
import { geometry, group, V } from './shape';
import { face } from './skin';

type Item = { geo: T.BufferGeometry; size: number; axis: T.Vector3 };
const parts = new Map<string, Item[]>();
const donorPackets = new Map<string, Packet>();
export async function preload(d: Design) {
  for (const ref of d.fitted ?? []) {
    if (parts.has(ref)) continue;
    const [id, k] = ref.split('/'),
      data = donorPackets.get(id) ?? (await packet(id));
    donorPackets.set(id, data);
    const target = available(data).find((s) => s.code === k);
    if (!target) throw Error('该零件无法拆开');
    parts.set(
      ref,
      target.indices.map((slot) => {
        const src = extract(data, slot);
        return { geo: localOrgan(data, src), axis: src.axis, size: src.extent };
      }),
    );
  }
  for (const sm of d.surfaceMounts ?? []) {
    if (!donorPackets.has(sm.sourceId)) donorPackets.set(sm.sourceId, await packet(sm.sourceId));
  }
}
export function getPreloadedDonor(id: string): Packet | undefined {
  return donorPackets.get(id);
}
export async function ensurePreloadedDonor(id: string): Promise<Packet> {
  if (!donorPackets.has(id)) donorPackets.set(id, await packet(id));
  return donorPackets.get(id)!;
}
// Solve the actual zero surface along a ray from inside the intended
// anatomical volume. Anchor depth is independent of terminal organ size.
export function projectSocket(field: Field, start: T.Vector3, dir: T.Vector3, depth: number) {
  let lo = 0,
    hi = 4;
  const sample = start.clone();
  for (let i = 0; i < 20; i++) {
    const m = (lo + hi) * 0.5;
    sample.copy(start).addScaledVector(dir, m);
    if (field.torso(sample.x, sample.y, sample.z) < -depth) lo = m;
    else hi = m;
  }
  return sample;
}
export function grafts(d: Design, field: Field, body: T.Group, head: T.Group) {
  const links: { node: T.Group; kind: string; side: number; spring: SecondOrderVector3 }[] = [];
  const center = face(d);
  const age = d.age === undefined ? undefined : evaluateLifeAllometry(d.age);
  for (const ref of d.fitted ?? []) {
    const kind = ref[5],
      set = parts.get(ref)!;
    for (const [j, part] of set.entries()) {
      const side = set.length === 1 ? 0 : j ? 1 : -1,
        cranial = kind === 'K' || kind === 'S';
      const pivot = cranial
        ? center
        : V(0, kind === 'T' ? 0.08 : 0.06, (kind === 'T' ? -0.38 : kind === 'W' ? 0.02 : -0.25) * d.length);
      const dir =
        kind === 'K'
          ? V(side * 0.48, 1, 0.26)
          : kind === 'S'
            ? V(side * 0.94, 0.72, -0.34)
            : kind === 'W'
              ? V(side, 0.61, -0.18)
              : kind === 'T'
                ? V(0.14 * side, 0.12, -1)
                : V(0.56 * side, 1, -0.2);
      dir.normalize();
      const organic = kind === 'W' || kind === 'T';
      const depth = computeCalibratedEmbedDepth({
        autoSeatOffsetM: organic ? -0.092 : -0.064,
        hostSpanM: cranial ? 1.48 : d.length * 2.1,
        partDepthExtentM: part.size,
      });
      const seat = projectSocket(field, pivot, dir, -depth);
      if (cranial) seat.sub(center);
      const root = group(cranial ? head : body);
      root.position.copy(seat);
      root.userData.organ = ref;
      const tip =
        kind === 'T' ? V(side * 0.22, 0.48, -1) : kind === 'W' ? V(side, 0.4, -0.31) : dir.clone();
      const q = new T.Quaternion().setFromUnitVectors(part.axis, tip.normalize());
      const twist = kind === 'K' ? 0.28 : kind === 'S' ? 0.64 : kind === 'G' ? 0.6 : 1;
      const width =
        kind === 'W' ? 1.56 : kind === 'K' ? 0.93 : kind === 'T' ? 1.22 : kind === 'S' ? 0.71 : 0.68;
      const mesh = geometry(root, part.geo.clone());
      mesh.quaternion.slerp(q, twist);
      const s =
        (width *
          d.size *
          (kind === 'K' ? (age?.hornCrestRatio ?? 1) : kind === 'W' ? (age?.wingSpanRatio ?? 1) : 1)) /
        part.size;
      mesh.scale.setScalar(s);
      // Keep the nearest proximal tissue inside the surface even when
      // a master stores its origin in a hollow bearing away from vertices.
      const p = mesh.geometry.attributes.position;
      let best = Infinity;
      const contact = V(),
        point = V();
      for (let i = 0; i < p.count; i++) {
        point.fromBufferAttribute(p, i);
        if (point.lengthSq() < best) {
          best = point.lengthSq();
          contact.copy(point);
        }
      }
      mesh.position.copy(contact).applyQuaternion(mesh.quaternion).multiplyScalar(-s);
      links.push({
        node: root,
        kind,
        side,
        spring: new SecondOrderVector3(kind === 'W' ? 4 : 2.35, 0.77, 0.15),
      });
    }
  }
  // Mount free surface-placed organs (supports arbitrary surface points, midline snap, mirror & morphGain)
  for (const sm of d.surfaceMounts ?? []) {
    const donor = donorPackets.get(sm.sourceId);
    if (!donor) continue;
    try {
      const tmpl = buildUniversalPartTemplate(donor, sm.partCode, sm.morphGain, sm.donorSlot);
      const isHead = sm.position[2] > 0.6 * d.length && sm.position[1] > 0.15;
      const parentGroup = isHead ? head : body;
      const node = group(parentGroup);
      node.userData.surfaceMountUid = sm.uid;
      const mat = freeMountMatrix(sm);
      if (isHead) {
        const invHead = new T.Matrix4().makeTranslation(-center.x, -center.y, -center.z);
        mat.premultiply(invHead);
      }
      const pos = V(),
        quat = new T.Quaternion(),
        scl = V();
      mat.decompose(pos, quat, scl);
      node.position.copy(pos);
      node.quaternion.copy(quat);
      node.scale.copy(scl);
      const geo = tmpl.geometry;
      if (sm.mirrored && geo.index) {
        const idx = geo.index.array;
        for (let i = 0; i < idx.length; i += 3) {
          const tmp = idx[i]!;
          (idx as Uint16Array | Uint32Array)[i] = idx[i + 2]!;
          (idx as Uint16Array | Uint32Array)[i + 2] = tmp;
        }
        geo.index.needsUpdate = true;
      }
      geometry(node, geo);
    } catch {
      // Skip unresolved donor entry safely
    }
  }
  let previous = -1;
  const target = V();
  return (t: number, cycles: number, bounce: number, beat?: number) => {
    for (const { node, kind, side, spring } of links) {
      if (kind === 'W')
        target.set(
          0.09 * Math.cos(t * 2.6),
          side * 0.09,
          side * (0.11 + 0.49 * (beat ?? Math.sin(2 * Math.PI * cycles + 0.46))),
        );
      else if (kind === 'S')
        target.set(bounce * 0.64 + 0.082 * Math.sin(t * 3 + side), 0, side * 0.077 * Math.cos(t * 2.73));
      else if (kind === 'T')
        target.set(
          0.14 * Math.cos(2 * Math.PI * cycles) - 0.66 * bounce,
          0.46 * Math.sin(3.23 * t) + 0.19 * Math.cos(2 * Math.PI * cycles),
          0,
        );
      else continue;
      if (previous < 0 || t < previous || t - previous > 0.12) spring.reset(target);
      else spring.update(t - previous, target);
      node.rotation.set(spring.value.x, spring.value.y, spring.value.z);
    }
    previous = t;
  };
}
