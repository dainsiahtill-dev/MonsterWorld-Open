// Anatomical host roles, embedding and bilateral mounting rules.
import { clamp } from '../../engine-math/src/Scalar';

export const MOUNT_CONTRACT_VERSION = 1;

export type MountHostZone = 'body_trunk' | 'head_unit' | 'limb_chain' | 'wing_hinge' | 'tail_chain';

export interface MountJointLimits {
  readonly swingLimitRad: number;
  readonly twistLimitRad: number;
  readonly compliance: number;
}

export interface UnifiedMountContractRecord {
  readonly id: string;
  readonly part: string;
  readonly master?: string;
  readonly parent: string | null;
  readonly peer?: string;
  readonly requires?: readonly string[];
  readonly contactPoint?: readonly [number, number, number];
  readonly surfaceNormal?: readonly [number, number, number];
  readonly embedDepthM?: number;
  readonly driverBone?: number;
  readonly boneIndices4?: readonly [number, number, number, number];
  readonly boneWeights4?: readonly [number, number, number, number];
  readonly pivotLocal?: readonly [number, number, number];
  readonly jointLimits?: MountJointLimits;
}

/**
 * Canonical rule determining whether an installed organ must rigidly follow its host skin basis
 * during neutral & procedural motion rather than solving as an independent limb/head/wing chain.
 *
 * Prevents dorsal plates (`A*`), tail bells (`S*` on trunk/tail), glands (`G*`), and non-head ornaments
 * from ever being misassigned to `headBones` by spatial proximity heuristics.
 */
export function followsHostMount(
  partCode: string,
  parentOrAncestors: string | readonly string[] | null | undefined,
): boolean {
  if (!parentOrAncestors || !partCode) return false;
  const onHead = Array.isArray(parentOrAncestors)
    ? parentOrAncestors.some((c) => Boolean(c && c[0] === 'H'))
    : parentOrAncestors[0] === 'H';
  if (Array.isArray(parentOrAncestors) && parentOrAncestors.length === 0) return false;
  const type = partCode[0];
  if (type === 'S') return partCode !== 'S13' && !onHead;
  if (type === 'V' || type === 'K') return !onHead;
  return type === 'A' || type === 'D' || type === 'G' || partCode === 'W12' || partCode === 'W15';
}

/**
 * Deterministically classifies a mount's anatomical zone from its explicit host parent chain (`mount -> ... -> body`),
 * eliminating bounding-box guessing.
 */
export function classifyMountHostZone(
  partCode: string,
  hostChainPartCodes: readonly string[],
  isPosteriorHead = false,
): MountHostZone {
  if (!partCode) return 'body_trunk';
  const headAncestor = hostChainPartCodes.some((code) => code.startsWith('H'));
  if (headAncestor) {
    return isPosteriorHead ? 'tail_chain' : 'head_unit';
  }
  const lead = partCode[0];
  if (lead === 'W' && partCode !== 'W12' && partCode !== 'W15') return 'wing_hinge';
  if (lead === 'T' || partCode === 'S13') return 'tail_chain';
  if (lead === 'L') return 'limb_chain';
  if (lead === 'H' || lead === 'M') return isPosteriorHead ? 'tail_chain' : 'head_unit';
  return 'body_trunk';
}

export function defaultMountJointLimits(zone: MountHostZone, rigidHostFollower: boolean): MountJointLimits {
  if (rigidHostFollower) {
    return { swingLimitRad: 0, twistLimitRad: 0, compliance: 0 };
  }
  switch (zone) {
    case 'head_unit':
      return { swingLimitRad: 0.68, twistLimitRad: 0.52, compliance: 0.15 };
    case 'wing_hinge':
      return { swingLimitRad: 1.25, twistLimitRad: 0.45, compliance: 0.32 };
    case 'tail_chain':
      return { swingLimitRad: 0.95, twistLimitRad: 0.55, compliance: 0.42 };
    case 'limb_chain':
      return { swingLimitRad: 1.15, twistLimitRad: 0.48, compliance: 0.18 };
    default:
      return { swingLimitRad: 0.35, twistLimitRad: 0.25, compliance: 0.08 };
  }
}

/**
 * Calibrates and clamps root embedding offset along the outward surface normal so parts sit flush
 * inside the host surface (`gap <= 0`, zero mid-air floating) without punching through the opposite wall.
 */
export function computeCalibratedEmbedDepth(opts: {
  readonly autoSeatOffsetM: number;
  readonly userDepthOffsetM?: number;
  readonly hostSpanM?: number;
  readonly partDepthExtentM?: number;
  readonly isLimbSocket?: boolean;
}): number {
  if (opts.isLimbSocket) return 0;
  const raw = (opts.userDepthOffsetM ?? 0) + opts.autoSeatOffsetM;
  const span = Math.max(0.25, opts.hostSpanM ?? 1.6);
  const partExtent = Math.max(0.04, opts.partDepthExtentM ?? 0.22);
  // Never float farther out than 45% of the part's own root depth, and never sink deeper than 22% of host span
  const minSink = -Math.min(0.32 * span, Math.max(0.12, partExtent * 1.15));
  const maxOut = Math.min(0.18 * span, Math.max(0.08, partExtent * 0.65));
  return clamp(raw, minSink, maxOut);
}

