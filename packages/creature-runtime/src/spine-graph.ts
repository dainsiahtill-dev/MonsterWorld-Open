import * as T from 'three';
import type { Anatomy } from './structure';

export type SpineDragMode = 'edit' | 'hinge' | 'spring';

export interface SpineNodeSpec {
  /** Parametric station along original spine [0..M-1], or extended < 0 / > M-1. */
  station: number;
  /** Offset relative to base point in axial-normalized units. */
  offset: [number, number, number];
  /** Local cross-section radius multiplier (default 1). */
  radius: number;
  /** Optional explicit bind-space anchor for inserted or tip-extended nodes. */
  base?: [number, number, number];
  /** Marks nodes created by extending the head or tail tip. */
  extension?: 'head' | 'tail';
}

export const MIN_SPINE_NODES = 3;
export const MAX_SPINE_NODES = 18;
export const MIN_SPINE_RADIUS = 0.45;
export const MAX_SPINE_RADIUS = 2.1;
export const SPINE_OFFSET_LIMIT = 0.45;
export const BODY_OFFSET_LIMIT_Y = 0.42;
export const BODY_OFFSET_LIMIT_Z = 0.55;
export const NEW_TIP_RADIUS_FACTOR = 0.9;

const clamp = T.MathUtils.clamp;
const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);

export function defaultSpineGraph(count: number): SpineNodeSpec[] {
  return Array.from({ length: count }, (_, i) => ({
    station: i,
    offset: [0, 0, 0] as [number, number, number],
    radius: 1,
  }));
}

export function cloneSpineGraph(nodes: readonly SpineNodeSpec[]): SpineNodeSpec[] {
  return nodes.map((n) => ({
    station: n.station,
    offset: [n.offset[0], n.offset[1], n.offset[2]] as [number, number, number],
    radius: n.radius,
    ...(n.base ? { base: [n.base[0], n.base[1], n.base[2]] as [number, number, number] } : {}),
    ...(n.extension ? { extension: n.extension } : {}),
  }));
}

export function isDefaultSpineGraph(
  nodes: readonly SpineNodeSpec[] | undefined,
  restCount: number,
): boolean {
  if (!nodes) return true;
  if (nodes.length !== restCount) return false;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!;
    if (
      n.extension ||
      n.base ||
      Math.abs(n.station - i) > 1e-5 ||
      Math.abs(n.radius - 1) > 1e-5 ||
      n.offset[0] !== 0 ||
      n.offset[1] !== 0 ||
      n.offset[2] !== 0
    ) {
      return false;
    }
  }
  return true;
}

export function hasTopologicalSpineChange(
  nodes: readonly SpineNodeSpec[] | undefined,
  restCount: number,
): boolean {
  if (!nodes) return false;
  if (nodes.length !== restCount) return true;
  return nodes.some((n, i) => Boolean(n.extension) || Boolean(n.base) || Math.abs(n.station - i) > 1e-3);
}

export function validateSpineGraph(nodes: readonly SpineNodeSpec[]): void {
  if (!Array.isArray(nodes) || nodes.length < MIN_SPINE_NODES || nodes.length > MAX_SPINE_NODES) {
    throw Error(`脊柱节数必须在 ${MIN_SPINE_NODES} 到 ${MAX_SPINE_NODES} 之间`);
  }
  for (const n of nodes) {
    if (
      !n ||
      !Number.isFinite(n.station) ||
      n.station < -12 ||
      n.station > 30 ||
      !Number.isFinite(n.radius) ||
      n.radius < MIN_SPINE_RADIUS ||
      n.radius > MAX_SPINE_RADIUS ||
      !Array.isArray(n.offset) ||
      n.offset.length !== 3 ||
      n.offset.some((x: number) => !Number.isFinite(x) || Math.abs(x) > SPINE_OFFSET_LIMIT)
    ) {
      throw Error('变长脊柱节点参数无效');
    }
    if (
      n.base !== undefined &&
      (!Array.isArray(n.base) || n.base.length !== 3 || n.base.some((x: number) => !Number.isFinite(x)))
    ) {
      throw Error('脊柱基准坐标无效');
    }
    if (n.extension !== undefined && n.extension !== 'head' && n.extension !== 'tail') {
      throw Error('脊柱延伸端标识无效');
    }
  }
}

