// UTF-8. Clean-Room Industrial Rigged & Animated Binary glTF 2.0 (`.glb`) Exporter.
//
// Zero DOM / Zero FileReader / Zero Canvas dependencies — runs identically in Browsers,
// Web Workers, Node 22 Headless CLI, and CaaS Servers!
//
// Capabilities:
// 1. Exports true `SkinnedMesh` + `Skeleton` (`inverseBindMatrices`, `JOINTS_0`, `WEIGHTS_0`)
// 2. Exports multiple `AnimationClip` tracks with automatic shortest-arc quaternion hemisphere
//    continuity (`dot(q_k, q_{k-1}) >= 0`) and strict glTF 2.0 accessor `min`/`max` bounds
// 3. Mathematically exact target-engine coordinate conversion via SO(3) similarity conjugation
//    (`threejs` / `unity` / `godot` Y-up meters, `unreal` Z-up centimeters, or `raw-zup`)
// 4. Built-in lossless PNG texture embedding (baseColor, tangent normal, packed ORM)
// 5. Built-in Clean-Room automatic skinning weight binder & topology-agnostic procedural
//    Idle / Walk / Run / Attack clip synthesizer for arbitrary 0/2/4/6/N-limb creatures

import { Matrix4, Quaternion, Vector3 } from 'three';
import { zlibSync } from 'three/addons/libs/fflate.module.js';
import { PNG_SIGNATURE, makePngChunk } from '@monster-world/engine-core/binary/png-chunks';
import { downloadBytes } from '@monster-world/engine-core/runtime/BrowserIO';
import { computeAreaWeightedNormals } from '@monster-world/engine-math/MeshProcessing';

export type TargetEngineCoordSystem = 'threejs' | 'unity' | 'godot' | 'unreal' | 'raw-zup';

export type RiggedBoneKind =
  | 'root'
  | 'spine'
  | 'neck'
  | 'head'
  | 'tail'
  | 'leg'
  | 'arm'
  | 'wing'
  | 'other';

export interface RiggedGlbBoneSpec {
  readonly name: string;
  /** Index of parent bone in the `bones` array, or `-1` for the single root bone. */
  readonly parentIndex: number;
  /** Bind-pose LOCAL translation relative to parent bone (in source Z-up meters). */
  readonly localPosition: readonly [number, number, number];
  /** Bind-pose LOCAL rotation quaternion `[x, y, z, w]` (defaults to identity `[0,0,0,1]`). */
  readonly localRotation?: readonly [number, number, number, number];
  /** Bind-pose LOCAL scale `[sx, sy, sz]` (defaults to `[1,1,1]`). */
  readonly localScale?: readonly [number, number, number];
  /** Optional anatomical role metadata used by `synthesizeProceduralGlbClips`. */
  readonly kind?: RiggedBoneKind;
  readonly side?: 'center' | 'left' | 'right';
  /** 0-based order along a limb/spine/tail chain (e.g. 0=hip/shoulder, 1=knee/elbow, 2=ankle/wrist). */
  readonly chainIndex?: number;
  /** Pair/group index for multi-legged creatures (0=front pair, 1=mid pair, 2=rear pair). */
  readonly limbGroupIndex?: number;
  /** Optional capsule influence radius (meters) used by `computeAutomaticSkinWeights`. */
  readonly influenceRadius?: number;
}

export interface RiggedGlbRgbaImage {
  readonly width: number;
  readonly height: number;
  /** Tightly packed RGBA8 bytes (`width * height * 4`), top-to-bottom row order. */
  readonly rgba: Uint8Array;
  readonly name?: string;
}

export interface RiggedGlbMaterialSpec {
  readonly name?: string;
  /** Linear RGBA base color multiplier `[r, g, b, a]` in `[0, 1]`. */
  readonly baseColorFactor?: readonly [number, number, number, number];
  readonly metallicFactor?: number;
  readonly roughnessFactor?: number;
  readonly emissiveFactor?: readonly [number, number, number];
  readonly doubleSided?: boolean;
  readonly baseColorImage?: RiggedGlbRgbaImage;
  readonly normalImage?: RiggedGlbRgbaImage;
  /** glTF 2.0 ORM image: R=AmbientOcclusion, G=Roughness, B=Metalness. */
  readonly ormImage?: RiggedGlbRgbaImage;
}

export interface RiggedGlbMeshInput {
  readonly name: string;
  /** Bind-pose vertex positions in source Z-up meters (`3 * vertexCount`). */
  readonly positions: Float32Array;
  /** Bind-pose unit vertex normals (`3 * vertexCount`). Auto-computed if omitted. */
  readonly normals?: Float32Array;
  /** Optional UV0 coordinates (`2 * vertexCount`). */
  readonly uvs?: Float32Array;
  /** Linear vertex pigments in normalized RGBA8, four bytes per vertex. */
  readonly colors?: Uint8Array;
  /** Triangle indices (`3 * triangleCount`). */
  readonly indices: Uint32Array | Uint16Array;
  /** Optional 4-bone joint indices (`4 * vertexCount`). Auto-bound if omitted. */
  readonly skinIndices?: Uint16Array;
  /** Optional normalized 4-bone skin weights (`4 * vertexCount`). Auto-bound if omitted. */
  readonly skinWeights?: Float32Array;
  readonly material?: RiggedGlbMaterialSpec;
}

export interface RiggedGlbBoneTrack {
  readonly boneIndex: number;
  /** Strictly increasing keyframe timestamps in seconds (`>= 0`). */
  readonly times: Float32Array;
  /** Optional LOCAL translation keyframes (`3 * times.length`, source Z-up meters). */
  readonly translations?: Float32Array;
  /** Optional LOCAL rotation quaternion keyframes `[x,y,z,w]` (`4 * times.length`, source Z-up). */
  readonly rotations?: Float32Array;
  /** Optional LOCAL scale keyframes (`3 * times.length`). */
  readonly scales?: Float32Array;
}

export interface RiggedGlbClipSpec {
  readonly name: string;
  readonly tracks: readonly RiggedGlbBoneTrack[];
}

export interface RiggedGlbExportOptions {
  readonly name?: string;
  readonly targetEngine?: TargetEngineCoordSystem;
  /** Shift root & vertices so the lowest bind-pose vertex rests cleanly on ground `0`. Default: `true`. */
  readonly groundToZero?: boolean;
  /** Auto-synthesize Idle/Walk/Run/Attack clips when `clips` is omitted and `autoClips` is true. */
  readonly autoClips?: boolean;
  readonly clips?: readonly RiggedGlbClipSpec[];
  readonly generator?: string;
}

export interface RiggedGlbExportResult {
  readonly bytes: ArrayBuffer;
  readonly byteLength: number;
  readonly meshCount: number;
  readonly boneCount: number;
  readonly clipCount: number;
  readonly clipNames: readonly string[];
  readonly targetEngine: TargetEngineCoordSystem;
  readonly textureCount: number;
}

