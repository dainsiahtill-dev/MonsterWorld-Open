import { Matrix4, Quaternion, Vector3, type BufferGeometry } from 'three';

/**
 * Unit Dual Quaternion q = q_r + ε * q_d representing a 3D rigid body transformation (SE(3)).
 *
 * Dual-Quaternion Skinning (Kavan et al., I3D 2007 / TOG 2008) eliminates the classic
 * Linear Blend Skinning (LBS) "candy-wrapper" volume collapse artifact under joint twist.
 */
export class DualQuaternion {
  readonly real: Quaternion;
  readonly dual: Quaternion;

  constructor(real = new Quaternion(0, 0, 0, 1), dual = new Quaternion(0, 0, 0, 0)) {
    this.real = real;
    this.dual = dual;
  }

  static identity(): DualQuaternion {
    return new DualQuaternion(new Quaternion(0, 0, 0, 1), new Quaternion(0, 0, 0, 0));
  }

  static fromRotationTranslation(q: Quaternion, t: Vector3, out = new DualQuaternion()): DualQuaternion {
    out.real.copy(q).normalize();
    const rx = out.real.x;
    const ry = out.real.y;
    const rz = out.real.z;
    const rw = out.real.w;
    // q_d = 0.5 * (t_x i + t_y j + t_z k) * q_r
    out.dual.set(
      0.5 * (t.x * rw + t.y * rz - t.z * ry),
      0.5 * (-t.x * rz + t.y * rw + t.z * rx),
      0.5 * (t.x * ry - t.y * rx + t.z * rw),
      0.5 * (-t.x * rx - t.y * ry - t.z * rz),
    );
    return out;
  }

  static fromMatrix4(m: Matrix4, out = new DualQuaternion()): DualQuaternion {
    const pos = new Vector3();
    const rot = new Quaternion();
    const scl = new Vector3();
    m.decompose(pos, rot, scl);
    return DualQuaternion.fromRotationTranslation(rot, pos, out);
  }

  clone(): DualQuaternion {
    return new DualQuaternion(this.real.clone(), this.dual.clone());
  }

  copy(other: DualQuaternion): this {
    this.real.copy(other.real);
    this.dual.copy(other.dual);
    return this;
  }

  setZero(): this {
    this.real.set(0, 0, 0, 0);
    this.dual.set(0, 0, 0, 0);
    return this;
  }

  /**
   * Normalizes the dual quaternion to unit length and enforces orthogonality (real · dual = 0).
   */
  normalize(): this {
    const r = this.real;
    const d = this.dual;
    const magSq = r.x * r.x + r.y * r.y + r.z * r.z + r.w * r.w;
    if (magSq < 1e-16) {
      r.set(0, 0, 0, 1);
      d.set(0, 0, 0, 0);
      return this;
    }
    const invMag = 1 / Math.sqrt(magSq);
    r.x *= invMag;
    r.y *= invMag;
    r.z *= invMag;
    r.w *= invMag;
    d.x *= invMag;
    d.y *= invMag;
    d.z *= invMag;
    d.w *= invMag;
    // Gram-Schmidt orthogonalization: d = d - (r · d) * r
    const dot = r.x * d.x + r.y * d.y + r.z * d.z + r.w * d.w;
    d.x -= dot * r.x;
    d.y -= dot * r.y;
    d.z -= dot * r.z;
    d.w -= dot * r.w;
    return this;
  }

  multiply(rhs: DualQuaternion, out = new DualQuaternion()): DualQuaternion {
    const a = this.real;
    const b = this.dual;
    const c = rhs.real;
    const d = rhs.dual;

    const r = new Quaternion().multiplyQuaternions(a, c);
    const ad = new Quaternion().multiplyQuaternions(a, d);
    const bc = new Quaternion().multiplyQuaternions(b, c);
    out.real.copy(r);
    out.dual.set(ad.x + bc.x, ad.y + bc.y, ad.z + bc.z, ad.w + bc.w);
    return out;
  }

  getTranslation(out = new Vector3()): Vector3 {
    const r = this.real;
    const d = this.dual;
    // t = 2 * q_d * conj(q_r)
    out.set(
      2 * (-d.w * r.x + d.x * r.w - d.y * r.z + d.z * r.y),
      2 * (-d.w * r.y + d.x * r.z + d.y * r.w - d.z * r.x),
      2 * (-d.w * r.z - d.x * r.y + d.y * r.x + d.z * r.w),
    );
    return out;
  }

  getRotation(out = new Quaternion()): Quaternion {
    return out.copy(this.real);
  }

