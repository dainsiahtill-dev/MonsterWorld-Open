import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Packet } from './actors';
import type { Anatomy } from './structure';
import { buildPartTemplate } from './free-mount';
import {
  terminalRoleOf,
  validateTerminalMount,
  type LimbRole,
} from './limb-taxonomy';

export interface LimbTerminalOverride {
  sourceId: string;
  partCode: string;
  scale: number;
  morphGain: number;
}

export interface LimbPairSculpt {
  /** Role of this limb pair ('leg' = lower ground-supporting chain, 'arm' = upper forelimb chain). */
  role: LimbRole;
  /** Pair ordinal within its role (0, 1, 2, 3). */
  pair: number;
  /** Independent proximal bone length multiplier (thigh / upper arm, 0.55..1.65). */
  upperLength: number;
  /** Independent distal bone length multiplier (shin / forearm, 0.55..1.65). */
  lowerLength: number;
  /** Proximal muscle thickness multiplier (0.5..1.85). */
  upperMuscle: number;
  /** Distal muscle thickness multiplier (0.5..1.85). */
  lowerMuscle: number;
  /** Joint thickness multiplier around knee/elbow/ankle (0.55..1.8). */
  jointGirth: number;
  /** Free 3D knee/elbow offset in axial-normalized coordinates. */
  kneeOffset: [number, number, number];
  /** Free 3D ankle/wrist endpoint offset in axial-normalized coordinates. */
  ankleOffset: [number, number, number];
  /** Optional replacement hand/foot terminal part (validated strictly against `role`). */
  terminal?: LimbTerminalOverride;
}

export interface CustomLimbPairSpec {
  uid: string;
  role: LimbRole;
  /** Normalized torso attachment point along spine [0..1] (0 = tail, 1 = shoulder/neck). */
  spineStation: number;
  /** Lateral mount offset fraction from spine. */
  shoulderDrop: number;
  upperLength: number;
  lowerLength: number;
  upperMuscle: number;
  lowerMuscle: number;
  jointGirth: number;
  kneeBend: number;
  reachForward: number;
  terminal?: LimbTerminalOverride;
}

export const LIMB_LENGTH_LIMITS = [0.55, 1.65] as const;
export const LIMB_MUSCLE_LIMITS = [0.5, 1.85] as const;
export const LIMB_JOINT_LIMITS = [0.55, 1.8] as const;
export const LIMB_OFFSET_LIMIT = 0.25;

const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
const clamp = T.MathUtils.clamp;

export function defaultLimbSculpt(role: LimbRole, pair: number): LimbPairSculpt {
  return {
    role,
    pair,
    upperLength: 1,
    lowerLength: 1,
    upperMuscle: 1,
    lowerMuscle: 1,
    jointGirth: 1,
    kneeOffset: [0, 0, 0],
    ankleOffset: [0, 0, 0],
  };
}

export function isNeutralLimbSculpt(e: LimbPairSculpt): boolean {
  return (
    Math.abs(e.upperLength - 1) < 1e-4 &&
    Math.abs(e.lowerLength - 1) < 1e-4 &&
    Math.abs(e.upperMuscle - 1) < 1e-4 &&
    Math.abs(e.lowerMuscle - 1) < 1e-4 &&
    Math.abs(e.jointGirth - 1) < 1e-4 &&
    e.kneeOffset.every((x) => Math.abs(x) < 1e-4) &&
    e.ankleOffset.every((x) => Math.abs(x) < 1e-4) &&
    !e.terminal
  );
}

export function limbEditKey(role: LimbRole, pair: number): string {
  return `${role}:${pair}`;
}

