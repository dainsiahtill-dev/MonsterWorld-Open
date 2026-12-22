import { Quaternion, Vector3 } from 'three';
import {
  solveFABRIKCore,
  solveLookAtIKCore,
  solveTwoBoneIKCore,
} from './IKSolversCore.ts';

export interface TwoBoneIKResult {
  root: Vector3;
  mid: Vector3;
  end: Vector3;
  upperAngle: number;
  lowerAngle: number;
  reachable: boolean;
}

/**
 * Closed-form Analytical 2-Bone IK Solver (O(1), zero iterations).
 */
export function solveTwoBoneIK(
  root: Vector3,
  target: Vector3,
  poleTarget: Vector3,
  upperLen: number,
  lowerLen: number,
  maxStretchRatio = 0.9995,
): TwoBoneIKResult {
  const res = solveTwoBoneIKCore(root, target, poleTarget, upperLen, lowerLen, maxStretchRatio);
  return {
    root: new Vector3(res.root.x, res.root.y, res.root.z),
    mid: new Vector3(res.mid.x, res.mid.y, res.mid.z),
    end: new Vector3(res.end.x, res.end.y, res.end.z),
    upperAngle: res.upperAngle,
    lowerAngle: res.lowerAngle,
    reachable: res.reachable,
  };
}

export interface FABRIKOptions {
  maxIterations?: number;
  tolerance?: number;
  maxConeAngles?: readonly number[];
  poleTarget?: Vector3;
  poleWeight?: number;
}

export interface FABRIKResult {
  positions: Vector3[];
  iterations: number;
  error: number;
  converged: boolean;
}

/**
 * FABRIK (Forward And Backward Reaching Inverse Kinematics, Aristidou & Lasenby 2011)
 * with optional conical joint-angle limits and pole-vector guidance for arbitrary N-bone chains.
 */
export function solveFABRIK(
  joints: readonly Vector3[],
  target: Vector3,
  options: FABRIKOptions = {},
): FABRIKResult {
  const res = solveFABRIKCore(joints, target, options);
  return {
    positions: res.positions.map((p) => new Vector3(p.x, p.y, p.z)),
    iterations: res.iterations,
    error: res.error,
    converged: res.converged,
  };
}

const DEFAULT_FWD = new Vector3(0, -1, 0);
const DEFAULT_UP = new Vector3(0, 0, 1);

/**
 * Conically clamped Look-At Aim IK solver for creature heads and eyes.
 */
export function solveLookAtIK(
  localTargetDir: Vector3,
  forwardAxis = DEFAULT_FWD,
  upAxis = DEFAULT_UP,
  maxYaw = Math.PI * 0.35,
  maxPitch = Math.PI * 0.25,
  weight = 1,
): Quaternion {
  return solveLookAtIKCore(localTargetDir, forwardAxis, upAxis, maxYaw, maxPitch, weight, new Quaternion());
}
