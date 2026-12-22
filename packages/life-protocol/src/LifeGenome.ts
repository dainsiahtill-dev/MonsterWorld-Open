// UTF-8. 100% Clean-Room Procedural Life Engine unified creature protocol (`LifeGenomeV1`),
// validator, sanitizer, and Mendelian diploid crossbreeding operator.

import { srgbBytesToHex, srgbHexToBytes } from '@monster-world/engine-math/ColorMath';
import { mulberry32 } from '@monster-world/engine-math/Noise';

export type LifeNodeKind = 'spine' | 'neck' | 'tail' | 'limb' | 'wing' | 'branch';
export type LifeSymmetryMode = 'center' | 'bilateral' | 'left' | 'right';
export type LifeScarStyle = 'blade' | 'claw' | 'lightning' | 'frost' | 'scorch' | 'stump';

export interface LifeSkeletonNodeV1 {
  readonly id: string;
  readonly parentId: string | null;
  readonly kind: LifeNodeKind;
  readonly symmetry: LifeSymmetryMode;
  readonly position: readonly [number, number, number]; // Z-up meters
  readonly radius: number;
  readonly shapeExponent?: number; // 2=organic ellipsoid, >4=hard carapace
  readonly jointLimitDeg?: readonly [number, number];
}

export interface LifeOrganMountV1 {
  readonly organId: string; // Clean-Room ID e.g. "mw:horn/curved_v1", "mw:eye/glossy_v1", "mw:crest/fin_v1"
  readonly anchorNodeId: string;
  readonly localOffset: readonly [number, number, number];
  readonly rotationQuat: readonly [number, number, number, number];
  readonly scale: number;
  readonly mirror: boolean;
}

export interface LifeIntegumentV1 {
  readonly baseHex: string;
  readonly accentHex: string;
  readonly bellyHex: string;
  readonly roughness: number;
  readonly iridescence: number;
  readonly turing?: {
    readonly feed: number;
    readonly kill: number;
    readonly anisotropy: number;
  };
  readonly fur?: {
    readonly style: string;
    readonly lengthM: number;
    readonly density: number;
  };
}

export interface LifeScarRecordV1 {
  readonly style: LifeScarStyle;
  readonly anchorNodeId: string;
  readonly localPos: readonly [number, number, number];
  readonly localDir: readonly [number, number, number];
  readonly lengthM: number;
  readonly ageSec: number;
}

export interface LifeHistoryV1 {
  readonly age01: number;
  readonly scars: readonly LifeScarRecordV1[];
  readonly severedLimbIds?: readonly string[];
}

export interface LifeGenomeV1 {
  readonly schema: 'monster-world.life-genome/v1';
  readonly id: string;
  readonly name: string;
  readonly creatorName: string;
  readonly seed: number;
  readonly generation: number;
  readonly lineageIds: readonly string[];
  readonly skeleton: {
    readonly nodes: readonly LifeSkeletonNodeV1[];
  };
  readonly organs: readonly LifeOrganMountV1[];
  readonly integument: LifeIntegumentV1;
  readonly lifeHistory: LifeHistoryV1;
  readonly extensions?: {
    readonly companionMemory?: {
      readonly traits: readonly string[];
      readonly bondLevel: number;
    };
  };
}

const VALID_KINDS = new Set<LifeNodeKind>(['spine', 'neck', 'tail', 'limb', 'wing', 'branch']);
const VALID_SYMMETRY = new Set<LifeSymmetryMode>(['center', 'bilateral', 'left', 'right']);
const VALID_SCARS = new Set<LifeScarStyle>(['blade', 'claw', 'lightning', 'frost', 'scorch', 'stump']);
const HEX_RE = /^#[0-9a-fA-F]{6}$/;

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