export interface InspectedGlbSummary {
  readonly magic: number;
  readonly version: number;
  readonly declaredLength: number;
  readonly actualLength: number;
  readonly json: Record<string, unknown>;
  readonly binByteLength: number;
  readonly meshCount: number;
  readonly skinCount: number;
  readonly jointCount: number;
  readonly animationNames: readonly string[];
  readonly textureCount: number;
  readonly materialCount: number;
  readonly errors: readonly string[];
}

// ============================================================================
// Pure-TS Lossless PNG Encoder (RFC 1950 + RFC 1951 Stored DEFLATE + ISO 15948)
// Zero DOM / Zero Node-only imports — identical output in Browser, Worker & Node
// ============================================================================

export function encodeRgbaToPng(image: RiggedGlbRgbaImage): Uint8Array {
  const { width, height, rgba } = image;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new RangeError(`Invalid PNG dimensions: ${width}x${height}`);
  }
  if (rgba.byteLength !== width * height * 4) {
    throw new RangeError(`RGBA byte length mismatch: expected ${width * height * 4}, got ${rgba.byteLength}`);
  }

  const rowStride = width * 4;
  const raw = new Uint8Array(height * (1 + rowStride));
  for (let y = 0; y < height; y++) {
    const dst = y * (1 + rowStride);
    raw[dst] = 0; // Filter type 0 (None)
    raw.set(rgba.subarray(y * rowStride, (y + 1) * rowStride), dst + 1);
  }

  const zlib = zlibSync(raw, { level: 6 });

  const ihdrPayload = new Uint8Array(13);
  const ihdrView = new DataView(ihdrPayload.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdrPayload[8] = 8; // bit depth
  ihdrPayload[9] = 6; // color type RGBA
  ihdrPayload[10] = 0;
  ihdrPayload[11] = 0;
  ihdrPayload[12] = 0;

  const ihdr = makePngChunk('IHDR', ihdrPayload);
  const idat = makePngChunk('IDAT', zlib);
  const iend = makePngChunk('IEND', new Uint8Array(0));

  const png = new Uint8Array(PNG_SIGNATURE.length + ihdr.length + idat.length + iend.length);
  let off = 0;
  png.set(PNG_SIGNATURE, off); off += PNG_SIGNATURE.length;
  png.set(ihdr, off); off += ihdr.length;
  png.set(idat, off); off += idat.length;
  png.set(iend, off);
  return png;
}

// ============================================================================
// Coordinate Basis Transform (Z-up meters -> Target Engine Space via SO(3))
// ============================================================================

interface CoordTransform {
  readonly yUp: boolean;
  readonly scale: number;
  readonly qConv: Quaternion;
  readonly qConvInv: Quaternion;
}

function createCoordTransform(target: TargetEngineCoordSystem): CoordTransform {
  const yUp = target === 'threejs' || target === 'unity' || target === 'godot';
  const scale = target === 'unreal' ? 100 : 1;
  // R_x(-90°): (x, y, z) -> (x, z, -y), proper rotation with det = +1 preserving triangle winding
  const qConv = yUp
    ? new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2)
    : new Quaternion(0, 0, 0, 1);
  const qConvInv = qConv.clone().invert();
  return { yUp, scale, qConv, qConvInv };
}

function transformPoint(
  x: number,
  y: number,
  z: number,
  xf: CoordTransform,
): [number, number, number] {
  if (xf.yUp) return [x * xf.scale, z * xf.scale, -y * xf.scale];
  return [x * xf.scale, y * xf.scale, z * xf.scale];
}

function transformNormal(
  nx: number,
  ny: number,
  nz: number,
  xf: CoordTransform,
): [number, number, number] {
  const tx = nx;
  const ty = xf.yUp ? nz : ny;
  const tz = xf.yUp ? -ny : nz;
  const len = Math.hypot(tx, ty, tz);
  if (len < 1e-12) return xf.yUp ? [0, 1, 0] : [0, 0, 1];
  return [tx / len, ty / len, tz / len];
}

/** SO(3) similarity conjugation: q' = qConv * q * qConv^-1 (keeps identity = identity). */
function conjugateQuat(
  qx: number,
  qy: number,
  qz: number,
  qw: number,
  xf: CoordTransform,
  out = new Quaternion(),
): Quaternion {
  out.set(qx, qy, qz, qw);
  const mag = out.length();
  if (mag < 1e-12) out.set(0, 0, 0, 1);
  else out.normalize();
  if (!xf.yUp) return out;
  return out.premultiply(xf.qConv).multiply(xf.qConvInv).normalize();
}

// ============================================================================
// Clean-Room Geometry Helpers & Automatic Skinning Weight Binder
// ============================================================================

function computeSmoothNormals(positions: Float32Array, indices: Uint32Array | Uint16Array): Float32Array {
  const normals = computeAreaWeightedNormals(positions, indices);
  for (let o = 0; o + 2 < normals.length; o += 3) {
    if (normals[o] === 0 && normals[o + 1] === 0 && normals[o + 2] === 0) {
      normals[o + 2] = 1;
    }
  }
  return normals;
}

function computeBindWorldMatricesSource(bones: readonly RiggedGlbBoneSpec[]): Matrix4[] {
  const world: Matrix4[] = new Array(bones.length);
  const local = new Matrix4();
  const pos = new Vector3();
  const rot = new Quaternion();
  const scl = new Vector3();

  for (let i = 0; i < bones.length; i++) {
    const b = bones[i]!;
    if (b.parentIndex >= i || b.parentIndex < -1) {
      throw new RangeError(`Bones must be topologically sorted (parentIndex < index): bone[${i}] "${b.name}" has parentIndex=${b.parentIndex}`);
    }
    pos.set(b.localPosition[0], b.localPosition[1], b.localPosition[2]);
    if (b.localRotation) rot.set(b.localRotation[0], b.localRotation[1], b.localRotation[2], b.localRotation[3]).normalize();
    else rot.identity();
    if (b.localScale) scl.set(b.localScale[0], b.localScale[1], b.localScale[2]);
    else scl.set(1, 1, 1);
    local.compose(pos, rot, scl);
    world[i] = b.parentIndex >= 0
      ? new Matrix4().multiplyMatrices(world[b.parentIndex]!, local)
      : local.clone();
  }
  return world;
}

function pointToSegmentDistSq(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
): number {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const abLenSq = abx * abx + aby * aby + abz * abz;
  const t = abLenSq > 1e-12 ? Math.max(0, Math.min(1, (apx * abx + apy * aby + apz * abz) / abLenSq)) : 0;
  const dx = apx - abx * t;
  const dy = apy - aby * t;
  const dz = apz - abz * t;
  return dx * dx + dy * dy + dz * dz;
}

/**
 * Clean-Room Automatic Top-4 Skinning Weight Binder.
 * Computes smooth inverse-distance capsule weights for arbitrary skeletal topologies
 * and strictly normalizes weights to a partition of unity (`sum(w) === 1.0`).
 */
