// Anatomical root selection and comb directions for the document skeleton.
// The renderer supplies ribbon geometry, bone weights and a continuous LOD.
import type { DocumentMount } from './CreatureDocument';

export interface CoatMesh {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  uvs: Float32Array;
  uv1: Float32Array;
  tangents: Float32Array;
}

export interface DocumentFootBoneChain {
  readonly bone: number;
  readonly chain?: readonly number[];
}

export interface DocumentCoatOptions {
  readonly id?: string;
  readonly nodes?: readonly DocumentMount[];
  readonly local?: Uint32Array;
  readonly furOrgans?: readonly string[];
  readonly footBones?: readonly DocumentFootBoneChain[];

  readonly maxLod0Tufts?: number;
}

/**
 * Tactile, flesh-hugging mammalian coat reach in sublinearly-normalized span units paired with
 * low-lift contour-aligned combing so fur reads soft, velvety, and organically grown from the skin.
 */
export const FUR_COAT_BODY_REACH: Readonly<Record<string, number>> = {
  B01: 0.026,
  B02: 0.032,
  B03: 0.035,
  B04: 0.031,
  B22: 0.033,
  B35: 0.026,
};

/** Default span reach when an organ-fur species has a non-furry body (e.g. owl collar, raptor tail). */
export const FUR_ORGAN_BASE_REACH = 0.031;

/** Strictly scaly/carapace/armored/membrane masters (zero `coat`/`fur`/`tuft` tissue) never grow fur. */
const NON_FUR_ORGAN_MASTERS: ReadonlySet<string> = new Set([
  'T02@karst',
  'T02@sift',
  'T04@frill',
  'T06@anvil',
  'T10@wyrm',
  'H05@karst',
  'H06@frill',
  'H09@chitin',
  'H12@sift',
  'H16@wyrm',
]);

interface OrganFurSpec {
  readonly lenMult: number;
  readonly density: number;
  readonly lift: number;
  readonly localLimit?: number;
  readonly upperLimb?: boolean;
  readonly patchCollar?: boolean;
}

const FUR_ORGAN_SPECS: Readonly<Record<string, OrganFurSpec>> = {
  // Soft groomed neck ruffs & flowing manes hugging shoulders
  A12: { lenMult: 1.18, density: 1.35, lift: 0.24, patchCollar: true },
  A24: { lenMult: 1.14, density: 1.3, lift: 0.24, patchCollar: true },
  A11: { lenMult: 1.06, density: 1.18, lift: 0.22, patchCollar: true },
  // Sleek feathered tails combed strictly along true 3D tail axis with teardrop tip taper (`T05` excludes bell < 573)
  T01: { lenMult: 0.68, density: 1.12, lift: 0.16 },
  T02: { lenMult: 0.64, density: 1.06, lift: 0.15 },
  T03: { lenMult: 0.62, density: 1.06, lift: 0.14 },
  T04: { lenMult: 0.6, density: 1.0, lift: 0.14 },
  T05: { lenMult: 0.66, density: 1.12, lift: 0.15, localLimit: 573 },
  T07: { lenMult: 0.64, density: 1.06, lift: 0.15 },
  T08: { lenMult: 0.64, density: 1.04, lift: 0.15 },
  T20: { lenMult: 0.54, density: 0.94, lift: 0.14 },
  // Velvety contour-hugging heads (soft cheeks & crown; eyes excluded via region === 1)
  H01: { lenMult: 0.44, density: 0.64, lift: 0.14 },
  H02: { lenMult: 0.48, density: 0.7, lift: 0.15 },
  H03: { lenMult: 0.5, density: 0.74, lift: 0.16 },
  H04: { lenMult: 0.48, density: 0.7, lift: 0.15 },
  H12: { lenMult: 0.48, density: 0.7, lift: 0.15 },
  // Neat contoured outer ear tufts
  S06: { lenMult: 0.54, density: 0.76, lift: 0.17 },
  S07: { lenMult: 0.5, density: 0.72, lift: 0.16 },
  S08: { lenMult: 0.66, density: 0.88, lift: 0.2 },
  // Sleek upper thighs & shoulders ONLY (keeps bare paws/hooves/shins 100% spotless!)
  L01: { lenMult: 0.38, density: 0.56, lift: 0.13, upperLimb: true },
  L02: { lenMult: 0.4, density: 0.58, lift: 0.13, upperLimb: true },
  L03: { lenMult: 0.4, density: 0.58, lift: 0.13, upperLimb: true },
  L04: { lenMult: 0.38, density: 0.56, lift: 0.13, upperLimb: true },
  L06: { lenMult: 0.4, density: 0.58, lift: 0.13, upperLimb: true },
  L07: { lenMult: 0.38, density: 0.56, lift: 0.13, upperLimb: true },
  L12: { lenMult: 0.38, density: 0.56, lift: 0.13, upperLimb: true },
  L14: { lenMult: 0.4, density: 0.58, lift: 0.13, upperLimb: true },
  L19: { lenMult: 0.4, density: 0.58, lift: 0.13, upperLimb: true },
  L21: { lenMult: 0.38, density: 0.56, lift: 0.13, upperLimb: true },
  L22: { lenMult: 0.38, density: 0.56, lift: 0.13, upperLimb: true },
  L36: { lenMult: 0.38, density: 0.56, lift: 0.13, upperLimb: true },
};

