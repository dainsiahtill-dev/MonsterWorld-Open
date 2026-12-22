// UTF-8. Strongly-Typed Creature Rig Topology Analyzer for Unified Neutral Motion
// (`ik/NeutralRigAnalyzer.ts`).
//
// ZERO `cc` / `three` / DOM imports and ZERO `@ts-nocheck`.

import {
  clamp,
  pointToSegmentProj,
  type NeutralMountFollowerLink,
  type Vec3Tuple,
} from './NeutralQuatMath';
import type { ProceduralRigTags } from './NeutralTypes';

export interface NeutralRigInputHeader {
  readonly id: string;
  readonly boneCount: number;
  readonly span?: number;
  readonly height?: number;
  readonly minPos?: readonly number[];
  readonly maxPos?: readonly number[];
  readonly mouthRest?: readonly number[];
  readonly mouthBone?: number;
  readonly rigTags?: ProceduralRigTags & {
    readonly neutralMounts?: readonly NeutralMountFollowerLink[];
  };
}

export interface AnalyzedShaftBone {
  readonly bone: number;
  readonly u: number;
}

export interface AnalyzedFootCluster {
  readonly id: number;
  readonly side: 1 | -1;
  readonly bones: number[];
  readonly chain: readonly number[] | null;
  readonly pos: Vec3Tuple;
  hipSpineIdx: number;
  hipPos: Vec3Tuple;
  legLength: number;
  isSplayed: boolean;
  isFrontPair: boolean;
  readonly shaftBones: AnalyzedShaftBone[];
}

export interface AnalyzedTailNode {
  readonly bone: number;
  readonly dist: number;
  u: number;
}

export interface AnalyzedWingNode {
  readonly bone: number;
  readonly spineIdx: number;
  readonly anchor?: readonly number[];
  readonly side: 1 | -1;
  readonly latDist: number;
  u: number;
}

export interface AnalyzedTorsoAccessory {
  readonly bone: number;
  readonly spineIdx: number;
  readonly isFrontArm: boolean;
  readonly side: 1 | -1;
}

export interface AnalyzedCreatureRig {
  readonly id: string;
  readonly boneCount: number;
  readonly span: number;
  readonly height: number;
  readonly spanZ: number;
  readonly elongation: number;
  readonly spineSlopeRatio: number;
  readonly bodyScale: number;
  readonly hipHeight: number;
  readonly pivots: readonly Vec3Tuple[];
  readonly archetype: string;
  readonly archetypeZh: string;
  readonly spineBones: readonly number[];
  readonly spineS: readonly number[];
  readonly pelvisSpineIdx: number;
  readonly headAnchorSpineIdx: number;
  readonly headHingePivot: Vec3Tuple;
  readonly headBones: readonly number[];
  readonly rearHeadBones: readonly number[];
  readonly rearHeadHingePivot: Vec3Tuple;
  readonly earBones: readonly number[];
  readonly mouthBone: number;
  readonly mouthRest: readonly number[];
  readonly footClusters: readonly AnalyzedFootCluster[];
  readonly tailChain: readonly AnalyzedTailNode[];
  readonly wingChain: readonly AnalyzedWingNode[];
  readonly neutralMounts: readonly NeutralMountFollowerLink[];
  readonly torsoAccessories: readonly AnalyzedTorsoAccessory[];
  readonly capabilities: {
    readonly spine: boolean;
    readonly head: boolean;
    readonly feet: number;
    readonly frontPaws: boolean;
    readonly wings: boolean;
    readonly tail: boolean;
    readonly ears: boolean;
  };
}

