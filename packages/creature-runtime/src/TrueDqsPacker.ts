// 128-bone scaled dual quaternion palette and pivot-aware composition.
export const MAX_DQS_PALETTE_BONES = 128;
export const DQS_FLOATS_PER_BONE = 8;
export const DQS_PALETTE_TEX_WIDTH_F32 = 256; // 128 bones * 2 RGBA32F texels
export const DQS_PALETTE_TEX_WIDTH_U8 = 1024; // 128 bones * 8 RGBA8888 texels

export function createIdentityDqsPaletteBuffer(): Float32Array {
  const buf = new Float32Array(MAX_DQS_PALETTE_BONES * DQS_FLOATS_PER_BONE);
  for (let b = 0; b < MAX_DQS_PALETTE_BONES; b++) {
    buf[b * 8 + 3] = 1; // unit identity quaternion (0, 0, 0, 1), dual (0, 0, 0, 0)
  }
  return buf;
}

/**
 * Converts a 3x4 similarity matrix `M = [s * R | t]` (`src12[srcOff .. srcOff+11]`) into
 * an 8-float Scaled Dual Quaternion `dst8[dstOff .. dstOff+7]` (`s * qReal`, `s * qDual`).
 */
export function packMatrix3x4ToScaledDualQuat(
  src12: Float32Array,
  srcOff: number,
  dst8: Float32Array,
  dstOff: number,
): void {
  let c0x = src12[srcOff]!;
  let c0y = src12[srcOff + 4]!;
  let c0z = src12[srcOff + 8]!;
  let c1x = src12[srcOff + 1]!;
  let c1y = src12[srcOff + 5]!;
  let c1z = src12[srcOff + 9]!;
  let c2x = src12[srcOff + 2]!;
  let c2y = src12[srcOff + 6]!;
  let c2z = src12[srcOff + 10]!;
  const tx = src12[srcOff + 3]!;
  const ty = src12[srcOff + 7]!;
  const tz = src12[srcOff + 11]!;

  const l0 = Math.hypot(c0x, c0y, c0z);
  const l1 = Math.hypot(c1x, c1y, c1z);
  const l2 = Math.hypot(c2x, c2y, c2z);
  const scale = Math.max(1e-4, (l0 + l1 + l2) / 3);

  // Orthonormalize into right-handed SO(3) rotation matrix `R`
  if (l0 > 1e-6) {
    c0x /= l0;
    c0y /= l0;
    c0z /= l0;
  } else {
    c0x = 1;
    c0y = 0;
    c0z = 0;
  }
  const dot01 = c1x * c0x + c1y * c0y + c1z * c0z;
  c1x -= dot01 * c0x;
  c1y -= dot01 * c0y;
  c1z -= dot01 * c0z;
  const l1o = Math.hypot(c1x, c1y, c1z);
  if (l1o > 1e-6) {
    c1x /= l1o;
    c1y /= l1o;
    c1z /= l1o;
  } else {
    c1x = 0;
    c1y = 1;
    c1z = 0;
  }
  // Enforce det(R) = +1 via cross product
  c2x = c0y * c1z - c0z * c1y;
  c2y = c0z * c1x - c0x * c1z;
  c2z = c0x * c1y - c0y * c1x;

  // Rotation matrix (columns c0, c1, c2) -> unit quaternion (qx, qy, qz, qw)
  // Row-major entries: m00=c0x, m01=c1x, m02=c2x; m10=c0y, m11=c1y, m12=c2y; m20=c0z, m21=c1z, m22=c2z
  const trace = c0x + c1y + c2z;
  let qx: number, qy: number, qz: number, qw: number;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1.0) * 2;
    qw = 0.25 * s;
    qx = (c1z - c2y) / s;
    qy = (c2x - c0z) / s;
    qz = (c0y - c1x) / s;
  } else if (c0x > c1y && c0x > c2z) {
    const s = Math.sqrt(Math.max(1e-12, 1.0 + c0x - c1y - c2z)) * 2;
    qw = (c1z - c2y) / s;
    qx = 0.25 * s;
    qy = (c1x + c0y) / s;
    qz = (c2x + c0z) / s;
  } else if (c1y > c2z) {
    const s = Math.sqrt(Math.max(1e-12, 1.0 + c1y - c0x - c2z)) * 2;
    qw = (c2x - c0z) / s;
    qx = (c1x + c0y) / s;
    qy = 0.25 * s;
    qz = (c2y + c1z) / s;
  } else {
    const s = Math.sqrt(Math.max(1e-12, 1.0 + c2z - c0x - c1y)) * 2;
    qw = (c0y - c1x) / s;
    qx = (c2x + c0z) / s;
    qy = (c2y + c1z) / s;
    qz = 0.25 * s;
  }

  const qLen = Math.hypot(qx, qy, qz, qw) || 1;
  qx /= qLen;
  qy /= qLen;
  qz /= qLen;
  qw /= qLen;
  if (qw < 0) {
    qx = -qx;
    qy = -qy;
    qz = -qz;
    qw = -qw;
  }

  // Exact dual quaternion translation: qd = 0.5 * (tx, ty, tz, 0) * qr
  const dx = 0.5 * (tx * qw + ty * qz - tz * qy);
  const dy = 0.5 * (-tx * qz + ty * qw + tz * qx);
  const dz = 0.5 * (tx * qy - ty * qx + tz * qw);
  const dw = 0.5 * (-tx * qx - ty * qy - tz * qz);

  dst8[dstOff] = qx * scale;
  dst8[dstOff + 1] = qy * scale;
  dst8[dstOff + 2] = qz * scale;
  dst8[dstOff + 3] = qw * scale;
  dst8[dstOff + 4] = dx * scale;
  dst8[dstOff + 5] = dy * scale;
  dst8[dstOff + 6] = dz * scale;
  dst8[dstOff + 7] = dw * scale;
}