const DEFAULT_HEAD_SPEC: OrganFurSpec = { lenMult: 0.44, density: 0.64, lift: 0.14 };
const DEFAULT_TAIL_SPEC: OrganFurSpec = { lenMult: 0.64, density: 1.06, lift: 0.15 };
const DEFAULT_LIMB_SPEC: OrganFurSpec = { lenMult: 0.38, density: 0.56, lift: 0.13, upperLimb: true };

/** True when a creature has either a full mammalian fur coat or authored furry organs. */
export function hasCreatureFurCoat(
  id: string | undefined,
  body: string | undefined,
  furCoat?: boolean,
  furOrgans?: readonly string[],
): boolean {
  if (id === 'N135') return false;
  if (body && FUR_COAT_BODY_REACH[body.slice(0, 3)]) return true;
  if (furOrgans && furOrgans.length > 0) return true;
  return Boolean(furCoat);
}

interface CandidateRoot {
  readonly v: number;
  readonly lenMult: number;
  readonly density: number;
  readonly lift: number;
  readonly widthMult: number;
  readonly combX: number;
  readonly combY: number;
  readonly combZ: number;
  readonly scatter: number;
  readonly combZone: 0 | 1 | 2 | 3;
}

interface SlotAxis {
  readonly rootX: number;
  readonly rootY: number;
  readonly rootZ: number;
  readonly dirX: number;
  readonly dirY: number;
  readonly dirZ: number;
  readonly maxDist: number;
}