export function computeAutomaticSkinWeights(
  positions: Float32Array,
  bones: readonly RiggedGlbBoneSpec[],
  falloffPower = 2.6,
): { skinIndices: Uint16Array; skinWeights: Float32Array } {
  const vCount = Math.floor(positions.length / 3);
  const bCount = bones.length;
  if (bCount === 0) throw new RangeError('computeAutomaticSkinWeights requires at least 1 bone');

  const worldMats = computeBindWorldMatricesSource(bones);
  const origins = worldMats.map((m) => new Vector3().setFromMatrixPosition(m));
  const children: number[][] = Array.from({ length: bCount }, () => []);
  for (let i = 0; i < bCount; i++) {
    const p = bones[i]!.parentIndex;
    if (p >= 0) children[p]!.push(i);
  }

  // Build representative segment [A, B] per bone
  const segA = new Float32Array(bCount * 3);
  const segB = new Float32Array(bCount * 3);
  const radii = new Float32Array(bCount);
  for (let i = 0; i < bCount; i++) {
    const o = origins[i]!;
    segA[i * 3] = o.x; segA[i * 3 + 1] = o.y; segA[i * 3 + 2] = o.z;
    const kids = children[i]!;
    if (kids.length > 0) {
      let cx = 0, cy = 0, cz = 0;
      for (const k of kids) {
        cx += origins[k]!.x; cy += origins[k]!.y; cz += origins[k]!.z;
      }
      segB[i * 3] = cx / kids.length;
      segB[i * 3 + 1] = cy / kids.length;
      segB[i * 3 + 2] = cz / kids.length;
    } else if (bones[i]!.parentIndex >= 0) {
      const po = origins[bones[i]!.parentIndex]!;
      segB[i * 3] = o.x + (o.x - po.x) * 0.45;
      segB[i * 3 + 1] = o.y + (o.y - po.y) * 0.45;
      segB[i * 3 + 2] = o.z + (o.z - po.z) * 0.45;
    } else {
      segB[i * 3] = o.x; segB[i * 3 + 1] = o.y; segB[i * 3 + 2] = o.z;
    }
    radii[i] = Math.max(0.03, bones[i]!.influenceRadius ?? 0.14);
  }

  const skinIndices = new Uint16Array(vCount * 4);
  const skinWeights = new Float32Array(vCount * 4);
  const topIdx = new Int32Array(4);
  const topW = new Float64Array(4);

  for (let v = 0; v < vCount; v++) {
    const px = positions[v * 3]!;
    const py = positions[v * 3 + 1]!;
    const pz = positions[v * 3 + 2]!;
    topIdx.fill(0);
    topW.fill(0);

    for (let b = 0; b < bCount; b++) {
      const dSq = pointToSegmentDistSq(
        px, py, pz,
        segA[b * 3]!, segA[b * 3 + 1]!, segA[b * 3 + 2]!,
        segB[b * 3]!, segB[b * 3 + 1]!, segB[b * 3 + 2]!,
      );
      const r = radii[b]!;
      const normDist = Math.sqrt(dSq) / r;
      const w = 1 / Math.pow(normDist + 0.08, falloffPower);

      // Insertion into fixed Top-4 slots
      let minSlot = 0;
      for (let s = 1; s < 4; s++) {
        if (topW[s]! < topW[minSlot]!) minSlot = s;
      }
      if (w > topW[minSlot]!) {
        topW[minSlot] = w;
        topIdx[minSlot] = b;
      }
    }

    let sum = topW[0]! + topW[1]! + topW[2]! + topW[3]!;
    if (sum <= 1e-12) {
      skinIndices[v * 4] = 0;
      skinWeights[v * 4] = 1;
    } else {
      const inv = 1 / sum;
      let w0 = Math.fround(topW[0]! * inv);
      let w1 = Math.fround(topW[1]! * inv);
      let w2 = Math.fround(topW[2]! * inv);
      let w3 = Math.max(0, Math.fround(1 - (w0 + w1 + w2)));
      const renorm = w0 + w1 + w2 + w3;
      if (renorm > 0) {
        w0 /= renorm; w1 /= renorm; w2 /= renorm; w3 /= renorm;
      }
      skinIndices[v * 4] = topIdx[0]!;
      skinIndices[v * 4 + 1] = topIdx[1]!;
      skinIndices[v * 4 + 2] = topIdx[2]!;
      skinIndices[v * 4 + 3] = topIdx[3]!;
      skinWeights[v * 4] = w0;
      skinWeights[v * 4 + 1] = w1;
      skinWeights[v * 4 + 2] = w2;
      skinWeights[v * 4 + 3] = w3;
    }
  }

  return { skinIndices, skinWeights };
}

// ============================================================================
// Topology-Agnostic Procedural Animation Clip Synthesizer (Idle/Walk/Run/Attack)
// ============================================================================

function inferBoneKind(bone: RiggedGlbBoneSpec, index: number): RiggedBoneKind {
  if (bone.kind) return bone.kind;
  if (index === 0 || bone.parentIndex < 0) return 'root';
  const n = bone.name.toLowerCase();
  if (n.includes('head') || n.includes('jaw')) return 'head';
  if (n.includes('neck')) return 'neck';
  if (n.includes('tail')) return 'tail';
  if (n.includes('wing')) return 'wing';
  if (n.includes('leg') || n.includes('hip') || n.includes('knee') || n.includes('ankle') || n.includes('foot')) return 'leg';
  if (n.includes('arm') || n.includes('shoulder') || n.includes('elbow') || n.includes('hand')) return 'arm';
  if (n.includes('spine') || n.includes('pelvis') || n.includes('chest') || n.includes('torso')) return 'spine';
  return 'other';
}

function inferBoneSide(bone: RiggedGlbBoneSpec): 'center' | 'left' | 'right' {
  if (bone.side) return bone.side;
  const n = bone.name.toLowerCase();
  if (/(?:^|_|\b)(?:l|left)(?:_|\b|$)/.test(n)) return 'left';
  if (/(?:^|_|\b)(?:r|right)(?:_|\b|$)/.test(n)) return 'right';
  if (bone.localPosition[0] < -0.02) return 'left';
  if (bone.localPosition[0] > 0.02) return 'right';
  return 'center';
}

