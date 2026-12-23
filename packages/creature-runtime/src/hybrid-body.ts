import * as T from 'three';
import { ImplicitMesher } from '../../wasm-implicit-mesh/src/ImplicitMesher';
import { FlatBVH } from '../../engine-math/src/FlatBVH';
import { sminPoly } from '../../engine-math/src/SDF';
import type { Packet } from './actors';
import { anatomy as buildAnatomy, type Anatomy, type Plan, type Structure } from './structure';
import { resolveSpineCurve, spineHeadSide, type ResolvedSpineCurve } from './spine-graph';

type XYZ = [number, number, number];
const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
const clamp = T.MathUtils.clamp;

const mesher = await ImplicitMesher.create();

interface SpineSliceProfile {
  rx: number;
  ryUp: number;
  ryDown: number;
  cy: number;
}

interface LegTubeProfile {
  legIndex: number;
  radii: number[];
}

interface SpeciesCoreProfile {
  slices: SpineSliceProfile[];
  legTubes: LegTubeProfile[];
  coreBVH: FlatBVH;
  origSpine: T.Vector3[];
  origTangents: T.Vector3[];
  minStation: number;
  maxStation: number;
}

const profileCache = new WeakMap<Packet, SpeciesCoreProfile>();

function buildFrame(tangent: T.Vector3): { right: T.Vector3; up: T.Vector3; fwd: T.Vector3 } {
  const fwd = tangent.lengthSq() > 1e-8 ? tangent.clone().normalize() : V(0, 0, 1);
  const worldUp = Math.abs(fwd.y) < 0.92 ? V(0, 1, 0) : V(0, 0, 1);
  const right = V().crossVectors(worldUp, fwd).normalize();
  const up = V().crossVectors(fwd, right).normalize();
  return { right, up, fwd };
}

function projectToPolyline(
  pts: readonly T.Vector3[],
  p: T.Vector3,
): { seg: number; t: number; s: number; closest: T.Vector3; distSq: number } {
  let bestSeg = 0;
  let bestT = 0;
  let bestD = Infinity;
  const ab = V();
  const ap = V();
  const closest = V();
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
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
  closest.lerpVectors(pts[bestSeg]!, pts[bestSeg + 1]!, bestT);
  return { seg: bestSeg, t: bestT, s: bestSeg + bestT, closest, distSq: bestD };
}

function percentile(values: number[], q: number, fallback: number): number {
  if (!values.length) return fallback;
  values.sort((a, b) => a - b);
  return values[Math.min(values.length - 1, Math.floor(values.length * q))]!;
}

/**
 * Extract and cache each species' organic trunk cross-section profile along its spine
 * and leg capsule radii so WASM implicit-field reconstruction preserves species silhouette.
 */
function getSpeciesProfile(an: Anatomy): SpeciesCoreProfile {
  const a = an.a;
  const cached = profileCache.get(a);
  if (cached) return cached;

  const h = a.header;
  const coreCount = h.surface.coreCount;
  const coreTris: number[] = [];
  for (let i = 0; i < h.lod0Count; i += 3) {
    const x = a.index[i]!,
      y = a.index[i + 1]!,
      z = a.index[i + 2]!;
    if (x < coreCount && y < coreCount && z < coreCount) coreTris.push(x, y, z);
  }
  const coreBVH = FlatBVH.build(a.positions, new Uint32Array(coreTris));

  const origSpine = an.spine.map((p) => p.clone());
  const origTangents = origSpine.map((_, i) => {
    const prev = origSpine[Math.max(0, i - 1)]!;
    const next = origSpine[Math.min(origSpine.length - 1, i + 1)]!;
    const d = next.clone().sub(prev);
    return d.lengthSq() > 1e-10 ? d.normalize() : V(0, 0, 1);
  });

  const K = 24;
  const xs: number[][] = Array.from({ length: K }, () => []);
  const yUps: number[][] = Array.from({ length: K }, () => []);
  const yDowns: number[][] = Array.from({ length: K }, () => []);
  const p = V();
  const rel = V();
  const maxS = Math.max(1, origSpine.length - 1);

  for (let i = 0; i < coreCount; i++) {
    let legW = 0;
    for (let k = 0; k < 4; k++) {
      if (an.legIds.has(a.bones[4 * i + k]!)) legW += a.colors[4 * i + k]!;
    }
    if (legW > 0.45) continue;
    p.fromArray(a.positions, 3 * i);
    const proj = projectToPolyline(origSpine, p);
    const u = clamp(proj.s / maxS, 0, 0.9999);
    const bin = Math.floor(u * K);
    const tan = V().lerpVectors(
      origTangents[proj.seg]!,
      origTangents[Math.min(origTangents.length - 1, proj.seg + 1)]!,
      proj.t,
    );
    const { right, up } = buildFrame(tan);
    rel.subVectors(p, proj.closest);
    const lx = Math.abs(rel.dot(right));
    const ly = rel.dot(up);
    xs[bin]!.push(lx);
    if (ly >= 0) yUps[bin]!.push(ly);
    else yDowns[bin]!.push(-ly);
  }

  const fallbackR = Math.max(0.05, an.axial * 0.14);
  const rawSlices: SpineSliceProfile[] = [];
  for (let b = 0; b < K; b++) {
    const rx = clamp(percentile(xs[b]!, 0.88, fallbackR), an.axial * 0.045, an.axial * 0.55);
    const ryUp = clamp(percentile(yUps[b]!, 0.88, rx * 0.9), an.axial * 0.04, an.axial * 0.55);
    const ryDown = clamp(percentile(yDowns[b]!, 0.88, rx * 0.85), an.axial * 0.04, an.axial * 0.55);
    const cy = (ryUp - ryDown) * 0.5;
    rawSlices.push({ rx, ryUp: (ryUp + ryDown) * 0.5, ryDown: (ryUp + ryDown) * 0.5, cy });
  }
  // Smooth slices to eliminate sparse-bin dips
  const slices = rawSlices.map((_, i) => {
    let rx = 0,
      ry = 0,
      cy = 0,
      w = 0;
    for (let d = -2; d <= 2; d++) {
      const j = clamp(i + d, 0, K - 1);
      const k = d === 0 ? 1 : Math.abs(d) === 1 ? 0.55 : 0.25;
      rx += rawSlices[j]!.rx * k;
      ry += rawSlices[j]!.ryUp * k;
      cy += rawSlices[j]!.cy * k;
      w += k;
    }
    return { rx: rx / w, ryUp: ry / w, ryDown: ry / w, cy: cy / w };
  });

  // Measure approximate radius of each leg shaft segment
  const legTubes: LegTubeProfile[] = an.legs.map((leg, legIndex) => {
    const pts = [...leg.leg.map((b) => an.bones[b]!), leg.point];
    const segDists: number[][] = Array.from({ length: Math.max(1, pts.length - 1) }, () => []);
    const legBoneSet = new Set([...leg.leg, ...leg.feet]);
    for (let i = 0; i < coreCount; i++) {
      let w = 0;
      for (let k = 0; k < 4; k++) if (legBoneSet.has(a.bones[4 * i + k]!)) w += a.colors[4 * i + k]!;
      if (w < 0.55) continue;
      p.fromArray(a.positions, 3 * i);
      const proj = projectToPolyline(pts, p);
      segDists[Math.min(segDists.length - 1, proj.seg)]!.push(Math.sqrt(proj.distSq));
    }
    const defaultLegR = Math.max(0.025, an.axial * 0.052);
    const radii = segDists.map((arr, idx) =>
      clamp(
        percentile(arr, 0.78, defaultLegR * (1 - 0.18 * (idx / Math.max(1, segDists.length)))),
        an.axial * 0.022,
        an.axial * 0.18,
      ),
    );
    return { legIndex, radii };
  });

  const profile: SpeciesCoreProfile = {
    slices,
    legTubes,
    coreBVH,
    origSpine,
    origTangents,
    minStation: 0,
    maxStation: maxS,
  };
  profileCache.set(a, profile);
  return profile;
}

