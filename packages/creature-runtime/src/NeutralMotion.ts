import {
  analyzeCreatureRig,
  applyNeutralActionToDqsPalette,
  driveNeutralMountFollowers,
  type AnalyzedCreatureRig,
  type NeutralMountFollowerLink,
} from './NeutralSolve';
import type { NeutralId, ProceduralRigTags } from './NeutralTypes';
import { applyDqsBoneDeltaAboutPivot, seatWingPalettes } from './TrueDqsPacker';

export type { NeutralId } from './NeutralTypes';

// Commands are shared by the existing avatar controls and the codex. The
// neutral clip ID is resolved only after the target rig has been selected.
export const NEUTRAL_ACTIONS = [
  ['bite', 'bite', '撕咬'],
  ['strike', 'strike', '挥击'],
  ['charge', 'charge', '冲撞'],
  ['gallop_charge', 'headbutt', '顶撞'],
  ['spit', 'spit', '喷吐'],
  ['roar', 'roar', '战吼'],
  ['roar_epic', 'roar_epic', '长啸'],
  ['mythic_fly', 'hover_flap', '振翼'],
  ['flinch', 'flinch', '受击'],
  ['fortress_guard', 'block', '格挡'],
  ['stun', 'stun', '眩晕'],
  ['scared', 'scared', '畏缩'],
  ['death_collapse', 'death', '倒地'],
  ['alert', 'alert', '警觉'],
  ['eat', 'eat', '觅食'],
  ['drink', 'drink', '饮水'],
  ['sleep', 'sleep', '打盹'],
  ['dust_roll', 'dust_roll', '抖身'],
  ['whiff', 'sneeze', '喷嚏'],
  ['abyssal_swim', 'swim', '游弋'],
  ['pm_emo_happy', 'happy', '欢欣'],
  ['pm_emo_angry', 'angry', '示威'],
  ['pm_dance_hiphop', 'dance', '起舞'],
  ['pm_pose_hey', 'look_around', '张望'],
] as const;

export interface NeutralClip {
  id: NeutralId;
  durationSec: number;
  frameCount: number;
  loop: boolean;
  rootMode: string;
  handDrive: boolean;
  peakTime01?: number;
  frames: number[][];
}

export function readNeutralClips(text: string): Map<NeutralId, NeutralClip> {
  const data = JSON.parse(text) as { version: number; actions: NeutralClip[] };
  const clips = new Map<NeutralId, NeutralClip>();
  if (data.version !== 1 || data.actions.length !== NEUTRAL_ACTIONS.length)
    throw Error('Unknown action set');
  for (const a of data.actions) {
    if (
      !NEUTRAL_ACTIONS.some((m) => m[1] === a.id) ||
      clips.has(a.id) ||
      !(a.durationSec > 0 && a.durationSec <= 15) ||
      !Number.isInteger(a.frameCount) ||
      a.frameCount <= 0 ||
      a.frameCount > 1024 ||
      a.frameCount !== a.frames.length ||
      !a.frames.every((f) => f.length === 46 && f.every(Number.isFinite))
    ) {
      throw Error('Invalid action ' + a.id);
    }
    clips.set(a.id, a);
  }
  return clips;
}

export interface NeutralMotionBodyHeader {
  readonly id: string;
  readonly boneCount: number;
  readonly span: number;
  readonly height: number;
  readonly rigTags?: ProceduralRigTags & {
    readonly neutralMounts?: readonly NeutralMountFollowerLink[];
  };
  readonly minPos: readonly number[];
  readonly maxPos: readonly number[];
  readonly mouthRest: readonly number[];
  readonly mouthBone: number;
}

export type NeutralCachedTrack = {
  data: Float32Array;
  ready: Uint8Array;
  count: number;
};

// 64-direction Golden-Spiral Fibonacci sphere support hull (covering every ~12 deg solid-angle cone)
// so curved ventral keels, arched tail bellies, oblique horns, and wingtips never slip between coarse axes.
const HULL_DIRECTIONS_64: readonly number[] = (() => {
  const dirs: number[] = [0, -1, 0, 0, 1, 0];
  const count = 62;
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const y = -1 + (2 * (i + 0.5)) / count;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = i * goldenAngle;
    dirs.push(Math.cos(theta) * r, y, Math.sin(theta) * r);
  }
  return dirs;
})();

