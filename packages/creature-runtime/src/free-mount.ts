import * as T from 'three';
import { FlatBVH } from '../../engine-math/src/FlatBVH';
import { computeCalibratedEmbedDepth } from './CreatureMountContract';
import type { Packet } from './actors';
import type { DocumentPart } from './CreatureDocument';
import { extract, localOrgan } from './sockets';
import { mirrorQuaternionX } from './surface-snap';

export interface FreeMountSpec {
  uid: string;
  /** Donor species ID (e.g. 'C001'). */
  sourceId: string;
  /** Part code in donor species (e.g. 'K02', 'S07', 'W04', 'T01', 'G08', 'M01', 'V03', etc.). */
  partCode: string;
  /** Optional specific donor node slot (1-based) to extract geometry from. */
  donorSlot?: number;
  /** Parent attachment: 'body' (core/head surface) or another FreeMountSpec.uid for nested subtrees. */
  parentUid: string;
  /** Bilateral mirrored partner UID (present on both sides of a mirrored pair). */
  mirrorUid?: string;
  /** True when mounted directly on the X = 0 symmetry plane as a single part. */
  centered: boolean;
  /** True when user opted out of bilateral mirroring for an off-center mount. */
  asymmetric?: boolean;
  /** True for the X-reflected half of a bilateral pair so geometry winding & shading mirror cleanly. */
  mirrored?: boolean;
  /** Bind-space anchor position on host creature. */
  position: [number, number, number];
  /** Bind-space outward surface normal. */
  normal: [number, number, number];
  /** Bind-space world orientation quaternion [x, y, z, w]. */
  rotation: [number, number, number, number];
  /** Uniform scale multiplier relative to donor part size (0.35..2.4). */
  scale: number;
  /** MDP1 morph channel gain multiplier (-0.4..1.8), drives 3D shape morph handle. */
  morphGain: number;
  /** Calibrated embed depth offset along -normal. */
  embedDepth: number;
}

export const MIN_FREE_MOUNT_SCALE = 0.35;
export const MAX_FREE_MOUNT_SCALE = 2.4;
export const MIN_MORPH_GAIN = -0.4;
export const MAX_MORPH_GAIN = 1.8;

const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
const clamp = T.MathUtils.clamp;

let uidCounter = 1;
export function nextFreeMountUid(prefix = 'fm'): string {
  return `${prefix}-${Date.now().toString(36)}-${(uidCounter++).toString(36)}`;
}

export function validateFreeMount(m: FreeMountSpec): void {
  if (
    !m ||
    typeof m.uid !== 'string' ||
    !m.uid.length ||
    m.uid.length > 64 ||
    typeof m.sourceId !== 'string' ||
    !/^[CFN]\d{3}$/.test(m.sourceId) ||
    typeof m.partCode !== 'string' ||
    !/^[A-Z]\d{2}$/.test(m.partCode) ||
    typeof m.parentUid !== 'string' ||
    !m.parentUid.length ||
    typeof m.centered !== 'boolean' ||
    !Array.isArray(m.position) ||
    m.position.length !== 3 ||
    !m.position.every(Number.isFinite) ||
    !Array.isArray(m.normal) ||
    m.normal.length !== 3 ||
    !m.normal.every(Number.isFinite) ||
    !Array.isArray(m.rotation) ||
    m.rotation.length !== 4 ||
    !m.rotation.every(Number.isFinite) ||
    !Number.isFinite(m.scale) ||
    m.scale < MIN_FREE_MOUNT_SCALE ||
    m.scale > MAX_FREE_MOUNT_SCALE ||
    !Number.isFinite(m.morphGain) ||
    m.morphGain < MIN_MORPH_GAIN ||
    m.morphGain > MAX_MORPH_GAIN ||
    !Number.isFinite(m.embedDepth)
  ) {
    throw Error('自由装配零件参数无效');
  }
}