/**
 * Converts an entire 3x4 matrix clip track (`frameCount * boneCount * 12`) ONCE on load into a
 * 33%-smaller Scaled Dual Quaternion track (`frameCount * boneCount * 8`) with temporal hemisphere continuity.
 */
export function convertMatrixTrackToDqsTrack(
  matTrack: Float32Array,
  frameCount: number,
  boneCount: number,
): Float32Array {
  const out = new Float32Array(frameCount * boneCount * 8);
  const matStride = boneCount * 12;
  const dqStride = boneCount * 8;
  for (let f = 0; f < frameCount; f++) {
    const mBase = f * matStride;
    const dBase = f * dqStride;
    const prevBase = (f - 1) * dqStride;
    for (let b = 0; b < boneCount; b++) {
      const dstOff = dBase + b * 8;
      packMatrix3x4ToScaledDualQuat(matTrack, mBase + b * 12, out, dstOff);
      // Enforce shortest-arc temporal sign continuity against previous frame
      if (f > 0) {
        const pOff = prevBase + b * 8;
        const dot =
          out[dstOff]! * out[pOff]! +
          out[dstOff + 1]! * out[pOff + 1]! +
          out[dstOff + 2]! * out[pOff + 2]! +
          out[dstOff + 3]! * out[pOff + 3]!;
        if (dot < 0) {
          for (let k = 0; k < 8; k++) out[dstOff + k] = -out[dstOff + k]!;
        }
      }
    }
  }
  return out;
}

/**
 * Zero-GC shortest-arc Dual Quaternion Linear Blending (DLB) across keyframes `k0 -> k1`
 * with optional cross-fade from previous clip palette `transition`, preserving exact scale & translation!
 */