export function validateLimbSculpts(edits: Record<string, LimbPairSculpt> | undefined): void {
  if (edits === undefined) return;
  if (!edits || typeof edits !== 'object' || Array.isArray(edits)) throw Error('肢体编辑数据无效');
  for (const [k, e] of Object.entries(edits)) {
    if (!e || (e.role !== 'leg' && e.role !== 'arm') || !Number.isInteger(e.pair) || e.pair < 0 || e.pair > 7) {
      throw Error('肢体键无效: ' + k);
    }
    const inRange = (v: number, lim: readonly [number, number]) =>
      Number.isFinite(v) && v >= lim[0] - 1e-4 && v <= lim[1] + 1e-4;
    if (
      !inRange(e.upperLength, LIMB_LENGTH_LIMITS) ||
      !inRange(e.lowerLength, LIMB_LENGTH_LIMITS) ||
      !inRange(e.upperMuscle, LIMB_MUSCLE_LIMITS) ||
      !inRange(e.lowerMuscle, LIMB_MUSCLE_LIMITS) ||
      !inRange(e.jointGirth, LIMB_JOINT_LIMITS)
    ) {
      throw Error('肢段骨长或肌肉粗细超出范围');
    }
    for (const vec of [e.kneeOffset, e.ankleOffset]) {
      if (
        !Array.isArray(vec) ||
        vec.length !== 3 ||
        vec.some((x) => !Number.isFinite(x) || Math.abs(x) > LIMB_OFFSET_LIMIT + 1e-4)
      ) {
        throw Error('关节偏移超出范围');
      }
    }
    if (e.terminal) {
      if (
        typeof e.terminal.sourceId !== 'string' ||
        !/^[CFN]\d{3}$/.test(e.terminal.sourceId) ||
        !Number.isFinite(e.terminal.scale) ||
        e.terminal.scale < 0.45 ||
        e.terminal.scale > 2.2 ||
        !Number.isFinite(e.terminal.morphGain) ||
        e.terminal.morphGain < -0.4 ||
        e.terminal.morphGain > 1.8
      ) {
        throw Error('手掌/脚掌替换参数无效');
      }
      validateTerminalMount(e.role, e.terminal.partCode);
    }
  }
}

export function validateCustomLimbs(limbs: readonly CustomLimbPairSpec[] | undefined): void {
  if (limbs === undefined) return;
  if (!Array.isArray(limbs) || limbs.length > 4) throw Error('新增肢体对数量超限');
  for (const c of limbs) {
    if (
      !c ||
      typeof c.uid !== 'string' ||
      !c.uid.length ||
      (c.role !== 'leg' && c.role !== 'arm') ||
      !Number.isFinite(c.spineStation) ||
      c.spineStation < 0.05 ||
      c.spineStation > 0.95 ||
      !Number.isFinite(c.upperLength) ||
      c.upperLength < 0.4 ||
      c.upperLength > 2.0 ||
      !Number.isFinite(c.lowerLength) ||
      c.lowerLength < 0.4 ||
      c.lowerLength > 2.0 ||
      !Number.isFinite(c.upperMuscle) ||
      c.upperMuscle < 0.4 ||
      c.upperMuscle > 2.0 ||
      !Number.isFinite(c.lowerMuscle) ||
      c.lowerMuscle < 0.4 ||
      c.lowerMuscle > 2.0
    ) {
      throw Error('新增肢体参数无效');
    }
    if (c.terminal) validateTerminalMount(c.role, c.terminal.partCode);
  }
}

export interface DetectedLimbMember {
  role: LimbRole;
  pair: number;
  side: -1 | 1;
  /** Bone indices from hip/shoulder -> knee/elbow -> ankle/wrist. */
  shaftBones: number[];
  /** Distal hand/foot bone indices. */
  terminalBones: number[];
  /** 1-based MWD1 slot index of this limb's terminal L* MDP1 mesh (if present). */
  terminalSlot: number;
  /** Original L* part code on this limb. */
  terminalCode: string;
  /** Approximate anchor point of the distal terminal. */
  anchor: T.Vector3;
}