export function validateFreeMounts(mounts: readonly FreeMountSpec[] | undefined): void {
  if (mounts === undefined) return;
  if (!Array.isArray(mounts) || mounts.length > 96) throw Error('自由装配零件数量超限');
  const seen = new Set<string>();
  for (const m of mounts) {
    validateFreeMount(m);
    if (seen.has(m.uid)) throw Error('自由装配零件标识重复');
    seen.add(m.uid);
  }
  for (const m of mounts) {
    if (m.parentUid !== 'body' && !seen.has(m.parentUid)) {
      throw Error('自由装配父节点缺失');
    }
    // Guard against parent cycles
    let cur: string | undefined = m.parentUid;
    let guard = 0;
    while (cur && cur !== 'body' && guard++ < 100) {
      if (cur === m.uid) throw Error('自由装配存在循环父子依赖');
      cur = mounts.find((x) => x.uid === cur)?.parentUid;
    }
  }
}

export interface PartTemplate {
  geometry: T.BufferGeometry;
  axis: T.Vector3;
  extent: number;
  widthX: number;
  defaultGain: number;
  slotIndex: number;
  hasMorphChannel: boolean;
}

/**
 * Build a local-space BufferGeometry for any part in a donor Packet, evaluating its
 * built-in MDP1 morph channel (`data[v]*s + morphGain * data[v+size]*z`) when available!
 */
export function buildPartTemplate(
  donor: Packet,
  partCode: string,
  morphGain?: number,
  preferredSlot?: number,
): PartTemplate {
  const h = donor.header;
  let slotIndex = preferredSlot;
  if (
    slotIndex === undefined ||
    slotIndex < 1 ||
    slotIndex > h.nodes.length ||
    h.nodes[slotIndex - 1]?.part !== partCode
  ) {
    slotIndex = h.nodes.findIndex((n, idx) => n.part === partCode && donor.slot.includes(idx + 1)) + 1;
  }
  if (!slotIndex) throw Error(`供体 ${h.id} 中找不到可用零件 ${partCode}`);

  const src = extract(donor, slotIndex, true);
  const geo = localOrgan(donor, src);
  const node = h.nodes[slotIndex - 1]!;
  const defaultGain = node.gain;
  const targetGain = morphGain ?? defaultGain;
  const partBuf: DocumentPart | undefined = node.key ? donor.partBuffers?.get(node.key) : undefined;
  let hasMorphChannel = false;

  if (partBuf && Math.abs(targetGain - defaultGain) > 1e-4) {
    hasMorphChannel = true;
    const posAttr = geo.attributes.position as T.BufferAttribute;
    const { data, size, s, z } = partBuf;
    const m = node.matrix;
    const deltaGain = targetGain - defaultGain;
    for (let j = 0; j < src.v.length; j++) {
      const i = src.v[j]!;
      const lv = donor.local[i]! * 3;
      if (lv + 2 >= size) continue;
      const dx = deltaGain * data[lv + size]! * z;
      const dy = deltaGain * data[lv + size + 1]! * z;
      const dz = deltaGain * data[lv + size + 2]! * z;
      const wx = dx * m[0]! + dy * m[1]! + dz * m[2]!;
      const wy = dx * m[4]! + dy * m[5]! + dz * m[6]!;
      const wz = dx * m[8]! + dy * m[9]! + dz * m[10]!;
      posAttr.setXYZ(j, posAttr.getX(j) + wx, posAttr.getY(j) + wy, posAttr.getZ(j) + wz);
    }
    posAttr.needsUpdate = true;
    geo.computeVertexNormals();
  } else if (partBuf) {
    hasMorphChannel = true;
  } else if (Math.abs(targetGain - defaultGain) > 1e-4) {
    // Graceful radial/axial morph fallback if part buffer was omitted
    const ratio = clamp(1 + (targetGain - defaultGain) * 0.45, 0.55, 1.65);
    const posAttr = geo.attributes.position as T.BufferAttribute;
    const p = V();
    for (let j = 0; j < posAttr.count; j++) {
      p.fromBufferAttribute(posAttr, j);
      const t = T.MathUtils.smoothstep(p.length() / Math.max(1e-4, src.extent), 0.1, 0.85);
      p.multiplyScalar(1 + (ratio - 1) * t);
      posAttr.setXYZ(j, p.x, p.y, p.z);
    }
    posAttr.needsUpdate = true;
    geo.computeVertexNormals();
  }

  geo.computeBoundingBox();
  const box = geo.boundingBox!;
  const widthX = Math.max(0.02, box.max.x - box.min.x);
  return {
    geometry: geo,
    axis: src.axis.clone(),
    extent: src.extent,
    widthX,
    defaultGain,
    slotIndex,
    hasMorphChannel,
  };
}