export function combDocument(
  g: CoatMesh,
  indices: Uint16Array | Uint32Array,
  span: number,
  body: string,
  opts: DocumentCoatOptions,
  emit: (
    vertex: number,
    x: number,
    y: number,
    z: number,
    dx: number,
    dy: number,
    dz: number,
    length: number,
    halfWidth: number,
    rank: number,
  ) => void,
): void {
  const n = g.positions.length / 3;
  const id = opts?.id;
  if (id === 'N135' || n < 3 || indices.length < 3 || !Number.isFinite(span) || span <= 0) {
    return;
  }

  const bodyPrefix = body ? body.slice(0, 3) : '';
  const bodyReach = FUR_COAT_BODY_REACH[bodyPrefix] ?? 0;
  const isFullBody = bodyReach > 0;
  const organFilter = opts?.furOrgans && opts.furOrgans.length > 0 ? new Set(opts.furOrgans) : null;
  const baseReach = isFullBody ? bodyReach : organFilter ? FUR_ORGAN_BASE_REACH : 0;
  if (!baseReach) {
    return;
  }

  // Sublinear span normalization: lush long coat on small/medium beasts, sleekly balanced on 4-5m bosses.
  const effSpan = Math.min(span, 2.15) + Math.max(0, span - 2.15) * 0.32;
  const nodes = opts?.nodes;
  const local = opts?.local;
  const hasDocumentSlots = Boolean(nodes && nodes.length > 0);

  // Classify anatomical limb bones (`0`: torso, `1`: upper thigh/shoulder, `2`: mid knee/calf, `3`: distal shin/foot)
  // so continuous ImplicitBody legs in `slot 0 (CORE)` taper smoothly and NEVER grow bristles on lower shins or ankles!
  const boneLimbRole = new Uint8Array(128);
  const footBones = opts?.footBones;
  if (footBones && footBones.length > 0) {
    for (let i = 0; i < footBones.length; i++) {
      const fb = footBones[i]!;
      if (fb.bone >= 0 && fb.bone < 128) boneLimbRole[fb.bone] = 3;
      const ch = fb.chain;
      if (ch && ch.length > 0) {
        const last = ch[ch.length - 1]!;
        if (last >= 0 && last < 128 && boneLimbRole[last]! < 3) boneLimbRole[last] = 3;
        if (ch.length >= 2) {
          const mid = ch[ch.length - 2]!;
          if (mid >= 0 && mid < 128 && boneLimbRole[mid]! < 2) boneLimbRole[mid] = 2;
        }
        if (ch.length >= 3) {
          const upper = ch[0]!;
          if (upper >= 0 && upper < 128 && boneLimbRole[upper]! < 1) boneLimbRole[upper] = 1;
        }
      }
    }
  }
  const hasLimbBones = Boolean(footBones && footBones.length > 0);

  const slotCount = nodes ? nodes.length + 1 : 1;
  const limbMinY = new Float32Array(slotCount).fill(Infinity);
  const limbMaxY = new Float32Array(slotCount).fill(-Infinity);
  const farDist2 = new Float32Array(slotCount).fill(0);
  const farPos = new Float32Array(slotCount * 3);
  const patchCollars: Array<{
    x: number;
    y: number;
    z: number;
    r2: number;
    lenMult: number;
    lift: number;
  }> = [];
  let coreMinY = Infinity,
    coreMaxY = -Infinity;
  let coreMinZ = Infinity,
    coreMaxZ = -Infinity;

  if (hasDocumentSlots && nodes) {
    for (let s = 0; s < nodes.length; s++) {
      const nd = nodes[s]!;
      if (nd.master && NON_FUR_ORGAN_MASTERS.has(nd.master)) continue;
      const spec = FUR_ORGAN_SPECS[nd.part];
      if (spec?.patchCollar && !nd.key && (isFullBody || organFilter?.has(nd.part))) {
        const r = span * 0.21;
        patchCollars.push({
          x: nd.matrix[3]!,
          y: nd.matrix[7]!,
          z: nd.matrix[11]!,
          r2: r * r,
          lenMult: spec.lenMult,
          lift: spec.lift,
        });
      }
    }
    for (let v = 0; v < n; v++) {
      const slot = Math.round(g.uvs[v * 2 + 1]!);
      const px = g.positions[v * 3]!;
      const py = g.positions[v * 3 + 1]!;
      const pz = g.positions[v * 3 + 2]!;
      if (slot === 0) {
        if (py < coreMinY) coreMinY = py;
        if (py > coreMaxY) coreMaxY = py;
        if (pz < coreMinZ) coreMinZ = pz;
        if (pz > coreMaxZ) coreMaxZ = pz;
      } else if (slot > 0 && slot <= nodes.length) {
        const nd = nodes[slot - 1]!;
        const ch = nd.part[0]!;
        if (ch === 'L') {
          if (py < limbMinY[slot]!) limbMinY[slot] = py;
          if (py > limbMaxY[slot]!) limbMaxY[slot] = py;
        } else if (ch === 'T' || ch === 'S') {
          // Track farthest vertex from organ mount root to derive exact tail / ear comb axis!
          const dx = px - nd.matrix[3]!;
          const dy = py - nd.matrix[7]!;
          const dz = pz - nd.matrix[11]!;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 > farDist2[slot]!) {
            farDist2[slot] = d2;
            farPos[slot * 3] = px;
            farPos[slot * 3 + 1] = py;
            farPos[slot * 3 + 2] = pz;
          }
        }
      }
    }
  } else {
    for (let v = 0; v < n; v++) {
      const py = g.positions[v * 3 + 1]!;
      const pz = g.positions[v * 3 + 2]!;
      if (py < coreMinY) coreMinY = py;
      if (py > coreMaxY) coreMaxY = py;
      if (pz < coreMinZ) coreMinZ = pz;
      if (pz > coreMaxZ) coreMaxZ = pz;
    }
  }

  // Finalize exact unit root->tip axis for every tail (`T*`) and ear (`S*`) mount
  const slotAxes: Array<SlotAxis | undefined> = new Array(slotCount);
  if (hasDocumentSlots && nodes) {
    for (let s = 1; s <= nodes.length; s++) {
      const d2 = farDist2[s]!;
      if (d2 <= 1e-6) continue;
      const nd = nodes[s - 1]!;
      const rx = nd.matrix[3]!,
        ry = nd.matrix[7]!,
        rz = nd.matrix[11]!;
      const dist = Math.sqrt(d2);
      const inv = 1 / dist;
      slotAxes[s] = {
        rootX: rx,
        rootY: ry,
        rootZ: rz,
        dirX: (farPos[s * 3]! - rx) * inv,
        dirY: (farPos[s * 3 + 1]! - ry) * inv,
        dirZ: (farPos[s * 3 + 2]! - rz) * inv,
        maxDist: dist,
      };
    }
  }

  const coreSpanY = Math.max(0.001, coreMaxY - coreMinY);
  const coreSpanZ = Math.max(0.001, coreMaxZ - coreMinZ);

  const candidates: CandidateRoot[] = [];
  const unique = new Set<number>();
  const seenVert = new Uint8Array(n);

  for (let j = 0; j < indices.length; j++) {
    const v = indices[j]!;
    if (v >= n || seenVert[v]) continue;
    seenVert[v] = 1;

    const region = Math.floor(g.uvs[v * 2]! + 0.001);
    if (region === 1) continue; // Never grow fur on eyes!

    const p = v * 3;
    const o = v * 4;
    const px = g.positions[p]!;
    const py = g.positions[p + 1]!;
    const pz = g.positions[p + 2]!;
    const ny = g.normals[p + 1]!;
    const maskVal = g.uv1[o + 3]!;

    // Unified anatomical limb-bone filter across `slot === 0` (ImplicitBody leg shafts) AND
    // full-coat `L*` hooves/paws: guarantees 0 bristles on feet, hooves, paws, ankles & lower shins!
    // (Bare-body species whose `furOrgans` explicitly designates an `L*` wrist/ankle cuff keep their neat upper cuff.)
    const slot = hasDocumentSlots && nodes ? Math.round(g.uvs[v * 2 + 1]!) : 0;
    const isAuthoredBareBodyLimbCuff =
      !isFullBody &&
      slot > 0 &&
      nodes !== undefined &&
      slot <= nodes.length &&
      nodes[slot - 1]!.part[0] === 'L' &&
      Boolean(organFilter?.has(nodes[slot - 1]!.part));
    let distalLimbW = 0;
    let midKneeW = 0;
    let upperThighW = 0;
    if (hasLimbBones && !isAuthoredBareBodyLimbCuff) {
      for (let k = 0; k < 4; k++) {
        const w = g.colors[o + k]!;
        if (w <= 0.001) continue;
        const b = Math.floor(g.tangents[o + k]!);
        const role = b >= 0 && b < 128 ? boneLimbRole[b]! : 0;
        if (role === 3) distalLimbW += w;
        else if (role === 2) midKneeW += w;
        else if (role === 1) upperThighW += w;
      }
      if (distalLimbW >= 0.14 || midKneeW >= 0.24) continue;
    }

    let lenMult = 0;
    let density = 0;
    let lift = 0.22;
    let widthMult = 1.0;
    let combX = px >= 0 ? 0.06 : -0.06;
    let combY = -0.26;
    let combZ = -0.96;
    let scatter = 0.055;
    let combZone: 0 | 1 | 2 | 3 = 0;

    if (hasDocumentSlots && nodes) {
      if (slot === 0) {
        if (region !== 0 || maskVal < 145) continue;

        let collarBoost = 0;
        let collarLift = 0.25;
        let collarCx = 0,
          collarCy = -0.82,
          collarCz = -0.55;
        for (let ci = 0; ci < patchCollars.length; ci++) {
          const c = patchCollars[ci]!;
          const dx = px - c.x,
            dy = py - c.y,
            dz = pz - c.z;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < c.r2) {
            const w = 1 - Math.sqrt(d2 / c.r2);
            const lm = c.lenMult * (0.72 + 0.36 * w);
            if (lm > collarBoost) {
              collarBoost = lm;
              collarLift = c.lift;
              const invD = 1 / Math.max(0.01, Math.sqrt(d2));
              collarCx = dx * invD * 0.36;
              collarCy = -0.8 + dy * invD * 0.16;
              collarCz = -0.46 + dz * invD * 0.18;
            }
          }
        }
        if (collarBoost > 0) {
          lenMult = collarBoost;
          density = 1.36;
          lift = collarLift;
          widthMult = 0.9;
          combX = collarCx;
          combY = collarCy;
          combZ = collarCz;
          scatter = 0.06;
          combZone = 1;
        } else if (isFullBody) {
          const thighFactor = Math.min(1, upperThighW * 1.4 + midKneeW * 3.2);
          if (thighFactor >= 0.22) {
            // Sleek upper-thigh / shoulder transition fading cleanly into bare lower legs
            const fade = Math.max(0.28, 1 - midKneeW * 3.0) * (1 - distalLimbW * 4.0);
            lenMult = 0.54 * fade;
            density = 0.68 * fade;
            lift = 0.14;
            widthMult = 0.76;
            combX = px >= 0 ? 0.04 : -0.04;
            combY = -0.96;
            combZ = -0.25;
            scatter = 0.035;
            combZone = 1;
          } else {
            const yNorm = (py - coreMinY) / coreSpanY;
            const zNorm = (pz - coreMinZ) / coreSpanZ;
            // Subtle groomed chest/neck ruff & soft belly fringe hugging the body contour
            const ruff =
              (zNorm > 0.58 && yNorm > 0.32 ? (zNorm - 0.58) * 0.42 : 0) +
              (yNorm > 0.62 ? (yNorm - 0.62) * 0.26 : 0) +
              (ny < -0.32 ? 0.12 : 0);
            const dorsalDamp = ny > 0.45 ? 0.68 : 1.0;
            lenMult = 1.0 + Math.min(0.24, ruff);
            density = 1.0;
            lift = (0.21 + Math.min(0.06, ruff * 0.16)) * dorsalDamp;
            combX = px >= 0 ? 0.06 : -0.06;
            combY = ny < -0.25 ? -0.36 : -0.24;
            combZ = -0.96;
            scatter = 0.042;
            combZone = 0;
          }
        } else {
          continue;
        }
      } else if (slot > 0 && slot <= nodes.length) {
        const nd = nodes[slot - 1]!;
        if (nd.master && NON_FUR_ORGAN_MASTERS.has(nd.master)) continue;
        const part = nd.part;
        const ch = part[0]!;
        if (ch === 'V' || ch === 'K' || ch === 'M' || ch === 'D' || ch === 'G' || ch === 'W') continue;

        const spec = FUR_ORGAN_SPECS[part];
        if (!isFullBody) {
          if (!organFilter?.has(part) || !spec) continue;
        } else {
          if (ch === 'A' && !spec) continue;
          if (ch === 'S' && !spec) continue;
        }

        const effSpec =
          spec ??
          (ch === 'H'
            ? DEFAULT_HEAD_SPEC
            : ch === 'T'
              ? DEFAULT_TAIL_SPEC
              : ch === 'L'
                ? DEFAULT_LIMB_SPEC
                : null);
        if (!effSpec) continue;

        if (effSpec.localLimit !== undefined && local && local[v]! >= effSpec.localLimit) continue;

        let zoneScale = 1.0;
        if (effSpec.upperLimb || ch === 'L') {
          // Full-coat hooves/paws (`maskVal < 145`) NEVER grow fur; authored bare-body limb cuffs stay strictly upper (`h >= 0.62`)
          if (isFullBody && maskVal < 145) continue;
          const yLo = limbMinY[slot]!;
          const ySpan = Math.max(0.001, limbMaxY[slot]! - yLo);
          const h = (py - yLo) / ySpan;
          if (h < 0.62) continue;
          const tLimb = Math.min(1, (h - 0.62) / 0.28);
          zoneScale = 0.36 + 0.64 * tLimb;
          combX = px >= 0 ? 0.05 : -0.05;
          combY = -0.96;
          combZ = -0.25;
          scatter = 0.04;
          combZone = 1;
        } else if (ch === 'T' || ch === 'S') {
          if (ch === 'T' && maskVal < 120) continue;
          const ax = slotAxes[slot];
          if (ax) {
            // Comb EVERY tail / ear strand strictly along the organ's true 3D root->tip axis
            // with teardrop taper at the tip (eliminates frayed straw-broom tails!)
            combX = ax.dirX;
            combY = ax.dirY;
            combZ = ax.dirZ;
            const along = Math.min(
              1,
              Math.hypot(px - ax.rootX, py - ax.rootY, pz - ax.rootZ) / Math.max(0.001, ax.maxDist),
            );
            if (ch === 'T') {
              const rootRamp = along < 0.16 ? 0.76 + 0.24 * (along / 0.16) : 1.0;
              const tipTaper = along > 0.72 ? Math.max(0.34, 1.0 - ((along - 0.72) / 0.28) * 0.66) : 1.0;
              zoneScale = rootRamp * tipTaper;
              combZone = ax.dirY > 0.35 ? 2 : ax.dirY < -0.6 ? 1 : 3;
            } else {
              const tipTaper = along > 0.72 ? Math.max(0.4, 1.0 - ((along - 0.72) / 0.28) * 0.6) : 1.0;
              zoneScale = (0.78 + 0.22 * Math.min(1, along / 0.45)) * tipTaper;
              combZone = ax.dirY > 0.3 ? 2 : ax.dirY < -0.6 ? 1 : 0;
            }
          } else {
            combX = 0;
            combY = -0.1;
            combZ = -0.99;
            combZone = ch === 'T' ? 3 : 0;
          }
          scatter = 0.035;
        } else if (ch === 'H') {
          if (maskVal < 140) continue;
          // Sweep softly back over the crown & neatly down the cheeks
          combX = (px - nd.matrix[3]!) * 0.2;
          combY = -0.28;
          combZ = -0.94;
          scatter = 0.05;
          combZone = 0;
        } else if (ch === 'A') {
          // Flowing collar / mane sweeping cleanly downward & back
          combX = (px - nd.matrix[3]!) * 0.26;
          combY = -0.78;
          combZ = -0.56;
          scatter = 0.055;
          combZone = 1;
        }

        lenMult = effSpec.lenMult * zoneScale;
        density = effSpec.density * (0.58 + 0.42 * zoneScale);
        lift = effSpec.lift;
        widthMult = ch === 'T' ? 0.76 : ch === 'H' || ch === 'S' ? 0.8 : ch === 'L' ? 0.78 : 0.94;
      } else {
        continue;
      }
    } else {
      if (!isFullBody || region !== 0) continue;
      if (maskVal > 1.5 && maskVal < 145) continue;
      lenMult = 1.0;
      density = 1.0;
      lift = 0.36;
      scatter = 0.055;
      combZone = 0;
    }

    const qk = Math.round(px * 3200) * 4294967296 + Math.round(py * 3200) * 65536 + Math.round(pz * 3200);
    if (unique.has(qk)) continue;
    unique.add(qk);
    candidates.push({ v, lenMult, density, lift, widthMult, combX, combY, combZ, scatter, combZone });
  }

  if (candidates.length === 0) {
    return;
  }

  let state = 0x2b2e2a ^ ((n * 2654435761) >>> 0);
  const next = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };

  let maxDensity = 1.0;
  for (let i = 0; i < candidates.length; i++) {
    if (candidates[i]!.density > maxDensity) maxDensity = candidates[i]!.density;
  }

  const chosen: CandidateRoot[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i]!;
    if (next() <= c.density / maxDensity) chosen.push(c);
  }
  const pool = chosen.length >= Math.min(candidates.length, 1000) ? chosen : candidates;

  // Dense, finely-layered silky fur lock budget
  const defaultLod0Cap = isFullBody
    ? 17200
    : Math.min(5800, Math.max(1600, Math.round(pool.length * 1.45)));

  const count = Math.min(opts?.maxLod0Tufts ?? defaultLod0Cap, pool.length * 2);
  if (count <= 0) {
    return;
  }

  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    const tmp = pool[i]!;
    pool[i] = pool[j]!;
    pool[j] = tmp;
  }

  for (let i = 0; i < count; i++) {
    const isSecondPass = i >= pool.length;
    const cand = pool[isSecondPass ? i - pool.length : i]!;

    const v = cand.v;
    const p = v * 3;
    const o = v * 4;
    const px = g.positions[p]!;
    const py = g.positions[p + 1]!;
    const pz = g.positions[p + 2]!;
    const nx = g.normals[p]!;
    const ny = g.normals[p + 1]!;
    const nz = g.normals[p + 2]!;

    // Smooth broad wave clumping + minimal scatter so strands flow in clean silky locks!
    const clump = Math.sin(6.5 * px + 4.8 * pz) * Math.cos(7.2 * py - 4.4 * pz);
    const sAmt = cand.scatter;
    const dx = cand.combX + clump * (sAmt * 0.9) + (next() - 0.5) * sAmt;
    const dy = cand.combY + clump * (sAmt * 0.65) + (next() - 0.5) * sAmt;
    const dz = cand.combZ + (next() - 0.5) * sAmt;

    const dotN = dx * nx + dy * ny + dz * nz;
    let tx = dx - nx * dotN;
    let ty = dy - ny * dotN;
    let tz = dz - nz * dotN;
    const tLen = Math.hypot(tx, ty, tz);
    if (tLen > 0.001) {
      const invT = 1 / tLen;
      tx *= invT;
      ty *= invT;
      tz *= invT;
    } else {
      tx = Math.abs(nx) < 0.85 ? 1 : 0;
      ty = 0;
      tz = Math.abs(nx) < 0.85 ? 0 : 1;
      const d2 = tx * nx + tz * nz;
      tx -= nx * d2;
      ty -= ny * d2;
      tz -= nz * d2;
      const invF = 1 / Math.max(0.001, Math.hypot(tx, ty, tz));
      tx *= invF;
      ty *= invF;
      tz *= invF;
    }

    const lift = Math.max(0.08, cand.lift + (next() - 0.5) * 0.035);
    const sweep = 0.98;
    let ax = nx * lift + tx * sweep;
    let ay = ny * lift + ty * sweep;
    let az = nz * lift + tz * sweep;
    const invA = 1 / Math.max(0.001, Math.hypot(ax, ay, az));
    ax *= invA;
    ay *= invA;
    az *= invA;

    const extent = effSpan * baseReach * cand.lenMult * (0.86 + 0.28 * next() + 0.05 * clump);
    // Fine silky fur-lock width: tactile & soft without chunky paper-spike edges!
    const halfW = Math.min(
      0.024,
      Math.min(extent * 0.145, effSpan * (0.0031 + 0.0012 * next()) * cand.widthMult),
    );
    // Embed roots firmly into the skin surface so every lock grows organically out of the flesh
    const sink = -0.18 * extent;

    // Subtle tangent-plane jitter (small enough to never float roots off curved necks/ears/tails)
    const bx = ny * tz - nz * ty;
    const by = nz * tx - nx * tz;
    const bz = nx * ty - ny * tx;
    const jitterAmp = effSpan * (cand.combZone === 0 ? 0.003 : 0.0016);
    const uOff = (next() - 0.5) * jitterAmp;
    const vOff = (next() - 0.5) * jitterAmp;
    const jx = tx * uOff + bx * vOff;
    const jy = ty * uOff + by * vOff;
    const jz = tz * uOff + bz * vOff;

    const rootX = px + nx * sink + jx;
    const rootY = py + ny * sink + jy;
    const rootZ = pz + nz * sink + jz;

    emit(v, rootX, rootY, rootZ, ax, ay, az, extent, halfW, i);
  }
}
