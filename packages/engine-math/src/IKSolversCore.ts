// UTF-8. Engine-Agnostic Analytical 2-Bone IK, Conically Constrained N-Bone FABRIK & Clamped Look-At Aim IK.
// Zero external dependencies (no Three.js, no Cocos, no DOM).

import {
  type QuatLike,
  type Vec3Like,
  qFromAxisAngle,
  qFromUnitVectors,
  qIdentity,
  qMul,
  qRotateVec3,
  v3,
  v3Add,
  v3AddScaled,
  v3Copy,
  v3Cross,
  v3Dist,
  v3Dot,
  v3Len,
  v3LenSq,
  v3Norm,
  v3Set,
  v3Sub,
} from './DualQuaternionCore.ts';

export interface TwoBoneIKCoreResult {
  root: Vec3Like;
  mid: Vec3Like;
  end: Vec3Like;
  upperAngle: number;
  lowerAngle: number;
  reachable: boolean;
}

const _tbAxis = v3();
const _tbPole = v3();
const _tbBend = v3();

/**
 * Closed-form Analytical 2-Bone IK Solver (O(1), Heron-stabilized law of cosines, zero iterations).
 */
export function solveTwoBoneIKCore(
  root: Readonly<Vec3Like>,
  target: Readonly<Vec3Like>,
  poleTarget: Readonly<Vec3Like>,
  upperLen: number,
  lowerLen: number,
  maxStretchRatio = 0.9995,
  out?: TwoBoneIKCoreResult,
): TwoBoneIKCoreResult {
  if (
    ![upperLen, lowerLen, maxStretchRatio].every(Number.isFinite) ||
    Math.min(upperLen, lowerLen, maxStretchRatio) < 0
  ) {
    throw new RangeError('IK lengths and reach ratio must be finite and nonnegative');
  }
  const res: TwoBoneIKCoreResult = out ?? {
    root: v3(),
    mid: v3(),
    end: v3(),
    upperAngle: 0,
    lowerAngle: 0,
    reachable: true,
  };
  v3Copy(res.root, root);

  v3Sub(_tbAxis, target, root);
  const distance = v3Len(_tbAxis);
  v3Sub(_tbPole, poleTarget, root);
  const scale = Math.max(upperLen, lowerLen);
  if (scale === 0) {
    v3Copy(res.mid, root);
    v3Copy(res.end, root);
    res.upperAngle = 0;
    res.lowerAngle = 0;
    res.reachable = distance === 0;
    return res;
  }

  const minD = Math.abs(upperLen - lowerLen);
  const maxD = Math.max(minD, (upperLen + lowerLen) * Math.min(1, maxStretchRatio));
  const d = Math.max(minD, Math.min(maxD, distance));
  res.reachable = distance >= minD && distance <= maxD;

  if (distance > 0) {
    const inv = 1 / distance;
    _tbAxis.x *= inv;
    _tbAxis.y *= inv;
    _tbAxis.z *= inv;
  } else {
    v3Set(_tbAxis, 0, 0, -1);
  }

  if (d === 0) {
    if (v3LenSq(_tbPole) === 0) v3Set(_tbPole, 1, 0, 0);
    v3Norm(_tbPole, _tbPole);
    v3AddScaled(res.mid, root, _tbPole, upperLen);
    v3Copy(res.end, root);
    res.upperAngle = Math.PI * 0.5;
    res.lowerAngle = Math.PI;
    return res;
  }

  v3AddScaled(res.end, root, _tbAxis, d);
  if (upperLen === 0 || lowerLen === 0) {
    v3Copy(res.mid, upperLen === 0 ? root : res.end);
    res.upperAngle = 0;
    res.lowerAngle = 0;
    return res;
  }

  const u = upperLen / scale;
  const l = lowerLen / scale;
  const r = d / scale;
  const along = (r + ((u - l) * (u + l)) / r) * 0.5;
  const disc = Math.max(0, (u + l + r) * (u + l - r) * (r + (u - l)) * (r - (u - l)));
  const height = Math.sqrt(disc) / (2 * r);

  const proj = v3Dot(_tbAxis, _tbPole);
  v3AddScaled(_tbBend, _tbPole, _tbAxis, -proj);
  if (v3LenSq(_tbBend) <= Number.EPSILON ** 2 * scale * scale) {
    const ref = Math.abs(_tbAxis.x) < 0.8 ? v3(1, 0, 0) : v3(0, 1, 0);
    v3Cross(_tbBend, ref, _tbAxis);
  }
  v3Norm(_tbBend, _tbBend);

  v3AddScaled(res.mid, root, _tbAxis, along * scale);
  v3AddScaled(res.mid, res.mid, _tbBend, height * scale);

  const cosKnee = (r * r - u * u - l * l) / (2 * u * l);
  res.upperAngle = Math.atan2(height, along);
  res.lowerAngle = Math.acos(Math.max(-1, Math.min(1, cosKnee)));
  return res;
}