/** Compose the 4x4 bind-space matrix for a FreeMountSpec (handles X-mirror scaling cleanly). */
export function freeMountMatrix(spec: FreeMountSpec, out = new T.Matrix4()): T.Matrix4 {
  const pos = V(spec.position[0], spec.position[1], spec.position[2]);
  const n = V(spec.normal[0], spec.normal[1], spec.normal[2]);
  if (n.lengthSq() > 1e-8) pos.addScaledVector(n.normalize(), spec.embedDepth);
  const quat = new T.Quaternion(spec.rotation[0], spec.rotation[1], spec.rotation[2], spec.rotation[3]).normalize();
  const scl = V(spec.mirrored ? -spec.scale : spec.scale, spec.scale, spec.scale);
  return out.compose(pos, quat, scl);
}

/** Collect all descendant UIDs of `rootUid` in topological order (parents before children). */
export function collectSubtreeUids(mounts: readonly FreeMountSpec[], rootUid: string): string[] {
  const out: string[] = [];
  const queue = [rootUid];
  const seen = new Set<string>([rootUid]);
  while (queue.length) {
    const pid = queue.shift()!;
    for (const m of mounts) {
      if (m.parentUid === pid && !seen.has(m.uid)) {
        seen.add(m.uid);
        out.push(m.uid);
        queue.push(m.uid);
      }
    }
  }
  return out;
}

/**
 * Propagate a rigid transform delta (`afterMat * invert(beforeMat)`) from a moved or rotated
 * parent mount to all its attached descendants, keeping relative poses intact.
 */
export function propagateFreeMountDelta(
  mounts: FreeMountSpec[],
  parentUid: string,
  beforePos: T.Vector3,
  beforeQuat: T.Quaternion,
  afterPos: T.Vector3,
  afterQuat: T.Quaternion,
): void {
  const descendants = collectSubtreeUids(mounts, parentUid);
  if (!descendants.length) return;
  const deltaQuat = afterQuat.clone().multiply(beforeQuat.clone().invert()).normalize();
  const childPos = V();
  const childNormal = V();
  const childQuat = new T.Quaternion();

  for (const uid of descendants) {
    const child = mounts.find((m) => m.uid === uid);
    if (!child) continue;
    childPos.set(child.position[0], child.position[1], child.position[2]);
    childPos.sub(beforePos).applyQuaternion(deltaQuat).add(afterPos);
    child.position = [childPos.x, childPos.y, childPos.z];

    childNormal.set(child.normal[0], child.normal[1], child.normal[2]).applyQuaternion(deltaQuat).normalize();
    child.normal = [childNormal.x, childNormal.y, childNormal.z];

    childQuat
      .set(child.rotation[0], child.rotation[1], child.rotation[2], child.rotation[3])
      .premultiply(deltaQuat)
      .normalize();
    child.rotation = [childQuat.x, childQuat.y, childQuat.z, childQuat.w];
  }
}

/**
 * Deep-clone a FreeMountSpec subtree (including its bilateral mirror partner and all nested
 * children) placed at a new anchor pose, preserving relative offsets, scales, and morph gains.
 */