export function validateBodyOffset(offset: readonly number[] | undefined): void {
  if (offset === undefined) return;
  if (
    !Array.isArray(offset) ||
    offset.length !== 3 ||
    !offset.every(Number.isFinite) ||
    Math.abs(offset[0]!) > 0.35 ||
    Math.abs(offset[1]!) > BODY_OFFSET_LIMIT_Y + 1e-4 ||
    Math.abs(offset[2]!) > BODY_OFFSET_LIMIT_Z + 1e-4
  ) {
    throw Error('整体躯干位移越界');
  }
}

/** Sample a point along the original species spine polyline at fractional station s. */
export function sampleRestSpine(rest: readonly T.Vector3[], station: number, out = V()): T.Vector3 {
  if (!rest.length) return out.set(0, 0, 0);
  if (rest.length === 1) return out.copy(rest[0]!);
  const max = rest.length - 1;
  if (station <= 0) {
    const dir = V().subVectors(rest[0]!, rest[1]!);
    return out.copy(rest[0]!).addScaledVector(dir, -station);
  }
  if (station >= max) {
    const dir = V().subVectors(rest[max]!, rest[max - 1]!);
    return out.copy(rest[max]!).addScaledVector(dir, station - max);
  }
  const i = Math.min(max - 1, Math.floor(station));
  return out.lerpVectors(rest[i]!, rest[i + 1]!, station - i);
}

/** Determine which index of an.spine is closer to the head (0 or last). */
export function spineHeadSide(an: Anatomy): { headIndex: number; tailIndex: number; ascending: boolean } {
  const n = an.spine.length;
  if (n <= 1) return { headIndex: 0, tailIndex: 0, ascending: true };
  const h = an.a.header;
  let ref: T.Vector3 | undefined;
  if (an.head > 0 && h.nodes[an.head - 1]) {
    const m = h.nodes[an.head - 1]!.matrix;
    ref = V(m[3], m[7], m[11]);
  } else if (h.mouthRest?.length === 3) {
    ref = V(h.mouthRest[0]!, h.mouthRest[1]!, h.mouthRest[2]!);
  }
  if (!ref) {
    const ascending = an.spine[n - 1]!.z >= an.spine[0]!.z;
    return { headIndex: ascending ? n - 1 : 0, tailIndex: ascending ? 0 : n - 1, ascending };
  }
  const d0 = an.spine[0]!.distanceToSquared(ref);
  const dLast = an.spine[n - 1]!.distanceToSquared(ref);
  const ascending = dLast <= d0;
  return { headIndex: ascending ? n - 1 : 0, tailIndex: ascending ? 0 : n - 1, ascending };
}

/** Base rest-space position for any SpineNodeSpec. */
export function nodeBasePosition(node: SpineNodeSpec, restSpine: readonly T.Vector3[], out = V()): T.Vector3 {
  if (node.base) return out.set(node.base[0], node.base[1], node.base[2]);
  return sampleRestSpine(restSpine, node.station, out);
}

/**
 * Determine if removing `index` would violate minimum vertebra count or strip the sole anchor
 * of an active leg pair. Returns a user-facing lock reason, or undefined when removable.
 */
