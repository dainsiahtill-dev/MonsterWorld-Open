// Quaternion operations shared by analysis, sampling and mounted followers.
import { clamp, smoothstep } from '../../engine-math/src/Scalar';

export { clamp, smoothstep };

export type Vec3Tuple = [number, number, number];
export type Quat4Tuple = [number, number, number, number];

export interface NeutralMountFollowerLink {
  readonly host: readonly number[];
  readonly bones: readonly number[];
}

export function qMul(a: readonly number[], b: readonly number[], out: Quat4Tuple): Quat4Tuple {
  const ax = a[0]!,
    ay = a[1]!,
    az = a[2]!,
    aw = a[3]!;
  const bx = b[0]!,
    by = b[1]!,
    bz = b[2]!,
    bw = b[3]!;
  out[0] = aw * bx + ax * bw + ay * bz - az * by;
  out[1] = aw * by - ax * bz + ay * bw + az * bx;
  out[2] = aw * bz + ax * by - ay * bx + az * bw;
  out[3] = aw * bw - ax * bx - ay * by - az * bz;
  const l = Math.hypot(out[0], out[1], out[2], out[3]) || 1;
  out[0] /= l;
  out[1] /= l;
  out[2] /= l;
  out[3] /= l;
  return out;
}

export function qConj(q: readonly number[], out: Quat4Tuple): Quat4Tuple {
  out[0] = -q[0]!;
  out[1] = -q[1]!;
  out[2] = -q[2]!;
  out[3] = q[3]!;
  return out;
}

export function qRotateVec(
  q: readonly number[],
  vx: number,
  vy: number,
  vz: number,
  out: Vec3Tuple,
): Vec3Tuple {
  const qx = q[0]!,
    qy = q[1]!,
    qz = q[2]!,
    qw = q[3]!;
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  out[0] = vx + qw * tx + (qy * tz - qz * ty);
  out[1] = vy + qw * ty + (qz * tx - qx * tz);
  out[2] = vz + qw * tz + (qx * ty - qy * tx);
  return out;
}

export function qFromAxisAngle(
  ax: number,
  ay: number,
  az: number,
  angle: number,
  out: Quat4Tuple,
): Quat4Tuple {
  const l = Math.hypot(ax, ay, az);
  if (l < 1e-6 || Math.abs(angle) < 1e-6) {
    out[0] = 0;
    out[1] = 0;
    out[2] = 0;
    out[3] = 1;
    return out;
  }
  const half = angle * 0.5;
  const s = Math.sin(half) / l;
  out[0] = ax * s;
  out[1] = ay * s;
  out[2] = az * s;
  out[3] = Math.cos(half);
  return out;
}

export function qScaleAngle(
  q: readonly number[],
  factor: number,
  maxRad: number,
  out: Quat4Tuple,
): Quat4Tuple {
  let qx = q[0]!,
    qy = q[1]!,
    qz = q[2]!,
    qw = q[3]!;
  const l = Math.hypot(qx, qy, qz, qw) || 1;
  qx /= l;
  qy /= l;
  qz /= l;
  qw /= l;
  if (qw < 0) {
    qx = -qx;
    qy = -qy;
    qz = -qz;
    qw = -qw;
  }
  const sinH = Math.hypot(qx, qy, qz);
  if (sinH < 1e-6) {
    out[0] = 0;
    out[1] = 0;
    out[2] = 0;
    out[3] = 1;
    return out;
  }
  let ang = 2 * Math.atan2(sinH, qw) * factor;
  if (maxRad > 0) ang = clamp(ang, -maxRad, maxRad);
  const half = ang * 0.5;
  const s = Math.sin(half) / sinH;
  out[0] = qx * s;
  out[1] = qy * s;
  out[2] = qz * s;
  out[3] = Math.cos(half);
  return out;
}