function sampleSlice(slices: readonly SpineSliceProfile[], u: number): SpineSliceProfile {
  const x = clamp(u, 0, 1) * (slices.length - 1);
  const lo = Math.min(slices.length - 1, Math.floor(x));
  const hi = Math.min(slices.length - 1, lo + 1);
  const t = x - lo;
  const a = slices[lo]!;
  const b = slices[hi]!;
  return {
    rx: a.rx + (b.rx - a.rx) * t,
    ryUp: a.ryUp + (b.ryUp - a.ryUp) * t,
    ryDown: a.ryDown + (b.ryDown - a.ryDown) * t,
    cy: a.cy + (b.cy - a.cy) * t,
  };
}

interface TrunkSegment {
  a: T.Vector3;
  b: T.Vector3;
  rx0: number;
  ry0: number;
  rx1: number;
  ry1: number;
  right: T.Vector3;
  up: T.Vector3;
  fwd: T.Vector3;
  len: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

interface LegCapsule {
  a: T.Vector3;
  b: T.Vector3;
  r0: number;
  r1: number;
  boneA: number;
  boneB: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

function evalEllipticCapsule(seg: TrunkSegment, x: number, y: number, z: number): number {
  const dx = x - seg.a.x;
  const dy = y - seg.a.y;
  const dz = z - seg.a.z;
  const along = dx * seg.fwd.x + dy * seg.fwd.y + dz * seg.fwd.z;
  const t = seg.len > 1e-6 ? clamp(along / seg.len, 0, 1) : 0;
  const cx = seg.a.x + (seg.b.x - seg.a.x) * t;
  const cy = seg.a.y + (seg.b.y - seg.a.y) * t;
  const cz = seg.a.z + (seg.b.z - seg.a.z) * t;
  const qx = x - cx;
  const qy = y - cy;
  const qz = z - cz;
  const lx = qx * seg.right.x + qy * seg.right.y + qz * seg.right.z;
  const ly = qx * seg.up.x + qy * seg.up.y + qz * seg.up.z;
  const lz = qx * seg.fwd.x + qy * seg.fwd.y + qz * seg.fwd.z;
  const rx = seg.rx0 + (seg.rx1 - seg.rx0) * t;
  const ry = seg.ry0 + (seg.ry1 - seg.ry0) * t;
  const rz = Math.max(rx, ry);
  const k0 = Math.sqrt((lx * lx) / (rx * rx) + (ly * ly) / (ry * ry) + (lz * lz) / (rz * rz));
  if (k0 < 1e-6) return -Math.min(rx, ry);
  const k1 = Math.sqrt(
    (lx * lx) / (rx * rx * rx * rx) +
      (ly * ly) / (ry * ry * ry * ry) +
      (lz * lz) / (rz * rz * rz * rz),
  );
  return (k0 * (k0 - 1)) / Math.max(1e-6, k1);
}

function evalCapsule(cap: LegCapsule, x: number, y: number, z: number): number {
  const abx = cap.b.x - cap.a.x;
  const aby = cap.b.y - cap.a.y;
  const abz = cap.b.z - cap.a.z;
  const inv = 1 / Math.max(1e-10, abx * abx + aby * aby + abz * abz);
  const px = x - cap.a.x;
  const py = y - cap.a.y;
  const pz = z - cap.a.z;
  const t = clamp((px * abx + py * aby + pz * abz) * inv, 0, 1);
  const rx = px - abx * t;
  const ry = py - aby * t;
  const rz = pz - abz * t;
  return Math.sqrt(rx * rx + ry * ry + rz * rz) - (cap.r0 + (cap.r1 - cap.r0) * t);
}

export interface HybridPacket extends Packet {
  /** Reprojected bind-space rest positions (for triplanar skin/spot fidelity across rebuilds). */
  reprojectedRest?: Float32Array;
  /** Reprojected bind-space rest normals. */
  reprojectedAxis?: Float32Array;
  /** True when the core surface was rebuilt by the WASM implicit-field mesher. */
  implicitCore?: boolean;
}

/**
 * Rebuild a real 201-species creature's continuous torso + limb-shaft core using the WASM
 * implicit-field mesher driven by its edited variable-length spine graph, then reproject
 * native triplanar texture coordinates, vertex pigments, 4-bone DQS weights, and re-seat all
 * attached organs (head, horns, eyes, ears, tail, wings, hooves/paws) without loss.
 */
export function buildHybridImplicitPacket(
  an: Anatomy,
  s: Structure,
  frame: Plan,
  curve: ResolvedSpineCurve,
  draft = false,
  bodyDonor?: Packet,
): HybridPacket {
  const a = an.a;
  const h = a.header;
  const profile = getSpeciesProfile(an);
  const donorProfile = bodyDonor ? getSpeciesProfile(buildAnatomy(bodyDonor)) : undefined;
  const donorAxialScale =
    bodyDonor && donorProfile ? an.axial / Math.max(0.1, buildAnatomy(bodyDonor).axial) : 1;
  const activeSlices = donorProfile
    ? donorProfile.slices.map((sl) => ({
        rx: sl.rx * donorAxialScale,
        ryUp: sl.ryUp * donorAxialScale,
        ryDown: sl.ryDown * donorAxialScale,
        cy: sl.cy * donorAxialScale,
      }))
    : profile.slices;
  const origMaxS = Math.max(1, profile.origSpine.length - 1);
  const nNodes = curve.points.length;

  // 1. Build dense smoothed spine trunk segments from the edited variable spine curve.
  const denseCount = Math.max(18, (nNodes - 1) * 3);
  const spineSpline = new T.CatmullRomCurve3(curve.points, false, 'centripetal', 0.5);
  const samplePts: T.Vector3[] = [];
  const sampleRx: number[] = [];
  const sampleRy: number[] = [];
  const sampleStations: number[] = [];
  const sampleRadii: number[] = [];

  for (let i = 0; i <= denseCount; i++) {
    const frac = i / denseCount;
    const fIdx = frac * (nNodes - 1);
    const lo = Math.min(nNodes - 2, Math.floor(fIdx));
    const t = fIdx - lo;
    const station = curve.stations[lo]! + (curve.stations[lo + 1]! - curve.stations[lo]!) * t;
    const radiusMul = curve.radii[lo]! + (curve.radii[lo + 1]! - curve.radii[lo]!) * t;
    const uOrig = clamp(station / origMaxS, 0, 1);
    const sl = sampleSlice(activeSlices, uOrig);
    const pt = spineSpline.getPoint(frac);
    const tan = spineSpline.getTangent(frac).normalize();
    const { up } = buildFrame(tan);
    pt.addScaledVector(up, sl.cy * radiusMul);

    samplePts.push(pt);
    sampleRx.push(Math.max(an.axial * 0.032, sl.rx * radiusMul * s.depth));
    sampleRy.push(Math.max(an.axial * 0.032, sl.ryUp * radiusMul));
    sampleStations.push(station);
    sampleRadii.push(radiusMul);
  }

  const trunkSegs: TrunkSegment[] = [];
  const blendTrunk = Math.max(0.035, an.axial * 0.085);
  const minB: XYZ = [Infinity, Infinity, Infinity];
  const maxB: XYZ = [-Infinity, -Infinity, -Infinity];
  const expand = (p: T.Vector3, pad: number) => {
    if (p.x - pad < minB[0]) minB[0] = p.x - pad;
    if (p.y - pad < minB[1]) minB[1] = p.y - pad;
    if (p.z - pad < minB[2]) minB[2] = p.z - pad;
    if (p.x + pad > maxB[0]) maxB[0] = p.x + pad;
    if (p.y + pad > maxB[1]) maxB[1] = p.y + pad;
    if (p.z + pad > maxB[2]) maxB[2] = p.z + pad;
  };

  for (let i = 0; i < samplePts.length - 1; i++) {
    const pa = samplePts[i]!;
    const pb = samplePts[i + 1]!;
    const segVec = pb.clone().sub(pa);
    const len = segVec.length();
    const { right, up, fwd } = buildFrame(len > 1e-6 ? segVec : V(0, 0, 1));
    const rx0 = sampleRx[i]!,
      ry0 = sampleRy[i]!;
    const rx1 = sampleRx[i + 1]!,
      ry1 = sampleRy[i + 1]!;
    const pad = Math.max(rx0, ry0, rx1, ry1) + blendTrunk * 1.4;
    expand(pa, pad);
    expand(pb, pad);
    trunkSegs.push({
      a: pa,
      b: pb,
      rx0,
      ry0,
      rx1,
      ry1,
      right,
      up,
      fwd,
      len,
      minX: Math.min(pa.x, pb.x) - pad,
      maxX: Math.max(pa.x, pb.x) + pad,
      minY: Math.min(pa.y, pb.y) - pad,
      maxY: Math.max(pa.y, pb.y) + pad,
      minZ: Math.min(pa.z, pb.z) - pad,
      maxZ: Math.max(pa.z, pb.z) + pad,
    });
  }

  // 2. Build leg shaft capsules from shifted limb chains so limbs blend organically into the new torso.
  const legCaps: LegCapsule[] = [];
  const blendLimb = Math.max(0.03, an.axial * 0.072);
  for (let li = 0; li < an.legs.length; li++) {
    const leg = an.legs[li]!;
    const tube = profile.legTubes[li]!;
    const chainBones = [...leg.leg, leg.feet[0]!];
    const chainPts = chainBones.map((b) => an.bones[b]!.clone().add(frame.shifts[b]!));
    // Anchor proximal hip slightly deeper into the edited trunk so shoulder/hip fusion is watertight
    const hipProj = projectToPolyline(samplePts, chainPts[0]!);
    chainPts[0]!.lerp(hipProj.closest, 0.35);
    for (let k = 0; k < chainPts.length - 1; k++) {
      const pa = chainPts[k]!;
      const pb = chainPts[k + 1]!;
      const r0 = tube.radii[Math.min(k, tube.radii.length - 1)]!;
      const r1 = tube.radii[Math.min(k + 1, tube.radii.length - 1)]! * (k === chainPts.length - 2 ? 0.84 : 1);
      const pad = Math.max(r0, r1) + blendLimb * 1.4;
      expand(pa, pad);
      expand(pb, pad);
      legCaps.push({
        a: pa,
        b: pb,
        r0,
        r1,
        boneA: chainBones[k]!,
        boneB: chainBones[k + 1]!,
        minX: Math.min(pa.x, pb.x) - pad,
        maxX: Math.max(pa.x, pb.x) + pad,
        minY: Math.min(pa.y, pb.y) - pad,
        maxY: Math.max(pa.y, pb.y) + pad,
        minZ: Math.min(pa.z, pb.z) - pad,
        maxZ: Math.max(pa.z, pb.z) + pad,
      });
    }
  }

  const evalTrunk = (x: number, y: number, z: number): number => {
    let d = 10;
    for (let i = 0; i < trunkSegs.length; i++) {
      const seg = trunkSegs[i]!;
      if (
        x < seg.minX ||
        x > seg.maxX ||
        y < seg.minY ||
        y > seg.maxY ||
        z < seg.minZ ||
        z > seg.maxZ
      ) {
        continue;
      }
      const q = evalEllipticCapsule(seg, x, y, z);
      d = d > 9 ? q : sminPoly(d, q, blendTrunk);
    }
    return d;
  };

  const evalLimbs = (x: number, y: number, z: number): number => {
    let d = 10;
    for (let i = 0; i < legCaps.length; i++) {
      const cap = legCaps[i]!;
      if (
        x < cap.minX ||
        x > cap.maxX ||
        y < cap.minY ||
        y > cap.maxY ||
        z < cap.minZ ||
        z > cap.maxZ
      ) {
        continue;
      }
      const q = evalCapsule(cap, x, y, z);
      d = d > 9 ? q : sminPoly(d, q, blendLimb * 0.75);
    }
    return d;
  };

  const sdf = (x: number, y: number, z: number): number => {
    const dt = evalTrunk(x, y, z);
    if (!legCaps.length) return dt;
    const dl = evalLimbs(x, y, z);
    if (dl > 9) return dt;
    if (dt > 9) return dl;
    return sminPoly(dt, dl, blendLimb);
  };

  // 3. Adaptive WASM marching-tetrahedra extraction bounded for snappy interactive latency
  // and guaranteed Uint16 vertex budget across all 201 species.
  const origCoreCount = h.surface.coreCount;
  const tailVertCount = h.vertCount - origCoreCount;
  const maxCoreVerts = Math.max(2500, Math.min(16000, 65000 - tailVertCount));
  const extX = Math.max(0.1, maxB[0] - minB[0]);
  const extY = Math.max(0.1, maxB[1] - minB[1]);
  const extZ = Math.max(0.1, maxB[2] - minB[2]);
  const maxExt = Math.max(extX, extY, extZ);

  let targetRes = draft ? 28 : 40;
  let step = Math.max(0.015, maxExt / targetRes);
  let extracted: { positions: Float32Array; indices: Uint32Array } = {
    positions: new Float32Array(),
    indices: new Uint32Array(),
  };
  for (let attempt = 0; attempt < 3; attempt++) {
    step = Math.max(0.015, maxExt / targetRes);
    const size: XYZ = [
      clamp(Math.ceil(extX / step) + 3, 12, 58),
      clamp(Math.ceil(extY / step) + 3, 12, 58),
      clamp(Math.ceil(extZ / step) + 3, 12, 64),
    ];
    const padGrid = step * 1.5;
    const gridMin: XYZ = [minB[0] - padGrid, minB[1] - padGrid, minB[2] - padGrid];
    const gridMax: XYZ = [maxB[0] + padGrid, maxB[1] + padGrid, maxB[2] + padGrid];
    extracted = mesher.meshSdf({ min: gridMin, max: gridMax, size }, sdf, 0);
    if (extracted.positions.length / 3 <= maxCoreVerts) break;
    targetRes = Math.max(18, Math.floor(targetRes * 0.78));
  }
  const newCoreCount = extracted.positions.length / 3;
  if (newCoreCount < 12 || extracted.indices.length < 12) {
    throw Error('隐式场体表重建失败，请适当放宽脊柱曲率');
  }

  // Ensure outward triangle winding using field gradient check
  const coreIndices = extracted.indices;
  const corePos = extracted.positions;
  const coreNormals = new Float32Array(corePos.length);
  const eps = step * 0.35;
  for (let i = 0; i < newCoreCount; i++) {
    const x = corePos[3 * i]!,
      y = corePos[3 * i + 1]!,
      z = corePos[3 * i + 2]!;
    const nx = sdf(x + eps, y, z) - sdf(x - eps, y, z);
    const ny = sdf(x, y + eps, z) - sdf(x, y - eps, z);
    const nz = sdf(x, y, z + eps) - sdf(x, y, z - eps);
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-7) {
      coreNormals[3 * i] = nx / len;
      coreNormals[3 * i + 1] = ny / len;
      coreNormals[3 * i + 2] = nz / len;
    } else {
      coreNormals[3 * i + 1] = 1;
    }
  }
  // Check winding orientation against field gradient normals
  let alignDot = 0;
  const e1 = V(),
    e2 = V(),
    fn = V();
  for (let i = 0; i < Math.min(coreIndices.length, 300); i += 3) {
    const ia = coreIndices[i]!,
      ib = coreIndices[i + 1]!,
      ic = coreIndices[i + 2]!;
    e1.set(corePos[3 * ib]! - corePos[3 * ia]!, corePos[3 * ib + 1]! - corePos[3 * ia + 1]!, corePos[3 * ib + 2]! - corePos[3 * ia + 2]!);
    e2.set(corePos[3 * ic]! - corePos[3 * ia]!, corePos[3 * ic + 1]! - corePos[3 * ia + 1]!, corePos[3 * ic + 2]! - corePos[3 * ia + 2]!);
    fn.crossVectors(e1, e2);
    alignDot += fn.x * coreNormals[3 * ia]! + fn.y * coreNormals[3 * ia + 1]! + fn.z * coreNormals[3 * ia + 2]!;
  }
  if (alignDot < 0) {
    for (let i = 0; i < coreIndices.length; i += 3) {
      const tmp = coreIndices[i]!;
      coreIndices[i] = coreIndices[i + 2]!;
      coreIndices[i + 2] = tmp;
    }
  }