export function duplicateFreeMountSubtree(
  mounts: readonly FreeMountSpec[],
  sourceUid: string,
  newPos: T.Vector3,
  newNormal: T.Vector3,
  newQuat: T.Quaternion,
  mirrorPose?: { pos: T.Vector3; normal: T.Vector3; quat: T.Quaternion },
): { next: FreeMountSpec[]; createdPrimaryUid: string; createdUids: string[] } {
  const source = mounts.find((m) => m.uid === sourceUid);
  if (!source) throw Error('找不到待复制的零件');
  const partner = source.mirrorUid ? mounts.find((m) => m.uid === source.mirrorUid) : undefined;

  const uidMap = new Map<string, string>();
  const created: FreeMountSpec[] = [];

  const cloneBranch = (
    root: FreeMountSpec,
    targetPos: T.Vector3,
    targetNormal: T.Vector3,
    targetQuat: T.Quaternion,
    mirroredFlag: boolean,
  ) => {
    const branchIds = [root.uid, ...collectSubtreeUids(mounts, root.uid)];
    const origPos = V(root.position[0], root.position[1], root.position[2]);
    const origQuat = new T.Quaternion(root.rotation[0], root.rotation[1], root.rotation[2], root.rotation[3]).normalize();
    const deltaQuat = targetQuat.clone().multiply(origQuat.clone().invert()).normalize();

    for (const id of branchIds) {
      const orig = mounts.find((m) => m.uid === id)!;
      const freshUid = nextFreeMountUid('dup');
      uidMap.set(id, freshUid);
      const isRoot = id === root.uid;
      const p = isRoot
        ? targetPos.clone()
        : V(orig.position[0], orig.position[1], orig.position[2])
            .sub(origPos)
            .applyQuaternion(deltaQuat)
            .add(targetPos);
      const n = isRoot
        ? targetNormal.clone().normalize()
        : V(orig.normal[0], orig.normal[1], orig.normal[2]).applyQuaternion(deltaQuat).normalize();
      const q = isRoot
        ? targetQuat.clone().normalize()
        : new T.Quaternion(orig.rotation[0], orig.rotation[1], orig.rotation[2], orig.rotation[3])
            .premultiply(deltaQuat)
            .normalize();
      created.push({
        ...structuredClone(orig),
        uid: freshUid,
        parentUid: isRoot ? orig.parentUid : uidMap.get(orig.parentUid) ?? orig.parentUid,
        mirrorUid: undefined,
        centered: isRoot ? !mirrorPose && orig.centered : orig.centered,
        mirrored: isRoot ? mirroredFlag : orig.mirrored,
        position: [p.x, p.y, p.z],
        normal: [n.x, n.y, n.z],
        rotation: [q.x, q.y, q.z, q.w],
      });
    }
  };

  cloneBranch(source, newPos, newNormal, newQuat, Boolean(source.mirrored));
  const createdPrimaryUid = uidMap.get(source.uid)!;

  if (mirrorPose) {
    const partnerRoot = partner ?? source;
    const mirrorStartIdx = created.length;
    cloneBranch(partnerRoot, mirrorPose.pos, mirrorPose.normal, mirrorPose.quat, !source.mirrored);
    // Link mirrorUid pairs between primary branch and mirrored branch
    for (let i = 0; i < mirrorStartIdx; i++) {
      const a = created[i]!;
      const b = created[mirrorStartIdx + i];
      if (b) {
        a.mirrorUid = b.uid;
        b.mirrorUid = a.uid;
      }
    }
  }

  return {
    next: [...mounts.map((m) => structuredClone(m)), ...created],
    createdPrimaryUid,
    createdUids: created.map((c) => c.uid),
  };
}