export interface FABRIKCoreOptions {
  maxIterations?: number;
  tolerance?: number;
  maxConeAngles?: readonly number[];
  poleTarget?: Readonly<Vec3Like>;
  poleWeight?: number;
}

export interface FABRIKCoreResult {
  positions: Vec3Like[];
  iterations: number;
  error: number;
  converged: boolean;
}

/**
 * FABRIK (Forward And Backward Reaching Inverse Kinematics, Aristidou & Lasenby 2011)
 * with conical angle limits, zero-length collapse, collinear stationary-point break, and pole guidance.
 */
export function solveFABRIKCore(
  joints: readonly Readonly<Vec3Like>[],
  target: Readonly<Vec3Like>,
  options: FABRIKCoreOptions = {},
): FABRIKCoreResult {
  const n = joints.length;
  const maxIterations = options.maxIterations ?? 32;
  const tolerance = options.tolerance ?? 1e-4;
  const maxConeAngles = options.maxConeAngles;
  if (
    !Number.isInteger(maxIterations) ||
    maxIterations < 0 ||
    !Number.isFinite(tolerance) ||
    tolerance < 0 ||
    maxConeAngles?.some((v) => !Number.isFinite(v) || v < 0 || v > Math.PI)
  ) {
    throw new RangeError('Invalid FABRIK options');
  }
  const pos: Vec3Like[] = joints.map((p) => v3(p.x, p.y, p.z));
  const origin = pos[0];
  if (!origin) return { positions: [], iterations: 0, error: Infinity, converged: false };
  const startError = v3Dist(pos[n - 1]!, target);
  if (n === 1 || maxIterations === 0) {
    return { positions: pos, iterations: 0, error: startError, converged: startError <= tolerance };
  }

  const lengths = Array.from({ length: n - 1 }, (_, i) => v3Dist(pos[i]!, pos[i + 1]!));
  const totalLength = lengths.reduce((acc, x) => acc + x, 0);
  const rootToTarget = v3Dist(origin, target);
  const poleTarget = options.poleTarget;
  const poleWeight = options.poleWeight ?? 0.15;

  if (lengths.includes(0)) {
    const keep = [0];
    const mapping = [0];
    for (let i = 1; i < n; i++) {
      if (lengths[i - 1]! > 0) keep.push(i);
      mapping.push(keep.length - 1);
    }
    const limits = keep.map(() => Math.PI);
    for (let i = 1; i < n - 1; i++) {
      const k = mapping[i]!;
      limits[k] = Math.min(limits[k]!, maxConeAngles?.[i] ?? Math.PI);
    }
    const solved = solveFABRIKCore(
      keep.map((i) => pos[i]!),
      target,
      { ...options, maxConeAngles: limits },
    );
    return {
      ...solved,
      positions: mapping.map((k) => {
        const p = solved.positions[k]!;
        return v3(p.x, p.y, p.z);
      }),
    };
  }

  const axis = v3Sub(v3(), target, origin);
  if (rootToTarget > 0) {
    axis.x /= rootToTarget;
    axis.y /= rootToTarget;
    axis.z /= rootToTarget;
  } else {
    v3Norm(axis, v3Sub(axis, pos[1]!, origin));
  }

  if (rootToTarget >= totalLength) {
    for (let i = 0; i < n - 1; i++) {
      v3AddScaled(pos[i + 1]!, pos[i]!, axis, lengths[i]!);
    }
    const error = v3Dist(pos[n - 1]!, target);
    return { positions: pos, iterations: 1, error, converged: error <= tolerance };
  }

  const bend = v3();
  if (poleTarget && poleWeight > 0) {
    v3Sub(bend, poleTarget, origin);
  } else {
    const radial = v3();
    for (let i = 1; i < n - 1; i++) {
      v3Sub(radial, pos[i]!, origin);
      v3AddScaled(radial, radial, axis, -v3Dot(axis, radial));
      if (v3LenSq(radial) > v3LenSq(bend)) v3Copy(bend, radial);
    }
  }
  v3AddScaled(bend, bend, axis, -v3Dot(bend, axis));
  if (v3LenSq(bend) < 1e-20 * totalLength ** 2) {
    const ref = Math.abs(axis.x) < 0.8 ? v3(1, 0, 0) : v3(0, 1, 0);
    v3Cross(bend, ref, axis);
  }
  v3Norm(bend, bend);

  if (n === 3) {
    const u = lengths[0]!;
    const l = lengths[1]!;
    const limit = maxConeAngles?.[1] ?? Math.PI;
    const minReach = Math.hypot(u - l, 2 * Math.sqrt(u) * Math.sqrt(l) * Math.cos(limit / 2));
    const reach = Math.max(rootToTarget, limit === Math.PI ? Math.abs(u - l) : minReach);
    const pole = poleTarget && poleWeight > 0 ? poleTarget : pos[1]!;
    const reachTarget = v3AddScaled(v3(), origin, axis, reach);
    const ik = solveTwoBoneIKCore(origin, reachTarget, pole, u, l, 1);
    const error = v3Dist(ik.end, target);
    return { positions: [ik.root, ik.mid, ik.end], iterations: 1, error, converged: error <= tolerance };
  }

  const crossTmp = v3();
  const relTmp = v3();
  if (
    startError > tolerance &&
    pos.slice(1, -1).every((p) => {
      v3Sub(relTmp, p, origin);
      v3Cross(crossTmp, relTmp, axis);
      return v3Len(crossTmp) <= totalLength * 1e-9;
    })
  ) {
    let arc = 0;
    const amplitude = 0.5 * Math.sqrt((totalLength - rootToTarget) * (totalLength + rootToTarget));
    for (let i = 1; i < n - 1; i++) {
      arc += lengths[i - 1]!;
      v3AddScaled(pos[i]!, pos[i]!, bend, amplitude * Math.sin((Math.PI * arc) / totalLength));
    }
  }

  const dir = v3();
  const prevDir = v3();
  const clamped = v3();
  const fixedRoot = v3(origin.x, origin.y, origin.z);
  let iter = 0;
  let error = v3Dist(pos[n - 1]!, target);

  while (iter < maxIterations && (error > tolerance || (iter === 0 && maxConeAngles !== undefined))) {
    iter++;

    // Stage 1: Forward reaching (end-effector -> root)
    v3Copy(pos[n - 1]!, target);
    for (let i = n - 2; i >= 0; i--) {
      v3Sub(dir, pos[i]!, pos[i + 1]!);
      const d = v3Len(dir);
      if (d > 0) {
        dir.x /= d;
        dir.y /= d;
        dir.z /= d;
      } else {
        v3Set(dir, 0, 0, 1);
      }
      v3AddScaled(pos[i]!, pos[i + 1]!, dir, lengths[i]!);
    }

    // Stage 2: Backward reaching (root -> end-effector) + conical angle limits
    v3Copy(pos[0]!, fixedRoot);
    for (let i = 0; i < n - 1; i++) {
      v3Sub(dir, pos[i + 1]!, pos[i]!);
      const d = v3Len(dir);
      if (d > 0) {
        dir.x /= d;
        dir.y /= d;
        dir.z /= d;
      } else {
        v3Set(dir, 0, 0, -1);
      }

      if (i > 0 && maxConeAngles && maxConeAngles[i] !== undefined) {
        const limit = maxConeAngles[i]!;
        v3Norm(prevDir, v3Sub(prevDir, pos[i]!, pos[i - 1]!));
        const dot = Math.max(-1, Math.min(1, v3Dot(prevDir, dir)));
        const angle = Math.acos(dot);
        if (angle > limit && angle > 1e-6) {
          v3AddScaled(clamped, dir, prevDir, -dot);
          if (v3LenSq(clamped) <= 1e-12) {
            const ref = Math.abs(prevDir.x) < 0.8 ? v3(1, 0, 0) : v3(0, 1, 0);
            v3Cross(clamped, ref, prevDir);
          }
          v3Norm(clamped, clamped);
          const c = Math.cos(limit);
          const s = Math.sin(limit);
          v3Set(
            dir,
            prevDir.x * c + clamped.x * s,
            prevDir.y * c + clamped.y * s,
            prevDir.z * c + clamped.z * s,
          );
        }
      }

      v3AddScaled(pos[i + 1]!, pos[i]!, dir, lengths[i]!);
    }

    error = v3Dist(pos[n - 1]!, target);
  }

  const endDirection = v3Sub(v3(), pos[n - 1]!, fixedRoot);
  if (rootToTarget > 0 && v3LenSq(endDirection) > 0) {
    v3Norm(endDirection, endDirection);
    const align = qFromUnitVectors(qIdentity(), endDirection, axis);
    for (let i = 1; i < n; i++) {
      v3Sub(relTmp, pos[i]!, fixedRoot);
      qRotateVec3(relTmp, align, relTmp);
      v3Add(pos[i]!, fixedRoot, relTmp);
    }
  }
  error = v3Dist(pos[n - 1]!, target);

  if (maxConeAngles && error > tolerance) {
    const limits = lengths.map((_, i) => (i === 0 ? 0 : maxConeAngles[i] ?? Math.PI));
    const chord = (u: number) => {
      let theta = 0;
      let x = 0;
      let y = 0;
      for (let k = 0; k < lengths.length; k++) {
        theta += limits[k]! * u;
        x += lengths[k]! * Math.cos(theta);
        y += lengths[k]! * Math.sin(theta);
      }
      return { r: Math.hypot(x, y), angle: Math.atan2(y, x) };
    };
    const samples = Math.max(24, Math.ceil(limits.reduce((a, b) => a + b, 0) / Math.PI) * 16);
    let bestU = 0;
    let bestRadial = Math.abs(totalLength - rootToTarget);
    for (let k = 1; k <= samples; k++) {
      const u = k / samples;
      const r = chord(u).r;
      const dist = Math.abs(r - rootToTarget);
      if (dist < bestRadial) {
        bestU = u;
        bestRadial = dist;
      }
      if (r <= rootToTarget) {
        let lo = (k - 1) / samples;
        let hi = u;
        for (let b = 0; b < 48; b++) {
          const m = (lo + hi) / 2;
          if (chord(m).r > rootToTarget) lo = m;
          else hi = m;
        }
        bestU = (lo + hi) / 2;
        bestRadial = Math.abs(chord(bestU).r - rootToTarget);
        break;
      }
    }
    if (bestRadial < error) {
      const offset = chord(bestU).angle;
      let theta = 0;
      for (let i = 0; i < lengths.length; i++) {
        theta += limits[i]! * bestU;
        const c = lengths[i]! * Math.cos(theta - offset);
        const s = lengths[i]! * Math.sin(offset - theta);
        v3Set(
          pos[i + 1]!,
          pos[i]!.x + axis.x * c + bend.x * s,
          pos[i]!.y + axis.y * c + bend.y * s,
          pos[i]!.z + axis.z * c + bend.z * s,
        );
      }
    }
  }

  if (poleTarget && poleWeight > 0 && rootToTarget > 0) {
    const best = v3();
    for (let i = 1; i < n - 1; i++) {
      v3Sub(relTmp, pos[i]!, fixedRoot);
      v3AddScaled(relTmp, relTmp, axis, -v3Dot(axis, relTmp));
      if (v3LenSq(relTmp) > v3LenSq(best)) v3Copy(best, relTmp);
    }
    if (v3LenSq(best) > 0) {
      v3Cross(crossTmp, best, bend);
      const roll = Math.atan2(v3Dot(axis, crossTmp), v3Dot(best, bend)) * Math.min(1, poleWeight);
      const rollQ = qFromAxisAngle(qIdentity(), axis, roll);
      for (let i = 1; i < n; i++) {
        v3Sub(relTmp, pos[i]!, fixedRoot);
        qRotateVec3(relTmp, rollQ, relTmp);
        v3Add(pos[i]!, fixedRoot, relTmp);
      }
    }
  }

  error = v3Dist(pos[n - 1]!, target);
  return { positions: pos, iterations: iter, error, converged: error <= tolerance };
}