/**
 * Discover ALL limb chains on a species, cleanly separating:
 * - `leg` pairs (ground-supporting legs from `an.legs` matched to their distal `L*` slots)
 * - `arm` pairs (non-supporting forelimbs like C003's `L07` grasping arms)
 */
export function discoverLimbMembers(an: Anatomy): DetectedLimbMember[] {
  const a = an.a;
  const h = a.header;
  const members: DetectedLimbMember[] = [];

  // Map every L* slot (1-based) to its centroid & dominant bone(s)
  const lSlots: { slot: number; code: string; center: T.Vector3; bones: number[]; side: -1 | 1 }[] = [];
  for (let idx = 0; idx < h.nodes.length; idx++) {
    const node = h.nodes[idx]!;
    if (node.part[0] !== 'L') continue;
    const s = idx + 1;
    const sum = V();
    let count = 0;
    const boneCounts = new Map<number, number>();
    for (let i = 0; i < a.slot.length; i++) {
      if (a.slot[i] !== s) continue;
      sum.x += a.positions[3 * i]!;
      sum.y += a.positions[3 * i + 1]!;
      sum.z += a.positions[3 * i + 2]!;
      count++;
      let bestB = a.bones[4 * i]!,
        bestW = a.weights[4 * i]!;
      for (let k = 1; k < 4; k++) {
        if (a.weights[4 * i + k]! > bestW) {
          bestW = a.weights[4 * i + k]!;
          bestB = a.bones[4 * i + k]!;
        }
      }
      boneCounts.set(bestB, (boneCounts.get(bestB) ?? 0) + 1);
    }
    if (!count) continue;
    sum.divideScalar(count);
    const topBones = [...boneCounts.entries()]
      .sort((x, y) => y[1] - x[1])
      .slice(0, 3)
      .map(([b]) => b);
    const side: -1 | 1 = sum.x < 0 ? -1 : 1;
    lSlots.push({ slot: s, code: node.part, center: sum, bones: topBones, side });
  }

  const usedSlots = new Set<number>();

  // 1. Lower weight-bearing legs from an.legs
  for (const leg of an.legs) {
    const footSet = new Set(leg.feet);
    // Find best matching L* slot sharing foot bones or closest to leg.point on same side
    let best = lSlots.find(
      (ls) => !usedSlots.has(ls.slot) && ls.bones.some((b) => footSet.has(b)),
    );
    if (!best) {
      let bestD = Infinity;
      for (const ls of lSlots) {
        if (usedSlots.has(ls.slot) || ls.side !== leg.side) continue;
        const d = ls.center.distanceToSquared(leg.point);
        if (d < bestD) {
          bestD = d;
          best = ls;
        }
      }
    }
    if (best) usedSlots.add(best.slot);
    members.push({
      role: 'leg',
      pair: leg.pair,
      side: leg.side < 0 ? -1 : 1,
      shaftBones: [...leg.leg],
      terminalBones: [...leg.feet],
      terminalSlot: best?.slot ?? 0,
      terminalCode: best?.code ?? 'L01',
      anchor: best ? best.center.clone() : leg.point.clone(),
    });
  }

  // 2. Remaining unpaired L* slots (e.g., C003's L07 forelimbs, grasping claws/arms!)
  const remaining = lSlots.filter((ls) => !usedSlots.has(ls.slot));
  const armSides: Record<number, typeof remaining> = { [-1]: [], [1]: [] };
  for (const ls of remaining) armSides[ls.side]!.push(ls);
  for (const side of [-1, 1] as const) {
    armSides[side]!.sort((x, y) => y.center.z - x.center.z);
    armSides[side]!.forEach((ls, pairIdx) => {
      // Find proximal bone(s) near the arm terminal that aren't spine or leg bones
      const shaft = ls.bones.length > 1 ? ls.bones.slice(0, -1) : ls.bones;
      members.push({
        role: 'arm',
        pair: pairIdx,
        side,
        shaftBones: shaft,
        terminalBones: ls.bones,
        terminalSlot: ls.slot,
        terminalCode: ls.code,
        anchor: ls.center.clone(),
      });
    });
  }

  return members;
}