export function blendDqsFramesIntoPalette(
  track: Float32Array,
  boneCount: number,
  k0: number,
  k1: number,
  alpha: number,
  dstPalette: Float32Array,
  transition?: Float32Array | null,
  transitionBlend = 1,
): void {
  const stride = boneCount * 8;
  const base0 = k0 * stride;
  const base1 = k1 * stride;
  const oneMinus = 1 - alpha;
  const doFade = Boolean(transition && transitionBlend < 0.9999);
  const fadePrev = 1 - transitionBlend;

  for (let b = 0; b < boneCount; b++) {
    const o = b * 8;
    const i0 = base0 + o;
    const i1 = base1 + o;

    const r0x = track[i0]!,
      r0y = track[i0 + 1]!,
      r0z = track[i0 + 2]!,
      r0w = track[i0 + 3]!;
    const d0x = track[i0 + 4]!,
      d0y = track[i0 + 5]!,
      d0z = track[i0 + 6]!,
      d0w = track[i0 + 7]!;
    const s0 = Math.hypot(r0x, r0y, r0z, r0w) || 1;
    const inv0 = 1 / s0;
    const u0x = r0x * inv0,
      u0y = r0y * inv0,
      u0z = r0z * inv0,
      u0w = r0w * inv0;
    const v0x = d0x * inv0,
      v0y = d0y * inv0,
      v0z = d0z * inv0,
      v0w = d0w * inv0;

    let ux = u0x,
      uy = u0y,
      uz = u0z,
      uw = u0w;
    let vx = v0x,
      vy = v0y,
      vz = v0z,
      vw = v0w;
    let s = s0;

    if (k0 !== k1 && alpha > 1e-5) {
      const r1x = track[i1]!,
        r1y = track[i1 + 1]!,
        r1z = track[i1 + 2]!,
        r1w = track[i1 + 3]!;
      const d1x = track[i1 + 4]!,
        d1y = track[i1 + 5]!,
        d1z = track[i1 + 6]!,
        d1w = track[i1 + 7]!;
      const s1 = Math.hypot(r1x, r1y, r1z, r1w) || 1;
      const inv1 = 1 / s1;
      const u1x = r1x * inv1,
        u1y = r1y * inv1,
        u1z = r1z * inv1,
        u1w = r1w * inv1;
      const v1x = d1x * inv1,
        v1y = d1y * inv1,
        v1z = d1z * inv1,
        v1w = d1w * inv1;
      const sign = u0x * u1x + u0y * u1y + u0z * u1z + u0w * u1w < 0 ? -1 : 1;
      const w1 = alpha * sign;

      ux = u0x * oneMinus + u1x * w1;
      uy = u0y * oneMinus + u1y * w1;
      uz = u0z * oneMinus + u1z * w1;
      uw = u0w * oneMinus + u1w * w1;
      vx = v0x * oneMinus + v1x * w1;
      vy = v0y * oneMinus + v1y * w1;
      vz = v0z * oneMinus + v1z * w1;
      vw = v0w * oneMinus + v1w * w1;
      const n = Math.hypot(ux, uy, uz, uw) || 1;
      const invN = 1 / n;
      ux *= invN;
      uy *= invN;
      uz *= invN;
      uw *= invN;
      vx *= invN;
      vy *= invN;
      vz *= invN;
      vw *= invN;
      s = s0 * oneMinus + s1 * alpha;
    }

    if (doFade && transition) {
      const prx = transition[o]!,
        pry = transition[o + 1]!,
        prz = transition[o + 2]!,
        prw = transition[o + 3]!;
      const pdx = transition[o + 4]!,
        pdy = transition[o + 5]!,
        pdz = transition[o + 6]!,
        pdw = transition[o + 7]!;
      const ps = Math.hypot(prx, pry, prz, prw) || 1;
      const invP = 1 / ps;
      const pux = prx * invP,
        puy = pry * invP,
        puz = prz * invP,
        puw = prw * invP;
      const pvx = pdx * invP,
        pvy = pdy * invP,
        pvz = pdz * invP,
        pvw = pdw * invP;
      const sign = ux * pux + uy * puy + uz * puz + uw * puw < 0 ? -1 : 1;
      const wf = fadePrev * sign;

      ux = ux * transitionBlend + pux * wf;
      uy = uy * transitionBlend + puy * wf;
      uz = uz * transitionBlend + puz * wf;
      uw = uw * transitionBlend + puw * wf;
      vx = vx * transitionBlend + pvx * wf;
      vy = vy * transitionBlend + pvy * wf;
      vz = vz * transitionBlend + pvz * wf;
      vw = vw * transitionBlend + pvw * wf;
      const n = Math.hypot(ux, uy, uz, uw) || 1;
      const invN = 1 / n;
      ux *= invN;
      uy *= invN;
      uz *= invN;
      uw *= invN;
      vx *= invN;
      vy *= invN;
      vz *= invN;
      vw *= invN;
      s = s * transitionBlend + ps * fadePrev;
    }

    // Re-orthogonalize dual part slightly (`qd -= dot(qr, qd) * qr`) so pure rigid screw stays exact
    const dqDot = ux * vx + uy * vy + uz * vz + uw * vw;
    vx -= dqDot * ux;
    vy -= dqDot * uy;
    vz -= dqDot * uz;
    vw -= dqDot * uw;

    dstPalette[o] = ux * s;
    dstPalette[o + 1] = uy * s;
    dstPalette[o + 2] = uz * s;
    dstPalette[o + 3] = uw * s;
    dstPalette[o + 4] = vx * s;
    dstPalette[o + 5] = vy * s;
    dstPalette[o + 6] = vz * s;
    dstPalette[o + 7] = vw * s;
  }
}