// Chunk boundaries never change the order of extrema selection or vertex ties.
export function* contactSlices(
  header: NeutralMotionBodyHeader,
  p: Float32Array,
  bones: Uint8Array,
  weights: Uint8Array,
): Generator<void, Float32Array> {
  const dirCount = HULL_DIRECTIONS_64.length / 3;
  const indices = new Int32Array(header.boneCount * dirCount).fill(-1);
  const far = new Float32Array(indices.length).fill(-Infinity);
  const vertCount = p.length / 3;

  for (let i = 0; i < vertCount; i++) {
    if (i && (i & 1023) === 0) yield;
    let k = i * 4;
    for (let a = k + 1; a < i * 4 + 4; a++) {
      if (weights[a]! > weights[k]!) k = a;
    }
    const boneIdx = bones[k]!;
    if (boneIdx >= header.boneCount) continue;
    const off = boneIdx * dirCount;
    const x = p[3 * i]!,
      y = p[3 * i + 1]!,
      z = p[3 * i + 2]!;
    for (let j = 0; j < dirCount; j++) {
      const value =
        x * HULL_DIRECTIONS_64[3 * j]! +
        y * HULL_DIRECTIONS_64[3 * j + 1]! +
        z * HULL_DIRECTIONS_64[3 * j + 2]!;
      if (value > far[off + j]!) {
        far[off + j] = value;
        indices[off + j] = i;
      }
    }
  }

  const selected = new Set<number>(indices);
  // Also include 12x12 4-face spatial-slice extrema (-Y ventral, +Y dorsal for 180-deg dust_roll,
  // -X left & +X right for 90-deg lateral death/roll) + 6 global AABB extrema so ZERO concavity blind spots remain!
  const minP = header.minPos;
  const maxP = header.maxPos;
  const spanX = Math.max(1e-3, maxP[0]! - minP[0]!);
  const spanY = Math.max(1e-3, maxP[1]! - minP[1]!);
  const spanZ = Math.max(1e-3, maxP[2]! - minP[2]!);
  const BINS = 12;
  const cellMinY = new Float32Array(BINS * BINS).fill(Infinity);
  const cellMinYIdx = new Int32Array(BINS * BINS).fill(-1);
  const cellMaxY = new Float32Array(BINS * BINS).fill(-Infinity);
  const cellMaxYIdx = new Int32Array(BINS * BINS).fill(-1);
  const cellMinX = new Float32Array(BINS * BINS).fill(Infinity);
  const cellMinXIdx = new Int32Array(BINS * BINS).fill(-1);
  const cellMaxX = new Float32Array(BINS * BINS).fill(-Infinity);
  const cellMaxXIdx = new Int32Array(BINS * BINS).fill(-1);
  const cellMinZ = new Float32Array(BINS * BINS).fill(Infinity);
  const cellMinZIdx = new Int32Array(BINS * BINS).fill(-1);
  const cellMaxZ = new Float32Array(BINS * BINS).fill(-Infinity);
  const cellMaxZIdx = new Int32Array(BINS * BINS).fill(-1);
  // Joint-ring (2-bone elbow/knee/wing-wrist) directional extrema: straight limbs in bind pose
  // form new convex elbow corners when flexed 90 deg during death / dust_roll!
  const JOINT_DIRS = 16;
  const jointPairs = new Map<number, { idx: Int32Array; far: Float32Array }>();
  let gMinX = 0,
    gMaxX = 0,
    gMinY = 0,
    gMaxY = 0,
    gMinZ = 0,
    gMaxZ = 0;
  for (let i = 0; i < vertCount; i++) {
    if (i && (i & 1023) === 0) yield;
    const x = p[3 * i]!,
      y = p[3 * i + 1]!,
      z = p[3 * i + 2]!;
    if (x < p[3 * gMinX]!) gMinX = i;
    if (x > p[3 * gMaxX]!) gMaxX = i;
    if (y < p[3 * gMinY + 1]!) gMinY = i;
    if (y > p[3 * gMaxY + 1]!) gMaxY = i;
    if (z < p[3 * gMinZ + 2]!) gMinZ = i;
    if (z > p[3 * gMaxZ + 2]!) gMaxZ = i;
    const bx = Math.min(BINS - 1, Math.max(0, Math.floor(((x - minP[0]!) / spanX) * BINS)));
    const by = Math.min(BINS - 1, Math.max(0, Math.floor(((y - minP[1]!) / spanY) * BINS)));
    const bz = Math.min(BINS - 1, Math.max(0, Math.floor(((z - minP[2]!) / spanZ) * BINS)));
    const cXZ = bz * BINS + bx;
    if (y < cellMinY[cXZ]!) {
      cellMinY[cXZ] = y;
      cellMinYIdx[cXZ] = i;
    }
    if (y > cellMaxY[cXZ]!) {
      cellMaxY[cXZ] = y;
      cellMaxYIdx[cXZ] = i;
    }
    const cYZ = bz * BINS + by;
    if (x < cellMinX[cYZ]!) {
      cellMinX[cYZ] = x;
      cellMinXIdx[cYZ] = i;
    }
    if (x > cellMaxX[cYZ]!) {
      cellMaxX[cYZ] = x;
      cellMaxXIdx[cYZ] = i;
    }
    const cXY = by * BINS + bx;
    if (z < cellMinZ[cXY]!) {
      cellMinZ[cXY] = z;
      cellMinZIdx[cXY] = i;
    }
    if (z > cellMaxZ[cXY]!) {
      cellMaxZ[cXY] = z;
      cellMaxZIdx[cXY] = i;
    }

    // Track blended joint-crease vertices (secondary bone weight >= 28/255)
    const o4 = i * 4;
    let s0 = o4,
      s1 = -1;
    for (let a = o4 + 1; a < o4 + 4; a++) {
      if (weights[a]! > weights[s0]!) {
        s1 = s0;
        s0 = a;
      } else if (s1 < 0 || weights[a]! > weights[s1]!) {
        s1 = a;
      }
    }
    if (s1 >= 0 && weights[s1]! >= 28) {
      const b0 = bones[s0]!,
        b1 = bones[s1]!;
      const pairKey = b0 < b1 ? (b0 << 8) | b1 : (b1 << 8) | b0;
      let rec = jointPairs.get(pairKey);
      if (!rec) {
        rec = {
          idx: new Int32Array(JOINT_DIRS).fill(-1),
          far: new Float32Array(JOINT_DIRS).fill(-Infinity),
        };
        jointPairs.set(pairKey, rec);
      }
      for (let d = 0; d < JOINT_DIRS; d++) {
        const hd = d * 4 * 3;
        const val =
          x * HULL_DIRECTIONS_64[hd]! + y * HULL_DIRECTIONS_64[hd + 1]! + z * HULL_DIRECTIONS_64[hd + 2]!;
        if (val > rec.far[d]!) {
          rec.far[d] = val;
          rec.idx[d] = i;
        }
      }
    }
  }
  selected.add(gMinX);
  selected.add(gMaxX);
  selected.add(gMinY);
  selected.add(gMaxY);
  selected.add(gMinZ);
  selected.add(gMaxZ);
  for (const idx of cellMinYIdx) if (idx >= 0) selected.add(idx);
  for (const idx of cellMaxYIdx) if (idx >= 0) selected.add(idx);
  for (const idx of cellMinXIdx) if (idx >= 0) selected.add(idx);
  for (const idx of cellMaxXIdx) if (idx >= 0) selected.add(idx);
  for (const idx of cellMinZIdx) if (idx >= 0) selected.add(idx);
  for (const idx of cellMaxZIdx) if (idx >= 0) selected.add(idx);
  for (const rec of jointPairs.values()) {
    for (const idx of rec.idx) if (idx >= 0) selected.add(idx);
  }

  const list: number[] = [];
  for (const i of selected) {
    if (i < 0) continue;
    list.push(p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!);
    for (let j = i * 4; j < i * 4 + 4; j++) {
      list.push(bones[j]! * 8, weights[j]! / 255);
    }
  }
  return new Float32Array(list);
}