function writeLoopTrack(
  boneIndex: number,
  bone: RiggedGlbBoneSpec,
  frameCount: number,
  duration: number,
  sampleDelta: (u: number, outPos: Vector3, outEulerPitchYawRoll: Vector3) => void,
): RiggedGlbBoneTrack {
  const times = new Float32Array(frameCount);
  const translations = new Float32Array(frameCount * 3);
  const rotations = new Float32Array(frameCount * 4);

  const basePos = new Vector3(bone.localPosition[0], bone.localPosition[1], bone.localPosition[2]);
  const baseRot = bone.localRotation
    ? new Quaternion(bone.localRotation[0], bone.localRotation[1], bone.localRotation[2], bone.localRotation[3]).normalize()
    : new Quaternion();

  const dPos = new Vector3();
  const dAngles = new Vector3();
  const qPitch = new Quaternion();
  const qYaw = new Quaternion();
  const qRoll = new Quaternion();
  const qDelta = new Quaternion();
  const qOut = new Quaternion();
  const prevQ = new Quaternion();

  const axisX = new Vector3(1, 0, 0);
  const axisY = new Vector3(0, 1, 0);
  const axisZ = new Vector3(0, 0, 1);

  for (let f = 0; f < frameCount; f++) {
    const u = f === frameCount - 1 ? 0 : f / (frameCount - 1); // exact loop closure at end frame
    times[f] = (f / (frameCount - 1)) * duration;

    dPos.set(0, 0, 0);
    dAngles.set(0, 0, 0);
    sampleDelta(u, dPos, dAngles);

    translations[f * 3] = basePos.x + dPos.x;
    translations[f * 3 + 1] = basePos.y + dPos.y;
    translations[f * 3 + 2] = basePos.z + dPos.z;

    // Z-up: X=pitch, Z=yaw, Y=roll
    qPitch.setFromAxisAngle(axisX, dAngles.x);
    qYaw.setFromAxisAngle(axisZ, dAngles.y);
    qRoll.setFromAxisAngle(axisY, dAngles.z);
    qDelta.copy(qYaw).multiply(qPitch).multiply(qRoll);
    qOut.copy(baseRot).multiply(qDelta).normalize();

    if (f > 0 && qOut.dot(prevQ) < 0) {
      qOut.set(-qOut.x, -qOut.y, -qOut.z, -qOut.w);
    }
    prevQ.copy(qOut);

    rotations[f * 4] = qOut.x;
    rotations[f * 4 + 1] = qOut.y;
    rotations[f * 4 + 2] = qOut.z;
    rotations[f * 4 + 3] = qOut.w;
  }

  return { boneIndex, times, translations, rotations };
}

/**
 * Automatically synthesizes 4 smooth, seamless looping procedural animation clips
 * (`Idle`, `Walk`, `Run`, `Attack`) for ANY creature bone hierarchy (0/2/4/6/N legs, wings, tail).
 */
export function synthesizeProceduralGlbClips(
  bones: readonly RiggedGlbBoneSpec[],
  fps = 30,
): RiggedGlbClipSpec[] {
  const meta = bones.map((b, i) => ({
    bone: b,
    index: i,
    kind: inferBoneKind(b, i),
    side: inferBoneSide(b),
    chain: b.chainIndex ?? 0,
    group: b.limbGroupIndex ?? 0,
  }));

  const buildClip = (
    name: string,
    duration: number,
    evaluator: (
      m: (typeof meta)[number],
      u: number,
      outPos: Vector3,
      outAngles: Vector3,
    ) => void,
  ): RiggedGlbClipSpec => {
    const frames = Math.max(8, Math.round(duration * fps) + 1);
    const tracks = meta.map((m) =>
      writeLoopTrack(m.index, m.bone, frames, duration, (u, p, a) => evaluator(m, u, p, a)),
    );
    return { name, tracks };
  };

  const TWO_PI = Math.PI * 2;

  const idle = buildClip('Idle', 2.4, (m, u, p, a) => {
    const ph = u * TWO_PI;
    const sideSign = m.side === 'right' ? 1 : m.side === 'left' ? -1 : 0;
    switch (m.kind) {
      case 'root':
        p.z = Math.sin(ph) * 0.018;
        a.x = Math.sin(ph) * 0.025;
        break;
      case 'spine':
        a.x = Math.sin(ph - m.chain * 0.35) * 0.035;
        break;
      case 'neck':
      case 'head':
        a.x = Math.sin(ph - 0.5) * 0.05;
        a.y = Math.sin(ph * 0.5) * 0.08;
        break;
      case 'tail':
        a.y = Math.sin(ph - m.chain * 0.7) * (0.12 + m.chain * 0.04);
        a.x = Math.cos(ph - m.chain * 0.5) * 0.05;
        break;
      case 'wing':
        a.z = sideSign * Math.sin(ph) * 0.09;
        break;
      case 'arm':
        a.x = Math.sin(ph + sideSign * 0.4) * 0.05;
        break;
      default:
        break;
    }
  });

  const walk = buildClip('Walk', 1.2, (m, u, p, a) => {
    const ph = u * TWO_PI;
    const sideSign = m.side === 'right' ? 1 : m.side === 'left' ? -1 : 0;
    const limbPh = ph + (m.group * 0.5 + (m.side === 'right' ? 0.5 : 0)) * TWO_PI;
    switch (m.kind) {
      case 'root':
        p.z = Math.abs(Math.sin(ph)) * 0.045;
        a.z = Math.sin(ph) * 0.045;
        a.y = Math.cos(ph) * 0.05;
        break;
      case 'spine':
        a.y = Math.sin(ph - m.chain * 0.55) * 0.07;
        a.x = Math.cos(ph * 2 - m.chain * 0.3) * 0.03;
        break;
      case 'neck':
      case 'head':
        a.x = Math.sin(ph * 2 - 0.4) * 0.06;
        a.y = -Math.sin(ph) * 0.06;
        break;
      case 'tail':
        a.y = Math.sin(ph - m.chain * 0.85) * (0.18 + m.chain * 0.05);
        break;
      case 'leg':
        if (m.chain === 0) {
          a.x = Math.sin(limbPh) * 0.42;
        } else {
          a.x = Math.max(0, -Math.cos(limbPh)) * 0.52;
        }
        break;
      case 'arm':
        a.x = -Math.sin(limbPh) * 0.30;
        break;
      case 'wing':
        a.z = sideSign * (0.12 + Math.sin(ph) * 0.14);
        break;
      default:
        break;
    }
  });

  const run = buildClip('Run', 0.72, (m, u, p, a) => {
    const ph = u * TWO_PI;
    const sideSign = m.side === 'right' ? 1 : m.side === 'left' ? -1 : 0;
    const limbPh = ph + (m.group * 0.42 + (m.side === 'right' ? 0.16 : 0)) * TWO_PI;
    switch (m.kind) {
      case 'root':
        p.z = Math.sin(ph) * 0.085;
        a.x = 0.08 + Math.cos(ph) * 0.09;
        break;
      case 'spine':
        a.x = Math.sin(ph - m.chain * 0.5) * 0.14;
        break;
      case 'neck':
      case 'head':
        a.x = -0.06 + Math.sin(ph - 0.8) * 0.11;
        break;
      case 'tail':
        a.x = Math.sin(ph - m.chain * 0.75) * 0.22;
        break;
      case 'leg':
        if (m.chain === 0) {
          a.x = Math.sin(limbPh) * 0.68;
        } else {
          a.x = Math.max(0, -Math.cos(limbPh)) * 0.82;
        }
        break;
      case 'arm':
        a.x = -Math.sin(limbPh) * 0.55;
        break;
      case 'wing':
        a.z = sideSign * Math.sin(ph) * 0.62;
        a.x = Math.cos(ph) * 0.16;
        break;
      default:
        break;
    }
  });

  const attack = buildClip('Attack', 0.96, (m, u, p, a) => {
    // Wind-up [0..0.35], Explosive Strike [0.35..0.58], Follow-through recovery [0.58..1.0]
    let strike = 0;
    if (u < 0.35) {
      strike = -Math.sin((u / 0.35) * Math.PI * 0.5) * 0.65;
    } else if (u < 0.58) {
      const k = (u - 0.35) / 0.23;
      strike = -0.65 + 1.65 * Math.sin(k * Math.PI * 0.5);
    } else {
      const k = (u - 0.58) / 0.42;
      strike = Math.cos(k * Math.PI * 0.5);
    }
    const sideSign = m.side === 'right' ? 1 : m.side === 'left' ? -1 : 0;
    switch (m.kind) {
      case 'root':
        p.y = -strike * 0.14;
        p.z = Math.max(0, -strike) * 0.06;
        a.x = strike * 0.16;
        break;
      case 'spine':
        a.x = strike * 0.20;
        break;
      case 'neck':
      case 'head':
        a.x = strike * 0.32;
        break;
      case 'arm':
        a.x = strike * (0.55 + sideSign * 0.15);
        a.y = -sideSign * strike * 0.35;
        break;
      case 'wing':
        a.z = sideSign * (-0.35 + strike * 0.72);
        break;
      case 'tail':
        a.x = -strike * 0.24;
        break;
      default:
        break;
    }
  });

  return [idle, walk, run, attack];
}