function sanitizeHex(hex: unknown, fallback: string): string {
  if (typeof hex === 'string' && HEX_RE.test(hex.trim())) return hex.trim().toLowerCase();
  return fallback;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

export type LifeStageId = 'hatchling' | 'juvenile' | 'adult' | 'elder';

export interface LifeAllometryProfile {
  readonly age01: number;
  readonly stage: LifeStageId;
  readonly stageLabel: string;
  readonly bodyScale: number;
  readonly headToBodyRatio: number;
  readonly eyeRatio: number;
  readonly legLengthRatio: number;
  readonly hornCrestRatio: number;
  readonly wingSpanRatio: number;
}

/**
 * Pure Gompertz sigmoidal growth + Huxley allometric power law ($y = a x^b$) curve.
 * Hatchlings (`age01 < 0.25`) exhibit large head-to-body ratio & expressive big eyes,
 * transitioning smoothly to adult/elder proportions without uniform scaling.
 */
export function evaluateLifeAllometry(age01Raw: number): LifeAllometryProfile {
  const age01 = clamp(age01Raw, 0, 1);
  // Gompertz S-curve normalized on [0, 1]
  const g0 = Math.exp(-3.2);
  const g1 = Math.exp(-3.2 * Math.exp(-4.2));
  const g = Math.exp(-3.2 * Math.exp(-4.2 * age01));
  const u = clamp((g - g0) / Math.max(1e-6, g1 - g0), 0, 1);

  const stage: LifeStageId = age01 < 0.22 ? 'hatchling' : age01 < 0.55 ? 'juvenile' : age01 < 0.85 ? 'adult' : 'elder';
  const stageLabel = stage === 'hatchling' ? '幼崽' : stage === 'juvenile' ? '亚成' : stage === 'adult' ? '成体' : '古兽';

  return {
    age01,
    stage,
    stageLabel,
    bodyScale: round3(0.52 + 0.60 * u),
    headToBodyRatio: round3(1.36 - 0.40 * Math.pow(u, 0.82)),
    eyeRatio: round3(1.34 - 0.34 * Math.pow(u, 0.78)),
    legLengthRatio: round3(0.76 + 0.30 * Math.pow(u, 1.1)),
    hornCrestRatio: round3(0.18 + 0.96 * Math.pow(u, 1.35)),
    wingSpanRatio: round3(0.32 + 0.74 * Math.pow(u, 1.2)),
  };
}

export function sanitizeLifeGenome(input: Partial<LifeGenomeV1> & Record<string, unknown>): LifeGenomeV1 {
  const seed = Number.isFinite(Number(input.seed)) ? (Math.abs(Math.trunc(Number(input.seed))) || 1) >>> 0 : 20261204;
  const generation = Math.max(1, Math.min(999, Math.trunc(Number(input.generation ?? 1)) || 1));
  const id = typeof input.id === 'string' && input.id.trim() ? input.id.trim().slice(0, 48) : `life_${seed.toString(36)}`;
  const name = typeof input.name === 'string' && input.name.trim() ? input.name.trim().slice(0, 32) : '星野小兽';
  const creatorName =
    typeof input.creatorName === 'string' && input.creatorName.trim()
      ? input.creatorName.trim().slice(0, 24)
      : '小小造物师';

  const rawNodes = Array.isArray(input.skeleton?.nodes) ? input.skeleton.nodes : [];
  const seenIds = new Set<string>();
  const nodes: LifeSkeletonNodeV1[] = [];

  for (let i = 0; i < Math.min(48, rawNodes.length); i++) {
    const n = rawNodes[i] as Partial<LifeSkeletonNodeV1> | undefined;
    if (!n || typeof n !== 'object') continue;
    const nodeId = typeof n.id === 'string' && n.id.trim() ? n.id.trim().slice(0, 24) : `n${i}`;
    if (seenIds.has(nodeId)) continue;
    seenIds.add(nodeId);
    const parentId =
      typeof n.parentId === 'string' && seenIds.has(n.parentId) ? n.parentId : nodes.length === 0 ? null : nodes[0]!.id;
    const kind: LifeNodeKind = VALID_KINDS.has(n.kind as LifeNodeKind) ? (n.kind as LifeNodeKind) : 'spine';
    const symmetry: LifeSymmetryMode = VALID_SYMMETRY.has(n.symmetry as LifeSymmetryMode)
      ? (n.symmetry as LifeSymmetryMode)
      : 'center';
    const p = Array.isArray(n.position) && n.position.length >= 3 ? n.position : [0, 0, 0.5];
    nodes.push({
      id: nodeId,
      parentId,
      kind,
      symmetry,
      position: [round3(clamp(Number(p[0]), -4, 4)), round3(clamp(Number(p[1]), -4, 4)), round3(clamp(Number(p[2]), -1, 5))],
      radius: round3(clamp(Number(n.radius ?? 0.2), 0.04, 1.2)),
      shapeExponent: n.shapeExponent !== undefined ? round3(clamp(Number(n.shapeExponent), 1.5, 8)) : undefined,
      jointLimitDeg:
        Array.isArray(n.jointLimitDeg) && n.jointLimitDeg.length >= 2
          ? [clamp(Number(n.jointLimitDeg[0]), -180, 180), clamp(Number(n.jointLimitDeg[1]), -180, 180)]
          : undefined,
    });
  }

  if (nodes.length < 2) {
    nodes.length = 0;
    nodes.push(
      { id: 'root', parentId: null, kind: 'spine', symmetry: 'center', position: [0, 0.15, 0.52], radius: 0.24 },
      { id: 'chest', parentId: 'root', kind: 'spine', symmetry: 'center', position: [0, -0.35, 0.62], radius: 0.26 },
      { id: 'head', parentId: 'chest', kind: 'neck', symmetry: 'center', position: [0, -0.78, 0.86], radius: 0.19 },
      { id: 'tail', parentId: 'root', kind: 'tail', symmetry: 'center', position: [0, 0.72, 0.44], radius: 0.13 },
      { id: 'leg_f_hip', parentId: 'chest', kind: 'limb', symmetry: 'bilateral', position: [0.22, -0.30, 0.48], radius: 0.10 },
      { id: 'leg_f_foot', parentId: 'leg_f_hip', kind: 'limb', symmetry: 'bilateral', position: [0.25, -0.32, 0.08], radius: 0.09 },
      { id: 'leg_b_hip', parentId: 'root', kind: 'limb', symmetry: 'bilateral', position: [0.22, 0.16, 0.46], radius: 0.10 },
      { id: 'leg_b_foot', parentId: 'leg_b_hip', kind: 'limb', symmetry: 'bilateral', position: [0.24, 0.18, 0.08], radius: 0.09 },
    );
    for (const n of nodes) seenIds.add(n.id);
  }

  const rawOrgans = Array.isArray(input.organs) ? input.organs : [];
  const organs: LifeOrganMountV1[] = [];
  for (let i = 0; i < Math.min(16, rawOrgans.length); i++) {
    const o = rawOrgans[i] as Partial<LifeOrganMountV1> | undefined;
    if (!o || typeof o !== 'object') continue;
    const anchorNodeId =
      typeof o.anchorNodeId === 'string' && seenIds.has(o.anchorNodeId) ? o.anchorNodeId : nodes[nodes.length - 1]!.id;
    const off = Array.isArray(o.localOffset) && o.localOffset.length >= 3 ? o.localOffset : [0, 0, 0];
    const q = Array.isArray(o.rotationQuat) && o.rotationQuat.length >= 4 ? o.rotationQuat : [0, 0, 0, 1];
    organs.push({
      organId: typeof o.organId === 'string' && o.organId.trim() ? o.organId.trim().slice(0, 40) : 'mw:horn/curved_v1',
      anchorNodeId,
      localOffset: [round3(clamp(Number(off[0]), -2, 2)), round3(clamp(Number(off[1]), -2, 2)), round3(clamp(Number(off[2]), -2, 2))],
      rotationQuat: [round3(Number(q[0]) || 0), round3(Number(q[1]) || 0), round3(Number(q[2]) || 0), round3(Number(q[3]) || 1)],
      scale: round3(clamp(Number(o.scale ?? 1), 0.25, 2.5)),
      mirror: o.mirror !== false,
    });
  }

  const rawInt = (input.integument ?? {}) as Partial<LifeIntegumentV1>;
  const integument: LifeIntegumentV1 = {
    baseHex: sanitizeHex(rawInt.baseHex, '#5bc0be'),
    accentHex: sanitizeHex(rawInt.accentHex, '#f4a261'),
    bellyHex: sanitizeHex(rawInt.bellyHex, '#edf6f9'),
    roughness: round3(clamp(Number(rawInt.roughness ?? 0.56), 0.25, 0.95)),
    iridescence: round3(clamp(Number(rawInt.iridescence ?? 0.08), 0, 1)),
    turing: rawInt.turing
      ? {
          feed: round3(clamp(Number(rawInt.turing.feed ?? 0.035), 0.014, 0.075)),
          kill: round3(clamp(Number(rawInt.turing.kill ?? 0.062), 0.045, 0.070)),
          anisotropy: round3(clamp(Number(rawInt.turing.anisotropy ?? 0), 0, 1)),
        }
      : undefined,
    fur: rawInt.fur
      ? {
          style: typeof rawInt.fur.style === 'string' ? rawInt.fur.style.slice(0, 24) : 'plush',
          lengthM: round3(clamp(Number(rawInt.fur.lengthM ?? 0.06), 0.01, 0.35)),
          density: round3(clamp(Number(rawInt.fur.density ?? 0.7), 0, 1)),
        }
      : undefined,
  };

  const rawHist = (input.lifeHistory ?? {}) as Partial<LifeHistoryV1>;
  const rawScars = Array.isArray(rawHist.scars) ? rawHist.scars : [];
  const scars: LifeScarRecordV1[] = [];
  for (let i = 0; i < Math.min(12, rawScars.length); i++) {
    const sc = rawScars[i] as Partial<LifeScarRecordV1> | undefined;
    if (!sc || typeof sc !== 'object') continue;
    const style: LifeScarStyle = VALID_SCARS.has(sc.style as LifeScarStyle) ? (sc.style as LifeScarStyle) : 'claw';
    const anchorNodeId =
      typeof sc.anchorNodeId === 'string' && seenIds.has(sc.anchorNodeId) ? sc.anchorNodeId : nodes[0]!.id;
    const lp = Array.isArray(sc.localPos) && sc.localPos.length >= 3 ? sc.localPos : [0, 0, 0];
    const ld = Array.isArray(sc.localDir) && sc.localDir.length >= 3 ? sc.localDir : [0, 1, 0];
    scars.push({
      style,
      anchorNodeId,
      localPos: [round3(Number(lp[0]) || 0), round3(Number(lp[1]) || 0), round3(Number(lp[2]) || 0)],
      localDir: [round3(Number(ld[0]) || 0), round3(Number(ld[1]) || 1), round3(Number(ld[2]) || 0)],
      lengthM: round3(clamp(Number(sc.lengthM ?? 0.14), 0.02, 1.0)),
      ageSec: Math.max(0, Math.round(Number(sc.ageSec ?? 0))),
    });
  }

  const lineageIds = Array.isArray(input.lineageIds)
    ? input.lineageIds
        .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        .slice(0, 6)
    : [];

  return {
    schema: 'monster-world.life-genome/v1',
    id,
    name,
    creatorName,
    seed,
    generation,
    lineageIds,
    skeleton: { nodes },
    organs,
    integument,
    lifeHistory: {
      age01: round3(clamp(Number(rawHist.age01 ?? 0.72), 0.05, 1.0)),
      scars,
      severedLimbIds: Array.isArray(rawHist.severedLimbIds)
        ? rawHist.severedLimbIds.filter((s): s is string => typeof s === 'string').slice(0, 8)
        : undefined,
    },
    extensions: input.extensions?.companionMemory
      ? {
          companionMemory: {
            traits: Array.isArray(input.extensions.companionMemory.traits)
              ? input.extensions.companionMemory.traits.filter((t): t is string => typeof t === 'string').slice(0, 8)
              : [],
            bondLevel: round3(clamp(Number(input.extensions.companionMemory.bondLevel ?? 0), 0, 100)),
          },
        }
      : undefined,
  };
}

function blendHex(a: string, b: string, t: number): string {
  const ra = srgbHexToBytes(a);
  const rb = srgbHexToBytes(b);
  return srgbBytesToHex(
    ra[0] * (1 - t) + rb[0] * t,
    ra[1] * (1 - t) + rb[1] * t,
    ra[2] * (1 - t) + rb[2] * t,
  );
}

/**
 * Mendelian diploid crossbreeding between two `LifeGenomeV1` parents.
 * Produces an F1 hatchling (`age01 = 0.24`, `generation = max(A,B)+1`) that inherits
 * dominant skeletal structure from one parent with interpolated proportions, hybrid Turing
 * reaction-diffusion parameters, and blended coat alleles from both parents.
 */
export function breedLifeGenomes(
  parentA: LifeGenomeV1,
  parentB: LifeGenomeV1,
  seed: number,
): LifeGenomeV1 {
  const rng = mulberry32((seed ^ parentA.seed ^ (parentB.seed * 2654435761)) >>> 0);
  const dominant = rng() < 0.5 ? parentA : parentB;
  const recessive = dominant === parentA ? parentB : parentA;

  // Interpolate shared node positions & radii by kind, keeping topological parent validity intact
  const recByKind = new Map<LifeNodeKind, LifeSkeletonNodeV1[]>();
  for (const n of recessive.skeleton.nodes) {
    const arr = recByKind.get(n.kind) ?? [];
    arr.push(n);
    recByKind.set(n.kind, arr);
  }
  const kindCounters = new Map<LifeNodeKind, number>();
  const nodes: LifeSkeletonNodeV1[] = dominant.skeleton.nodes.map((dn) => {
    const idx = kindCounters.get(dn.kind) ?? 0;
    kindCounters.set(dn.kind, idx + 1);
    const partner = recByKind.get(dn.kind)?.[idx];
    const mix = partner ? 0.25 + rng() * 0.35 : 0;
    const jitter = 0.94 + rng() * 0.12;
    return {
      ...dn,
      position: partner
        ? [
            round3(dn.position[0] * (1 - mix) + partner.position[0] * mix),
            round3(dn.position[1] * (1 - mix) + partner.position[1] * mix),
            round3(dn.position[2] * (1 - mix) + partner.position[2] * mix),
          ]
        : dn.position,
      radius: round3(clamp((partner ? dn.radius * (1 - mix) + partner.radius * mix : dn.radius) * jitter, 0.05, 1.1)),
    };
  });

  // Inherit recessive wings/horns with 50% probability if dominant lacks them
  const hasWings = nodes.some((n) => n.kind === 'wing');
  const recWings = recessive.skeleton.nodes.filter((n) => n.kind === 'wing');
  if (!hasWings && recWings.length > 0 && rng() < 0.55) {
    const chestNode = nodes.find((n) => n.id.includes('chest')) ?? nodes[Math.min(1, nodes.length - 1)]!;
    const idMap = new Map<string, string>();
    for (const w of recWings) {
      const newId = `hyb_${w.id}`.slice(0, 22);
      idMap.set(w.id, newId);
      nodes.push({
        ...w,
        id: newId,
        parentId: w.parentId && idMap.has(w.parentId) ? idMap.get(w.parentId)! : chestNode.id,
      });
    }
  }

  // Combine unique organs up to 6
  const validIds = new Set(nodes.map((n) => n.id));
  const fallbackAnchor = nodes.find((n) => n.kind === 'neck') ?? nodes[0]!;
  const organs: LifeOrganMountV1[] = [];
  for (const src of [dominant.organs, recessive.organs]) {
    for (const o of src) {
      if (organs.length >= 6) break;
      if (organs.some((x) => x.organId === o.organId)) continue;
      if (src === recessive.organs && rng() < 0.35) continue;
      organs.push({
        ...o,
        anchorNodeId: validIds.has(o.anchorNodeId) ? o.anchorNodeId : fallbackAnchor.id,
      });
    }
  }

  const baseMix = 0.35 + rng() * 0.3;
  const accentSrc = rng() < 0.5 ? parentA.integument.accentHex : parentB.integument.accentHex;
  const tA = parentA.integument.turing ?? { feed: 0.036, kill: 0.062, anisotropy: 0 };
  const tB = parentB.integument.turing ?? { feed: 0.036, kill: 0.062, anisotropy: 0 };

  const shortA = parentA.creatorName.slice(0, 6);
  const shortB = parentB.creatorName.slice(0, 6);
  const childSeed = (seed ^ Math.imul(parentA.seed, 31) ^ Math.imul(parentB.seed, 131)) >>> 0;

  return sanitizeLifeGenome({
    schema: 'monster-world.life-genome/v1',
    id: `hyb_${childSeed.toString(36)}`,
    name: `${parentA.name.slice(0, 4)}×${parentB.name.slice(0, 4)}宝宝`,
    creatorName: `${shortA}×${shortB}`,
    seed: childSeed,
    generation: Math.max(parentA.generation, parentB.generation) + 1,
    lineageIds: [parentA.id, parentB.id],
    skeleton: { nodes },
    organs,
    integument: {
      baseHex: blendHex(parentA.integument.baseHex, parentB.integument.baseHex, baseMix),
      accentHex: blendHex(accentSrc, recessive.integument.accentHex, 0.25),
      bellyHex: blendHex(parentA.integument.bellyHex, parentB.integument.bellyHex, 0.5),
      roughness: round3((parentA.integument.roughness + parentB.integument.roughness) * 0.5),
      iridescence: round3(Math.max(parentA.integument.iridescence, parentB.integument.iridescence) * 0.9),
      turing: {
        feed: round3((tA.feed + tB.feed) * 0.5),
        kill: round3((tA.kill + tB.kill) * 0.5),
        anisotropy: round3((tA.anisotropy + tB.anisotropy) * 0.5),
      },
    },
    lifeHistory: {
      age01: 0.26, // Hatchling / juvenile allometric proportions (big head & eyes!)
      scars: [],
    },
  });
}

export interface LifePunnettPreview {
  readonly nextGeneration: number;
  readonly wingProbabilityPct: number;
  readonly hornProbabilityPct: number;
  readonly expectedPalette: readonly [string, string, string];
  readonly traitNotes: readonly string[];
}

/** Mendelian Punnett square offspring trait inheritance preview between two `LifeGenomeV1` parents. */
export function previewLifePunnettCross(a: LifeGenomeV1, b: LifeGenomeV1): LifePunnettPreview {
  const aWings = a.skeleton.nodes.some((n) => n.kind === 'wing');
  const bWings = b.skeleton.nodes.some((n) => n.kind === 'wing');
  const aHorns = a.organs.some((o) => o.organId.includes('horn'));
  const bHorns = b.organs.some((o) => o.organId.includes('horn'));

  const wingProbabilityPct = aWings && bWings ? 100 : aWings || bWings ? 75 : 0;
  const hornProbabilityPct = aHorns && bHorns ? 100 : aHorns || bHorns ? 75 : 0;

  return {
    nextGeneration: Math.max(a.generation, b.generation) + 1,
    wingProbabilityPct,
    hornProbabilityPct,
    expectedPalette: [a.integument.baseHex, b.integument.baseHex, a.integument.accentHex],
    traitNotes: [
      `羽翼显隐性继承率：${wingProbabilityPct}%`,
      `角/耳饰继承率：${hornProbabilityPct}%`,
      `后代以幼崽形态（age 26% · 大眼萌态）破壳，融合双方图灵 (F, k) 反应扩散参数`,
    ],
  };
}
