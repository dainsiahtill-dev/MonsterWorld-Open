// UTF-8. Engine-Agnostic Unit Dual Quaternion (SE(3)) Math, Structural Vector/Quaternion Ops & GPU Uniform Packer.
// Zero external dependencies (no Three.js, no Cocos, no DOM) — structural `Vec3Like` / `QuatLike` types work
// directly with plain objects, `THREE.Vector3` / `THREE.Quaternion`, and `cc.Vec3` / `cc.Quat`.

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface QuatLike {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface Vec4Like {
  x: number;
  y: number;
  z: number;
  w: number;
}

export function v3(x = 0, y = 0, z = 0): Vec3Like {
  return { x, y, z };
}

export function v3Set(out: Vec3Like, x: number, y: number, z: number): Vec3Like {
  out.x = x;
  out.y = y;
  out.z = z;
  return out;
}

export function v3Copy(out: Vec3Like, a: Readonly<Vec3Like>): Vec3Like {
  out.x = a.x;
  out.y = a.y;
  out.z = a.z;
  return out;
}

export function v3Add(out: Vec3Like, a: Readonly<Vec3Like>, b: Readonly<Vec3Like>): Vec3Like {
  out.x = a.x + b.x;
  out.y = a.y + b.y;
  out.z = a.z + b.z;
  return out;
}

export function v3Sub(out: Vec3Like, a: Readonly<Vec3Like>, b: Readonly<Vec3Like>): Vec3Like {
  out.x = a.x - b.x;
  out.y = a.y - b.y;
  out.z = a.z - b.z;
  return out;
}

export function v3AddScaled(out: Vec3Like, a: Readonly<Vec3Like>, b: Readonly<Vec3Like>, s: number): Vec3Like {
  out.x = a.x + b.x * s;
  out.y = a.y + b.y * s;
  out.z = a.z + b.z * s;
  return out;
}

export function v3Lerp(out: Vec3Like, a: Readonly<Vec3Like>, b: Readonly<Vec3Like>, t: number): Vec3Like {
  out.x = a.x + (b.x - a.x) * t;
  out.y = a.y + (b.y - a.y) * t;
  out.z = a.z + (b.z - a.z) * t;
  return out;
}

export function v3Dot(a: Readonly<Vec3Like>, b: Readonly<Vec3Like>): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function v3Cross(out: Vec3Like, a: Readonly<Vec3Like>, b: Readonly<Vec3Like>): Vec3Like {
  const ax = a.x, ay = a.y, az = a.z;
  const bx = b.x, by = b.y, bz = b.z;
  out.x = ay * bz - az * by;
  out.y = az * bx - ax * bz;
  out.z = ax * by - ay * bx;
  return out;
}

export function v3LenSq(a: Readonly<Vec3Like>): number {
  return a.x * a.x + a.y * a.y + a.z * a.z;
}

export function v3Len(a: Readonly<Vec3Like>): number {
  return Math.hypot(a.x, a.y, a.z);
}

export function v3Dist(a: Readonly<Vec3Like>, b: Readonly<Vec3Like>): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

export function v3Norm(out: Vec3Like, a: Readonly<Vec3Like>): Vec3Like {
  const l = Math.hypot(a.x, a.y, a.z);
  if (l > 1e-12) {
    const inv = 1 / l;
    out.x = a.x * inv;
    out.y = a.y * inv;
    out.z = a.z * inv;
  } else {
    out.x = 0;
    out.y = 0;
    out.z = 0;
  }
  return out;
}

export function qIdentity(out: QuatLike = { x: 0, y: 0, z: 0, w: 1 }): QuatLike {
  out.x = 0;
  out.y = 0;
  out.z = 0;
  out.w = 1;
  return out;
}

export function qNorm(out: QuatLike, q: Readonly<QuatLike>): QuatLike {
  const l = Math.hypot(q.x, q.y, q.z, q.w);
  if (l > 1e-12) {
    const inv = 1 / l;
    out.x = q.x * inv;
    out.y = q.y * inv;
    out.z = q.z * inv;
    out.w = q.w * inv;
  } else {
    out.x = 0;
    out.y = 0;
    out.z = 0;
    out.w = 1;
  }
  return out;
}

export function qMul(out: QuatLike, a: Readonly<QuatLike>, b: Readonly<QuatLike>): QuatLike {
  const ax = a.x, ay = a.y, az = a.z, aw = a.w;
  const bx = b.x, by = b.y, bz = b.z, bw = b.w;
  out.x = aw * bx + ax * bw + ay * bz - az * by;
  out.y = aw * by - ax * bz + ay * bw + az * bx;
  out.z = aw * bz + ax * by - ay * bx + az * bw;
  out.w = aw * bw - ax * bx - ay * by - az * bz;
  return out;
}

export function qConj(out: QuatLike, q: Readonly<QuatLike>): QuatLike {
  out.x = -q.x;
  out.y = -q.y;
  out.z = -q.z;
  out.w = q.w;
  return out;
}

export function qFromAxisAngle(out: QuatLike, axis: Readonly<Vec3Like>, rad: number): QuatLike {
  const half = rad * 0.5;
  const s = Math.sin(half);
  const len = Math.hypot(axis.x, axis.y, axis.z);
  const inv = len > 1e-12 ? s / len : 0;
  out.x = axis.x * inv;
  out.y = axis.y * inv;
  out.z = axis.z * inv;
  out.w = Math.cos(half);
  return out;
}

export function qFromEulerXYZ(out: QuatLike, rx: number, ry: number, rz: number): QuatLike {
  const cx = Math.cos(rx * 0.5), sx = Math.sin(rx * 0.5);
  const cy = Math.cos(ry * 0.5), sy = Math.sin(ry * 0.5);
  const cz = Math.cos(rz * 0.5), sz = Math.sin(rz * 0.5);
  out.x = sx * cy * cz + cx * sy * sz;
  out.y = cx * sy * cz - sx * cy * sz;
  out.z = cx * cy * sz - sx * sy * cz;
  out.w = cx * cy * cz + sx * sy * sz;
  return qNorm(out, out);
}

/** Shortest-arc unit quaternion rotating unit vector `from` onto unit vector `to`. */
export function qFromUnitVectors(out: QuatLike, from: Readonly<Vec3Like>, to: Readonly<Vec3Like>): QuatLike {
  let r = v3Dot(from, to) + 1;
  if (r < 1e-6) {
    r = 0;
    if (Math.abs(from.x) > Math.abs(from.z)) {
      out.x = -from.y;
      out.y = from.x;
      out.z = 0;
      out.w = 0;
    } else {
      out.x = 0;
      out.y = -from.z;
      out.z = from.y;
      out.w = 0;
    }
  } else {
    out.x = from.y * to.z - from.z * to.y;
    out.y = from.z * to.x - from.x * to.z;
    out.z = from.x * to.y - from.y * to.x;
    out.w = r;
  }
  return qNorm(out, out);
}

export function qRotateVec3(out: Vec3Like, q: Readonly<QuatLike>, v: Readonly<Vec3Like>): Vec3Like {
  const qx = q.x, qy = q.y, qz = q.z, qw = q.w;
  const vx = v.x, vy = v.y, vz = v.z;
  const cx = qy * vz - qz * vy + qw * vx;
  const cy = qz * vx - qx * vz + qw * vy;
  const cz = qx * vy - qy * vx + qw * vz;
  out.x = vx + 2 * (qy * cz - qz * cy);
  out.y = vy + 2 * (qz * cx - qx * cz);
  out.z = vz + 2 * (qx * cy - qy * cx);
  return out;
}

/**
 * Engine-agnostic Unit Dual Quaternion representing a rigid SE(3) transformation (Kavan et al., I3D 2007).
 */
export class DualQuatCore {
  public readonly real: QuatLike;
  public readonly dual: QuatLike;

  constructor(
    real: QuatLike = { x: 0, y: 0, z: 0, w: 1 },
    dual: QuatLike = { x: 0, y: 0, z: 0, w: 0 },
  ) {
    this.real = real;
    this.dual = dual;
  }

  public setIdentity(): this {
    this.real.x = 0;
    this.real.y = 0;
    this.real.z = 0;
    this.real.w = 1;
    this.dual.x = 0;
    this.dual.y = 0;
    this.dual.z = 0;
    this.dual.w = 0;
    return this;
  }

  public setFromRotTrans(q: Readonly<QuatLike>, t: Readonly<Vec3Like>): this {
    qNorm(this.real, q);
    const rx = this.real.x;
    const ry = this.real.y;
    const rz = this.real.z;
    const rw = this.real.w;
    this.dual.x = 0.5 * (t.x * rw + t.y * rz - t.z * ry);
    this.dual.y = 0.5 * (-t.x * rz + t.y * rw + t.z * rx);
    this.dual.z = 0.5 * (t.x * ry - t.y * rx + t.z * rw);
    this.dual.w = 0.5 * (-t.x * rx - t.y * ry - t.z * rz);
    return this;
  }

  /**
   * Computes skinning delta dual quaternion transforming a mesh point from bind/rest pose `restPos`
   * into posed bone frame `(deltaRot, curPos)` with zero heap allocations.
   */
  public setSkinDelta(
    restPos: Readonly<Vec3Like>,
    curPos: Readonly<Vec3Like>,
    deltaRot: Readonly<QuatLike>,
  ): this {
    const r = qNorm(this.real, deltaRot);
    const qx = r.x, qy = r.y, qz = r.z, qw = r.w;
    const cx = qy * restPos.z - qz * restPos.y + qw * restPos.x;
    const cy = qz * restPos.x - qx * restPos.z + qw * restPos.y;
    const cz = qx * restPos.y - qy * restPos.x + qw * restPos.z;
    const rpx = restPos.x + 2 * (qy * cz - qz * cy);
    const rpy = restPos.y + 2 * (qz * cx - qx * cz);
    const rpz = restPos.z + 2 * (qx * cy - qy * cx);

    const tx = curPos.x - rpx;
    const ty = curPos.y - rpy;
    const tz = curPos.z - rpz;
    this.dual.x = 0.5 * (tx * qw + ty * qz - tz * qy);
    this.dual.y = 0.5 * (-tx * qz + ty * qw + tz * qx);
    this.dual.z = 0.5 * (tx * qy - ty * qx + tz * qw);
    this.dual.w = 0.5 * (-tx * qx - ty * qy - tz * qz);
    return this;
  }

  public normalize(): this {
    const r = this.real;
    const d = this.dual;
    const magSq = r.x * r.x + r.y * r.y + r.z * r.z + r.w * r.w;
    if (magSq < 1e-16) return this.setIdentity();
    const inv = 1 / Math.sqrt(magSq);
    r.x *= inv;
    r.y *= inv;
    r.z *= inv;
    r.w *= inv;
    d.x *= inv;
    d.y *= inv;
    d.z *= inv;
    d.w *= inv;
    const dot = r.x * d.x + r.y * d.y + r.z * d.z + r.w * d.w;
    d.x -= dot * r.x;
    d.y -= dot * r.y;
    d.z -= dot * r.z;
    d.w -= dot * r.w;
    return this;
  }

  public multiplyInto<T extends { real: QuatLike; dual: QuatLike }>(
    rhs: Readonly<{ real: Readonly<QuatLike>; dual: Readonly<QuatLike> }>,
    out: T,
  ): T {
    const ar = this.real, ad = this.dual;
    const br = rhs.real, bd = rhs.dual;
    const rx = ar.w * br.x + ar.x * br.w + ar.y * br.z - ar.z * br.y;
    const ry = ar.w * br.y - ar.x * br.z + ar.y * br.w + ar.z * br.x;
    const rz = ar.w * br.z + ar.x * br.y - ar.y * br.x + ar.z * br.w;
    const rw = ar.w * br.w - ar.x * br.x - ar.y * br.y - ar.z * br.z;
    const dx =
      (ar.w * bd.x + ar.x * bd.w + ar.y * bd.z - ar.z * bd.y) +
      (ad.w * br.x + ad.x * br.w + ad.y * br.z - ad.z * br.y);
    const dy =
      (ar.w * bd.y - ar.x * bd.z + ar.y * bd.w + ar.z * bd.x) +
      (ad.w * br.y - ad.x * br.z + ad.y * br.w + ad.z * br.x);
    const dz =
      (ar.w * bd.z + ar.x * bd.y - ar.y * bd.x + ar.z * bd.w) +
      (ad.w * br.z + ad.x * br.y - ad.y * br.x + ad.z * br.w);
    const dw =
      (ar.w * bd.w - ar.x * bd.x - ar.y * bd.y - ar.z * bd.z) +
      (ad.w * br.w - ad.x * br.x - ad.y * br.y - ad.z * br.z);
    out.real.x = rx;
    out.real.y = ry;
    out.real.z = rz;
    out.real.w = rw;
    out.dual.x = dx;
    out.dual.y = dy;
    out.dual.z = dz;
    out.dual.w = dw;
    return out;
  }

  public getTranslation<T extends Vec3Like = Vec3Like>(out: T = v3() as T): T {
    const r = this.real, d = this.dual;
    out.x = 2 * (-d.w * r.x + d.x * r.w - d.y * r.z + d.z * r.y);
    out.y = 2 * (-d.w * r.y + d.x * r.z + d.y * r.w - d.z * r.x);
    out.z = 2 * (-d.w * r.z - d.x * r.y + d.y * r.x + d.z * r.w);
    return out;
  }

  public transformPoint<T extends Vec3Like = Vec3Like>(p: Readonly<Vec3Like>, out: T = v3() as T): T {
    const r = this.real, d = this.dual;
    const cx = r.y * p.z - r.z * p.y + r.w * p.x;
    const cy = r.z * p.x - r.x * p.z + r.w * p.y;
    const cz = r.x * p.y - r.y * p.x + r.w * p.z;
    const tx = 2 * (-d.w * r.x + d.x * r.w - d.y * r.z + d.z * r.y);
    const ty = 2 * (-d.w * r.y + d.x * r.z + d.y * r.w - d.z * r.x);
    const tz = 2 * (-d.w * r.z - d.x * r.y + d.y * r.x + d.z * r.w);
    out.x = p.x + 2 * (r.y * cz - r.z * cy) + tx;
    out.y = p.y + 2 * (r.z * cx - r.x * cz) + ty;
    out.z = p.z + 2 * (r.x * cy - r.y * cx) + tz;
    return out;
  }

  public transformVector<T extends Vec3Like = Vec3Like>(v: Readonly<Vec3Like>, out: T = v3() as T): T {
    qRotateVec3(out, this.real, v);
    return out;
  }
}

export { DualQuatCore as WildDualQuat };

/** Packs `boneDQs` into pre-allocated GPU uniform `Vec4Like[]` arrays (zero GC). */
export function packDualQuatUniforms(
  boneDQs: readonly Readonly<{ real: Readonly<QuatLike>; dual: Readonly<QuatLike> }>[],
  outReal: Vec4Like[],
  outDual: Vec4Like[],
): void {
  const n = Math.min(boneDQs.length, outReal.length, outDual.length);
  for (let i = 0; i < n; i++) {
    const dq = boneDQs[i]!;
    const r = outReal[i]!;
    const d = outDual[i]!;
    r.x = dq.real.x;
    r.y = dq.real.y;
    r.z = dq.real.z;
    r.w = dq.real.w;
    d.x = dq.dual.x;
    d.y = dq.dual.y;
    d.z = dq.dual.z;
    d.w = dq.dual.w;
  }
}

// ---- Tuple Quaternion `[x, y, z, w]` & Point `[x, y, z]` Helpers ----

export function qMul4(a: readonly number[], b: readonly number[]): [number, number, number, number] {
  const ax = a[0]!, ay = a[1]!, az = a[2]!, aw = a[3]!;
  const bx = b[0]!, by = b[1]!, bz = b[2]!, bw = b[3]!;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export function qInv4(q: readonly number[]): [number, number, number, number] {
  const x = q[0]!, y = q[1]!, z = q[2]!, w = q[3]!;
  const l2 = x * x + y * y + z * z + w * w;
  if (l2 <= 1e-12) return [0, 0, 0, 1];
  const inv = 1 / l2;
  return [-x * inv, -y * inv, -z * inv, w * inv];
}

export function qNorm4(q: readonly number[]): [number, number, number, number] {
  const x = q[0]!, y = q[1]!, z = q[2]!, w = q[3]!;
  const l = Math.hypot(x, y, z, w);
  if (l <= 1e-12) return [0, 0, 0, 1];
  const inv = 1 / l;
  return [x * inv, y * inv, z * inv, w * inv];
}

export function qSlerp4(a: readonly number[], b: readonly number[], t: number): [number, number, number, number] {
  const an = qNorm4(a);
  let bx = b[0]!, by = b[1]!, bz = b[2]!, bw = b[3]!;
  const bl = Math.hypot(bx, by, bz, bw) || 1;
  bx /= bl; by /= bl; bz /= bl; bw /= bl;
  let dot = an[0] * bx + an[1] * by + an[2] * bz + an[3] * bw;
  if (dot < 0) {
    dot = -dot;
    bx = -bx; by = -by; bz = -bz; bw = -bw;
  }
  if (dot > 0.9995) {
    return qNorm4([
      an[0] + (bx - an[0]) * t,
      an[1] + (by - an[1]) * t,
      an[2] + (bz - an[2]) * t,
      an[3] + (bw - an[3]) * t,
    ]);
  }
  const theta = Math.acos(Math.max(-1, Math.min(1, dot)));
  const sinT = Math.sin(theta);
  const wa = Math.sin((1 - t) * theta) / sinT;
  const wb = Math.sin(t * theta) / sinT;
  return [
    an[0] * wa + bx * wb,
    an[1] * wa + by * wb,
    an[2] * wa + bz * wb,
    an[3] * wa + bw * wb,
  ];
}

export function qRotatePoint(q: readonly number[], v: readonly number[]): [number, number, number] {
  const qx = q[0]!, qy = q[1]!, qz = q[2]!, qw = q[3]!;
  const vx = v[0]!, vy = v[1]!, vz = v[2]!;
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  return [
    vx + qw * tx + (qy * tz - qz * ty),
    vy + qw * ty + (qz * tx - qx * tz),
    vz + qw * tz + (qx * ty - qy * tx),
  ];
}

/** Shortest-arc unit quaternion `[qx, qy, qz, qw]` rotating unit vector `(ax, ay, az)` onto `(bx, by, bz)`. */
export function quatFromUnitToUnit4(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
): [number, number, number, number] {
  const dot = ax * bx + ay * by + az * bz;
  if (dot > 0.999995) return [0, 0, 0, 1];
  if (dot < -0.999995) {
    let ox = 1, oy = 0, oz = 0;
    if (Math.abs(ax) > 0.85) {
      ox = 0;
      oy = 1;
      oz = 0;
    }
    const cx = ay * oz - az * oy;
    const cy = az * ox - ax * oz;
    const cz = ax * oy - ay * ox;
    const cl = Math.hypot(cx, cy, cz) || 1;
    return [cx / cl, cy / cl, cz / cl, 0];
  }
  const cx = ay * bz - az * by;
  const cy = az * bx - ax * bz;
  const cz = ax * by - ay * bx;
  const w = 1 + dot;
  const l = Math.hypot(cx, cy, cz, w) || 1;
  return [cx / l, cy / l, cz / l, w / l];
}