// ============================================================================
// Binary glTF 2.0 (`.glb`) Assembler
// ============================================================================

interface BufferChunkEntry {
  readonly bytes: Uint8Array;
  readonly byteOffset: number;
  readonly byteLength: number;
}

class BinaryChunkBuilder {
  private readonly chunks: BufferChunkEntry[] = [];
  private offset = 0;

  append(bytes: Uint8Array): { byteOffset: number; byteLength: number } {
    const pad = (4 - (this.offset & 3)) & 3;
    if (pad > 0) {
      this.chunks.push({ bytes: new Uint8Array(pad), byteOffset: this.offset, byteLength: pad });
      this.offset += pad;
    }
    const byteOffset = this.offset;
    const byteLength = bytes.byteLength;
    this.chunks.push({ bytes, byteOffset, byteLength });
    this.offset += byteLength;
    return { byteOffset, byteLength };
  }

  finish(): Uint8Array {
    const pad = (4 - (this.offset & 3)) & 3;
    const total = this.offset + pad;
    const out = new Uint8Array(total);
    for (const c of this.chunks) out.set(c.bytes, c.byteOffset);
    return out;
  }
}

function minMaxVec(arr: Float32Array, stride: number): { min: number[]; max: number[] } {
  const min = new Array<number>(stride).fill(Infinity);
  const max = new Array<number>(stride).fill(-Infinity);
  for (let i = 0; i < arr.length; i += stride) {
    for (let k = 0; k < stride; k++) {
      const v = arr[i + k]!;
      if (v < min[k]!) min[k] = v;
      if (v > max[k]!) max[k] = v;
    }
  }
  return { min, max };
}

/**
 * Exports a rigged, animated, PBR-textured creature into a strictly compliant Binary glTF 2.0 (`.glb`).
 * Runs with zero DOM dependencies across Node 22 CLI, Web Workers, CaaS servers, and Browsers.
 */