/**
 * Composes an incremental rotation `dQ`, translation `dT`, and optional uniform scale `scaleMult`
 * around a bone's live posed pivot `(pivotX, pivotY, pivotZ)` directly inside the DQS palette!
 * Used for fracture shrinkage, slope IK foot-locking, spine turn bending, head Look-At, and secondary inertia.
 */
export function applyDqsBoneDeltaAboutPivot(
  palette: Float32Array,
  boneIdx: number,
  pivotX: number,
  pivotY: number,
  pivotZ: number,
  dQx: number,
  dQy: number,
  dQz: number,
  dQw: number,
  dTx: number,
  dTy: number,
  dTz: number,
  scaleMult = 1,
): void {
  const o = boneIdx * 8;
  const rx = palette[o]!,
    ry = palette[o + 1]!,
    rz = palette[o + 2]!,
    rw = palette[o + 3]!;
  const dx = palette[o + 4]!,
    dy = palette[o + 5]!,
    dz = palette[o + 6]!,
    dw = palette[o + 7]!;
  const s = Math.hypot(rx, ry, rz, rw) || 1;
  const invS = 1 / s;
  const qx = rx * invS,
    qy = ry * invS,
    qz = rz * invS,
    qw = rw * invS;
  const vx = dx * invS,
    vy = dy * invS,
    vz = dz * invS,
    vw = dw * invS;

  // Recover current translation `t = 2 * (qw*v.xyz - vw*q.xyz + cross(q.xyz, v.xyz))`
  const curTx = 2 * (qw * vx - vw * qx + (qy * vz - qz * vy));
  const curTy = 2 * (qw * vy - vw * qy + (qz * vx - qx * vz));
  const curTz = 2 * (qw * vz - vw * qz + (qx * vy - qy * vx));

  // Current live posed pivot `P_live = qRotate(q, pivot * s) + curT`
  const spx = pivotX * s,
    spy = pivotY * s,
    spz = pivotZ * s;
  const t1x = qy * spz - qz * spy + qw * spx;
  const t1y = qz * spx - qx * spz + qw * spy;
  const t1z = qx * spy - qy * spx + qw * spz;
  const livePx = spx + 2 * (qy * t1z - qz * t1y) + curTx;
  const livePy = spy + 2 * (qz * t1x - qx * t1z) + curTy;
  const livePz = spz + 2 * (qx * t1y - qy * t1x) + curTz;

  // New rotation `qNew = dQ * q`
  let nqx = dQw * qx + dQx * qw + dQy * qz - dQz * qy;
  let nqy = dQw * qy - dQx * qz + dQy * qw + dQz * qx;
  let nqz = dQw * qz + dQx * qy - dQy * qx + dQz * qw;
  let nqw = dQw * qw - dQx * qx - dQy * qy - dQz * qz;
  const nLen = Math.hypot(nqx, nqy, nqz, nqw) || 1;
  nqx /= nLen;
  nqy /= nLen;
  nqz /= nLen;
  nqw /= nLen;

  const nextScale = Math.max(1e-4, s * scaleMult);
  // New rotated pivot offset `P_rot = qRotate(qNew, pivot * nextScale)`
  const nspx = pivotX * nextScale,
    nspy = pivotY * nextScale,
    nspz = pivotZ * nextScale;
  const t2x = nqy * nspz - nqz * nspy + nqw * nspx;
  const t2y = nqz * nspx - nqx * nspz + nqw * nspy;
  const t2z = nqx * nspy - nqy * nspx + nqw * nspz;
  const rotPx = nspx + 2 * (nqy * t2z - nqz * t2y);
  const rotPy = nspy + 2 * (nqz * t2x - nqx * t2z);
  const rotPz = nspz + 2 * (nqx * t2y - nqy * t2x);

  // Pivot-locked final translation `newT = liveP + dT - P_rot`
  const nTx = livePx + dTx - rotPx;
  const nTy = livePy + dTy - rotPy;
  const nTz = livePz + dTz - rotPz;

  const ndx = 0.5 * (nTx * nqw + nTy * nqz - nTz * nqy);
  const ndy = 0.5 * (-nTx * nqz + nTy * nqw + nTz * nqx);
  const ndz = 0.5 * (nTx * nqy - nTy * nqx + nTz * nqw);
  const ndw = 0.5 * (-nTx * nqx - nTy * nqy - nTz * nqz);

  palette[o] = nqx * nextScale;
  palette[o + 1] = nqy * nextScale;
  palette[o + 2] = nqz * nextScale;
  palette[o + 3] = nqw * nextScale;
  palette[o + 4] = ndx * nextScale;
  palette[o + 5] = ndy * nextScale;
  palette[o + 6] = ndz * nextScale;
  palette[o + 7] = ndw * nextScale;
}