  // 4. Preserve ALL non-core vertices (patch:r2/r3 + all MDP1 organs H/M/V/S/K/D/L/T/W/G/A)
  const totalVerts = newCoreCount + tailVertCount;
  if (totalVerts > 65535) {
    throw Error('重建后顶点数超过索引上限');
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);
  const tone = new Float32Array(totalVerts * 4);
  const colors = new Float32Array(totalVerts * 4);
  const bones = new Uint8Array(totalVerts * 4);
  const weights = new Uint8Array(totalVerts * 4);
  const pigment = new Uint8Array(totalVerts * 4);
  const slot = new Uint8Array(totalVerts);
  const regions = new Uint8Array(totalVerts);
  const local = new Uint32Array(totalVerts);
  const reprojectedRest = new Float32Array(totalVerts * 3);
  const reprojectedAxis = new Float32Array(totalVerts * 3);

  positions.set(corePos, 0);
  normals.set(coreNormals, 0);

  // 5. Reproject mwRest, mwAxis, pigment & 4-bone DQS skin weights onto every WASM core vertex!
  const spineBones = h.rigTags!.spineBones;
  const pt = V(),
    restGuess = V(),
    triA = V(),
    triB = V(),
    triC = V(),
    bary = V(),
    rel = V();
  const sampleTangents = samplePts.map((_, i) => {
    const prev = samplePts[Math.max(0, i - 1)]!;
    const next = samplePts[Math.min(samplePts.length - 1, i + 1)]!;
    const d = next.clone().sub(prev);
    return d.lengthSq() > 1e-8 ? d.normalize() : V(0, 0, 1);
  });