export function exportRiggedCreatureToGlb(
  bones: readonly RiggedGlbBoneSpec[],
  meshes: readonly RiggedGlbMeshInput[],
  options: RiggedGlbExportOptions = {},
): RiggedGlbExportResult {
  if (bones.length === 0) throw new RangeError('exportRiggedCreatureToGlb requires at least 1 bone');
  if (meshes.length === 0) throw new RangeError('exportRiggedCreatureToGlb requires at least 1 mesh');

  const targetEngine: TargetEngineCoordSystem = options.targetEngine ?? 'threejs';
  const xf = createCoordTransform(targetEngine);
  const groundToZero = options.groundToZero ?? true;
  const rootName = options.name ?? 'MonsterWorldCreature';

  // 1. Compute ground shift in target coordinate space
  let minUp = Infinity;
  if (groundToZero) {
    for (const m of meshes) {
      for (let i = 0; i + 2 < m.positions.length; i += 3) {
        const [, ty, tz] = transformPoint(m.positions[i]!, m.positions[i + 1]!, m.positions[i + 2]!, xf);
        const upCoord = xf.yUp ? ty : tz;
        if (upCoord < minUp) minUp = upCoord;
      }
    }
  }
  const groundShift = groundToZero && Number.isFinite(minUp) ? -minUp : 0;

  // 2. Transform skeleton to target coordinate system and compute world bind + inverseBindMatrices
  const rootNodeIndex = 0;
  const firstJointNode = 1;
  const boneCount = bones.length;

  const jointLocalT: [number, number, number][] = [];
  const jointLocalR: [number, number, number, number][] = [];
  const jointLocalS: [number, number, number][] = [];
  const jointChildren: number[][] = Array.from({ length: boneCount }, () => []);
  const jointWorldMats: Matrix4[] = new Array(boneCount);

  const tmpPos = new Vector3();
  const tmpQuat = new Quaternion();
  const tmpScl = new Vector3();
  const tmpMat = new Matrix4();

  for (let i = 0; i < boneCount; i++) {
    const b = bones[i]!;
    if (b.parentIndex >= i || b.parentIndex < -1) {
      throw new RangeError(`Bone "${b.name}" at index ${i} must follow its parent (${b.parentIndex})`);
    }
    const [tx, ty, tz] = transformPoint(b.localPosition[0], b.localPosition[1], b.localPosition[2], xf);
    const shifted: [number, number, number] = b.parentIndex < 0
      ? [tx, xf.yUp ? ty + groundShift : ty, xf.yUp ? tz : tz + groundShift]
      : [tx, ty, tz];
    jointLocalT.push(shifted);

    const qr = b.localRotation ?? [0, 0, 0, 1];
    conjugateQuat(qr[0], qr[1], qr[2], qr[3], xf, tmpQuat);
    jointLocalR.push([tmpQuat.x, tmpQuat.y, tmpQuat.z, tmpQuat.w]);

    const sc = b.localScale ?? [1, 1, 1];
    jointLocalS.push([sc[0], sc[1], sc[2]]);

    if (b.parentIndex >= 0) jointChildren[b.parentIndex]!.push(firstJointNode + i);

    tmpPos.set(shifted[0], shifted[1], shifted[2]);
    tmpScl.set(sc[0], sc[1], sc[2]);
    tmpMat.compose(tmpPos, tmpQuat, tmpScl);
    jointWorldMats[i] = b.parentIndex >= 0
      ? new Matrix4().multiplyMatrices(jointWorldMats[b.parentIndex]!, tmpMat)
      : tmpMat.clone();
  }

  const ibmData = new Float32Array(boneCount * 16);
  const invMat = new Matrix4();
  for (let i = 0; i < boneCount; i++) {
    invMat.copy(jointWorldMats[i]!).invert();
    ibmData.set(invMat.elements, i * 16);
  }

  const bin = new BinaryChunkBuilder();
  const bufferViews: Record<string, unknown>[] = [];
  const accessors: Record<string, unknown>[] = [];
  const images: Record<string, unknown>[] = [];
  const textures: Record<string, unknown>[] = [];
  const samplers: Record<string, unknown>[] = [];
  const materials: Record<string, unknown>[] = [];
  const gltfMeshes: Record<string, unknown>[] = [];
  const gltfNodes: Record<string, unknown>[] = [];

  const pushView = (bytes: Uint8Array, target?: number): number => {
    const { byteOffset, byteLength } = bin.append(bytes);
    const view: Record<string, unknown> = { buffer: 0, byteOffset, byteLength };
    if (target !== undefined) view.target = target;
    bufferViews.push(view);
    return bufferViews.length - 1;
  };

  const pushAccessor = (
    bufferView: number,
    componentType: number,
    count: number,
    type: 'SCALAR' | 'VEC2' | 'VEC3' | 'VEC4' | 'MAT4',
    bounds?: { min: number[]; max: number[] },
  ): number => {
    const acc: Record<string, unknown> = { bufferView, componentType, count, type };
    if (bounds) {
      acc.min = bounds.min;
      acc.max = bounds.max;
    }
    accessors.push(acc);
    return accessors.length - 1;
  };

  const embedded = new WeakMap<RiggedGlbRgbaImage, number>();
  const embedTexture = (img: RiggedGlbRgbaImage): number => {
    const previous=embedded.get(img);
    if(previous!==undefined)return previous;
    if (samplers.length === 0) {
      samplers.push({ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 });
    }
    const pngBytes = encodeRgbaToPng(img);
    const bv = pushView(pngBytes);
    const imageIndex = images.length;
    images.push({ name: img.name ?? `tex_${imageIndex}`, bufferView: bv, mimeType: 'image/png' });
    const texIndex = textures.length;
    textures.push({ sampler: 0, source: imageIndex });
    embedded.set(img,texIndex);
    return texIndex;
  };

  // Root node placeholder (children filled once mesh node indices are known)
  const rootChildren: number[] = [firstJointNode];
  gltfNodes.push({ name: rootName, children: rootChildren });

  // Joint nodes
  const jointNodeIndices: number[] = [];
  for (let i = 0; i < boneCount; i++) {
    const nodeIdx = firstJointNode + i;
    jointNodeIndices.push(nodeIdx);
    const nodeDef: Record<string, unknown> = {
      name: bones[i]!.name,
      translation: jointLocalT[i],
      rotation: jointLocalR[i],
    };
    const sc = jointLocalS[i]!;
    if (sc[0] !== 1 || sc[1] !== 1 || sc[2] !== 1) nodeDef.scale = sc;
    if (jointChildren[i]!.length > 0) nodeDef.children = jointChildren[i];
    gltfNodes.push(nodeDef);
  }

  // Skin IBM accessor
  const ibmView = pushView(new Uint8Array(ibmData.buffer, ibmData.byteOffset, ibmData.byteLength));
  const ibmAccessor = pushAccessor(ibmView, 5126, boneCount, 'MAT4');
  const skins = [
    {
      name: `${rootName}_Skeleton`,
      inverseBindMatrices: ibmAccessor,
      skeleton: firstJointNode,
      joints: jointNodeIndices,
    },
  ];

  // 3. Process meshes + materials
  for (let mIdx = 0; mIdx < meshes.length; mIdx++) {
    const mesh = meshes[mIdx]!;
    const vCount = Math.floor(mesh.positions.length / 3);
    const srcNormals = mesh.normals ?? computeSmoothNormals(mesh.positions, mesh.indices);

    const posOut = new Float32Array(vCount * 3);
    const normOut = new Float32Array(vCount * 3);
    for (let v = 0; v < vCount; v++) {
      const [px, py, pz] = transformPoint(mesh.positions[v * 3]!, mesh.positions[v * 3 + 1]!, mesh.positions[v * 3 + 2]!, xf);
      posOut[v * 3] = px;
      posOut[v * 3 + 1] = xf.yUp ? py + groundShift : py;
      posOut[v * 3 + 2] = xf.yUp ? pz : pz + groundShift;

      const [nx, ny, nz] = transformNormal(srcNormals[v * 3]!, srcNormals[v * 3 + 1]!, srcNormals[v * 3 + 2]!, xf);
      normOut[v * 3] = nx;
      normOut[v * 3 + 1] = ny;
      normOut[v * 3 + 2] = nz;
    }

    const autoSkin = mesh.skinIndices && mesh.skinWeights
      ? { skinIndices: mesh.skinIndices, skinWeights: mesh.skinWeights }
      : computeAutomaticSkinWeights(mesh.positions, bones);

    // Strictly normalize incoming weights too (defensive glTF 2.0 conformance)
    const weightsNorm = new Float32Array(vCount * 4);
    for (let v = 0; v < vCount; v++) {
      const o = v * 4;
      const w0 = Math.max(0, autoSkin.skinWeights[o]!);
      const w1 = Math.max(0, autoSkin.skinWeights[o + 1]!);
      const w2 = Math.max(0, autoSkin.skinWeights[o + 2]!);
      const w3 = Math.max(0, autoSkin.skinWeights[o + 3]!);
      const s = w0 + w1 + w2 + w3;
      if (s > 1e-12) {
        weightsNorm[o] = w0 / s; weightsNorm[o + 1] = w1 / s;
        weightsNorm[o + 2] = w2 / s; weightsNorm[o + 3] = w3 / s;
      } else {
        weightsNorm[o] = 1;
      }
    }

    const posView = pushView(new Uint8Array(posOut.buffer, posOut.byteOffset, posOut.byteLength), 34962);
    const normView = pushView(new Uint8Array(normOut.buffer, normOut.byteOffset, normOut.byteLength), 34962);
    const jointsView = pushView(
      new Uint8Array(autoSkin.skinIndices.buffer, autoSkin.skinIndices.byteOffset, autoSkin.skinIndices.byteLength),
      34962,
    );
    const weightsView = pushView(
      new Uint8Array(weightsNorm.buffer, weightsNorm.byteOffset, weightsNorm.byteLength),
      34962,
    );

    const attributes: Record<string, number> = {
      POSITION: pushAccessor(posView, 5126, vCount, 'VEC3', minMaxVec(posOut, 3)),
      NORMAL: pushAccessor(normView, 5126, vCount, 'VEC3'),
      JOINTS_0: pushAccessor(jointsView, 5123, vCount, 'VEC4'),
      WEIGHTS_0: pushAccessor(weightsView, 5126, vCount, 'VEC4'),
    };

    if (mesh.uvs && mesh.uvs.length === vCount * 2) {
      const uvCopy = new Float32Array(mesh.uvs);
      const uvView = pushView(new Uint8Array(uvCopy.buffer, uvCopy.byteOffset, uvCopy.byteLength), 34962);
      attributes.TEXCOORD_0 = pushAccessor(uvView, 5126, vCount, 'VEC2');
    }
    if (mesh.colors) {
      if (mesh.colors.length !== 4*vCount) throw Error('Vertex pigment count differs from the rigged surface');
      const color = pushAccessor(pushView(mesh.colors, 34962), 5121, vCount, 'VEC4');
      accessors[color]!.normalized = true;
      attributes.COLOR_0 = color;
    }

    const useU16 = vCount <= 65535;
    const idxTyped = useU16 ? Uint16Array.from(mesh.indices) : Uint32Array.from(mesh.indices);
    const idxView = pushView(new Uint8Array(idxTyped.buffer, idxTyped.byteOffset, idxTyped.byteLength), 34963);
    const idxAccessor = pushAccessor(idxView, useU16 ? 5123 : 5125, idxTyped.length, 'SCALAR');

    // Material
    const matSpec = mesh.material ?? {};
    const pbr: Record<string, unknown> = {
      baseColorFactor: matSpec.baseColorFactor ? [...matSpec.baseColorFactor] : [0.85, 0.82, 0.76, 1.0],
      metallicFactor: matSpec.metallicFactor ?? 0.05,
      roughnessFactor: matSpec.roughnessFactor ?? 0.62,
    };
    if (matSpec.baseColorImage) pbr.baseColorTexture = { index: embedTexture(matSpec.baseColorImage) };
    if (matSpec.ormImage) pbr.metallicRoughnessTexture = { index: embedTexture(matSpec.ormImage) };

    const matDef: Record<string, unknown> = {
      name: matSpec.name ?? `${mesh.name}_Material`,
      pbrMetallicRoughness: pbr,
    };
    if (matSpec.normalImage) matDef.normalTexture = { index: embedTexture(matSpec.normalImage), scale: 1.0 };
    if (matSpec.ormImage) matDef.occlusionTexture = { index: (pbr.metallicRoughnessTexture as { index: number }).index };
    if (matSpec.emissiveFactor) matDef.emissiveFactor = [...matSpec.emissiveFactor];
    if (matSpec.doubleSided) matDef.doubleSided = true;

    const materialIndex = materials.length;
    materials.push(matDef);

    const meshIndex = gltfMeshes.length;
    gltfMeshes.push({
      name: mesh.name,
      primitives: [{ attributes, indices: idxAccessor, material: materialIndex, mode: 4 }],
    });

    const meshNodeIndex = gltfNodes.length;
    gltfNodes.push({ name: `${mesh.name}_Skinned`, mesh: meshIndex, skin: 0 });
    rootChildren.push(meshNodeIndex);
  }

  // 4. Process Animations
  const resolvedClips: readonly RiggedGlbClipSpec[] =
    options.clips !== undefined
      ? options.clips
      : options.autoClips !== false
        ? synthesizeProceduralGlbClips(bones)
        : [];

  const gltfAnimations: Record<string, unknown>[] = [];
  for (const clip of resolvedClips) {
    const channels: Record<string, unknown>[] = [];
    const animSamplers: Record<string, unknown>[] = [];

    for (const track of clip.tracks) {
      if (track.boneIndex < 0 || track.boneIndex >= boneCount) {
        throw new RangeError(`Animation "${clip.name}" references out-of-range boneIndex ${track.boneIndex}`);
      }
      const nKeys = track.times.length;
      if (nKeys === 0) continue;

      const timesCopy = new Float32Array(track.times);
      const timeView = pushView(new Uint8Array(timesCopy.buffer, timesCopy.byteOffset, timesCopy.byteLength));
      const timeAcc = pushAccessor(timeView, 5126, nKeys, 'SCALAR', minMaxVec(timesCopy, 1));
      const targetNode = firstJointNode + track.boneIndex;
      const isRootBone = bones[track.boneIndex]!.parentIndex < 0;

      if (track.translations) {
        const tOut = new Float32Array(nKeys * 3);
        for (let k = 0; k < nKeys; k++) {
          const [tx, ty, tz] = transformPoint(
            track.translations[k * 3]!,
            track.translations[k * 3 + 1]!,
            track.translations[k * 3 + 2]!,
            xf,
          );
          tOut[k * 3] = tx;
          tOut[k * 3 + 1] = isRootBone && xf.yUp ? ty + groundShift : ty;
          tOut[k * 3 + 2] = isRootBone && !xf.yUp ? tz + groundShift : tz;
        }
        const tv = pushView(new Uint8Array(tOut.buffer, tOut.byteOffset, tOut.byteLength));
        const ta = pushAccessor(tv, 5126, nKeys, 'VEC3');
        const samplerIdx = animSamplers.length;
        animSamplers.push({ input: timeAcc, interpolation: 'LINEAR', output: ta });
        channels.push({ sampler: samplerIdx, target: { node: targetNode, path: 'translation' } });
      }

      if (track.rotations) {
        const rOut = new Float32Array(nKeys * 4);
        const prev = new Quaternion();
        const cur = new Quaternion();
        for (let k = 0; k < nKeys; k++) {
          conjugateQuat(
            track.rotations[k * 4]!,
            track.rotations[k * 4 + 1]!,
            track.rotations[k * 4 + 2]!,
            track.rotations[k * 4 + 3]!,
            xf,
            cur,
          );
          // Shortest-arc hemisphere alignment prevents 360-degree flips in Unity/Unreal/Godot
          if (k > 0 && cur.dot(prev) < 0) cur.set(-cur.x, -cur.y, -cur.z, -cur.w);
          prev.copy(cur);
          rOut[k * 4] = cur.x;
          rOut[k * 4 + 1] = cur.y;
          rOut[k * 4 + 2] = cur.z;
          rOut[k * 4 + 3] = cur.w;
        }
        const rv = pushView(new Uint8Array(rOut.buffer, rOut.byteOffset, rOut.byteLength));
        const ra = pushAccessor(rv, 5126, nKeys, 'VEC4');
        const samplerIdx = animSamplers.length;
        animSamplers.push({ input: timeAcc, interpolation: 'LINEAR', output: ra });
        channels.push({ sampler: samplerIdx, target: { node: targetNode, path: 'rotation' } });
      }

      if (track.scales) {
        const sCopy = new Float32Array(track.scales);
        const sv = pushView(new Uint8Array(sCopy.buffer, sCopy.byteOffset, sCopy.byteLength));
        const sa = pushAccessor(sv, 5126, nKeys, 'VEC3');
        const samplerIdx = animSamplers.length;
        animSamplers.push({ input: timeAcc, interpolation: 'LINEAR', output: sa });
        channels.push({ sampler: samplerIdx, target: { node: targetNode, path: 'scale' } });
      }
    }

    if (channels.length > 0) {
      gltfAnimations.push({ name: clip.name, channels, samplers: animSamplers });
    }
  }

  // 5. Assemble final GLB container (12B header + JSON chunk + BIN chunk)
  const binBytes = bin.finish();
  const gltfDoc: Record<string, unknown> = {
    asset: {
      version: '2.0',
      generator: options.generator ?? 'MonsterWorld Procedural Life Engine RiggedGlbExporter 2.0',
    },
    scene: 0,
    scenes: [{ name: `${rootName}_Scene`, nodes: [rootNodeIndex] }],
    nodes: gltfNodes,
    skins,
    meshes: gltfMeshes,
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: binBytes.byteLength }],
  };
  if (gltfAnimations.length > 0) gltfDoc.animations = gltfAnimations;
  if (images.length > 0) gltfDoc.images = images;
  if (textures.length > 0) gltfDoc.textures = textures;
  if (samplers.length > 0) gltfDoc.samplers = samplers;

  const jsonRaw = new TextEncoder().encode(JSON.stringify(gltfDoc));
  const jsonPad = (4 - (jsonRaw.byteLength & 3)) & 3;
  const jsonPaddedLen = jsonRaw.byteLength + jsonPad;
  const totalLen = 12 + 8 + jsonPaddedLen + 8 + binBytes.byteLength;

  const glb = new ArrayBuffer(totalLen);
  const outU8 = new Uint8Array(glb);
  const view = new DataView(glb);

  // GLB Header
  view.setUint32(0, 0x46546c67, true); // "glTF"
  view.setUint32(4, 2, true);          // version 2
  view.setUint32(8, totalLen, true);

  // Chunk 0: JSON (padded with ASCII 0x20 space per glTF 2.0 §4.4.2)
  view.setUint32(12, jsonPaddedLen, true);
  view.setUint32(16, 0x4e4f534a, true); // "JSON"
  outU8.set(jsonRaw, 20);
  for (let i = 0; i < jsonPad; i++) outU8[20 + jsonRaw.byteLength + i] = 0x20;

  // Chunk 1: BIN (padded with 0x00)
  const binHeaderOff = 20 + jsonPaddedLen;
  view.setUint32(binHeaderOff, binBytes.byteLength, true);
  view.setUint32(binHeaderOff + 4, 0x004e4942, true); // "BIN\0"
  outU8.set(binBytes, binHeaderOff + 8);

  return {
    bytes: glb,
    byteLength: totalLen,
    meshCount: gltfMeshes.length,
    boneCount,
    clipCount: gltfAnimations.length,
    clipNames: gltfAnimations.map((a) => String(a.name)),
    targetEngine,
    textureCount: textures.length,
  };
}

