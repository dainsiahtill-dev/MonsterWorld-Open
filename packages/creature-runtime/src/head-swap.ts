import * as T from 'three';
import { FlatBVH } from '../../engine-math/src/FlatBVH';
import type { Packet } from './actors';
import { buildPartTemplate } from './free-mount';

export interface HeadOverrideSpec {
  sourceId: string;
  partCode: string;
  scale: number;
  morphGain: number;
}

export interface BodyOverrideSpec {
  sourceId: string;
  partCode: string;
}

const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
const clamp = T.MathUtils.clamp;

export function validateHeadOverride(h: HeadOverrideSpec | undefined): void {
  if (h === undefined) return;
  if (
    !h ||
    typeof h.sourceId !== 'string' ||
    !/^[CFN]\d{3}$/.test(h.sourceId) ||
    typeof h.partCode !== 'string' ||
    !/^H\d{2}$/.test(h.partCode) ||
    !Number.isFinite(h.scale) ||
    h.scale < 0.55 ||
    h.scale > 1.85 ||
    !Number.isFinite(h.morphGain) ||
    h.morphGain < -0.4 ||
    h.morphGain > 1.8
  ) {
    throw Error('头部替换参数无效');
  }
}

export function validateBodyOverride(b: BodyOverrideSpec | undefined): void {
  if (b === undefined) return;
  if (
    !b ||
    typeof b.sourceId !== 'string' ||
    !/^[CFN]\d{3}$/.test(b.sourceId) ||
    typeof b.partCode !== 'string' ||
    !/^B\d{2}$/.test(b.partCode)
  ) {
    throw Error('躯干原型参数无效');
  }
}

export interface HeadSwapResult {
  headSlot: number;
  headGeometry: T.BufferGeometry;
  /** Per-child-slot translation vector migrating eyes/mouth/horns/ears onto the new skull surface. */
  childShifts: Map<number, T.Vector3>;
}

/**
 * Swap a host creature's head (`H01`–`H19`) with any donor head while automatically
 * migrating ALL child facial organs (`M*` mouth, `V*` eyes, `K*` horns, `S*` ears/antennae,
 * `D*` crests) onto the replacement skull's BVH surface so nothing floats or buries inside!
 */
export function buildSwappedHead(
  host: Packet,
  override: HeadOverrideSpec,
  donor: Packet,
): HeadSwapResult {
  validateHeadOverride(override);
  const h = host.header;
  const headSlotIdx = h.nodes.findIndex((n) => n.part[0] === 'H');
  if (headSlotIdx < 0) throw Error('当前宿主没有可替换的头部节点');
  const headSlot = headSlotIdx + 1;
  const headNode = h.nodes[headSlotIdx]!;

  // Measure host head bounding box, center, and neck anchor
  const hostBox = new T.Box3();
  const p = V();
  let headCount = 0;
  for (let i = 0; i < host.slot.length; i++) {
    if (host.slot[i] !== headSlot) continue;
    p.fromArray(host.positions, 3 * i);
    hostBox.expandByPoint(p);
    headCount++;
  }
  const hostCenter = headCount ? hostBox.getCenter(V()) : V(headNode.matrix[3]!, headNode.matrix[7]!, headNode.matrix[11]!);
  const hostSize = headCount ? hostBox.getSize(V()).length() : Math.max(0.25, h.span * 0.35);

  // Extract replacement head MDP1 mesh with morphGain
  const tmpl = buildPartTemplate(donor, override.partCode, override.morphGain);
  const g = tmpl.geometry;
  g.computeBoundingBox();
  const srcBox = g.boundingBox!;
  const srcCenter = srcBox.getCenter(V());
  const srcSize = Math.max(0.05, srcBox.getSize(V()).length());
  const fit = clamp(hostSize / srcSize, 0.45, 2.2) * override.scale;

  const posAttr = g.attributes.position as T.BufferAttribute;
  for (let i = 0; i < posAttr.count; i++) {
    p.fromBufferAttribute(posAttr, i).sub(srcCenter).multiplyScalar(fit).add(hostCenter);
    posAttr.setXYZ(i, p.x, p.y, p.z);
  }
  posAttr.needsUpdate = true;

  // Bind 100% onto host's primary head bone so head turning, biting, roaring & neutral clips animate it cleanly
  const headBone = h.rigTags?.headBones[0] ?? h.mouthBone ?? h.rigTags?.spineBones.at(-1) ?? 0;
  const joint = new Uint8Array(posAttr.count * 4);
  const weight = new Float32Array(posAttr.count * 4);
  for (let i = 0; i < posAttr.count; i++) {
    joint[4 * i] = headBone;
    weight[4 * i] = 1;
  }
  g.setAttribute('mwJoint', new T.Uint8BufferAttribute(joint, 4));
  g.setAttribute('mwWeight', new T.BufferAttribute(weight, 4));

  // Migrate ALL descendant child organs attached to this head onto the new skull's surface!
  const newHeadBvh = FlatBVH.build(posAttr.array as Float32Array, new Uint32Array(g.index!.array));
  const headDescendantIds = new Set<string>([headNode.id]);
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const node of h.nodes) {
      if (node.parent && headDescendantIds.has(node.parent) && !headDescendantIds.has(node.id)) {
        headDescendantIds.add(node.id);
        expanded = true;
      }
    }
  }
  headDescendantIds.delete(headNode.id);

  const childShifts = new Map<number, T.Vector3>();
  for (let idx = 0; idx < h.nodes.length; idx++) {
    const node = h.nodes[idx]!;
    if (!headDescendantIds.has(node.id)) continue;
    const s = idx + 1;
    const origAnchor = V(node.matrix[3]!, node.matrix[7]!, node.matrix[11]!);
    const dir = origAnchor.clone().sub(hostCenter);
    const origDist = dir.length();
    if (origDist < 1e-4) {
      childShifts.set(s, V());
      continue;
    }
    dir.normalize();
    // Shoot an inward ray from outside the new head back toward hostCenter to find exact outer skull surface
    const rayStart = hostCenter.clone().addScaledVector(dir, hostSize * 1.4 + 0.5);
    const rayHit = newHeadBvh.intersectRay(new T.Ray(rayStart, dir.clone().negate()));
    if (rayHit) {
      // Keep eyes (V*) and mouth (M*) slightly proud of the new skull surface so they never bury inside wider/shorter heads
      const proud =
        node.part[0] === 'V' || node.part[0] === 'M'
          ? Math.min(0.022, hostSize * 0.032)
          : -Math.min(0.01, hostSize * 0.014);
      const targetAnchor = rayHit.point.clone().addScaledVector(dir, proud);
      childShifts.set(s, targetAnchor.sub(origAnchor));
    } else {
      const near = newHeadBvh.closestPointToPoint(origAnchor.x, origAnchor.y, origAnchor.z);
      childShifts.set(s, near ? near.point.clone().sub(origAnchor) : V());
    }
  }

  return { headSlot, headGeometry: g, childShifts };
}