export function qSlerp(a: readonly number[], b: readonly number[], t: number, out: Quat4Tuple): Quat4Tuple {
  let bx = b[0]!,
    by = b[1]!,
    bz = b[2]!,
    bw = b[3]!;
  let dot = a[0]! * bx + a[1]! * by + a[2]! * bz + a[3]! * bw;
  if (dot < 0) {
    dot = -dot;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }
  if (dot > 0.9995) {
    out[0] = a[0]! + (bx - a[0]!) * t;
    out[1] = a[1]! + (by - a[1]!) * t;
    out[2] = a[2]! + (bz - a[2]!) * t;
    out[3] = a[3]! + (bw - a[3]!) * t;
    const l = Math.hypot(out[0], out[1], out[2], out[3]) || 1;
    out[0] /= l;
    out[1] /= l;
    out[2] /= l;
    out[3] /= l;
    return out;
  }
  const theta = Math.acos(clamp(dot, -1, 1));
  const sinT = Math.sin(theta);
  const wa = Math.sin((1 - t) * theta) / sinT;
  const wb = Math.sin(t * theta) / sinT;
  out[0] = a[0]! * wa + bx * wb;
  out[1] = a[1]! * wa + by * wb;
  out[2] = a[2]! * wa + bz * wb;
  out[3] = a[3]! * wa + bw * wb;
  return out;
}

export function qFromTo(
  uxIn: number,
  uyIn: number,
  uzIn: number,
  vxIn: number,
  vyIn: number,
  vzIn: number,
  out: Quat4Tuple,
): Quat4Tuple {
  const lu = Math.hypot(uxIn, uyIn, uzIn);
  const lv = Math.hypot(vxIn, vyIn, vzIn);
  if (lu < 1e-6 || lv < 1e-6) {
    out[0] = 0;
    out[1] = 0;
    out[2] = 0;
    out[3] = 1;
    return out;
  }
  const ux = uxIn / lu,
    uy = uyIn / lu,
    uz = uzIn / lu;
  const vx = vxIn / lv,
    vy = vyIn / lv,
    vz = vzIn / lv;
  const dot = clamp(ux * vx + uy * vy + uz * vz, -1, 1);
  if (dot > 0.9999) {
    out[0] = 0;
    out[1] = 0;
    out[2] = 0;
    out[3] = 1;
    return out;
  }
  if (dot < -0.9999) {
    let ax = 1,
      ay = 0;
    const az = 0;
    if (Math.abs(ux) > 0.85) {
      ax = 0;
      ay = 1;
    }
    const cx = uy * az - uz * ay,
      cy = uz * ax - ux * az,
      cz = ux * ay - uy * ax;
    const cl = Math.hypot(cx, cy, cz) || 1;
    out[0] = cx / cl;
    out[1] = cy / cl;
    out[2] = cz / cl;
    out[3] = 0;
    return out;
  }
  const cx = uy * vz - uz * vy;
  const cy = uz * vx - ux * vz;
  const cz = ux * vy - uy * vx;
  out[0] = cx;
  out[1] = cy;
  out[2] = cz;
  out[3] = 1 + dot;
  const l = Math.hypot(out[0], out[1], out[2], out[3]) || 1;
  out[0] /= l;
  out[1] /= l;
  out[2] /= l;
  out[3] /= l;
  return out;
}

export function quatToEulerYXZ(q: readonly number[]): Vec3Tuple {
  const x = q[0]!,
    y = q[1]!,
    z = q[2]!,
    w = q[3]!;
  const m12 = 2 * (y * z - w * x);
  const pitch = Math.asin(clamp(-m12, -1, 1));
  const yaw = Math.atan2(2 * (x * z + w * y), 1 - 2 * (x * x + y * y));
  const roll = Math.atan2(2 * (x * y + w * z), 1 - 2 * (x * x + z * z));
  return [pitch, yaw, roll];
}