export function analyzeCreatureRig(
  header: NeutralRigInputHeader,
  bonePivots: ArrayLike<number>,
): AnalyzedCreatureRig {
  const bc = header.boneCount;
  const rt = header.rigTags;
  const pivots: Vec3Tuple[] = [];
  for (let b = 0; b < bc; b++) {
    pivots.push([bonePivots[b * 3] || 0, bonePivots[b * 3 + 1] || 0, bonePivots[b * 3 + 2] || 0]);
  }

  const rawSpine = rt?.spineBones && rt.spineBones.length > 0 ? rt.spineBones : [0];
  const rawSpineFiltered = rawSpine.filter((b) => b >= 0 && b < bc);
  if (rawSpineFiltered.length === 0) rawSpineFiltered.push(0);
  const spineBones = [...rawSpineFiltered];
  if (spineBones.length >= 2) {
    const pFirst = pivots[spineBones[0]!]!;
    const pLast = pivots[spineBones[spineBones.length - 1]!]!;
    const dz = pLast[2] - pFirst[2];
    const dy = pLast[1] - pFirst[1];
    const firstValidHead = (rt?.headBones ?? []).find(
      (b) => b >= 0 && b < bc && Math.hypot(pivots[b]![0], pivots[b]![1], pivots[b]![2]) >= 1e-4,
    );
    const refHead =
      header.mouthRest && header.mouthRest.length >= 3
        ? header.mouthRest
        : firstValidHead !== undefined
          ? pivots[firstValidHead]!
          : null;
    const dFirst = refHead
      ? Math.hypot(refHead[0]! - pFirst[0], refHead[1]! - pFirst[1], refHead[2]! - pFirst[2])
      : Infinity;
    const dLast = refHead
      ? Math.hypot(refHead[0]! - pLast[0], refHead[1]! - pLast[1], refHead[2]! - pLast[2])
      : Infinity;
    if (dz < -0.05 && Math.abs(dz) > Math.abs(dy) * 0.5 && (refHead ? dFirst < dLast : true)) {
      spineBones.reverse();
    }
  }
  const spineSet = new Set(spineBones);
  const spineBoneToIdx = new Map<number, number>();
  for (let i = 0; i < spineBones.length; i++) spineBoneToIdx.set(spineBones[i]!, i);

  const spineArc: number[] = [0];
  let totalSpineLen = 0;
  for (let i = 1; i < spineBones.length; i++) {
    const a = pivots[spineBones[i - 1]!]!;
    const b = pivots[spineBones[i]!]!;
    totalSpineLen += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    spineArc.push(totalSpineLen);
  }
  const spineS = spineArc.map((l) => (totalSpineLen > 1e-4 ? l / totalSpineLen : 0));

  const nearestSpineIdx = (p: readonly number[]): number => {
    let bestI = 0;
    let bestD = Infinity;
    for (let i = 0; i < spineBones.length; i++) {
      const sp = pivots[spineBones[i]!]!;
      const d = Math.hypot(p[0]! - sp[0], p[1]! - sp[1], p[2]! - sp[2]);
      if (d < bestD) {
        bestD = d;
        bestI = i;
      }
    }
    return bestI;
  };

  const headSet = new Set((rt?.headBones ?? []).filter((b) => b >= 0 && b < bc));
  const mouthBone = header.mouthBone ?? -1;
  if (mouthBone >= 0 && mouthBone < bc) headSet.add(mouthBone);

  const tailBonesRaw: number[] = [];
  const wingBonesRaw: number[] = [];
  const earBonesRaw: number[] = [];
  const secondarySet = new Set<number>();
  for (const s of rt?.secondaryBones ?? []) {
    if (s.bone < 0 || s.bone >= bc) continue;
    secondarySet.add(s.bone);
    if (s.kind === 'tail') tailBonesRaw.push(s.bone);
    else if (s.kind === 'wing') wingBonesRaw.push(s.bone);
    else if (s.kind === 'ear') {
      earBonesRaw.push(s.bone);
      headSet.add(s.bone);
    }
  }

  type RawFootTag = { readonly bone: number; readonly side: number; readonly chain?: readonly number[] };
  const rawFeet = ((rt?.footBones ?? []) as readonly RawFootTag[]).filter(
    (f) => f.bone >= 0 && f.bone < bc,
  );
  const footSet = new Set(rawFeet.map((f) => f.bone));
  const span = Math.max(0.5, header.span || 2.0);
  const height = Math.max(0.3, header.height || 1.0);
  const clusterRadius = Math.max(0.22, span * 0.14);

  const footClusters: AnalyzedFootCluster[] = [];
  const hasChains =
    rawFeet.length > 0 &&
    rawFeet.every(
      (f) =>
        Array.isArray(f.chain) &&
        f.chain.length > 0 &&
        f.chain.every((b) => Number.isInteger(b) && b >= 0 && b < bc),
    );

  for (const rf of rawFeet) {
    const fp = pivots[rf.bone]!;
    let hit: AnalyzedFootCluster | null = null;
    for (const c of footClusters) {
      const matched = hasChains
        ? c.chain![c.chain!.length - 1] === rf.chain![rf.chain!.length - 1]
        : c.side === (rf.side >= 0 ? 1 : -1) &&
          Math.hypot(fp[0] - c.pos[0], fp[2] - c.pos[2]) < clusterRadius;
      if (matched) {
        hit = c;
        break;
      }
    }
    if (hit) {
      hit.bones.push(rf.bone);
      const n = hit.bones.length;
      hit.pos[0] = (hit.pos[0] * (n - 1) + fp[0]) / n;
      hit.pos[1] = Math.min(hit.pos[1], fp[1]);
      hit.pos[2] = (hit.pos[2] * (n - 1) + fp[2]) / n;
    } else {
      footClusters.push({
        id: footClusters.length,
        side: rf.side >= 0 ? 1 : -1,
        bones: [rf.bone],
        chain: hasChains ? rf.chain! : null,
        pos: [fp[0], fp[1], fp[2]],
        hipSpineIdx: 0,
        hipPos: [0, 0, 0],
        legLength: 0.5,
        isSplayed: false,
        isFrontPair: false,
        shaftBones: [],
      });
    }
  }

  for (const fc of footClusters) {
    let bestI = 0;
    let bestScore = Infinity;
    for (let i = 0; i < spineBones.length; i++) {
      const sp = pivots[spineBones[i]!]!;
      const dz = Math.abs(sp[2] - fc.pos[2]);
      const dy = Math.max(0, fc.pos[1] - sp[1]);
      const sc = dz + dy * 1.5;
      if (sc < bestScore) {
        bestScore = sc;
        bestI = i;
      }
    }
    fc.hipSpineIdx = bestI;
    const sp = pivots[spineBones[bestI]!]!;
    const hipX = sp[0] + (fc.pos[0] - sp[0]) * 0.45;
    const hipY = sp[1];
    const hipZ = sp[2] + (fc.pos[2] - sp[2]) * 0.25;
    fc.hipPos = [hipX, hipY, hipZ];
    fc.legLength = Math.max(0.15, Math.hypot(fc.pos[0] - hipX, fc.pos[1] - hipY, fc.pos[2] - hipZ));
    fc.isSplayed = Math.abs(fc.pos[0] - hipX) > Math.abs(hipY - fc.pos[1]) * 1.15;
  }

  if (footClusters.length >= 4) {
    const lefts = footClusters.filter((f) => f.side > 0).sort((a, b) => b.pos[2] - a.pos[2]);
    const rights = footClusters.filter((f) => f.side < 0).sort((a, b) => b.pos[2] - a.pos[2]);
    if (lefts.length > 0) lefts[0]!.isFrontPair = true;
    if (rights.length > 0) rights[0]!.isFrontPair = true;
  }

  const neutralMounts: readonly NeutralMountFollowerLink[] = rt?.neutralMounts ?? [];
  const driven = new Set(neutralMounts.flatMap((m) => m.bones));
  const torsoAccessories: AnalyzedTorsoAccessory[] = [];
  const owner = new Map<number, AnalyzedFootCluster>();
  if (hasChains) {
    for (const fc of footClusters) {
      for (const b of fc.chain!) owner.set(b, fc);
    }
  }

  for (let b = 0; b < bc; b++) {
    if (spineSet.has(b) || headSet.has(b) || footSet.has(b) || secondarySet.has(b) || driven.has(b))
      continue;
    const p = pivots[b]!;
    let bestFoot: AnalyzedFootCluster | null = null;
    let bestDist = Infinity;
    let bestT = 0;
    for (const fc of footClusters) {
      const sideMatch = Math.abs(p[0]) < 0.06 || Math.sign(p[0]) === fc.side;
      if (hasChains ? owner.get(b) !== fc : !sideMatch) continue;
      const proj = pointToSegmentProj(
        p[0],
        p[1],
        p[2],
        fc.hipPos[0],
        fc.hipPos[1],
        fc.hipPos[2],
        fc.pos[0],
        fc.pos[1],
        fc.pos[2],
      );
      const maxTube = Math.max(0.24, fc.legLength * 0.48);
      if (hasChains || (proj.dist < maxTube && proj.t >= 0.02 && proj.t <= 1.02 && proj.dist < bestDist)) {
        bestDist = proj.dist;
        bestFoot = fc;
        bestT = proj.t;
      }
    }
    if (bestFoot) {
      bestFoot.shaftBones.push({ bone: b, u: clamp(bestT, 0.05, 0.98) });
    } else {
      const si = nearestSpineIdx(p);
      const isFrontArm =
        spineS[si]! >= 0.55 &&
        Math.abs(p[0]) > span * 0.14 &&
        p[1] < pivots[spineBones[si]!]![1] + height * 0.15;
      torsoAccessories.push({
        bone: b,
        spineIdx: si,
        isFrontArm,
        side: p[0] >= 0 ? 1 : -1,
      });
    }
  }
  for (const fc of footClusters) {
    fc.shaftBones.sort((a, b) => a.u - b.u);
  }

  const tailBase = pivots[spineBones[0]!]!;
  const tailChain: AnalyzedTailNode[] = tailBonesRaw
    .map((b) => ({
      bone: b,
      dist: Math.hypot(
        pivots[b]![0] - tailBase[0],
        pivots[b]![1] - tailBase[1],
        pivots[b]![2] - tailBase[2],
      ),
      u: 0,
    }))
    .sort((a, b) => a.dist - b.dist);
  const maxTailD = tailChain.length > 0 ? Math.max(0.15, tailChain[tailChain.length - 1]!.dist) : 1;
  for (const t of tailChain) t.u = clamp(t.dist / maxTailD, 0.12, 1);

  type WingSocketLike = {
    readonly bones: readonly number[];
    readonly spineIdx?: number;
    readonly pivot?: readonly number[];
  };
  const seats = new Map<number, WingSocketLike>();
  for (const socket of (rt?.wingSockets ?? []) as readonly WingSocketLike[]) {
    for (const bone of socket.bones) seats.set(bone, socket);
  }
  const wingChain: AnalyzedWingNode[] = wingBonesRaw.map((b) => {
    const p = pivots[b]!;
    const socket = seats.get(b);
    const anchor = socket?.pivot;
    const rawSi = socket?.spineIdx;
    const mappedSi =
      rawSi !== undefined && rawSi >= 0 && rawSi < rawSpineFiltered.length
        ? spineBoneToIdx.get(rawSpineFiltered[rawSi]!)
        : undefined;
    const si = mappedSi ?? nearestSpineIdx(anchor ?? p);
    const sideCoord = (anchor ?? p)[0]!;
    return {
      bone: b,
      spineIdx: si,
      anchor,
      side: sideCoord >= 0 ? 1 : -1,
      latDist: Math.abs(p[0] - pivots[spineBones[si]!]![0]),
      u: 0,
    };
  });
  const maxWingLat = wingChain.reduce((m, w) => Math.max(m, w.latDist), 0.15);
  for (const w of wingChain) w.u = clamp(w.latDist / maxWingLat, 0.15, 1);

  let pelvisSpineIdx = Math.floor(spineBones.length * 0.3);
  if (footClusters.length > 0) {
    const meanIdx = footClusters.reduce((s, f) => s + f.hipSpineIdx, 0) / footClusters.length;
    pelvisSpineIdx = clamp(Math.round(meanIdx), 0, spineBones.length - 1);
  }
  const hipHeight =
    footClusters.length > 0
      ? Math.max(
          0.25,
          footClusters.reduce((s, f) => s + Math.max(0.15, f.hipPos[1] - f.pos[1]), 0) /
            footClusters.length,
        )
      : Math.max(0.3, pivots[spineBones[pelvisSpineIdx]!]![1]);

  const hasWings = wingChain.length > 0;
  const hasTail = tailChain.length > 0;
  const hasEars = earBonesRaw.length > 0;
  const hasFreeArms = torsoAccessories.some((a) => a.isFrontArm);
  const nFeet = footClusters.length;

  let archetype = 'serpentine_aquatic';
  let archetypeZh = '无足游动/匍匐型';
  if (hasWings && nFeet === 0) {
    archetype = 'flying_legless';
    archetypeZh = '悬飞无足型';
  } else if (hasWings && nFeet === 2) {
    archetype = 'avian_winged';
    archetypeZh = '双足飞禽型';
  } else if (hasWings && nFeet >= 4) {
    archetype = 'winged_quadruped';
    archetypeZh = '有翼多足型';
  } else if (nFeet === 2) {
    archetype = 'biped';
    archetypeZh = '双足直立型';
  } else if (nFeet === 4) {
    archetype = 'quadruped';
    archetypeZh = '四足走兽型';
  } else if (nFeet >= 6) {
    archetype = 'multi_leg';
    archetypeZh = '多足节肢/柱足型';
  } else if (nFeet > 0) {
    archetype = 'legged_special';
    archetypeZh = '特殊足数型';
  }

  const spineZMin = Math.min(...spineBones.map((b) => pivots[b]![2]));
  const spineZMax = Math.max(...spineBones.map((b) => pivots[b]![2]));
  const spineYMin = Math.min(...spineBones.map((b) => pivots[b]![1]));
  const spineYMax = Math.max(...spineBones.map((b) => pivots[b]![1]));
  const spanZ = Math.max(
    spineZMax - spineZMin,
    (header.maxPos?.[2] ?? 1) - (header.minPos?.[2] ?? -1) - 0.9,
  );
  const elongation = spanZ / Math.max(0.35, height);
  const spineSlopeRatio = (spineYMax - spineYMin) / Math.max(0.25, spineZMax - spineZMin);
  const bodyScale = clamp(Math.min(height, span * 0.62) * 0.55, 0.3, 1.35);

  const allHeadBones = Array.from(headSet);
  const spineCount = spineBones.length;
  const spStartP = pivots[spineBones[0]!]!;
  const spEndP = pivots[spineBones[spineCount - 1]!]!;
  const spMidZ = (spStartP[2] + spEndP[2]) * 0.5;
  const spSpanZ = Math.abs(spEndP[2] - spStartP[2]);
  const hasAnteriorHead = allHeadBones.some((b) => {
    const p = pivots[b]!;
    if (Math.hypot(p[0], p[1], p[2]) < 1e-4) return false;
    const si = nearestSpineIdx(p);
    return si >= spineCount - 2 || (spSpanZ > 0.15 && p[2] > spMidZ + spSpanZ * 0.15);
  });

  const primaryHeadBones: number[] = [];
  const rearHeadBones: number[] = [];
  for (const b of allHeadBones) {
    const p = pivots[b]!;
    const nonEmpty = Math.hypot(p[0], p[1], p[2]) >= 1e-4;
    if (
      nonEmpty &&
      hasAnteriorHead &&
      spSpanZ > 0.25 &&
      nearestSpineIdx(p) <= 1 &&
      p[2] < spMidZ - spSpanZ * 0.25 &&
      Math.hypot(p[0] - spStartP[0], p[1] - spStartP[1], p[2] - spStartP[2]) <
        Math.hypot(p[0] - spEndP[0], p[1] - spEndP[1], p[2] - spEndP[2]) * 0.65
    ) {
      rearHeadBones.push(b);
    } else {
      primaryHeadBones.push(b);
    }
  }

  let headAnchorSpineIdx = spineCount - 1;
  let headRootPivot: Vec3Tuple = [spEndP[0], spEndP[1], spEndP[2]];
  let bestHeadDist = Infinity;
  for (const b of primaryHeadBones) {
    const p = pivots[b]!;
    if (Math.hypot(p[0], p[1], p[2]) < 1e-4) continue;
    const si = nearestSpineIdx(p);
    const sp = pivots[spineBones[si]!]!;
    const d = Math.hypot(p[0] - sp[0], p[1] - sp[1], p[2] - sp[2]);
    if (d < bestHeadDist) {
      bestHeadDist = d;
      headAnchorSpineIdx = si;
      headRootPivot = p;
    }
  }
  const headAnchorP = pivots[spineBones[headAnchorSpineIdx]!]!;
  const headHingePivot: Vec3Tuple = [
    headAnchorP[0] + (headRootPivot[0] - headAnchorP[0]) * 0.5,
    headAnchorP[1] + (headRootPivot[1] - headAnchorP[1]) * 0.5,
    headAnchorP[2] + (headRootPivot[2] - headAnchorP[2]) * 0.5,
  ];

  let rearRootPivot: Vec3Tuple = [spStartP[0], spStartP[1], spStartP[2]];
  let bestRearDist = Infinity;
  for (const b of rearHeadBones) {
    const p = pivots[b]!;
    const d = Math.hypot(p[0] - spStartP[0], p[1] - spStartP[1], p[2] - spStartP[2]);
    if (d < bestRearDist) {
      bestRearDist = d;
      rearRootPivot = p;
    }
  }
  const rearHeadHingePivot: Vec3Tuple = [
    spStartP[0] + (rearRootPivot[0] - spStartP[0]) * 0.5,
    spStartP[1] + (rearRootPivot[1] - spStartP[1]) * 0.5,
    spStartP[2] + (rearRootPivot[2] - spStartP[2]) * 0.5,
  ];

  return {
    id: header.id,
    boneCount: bc,
    span,
    height,
    spanZ,
    elongation,
    spineSlopeRatio,
    bodyScale,
    hipHeight,
    pivots,
    archetype,
    archetypeZh,
    spineBones,
    spineS,
    pelvisSpineIdx,
    headAnchorSpineIdx,
    headHingePivot,
    headBones: primaryHeadBones,
    rearHeadBones,
    rearHeadHingePivot,
    earBones: earBonesRaw,
    mouthBone,
    mouthRest: header.mouthRest ?? pivots[spineBones[headAnchorSpineIdx]!]!,
    footClusters,
    tailChain,
    wingChain,
    neutralMounts,
    torsoAccessories,
    capabilities: {
      spine: spineBones.length > 0,
      head: headSet.size > 0,
      feet: nFeet,
      frontPaws: nFeet >= 4 || hasFreeArms,
      wings: hasWings,
      tail: hasTail,
      ears: hasEars,
    },
  };
}