/**
 * Compute per-bone positional shifts for a sculpted limb chain (independent thigh/shin length
 * and free knee/ankle offsets), keeping the hip anchored to its trunk shift.
 */
export function applyLimbChainSculpt(
  an: Anatomy,
  member: DetectedLimbMember,
  edit: LimbPairSculpt,
  shifts: T.Vector3[],
): void {
  const axial = an.axial;
  const side = member.side;
  const bones = member.shaftBones;
  if (!bones.length) return;

  const hipBone = bones[0]!;
  const hipOrig = an.bones[hipBone]!;
  const hipNew = hipOrig.clone().add(shifts[hipBone]!);

  if (bones.length >= 2) {
    const midIdx = Math.floor(bones.length / 2);
    const kneeBone = bones[midIdx]!;
    const ankleBone = bones[bones.length - 1]!;
    const footBone = member.terminalBones[0] ?? ankleBone;

    const kneeOrig = an.bones[kneeBone]!;
    const ankleOrig = an.bones[ankleBone]!;
    const footOrig = an.bones[footBone]!;

    const upperVec = kneeOrig.clone().sub(hipOrig).multiplyScalar(edit.upperLength);
    const kneeDelta = V(
      edit.kneeOffset[0] * axial * side,
      edit.kneeOffset[1] * axial,
      edit.kneeOffset[2] * axial,
    );
    const kneeNew = hipNew.clone().add(upperVec).add(kneeDelta);

    const lowerVec = ankleOrig.clone().sub(kneeOrig).multiplyScalar(edit.lowerLength);
    const ankleDelta = V(
      edit.ankleOffset[0] * axial * side,
      edit.ankleOffset[1] * axial,
      edit.ankleOffset[2] * axial,
    );
    const ankleNew = kneeNew.clone().add(lowerVec).add(ankleDelta);

    // Interpolate all intermediate shaft bones smoothly between hip -> knee -> ankle
    for (let i = 1; i < bones.length; i++) {
      const b = bones[i]!;
      if (i <= midIdx) {
        const t = i / midIdx;
        const target = hipNew.clone().lerp(kneeNew, t);
        shifts[b]!.copy(target).sub(an.bones[b]!);
      } else {
        const t = (i - midIdx) / Math.max(1, bones.length - 1 - midIdx);
        const target = kneeNew.clone().lerp(ankleNew, t);
        shifts[b]!.copy(target).sub(an.bones[b]!);
      }
    }

    // Distal foot/hand terminal follows ankle shift preserving foot-to-ankle offset
    const footOffset = footOrig.clone().sub(ankleOrig);
    const footNew = ankleNew.clone().add(footOffset);
    const footShift = footNew.sub(footOrig);
    for (const fb of member.terminalBones) {
      shifts[fb]!.copy(footShift);
    }
  } else {
    // Short arm/forelimb with 1-bone chain: apply length & endpoint offset directly
    const b0 = bones[0]!;
    const extra = V(
      (edit.ankleOffset[0] + edit.kneeOffset[0] * 0.5) * axial * side,
      (edit.ankleOffset[1] + edit.kneeOffset[1] * 0.5) * axial,
      (edit.ankleOffset[2] + edit.kneeOffset[2] * 0.5) * axial,
    );
    for (const fb of [...bones, ...member.terminalBones]) {
      shifts[fb]!.add(extra);
    }
    void b0;
  }
}

/**
 * Compute smooth radial muscle & joint girth displacement for a core vertex belonging to a sculpted limb.
 */