export function spineLockReason(
  nodes: readonly SpineNodeSpec[],
  index: number,
  an: Anatomy,
): string | undefined {
  if (index < 0 || index >= nodes.length) return '无效的椎骨索引';
  if (nodes.length <= MIN_SPINE_NODES) return `脊柱至少保留 ${MIN_SPINE_NODES} 节`;
  if (!an.legs.length) return undefined;

  const bases = nodes.map((n) => nodeBasePosition(n, an.spine));
  const nodePos = bases[index]!;
  // Foot-root protection: if a leg hip maps uniquely to this node and no neighbour stays close
  // enough to carry that limb cleanly, lock this vertebra against deletion.
  const maxSpan = Math.max(an.axial * 0.24, 0.14);
  for (const leg of an.legs) {
    const hip = an.bones[leg.leg[0]!]!;
    let nearestIdx = 0;
    let nearestDist = Infinity;
    let secondDist = Infinity;
    for (let i = 0; i < bases.length; i++) {
      const d = hip.distanceTo(bases[i]!);
      if (d < nearestDist) {
        secondDist = nearestDist;
        nearestDist = d;
        nearestIdx = i;
      } else if (d < secondDist) {
        secondDist = d;
      }
    }
    if (nearestIdx === index) {
      // Lock if it is a terminal anchor carrying a leg OR if removing it leaves a large gap to the hip.
      const isTerminal = index === 0 || index === nodes.length - 1;
      if ((isTerminal && !nodes[index]!.extension) || secondDist > Math.max(maxSpan, nearestDist * 1.95)) {
        return '该椎骨承载支撑足根部，无法直接删除';
      }
    }
  }
  void nodePos;
  return undefined;
}

export function computeSpineLocks(nodes: readonly SpineNodeSpec[], an: Anatomy): boolean[] {
  return nodes.map((_, i) => spineLockReason(nodes, i, an) !== undefined);
}

/** Insert a new spine node after `afterIndex` (between `afterIndex` and `afterIndex + 1`). */
export function insertSpineNode(
  nodes: readonly SpineNodeSpec[],
  afterIndex: number,
  an: Anatomy,
  worldBasePoint?: T.Vector3,
): { nodes: SpineNodeSpec[]; index: number } {
  if (nodes.length >= MAX_SPINE_NODES) {
    throw Error(`脊柱最多支持 ${MAX_SPINE_NODES} 节`);
  }
  const at = clamp(Math.floor(afterIndex) + 1, 1, nodes.length - 1);
  const left = nodes[at - 1]!;
  const right = nodes[at]!;
  const pLeft = nodeBasePosition(left, an.spine);
  const pRight = nodeBasePosition(right, an.spine);
  const mid = worldBasePoint ? worldBasePoint.clone() : pLeft.clone().lerp(pRight, 0.5);
  const inserted: SpineNodeSpec = {
    station: (left.station + right.station) * 0.5,
    offset: [
      clamp((left.offset[0] + right.offset[0]) * 0.5, -SPINE_OFFSET_LIMIT, SPINE_OFFSET_LIMIT),
      clamp((left.offset[1] + right.offset[1]) * 0.5, -SPINE_OFFSET_LIMIT, SPINE_OFFSET_LIMIT),
      clamp((left.offset[2] + right.offset[2]) * 0.5, -SPINE_OFFSET_LIMIT, SPINE_OFFSET_LIMIT),
    ],
    radius: clamp((left.radius + right.radius) * 0.5, MIN_SPINE_RADIUS, MAX_SPINE_RADIUS),
    base: [mid.x, mid.y, mid.z],
  };
  const next = cloneSpineGraph(nodes);
  next.splice(at, 0, inserted);
  return { nodes: next, index: at };
}

/** Remove spine node at `index`, respecting foot-protection locks. */
export function removeSpineNodeSpec(
  nodes: readonly SpineNodeSpec[],
  index: number,
  an: Anatomy,
): { nodes: SpineNodeSpec[]; index: number; warning?: string } {
  const reason = spineLockReason(nodes, index, an);
  if (reason) {
    return { nodes: cloneSpineGraph(nodes), index: clamp(index, 0, nodes.length - 1), warning: reason };
  }
  const next = cloneSpineGraph(nodes);
  const removedStation = next[index]!.station;
  next.splice(index, 1);
  if (index === 0 && next[0] && !next[0].extension) next[0].station = removedStation;
  if (index === next.length && next.at(-1) && !next.at(-1)!.extension) next.at(-1)!.station = removedStation;
  return { nodes: next, index: clamp(index, 0, next.length - 1) };
}