function immediateContacts(
  header: NeutralMotionBodyHeader,
  p: Float32Array,
  bones: Uint8Array,
  weights: Uint8Array,
) {
  const slices = contactSlices(header, p, bones, weights);
  for (;;) {
    const result = slices.next();
    if (result.done) return result.value;
  }
}

// Bounded working set per morphology. Cache the pre-terrain motion only.
// Actor-local timing, strike constraints, flash and secondary springs stay live.
export class NeutralMotion {
  public readonly rig: AnalyzedCreatureRig;
  private readonly tracks = new Map<NeutralId, NeutralCachedTrack>();
  private contacts: Float32Array;
  private readonly scaleByBone: Float64Array;
  public readonly stride: number;
  public samples = 0;
  public hits = 0;

  constructor(
    public readonly header: NeutralMotionBodyHeader,
    pivots: Float32Array,
    p: Float32Array,
    bones: Uint8Array,
    weights: Uint8Array,
    prepared?: Float32Array,
  ) {
    this.rig = analyzeCreatureRig(header, pivots);
    this.stride = 8 * header.boneCount;

    this.scaleByBone = new Float64Array(header.boneCount);
    this.contacts = prepared ?? immediateContacts(header, p, bones, weights);
  }

  // Contact candidates must follow the current triangle set. Removed parts
  // retain an index range for brush replay, but must never prop the body up.
  public rebuildContacts(p: Float32Array, bones: Uint8Array, w: Float32Array, indices: ArrayLike<number>) {
    const visible = new Uint8Array(p.length / 3);
    for (let k = 0; k < indices.length; k++) visible[indices[k]] = 1;
    let count = 0;
    for (const s of visible) count += s;
    const pos = new Float32Array(count * 3),
      ids = new Uint8Array(count * 4),
      weights = new Uint8Array(count * 4);
    let j = 0;
    for (let i = 0; i < visible.length; i++)
      if (visible[i]) {
        for (let k = 0; k < 3; k++) pos[j * 3 + k] = p[3 * i + k];
        let max = 0,
          sum = 0;
        for (let k = 0; k < 4; k++) {
          ids[4 * j + k] = bones[4 * i + k];
          sum += weights[4 * j + k] = Math.round(255 * w[4 * i + k]);
          if (w[4 * i + k] > w[4 * i + max]) max = k;
        }
        weights[4 * j + max] += 255 - sum;
        j++;
      }
    this.contacts = immediateContacts(this.header, pos, ids, weights);
    this.tracks.clear();
  }
  public isGroundedOrSettleClip(clip: Pick<NeutralClip, 'id' | 'rootMode'>): boolean {
    return (
      clip.id === 'sleep' ||
      clip.id === 'death' ||
      clip.id === 'dust_roll' ||
      (clip.rootMode === 'grounded' && this.rig.footClusters.length > 0)
    );
  }