  for (let i = 0; i < newCoreCount; i++) {
    pt.fromArray(corePos, 3 * i);
    const dt = evalTrunk(pt.x, pt.y, pt.z);
    const dl = legCaps.length ? evalLimbs(pt.x, pt.y, pt.z) : 10;
    const onLeg = legCaps.length > 0 && dl < dt;

    // Inverse-map edited point back to original species rest space for faithful texture lookup
    const proj = projectToPolyline(samplePts, pt);
    const st = sampleStations[proj.seg]! + (sampleStations[proj.seg + 1]! - sampleStations[proj.seg]!) * proj.t;
    const radMul = sampleRadii[proj.seg]! + (sampleRadii[proj.seg + 1]! - sampleRadii[proj.seg]!) * proj.t;
    const origSt = clamp(st, 0, origMaxS);
    const oSeg = Math.min(profile.origSpine.length - 2, Math.floor(origSt));
    const oT = origSt - oSeg;
    const origCenter = V().lerpVectors(profile.origSpine[oSeg]!, profile.origSpine[oSeg + 1]!, oT);

    if (onLeg) {
      // Find closest leg capsule and map back by subtracting its bone shift
      let bestCap = legCaps[0]!;
      let bestDist = Infinity;
      let bestT = 0;
      for (const cap of legCaps) {
        const d = evalCapsule(cap, pt.x, pt.y, pt.z);
        if (d < bestDist) {
          bestDist = d;
          bestCap = cap;
          const ab = cap.b.clone().sub(cap.a);
          bestT = clamp(pt.clone().sub(cap.a).dot(ab) / Math.max(1e-10, ab.lengthSq()), 0, 1);
        }
      }
      const sh = frame.shifts[bestCap.boneA]!.clone().lerp(frame.shifts[bestCap.boneB]!, bestT);
      restGuess.copy(pt).sub(sh);
    } else {
      const curTan = V().lerpVectors(sampleTangents[proj.seg]!, sampleTangents[proj.seg + 1]!, proj.t).normalize();
      const origTan = V().lerpVectors(profile.origTangents[oSeg]!, profile.origTangents[oSeg + 1]!, oT).normalize();
      const cf = buildFrame(curTan);
      const of = buildFrame(origTan);
      rel.subVectors(pt, proj.closest);
      const lx = rel.dot(cf.right) / Math.max(0.25, radMul * s.depth);
      const ly = rel.dot(cf.up) / Math.max(0.25, radMul);
      const lz = rel.dot(cf.fwd);
      restGuess
        .copy(origCenter)
        .addScaledVector(of.right, lx)
        .addScaledVector(of.up, ly)
        .addScaledVector(of.fwd, lz);
    }

    const hit = profile.coreBVH.closestPointToPoint(restGuess.x, restGuess.y, restGuess.z);
    if (hit) {
      const f = hit.triangleIndex * 3;
      const i0 = profile.coreBVH.indices[f]!;
      const i1 = profile.coreBVH.indices[f + 1]!;
      const i2 = profile.coreBVH.indices[f + 2]!;
      triA.fromArray(a.positions, 3 * i0);
      triB.fromArray(a.positions, 3 * i1);
      triC.fromArray(a.positions, 3 * i2);
      if (!T.Triangle.getBarycoord(hit.point, triA, triB, triC, bary)) bary.set(1, 0, 0);
      const bw0 = clamp(bary.x, 0, 1),
        bw1 = clamp(bary.y, 0, 1),
        bw2 = Math.max(0, 1 - bw0 - bw1);

      for (let k = 0; k < 3; k++) {
        reprojectedRest[3 * i + k] =
          a.positions[3 * i0 + k]! * bw0 + a.positions[3 * i1 + k]! * bw1 + a.positions[3 * i2 + k]! * bw2;
        reprojectedAxis[3 * i + k] =
          a.normals[3 * i0 + k]! * bw0 + a.normals[3 * i1 + k]! * bw1 + a.normals[3 * i2 + k]! * bw2;
      }
      const nLen = Math.hypot(reprojectedAxis[3 * i]!, reprojectedAxis[3 * i + 1]!, reprojectedAxis[3 * i + 2]!);
      if (nLen > 1e-6) {
        reprojectedAxis[3 * i]! /= nLen;
        reprojectedAxis[3 * i + 1]! /= nLen;
        reprojectedAxis[3 * i + 2]! /= nLen;
      }
      for (let k = 0; k < 4; k++) {
        pigment[4 * i + k] = Math.round(
          a.pigment[4 * i0 + k]! * bw0 + a.pigment[4 * i1 + k]! * bw1 + a.pigment[4 * i2 + k]! * bw2,
        );
      }
    } else {
      reprojectedRest.set(corePos.subarray(3 * i, 3 * i + 3), 3 * i);
      reprojectedAxis.set(coreNormals.subarray(3 * i, 3 * i + 3), 3 * i);
      pigment[4 * i] = 190;
      pigment[4 * i + 1] = 180;
      pigment[4 * i + 2] = 165;
      pigment[4 * i + 3] = 255;
    }

    // Encode tone identically to CreatureDocument.ts
    for (let k = 0; k < 3; k++) {
      tone[4 * i + k] = 1 + Math.round(127.5 * (1 + coreNormals[3 * i + k]!)) + pigment[4 * i + k]! / 256;
    }
    tone[4 * i + 3] = 1 + pigment[4 * i + 3]!;
    uv[2 * i] = 0;
    uv[2 * i + 1] = 0;
    slot[i] = 0;
    regions[i] = 0;

    // Smooth 4-bone DQS weights from continuous field (spine bones + leg chain blend)
    const sb0 = spineBones[oSeg]!;
    const sb1 = spineBones[Math.min(spineBones.length - 1, oSeg + 1)]!;
    const spineW1 = clamp(oT, 0, 1);
    const spineW0 = 1 - spineW1;

    let legBlend = 0;
    let lb0 = sb0,
      lb1 = sb1,
      lt = 0;
    if (legCaps.length) {
      let bestCap = legCaps[0]!;
      let bestD = Infinity;
      for (const cap of legCaps) {
        const d = evalCapsule(cap, pt.x, pt.y, pt.z);
        if (d < bestD) {
          bestD = d;
          bestCap = cap;
        }
      }
      legBlend = T.MathUtils.smoothstep(dt - bestD, -blendLimb * 0.9, blendLimb * 0.9);
      if (legBlend > 0.01) {
        const ab = bestCap.b.clone().sub(bestCap.a);
        lt = clamp(pt.clone().sub(bestCap.a).dot(ab) / Math.max(1e-10, ab.lengthSq()), 0, 1);
        lb0 = bestCap.boneA;
        lb1 = bestCap.boneB;
      }
    }

    const infl = new Map<number, number>();
    const addW = (b: number, w: number) => {
      if (w > 1e-4) infl.set(b, (infl.get(b) ?? 0) + w);
    };
    addW(sb0, (1 - legBlend) * spineW0);
    addW(sb1, (1 - legBlend) * spineW1);
    if (legBlend > 0.01) {
      addW(lb0, legBlend * (1 - lt));
      addW(lb1, legBlend * lt);
    }
    const top4 = [...infl.entries()].sort((x, y) => y[1] - x[1]).slice(0, 4);
    const sumW = top4.reduce((acc, x) => acc + x[1], 0) || 1;
    let byteSum = 0;
    for (let k = 0; k < 4; k++) {
      const entry = top4[k];
      if (!entry) {
        bones[4 * i + k] = top4[0]?.[0] ?? sb0;
        weights[4 * i + k] = 0;
        colors[4 * i + k] = 0;
      } else {
        bones[4 * i + k] = entry[0];
        const wb = k === top4.length - 1 ? Math.max(0, 255 - byteSum) : Math.round((entry[1] / sumW) * 255);
        byteSum += wb;
        weights[4 * i + k] = wb;
        colors[4 * i + k] = wb / 255;
      }
    }
    // Ensure exact sum === 255
    if (byteSum !== 255) {
      weights[4 * i] = clamp(weights[4 * i]! + (255 - byteSum), 0, 255);
      colors[4 * i] = weights[4 * i]! / 255;
    }
  }