  /**
   * Transforms a 3D point directly using the unit dual quaternion (zero matrix allocation).
   */
  transformPoint(v: Vector3, out = new Vector3()): Vector3 {
    const rx = this.real.x;
    const ry = this.real.y;
    const rz = this.real.z;
    const rw = this.real.w;
    const dx = this.dual.x;
    const dy = this.dual.y;
    const dz = this.dual.z;
    const dw = this.dual.w;

    // Rotate v by q_r: v' = v + 2 * cross(q_r.xyz, cross(q_r.xyz, v) + q_r.w * v)
    const cx = ry * v.z - rz * v.y + rw * v.x;
    const cy = rz * v.x - rx * v.z + rw * v.y;
    const cz = rx * v.y - ry * v.x + rw * v.z;

    const tx = 2 * (-dw * rx + dx * rw - dy * rz + dz * ry);
    const ty = 2 * (-dw * ry + dx * rz + dy * rw - dz * rx);
    const tz = 2 * (-dw * rz - dx * ry + dy * rx + dz * rw);

    out.set(
      v.x + 2 * (ry * cz - rz * cy) + tx,
      v.y + 2 * (rz * cx - rx * cz) + ty,
      v.z + 2 * (rx * cy - ry * cx) + tz,
    );
    return out;
  }

  /**
   * Transforms a 3D normal/direction vector (rotation only).
   */
  transformVector(v: Vector3, out = new Vector3()): Vector3 {
    const rx = this.real.x;
    const ry = this.real.y;
    const rz = this.real.z;
    const rw = this.real.w;
    const cx = ry * v.z - rz * v.y + rw * v.x;
    const cy = rz * v.x - rx * v.z + rw * v.y;
    const cz = rx * v.y - ry * v.x + rw * v.z;
    out.set(
      v.x + 2 * (ry * cz - rz * cy),
      v.y + 2 * (rz * cx - rx * cz),
      v.z + 2 * (rx * cy - ry * cx),
    );
    return out;
  }

  /**
   * Screw Linear Interpolation (ScLERP) between two unit dual quaternions along
   * the shortest constant-velocity helical path in SE(3).
   */
  static sclerp(a: DualQuaternion, b: DualQuaternion, t: number, out = new DualQuaternion()): DualQuaternion {
    const dot = a.real.dot(b.real);
    const sign = dot < 0 ? -1 : 1;

    const ar = a.real;
    const ad = a.dual;
    const br = new Quaternion(b.real.x * sign, b.real.y * sign, b.real.z * sign, b.real.w * sign);
    const bd = new Quaternion(b.dual.x * sign, b.dual.y * sign, b.dual.z * sign, b.dual.w * sign);

    const aConj = new DualQuaternion(
      new Quaternion(-ar.x, -ar.y, -ar.z, ar.w),
      new Quaternion(-ad.x, -ad.y, -ad.z, ad.w),
    );
    const diff = aConj.multiply(new DualQuaternion(br, bd));
    diff.normalize();

    const sinHalf = Math.hypot(diff.real.x, diff.real.y, diff.real.z);
    const cosHalf = Math.max(-1, Math.min(1, diff.real.w));

    const displacement = diff.getTranslation();
    if (sinHalf === 0) {
      return a
        .multiply(DualQuaternion.fromRotationTranslation(new Quaternion(), displacement.multiplyScalar(t)), out)
        .normalize();
    }
    const axis = new Vector3(diff.real.x / sinHalf, diff.real.y / sinHalf, diff.real.z / sinHalf);
    const half = Math.atan2(sinHalf, cosHalf);
    const part = t * half;
    const parallel = axis.clone().multiplyScalar(displacement.dot(axis));
    // In the normal plane, (1-exp(i*t*theta))/(1-exp(i*theta)) gives exact partial translation;
    // the sinc ratio stays well conditioned as theta tends to zero.
    const sinc = (x: number) => (Math.abs(x) < 1e-4 ? 1 - (x * x) / 6 + x ** 4 / 120 : Math.sin(x) / x);
    displacement
      .sub(parallel)
      .applyAxisAngle(axis, part - half)
      .multiplyScalar((t * sinc(part)) / sinc(half))
      .addScaledVector(parallel, t);
    const rotation = new Quaternion(
      axis.x * Math.sin(part),
      axis.y * Math.sin(part),
      axis.z * Math.sin(part),
      Math.cos(part),
    );
    return a.multiply(DualQuaternion.fromRotationTranslation(rotation, displacement), out).normalize();
  }
}