/** Delete a FreeMountSpec along with its mirror partner (if any) and all descendants. */
export function removeFreeMountSubtree(
  mounts: readonly FreeMountSpec[],
  uid: string,
): FreeMountSpec[] {
  const target = mounts.find((m) => m.uid === uid);
  if (!target) return mounts.map((m) => structuredClone(m));
  const drop = new Set<string>([uid, ...collectSubtreeUids(mounts, uid)]);
  if (target.mirrorUid) {
    drop.add(target.mirrorUid);
    for (const d of collectSubtreeUids(mounts, target.mirrorUid)) drop.add(d);
  }
  return mounts
    .filter((m) => !drop.has(m.uid))
    .map((m) => ({
      ...structuredClone(m),
      mirrorUid: m.mirrorUid && drop.has(m.mirrorUid) ? undefined : m.mirrorUid,
    }));
}

/** Compute recommended calibrated embed depth for a part on a host creature span. */
export function calibratedFreeEmbed(hostSpan: number, partExtent: number, partCode: string): number {
  const organic = partCode[0] === 'W' || partCode[0] === 'T' || partCode[0] === 'K';
  return computeCalibratedEmbedDepth({
    autoSeatOffsetM: organic ? -0.055 : -0.036,
    hostSpanM: hostSpan,
    partDepthExtentM: partExtent,
  });
}

export interface CompiledFreeMount {
  uid: string;
  geometry: T.BufferGeometry;
  boneIds: [number, number, number, number];
  boneWeights: [number, number, number, number];
}

/**
 * Compile all FreeMountSpecs in parent-before-child order into DQS-skinned BufferGeometries
 * bound cleanly to the host creature's nearest surface triangle (or parent mount's bone weights).
 */