export function computeLimbMuscleRadialDelta(
  pt: T.Vector3,
  an: Anatomy,
  member: DetectedLimbMember,
  edit: LimbPairSculpt,
): T.Vector3 {
  const out = V();
  if (
    Math.abs(edit.upperMuscle - 1) < 1e-4 &&
    Math.abs(edit.lowerMuscle - 1) < 1e-4 &&
    Math.abs(edit.jointGirth - 1) < 1e-4
  ) {
    return out;
  }
  const bones = member.shaftBones;
  if (bones.length < 2) return out;
  const hip = an.bones[bones[0]!]!;
  const midIdx = Math.floor(bones.length / 2);
  const knee = an.bones[bones[midIdx]!]!;
  const ankle = an.bones[bones[bones.length - 1]!]!;

  // Project onto upper segment (hip->knee) and lower segment (knee->ankle)
  const projSeg = (a: T.Vector3, b: T.Vector3) => {
    const ab = b.clone().sub(a);
    const lenSq = Math.max(1e-10, ab.lengthSq());
    const t = clamp(pt.clone().sub(a).dot(ab) / lenSq, 0, 1);
    const c = a.clone().addScaledVector(ab, t);
    return { t, c, distSq: pt.distanceToSquared(c) };
  };
  const pUp = projSeg(hip, knee);
  const pLo = projSeg(knee, ankle);
  const onUpper = pUp.distSq <= pLo.distSq;
  const seg = onUpper ? pUp : pLo;
  const belly = Math.sin(Math.PI * seg.t); // peaks in mid-bone muscle belly
  const jointMask = Math.exp(-Math.pow((onUpper ? 1 - seg.t : seg.t) / 0.28, 2)); // peaks at knee/elbow joint
  const muscleScale = onUpper ? edit.upperMuscle : edit.lowerMuscle;
  const effectiveGirth = 1 + (muscleScale - 1) * belly + (edit.jointGirth - 1) * jointMask * 0.7;

  return out.subVectors(pt, seg.c).multiplyScalar(effectiveGirth - 1);
}

/**
 * Build a replacement hand/foot terminal BufferGeometry for a specific limb member,
 * validating category compatibility, aligning ankle/wrist orientation & mirror handedness,
 * and binding 100% of weights onto that limb's distal terminal bone(s).
 */