/** Exact single-bone DQS point evaluation matching the vertex shader 1:1 (for mouth VFX emitter, etc.). */
export function transformPointByDqsBone(
  palette: Float32Array,
  boneIdx: number,
  px: number,
  py: number,
  pz: number,
  out: { x: number; y: number; z: number },
): void {
  const o = boneIdx * 8;
  const rx = palette[o]!,
    ry = palette[o + 1]!,
    rz = palette[o + 2]!,
    rw = palette[o + 3]!;
  const dx = palette[o + 4]!,
    dy = palette[o + 5]!,
    dz = palette[o + 6]!,
    dw = palette[o + 7]!;
  const s = Math.hypot(rx, ry, rz, rw) || 1;
  const invS = 1 / s;
  const qx = rx * invS,
    qy = ry * invS,
    qz = rz * invS,
    qw = rw * invS;
  const vx = dx * invS,
    vy = dy * invS,
    vz = dz * invS,
    vw = dw * invS;

  const spx = px * s,
    spy = py * s,
    spz = pz * s;
  const cx = qy * spz - qz * spy + qw * spx;
  const cy = qz * spx - qx * spz + qw * spy;
  const cz = qx * spy - qy * spx + qw * spz;

  out.x = spx + 2 * (qy * cz - qz * cy) + 2 * (qw * vx - vw * qx + (qy * vz - qz * vy));
  out.y = spy + 2 * (qz * cx - qx * cz) + 2 * (qw * vy - vw * qy + (qz * vx - qx * vz));
  out.z = spz + 2 * (qx * cy - qy * cx) + 2 * (qw * vz - vw * qz + (qx * vy - qy * vx));
}

