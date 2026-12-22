// UTF-8. Zero-Three.js Procedural Gait Cycle, Planted-Foot Trajectory & Multi-Leg Phase Table Math.

import { type Vec3Like, v3, v3Lerp } from './DualQuaternionCore.ts';

export interface GaitSample {
  forward: number;
  lift: number;
  contact: boolean;
}

/**
 * Body-local periodic foot path. In stance the foot travels backwards at constant speed.
 * The swing matches that velocity at both ends with zero lift velocity.
 */
export function sampleGaitCycle(
  cycles: number,
  stride: number,
  height: number,
  duty = 0.55,
  offset = 0,
): GaitSample {
  if (![cycles, stride, height, duty, offset].every(Number.isFinite) || !(duty > 0 && duty < 1) || height < 0) {
    throw new RangeError('Invalid gait cycle');
  }
  const phase = cycles + offset - Math.floor(cycles + offset);
  if (phase < duty) {
    return { forward: stride * (0.5 - phase / duty), lift: 0, contact: true };
  }
  const t = (phase - duty) / (1 - duty);
  const blend = t * t * (3 - 2 * t);
  const speed = (-stride * (1 - duty)) / duty;
  return {
    forward: stride * (blend - 0.5) + speed * t * (1 - t) * (1 - 2 * t),
    lift: 16 * height * t * t * (1 - t) * (1 - t),
    contact: false,
  };
}

export interface PlantedFootOptions {
  duty?: number;
  offset?: number;
  lift?: number;
  /** World-space height of the support surface at an intermediate swing point (Y up). */
  groundHeight?: (x: number, z: number) => number;
}

export interface PlantedFootSample<T extends Vec3Like = Vec3Like> {
  position: T;
  contact: boolean;
  touchdown: number;
  phase: number;
  swing: number;
}

const _scratchNextFoot = v3();

/**
 * Engine-agnostic seekable world-space planted-foot gait with quintic smoothstep swing and terrain clearance.
 */
export function samplePlantedFootCore<T extends Vec3Like = Vec3Like>(
  cycles: number,
  foothold: (touchdown: number, out: T) => T,
  options: PlantedFootOptions = {},
  out: T = v3() as T,
  scratchNext?: T,
): PlantedFootSample<T> {
  const duty = options.duty ?? 0.6;
  const offset = options.offset ?? 0;
  const lift = options.lift ?? 0.22;
  if (![cycles, duty, offset, lift].every(Number.isFinite) || duty <= 0 || duty >= 1 || lift < 0) {
    throw new RangeError('Invalid planted gait');
  }
  const integer = Math.floor(cycles + offset);
  const phase = cycles + offset - integer;
  const touchdown = integer - offset;
  const start = foothold(touchdown, out);
  if (start !== out) {
    out.x = start.x;
    out.y = start.y;
    out.z = start.z;
  }
  if (phase < duty) {
    return { position: out, contact: true, touchdown, phase, swing: 0 };
  }
  const swing = (phase - duty) / (1 - duty);
  const t = swing;
  const nextBuf = scratchNext ?? (_scratchNextFoot as T);
  const next = foothold(touchdown + 1, nextBuf);
  v3Lerp(out, out, next, t * t * t * (10 + t * (-15 + 6 * t)));
  if (options.groundHeight) {
    out.y = Math.max(out.y, options.groundHeight(out.x, out.z));
  }
  const arc = t * (1 - t);
  out.y += lift * 64 * arc * arc * arc;
  return { position: out, contact: false, touchdown, phase, swing };
}

export type MultiLegGaitKind = 'walk' | 'trot' | 'run';

/**
 * Canonical normalized phase offset in [0, 1) for biped, quadruped, hexapod, and octopod gaits.
 */
export function computeMultiLegPhaseOffset01(
  pairIndex: number,
  pairCount: number,
  isRightSide: boolean,
  gait: MultiLegGaitKind = 'walk',
): number {
  const sideIdx = isRightSide ? 1 : 0;
  if (pairCount >= 3) {
    return (pairIndex + sideIdx) % 2 === 0 ? 0 : 0.5;
  }
  if (pairCount === 2) {
    const isHind = pairIndex >= 1;
    if (gait === 'walk') {
      if (isHind && !isRightSide) return 0.0;
      if (!isHind && !isRightSide) return 0.25;
      if (isHind && isRightSide) return 0.5;
      return 0.75;
    }
    if (gait === 'run') {
      const base = isHind ? 0.0 : 0.5;
      return base + (isRightSide ? 0.15 : 0.0);
    }
    return (!isHind && !isRightSide) || (isHind && isRightSide) ? 0.0 : 0.5;
  }
  return isRightSide ? 0.5 : 0.0;
}