  // 6. Re-seat non-core organs (head, antlers, eyes, ears, tail, wings, hooves/paws) onto the new surface!
  const newCoreBVH = FlatBVH.build(corePos, coreIndices);
  const { headIndex, tailIndex } = spineHeadSide(an);
  const headShift = V().subVectors(
    curve.points[headIndex === 0 ? 0 : nNodes - 1]!,
    curve.restPoints[headIndex === 0 ? 0 : nNodes - 1]!,
  );
  const tailShift = V().subVectors(
    curve.points[tailIndex === 0 ? 0 : nNodes - 1]!,
    curve.restPoints[tailIndex === 0 ? 0 : nNodes - 1]!,
  );
  // Compute extra delta per root node relative to frame.nodeShifts so organs stay cleanly seated
  const rootExtraShift = new Map<number, T.Vector3>();
  const headRest = an.spine[headIndex]!;
  const headNewEnd = curve.points[headIndex === 0 ? 0 : nNodes - 1]!;
  const headBaseDelta = headNewEnd.clone().sub(headRest);
  const tailRest = an.spine[tailIndex]!;
  const tailNewEnd = curve.points[tailIndex === 0 ? 0 : nNodes - 1]!;
  const tailBaseDelta = tailNewEnd.clone().sub(tailRest);