/** Canonical X-axis bilateral mirror reflection with unit-normal normalization. */
export function mirrorMountPositionAndNormal(
  pos: readonly [number, number, number],
  normal: readonly [number, number, number],
): { pos: [number, number, number]; normal: [number, number, number] } {
  const nx = -normal[0];
  const ny = normal[1];
  const nz = normal[2];
  const len = Math.hypot(nx, ny, nz) || 1;
  return {
    pos: [-pos[0], pos[1], pos[2]],
    normal: [nx / len, ny / len, nz / len],
  };
}

export interface ValidatedMountGraph {
  readonly topologicalOrder: string[];
  readonly depthById: Map<string, number>;
  readonly hostChainById: Map<string, string[]>;
}

/**
 * Validates the complete creature mount graph:
 *   1. Unique IDs, non-empty bounded node count (`1..255`), root `nodes[0].id === bodyId` with `parent === null`
 *   2. Acyclic host `parent` chain terminating at `bodyId` for every mount
 *   3. Bidirectional `peer` mirror symmetry (`A.peer === B <=> B.peer === A`, `A !== B`)
 *   4. Acyclic combined `parent + requires` support dependency DAG + topological evaluation order
 *   5. Optional normal finiteness and normalized 4-bone weight sum check
 */
export function validateMountGraph(
  bodyId: string,
  nodes: readonly UnifiedMountContractRecord[],
  opts?: { readonly requireSamePartOnPeer?: boolean; readonly errorPrefix?: string },
): ValidatedMountGraph {
  const prefix = opts?.errorPrefix ?? 'Invalid creature mount contract: ';
  function fail(msg: string): never {
    throw new Error(prefix + msg);
  }

  if (!Array.isArray(nodes) || nodes.length === 0 || nodes.length >= 256) {
    fail('mount count');
  }
  if (!bodyId || nodes[0]!.id !== bodyId || nodes[0]!.parent !== null) {
    fail('root body');
  }

  const byId = new Map<string, UnifiedMountContractRecord>();
  for (const m of nodes) {
    if (!m.id || !m.part || byId.has(m.id)) {
      fail(`duplicate or empty mount ${m?.id ?? ''}`);
    }
    byId.set(m.id, m);
  }

  const depthById = new Map<string, number>();
  const hostChainById = new Map<string, string[]>();

  for (const m of nodes) {
    if (m.peer !== undefined) {
      const peerNode = byId.get(m.peer);
      if (m.peer === m.id || !peerNode || peerNode.peer !== m.id) {
        fail(`asymmetric peer ${m.id}`);
      }
      if (opts?.requireSamePartOnPeer && peerNode.part !== m.part) {
        fail(`mismatched peer part ${m.id}`);
      }
    }

    for (const reqId of m.requires ?? []) {
      if (!byId.has(reqId) || reqId === m.id) {
        fail(`missing support dependency ${m.id} -> ${reqId}`);
      }
    }

    // Walk host chain to root body
    const chain: string[] = [m.part];
    let cur: UnifiedMountContractRecord = m;
    let steps = 0;
    while (cur.parent !== null) {
      const parent = byId.get(cur.parent);
      if (!parent || ++steps >= nodes.length) {
        fail(`cyclic or broken host chain at ${m.id}`);
      }
      chain.push(parent.part);
      cur = parent;
    }
    if (cur.id !== bodyId) {
      fail(`detached mount root ${m.id}`);
    }
    depthById.set(m.id, steps);
    hostChainById.set(m.id, chain);

    if (m.surfaceNormal) {
      const [nx, ny, nz] = m.surfaceNormal;
      const nLen = Math.hypot(nx, ny, nz);
      if (!Number.isFinite(nLen) || nLen < 1e-4) {
        fail(`degenerate surface normal at ${m.id}`);
      }
    }
    if (m.contactPoint && !m.contactPoint.every(Number.isFinite)) {
      fail(`non-finite contact point at ${m.id}`);
    }
    if (m.boneWeights4) {
      const sum = m.boneWeights4[0] + m.boneWeights4[1] + m.boneWeights4[2] + m.boneWeights4[3];
      if (!Number.isFinite(sum) || (Math.abs(sum - 255) > 1e-3 && Math.abs(sum - 1) > 1e-3)) {
        fail(`unnormalized bone weights at ${m.id}`);
      }
    }
  }

  // Topological sort over combined `parent` + `requires` edges (Kahn / DFS color)
  const visitState = new Map<string, 0 | 1 | 2>();
  const topologicalOrder: string[] = [];
  const visit = (id: string): void => {
    const st = visitState.get(id) ?? 0;
    if (st === 2) return;
    if (st === 1) fail(`support cycle involving ${id}`);
    visitState.set(id, 1);
    const node = byId.get(id)!;
    if (node.parent !== null) visit(node.parent);
    for (const reqId of node.requires ?? []) visit(reqId);
    visitState.set(id, 2);
    topologicalOrder.push(id);
  };
  for (const m of nodes) visit(m.id);

  return { topologicalOrder, depthById, hostChainById };
}