/**
 * Parses and structurally audits any binary glTF 2.0 (`.glb`) ArrayBuffer.
 * Useful in automated CI tests, Asset Foundry QC, and CaaS API validation.
 */
export function inspectGlbBinary(bytes: ArrayBuffer): InspectedGlbSummary {
  const errors: string[] = [];
  if (bytes.byteLength < 20) {
    return {
      magic: 0, version: 0, declaredLength: 0, actualLength: bytes.byteLength,
      json: {}, binByteLength: 0, meshCount: 0, skinCount: 0, jointCount: 0,
      animationNames: [], textureCount: 0, materialCount: 0,
      errors: ['GLB smaller than 20-byte minimum header'],
    };
  }
  const view = new DataView(bytes);
  const magic = view.getUint32(0, true);
  const version = view.getUint32(4, true);
  const declaredLength = view.getUint32(8, true);
  if (magic !== 0x46546c67) errors.push(`Invalid GLB magic: 0x${magic.toString(16)}`);
  if (version !== 2) errors.push(`Unsupported glTF version: ${version}`);
  if (declaredLength !== bytes.byteLength) errors.push(`Declared length ${declaredLength} !== actual ${bytes.byteLength}`);

  const jsonLen = view.getUint32(12, true);
  const jsonType = view.getUint32(16, true);
  if (jsonType !== 0x4e4f534a) errors.push(`Chunk 0 is not JSON: 0x${jsonType.toString(16)}`);
  const jsonText = new TextDecoder('utf-8').decode(new Uint8Array(bytes, 20, jsonLen)).trimEnd();
  const json = JSON.parse(jsonText) as Record<string, unknown>;

  let binByteLength = 0;
  const binOff = 20 + jsonLen;
  if (binOff + 8 <= bytes.byteLength) {
    binByteLength = view.getUint32(binOff, true);
    const binType = view.getUint32(binOff + 4, true);
    if (binType !== 0x004e4942) errors.push(`Chunk 1 is not BIN: 0x${binType.toString(16)}`);
    if (binOff + 8 + binByteLength !== bytes.byteLength) {
      errors.push(`BIN chunk end ${binOff + 8 + binByteLength} !== file size ${bytes.byteLength}`);
    }
  }

  const meshes = Array.isArray(json.meshes) ? json.meshes : [];
  const skins = Array.isArray(json.skins) ? (json.skins as { joints?: unknown[] }[]) : [];
  const anims = Array.isArray(json.animations) ? (json.animations as { name?: string }[]) : [];
  const textures = Array.isArray(json.textures) ? json.textures : [];
  const materials = Array.isArray(json.materials) ? json.materials : [];
  const jointCount = skins.reduce((acc, s) => acc + (Array.isArray(s.joints) ? s.joints.length : 0), 0);

  return {
    magic,
    version,
    declaredLength,
    actualLength: bytes.byteLength,
    json,
    binByteLength,
    meshCount: meshes.length,
    skinCount: skins.length,
    jointCount,
    animationNames: anims.map((a, i) => a.name ?? `clip_${i}`),
    textureCount: textures.length,
    materialCount: materials.length,
    errors,
  };
}

/** Browser helper to trigger download of a rigged & animated `.glb` buffer. */
export function downloadRiggedCreatureAsGlb(
  bones: readonly RiggedGlbBoneSpec[],
  meshes: readonly RiggedGlbMeshInput[],
  filename = 'monster-rigged.glb',
  options: RiggedGlbExportOptions = {},
): RiggedGlbExportResult {
  const result = exportRiggedCreatureToGlb(bones, meshes, options);
  downloadBytes(
    result.bytes,
    filename.endsWith('.glb') ? filename : `${filename}.glb`,
    'model/gltf-binary',
  );
  return result;
}