  for (const [id, root] of an.hard) {
    if (root !== id || id === 1) continue;
    const node = h.nodes[id - 1]!;
    if (node.part[0] === 'L') continue;
    const origPos = V(node.matrix[3], node.matrix[7], node.matrix[11]);
    let desiredShift: T.Vector3;
    if (node.part[0] === 'H') {
      desiredShift = headBaseDelta.clone();
      const headEndIdx = headIndex === 0 ? 0 : nNodes - 1;
      const headNearIdx = headIndex === 0 ? Math.min(1, nNodes - 1) : Math.max(0, nNodes - 2);
      const headRad = curve.radii[headEndIdx] ?? 1;
      if (headRad > 1.05) {
        const fwdDir = curve.points[headEndIdx]!.clone().sub(curve.points[headNearIdx]!);
        if (fwdDir.lengthSq() > 1e-8) {
          fwdDir.normalize();
          desiredShift.addScaledVector(fwdDir, (headRad - 1) * an.axial * 0.085);
        }
      }
    } else if (node.part[0] === 'T') {
      desiredShift = tailBaseDelta.clone();
    } else {
      desiredShift = frame.nodeShifts[id - 1]!.clone();
    }
    const targetAnchor = origPos.clone().add(desiredShift);
    // Gently pull non-head surface mounts (wings/armor/glands) onto the new implicit core skin if detached
    if (node.part[0] !== 'H' && node.part[0] !== 'T') {
      const hit = newCoreBVH.closestPointToPoint(targetAnchor.x, targetAnchor.y, targetAnchor.z);
      if (hit && hit.distanceSq > (an.axial * 0.04) ** 2) {
        const surfacePull = hit.point.clone().sub(targetAnchor);
        desiredShift.addScaledVector(surfacePull, 0.72);
      }
    }
    rootExtraShift.set(id, desiredShift);
  }
  void headShift;
  void tailShift;