/**
 * Extend either the head or tail tip along its outward tangent (with optional clamped bend
 * direction in [-55 deg, +45 deg] around the lateral axis and 0.9x child radius taper).
 */
export function extendSpineTip(
  nodes: readonly SpineNodeSpec[],
  end: 'head' | 'tail',
  an: Anatomy,
  targetDir?: T.Vector3,
): { nodes: SpineNodeSpec[]; index: number; warning?: string } {
  if (nodes.length >= MAX_SPINE_NODES) {
    return { nodes: cloneSpineGraph(nodes), index: nodes.length - 1, warning: `脊柱已达上限 ${MAX_SPINE_NODES} 节` };
  }
  const { ascending } = spineHeadSide(an);
  const atBack = (end === 'head') === ascending;
  const tipIdx = atBack ? nodes.length - 1 : 0;
  const nearIdx = atBack ? nodes.length - 2 : 1;
  const tip = nodes[tipIdx]!;
  const near = nodes[nearIdx]!;
  const pTip = nodeBasePosition(tip, an.spine).addScaledVector(
    V(tip.offset[0], tip.offset[1], tip.offset[2]),
    an.axial,
  );
  const pNear = nodeBasePosition(near, an.spine).addScaledVector(
    V(near.offset[0], near.offset[1], near.offset[2]),
    an.axial,
  );
  const seg = pTip.clone().sub(pNear);
  const defaultLen = clamp(seg.length(), an.axial * 0.08, an.axial * 0.22);
  const axis = seg.lengthSq() > 1e-8 ? seg.normalize() : V(0, 0, atBack ? 1 : -1);

  const dir = axis.clone();
  if (targetDir && targetDir.lengthSq() > 1e-8) {
    const desired = targetDir.clone().normalize();
    const angle = Math.acos(clamp(axis.dot(desired), -1, 1));
    const maxBend = (50 * Math.PI) / 180;
    if (angle > 1e-4) {
      const q = new T.Quaternion().setFromUnitVectors(axis, desired);
      const qClamped = new T.Quaternion().slerp(q, Math.min(1, maxBend / angle));
      dir.applyQuaternion(qClamped).normalize();
    }
  }

  const baseTip = nodeBasePosition(tip, an.spine);
  const newBase = baseTip.clone().addScaledVector(dir, defaultLen);
  const stationStep = Math.max(0.5, Math.abs(tip.station - near.station));
  const nextStation = atBack ? tip.station + stationStep : tip.station - stationStep;
  const childRadius = clamp(tip.radius * NEW_TIP_RADIUS_FACTOR, MIN_SPINE_RADIUS, MAX_SPINE_RADIUS);

  const child: SpineNodeSpec = {
    station: nextStation,
    offset: [tip.offset[0], tip.offset[1], tip.offset[2]],
    radius: childRadius,
    base: [newBase.x, newBase.y, newBase.z],
    extension: end,
  };
  const next = cloneSpineGraph(nodes);
  if (atBack) {
    next.push(child);
    return { nodes: next, index: next.length - 1 };
  }
  next.unshift(child);
  return { nodes: next, index: 0 };
}

/** Retract one vertebra from the head or tail tip (protecting foot-locked nodes). */
export function retractSpineTip(
  nodes: readonly SpineNodeSpec[],
  end: 'head' | 'tail',
  an: Anatomy,
): { nodes: SpineNodeSpec[]; index: number; warning?: string } {
  const { ascending } = spineHeadSide(an);
  const atBack = (end === 'head') === ascending;
  const tipIdx = atBack ? nodes.length - 1 : 0;
  return removeSpineNodeSpec(nodes, tipIdx, an);
}

/**
 * Port of smooth vertebra scroll-wheel radius resizing with bilateral neighbor falloff.
 * `wheelSteps` is signed detent count (positive = thicker, negative = thinner).
 */