export function eulerYXZToQuat(pitch: number, yaw: number, roll: number, out: Quat4Tuple): Quat4Tuple {
  const hx = pitch * 0.5,
    hy = yaw * 0.5,
    hz = roll * 0.5;
  const cx = Math.cos(hx),
    sx = Math.sin(hx);
  const cy = Math.cos(hy),
    sy = Math.sin(hy);
  const cz = Math.cos(hz),
    sz = Math.sin(hz);
  out[0] = cy * sx * cz + sy * cx * sz;
  out[1] = sy * cx * cz - cy * sx * sz;
  out[2] = cy * cx * sz - sy * sx * cz;
  out[3] = cy * cx * cz + sy * sx * sz;
  return out;
}

export function packRigidToDqs(
  qxIn: number,
  qyIn: number,
  qzIn: number,
  qwIn: number,
  tx: number,
  ty: number,
  tz: number,
  dst: Float32Array,
  dstOff: number,
): void {
  const l = Math.hypot(qxIn, qyIn, qzIn, qwIn) || 1;
  let qx = qxIn / l,
    qy = qyIn / l,
    qz = qzIn / l,
    qw = qwIn / l;
  if (qw < 0) {
    qx = -qx;
    qy = -qy;
    qz = -qz;
    qw = -qw;
  }
  dst[dstOff] = qx;
  dst[dstOff + 1] = qy;
  dst[dstOff + 2] = qz;
  dst[dstOff + 3] = qw;
  dst[dstOff + 4] = 0.5 * (tx * qw + ty * qz - tz * qy);
  dst[dstOff + 5] = 0.5 * (-tx * qz + ty * qw + tz * qx);
  dst[dstOff + 6] = 0.5 * (tx * qy - ty * qx + tz * qw);
  dst[dstOff + 7] = 0.5 * (-tx * qx - ty * qy - tz * qz);
}

const _rotBindScratch: Vec3Tuple = [0, 0, 0];
const _rbtScratch: Vec3Tuple = [0, 0, 0];
const _qNewScratch: Quat4Tuple = [0, 0, 0, 1];
const _qBaseScratch: Quat4Tuple = [0, 0, 0, 1];

export function writeBoneRigidFromBind(
  bIdx: number,
  bindPivot: readonly number[],
  qBone: readonly number[],
  livePivot: readonly number[],
  dst: Float32Array,
  basePalette?: Float32Array | null,
): void {
  const bx = bindPivot[0]!,
    by = bindPivot[1]!,
    bz = bindPivot[2]!;
  qRotateVec(qBone, bx, by, bz, _rotBindScratch);
  const tx = livePivot[0]! - _rotBindScratch[0];
  const ty = livePivot[1]! - _rotBindScratch[1];
  const tz = livePivot[2]! - _rotBindScratch[2];

  const o = bIdx * 8;
  if (!basePalette) {
    packRigidToDqs(qBone[0]!, qBone[1]!, qBone[2]!, qBone[3]!, tx, ty, tz, dst, o);
    return;
  }

  const rx = basePalette[o]!,
    ry = basePalette[o + 1]!,
    rz = basePalette[o + 2]!,
    rw = basePalette[o + 3]!;
  const dx = basePalette[o + 4]!,
    dy = basePalette[o + 5]!,
    dz = basePalette[o + 6]!,
    dw = basePalette[o + 7]!;
  const s = Math.hypot(rx, ry, rz, rw) || 1;
  const invS = 1 / s;
  const bqx = rx * invS,
    bqy = ry * invS,
    bqz = rz * invS,
    bqw = rw * invS;
  const bvx = dx * invS,
    bvy = dy * invS,
    bvz = dz * invS,
    bvw = dw * invS;
  const btx = 2 * (bqw * bvx - bvw * bqx + (bqy * bvz - bqz * bvy));
  const bty = 2 * (bqw * bvy - bvw * bqy + (bqz * bvx - bqx * bvz));
  const btz = 2 * (bqw * bvz - bvw * bqz + (bqx * bvy - bqy * bvx));

  _qBaseScratch[0] = bqx;
  _qBaseScratch[1] = bqy;
  _qBaseScratch[2] = bqz;
  _qBaseScratch[3] = bqw;
  qMul(qBone, _qBaseScratch, _qNewScratch);
  qRotateVec(qBone, btx, bty, btz, _rbtScratch);
  const ntx = _rbtScratch[0] + tx;
  const nty = _rbtScratch[1] + ty;
  const ntz = _rbtScratch[2] + tz;

  packRigidToDqs(_qNewScratch[0], _qNewScratch[1], _qNewScratch[2], _qNewScratch[3], ntx, nty, ntz, dst, o);
  if (Math.abs(s - 1) > 1e-4) {
    for (let k = 0; k < 8; k++) dst[o + k]! *= s;
  }
}