  public isSettleClip(clip: Pick<NeutralClip, 'id' | 'rootMode'>): boolean {
    return this.isGroundedOrSettleClip(clip);
  }

  /** Evaluates the exact uniform-scale 4-weight dual-quaternion Y coordinate matching `pv-creature-skin.chunk`. */
  public floorY(q: Float32Array): number {
    // A palette is immutable for this call. Thousands of contact influences
    // share just a few dozen bone lengths. Keep double precision for the
    // exact same DQS height, including tiny and non-unit rotations.
    const a = this.contacts,
      scales = this.scaleByBone;
    for (let bone = 0; bone < scales.length; bone++) {
      const j = bone * 8;
      scales[bone] = Math.hypot(q[j]!, q[j + 1]!, q[j + 2]!, q[j + 3]!);
    }
    let lowest = Infinity;
    for (let i = 0; i < a.length; i += 11) {
      let x = 0,
        y = 0,
        z = 0,
        w = 0,
        u = 0,
        v = 0,
        t = 0,
        s = 0;
      let wSum = 0,
        sSum = 0;
      let refX = 0,
        refY = 0,
        refZ = 0,
        refW = 1,
        hasRef = false;
      for (let k = i + 3; k < i + 11; k += 2) {
        const j = a[k]!;
        const wt = a[k + 1]!;
        if (!wt) continue;
        const qrx = q[j]!,
          qry = q[j + 1]!,
          qrz = q[j + 2]!,
          qrw = q[j + 3]!;
        const len = scales[j >>> 3]!;
        if (len <= 1e-6) continue;
        const inv = 1 / len;
        const ux = qrx * inv,
          uy = qry * inv,
          uz = qrz * inv,
          uw = qrw * inv;
        let m = wt;
        if (!hasRef) {
          refX = ux;
          refY = uy;
          refZ = uz;
          refW = uw;
          hasRef = true;
        } else if (ux * refX + uy * refY + uz * refZ + uw * refW < 0) {
          m = -m;
        }
        const f = m * inv;
        x += qrx * f;
        y += qry * f;
        z += qrz * f;
        w += qrw * f;
        u += q[j + 4]! * f;
        v += q[j + 5]! * f;
        t += q[j + 6]! * f;
        s += q[j + 7]! * f;
        wSum += wt;
        sSum += len * wt;
      }
      const effScale = wSum > 1e-6 ? sSum / wSum : 1;
      const px = a[i]! * effScale,
        py = a[i + 1]! * effScale,
        pz = a[i + 2]! * effScale;
      const delta =
        w * (z * px - x * pz) +
        z * (y * pz - z * py) -
        x * (x * py - y * px) +
        w * v -
        s * y +
        z * u -
        x * t;
      lowest = Math.min(lowest, py + (2 * delta) / Math.max(1e-9, x * x + y * y + z * z + w * w));
    }
    return lowest;
  }