export function resizeSpineVertebra(
  nodes: readonly SpineNodeSpec[],
  index: number,
  wheelSteps: number,
  an: Anatomy,
): { nodes: SpineNodeSpec[]; changed: boolean } {
  const selected = nodes[index];
  if (!selected || !Number.isFinite(wheelSteps) || wheelSteps === 0) {
    return { nodes: cloneSpineGraph(nodes), changed: false };
  }
  const next = cloneSpineGraph(nodes);
  const delta = wheelSteps * 0.065;
  const newScale = clamp(selected.radius + delta, MIN_SPINE_RADIUS, MAX_SPINE_RADIUS);
  let changed = Math.abs(newScale - selected.radius) > 1e-5;
  next[index]!.radius = Math.round(newScale * 1000) / 1000;

  const bases = nodes.map((n) => nodeBasePosition(n, an.spine));
  const center = bases[index]!;
  const radius = Math.max(an.axial * 0.08, selected.radius * an.axial * 0.24);

  for (const dir of [1, -1] as const) {
    let prevW = 1;
    for (let step = 1; step <= 4; step++) {
      const at = index + step * dir;
      const nb = next[at];
      if (!nb) break;
      const dist = bases[at]!.distanceTo(center);
      let w = dist >= radius ? (radius / dist) * 0.3 : 1 - (dist / radius) * 0.7;
      if ((delta > 0) !== (newScale > nb.radius)) w *= 0.4;
      w = Math.min(w, prevW * 0.7);
      if (w < 0.1) break;
      const updated = clamp(nb.radius + w * delta, MIN_SPINE_RADIUS, MAX_SPINE_RADIUS);
      if (Math.abs(updated - nb.radius) > 1e-5) changed = true;
      nb.radius = Math.round(updated * 1000) / 1000;
      prevW = w;
    }
  }
  return { nodes: next, changed };
}

/**
 * Apply interactive node displacement according to the active drag mode:
 * - `'edit'`: direct node offset update (local Gaussian happens at solve time)
 * - `'hinge'`: bends downstream chain smoothly around the moved node
 * - `'spring'`: distributes damped spring displacement to neighboring nodes
 */
export function dragSpineNode(
  nodes: readonly SpineNodeSpec[],
  index: number,
  deltaAxial: readonly [number, number, number],
  mode: SpineDragMode,
): SpineNodeSpec[] {
  const next = cloneSpineGraph(nodes);
  const target = next[index];
  if (!target) return next;
  const apply = (n: SpineNodeSpec, factor: number) => {
    for (let k = 0; k < 3; k++) {
      n.offset[k] = clamp(
        Math.round((n.offset[k]! + deltaAxial[k]! * factor) * 1000) / 1000,
        -SPINE_OFFSET_LIMIT,
        SPINE_OFFSET_LIMIT,
      );
    }
  };
  apply(target, 1);
  if (mode === 'hinge') {
    const mid = (next.length - 1) * 0.5;
    const towardEnd = index >= mid ? 1 : -1;
    for (let step = 1; step <= 4; step++) {
      const j = index + step * towardEnd;
      if (j < 0 || j >= next.length) break;
      apply(next[j]!, Math.pow(0.76, step));
    }
    const back = index - towardEnd;
    if (back >= 0 && back < next.length) apply(next[back]!, 0.32);
  } else if (mode === 'spring') {
    for (let j = 0; j < next.length; j++) {
      if (j === index) continue;
      const dist = Math.abs(j - index);
      if (dist > 4) continue;
      apply(next[j]!, Math.exp(-0.45 * dist * dist) * 0.62);
    }
  }
  return next;
}

/**
 * Whole-body torso drag solver: vertical movement adjusts standing height with grounded legs;
 * horizontal Z movement shifts fore-aft position cleanly within bounded limits.
 */