/**
 * High-speed Dual-Quaternion Skinning (DLB) directly over flat TypedArray vertex buffers.
 * Automatically aligns bone hemispheres against the primary active influence to prevent collapse.
 */
export function skinVerticesDualQuaternion(
  restPositions: Float32Array,
  restNormals: Float32Array | null,
  skinIndices: Uint16Array | Uint32Array,
  skinWeights: Float32Array,
  boneDQs: readonly DualQuaternion[],
  outPositions: Float32Array,
  outNormals?: Float32Array,
): void {
  const vertexCount = restPositions.length / 3;
  if (
    !Number.isInteger(vertexCount) ||
    skinIndices.length < vertexCount * 4 ||
    skinWeights.length < vertexCount * 4 ||
    outPositions.length < restPositions.length ||
    (restNormals && restNormals.length < restPositions.length) ||
    (outNormals && outNormals.length < restPositions.length)
  ) {
    throw new RangeError('Inconsistent skin buffer lengths');
  }

  for (let i = 0; i < vertexCount; i++) {
    const i4 = i * 4;
    const b0 = skinIndices[i4]!;
    const b1 = skinIndices[i4 + 1]!;
    const b2 = skinIndices[i4 + 2]!;
    const b3 = skinIndices[i4 + 3]!;

    const w0 = Math.max(0, skinWeights[i4]!);
    const w1 = skinWeights[i4 + 1]!;
    const w2 = skinWeights[i4 + 2]!;
    const w3 = skinWeights[i4 + 3]!;

    if (!(w0 > 0 || w1 > 0 || w2 > 0 || w3 > 0)) {
      for (let k = 3 * i; k < 3 * i + 3; k++) {
        outPositions[k] = restPositions[k]!;
        if (restNormals && outNormals) outNormals[k] = restNormals[k]!;
      }
      continue;
    }

    const dq0 = boneDQs[w0 > 0 ? b0 : w1 > 0 ? b1 : w2 > 0 ? b2 : b3];
    if (!dq0) throw new RangeError('Skin index outside bone palette');
    let rx = dq0.real.x * w0;
    let ry = dq0.real.y * w0;
    let rz = dq0.real.z * w0;
    let rw = dq0.real.w * w0;
    let dx = dq0.dual.x * w0;
    let dy = dq0.dual.y * w0;
    let dz = dq0.dual.z * w0;
    let dw = dq0.dual.w * w0;

    const r0x = dq0.real.x;
    const r0y = dq0.real.y;
    const r0z = dq0.real.z;
    const r0w = dq0.real.w;

    if (w1 > 0) {
      const dq = boneDQs[b1];
      if (!dq) throw new RangeError('Skin index outside bone palette');
      const s = dq.real.x * r0x + dq.real.y * r0y + dq.real.z * r0z + dq.real.w * r0w < 0 ? -w1 : w1;
      rx += dq.real.x * s; ry += dq.real.y * s; rz += dq.real.z * s; rw += dq.real.w * s;
      dx += dq.dual.x * s; dy += dq.dual.y * s; dz += dq.dual.z * s; dw += dq.dual.w * s;
    }
    if (w2 > 0) {
      const dq = boneDQs[b2];
      if (!dq) throw new RangeError('Skin index outside bone palette');
      const s = dq.real.x * r0x + dq.real.y * r0y + dq.real.z * r0z + dq.real.w * r0w < 0 ? -w2 : w2;
      rx += dq.real.x * s; ry += dq.real.y * s; rz += dq.real.z * s; rw += dq.real.w * s;
      dx += dq.dual.x * s; dy += dq.dual.y * s; dz += dq.dual.z * s; dw += dq.dual.w * s;
    }
    if (w3 > 0) {
      const dq = boneDQs[b3];
      if (!dq) throw new RangeError('Skin index outside bone palette');
      const s = dq.real.x * r0x + dq.real.y * r0y + dq.real.z * r0z + dq.real.w * r0w < 0 ? -w3 : w3;
      rx += dq.real.x * s; ry += dq.real.y * s; rz += dq.real.z * s; rw += dq.real.w * s;
      dx += dq.dual.x * s; dy += dq.dual.y * s; dz += dq.dual.z * s; dw += dq.dual.w * s;
    }

    const invLen = 1 / Math.sqrt(rx * rx + ry * ry + rz * rz + rw * rw || 1);
    rx *= invLen; ry *= invLen; rz *= invLen; rw *= invLen;
    dx *= invLen; dy *= invLen; dz *= invLen; dw *= invLen;

    const i3 = i * 3;
    const vx = restPositions[i3]!;
    const vy = restPositions[i3 + 1]!;
    const vz = restPositions[i3 + 2]!;

    const cx = ry * vz - rz * vy + rw * vx;
    const cy = rz * vx - rx * vz + rw * vy;
    const cz = rx * vy - ry * vx + rw * vz;

    const tx = 2 * (-dw * rx + dx * rw - dy * rz + dz * ry);
    const ty = 2 * (-dw * ry + dx * rz + dy * rw - dz * rx);
    const tz = 2 * (-dw * rz - dx * ry + dy * rx + dz * rw);

    outPositions[i3] = vx + 2 * (ry * cz - rz * cy) + tx;
    outPositions[i3 + 1] = vy + 2 * (rz * cx - rx * cz) + ty;
    outPositions[i3 + 2] = vz + 2 * (rx * cy - ry * cx) + tz;

    if (restNormals && outNormals) {
      const nx = restNormals[i3]!;
      const ny = restNormals[i3 + 1]!;
      const nz = restNormals[i3 + 2]!;
      const ncx = ry * nz - rz * ny + rw * nx;
      const ncy = rz * nx - rx * nz + rw * ny;
      const ncz = rx * ny - ry * nx + rw * nz;
      outNormals[i3] = nx + 2 * (ry * ncz - rz * ncy);
      outNormals[i3 + 1] = ny + 2 * (rz * ncx - rx * ncz);
      outNormals[i3 + 2] = nz + 2 * (rx * ncy - ry * ncx);
    }
  }
}