export function compileFreeMounts(
  host: Packet,
  mounts: readonly FreeMountSpec[],
  donors: ReadonlyMap<string, Packet>,
  resolveTemplate: (
    donor: Packet,
    partCode: string,
    morphGain?: number,
    preferredSlot?: number,
  ) => PartTemplate = buildPartTemplate,
): CompiledFreeMount[] {
  if (!mounts.length) return [];

  // Build host triangle BVH over all lod0 triangles for barycentric skin-weight transfer
  const hostBvh = FlatBVH.build(host.positions, new Uint32Array(host.index.subarray(0, host.header.lod0Count)));

  // Topological sort so parents always compile before children
  const ordered: FreeMountSpec[] = [];
  const remaining = new Map(mounts.map((m) => [m.uid, m]));
  let progress = true;
  while (remaining.size && progress) {
    progress = false;
    for (const [uid, m] of remaining) {
      if (m.parentUid === 'body' || !remaining.has(m.parentUid)) {
        ordered.push(m);
        remaining.delete(uid);
        progress = true;
      }
    }
  }
  for (const m of remaining.values()) ordered.push(m);

  const parentBindings = new Map<
    string,
    { boneIds: [number, number, number, number]; boneWeights: [number, number, number, number] }
  >();
  const compiled: CompiledFreeMount[] = [];
  const tri = new T.Triangle(),
    bary = V(),
    mat = new T.Matrix4(),
    normMat = new T.Matrix3(),
    p = V(),
    n = V();

  for (const spec of ordered) {
    const donor = donors.get(spec.sourceId);
    if (!donor) continue;
    const tmpl = resolveTemplate(donor, spec.partCode, spec.morphGain, spec.donorSlot);
    const g = tmpl.geometry;

    freeMountMatrix(spec, mat);
    normMat.getNormalMatrix(mat);
    const posAttr = g.attributes.position as T.BufferAttribute;
    const normAttr = g.attributes.normal as T.BufferAttribute;

    for (let i = 0; i < posAttr.count; i++) {
      p.fromBufferAttribute(posAttr, i).applyMatrix4(mat);
      posAttr.setXYZ(i, p.x, p.y, p.z);
      n.fromBufferAttribute(normAttr, i).applyMatrix3(normMat).normalize();
      normAttr.setXYZ(i, n.x, n.y, n.z);
    }
    // Flip triangle winding when mirrored (negative X scale) so backface culling & shading stay outward!
    if (spec.mirrored && g.index) {
      const idx = g.index.array;
      for (let i = 0; i < idx.length; i += 3) {
        const tmp = idx[i]!;
        (idx as Uint16Array | Uint32Array)[i] = idx[i + 2]!;
        (idx as Uint16Array | Uint32Array)[i + 2] = tmp;
      }
      g.index.needsUpdate = true;
    }
    posAttr.needsUpdate = true;
    normAttr.needsUpdate = true;

    // Resolve bone binding: inherit from parent mount if nested, else sample host BVH at anchor!
    let boneIds: [number, number, number, number] = [0, 0, 0, 0];
    let boneWeights: [number, number, number, number] = [1, 0, 0, 0];
    const parentBind = spec.parentUid !== 'body' ? parentBindings.get(spec.parentUid) : undefined;
    if (parentBind) {
      boneIds = [...parentBind.boneIds];
      boneWeights = [...parentBind.boneWeights];
    } else {
      const hit = hostBvh.closestPointToPoint(spec.position[0], spec.position[1], spec.position[2]);
      if (hit) {
        const i0 = hostBvh.indices[hit.triangleIndex * 3]!;
        const i1 = hostBvh.indices[hit.triangleIndex * 3 + 1]!;
        const i2 = hostBvh.indices[hit.triangleIndex * 3 + 2]!;
        tri.a.fromArray(host.positions, 3 * i0);
        tri.b.fromArray(host.positions, 3 * i1);
        tri.c.fromArray(host.positions, 3 * i2);
        if (!tri.getBarycoord(hit.point, bary)) bary.set(1, 0, 0);
        const infl = new Map<number, number>();
        const verts = [i0, i1, i2];
        const bws = [Math.max(0, bary.x), Math.max(0, bary.y), Math.max(0, bary.z)];
        for (let k = 0; k < 3; k++) {
          const vi = verts[k]!;
          for (let b = 0; b < 4; b++) {
            const w = host.colors[4 * vi + b]! * bws[k]!;
            if (w > 1e-5) {
              const bid = host.bones[4 * vi + b]!;
              infl.set(bid, (infl.get(bid) ?? 0) + w);
            }
          }
        }
        const top4 = [...infl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
        const sum = top4.reduce((acc, x) => acc + x[1], 0);
        if (sum > 1e-6) {
          boneIds = [0, 0, 0, 0];
          boneWeights = [0, 0, 0, 0];
          top4.forEach(([bid, w], idx) => {
            boneIds[idx] = bid;
            boneWeights[idx] = w / sum;
          });
        }
      }
    }
    parentBindings.set(spec.uid, { boneIds, boneWeights });

    const count = posAttr.count;
    const jointArr = new Uint8Array(count * 4);
    const weightArr = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < 4; k++) {
        jointArr[4 * i + k] = boneIds[k]!;
        weightArr[4 * i + k] = boneWeights[k]!;
      }
    }
    g.setAttribute('mwJoint', new T.Uint8BufferAttribute(jointArr, 4));
    g.setAttribute('mwWeight', new T.BufferAttribute(weightArr, 4));
    compiled.push({ uid: spec.uid, geometry: g, boneIds, boneWeights });
  }
  return compiled;
}

/** Synchronize a bilateral partner's pose/scale/morph from its edited primary peer. */
export function syncMirrorPartner(primary: FreeMountSpec, partner: FreeMountSpec): void {
  const q = new T.Quaternion(
    primary.rotation[0],
    primary.rotation[1],
    primary.rotation[2],
    primary.rotation[3],
  ).normalize();
  const mq = mirrorQuaternionX(q);
  partner.position = [-primary.position[0], primary.position[1], primary.position[2]];
  partner.normal = [-primary.normal[0], primary.normal[1], primary.normal[2]];
  partner.rotation = [mq.x, mq.y, mq.z, mq.w];
  partner.scale = primary.scale;
  partner.morphGain = primary.morphGain;
  partner.embedDepth = primary.embedDepth;
  partner.mirrored = !primary.mirrored;
}