export function clampBodyMove(
  current: readonly [number, number, number] | undefined,
  deltaYAxial: number,
  deltaZAxial: number,
  hasLegs: boolean,
): [number, number, number] {
  const baseY = current?.[1] ?? 0;
  const baseZ = current?.[2] ?? 0;
  const minY = hasLegs ? -0.32 : -BODY_OFFSET_LIMIT_Y;
  const maxY = hasLegs ? 0.38 : BODY_OFFSET_LIMIT_Y;
  const y = Math.round(clamp(baseY + deltaYAxial, minY, maxY) * 1000) / 1000;
  const z = Math.round(clamp(baseZ + deltaZAxial, -BODY_OFFSET_LIMIT_Z, BODY_OFFSET_LIMIT_Z) * 1000) / 1000;
  return [0, y, z];
}

export interface ResolvedSpineCurve {
  /** Base bind-space node positions (before offsets/scaling). */
  restPoints: T.Vector3[];
  /** Solved 3D positions in edited bind space. */
  points: T.Vector3[];
  /** Per-node smoothed offsets from restPoints (in model space). */
  localOffsets: T.Vector3[];
  /** Per-node radial thickness multipliers. */
  radii: number[];
  /** Per-node stations. */
  stations: number[];
  /** Per-node smoothed tangent vectors along edited spine. */
  tangents: T.Vector3[];
  /** Original rest tangents for differential frame rotation. */
  restTangents: T.Vector3[];
  /** Strain-cone warning strings if clamped. */
  cuts: string[];
}

function computeTangents(pts: readonly T.Vector3[]): T.Vector3[] {
  const n = pts.length;
  return pts.map((_, i) => {
    const prev = pts[Math.max(0, i - 1)]!;
    const next = pts[Math.min(n - 1, i + 1)]!;
    const d = next.clone().sub(prev);
    return d.lengthSq() > 1e-10 ? d.normalize() : V(0, 0, 1);
  });
}

/**
 * Solve the variable-length spine polyline with Gaussian smoothing, strain-cone projection,
 * global length/depth/height scaling, and whole-body offset.
 */
export function resolveSpineCurve(
  nodes: readonly SpineNodeSpec[],
  an: Anatomy,
  params: {
    length: number;
    depth: number;
    height: number;
    bodyOffset?: readonly [number, number, number];
  },
): ResolvedSpineCurve {
  const { axial, center, legHeight } = an;
  const lift = legHeight * (params.height - 1) + (params.bodyOffset?.[1] ?? 0) * axial;
  const shiftZ = (params.bodyOffset?.[2] ?? 0) * axial;
  const restPoints = nodes.map((n) => nodeBasePosition(n, an.spine));
  const cuts: string[] = [];

  const local = nodes.map((_, i) => {
    const dir = V();
    let wSum = 0;
    for (let j = 0; j < nodes.length; j++) {
      const k = Math.abs(j - i);
      if (k > 3) continue;
      const influence = Math.exp((-0.5 * k * k) / 1.25);
      const v = nodes[j]!.offset;
      dir.x += v[0] * influence;
      dir.y += v[1] * influence;
      dir.z += v[2] * influence;
      wSum += influence;
    }
    // Preserve exact amplitude of single-node offsets relative to legacy 10-point solver
    void wSum;
    return dir.multiplyScalar(axial);
  });

  // Project adjacent controls into a bounded strain cone so no vertebra folds past its neighbor.
  for (let pass = 0; pass < 10; pass++) {
    for (let k = 1; k < nodes.length; k++) {
      const i = pass % 2 ? k : nodes.length - k;
      const d = local[i]!.clone().sub(local[i - 1]!);
      const len = d.length();
      const restDist = Math.max(axial * 0.04, restPoints[i]!.distanceTo(restPoints[i - 1]!));
      const cap = Math.max(axial * 0.028, restDist * 0.62 * Math.min(1, params.length));
      if (len <= cap + 1e-5) continue;
      if (!cuts.length) cuts.push('脊柱弯曲已限幅');
      d.multiplyScalar((0.5 * (len - cap)) / len);
      local[i]!.sub(d);
      local[i - 1]!.add(d);
    }
  }

  const points = restPoints.map((p, i) =>
    V(
      p.x * params.depth + local[i]!.x,
      p.y + lift + local[i]!.y,
      center.z + (p.z - center.z) * params.length + shiftZ + local[i]!.z,
    ),
  );

  return {
    restPoints,
    points,
    localOffsets: local,
    radii: nodes.map((n) => n.radius),
    stations: nodes.map((n) => n.station),
    tangents: computeTangents(points),
    restTangents: computeTangents(restPoints),
    cuts,
  };
}