/**
 * Convenience helper applying Dual-Quaternion Skinning directly to a Three.js BufferGeometry.
 */
export function skinBufferGeometryDualQuaternion(
  geometry: BufferGeometry,
  restPositions: Float32Array,
  restNormals: Float32Array | null,
  boneDQs: readonly DualQuaternion[],
): void {
  const posAttr = geometry.getAttribute('position');
  const normAttr = geometry.getAttribute('normal');
  const idxAttr = geometry.getAttribute('skinIndex');
  const wgtAttr = geometry.getAttribute('skinWeight');
  if (!posAttr || !idxAttr || !wgtAttr) return;

  const n = posAttr.count;
  const packed = (a: typeof posAttr, stride: number) =>
    !('isInterleavedBufferAttribute' in a) && !a.normalized && a.itemSize === stride;
  if (restPositions.length !== n * 3 || idxAttr.count !== n || wgtAttr.count !== n) {
    throw new RangeError('Inconsistent rest geometry');
  }
  const indices =
    packed(idxAttr, 4) && (idxAttr.array instanceof Uint16Array || idxAttr.array instanceof Uint32Array)
      ? idxAttr.array
      : new Uint32Array(n * 4);
  const weights =
    packed(wgtAttr, 4) && wgtAttr.array instanceof Float32Array
      ? wgtAttr.array
      : new Float32Array(n * 4);
  if (indices !== idxAttr.array || weights !== wgtAttr.array) {
    for (let i = 0; i < n; i++) {
      if (indices !== idxAttr.array) {
        indices.set([idxAttr.getX(i), idxAttr.getY(i), idxAttr.getZ(i), idxAttr.getW(i)], i * 4);
      }
      if (weights !== wgtAttr.array) {
        weights.set([wgtAttr.getX(i), wgtAttr.getY(i), wgtAttr.getZ(i), wgtAttr.getW(i)], i * 4);
      }
    }
  }
  const positions =
    packed(posAttr, 3) && posAttr.array instanceof Float32Array
      ? posAttr.array
      : new Float32Array(n * 3);
  const normals =
    restNormals && normAttr
      ? packed(normAttr, 3) && normAttr.array instanceof Float32Array
        ? normAttr.array
        : new Float32Array(n * 3)
      : undefined;
  skinVerticesDualQuaternion(restPositions, restNormals, indices, weights, boneDQs, positions, normals);
  for (let i = 0; i < n && (positions !== posAttr.array || (normals && normals !== normAttr?.array)); i++) {
    if (positions !== posAttr.array) {
      posAttr.setXYZ(i, positions[3 * i]!, positions[3 * i + 1]!, positions[3 * i + 2]!);
    }
    if (normals && normals !== normAttr?.array) {
      normAttr!.setXYZ(i, normals[3 * i]!, normals[3 * i + 1]!, normals[3 * i + 2]!);
    }
  }
  posAttr.needsUpdate = true;
  if (normAttr) normAttr.needsUpdate = true;
}