/** Compiled material coordinates. Bindings alternate bone index and byte weight. */
export interface WingSocket {
  readonly bones: readonly number[];
  readonly spineIdx: number;
  readonly pivot: readonly number[];
  readonly host: readonly number[];
  readonly child: readonly number[];
}

// Evaluate one virtual point using the same antipodal correction, scale
// and dual translation as the four-influence GPU skin. No vertex readback.
const wingScratch = new Float64Array(3);
function socketPoint(q: Float32Array, weights: readonly number[], p: readonly number[]): void {
  const first = weights[0]! * 8;
  let x = 0,
    y = 0,
    z = 0,
    w = 0,
    u = 0,
    v = 0,
    t = 0,
    s = 0,
    scale = 0;
  for (let k = 0; k < weights.length; k += 2) {
    const j = weights[k]! * 8,
      a = weights[k + 1]! / 255;
    const len = Math.sqrt(q[j]! ** 2 + q[j + 1]! ** 2 + q[j + 2]! ** 2 + q[j + 3]! ** 2);
    let f = a / Math.max(1e-8, len);
    if (
      q[j]! * q[first]! +
        q[j + 1]! * q[first + 1]! +
        q[j + 2]! * q[first + 2]! +
        q[j + 3]! * q[first + 3]! <
      0
    )
      f = -f;
    x += q[j]! * f;
    y += q[j + 1]! * f;
    z += q[j + 2]! * f;
    w += q[j + 3]! * f;
    u += q[j + 4]! * f;
    v += q[j + 5]! * f;
    t += q[j + 6]! * f;
    s += q[j + 7]! * f;
    scale += len * a;
  }
  const px = p[0]! * scale,
    py = p[1]! * scale,
    pz = p[2]! * scale;
  const cx = y * pz - z * py + w * px,
    cy = z * px - x * pz + w * py,
    cz = x * py - y * px + w * pz;
  const inv = 2 / Math.max(1e-9, x * x + y * y + z * z + w * w);
  wingScratch[0] = px + inv * (y * cz - z * cy + w * u - s * x + y * t - z * v);
  wingScratch[1] = py + inv * (z * cx - x * cz + w * v - s * y + z * u - x * t);
  wingScratch[2] = pz + inv * (x * cy - y * cx + w * t - s * z + x * v - y * u);
}

/** Run once after all pose layers. A common translation holds the shoulder
 * without changing the rotations, scale, or flex between feather bones. */
export function seatWingPalettes(palette: Float32Array, sockets?: readonly WingSocket[]): void {
  if (!sockets) return;
  for (let i = 0; i < sockets.length; i++) {
    const seat = sockets[i]!;
    socketPoint(palette, seat.host, seat.pivot);
    const x = wingScratch[0]!,
      y = wingScratch[1]!,
      z = wingScratch[2]!;
    socketPoint(palette, seat.child, seat.pivot);
    const dx = (x - wingScratch[0]!) * 0.5,
      dy = (y - wingScratch[1]!) * 0.5,
      dz = (z - wingScratch[2]!) * 0.5;
    for (let k = 0; k < seat.bones.length; k++) {
      const j = seat.bones[k]! * 8;
      const a = palette[j]!,
        b = palette[j + 1]!,
        c = palette[j + 2]!,
        d = palette[j + 3]!;
      // D' = D + 0.5 * translation * R, including the packed scale.
      palette[j + 4] = palette[j + 4]! + dx * d + dy * c - dz * b;
      palette[j + 5] = palette[j + 5]! + dy * d + dz * a - dx * c;
      palette[j + 6] = palette[j + 6]! + dz * d + dx * b - dy * a;
      palette[j + 7] = palette[j + 7]! - dx * a - dy * b - dz * c;
    }
  }
}