  // Copy & transform non-core vertices [origCoreCount .. h.vertCount - 1] into [newCoreCount .. totalVerts - 1]
  const vDelta = V();
  for (let srcIdx = origCoreCount; srcIdx < h.vertCount; srcIdx++) {
    const dstIdx = newCoreCount + (srcIdx - origCoreCount);
    const sId = a.slot[srcIdx]!;
    const rootId = sId ? an.hard.get(sId) : undefined;
    const nodeShift = rootId ? rootExtraShift.get(rootId) : undefined;
    const slotPart = sId > 0 ? h.nodes[sId - 1]?.part : undefined;

    if (nodeShift) {
      vDelta.copy(nodeShift);
    } else if (slotPart && slotPart[0] === 'T') {
      vDelta.copy(tailBaseDelta);
    } else {
      vDelta.set(0, 0, 0);
      for (let k = 0; k < 4; k++) {
        const b = a.bones[4 * srcIdx + k]!;
        const w = a.colors[4 * srcIdx + k]!;
        vDelta.addScaledVector(frame.shifts[b]!, w);
      }
    }

    positions[3 * dstIdx] = a.positions[3 * srcIdx]! + vDelta.x;
    positions[3 * dstIdx + 1] = a.positions[3 * srcIdx + 1]! + vDelta.y;
    positions[3 * dstIdx + 2] = a.positions[3 * srcIdx + 2]! + vDelta.z;

    normals[3 * dstIdx] = a.normals[3 * srcIdx]!;
    normals[3 * dstIdx + 1] = a.normals[3 * srcIdx + 1]!;
    normals[3 * dstIdx + 2] = a.normals[3 * srcIdx + 2]!;

    reprojectedRest[3 * dstIdx] = a.positions[3 * srcIdx]!;
    reprojectedRest[3 * dstIdx + 1] = a.positions[3 * srcIdx + 1]!;
    reprojectedRest[3 * dstIdx + 2] = a.positions[3 * srcIdx + 2]!;
    reprojectedAxis[3 * dstIdx] = a.normals[3 * srcIdx]!;
    reprojectedAxis[3 * dstIdx + 1] = a.normals[3 * srcIdx + 1]!;
    reprojectedAxis[3 * dstIdx + 2] = a.normals[3 * srcIdx + 2]!;

    uv[2 * dstIdx] = a.uv[2 * srcIdx]!;
    uv[2 * dstIdx + 1] = a.uv[2 * srcIdx + 1]!;
    for (let k = 0; k < 4; k++) {
      tone[4 * dstIdx + k] = a.tone[4 * srcIdx + k]!;
      colors[4 * dstIdx + k] = a.colors[4 * srcIdx + k]!;
      bones[4 * dstIdx + k] = a.bones[4 * srcIdx + k]!;
      weights[4 * dstIdx + k] = a.weights[4 * srcIdx + k]!;
      pigment[4 * dstIdx + k] = a.pigment[4 * srcIdx + k]!;
    }
    slot[dstIdx] = a.slot[srcIdx]!;
    regions[dstIdx] = a.regions[srcIdx]!;
    local[dstIdx] = a.local[srcIdx]!;
  }