const _laFwd = v3();
const _laUp = v3();
const _laRight = v3();
const _laDir = v3();
const _laQYaw: QuatLike = { x: 0, y: 0, z: 0, w: 1 };
const _laQPitch: QuatLike = { x: 0, y: 0, z: 0, w: 1 };

/**
 * Conically clamped Look-At Aim IK solver for creature heads and eyes.
 */
export function solveLookAtIKCore<T extends QuatLike = QuatLike>(
  localTargetDir: Readonly<Vec3Like>,
  forwardAxis: Readonly<Vec3Like> = { x: 0, y: 0, z: 1 },
  upAxis: Readonly<Vec3Like> = { x: 0, y: 1, z: 0 },
  maxYaw = Math.PI * 0.35,
  maxPitch = Math.PI * 0.25,
  weight = 1,
  out: T = qIdentity() as T,
): T {
  if (v3LenSq(localTargetDir) < 1e-10 || weight <= 0) {
    qIdentity(out);
    return out;
  }
  v3Norm(_laFwd, forwardAxis);
  const dotFU = v3Dot(_laFwd, upAxis);
  v3AddScaled(_laUp, upAxis, _laFwd, -dotFU);
  v3Norm(_laUp, _laUp);
  if (!v3LenSq(_laFwd) || !v3LenSq(_laUp)) {
    throw new RangeError('Look-at axes must span a plane');
  }
  v3Cross(_laRight, _laFwd, _laUp);
  v3Norm(_laRight, _laRight);
  v3Norm(_laDir, localTargetDir);

  const f = v3Dot(_laDir, _laFwd);
  const r = v3Dot(_laDir, _laRight);
  const u = v3Dot(_laDir, _laUp);

  const yaw = Math.max(-maxYaw, Math.min(maxYaw, Math.atan2(r, f)));
  const horiz = Math.hypot(r, f);
  const pitch = Math.max(-maxPitch, Math.min(maxPitch, Math.atan2(u, horiz)));

  qFromAxisAngle(_laQYaw, _laUp, -yaw * weight);
  qFromAxisAngle(_laQPitch, _laRight, pitch * weight);
  qMul(out, _laQYaw, _laQPitch);
  return out;
}