export function pointToSegmentProj(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
): { t: number; dist: number } {
  const abx = bx - ax,
    aby = by - ay,
    abz = bz - az;
  const ab2 = abx * abx + aby * aby + abz * abz;
  if (ab2 < 1e-8) return { t: 0, dist: Math.hypot(px - ax, py - ay, pz - az) };
  const t = clamp(((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / ab2, 0, 1);
  const cx = ax + abx * t,
    cy = ay + aby * t,
    cz = az + abz * t;
  return { t, dist: Math.hypot(px - cx, py - cy, pz - cz) };
}

/**
 * Locks follower attachment bones (`rigTags.neutralMounts`) onto their weighted host skin basis
 * in Dual Quaternion space (eliminating screw-pitch drift even after sub-frame DLB interpolation!).
 */
export function driveNeutralMountFollowers(
  links: readonly NeutralMountFollowerLink[] | undefined,
  palette: Float32Array,
): void {
  if (!links || links.length === 0) return;
  for (let i = 0; i < links.length; i++) {
    const { host, bones } = links[i]!;
    if (!host.length) continue;
    const ref = host[0]! * 8;
    if (host.length === 2) {
      for (let b = 0; b < bones.length; b++) {
        palette.copyWithin(bones[b]! * 8, ref, ref + 8);
      }
      continue;
    }
    let x = 0,
      y = 0,
      z = 0,
      w = 0,
      u = 0,
      v = 0,
      t = 0,
      s = 0,
      scale = 0;
    for (let k = 0; k < host.length; k += 2) {
      const j = host[k]! * 8;
      const a = host[k + 1]! / 255;
      const len = Math.hypot(palette[j]!, palette[j + 1]!, palette[j + 2]!, palette[j + 3]!) || 1;
      let f = a / len;
      if (
        palette[j]! * palette[ref]! +
          palette[j + 1]! * palette[ref + 1]! +
          palette[j + 2]! * palette[ref + 2]! +
          palette[j + 3]! * palette[ref + 3]! <
        0
      ) {
        f = -f;
      }
      x += f * palette[j]!;
      y += f * palette[j + 1]!;
      z += f * palette[j + 2]!;
      w += f * palette[j + 3]!;
      u += f * palette[j + 4]!;
      v += f * palette[j + 5]!;
      t += f * palette[j + 6]!;
      s += f * palette[j + 7]!;
      scale += len * a;
    }
    const norm2 = Math.max(1e-12, x * x + y * y + z * z + w * w);
    const gain = scale / Math.sqrt(norm2);
    const dot = (x * u + y * v + z * t + w * s) / norm2;
    for (let b = 0; b < bones.length; b++) {
      const j = bones[b]! * 8;
      palette[j] = x * gain;
      palette[j + 1] = y * gain;
      palette[j + 2] = z * gain;
      palette[j + 3] = w * gain;
      palette[j + 4] = (u - x * dot) * gain;
      palette[j + 5] = (v - y * dot) * gain;
      palette[j + 6] = (t - z * dot) * gain;
      palette[j + 7] = (s - w * dot) * gain;
    }
  }
}