/**
 * Evaluate continuous spine frame transformation (position shift, local radial scale,
 * and differential tangent rotation) for an arbitrary point along the rest spine.
 */
export function evaluateSpineField(
  curve: ResolvedSpineCurve,
  p: T.Vector3,
  an: Anatomy,
  params: { length: number; depth: number; height: number; bodyOffset?: readonly [number, number, number] },
): { point: T.Vector3; shift: T.Vector3; radius: number; rotation: T.Quaternion; station: number } {
  const n = curve.restPoints.length;
  // Find closest segment on restPoints polyline
  let bestSeg = 0;
  let bestT = 0;
  let bestD = Infinity;
  const ab = V();
  const ap = V();
  for (let i = 0; i < n - 1; i++) {
    const a = curve.restPoints[i]!;
    const b = curve.restPoints[i + 1]!;
    ab.subVectors(b, a);
    ap.subVectors(p, a);
    const lenSq = Math.max(1e-10, ab.lengthSq());
    const t = clamp(ap.dot(ab) / lenSq, 0, 1);
    const d = ap.addScaledVector(ab, -t).lengthSq();
    if (d < bestD) {
      bestD = d;
      bestSeg = i;
      bestT = t;
    }
  }

  const restA = curve.restPoints[bestSeg]!;
  const restB = curve.restPoints[bestSeg + 1]!;
  const curA = curve.points[bestSeg]!;
  const curB = curve.points[bestSeg + 1]!;
  const restCenter = V().lerpVectors(restA, restB, bestT);
  const curCenter = V().lerpVectors(curA, curB, bestT);
  const radius = T.MathUtils.lerp(curve.radii[bestSeg]!, curve.radii[bestSeg + 1]!, bestT);
  const station = T.MathUtils.lerp(curve.stations[bestSeg]!, curve.stations[bestSeg + 1]!, bestT);

  const restTan = V().lerpVectors(curve.restTangents[bestSeg]!, curve.restTangents[bestSeg + 1]!, bestT).normalize();
  const curTan = V().lerpVectors(curve.tangents[bestSeg]!, curve.tangents[bestSeg + 1]!, bestT).normalize();
  const rotation = new T.Quaternion();
  if (restTan.lengthSq() > 0.5 && curTan.lengthSq() > 0.5) {
    const dot = clamp(restTan.dot(curTan), -1, 1);
    if (dot < 0.99999 && dot > -0.999) {
      rotation.setFromUnitVectors(restTan, curTan);
      // Damp extreme twist so organic torso stays smooth across sharp bends
      const id = new T.Quaternion();
      rotation.slerp(id, 0.28);
    }
  }

  // Radial offset perpendicular to the spine receives local girth scaling + global depth on X
  const rel = p.clone().sub(restCenter);
  const axialComp = rel.dot(restTan);
  const radial = rel.clone().addScaledVector(restTan, -axialComp);
  const scaledRadial = radial.clone().multiplyScalar(radius);
  scaledRadial.x *= params.depth;
  const transformedRel = scaledRadial
    .addScaledVector(restTan, axialComp * params.length)
    .applyQuaternion(rotation);

  const outPoint = curCenter.clone().add(transformedRel);
  const shift = outPoint.clone().sub(p);
  void an;
  return { point: outPoint, shift, radius, rotation, station };
}