export function buildSwappedLimbTerminal(
  host: Packet,
  member: DetectedLimbMember,
  override: LimbTerminalOverride,
  donor: Packet,
): T.BufferGeometry {
  validateTerminalMount(member.role, override.partCode);
  // Pick a donor slot matching side if possible so left/right mirror stays crisp
  let chosenSlot: number | undefined;
  for (let i = 0; i < donor.header.nodes.length; i++) {
    const n = donor.header.nodes[i]!;
    if (n.part !== override.partCode) continue;
    if (!donor.slot.includes(i + 1)) continue;
    const x = n.matrix[3]!;
    if (chosenSlot === undefined || Math.sign(x) === member.side) {
      chosenSlot = i + 1;
      if (Math.sign(x) === member.side) break;
    }
  }
  const tmpl = buildPartTemplate(donor, override.partCode, override.morphGain, chosenSlot);
  const g = tmpl.geometry;
  const donorNode = donor.header.nodes[tmpl.slotIndex - 1]!;
  const donorSide = donorNode.matrix[3]! < -1e-4 ? -1 : 1;
  const needMirrorX = donorSide !== member.side;

  // Measure target host terminal extent so the swapped foot/hand fits proportionally
  let hostExtent = 0;
  const hostCenter = V();
  let hostCount = 0;
  let hostMinY = Infinity;
  if (member.terminalSlot > 0) {
    for (let i = 0; i < host.slot.length; i++) {
      if (host.slot[i] !== member.terminalSlot) continue;
      const x = host.positions[3 * i]!,
        y = host.positions[3 * i + 1]!,
        z = host.positions[3 * i + 2]!;
      hostCenter.x += x;
      hostCenter.y += y;
      hostCenter.z += z;
      if (y < hostMinY) hostMinY = y;
      hostCount++;
    }
  }
  if (hostCount > 0) {
    hostCenter.divideScalar(hostCount);
    for (let i = 0; i < host.slot.length; i++) {
      if (host.slot[i] !== member.terminalSlot) continue;
      const d = Math.hypot(
        host.positions[3 * i]! - hostCenter.x,
        host.positions[3 * i + 1]! - hostCenter.y,
        host.positions[3 * i + 2]! - hostCenter.z,
      );
      if (d > hostExtent) hostExtent = d;
    }
  } else {
    hostCenter.copy(member.anchor);
    hostExtent = Math.max(0.08, host.header.span * 0.08);
    hostMinY = Math.max(0, hostCenter.y - hostExtent * 0.5);
  }

  const fitScale = clamp(hostExtent / Math.max(0.02, tmpl.extent), 0.45, 2.2) * override.scale;
  const posAttr = g.attributes.position as T.BufferAttribute;
  const normAttr = g.attributes.normal as T.BufferAttribute;

  // Center donor mesh around its own proximal/centroid anchor and align bottom Y for feet
  g.computeBoundingBox();
  const box = g.boundingBox!;
  const srcCenter = box.getCenter(V());
  const p = V();
  let newMinY = Infinity;
  for (let i = 0; i < posAttr.count; i++) {
    p.fromBufferAttribute(posAttr, i).sub(srcCenter).multiplyScalar(fitScale);
    if (needMirrorX) p.x = -p.x;
    p.add(hostCenter);
    if (p.y < newMinY) newMinY = p.y;
    posAttr.setXYZ(i, p.x, p.y, p.z);
    if (needMirrorX) normAttr.setX(i, -normAttr.getX(i));
  }
  // Keep weight-bearing feet seated precisely on top of the ground contact plane with subtle turf clearance
  if (member.role === 'leg' && Number.isFinite(hostMinY) && Number.isFinite(newMinY)) {
    const dy = hostMinY - newMinY + Math.min(0.015, host.header.span * 0.008);
    for (let i = 0; i < posAttr.count; i++) posAttr.setY(i, posAttr.getY(i) + dy);
  }
  if (needMirrorX && g.index) {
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

  // Bind 100% onto this limb's terminal bone so walk/run/neutral animations articulate it directly!
  const footBone = member.terminalBones[0] ?? member.shaftBones.at(-1) ?? 0;
  const joint = new Uint8Array(posAttr.count * 4);
  const weight = new Float32Array(posAttr.count * 4);
  for (let i = 0; i < posAttr.count; i++) {
    joint[4 * i] = footBone;
    weight[4 * i] = 1;
  }
  g.setAttribute('mwJoint', new T.Uint8BufferAttribute(joint, 4));
  g.setAttribute('mwWeight', new T.BufferAttribute(weight, 4));
  return g;
}

/**
 * Synthesize an articulated pair of custom upper/lower limb shafts (tapered capsule meshes
 * matching host skin pigment + optional hand/foot terminal) bound to the nearest spine bone.
 */
export function buildCustomLimbPairGeometry(
  host: Packet,
  an: Anatomy,
  spec: CustomLimbPairSpec,
  donors: ReadonlyMap<string, Packet>,
): T.BufferGeometry[] {
  const spine = an.spine;
  const maxS = Math.max(1, spine.length - 1);
  const fIdx = clamp(spec.spineStation, 0.05, 0.95) * maxS;
  const lo = Math.min(spine.length - 2, Math.floor(fIdx));
  const t = fIdx - lo;
  const anchorCenter = V().lerpVectors(spine[lo]!, spine[lo + 1]!, t);
  const spineBone = host.header.rigTags!.spineBones[Math.round(fIdx)] ?? 0;
  const axial = an.axial;
  const baseColor = new T.Color(host.header.pigment);
  const results: T.BufferGeometry[] = [];

  for (const side of [-1, 1] as const) {
    const hip = anchorCenter
      .clone()
      .add(V(side * axial * 0.14, -spec.shoulderDrop * axial * 0.18, 0));
    const upperLen = axial * 0.24 * spec.upperLength;
    const lowerLen = axial * 0.24 * spec.lowerLength;
    const knee =
      spec.role === 'arm'
        ? hip.clone().add(V(side * upperLen * 0.65, -upperLen * 0.55, upperLen * (0.45 + spec.kneeBend * 0.35)))
        : hip.clone().add(V(side * upperLen * 0.32, -upperLen * 0.88, upperLen * spec.kneeBend * 0.4));
    const wrist =
      spec.role === 'arm'
        ? knee
            .clone()
            .add(V(side * lowerLen * 0.25, -lowerLen * 0.28, lowerLen * (0.85 + spec.reachForward * 0.35)))
        : knee.clone().add(V(side * lowerLen * 0.12, -lowerLen * 0.95, lowerLen * spec.reachForward * 0.3));

    const rHip = axial * 0.042 * spec.upperMuscle;
    const rKnee = axial * 0.032 * spec.jointGirth;
    const rWrist = axial * 0.025 * spec.lowerMuscle;

    const makeTube = (a: T.Vector3, b: T.Vector3, ra: number, rb: number) => {
      const len = Math.max(0.02, a.distanceTo(b));
      const cyl = new T.CylinderGeometry(rb, ra, len, 10, 3);
      const q = new T.Quaternion().setFromUnitVectors(V(0, 1, 0), b.clone().sub(a).normalize());
      const mid = a.clone().lerp(b, 0.5);
      const m = new T.Matrix4().compose(mid, q, V(1, 1, 1));
      cyl.applyMatrix4(m);
      const g = cyl.index ? cyl.toNonIndexed() : cyl;
      if (g !== cyl) cyl.dispose();
      const count = g.attributes.position.count;
      const col = new Float32Array(count * 3);
      const surf = new Float32Array(count * 2);
      const jt = new Uint8Array(count * 4);
      const wt = new Float32Array(count * 4);
      for (let i = 0; i < count; i++) {
        col[3 * i] = baseColor.r;
        col[3 * i + 1] = baseColor.g;
        col[3 * i + 2] = baseColor.b;
        surf[2 * i] = 0;
        surf[2 * i + 1] = 1;
        jt[4 * i] = spineBone;
        wt[4 * i] = 1;
      }
      g.deleteAttribute('uv');
      g.setAttribute('color', new T.BufferAttribute(col, 3));
      g.setAttribute('mwSurface', new T.BufferAttribute(surf, 2));
      g.setAttribute('mwJoint', new T.Uint8BufferAttribute(jt, 4));
      g.setAttribute('mwWeight', new T.BufferAttribute(wt, 4));
      g.setIndex(Array.from({ length: count }, (_, i) => i));
      return g;
    };

    const partsToMerge: T.BufferGeometry[] = [
      makeTube(hip, knee, rHip, rKnee),
      makeTube(knee, wrist, rKnee, rWrist),
    ];

    // Attach optional hand/foot terminal to wrist/ankle socket
    if (spec.terminal) {
      validateTerminalMount(spec.role, spec.terminal.partCode);
      const donor = donors.get(spec.terminal.sourceId);
      if (donor) {
        const fakeMember: DetectedLimbMember = {
          role: spec.role,
          pair: 0,
          side,
          shaftBones: [spineBone],
          terminalBones: [spineBone],
          terminalSlot: 0,
          terminalCode: spec.terminal.partCode,
          anchor: wrist,
        };
        partsToMerge.push(buildSwappedLimbTerminal(host, fakeMember, spec.terminal, donor));
      }
    }

    const merged = mergeGeometries(partsToMerge, false);
    for (const part of partsToMerge) part.dispose();
    if (merged) results.push(merged);
  }
  return results;
}

export { terminalRoleOf };