  /**
   * Layer 7 Final Constraint for neutral poses: locks mount followers, seats wing hinges, and prevents
   * post-interpolation / post-wing-seat ground penetration (`y < 0`) without disturbing planted feet.
   */
  public applyFinalNeutralConstraints(
    palette: Float32Array,
    clip: Pick<NeutralClip, 'id' | 'rootMode'>,
  ): void {
    driveNeutralMountFollowers(this.header.rigTags?.neutralMounts, palette);
    seatWingPalettes(palette, this.header.rigTags?.wingSockets);
    if (!this.isGroundedOrSettleClip(clip)) return;
    const bottom = this.floorY(palette);
    if (Number.isFinite(bottom) && bottom < -1e-5) {
      const lift = -bottom;
      for (let b = 0; b < this.header.boneCount; b++) {
        applyDqsBoneDeltaAboutPivot(palette, b, 0, 0, 0, 0, 0, 0, 1, 0, lift, 0);
      }
    }
  }

  private solve(clip: NeutralClip, phase: number, out: Float32Array): void {
    applyNeutralActionToDqsPalette(this.rig, clip, phase, out);
    if (!out.every(Number.isFinite)) throw Error('Non-finite action ' + clip.id);
    // Seat wing hinges BEFORE computing floor contact so lowered wings never dip underground after seating!
    seatWingPalettes(out, this.header.rigTags?.wingSockets);
    const bottom = this.floorY(out);
    const settle = this.isSettleClip(clip);
    const lift = Number.isFinite(bottom) ? (settle ? -bottom : Math.max(0, -bottom)) : 0;
    if (lift) {
      for (let b = 0; b < this.header.boneCount; b++) {
        applyDqsBoneDeltaAboutPivot(out, b, 0, 0, 0, 0, 0, 0, 1, 0, lift, 0);
      }
    }
  }

  public sample(clip: NeutralClip, phase: number): NeutralCachedTrack {
    const loop = clip.loop;
    let t = this.tracks.get(clip.id);
    if (!t) {
      if (this.tracks.size >= 3) this.tracks.delete(this.tracks.keys().next().value as NeutralId);
      const count = Math.ceil(clip.durationSec * 30) + (loop ? 0 : 1);
      t = { data: new Float32Array(this.stride * count), ready: new Uint8Array(count), count };
      this.tracks.set(clip.id, t);
    }
    const k = Math.floor(
      (loop ? ((phase % 1) + 1) % 1 : Math.max(0, Math.min(1, phase))) * (loop ? t.count : t.count - 1),
    );
    for (let j = 0; j < 2; j++) {
      const f = loop ? (k + j) % t.count : Math.min(k + j, t.count - 1);
      if (t.ready[f]) {
        this.hits++;
        continue;
      }
      this.solve(
        clip,
        f / (loop ? t.count : t.count - 1),
        t.data.subarray(f * this.stride, (f + 1) * this.stride),
      );
      t.ready[f] = 1;
      this.samples++;
    }
    return t;
  }
}