  // Update frame.shifts & nodeShifts for head/tail/non-core bones so rebindNative keeps animation aligned!
  for (const [id, root] of an.hard) {
    const sh = rootExtraShift.get(root);
    if (sh) frame.nodeShifts[id - 1]!.copy(sh);
  }
  for (let b = 0; b < frame.shifts.length; b++) {
    if (an.legIds.has(b) || spineBones.includes(b)) continue;
    const sId = an.slot[b] || (h.rigTags!.headBones.includes(b) ? an.head : 0);
    const root = sId ? an.hard.get(sId) : undefined;
    const sh = root ? rootExtraShift.get(root) : undefined;
    if (sh) frame.shifts[b]!.copy(sh);
  }
  // Map original spine bone shifts to their corresponding locations on the edited variable curve
  for (let si = 0; si < spineBones.length; si++) {
    const u = spineBones.length > 1 ? si / (spineBones.length - 1) : 0;
    const targetPt = spineSpline.getPoint(u);
    frame.shifts[spineBones[si]!]!.copy(targetPt).sub(an.bones[spineBones[si]!]!);
  }

  // 7. Assemble unified index buffer: [new WASM core triangles, shifted non-core triangles]
  const nonCoreTris: number[] = [];
  const vertOffset = newCoreCount - origCoreCount;
  for (let i = 0; i < h.lod0Count; i += 3) {
    const i0 = a.index[i]!,
      i1 = a.index[i + 1]!,
      i2 = a.index[i + 2]!;
    if (i0 < origCoreCount && i1 < origCoreCount && i2 < origCoreCount) continue;
    if (i0 < origCoreCount || i1 < origCoreCount || i2 < origCoreCount) continue;
    nonCoreTris.push(i0 + vertOffset, i1 + vertOffset, i2 + vertOffset);
  }
  const index = new Uint16Array(coreIndices.length + nonCoreTris.length);
  index.set(coreIndices, 0);
  index.set(nonCoreTris, coreIndices.length);

  // Update header metadata, nodes, mouthRest, rigTags, bounds
  const nodes = h.nodes.map((v, j) => {
    const matrix = v.matrix.slice();
    const sh = frame.nodeShifts[j]!;
    matrix[3] += sh.x;
    matrix[7] += sh.y;
    matrix[11] += sh.z;
    return { ...v, matrix };
  });
  const mouthRest = V()
    .fromArray(h.mouthRest)
    .add(frame.shifts[h.mouthBone] ?? frame.nodeShifts[(an.head || 1) - 1]!)
    .toArray();
  const rigTags = {
    ...h.rigTags!,
    footBones: h.rigTags!.footBones.map((o) => ({
      ...o,
      x: o.x + frame.shifts[o.bone]!.x,
      z: o.z + frame.shifts[o.bone]!.z,
    })),
    wingSockets: h.rigTags!.wingSockets?.map((o) => ({
      ...o,
      pivot: V().fromArray(o.pivot).add(frame.shifts[o.bones[0]!]!).toArray(),
    })),
  };
  const box = new T.Box3().setFromArray(positions);
  const sz = box.getSize(V());

  return {
    ...a,
    positions,
    normals,
    uv,
    tone,
    colors,
    bones,
    weights,
    pigment,
    slot,
    regions,
    local,
    index,
    reprojectedRest,
    reprojectedAxis,
    implicitCore: true,
    header: {
      ...h,
      vertCount: totalVerts,
      patchCount: newCoreCount,
      lod0Count: index.length,
      lod1Count: 0,
      lod2Count: 0,
      surface: { coreCount: newCoreCount },
      rigTags,
      nodes,
      mouthRest,
      height: sz.y,
      span: Math.max(sz.x, sz.y, sz.z),
      minPos: box.min.toArray(),
      maxPos: box.max.toArray(),
    },
  };
}
