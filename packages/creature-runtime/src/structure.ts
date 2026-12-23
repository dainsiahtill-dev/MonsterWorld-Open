import * as T from 'three';
import { relaxCore, correctedNormals } from './tissue';
import type { Packet, Header } from './actors';
import { computeSpeciesBonePivots } from './pivots';
import { applyDqsBoneDeltaAboutPivot } from './TrueDqsPacker';
import {
  cloneSpineGraph,
  defaultSpineGraph,
  hasTopologicalSpineChange,
  isDefaultSpineGraph,
  resolveSpineCurve,
  validateBodyOffset,
  validateSpineGraph,
  type ResolvedSpineCurve,
  type SpineDragMode,
  type SpineNodeSpec,
} from './spine-graph';
import {
  validateBodyOverride,
  validateHeadOverride,
  type BodyOverrideSpec,
  type HeadOverrideSpec,
} from './head-swap';
import { buildHybridImplicitPacket, type HybridPacket } from './hybrid-body';
import {
  applyLimbChainSculpt,
  computeLimbMuscleRadialDelta,
  discoverLimbMembers,
  isNeutralLimbSculpt,
  limbEditKey,
  validateCustomLimbs,
  validateLimbSculpts,
  type CustomLimbPairSpec,
  type DetectedLimbMember,
  type LimbPairSculpt,
} from './limb-sculpt';

export type Offset = [number, number, number];
// Coordinates are fractions of the specimen's axial extent. Legs use
// outward, knee bend and forward offsets, in bilateral pairs.
export interface Structure {
  support?: number;
  length: number;
  depth: number;
  height: number;
  stance: number;
  spine: Offset[];
  limbs: Offset[];
  /** Variable-length freeform spine graph (3..18 nodes with per-node girth & tip extensions). */
  spineGraph?: SpineNodeSpec[];
  /** Whole-body torso drag translation [0, dy, dz] in axial-normalized units. */
  bodyOffset?: Offset;
  /** Interactive spine drag response mode. */
  dragMode?: SpineDragMode;
  /** Force WASM implicit-field core surface reconstruction even without spine count changes. */
  implicitBody?: boolean;
  /** Per-limb-pair bone length, muscle/joint girth, knee/ankle offset, and terminal hand/foot overrides. */
  limbEdits?: Record<string, LimbPairSculpt>;
  /** User-added custom upper/lower limb pairs with independent shafts and terminals. */
  customLimbs?: CustomLimbPairSpec[];
  /** Replacement head (`H01`–`H19`) with automatic child facial organ migration. */
  headOverride?: HeadOverrideSpec;
  /** Replacement trunk silhouette archetype (`B01`–`B36`) via WASM implicit core. */
  bodyOverride?: BodyOverrideSpec;
  /** In-place edits for multi-pair groups (>2 slots such as V09 8-eyes, multi-plate A and S parts). */
  multiEdits?: Record<string, { scale: number; hidden: boolean }>;
}
export const limits = {
  length: [0.71, 1.52],
  depth: [0.78, 1.32],
  height: [0.72, 1.45],
  stance: [0.76, 1.36],
} as const;
export const clamp = T.MathUtils.clamp;
export const blank = (): Offset => [0, 0, 0];
export const neutral = (): Structure => ({
  length: 1,
  depth: 1,
  height: 1,
  stance: 1,
  spine: Array.from({ length: 10 }, blank),
  limbs: Array.from({ length: 4 }, blank),
});
export const isRest = (s: Structure) =>
  s.length === 1 &&
  s.depth === 1 &&
  s.height === 1 &&
  s.stance === 1 &&
  !s.implicitBody &&
  (!s.bodyOffset || s.bodyOffset.every((x) => x === 0)) &&
  isDefaultSpineGraph(s.spineGraph, s.spine.length) &&
  (!s.limbEdits || Object.values(s.limbEdits).every(isNeutralLimbSculpt)) &&
  (!s.customLimbs || s.customLimbs.length === 0) &&
  !s.headOverride &&
  !s.bodyOverride &&
  (!s.multiEdits || Object.values(s.multiEdits).every((m) => m.scale === 1 && !m.hidden)) &&
  [...s.spine, ...s.limbs].every((v) => v.every((x) => x === 0));
