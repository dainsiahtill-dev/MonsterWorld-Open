import { Vector3, BufferGeometry, BufferAttribute, MathUtils } from 'three';
import { ImplicitMesher } from '../../../packages/wasm-implicit-mesh/src/ImplicitMesher';
import { sminPoly } from '../../../packages/engine-math/src/SDF';
import { legSlot, legPose, hipHeight, type Design } from './design';
type XYZ = [number, number, number];
const kernel = await ImplicitMesher.create();
const V = (x: number, y: number, z: number) => new Vector3(x, y, z);
const smooth = (a: number, b: number, x: number) => MathUtils.smoothstep(x, a, b);
export function restSkeleton(d: Design) {
  const height = hipHeight(d);
  return Array.from({ length: d.legs }, (_, i) => {
    const slot = legSlot(d, i),
      a = slot.hip.clone();
    // The field is sampled in a neutral, slightly splayed bind pose.
    // The actual joint angles and segment lengths come from the IK solution.
    const r = d.legs === 1 ? 1.27 : d.legs === 2 ? 1.13 : d.legs === 4 ? 1 : 0.84;
    const offset = V(0, height, 0);
    const neutral = legSlot({ ...d, balance: 0 }, i);
    const pose = legPose(d, neutral, a.clone().add(offset), 0, 0);
    const middle = pose.mid.sub(offset),
      foot = pose.end.sub(offset);
    foot.y = 0.14 * r - height;
    return { slot, a, middle, foot, r };
  });
}
type Bind = ReturnType<typeof restSkeleton>[number];
function ell(x: number, y: number, z: number, rx: number, ry: number, rz: number) {
  const a = (x * x) / (rx * rx),
    b = (y * y) / (ry * ry),
    c = (z * z) / (rz * rz);
  const k = Math.sqrt(a + b + c);
  if (k < 1e-6) return -Math.min(rx, ry, rz);
  return (k * (k - 1)) / Math.sqrt(a / (rx * rx) + b / (ry * ry) + c / (rz * rz));
}
function capsule(a: Vector3, b: Vector3, r0: number, r1: number, belly: number) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    dz = b.z - a.z,
    inv = 1 / (dx * dx + dy * dy + dz * dz);
  return (x: number, y: number, z: number) => {
    x -= a.x;
    y -= a.y;
    z -= a.z;
    const t = Math.max(0, Math.min(1, (x * dx + y * dy + z * dz) * inv));
    x -= dx * t;
    y -= dy * t;
    z -= dz * t;
    return Math.sqrt(x * x + y * y + z * z) - r0 - (r1 - r0) * t - belly * 4 * t * (1 - t);
  };
}
function limbField({ a, middle, foot, r }: Bind) {
  const femur = capsule(a, middle, 0.191 * r, 0.124 * r, 0.044 * r);
  const tibia = capsule(middle, foot, 0.109 * r, 0.083 * r, 0.009 * r);
  return (x: number, y: number, z: number) => {
    let value = sminPoly(femur(x, y, z), tibia(x, y, z), 0.067 * r);
    if (y > foot.y + 0.32) return value;
    const u = (x - foot.x) / r,
      v = (y - foot.y) / r,
      w = (z - foot.z) / r;
    let paw = ell(u, v + 0.021, w - 0.038, 0.16, 0.118, 0.187);
    for (let j = -1; j <= 1; j++)
      paw = sminPoly(
        paw,
        ell(u - j * 0.093, v + 0.067, w - 0.165 + Math.abs(j) * 0.034, 0.07, 0.067, 0.107),
        0.019,
      );
    return sminPoly(value, paw * r, 0.065 * r);
  };
}
export function anatomy(d: Design) {
  const L = d.length,
    h = 0.49 + d.lift,
    F = 0.96 * L;
  const limbs = restSkeleton(d);
  const segments = limbs.map(limbField);
  const torso = (x: number, y: number, z: number) => {
    const belly = ell(x, y - 0.027, z + 0.07 * L, 0.677, 0.645, 1.197 * L);
    const chest = ell(x, y - 0.085, z - 0.47 * L, 0.566, 0.652, 0.65);
    const neck = ell(x, y - h * 0.48, z - 0.735 * L, 0.48, 0.545, 0.536);
    const skull = ell(x, y - h, z - F, 0.782, 0.715, 0.713);
    const jowl = ell(x, y - h + 0.195, z - F - 0.266, 0.743, 0.442, 0.513);
    const nose = ell(x, y - h + 0.143, z - F - 0.647, 0.405, 0.265, 0.27);
    return sminPoly(
      sminPoly(sminPoly(belly, chest, 0.205), neck, 0.19),
      sminPoly(sminPoly(skull, jowl, 0.146), nose, 0.107),
      0.182,
    );
  };
  const span = Math.max(
    0.98,
    ...limbs.map((b) => Math.max(Math.abs(b.middle.x), Math.abs(b.foot.x)) + 0.315),
  );
  const floor = -hipHeight(d);
  const boundsMin: XYZ = [-span, floor - 0.142, -1.36 * L - 0.52];
  const boundsMax: XYZ = [span, h + 0.91, F + 1.12];
  function surface(x: number, y: number, z: number) {
    const t = torso(x, y, z);
    if (y > 0.18) return t;
    let leg = 5;
    for (let k = 0; k < limbs.length; k++) {
      const { a, foot, slot, middle } = limbs[k];
      if (
        x * slot.side < -0.07 ||
        (Math.abs(z - a.z) > 0.95 && Math.abs(z - foot.z) > 0.75 && Math.abs(z - middle.z) > 0.63)
      )
        continue;
      leg = Math.min(leg, segments[k](x, y, z));
    }
    return sminPoly(t, leg, 0.148);
  }
  return { boundsMin, boundsMax, limbs, segments, torso, surface };
}
export type Field = ReturnType<typeof anatomy>;
type Surface = {
  g: BufferGeometry;
  joint: Uint8Array;
  weights: Float32Array;
  leg: Float32Array;
  toe: Float32Array;
  field: Field;
};
let cached: { key: string; data: Surface } | undefined;
export function buildField(d: Design, draft = false) {
  const key = [draft, d.length, d.lift, d.height, d.legs, d.stance].join('/');
  if (cached?.key === key) return cached.data;
  const field = anatomy(d),
    { boundsMin: min, boundsMax: max, limbs, segments, torso, surface } = field;
  const step = draft ? 0.072 : 0.043;
  const size = max.map((v, k) => Math.ceil((v - min[k]) / step) + 1) as XYZ;
  const a = kernel.meshSdf({ min, max, size }, surface);
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(a.positions, 3));
  g.setIndex(new BufferAttribute(a.indices, 1));
  g.computeVertexNormals();
  const pos = g.attributes.position,
    n = g.attributes.normal;
  let dot = 0;
  for (let i = 0; i < pos.count; i++) dot += pos.getX(i) * n.getX(i);
  if (dot < 0) {
    const idx = g.index!.array;
    for (let i = 0; i < idx.length; i += 3) [idx[i], idx[i + 2]] = [idx[i + 2], idx[i]];
    g.computeVertexNormals();
  }
  const joint = new Uint8Array(4 * pos.count),
    weights = new Float32Array(4 * pos.count);
  const leg = new Float32Array(pos.count),
    toe = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      y = pos.getY(i),
      z = pos.getZ(i),
      o = 4 * i;
    let best = Infinity,
      id = 0;
    for (let j = 0; j < limbs.length; j++) {
      const q = segments[j](x, y, z);
      if (q < best) {
        best = q;
        id = j;
      }
    }
    // Reconstruct normals from the same continuous field. In particular a
    // tetrahedron edge is not a shading crease on the cheek or shoulder.
    if (!draft) {
      const e = 0.012;
      const nx = surface(x + e, y, z) - surface(x - e, y, z),
        ny = surface(x, y + e, z) - surface(x, y - e, z),
        nz = surface(x, y, z + e) - surface(x, y, z - e);
      const m = Math.hypot(nx, ny, nz);
      if (m > 1e-7) n.setXYZ(i, nx / m, ny / m, nz / m);
    }
    const { a, middle, foot, r } = limbs[id];
    const blend = smooth(-0.114, 0.188, torso(x, y, z) - best) * smooth(-0.1, 0.195, a.y - y + 0.093);
    const neck = smooth(-0.89, -0.14, z - 0.96 * d.length + 0.8 * (y - 0.49 - d.lift));
    const knee = smooth(-0.167, 0.167, middle.y - y);
    const ankle = smooth(-0.039, 0.144, foot.y - y + 0.115);
    const base = 2 + id * 3;
    // Up to four influences near a socket. Use the same smooth field that
    // formed the skin, so no hidden leg shell can break through the torso.
    joint[o] = 0;
    if (ankle <= 0) {
      joint[o + 1] = 1;
      joint[o + 2] = base;
      joint[o + 3] = base + 1;
      weights[o] = (1 - blend) * (1 - neck);
      weights[o + 1] = (1 - blend) * neck;
      weights[o + 2] = blend * (1 - knee);
      weights[o + 3] = blend * knee;
    } else {
      joint[o + 1] = base;
      joint[o + 2] = base + 1;
      joint[o + 3] = base + 2;
      weights[o] = 1 - blend;
      weights[o + 1] = blend * (1 - knee) * (1 - ankle);
      weights[o + 2] = blend * knee * (1 - ankle);
      weights[o + 3] = blend * ankle;
    }
    leg[i] = blend;
    toe[i] = smooth(0.115, 0.232, (z - foot.z) / r) * smooth(0.05, 0.11, foot.y - y + 0.06) * blend;
  }
  g.computeBoundingSphere();
  g.computeBoundingBox();
  g.userData.backend = 'wasm';
  const data = { g, joint, weights, leg, toe, field };
  if (!draft) {
    cached?.data.g.dispose();
    cached = { key, data };
  }
  return data;
}