export function validateShape(s: Structure) {
  if (s?.support !== undefined && ![2, 4, 6, 8].includes(s.support)) throw Error('支撑足数量无效');
  if (!s || typeof s !== 'object') throw Error('缺少骨架数据');
  for (const [k, [min, max]] of Object.entries(limits)) {
    const n = s[k as keyof typeof limits];
    if (!Number.isFinite(n) || n < min || n > max) throw Error('体型参数越界');
  }
  for (const [points, count, limit] of [
    [s.spine, 10, 0.22],
    [s.limbs, 4, 0.15],
  ] as const) {
    if (
      !Array.isArray(points) ||
      points.length !== count ||
      points.some(
        (v) =>
          !Array.isArray(v) || v.length !== 3 || v.some((x) => !Number.isFinite(x) || Math.abs(x) > limit),
      )
    )
      throw Error('骨架控制点无效');
  }
  if (s.spineGraph !== undefined) validateSpineGraph(s.spineGraph);
  if (s.bodyOffset !== undefined) validateBodyOffset(s.bodyOffset);
  if (s.dragMode !== undefined && !['edit', 'hinge', 'spring'].includes(s.dragMode)) {
    throw Error('脊柱拖动模式无效');
  }
  if (s.implicitBody !== undefined && typeof s.implicitBody !== 'boolean') {
    throw Error('隐式场重建标识无效');
  }
  if (s.limbEdits !== undefined) validateLimbSculpts(s.limbEdits);
  if (s.customLimbs !== undefined) validateCustomLimbs(s.customLimbs);
  if (s.headOverride !== undefined) validateHeadOverride(s.headOverride);
  if (s.bodyOverride !== undefined) validateBodyOverride(s.bodyOverride);
  if (s.multiEdits !== undefined) {
    for (const [k, m] of Object.entries(s.multiEdits)) {
      if (
        !/^[A-Z]\d{2}$/.test(k) ||
        !m ||
        !Number.isFinite(m.scale) ||
        m.scale < 0.5 ||
        m.scale > 1.8 ||
        typeof m.hidden !== 'boolean'
      ) {
        throw Error('多槽位零件调整无效');
      }
    }
  }
  return s;
}
const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
export const xyz = (p: ArrayLike<number>, i: number) => V().fromArray(p, 3 * i);
export function anatomy(a: Packet) {
  const { header: h } = a,
    t = h.rigTags!;
  const pivots = computeSpeciesBonePivots(h, a.positions, a.bones, a.weights);
  const bones = Array.from({ length: h.boneCount }, (_, i) => xyz(pivots, i));
  const spine = t.spineBones.map((i) => bones[i]);
  const box = new T.Box3().setFromPoints(spine),
    center = box.getCenter(V());
  const axial = Math.max(0.1, box.getSize(V()).length(), 0.26 * h.span);
  const groups = new Map<
    number,
    { leg: number[]; feet: number[]; side: number; point: T.Vector3; pair: number }
  >();
  for (const tag of t.footBones) {
    if (!tag.chain?.length) continue;
    const key = tag.chain[0];
    const leg = groups.get(key) ?? {
      leg: [...tag.chain],
      feet: [],
      side: tag.side < 0 ? -1 : 1,
      point: V(),
      pair: 0,
    };
    leg.feet.push(tag.bone);
    leg.point.add(bones[tag.bone]);
    groups.set(key, leg);
  }
  const legs = [...groups.values()];
  for (const l of legs) l.point.divideScalar(l.feet.length);
  if (legs.filter((l) => l.side > 0).length !== legs.length / 2) {
    const sorted = legs.slice().sort((u, v) => u.point.x - v.point.x);
    sorted.forEach((l, i) => (l.side = i < legs.length / 2 ? -1 : 1));
  }
  for (const sign of [-1, 1]) {
    const sorted = legs.filter((l) => l.side === sign).sort((a, b) => b.point.z - a.point.z);
    sorted.forEach((l, i) => (l.pair = Math.min(i, 3)));
  }
  const legHeight = legs.length
    ? Math.max(0.01, Math.min(center.y, legs.reduce((s, l) => s + bones[l.leg[0]].y, 0) / legs.length))
    : 0;
  const hard = new Map<number, number>();
  const weight = new Float32Array(h.boneCount);
  const slot = new Uint8Array(h.boneCount);
  for (let i = h.surface.coreCount; i < a.slot.length; i++)
    if (a.slot[i]) {
      for (let j = 4 * i; j < 4 * i + 4; j++) {
        const id = a.bones[j];
        if (a.weights[j] > weight[id]) {
          slot[id] = a.slot[i];
          weight[id] = a.weights[j];
        }
      }
    }
  const nodes = h.nodes;
  const head = nodes.findIndex((m) => m.part[0] === 'H') + 1;
  const byId = new Map(nodes.map((n, i) => [n.id, i + 1]));
  for (let i = 1; i <= nodes.length; i++) {
    let k = i;
    while (nodes[k - 1].parent && nodes[k - 1].parent !== h.body) k = byId.get(nodes[k - 1].parent!)!;
    hard.set(i, k);
  }
  const legIds = new Set<number>();
  for (const l of legs) {
    for (const j of [...l.leg, ...l.feet]) legIds.add(j);
  }
  return { a, spine, pivots, bones, axial, center, legs, legHeight, hard, slot, legIds, head };
}
export type Anatomy = ReturnType<typeof anatomy>;
function socket(nodes: Header['nodes'], i: number) {
  const m = nodes[i - 1].matrix;
  return V(m[3], m[7], m[11]);
}
export function plan(an: Anatomy, s: Structure) {
  validateShape(s);
  const { a, spine, axial, center, bones, legs, legHeight } = an,
    t = a.header.rigTags!,
    nodes = a.header.nodes;
  const bodyY = (s.bodyOffset?.[1] ?? 0) * axial;
  const bodyZ = (s.bodyOffset?.[2] ?? 0) * axial;
  const lift = legHeight * (s.height - 1) + bodyY;
  const cuts: string[] = [];
  let curve: ResolvedSpineCurve | undefined;
  let local: T.Vector3[];

  if (s.spineGraph) {
    curve = resolveSpineCurve(s.spineGraph, an, {
      length: s.length,
      depth: s.depth,
      height: s.height,
      bodyOffset: s.bodyOffset,
    });
    cuts.push(...curve.cuts);
    // Project variable curve back to original spine stations so downstream limb/head/native bone shifts stay aligned.
    const spline = new T.CatmullRomCurve3(curve.points, false, 'centripetal', 0.5);
    const maxS = Math.max(1, spine.length - 1);
    local = spine.map((origPt, i) => {
      const targetPt = spline.getPoint(i / maxS);
      return V(
        targetPt.x - origPt.x * s.depth,
        targetPt.y - origPt.y - lift,
        targetPt.z - (center.z + (origPt.z - center.z) * s.length + bodyZ),
      );
    });
  } else {
    local = s.spine.map((offset, i) => {
      const dir = V();
      for (let j = 0; j < spine.length; j++) {
        const k = Math.abs(j - i);
        if (k > 3) continue;
        const influence = Math.exp((-0.5 * k * k) / 1.25);
        const v = s.spine[j]!;
        dir.x += v[0] * influence;
        dir.y += v[1] * influence;
        dir.z += v[2] * influence;
      }
      return dir.multiplyScalar(axial);
    });
    // Project adjacent controls into a bounded strain cone. Share a correction
    // between both ends to keep the gesture's centre of influence stationary.
    for (let pass = 0; pass < 10; pass++) {
      for (let k = 1; k < spine.length; k++) {
        const i = pass % 2 ? k : spine.length - k;
        const d = local[i]!.clone().sub(local[i - 1]!),
          len = d.length();
        const cap = Math.max(axial * 0.023, spine[i]!.distanceTo(spine[i - 1]!) * 0.55 * Math.min(1, s.length));
        if (len <= cap + 1e-5) continue;
        if (!cuts.length) cuts.push('脊柱弯曲已限幅');
        d.multiplyScalar((0.5 * (len - cap)) / len);
        local[i]!.sub(d);
        local[i - 1]!.add(d);
      }
    }
  }
  function at(p: T.Vector3) {
    const r = V();
    let w = 0;
    for (let j = 0; j < spine.length; j++) {
      const q = spine[j]!,
        dist = (p.z - q.z) ** 2 + (p.y - q.y) ** 2 + (0.082 * axial) ** 2;
      const t = 1 / (dist * dist);
      r.addScaledVector(local[j]!, t);
      w += t;
    }
    r.divideScalar(w);
    r.z += (p.z - center.z) * (s.length - 1) + bodyZ;
    r.y += lift;
    r.x += p.x * (s.depth - 1);
    return r;
  }
  const shifts = bones.map((p) => at(p));
  for (const [i, id] of t.spineBones.entries()) {
    const p = bones[id]!;
    shifts[id]!.copy(local[i]!).add(V(p.x * (s.depth - 1), lift, (p.z - center.z) * (s.length - 1) + bodyZ));
  }
  const nodeShifts = nodes.map((_, k) => at(socket(nodes, k + 1)));
  for (const [k, parent] of an.hard) if (parent !== k) nodeShifts[k - 1].copy(nodeShifts[parent - 1]);
  for (let i = 0; i < bones.length; i++) {
    if (t.spineBones.includes(i)) continue;
    const id = an.slot[i] || (t.headBones.includes(i) ? an.head : 0);
    if (id) shifts[i].copy(nodeShifts[id - 1]);
  }
  // The shoulder receives the same displacement as its carrier, even if the
  // wing's authored bounding box extends past the back of the creature.
  for (const wing of t.wingSockets ?? []) {
    const delta = at(V().fromArray(wing.pivot));
    for (const id of wing.bones) shifts[id].copy(delta);
  }
  for (const l of legs) {
    const start = bones[l.leg[0]],
      g = s.limbs[l.pair],
      base = at(start);
    const toe = l.point,
      side = l.side;
    const width = Math.abs(toe.x);
    const targetX = clamp(width * s.stance + g[0] * axial, width * 0.64, width * 1.55 + 0.018 * axial);
    // When the front supports are removed, keep the remaining pair
    // underneath the rib cage instead of balancing at the very tail.
    const balance =
      s.support === 2 && legs.length > 2 && l.pair === legs.length / 2 - 1
        ? clamp((center.z - toe.z) * 0.7, -0.52 * legHeight, 0.52 * legHeight)
        : 0;
    const targetZ = toe.z + base.z + g[2] * axial + balance;
    const end = V(base.x - start.x * (s.depth - 1) + side * (targetX - width), 0, targetZ - toe.z);
    for (const id of l.feet) shifts[id].copy(end);
    const length = Math.max(axial * 0.08, start.distanceTo(toe));
    for (const [j, b] of l.leg.entries()) {
      const frac = (j + 0.25) / (l.leg.length - 0.75);
      const d = shifts[b].copy(base).lerp(end, frac);
      const k = Math.sin(Math.PI * frac);
      d.z += clamp(g[1] * axial, -0.29 * length, 0.29 * length) * k;
      d.x += side * 0.12 * lift * k;
    }
  }
  // Lateral separation grows out from the feet. Preserve the authored
  // order of neighbouring pairs even if the feet are pulled through each other.
  for (const side of [-1, 1]) {
    const list = legs.filter((l) => l.side === side).sort((a, b) => a.pair - b.pair);
    for (let p = 0; p < 6; p++)
      for (let i = 1; i < list.length; i++) {
        const a = list[i - 1],
          b = list[i],
          gap = a.point.z - b.point.z;
        const min = Math.min(gap * 0.87, axial * 0.19);
        const move = (min - (gap + shifts[a.feet[0]].z - shifts[b.feet[0]].z)) * 0.5;
        if (move < 1e-6) continue;
        if (!cuts.includes('相邻足已错开')) cuts.push('相邻足已错开');
        for (const [l, sign] of [
          [a, 1],
          [b, -1],
        ] as const) {
          for (const k of l.feet) shifts[k].z += sign * move;
          for (let k = 0; k < l.leg.length; k++)
            shifts[l.leg[k]].z += (sign * move * (k + 1)) / (l.leg.length + 0.4);
        }
      }
  }
  // Apply per-limb-pair bone length & free knee/ankle joint edits (legs & upper arms)
  let limbMembers: DetectedLimbMember[] | undefined;
  if (s.limbEdits && Object.keys(s.limbEdits).length > 0) {
    limbMembers = discoverLimbMembers(an);
    for (const member of limbMembers) {
      const edit = s.limbEdits[limbEditKey(member.role, member.pair)];
      if (!edit || isNeutralLimbSculpt(edit)) continue;
      applyLimbChainSculpt(an, member, edit, shifts);
    }
  }
  return { shifts, nodeShifts, cuts, local, lift, at, curve, limbMembers };
}
export type Plan = ReturnType<typeof plan>;
export function preview(an: Anatomy, prior: Plan, next: Plan, palette: Float32Array) {
  for (let j = 0; j < an.bones.length; j++) {
    const base = j * 8,
      v = next.shifts[j],
      u = prior.shifts[j];
    palette.fill(0, base, base + 8);
    palette[base + 3] = 1;
    palette[base + 4] = (v.x - u.x) * 0.5;
    palette[base + 5] = (v.y - u.y) * 0.5;
    palette[base + 6] = (v.z - u.z) * 0.5;
  }
}
export function newBind(
  an: Anatomy,
  s: Structure,
  frame: Plan,
  sources?: ReadonlyMap<string, Packet>,
): HybridPacket {
  const { a, axial, legHeight } = an;
  if (isRest(s) && !(s.support === 2 && an.legs.length > 2)) return a;
  if (
    s.bodyOverride ||
    (frame.curve && (hasTopologicalSpineChange(s.spineGraph, an.spine.length) || s.implicitBody))
  ) {
    const activeCurve =
      frame.curve ??
      resolveSpineCurve(defaultSpineGraph(an.spine.length), an, {
        length: s.length,
        depth: s.depth,
        height: s.height,
        bodyOffset: s.bodyOffset,
      });
    const bodyDonor = s.bodyOverride ? sources?.get(s.bodyOverride.sourceId) : undefined;
    return buildHybridImplicitPacket(an, s, frame, activeCurve, false, bodyDonor);
  }
  const { shifts, nodeShifts } = frame;
  const hasRadiusEdit = Boolean(
    frame.curve && frame.curve.radii.some((r) => Math.abs(r - 1) > 1e-4),
  );
  const limbBoneOwners = new Map<number, { member: DetectedLimbMember; edit: LimbPairSculpt }>();
  if (s.limbEdits && frame.limbMembers) {
    for (const member of frame.limbMembers) {
      const edit = s.limbEdits[limbEditKey(member.role, member.pair)];
      if (!edit || isNeutralLimbSculpt(edit)) continue;
      for (const b of member.shaftBones) limbBoneOwners.set(b, { member, edit });
    }
  }
  const h = a.header,
    n = h.surface.coreCount,
    t = h.rigTags!;
  const pos = a.positions.slice(),
    normal = a.normals.slice(),
    delta = new Float32Array(n * 3);
  const d = V();
  const radiusAt = (pt: T.Vector3): { radius: number; axisPt: T.Vector3 } => {
    const c = frame.curve!;
    let bestI = 0,
      bestT = 0,
      bestD = Infinity;
    const ab = V(),
      ap = V();
    for (let j = 0; j < c.restPoints.length - 1; j++) {
      const ra = c.restPoints[j]!,
        rb = c.restPoints[j + 1]!;
      ab.subVectors(rb, ra);
      ap.subVectors(pt, ra);
      const tSeg = clamp(ap.dot(ab) / Math.max(1e-10, ab.lengthSq()), 0, 1);
      const distSq = ap.addScaledVector(ab, -tSeg).lengthSq();
      if (distSq < bestD) {
        bestD = distSq;
        bestI = j;
        bestT = tSeg;
      }
    }
    return {
      radius: T.MathUtils.lerp(c.radii[bestI]!, c.radii[bestI + 1]!, bestT),
      axisPt: V().lerpVectors(c.restPoints[bestI]!, c.restPoints[bestI + 1]!, bestT),
    };
  };
  for (let i = 0; i < h.vertCount; i++) {
    const k = 3 * i;
    const slot = a.slot[i],
      p = slot ? h.nodes[slot - 1].part[0] : '';
    if (slot && p !== 'L' && p !== 'B') d.copy(nodeShifts[slot - 1]);
    else {
      d.setScalar(0);
      let shaft = 0,
        spw = 0;
      for (let j = 4 * i; j < 4 * i + 4; j++) {
        const id = a.bones[j],
          w = a.colors[j];
        d.addScaledVector(shifts[id], w);
        if (an.legIds.has(id)) shaft += w;
        if (t.spineBones.includes(id)) spw += w;
      }
      if (i < n) {
        // Spatial field through the trunk, continuous across duplicated UV vertices.
        // Keep the outside of the thigh out of the neighbouring spine's influence.
        const pt = xyz(a.positions, i);
        if (spw > 0.001) {
          const field = frame.at(pt);
          if (legHeight > 0) field.y *= T.MathUtils.smoothstep(pt.y, 0.05 * legHeight, 0.89 * legHeight);
          d.lerp(field, 0.88 * spw);
          if (hasRadiusEdit && shaft < 0.35) {
            const { radius, axisPt } = radiusAt(pt);
            const radial = pt.clone().sub(axisPt);
            const girthW = (1 - shaft) * spw;
            d.addScaledVector(radial, (radius - 1) * girthW * 0.85);
          }
        }
        if (shaft > 0.02 && legHeight > 0 && pt.y < legHeight * 0.38)
          d.y *= T.MathUtils.smoothstep(pt.y, 0, 0.38 * legHeight);
        if (limbBoneOwners.size > 0 && shaft > 0.15) {
          // Find dominant sculpted limb bone for this vertex and apply smooth muscle/joint radial bulge
          let domOwner: { member: DetectedLimbMember; edit: LimbPairSculpt } | undefined;
          let domW = 0;
          for (let j = 4 * i; j < 4 * i + 4; j++) {
            const owner = limbBoneOwners.get(a.bones[j]!);
            if (owner && a.colors[j]! > domW) {
              domW = a.colors[j]!;
              domOwner = owner;
            }
          }
          if (domOwner) {
            const mDelta = computeLimbMuscleRadialDelta(pt, an, domOwner.member, domOwner.edit);
            d.addScaledVector(mDelta, clamp(shaft, 0, 1));
          }
        }
        d.toArray(delta, k);
      }
    }
    if (i < n && legHeight > 0 && a.positions[k + 1] > legHeight * 0.32) {
      // Preserve clearance below the rib cage on low crouches.
      const floor = Math.min(a.positions[k + 1] * 0.48, legHeight * 0.24);
      if (a.positions[k + 1] + d.y < floor) {
        d.y = floor - a.positions[k + 1];
        delta[k + 1] = d.y;
      }
    }
    pos[k] += d.x;
    pos[k + 1] += d.y;
    pos[k + 2] += d.z;
  }
  const { adjusted, fraction } = relaxCore(a, delta);
  if (fraction < 0.999) frame.cuts.push('表面折叠已限制');
  for (let i = 0; i < n * 3; i++) pos[i] = a.positions[i] + adjusted[i] * fraction;
  if (fraction < 1) {
    for (let i = 3 * n; i < pos.length; i++) pos[i] = a.positions[i] + (pos[i] - a.positions[i]) * fraction;
    for (const v of [...nodeShifts, ...shifts]) v.multiplyScalar(fraction);
  }
  // Re-sample each primary socket on the finished skin, after smoothing
  // and strain projection. All child tissues follow the same socket motion.
  const pinned = new Map<number, T.Vector3>();
  for (const [id, root] of an.hard) {
    if (root !== id || id === 1 || h.nodes[id - 1].part[0] === 'L') continue;
    const p = socket(h.nodes, id),
      q = V(),
      eps = (0.042 * axial) ** 2;
    let total = 0;
    for (let k = 0; k < n * 3; k += 3) {
      const dist =
        (p.x - a.positions[k]) ** 2 + (p.y - a.positions[k + 1]) ** 2 + (p.z - a.positions[k + 2]) ** 2;
      const w = 1 / (eps + dist) ** 4;
      q.x += (pos[k] - a.positions[k]) * w;
      q.y += (pos[k + 1] - a.positions[k + 1]) * w;
      q.z += (pos[k + 2] - a.positions[k + 2]) * w;
      total += w;
    }
    pinned.set(root, q.divideScalar(total).sub(nodeShifts[root - 1]));
  }
  for (let i = n; i < h.vertCount; i++) {
    const id = an.hard.get(a.slot[i]);
    const v = id && pinned.get(id);
    if (v) {
      pos[i * 3] += v.x;
      pos[i * 3 + 1] += v.y;
      pos[i * 3 + 2] += v.z;
    }
  }
  for (const [id, root] of an.hard) {
    const v = pinned.get(root);
    if (v) nodeShifts[id - 1].add(v);
  }
  for (let b = 0; b < shifts.length; b++) {
    if (an.legIds.has(b) || t.spineBones.includes(b)) continue;
    const v = pinned.get(an.hard.get(an.slot[b]) ?? -1);
    if (v) shifts[b].add(v);
  }
  correctedNormals(a, pos, normal);
  const nodes = h.nodes.map((v, j) => {
    const matrix = v.matrix.slice();
    matrix[3] += nodeShifts[j].x;
    matrix[7] += nodeShifts[j].y;
    matrix[11] += nodeShifts[j].z;
    return { ...v, matrix };
  });
  const mouthRest = V()
    .fromArray(h.mouthRest)
    .add(shifts[h.mouthBone] ?? nodeShifts[(an.head || 1) - 1])
    .toArray();
  const rigTags = {
    ...t,
    footBones: t.footBones.map((o) => ({ ...o, x: o.x + shifts[o.bone].x, z: o.z + shifts[o.bone].z })),
    wingSockets: t.wingSockets?.map((o) => ({
      ...o,
      pivot: V().fromArray(o.pivot).add(shifts[o.bones[0]]).toArray(),
    })),
  };
  const box = new T.Box3().setFromArray(pos),
    size = box.getSize(V());
  return {
    ...a,
    positions: pos,
    normals: normal,
    header: {
      ...h,
      rigTags,
      nodes,
      mouthRest,
      height: size.y,
      span: Math.max(size.x, size.y, size.z),
      minPos: box.min.toArray(),
      maxPos: box.max.toArray(),
    },
  };
}
// Rebase every native similarity transform onto its edited pivot. On a
// grounded gait each foot retains its horizontal translation and zero
// height delta. On turns, the torso carries the shifted roots as a unit.
export function rebindNative(an: Anatomy, f: Plan) {
  const q = new T.Quaternion(),
    ref = new T.Quaternion(),
    turn = new T.Quaternion();
  const delta = V(),
    move = V(),
    axis = V(0, 1, 0),
    tmp = V();
  const root = an.a.header.rigTags!.spineBones[Math.floor(an.spine.length * 0.4)];
  return (palette: Float32Array, mode: string) => {
    ref.fromArray(palette, root * 8).normalize();
    tmp.set(0, 0, 1).applyQuaternion(ref);
    turn.setFromAxisAngle(axis, Math.atan2(tmp.x, tmp.z));
    for (let i = 0; i < f.shifts.length; i++) {
      const d = f.shifts[i];
      if (d.lengthSq() < 1e-18) continue;
      q.fromArray(palette, i * 8);
      const scale = q.length();
      delta.copy(d).applyQuaternion(q.normalize()).multiplyScalar(scale);
      move
        .copy(d)
        .applyQuaternion(an.legIds.has(i) && mode !== 'pose' ? turn : ref)
        .sub(delta);
      applyDqsBoneDeltaAboutPivot(palette, i, 0, 0, 0, 0, 0, 0, 1, move.x, move.y, move.z);
    }
  };
}
export function attenuate(request: Structure, t: number) {
  const shape = structuredClone(request);
  for (const k of Object.keys(limits) as (keyof typeof limits)[]) shape[k] = 1 + (shape[k] - 1) * t;
  for (const point of [...shape.spine, ...shape.limbs]) for (let i = 0; i < 3; i++) point[i] *= t;
  if (shape.bodyOffset) for (let i = 0; i < 3; i++) shape.bodyOffset[i]! *= t;
  if (shape.spineGraph) {
    shape.spineGraph = cloneSpineGraph(shape.spineGraph);
    for (const n of shape.spineGraph) {
      n.radius = 1 + (n.radius - 1) * t;
      for (let i = 0; i < 3; i++) n.offset[i]! *= t;
    }
  }
  if (shape.limbEdits) {
    for (const e of Object.values(shape.limbEdits)) {
      e.upperLength = 1 + (e.upperLength - 1) * t;
      e.lowerLength = 1 + (e.lowerLength - 1) * t;
      e.upperMuscle = 1 + (e.upperMuscle - 1) * t;
      e.lowerMuscle = 1 + (e.lowerMuscle - 1) * t;
      e.jointGirth = 1 + (e.jointGirth - 1) * t;
      for (let i = 0; i < 3; i++) {
        e.kneeOffset[i]! *= t;
        e.ankleOffset[i]! *= t;
      }
    }
  }
  return shape;
}
