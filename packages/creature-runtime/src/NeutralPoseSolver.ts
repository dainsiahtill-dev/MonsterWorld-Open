// Sample 46-channel goals and solve the current creature skeleton.
import {
  clamp,
  driveNeutralMountFollowers,
  eulerYXZToQuat,
  qConj,
  qFromAxisAngle,
  qFromTo,
  qMul,
  qRotateVec,
  qScaleAngle,
  qSlerp,
  quatToEulerYXZ,
  smoothstep,
  writeBoneRigidFromBind,
  type Quat4Tuple,
  type Vec3Tuple,
} from './NeutralQuatMath';
import type { AnalyzedCreatureRig } from './NeutralRigAnalyzer';

export interface NeutralActionSampleSource {
  readonly id: string;
  readonly frameCount: number;
  readonly loop: boolean;
  readonly rootMode: string;
  readonly handDrive: boolean;
  readonly frames?: ReadonlyArray<ArrayLike<number>>;
  readonly readFrame?: (frameIdx: number, out46: Float32Array) => ArrayLike<number>;
}

export interface NeutralSolveOptions {
  readonly intensity?: number;
  readonly basePalette?: Float32Array | null;
}

export interface NeutralSolveStats {
  readonly maxLegStrain: number;
  readonly minFootY: number | null;
  readonly mouthOpen: number;
  readonly wingVal: number;
}

const _tmpF0 = new Float32Array(46);
const _tmpF1 = new Float32Array(46);
const _tmpLoop0 = new Float32Array(46);
const _tmpQ: Quat4Tuple = [0, 0, 0, 1];
const _qA: Quat4Tuple = [0, 0, 0, 1];
const _qB: Quat4Tuple = [0, 0, 0, 1];

export function sampleNeutralActionFrame(
  action: NeutralActionSampleSource,
  phase01: number,
  out46: Float32Array,
): Float32Array {
  const n = action.frameCount;
  const u = action.loop ? ((phase01 % 1) + 1) % 1 : clamp(phase01, 0, 1);
  const scaled = action.loop ? u * n : u * Math.max(1, n - 1);
  const k0 = Math.min(n - 1, Math.floor(scaled));
  const k1 = action.loop ? (k0 + 1) % n : Math.min(n - 1, k0 + 1);
  const a = scaled - Math.floor(scaled);

  const f0: ArrayLike<number> = action.readFrame ? action.readFrame(k0, _tmpF0) : action.frames![k0]!;
  const f1: ArrayLike<number> = action.readFrame ? action.readFrame(k1, _tmpF1) : action.frames![k1]!;

  for (let blk = 0; blk < 6; blk++) {
    const o = blk * 7;
    out46[o] = f0[o]! + (f1[o]! - f0[o]!) * a;
    out46[o + 1] = f0[o + 1]! + (f1[o + 1]! - f0[o + 1]!) * a;
    out46[o + 2] = f0[o + 2]! + (f1[o + 2]! - f0[o + 2]!) * a;
    _qA[0] = f0[o + 3]!;
    _qA[1] = f0[o + 4]!;
    _qA[2] = f0[o + 5]!;
    _qA[3] = f0[o + 6]!;
    _qB[0] = f1[o + 3]!;
    _qB[1] = f1[o + 4]!;
    _qB[2] = f1[o + 5]!;
    _qB[3] = f1[o + 6]!;
    qSlerp(_qA, _qB, a, _tmpQ);
    out46[o + 3] = _tmpQ[0];
    out46[o + 4] = _tmpQ[1];
    out46[o + 5] = _tmpQ[2];
    out46[o + 6] = _tmpQ[3];
  }
  for (let i = 42; i < 46; i++) {
    out46[i] = f0[i]! + (f1[i]! - f0[i]!) * a;
  }

  // Smooth cyclic seam closure across the final 20% of looping clips (e.g. `hover_flap` which has a 0.496 open seam)
  if (action.loop && n > 4 && u > 0.8) {
    const seamBlend = smoothstep(0.8, 1.0, u);
    const fStart: ArrayLike<number> = action.readFrame
      ? action.readFrame(0, _tmpLoop0)
      : action.frames![0]!;
    for (let blk = 0; blk < 6; blk++) {
      const o = blk * 7;
      out46[o] += (fStart[o]! - out46[o]!) * seamBlend;
      out46[o + 1] += (fStart[o + 1]! - out46[o + 1]!) * seamBlend;
      out46[o + 2] += (fStart[o + 2]! - out46[o + 2]!) * seamBlend;
      _qA[0] = out46[o + 3]!;
      _qA[1] = out46[o + 4]!;
      _qA[2] = out46[o + 5]!;
      _qA[3] = out46[o + 6]!;
      _qB[0] = fStart[o + 3]!;
      _qB[1] = fStart[o + 4]!;
      _qB[2] = fStart[o + 5]!;
      _qB[3] = fStart[o + 6]!;
      qSlerp(_qA, _qB, seamBlend, _tmpQ);
      out46[o + 3] = _tmpQ[0];
      out46[o + 4] = _tmpQ[1];
      out46[o + 5] = _tmpQ[2];
      out46[o + 6] = _tmpQ[3];
    }
    for (let i = 42; i < 46; i++) {
      out46[i] += (fStart[i]! - out46[i]!) * seamBlend;
    }
  }
  return out46;
}

const _sample46 = new Float32Array(46);
const _ID_QUAT: Quat4Tuple = [0, 0, 0, 1];

export function applyNeutralActionToDqsPalette(
  rig: AnalyzedCreatureRig,
  action: NeutralActionSampleSource,
  phase01: number,
  outPaletteF32: Float32Array,
  opts: NeutralSolveOptions = {},
): NeutralSolveStats {
  const intensity = Number.isFinite(opts.intensity) ? clamp(opts.intensity!, 0, 1.5) : 1.0;
  const basePalette = opts.basePalette ?? null;
  const sample = sampleNeutralActionFrame(action, phase01, _sample46);

  const rootP: Vec3Tuple = [sample[0]!, sample[1]!, sample[2]!];
  const rootQRaw: Quat4Tuple = [sample[3]!, sample[4]!, sample[5]!, sample[6]!];
  const headP: Vec3Tuple = [sample[7]!, sample[8]!, sample[9]!];
  const headQRaw: Quat4Tuple = [sample[10]!, sample[11]!, sample[12]!, sample[13]!];
  const lHandP: Vec3Tuple = [sample[14]!, sample[15]!, sample[16]!];
  const lHandQRaw: Quat4Tuple = [sample[17]!, sample[18]!, sample[19]!, sample[20]!];
  const rHandP: Vec3Tuple = [sample[21]!, sample[22]!, sample[23]!];
  const rHandQRaw: Quat4Tuple = [sample[24]!, sample[25]!, sample[26]!, sample[27]!];
  const lFootP: Vec3Tuple = [sample[28]!, sample[29]!, sample[30]!];
  const rFootP: Vec3Tuple = [sample[35]!, sample[36]!, sample[37]!];
  const mouthOpen = sample[42]! * intensity;
  const earVal = sample[43]! * intensity;
  const wingVal = sample[44]! * intensity;

  const feeding = action.id === 'eat' || action.id === 'drink';
  const resting = action.id === 'sleep';
  const dustShake = action.id === 'dust_roll';
  const stunned = action.id === 'stun';
  const planted =
    feeding || resting || dustShake || stunned || action.id === 'alert' || action.id === 'look_around';
  const dying = action.id === 'death';
  const isGrounded =
    (action.rootMode === 'grounded' || resting || dustShake) && rig.footClusters.length > 0;
  const isLegless = rig.footClusters.length === 0;
  const isHeavyQuadOrMulti = rig.footClusters.length >= 4;
  const sc = rig.bodyScale * intensity;
  const minLegLen =
    rig.footClusters.length > 0
      ? rig.footClusters.reduce((m, f) => Math.min(m, f.legLength), Infinity)
      : rig.hipHeight;

  const reach = Math.min(rig.hipHeight, minLegLen);
  const budget = reach / rig.bodyScale;
  if (isGrounded) {
    const travel = planted ? 0.075 : 0.3;
    rootP[0] = clamp(rootP[0], -budget * travel, budget * travel);
    rootP[2] = clamp(rootP[2], -budget * travel, budget * travel);
    for (const foot of [lFootP, rFootP]) {
      for (let i = 0; i < 3; i++) foot[i] = planted ? 0 : clamp(foot[i]!, -budget * 0.6, budget * 0.6);
    }
    if (planted) rootP[1] = clamp(rootP[1] * 0.12, -budget * 0.12, 0);
  }
  if (stunned && isGrounded) {
    // Dazed stagger crouch: knees buckle downward while all feet remain planted upright on the ground
    rootP[1] = -budget * 0.18;
  }
  if (feeding || resting) {
    const pulse = clamp(Math.abs(headP[0]) * 0.78 + mouthOpen * 0.65, 0, 1);
    const dip = resting ? 0.52 + mouthOpen : 0.88 + pulse * 0.12;
    const bow = (isGrounded && feeding ? clamp(0.78 + rig.spineSlopeRatio * 1.65, 0.78, 1.68) : 0.74) * dip;
    rootP[0] = 0;
    rootP[1] = isGrounded ? -budget * (resting ? 0.3 : 0.11 * dip) : 0;
    rootP[2] = resting ? 0 : budget * 0.06 * dip;
    headP[0] = 0;
    headP[1] = rootP[1] - 0.16 * dip;
    headP[2] = rootP[2] + 0.14 * dip;
    qFromAxisAngle(1, 0, 0, 0.15 * dip, rootQRaw);
    qFromAxisAngle(1, 0, 0, bow, headQRaw);
  }

  const rootQ: Quat4Tuple = [0, 0, 0, 1];
  if (dustShake) {
    // Natural grounded crouch & coat/armor dust-shake (pure Z-axis pelvis roll -> zero pitch & zero 90-deg rigid side-flop!)
    const env = smoothstep(0.05, 0.22, phase01) * (1 - smoothstep(0.78, 0.98, phase01));
    const shakeWave = Math.sin(phase01 * Math.PI * 10);
    const rollAmp = isGrounded ? 0.19 : 0.26;
    qFromAxisAngle(0, 0, 1, rollAmp * shakeWave * env * intensity, rootQ);
    rootP[0] = 0;
    rootP[1] = isGrounded ? -budget * 0.22 * env : 0;
    rootP[2] = 0;
    headP[0] = 0;
    headP[1] = rootP[1] - 0.08 * env;
    headP[2] = 0.05 * env;
    const headPitchQ = qFromAxisAngle(1, 0, 0, 0.22 * env, [0, 0, 0, 1]);
    const headCounterRollQ = qFromAxisAngle(
      0,
      0,
      1,
      -0.24 * Math.sin(phase01 * Math.PI * 10 + 0.65) * env * intensity,
      [0, 0, 0, 1],
    );
    qMul(headCounterRollQ, headPitchQ, headQRaw);
    qMul(rootQ, headQRaw, headQRaw);
  } else if (dying) {
    // Weighty collapse on true death (hp <= 0): progressive slump capped at <= 50 deg (pure Z roll so pelvis pitch === 0), never a 90-deg board flip!
    const bank = smoothstep(0.08, 0.82, phase01);
    const side = clamp(0.68 * Math.atan2(rig.height, 0.46 * rig.span), 0.36, 0.88);
    qFromAxisAngle(0, 0, 1, side * bank * intensity, rootQ);
    rootP[0] = 0;
    rootP[1] = 0;
    rootP[2] = 0;
    headP[0] = 0;
    headP[1] = -0.1 * bank;
    headP[2] = 0;
    qFromAxisAngle(1, 0, 0, 0.26 * bank, headQRaw);
    qMul(rootQ, headQRaw, headQRaw);
  } else if (isGrounded) {
    const maxRootRad = Math.min(
      isHeavyQuadOrMulti ? 0.36 : 0.5,
      Math.max(0.1, Math.atan2(reach * (planted ? 0.52 : 1.3), rig.spanZ)),
    );
    qScaleAngle(rootQRaw, intensity * (isHeavyQuadOrMulti ? 0.62 : 0.78), maxRootRad, rootQ);
  } else if (
    action.rootMode === 'freebody' &&
    (rig.elongation > 1.35 || rig.archetype === 'serpentine_aquatic')
  ) {
    const scaled = qScaleAngle(rootQRaw, intensity * 0.92, 2.6, [0, 0, 0, 1]);
    const [pitch, yaw, roll] = quatToEulerYXZ(scaled);
    const excessPitch = Math.abs(pitch) > 0.32 ? Math.sign(pitch) * (Math.abs(pitch) - 0.32) : 0;
    const clampedPitch = clamp(pitch, -0.32, 0.32);
    const redirectedRoll = clamp(roll + excessPitch * 1.15, -1.75, 1.75);
    eulerYXZToQuat(clampedPitch, yaw * 0.85, redirectedRoll, rootQ);
  } else {
    qScaleAngle(rootQRaw, intensity * 0.92, action.rootMode === 'grounded' ? 0.37 : 2.6, rootQ);
  }

  const rtx = rootP[0] * sc * 0.8;
  let rty = rootP[1] * sc * (isGrounded ? (isHeavyQuadOrMulti ? 0.45 : 0.65) : 0.85);
  const rtz = rootP[2] * sc * 0.8;
  if (isGrounded) {
    const legClear = Math.min(rig.hipHeight, minLegLen);
    rty = clamp(rty, -legClear * 0.28, legClear * (isHeavyQuadOrMulti ? 0.22 : 0.42));
  } else {
    const minDrop = -Math.max(0.12, rig.pivots[rig.spineBones[rig.pelvisSpineIdx]!]![1] * 0.55);
    rty = Math.max(minDrop, rty);
  }

  const rootQInv = qConj(rootQ, [0, 0, 0, 1]);
  const headQScaled: Quat4Tuple =
    feeding || dustShake || dying
      ? headQRaw
      : qScaleAngle(
          headQRaw,
          intensity * (isHeavyQuadOrMulti ? 0.72 : 0.86),
          isHeavyQuadOrMulti ? 0.72 : 0.98,
          [0, 0, 0, 1],
        );
  const relHeadQ = qMul(headQScaled, rootQInv, [0, 0, 0, 1]);
  qScaleAngle(
    relHeadQ,
    feeding ? intensity : 1.0,
    feeding ? 1.58 : isHeavyQuadOrMulti ? 0.68 : 0.88,
    relHeadQ,
  );

  if (!feeding && mouthOpen > 0.05) {
    const jawLiftQ = qFromAxisAngle(1, 0, 0, -mouthOpen * 0.15, [0, 0, 0, 1]);
    qMul(jawLiftQ, relHeadQ, relHeadQ);
  }

  const S = rig.spineBones.length;
  const pIdx = rig.pelvisSpineIdx;
  const headAnchorIdx = clamp(rig.headAnchorSpineIdx ?? S - 1, 0, S - 1);
  const pelvisBind = rig.pivots[rig.spineBones[pIdx]!]!;
  const spineLiveP = new Array<Vec3Tuple>(S);
  const spineLiveQ = new Array<Quat4Tuple>(S);

  spineLiveP[pIdx] = [pelvisBind[0] + rtx, pelvisBind[1] + rty, pelvisBind[2] + rtz];
  spineLiveQ[pIdx] = [rootQ[0], rootQ[1], rootQ[2], rootQ[3]];

  const stepQ: Quat4Tuple = [0, 0, 0, 1];
  const segRot: Vec3Tuple = [0, 0, 0];

  const fwdEnd = Math.max(pIdx + 1, headAnchorIdx);
  const fwdCount = Math.max(1, fwdEnd - pIdx);
  const front = rig.footClusters.reduce((m, f) => Math.max(m, f.hipSpineIdx), pIdx);
  const neckRoom = clamp((fwdEnd - front) / 3, 0, 1);
  const neckShare = feeding ? 0.3 + 0.59 * neckRoom : 0.72;
  const shoulder = clamp((front - pIdx) / fwdCount, 0, 0.5);

  for (let i = pIdx + 1; i < S; i++) {
    const t01 = clamp((i - pIdx) / fwdCount, 0, 1);
    const curve = smoothstep(0, 1, t01);
    const w =
      neckShare *
      (feeding
        ? smoothstep(shoulder * 0.52, 0.87, t01)
        : 0.45 * curve + 0.55 * smoothstep(shoulder, 1, t01));
    qScaleAngle(relHeadQ, w, feeding ? 1.42 : 0.78, stepQ);
    spineLiveQ[i] = qMul(stepQ, rootQ, [0, 0, 0, 1]);

    const prevBind = rig.pivots[rig.spineBones[i - 1]!]!;
    const curBind = rig.pivots[rig.spineBones[i]!]!;
    qRotateVec(
      spineLiveQ[i - 1]!,
      curBind[0] - prevBind[0],
      curBind[1] - prevBind[1],
      curBind[2] - prevBind[2],
      segRot,
    );

    const prevP = spineLiveP[i - 1]!;
    spineLiveP[i] = [prevP[0] + segRot[0], prevP[1] + segRot[1], prevP[2] + segRot[2]];
  }

  const bwdCount = Math.max(1, pIdx);
  for (let i = pIdx - 1; i >= 0; i--) {
    const t01 = (pIdx - i) / bwdCount;
    const counterFactor = isLegless ? -0.32 * t01 : -0.14 * t01;
    qScaleAngle(relHeadQ, counterFactor, 0.35, stepQ);
    spineLiveQ[i] = qMul(stepQ, rootQ, [0, 0, 0, 1]);

    const nextBind = rig.pivots[rig.spineBones[i + 1]!]!;
    const curBind = rig.pivots[rig.spineBones[i]!]!;
    qRotateVec(
      spineLiveQ[i + 1]!,
      curBind[0] - nextBind[0],
      curBind[1] - nextBind[1],
      curBind[2] - nextBind[2],
      segRot,
    );
    const nextP = spineLiveP[i + 1]!;
    spineLiveP[i] = [nextP[0] + segRot[0], nextP[1] + segRot[1], nextP[2] + segRot[2]];
  }

  if (planted && isGrounded) {
    let drop = 0;
    for (const fc of rig.footClusters) {
      const i = fc.hipSpineIdx;
      const b = rig.pivots[rig.spineBones[i]!]!;
      const p = spineLiveP[i]!;
      qRotateVec(spineLiveQ[i]!, fc.hipPos[0] - b[0], fc.hipPos[1] - b[1], fc.hipPos[2] - b[2], segRot);
      const dx = p[0] + segRot[0] - fc.pos[0];
      const dz = p[2] + segRot[2] - fc.pos[2];
      const room = Math.sqrt(Math.max(0, fc.legLength * fc.legLength - dx * dx - dz * dz));
      drop = Math.max(drop, p[1] + segRot[1] - fc.pos[1] - room);
    }
    const maxDrop = Math.min(drop, 0.22 * reach);
    for (let i = 0; i < S; i++) spineLiveP[i]![1] -= maxDrop;
  }

  const headLocalShare = headAnchorIdx <= pIdx + 1 ? 0.36 : 1 - neckShare;
  const headHingeBind = rig.headHingePivot ?? rig.pivots[rig.spineBones[headAnchorIdx]!]!;
  const rearHeadBones = rig.rearHeadBones ?? [];
  const rearHeadHingeBind = rig.rearHeadHingePivot ?? rig.pivots[rig.spineBones[0]!]!;

  if (!isGrounded && action.rootMode === 'freebody') {
    let lowestY = Infinity;
    for (let i = 0; i < S; i++) {
      if (spineLiveP[i]![1] < lowestY) lowestY = spineLiveP[i]![1];
    }
    const anchorBindTmp = rig.pivots[rig.spineBones[headAnchorIdx]!]!;
    const anchorLiveTmp = spineLiveP[headAnchorIdx]!;
    const anchorQTmp = spineLiveQ[headAnchorIdx]!;
    const hOffTmp: Vec3Tuple = [0, 0, 0];
    qRotateVec(
      anchorQTmp,
      headHingeBind[0] - anchorBindTmp[0],
      headHingeBind[1] - anchorBindTmp[1],
      headHingeBind[2] - anchorBindTmp[2],
      hOffTmp,
    );
    const hingeLiveYTmp = anchorLiveTmp[1] + hOffTmp[1];
    const headLocalQTmp = qScaleAngle(relHeadQ, headLocalShare, feeding ? 0.62 : 0.42, [0, 0, 0, 1]);
    const headTotalQTmp = qMul(headLocalQTmp, anchorQTmp, [0, 0, 0, 1]);
    const rTmp: Vec3Tuple = [0, 0, 0];
    for (const b of rig.headBones) {
      const bp = rig.pivots[b]!;
      qRotateVec(
        headTotalQTmp,
        bp[0] - headHingeBind[0],
        bp[1] - headHingeBind[1],
        bp[2] - headHingeBind[2],
        rTmp,
      );
      const ly = hingeLiveYTmp + rTmp[1];
      if (ly < lowestY) lowestY = ly;
    }
    if (rearHeadBones.length > 0) {
      const rbBindTmp = rig.pivots[rig.spineBones[0]!]!;
      const rbLiveTmp = spineLiveP[0]!;
      const rbQTmp = spineLiveQ[0]!;
      qRotateVec(
        rbQTmp,
        rearHeadHingeBind[0] - rbBindTmp[0],
        rearHeadHingeBind[1] - rbBindTmp[1],
        rearHeadHingeBind[2] - rbBindTmp[2],
        hOffTmp,
      );
      const rHingeYTmp = rbLiveTmp[1] + hOffTmp[1];
      const rearLocalQTmp = qScaleAngle(relHeadQ, -0.22, 0.35, [0, 0, 0, 1]);
      const rearTotalQTmp = qMul(rearLocalQTmp, rbQTmp, [0, 0, 0, 1]);
      for (const b of rearHeadBones) {
        const bp = rig.pivots[b]!;
        qRotateVec(
          rearTotalQTmp,
          bp[0] - rearHeadHingeBind[0],
          bp[1] - rearHeadHingeBind[1],
          bp[2] - rearHeadHingeBind[2],
          rTmp,
        );
        const ly = rHingeYTmp + rTmp[1];
        if (ly < lowestY) lowestY = ly;
      }
    }
    for (const fc of rig.footClusters) {
      const sb = rig.pivots[rig.spineBones[fc.hipSpineIdx]!]!;
      const sl = spineLiveP[fc.hipSpineIdx]!;
      const sq = spineLiveQ[fc.hipSpineIdx]!;
      for (const fb of fc.bones) {
        const bp = rig.pivots[fb]!;
        qRotateVec(sq, bp[0] - sb[0], bp[1] - sb[1], bp[2] - sb[2], rTmp);
        const ly = sl[1] + rTmp[1];
        if (ly < lowestY) lowestY = ly;
      }
    }
    if (lowestY < 0.02) {
      const freebodyLiftY = 0.02 - lowestY;
      for (let i = 0; i < S; i++) spineLiveP[i]![1] += freebodyLiftY;
    }
  }

  for (let i = 0; i < S; i++) {
    const b = rig.spineBones[i]!;
    writeBoneRigidFromBind(b, rig.pivots[b]!, spineLiveQ[i]!, spineLiveP[i]!, outPaletteF32, basePalette);
  }

  const neckBind = rig.pivots[rig.spineBones[headAnchorIdx]!]!;
  const neckLive = spineLiveP[headAnchorIdx]!;
  const neckQ = spineLiveQ[headAnchorIdx]!;
  const hingeOff: Vec3Tuple = [0, 0, 0];
  qRotateVec(
    neckQ,
    headHingeBind[0] - neckBind[0],
    headHingeBind[1] - neckBind[1],
    headHingeBind[2] - neckBind[2],
    hingeOff,
  );
  const headHingeLive: Vec3Tuple = [
    neckLive[0] + hingeOff[0],
    neckLive[1] + hingeOff[1],
    neckLive[2] + hingeOff[2],
  ];
  const headLocalQ = qScaleAngle(relHeadQ, headLocalShare, feeding ? 0.62 : 0.42, [0, 0, 0, 1]);
  const headTotalQ = qMul(headLocalQ, neckQ, [0, 0, 0, 1]);
  const earSet = new Set(rig.earBones);
  const relVec: Vec3Tuple = [0, 0, 0];

  for (const b of rig.headBones) {
    const bp = rig.pivots[b]!;
    qRotateVec(
      headTotalQ,
      bp[0] - headHingeBind[0],
      bp[1] - headHingeBind[1],
      bp[2] - headHingeBind[2],
      relVec,
    );
    const liveP: Vec3Tuple = [
      headHingeLive[0] + relVec[0],
      headHingeLive[1] + relVec[1],
      headHingeLive[2] + relVec[2],
    ];
    let bq = headTotalQ;
    if (earSet.has(b) && Math.abs(earVal) > 0.02) {
      const earQ = qFromAxisAngle(1, 0, 0, -earVal * 0.26, [0, 0, 0, 1]);
      bq = qMul(earQ, headTotalQ, [0, 0, 0, 1]);
    }
    writeBoneRigidFromBind(b, bp, bq, liveP, outPaletteF32, basePalette);
  }

  if (rearHeadBones.length > 0) {
    const rearBind = rig.pivots[rig.spineBones[0]!]!;
    const rearLive = spineLiveP[0]!;
    const rearQ = spineLiveQ[0]!;
    qRotateVec(
      rearQ,
      rearHeadHingeBind[0] - rearBind[0],
      rearHeadHingeBind[1] - rearBind[1],
      rearHeadHingeBind[2] - rearBind[2],
      hingeOff,
    );
    const rearHingeLive: Vec3Tuple = [
      rearLive[0] + hingeOff[0],
      rearLive[1] + hingeOff[1],
      rearLive[2] + hingeOff[2],
    ];
    const rearLocalQ = qScaleAngle(relHeadQ, -0.22, 0.35, [0, 0, 0, 1]);
    const rearTotalQ = qMul(rearLocalQ, rearQ, [0, 0, 0, 1]);
    for (const b of rearHeadBones) {
      const bp = rig.pivots[b]!;
      qRotateVec(
        rearTotalQ,
        bp[0] - rearHeadHingeBind[0],
        bp[1] - rearHeadHingeBind[1],
        bp[2] - rearHeadHingeBind[2],
        relVec,
      );
      const liveP: Vec3Tuple = [
        rearHingeLive[0] + relVec[0],
        rearHingeLive[1] + relVec[1],
        rearHingeLive[2] + relVec[2],
      ];
      let bq = rearTotalQ;
      if (earSet.has(b) && Math.abs(earVal) > 0.02) {
        const earQ = qFromAxisAngle(1, 0, 0, -earVal * 0.26, [0, 0, 0, 1]);
        bq = qMul(earQ, rearTotalQ, [0, 0, 0, 1]);
      }
      writeBoneRigidFromBind(b, bp, bq, liveP, outPaletteF32, basePalette);
    }
  }

  if (rig.tailChain.length > 0) {
    const tbBind = rig.pivots[rig.spineBones[0]!]!;
    const tbLive = spineLiveP[0]!;
    const tbQ = spineLiveQ[0]!;
    for (const tc of rig.tailChain) {
      const bp = rig.pivots[tc.bone]!;
      const waveQ = qScaleAngle(relHeadQ, -0.35 * tc.u, 0.5, [0, 0, 0, 1]);
      const tq = qMul(waveQ, tbQ, [0, 0, 0, 1]);
      qRotateVec(tq, bp[0] - tbBind[0], bp[1] - tbBind[1], bp[2] - tbBind[2], relVec);
      const liveP: Vec3Tuple = [tbLive[0] + relVec[0], tbLive[1] + relVec[1], tbLive[2] + relVec[2]];
      writeBoneRigidFromBind(tc.bone, bp, tq, liveP, outPaletteF32, basePalette);
    }
  }

  if (rig.wingChain.length > 0) {
    const seatVec: Vec3Tuple = [0, 0, 0];
    for (const wc of rig.wingChain) {
      const sb = rig.pivots[rig.spineBones[wc.spineIdx]!]!;
      const sl = spineLiveP[wc.spineIdx]!;
      const sq = spineLiveQ[wc.spineIdx]!;
      const bp = rig.pivots[wc.bone]!;

      const flapRad = clamp(wingVal * 0.62 * (0.35 + 0.65 * wc.u), -0.78, 0.78);
      const flapQ = qFromAxisAngle(0, 0, wc.side * flapRad >= 0 ? 1 : -1, Math.abs(flapRad), [0, 0, 0, 1]);
      const handSrc = wc.side > 0 ? lHandP : rHandP;
      const sweepRad = clamp(handSrc[2] * 0.35 * wc.u, -0.35, 0.35);
      const sweepQ = qFromAxisAngle(0, 1, 0, wc.side * sweepRad, [0, 0, 0, 1]);
      const wLocal = qMul(sweepQ, flapQ, [0, 0, 0, 1]);
      const hinge = wc.anchor ?? sb;
      const wq = wc.anchor ? qMul(sq, wLocal, [0, 0, 0, 1]) : qMul(wLocal, sq, [0, 0, 0, 1]);
      qRotateVec(sq, hinge[0]! - sb[0], hinge[1]! - sb[1], hinge[2]! - sb[2], seatVec);
      qRotateVec(wq, bp[0] - hinge[0]!, bp[1] - hinge[1]!, bp[2] - hinge[2]!, relVec);
      const liveP: Vec3Tuple = [
        sl[0] + seatVec[0] + relVec[0],
        sl[1] + seatVec[1] + relVec[1],
        sl[2] + seatVec[2] + relVec[2],
      ];
      writeBoneRigidFromBind(wc.bone, bp, wq, liveP, outPaletteF32, basePalette);
    }
  }

  // Find innermost shoulder pivot per side for `isFrontArm` chains so upper limbs swing cohesively from the shoulder joint!
  let posShoulderPivot: Vec3Tuple | null = null;
  let negShoulderPivot: Vec3Tuple | null = null;
  let posShoulderDist = Infinity;
  let negShoulderDist = Infinity;
  if (action.handDrive) {
    for (const acc of rig.torsoAccessories) {
      if (!acc.isFrontArm) continue;
      const bp = rig.pivots[acc.bone]!;
      const sb = rig.pivots[rig.spineBones[acc.spineIdx]!]!;
      const d = Math.hypot(bp[0] - sb[0], bp[1] - sb[1], bp[2] - sb[2]);
      if (acc.side > 0 && d < posShoulderDist) {
        posShoulderDist = d;
        posShoulderPivot = bp;
      } else if (acc.side < 0 && d < negShoulderDist) {
        negShoulderDist = d;
        negShoulderPivot = bp;
      }
    }
  }
  const shSeatVec: Vec3Tuple = [0, 0, 0];
  for (const acc of rig.torsoAccessories) {
    const sb = rig.pivots[rig.spineBones[acc.spineIdx]!]!;
    const sl = spineLiveP[acc.spineIdx]!;
    const sq = spineLiveQ[acc.spineIdx]!;
    const bp = rig.pivots[acc.bone]!;
    let aq = sq;
    let ex = 0,
      ey = 0,
      ez = 0;
    const shPivot =
      acc.isFrontArm && action.handDrive ? (acc.side > 0 ? posShoulderPivot : negShoulderPivot) : null;
    if (acc.isFrontArm && action.handDrive && shPivot) {
      const hp = acc.side > 0 ? lHandP : rHandP;
      const hqRaw = acc.side > 0 ? lHandQRaw : rHandQRaw;
      const armPitch = clamp(-hp[1] * 0.52 - hp[2] * 0.42, -0.68, 0.68);
      const armSweepYaw = clamp(-hp[0] * 0.78, -0.95, 0.95);
      const pitchQ = qFromAxisAngle(1, 0, 0, armPitch, [0, 0, 0, 1]);
      const yawQ = qFromAxisAngle(0, 1, 0, armSweepYaw, [0, 0, 0, 1]);
      const authoredArmQ = qScaleAngle(hqRaw, 0.65 * intensity, 1.15, [0, 0, 0, 1]);
      const swingLocalQ = qMul(yawQ, pitchQ, [0, 0, 0, 1]);
      qMul(authoredArmQ, swingLocalQ, swingLocalQ);
      aq = qMul(swingLocalQ, sq, [0, 0, 0, 1]);
      ex = hp[0] * sc * 0.34;
      ey = hp[1] * sc * 0.28;
      ez = (Math.abs(hp[0]) * 0.24 - hp[2] * 0.28) * sc;
      qRotateVec(sq, shPivot[0] - sb[0], shPivot[1] - sb[1], shPivot[2] - sb[2], shSeatVec);
      qRotateVec(aq, bp[0] - shPivot[0], bp[1] - shPivot[1], bp[2] - shPivot[2], relVec);
      const liveP: Vec3Tuple = [
        sl[0] + shSeatVec[0] + relVec[0] + ex,
        sl[1] + shSeatVec[1] + relVec[1] + ey,
        sl[2] + shSeatVec[2] + relVec[2] + ez,
      ];
      writeBoneRigidFromBind(acc.bone, bp, aq, liveP, outPaletteF32, basePalette);
      continue;
    }
    qRotateVec(aq, bp[0] - sb[0], bp[1] - sb[1], bp[2] - sb[2], relVec);
    const liveP: Vec3Tuple = [sl[0] + relVec[0] + ex, sl[1] + relVec[1] + ey, sl[2] + relVec[2] + ez];
    writeBoneRigidFromBind(acc.bone, bp, aq, liveP, outPaletteF32, basePalette);
  }

  let maxLegStrain = 0;
  let minFootY = Infinity;
  const hipOff: Vec3Tuple = [0, 0, 0];

  for (const fc of rig.footClusters) {
    const sb = rig.pivots[rig.spineBones[fc.hipSpineIdx]!]!;
    const sl = spineLiveP[fc.hipSpineIdx]!;
    const sq = spineLiveQ[fc.hipSpineIdx]!;

    qRotateVec(sq, fc.hipPos[0] - sb[0], fc.hipPos[1] - sb[1], fc.hipPos[2] - sb[2], hipOff);
    const liveHip: Vec3Tuple = [sl[0] + hipOff[0], sl[1] + hipOff[1], sl[2] + hipOff[2]];

    if (!isGrounded) {
      for (const sh of fc.shaftBones) {
        const bp = rig.pivots[sh.bone]!;
        qRotateVec(sq, bp[0] - sb[0], bp[1] - sb[1], bp[2] - sb[2], relVec);
        writeBoneRigidFromBind(
          sh.bone,
          bp,
          sq,
          [sl[0] + relVec[0], sl[1] + relVec[1], sl[2] + relVec[2]],
          outPaletteF32,
          basePalette,
        );
      }
      for (const fb of fc.bones) {
        const bp = rig.pivots[fb]!;
        qRotateVec(sq, bp[0] - sb[0], bp[1] - sb[1], bp[2] - sb[2], relVec);
        const ly = sl[1] + relVec[1];
        if (ly < minFootY) minFootY = ly;
        writeBoneRigidFromBind(
          fb,
          bp,
          sq,
          [sl[0] + relVec[0], ly, sl[2] + relVec[2]],
          outPaletteF32,
          basePalette,
        );
      }
      continue;
    }

    const fpSrc = fc.side > 0 ? lFootP : rFootP;
    let fx = fc.pos[0] + fpSrc[0] * sc * 0.32;
    let fy = Math.max(fc.pos[1], fc.pos[1] + Math.max(0, fpSrc[1]) * sc * 0.4);
    let fz = fc.pos[2] + fpSrc[2] * sc * 0.35;

    // Weight-bearing quadruped/multi-leg front limbs (`rig.footClusters`) must NEVER wave both paws in the air like
    // human hands during `angry`/`block`/`happy`/`dance`/`roar_epic`; only single-paw `strike` lifts the active striking forelimb (`fc.side < 0`, driven by `rHandP`)!
    const allowForelimbSwipe =
      action.handDrive &&
      fc.isFrontPair &&
      (!isHeavyQuadOrMulti || (action.id === 'strike' && fc.side < 0));
    if (allowForelimbSwipe) {
      const hpSrc = fc.side > 0 ? lHandP : rHandP;
      const lift =
        Math.max(0, hpSrc[1], Math.abs(hpSrc[0]) * 0.42) * sc * (isHeavyQuadOrMulti ? 0.52 : 0.68);
      fx += hpSrc[0] * sc * 0.52;
      fy = Math.max(fy, fc.pos[1] + lift);
      fz += (Math.abs(hpSrc[0]) * 0.32 - hpSrc[2] * 0.36) * sc;
    }

    const L = fc.legLength;
    const minL = L * 0.58;
    const maxL = planted ? L : L * 0.99;
    let vx = fx - liveHip[0];
    let vy = fy - liveHip[1];
    let vz = fz - liveHip[2];
    const dist = Math.hypot(vx, vy, vz);
    let effDist = dist;
    if (dist > maxL && dist > 1e-6) {
      const k = maxL / dist;
      vx *= k;
      vy *= k;
      vz *= k;
      effDist = maxL;
    } else if (dist < minL && dist > 1e-6) {
      const k = minL / dist;
      vx *= k;
      vy *= k;
      vz *= k;
      effDist = minL;
    }
    fx = liveHip[0] + vx;
    fy = liveHip[1] + vy;
    fz = liveHip[2] + vz;
    if (fy < 0.0) {
      fy = 0.0;
      const dyFloor = fy - liveHip[1];
      const horizTarget = Math.sqrt(Math.max(0, minL * minL - dyFloor * dyFloor));
      const curH = Math.hypot(fx - liveHip[0], fz - liveHip[2]);
      if (curH < horizTarget && curH > 1e-5) {
        const hk = horizTarget / curH;
        fx = liveHip[0] + (fx - liveHip[0]) * hk;
        fz = liveHip[2] + (fz - liveHip[2]) * hk;
      }
      const d2 = Math.hypot(fx - liveHip[0], fy - liveHip[1], fz - liveHip[2]);
      if (d2 > maxL && d2 > 1e-5) {
        const k2 = maxL / d2;
        fx = liveHip[0] + (fx - liveHip[0]) * k2;
        fy = Math.max(0, liveHip[1] + (fy - liveHip[1]) * k2);
        fz = liveHip[2] + (fz - liveHip[2]) * k2;
      }
      effDist = Math.hypot(fx - liveHip[0], fy - liveHip[1], fz - liveHip[2]);
    }

    const finalDist = Math.hypot(fx - liveHip[0], fy - liveHip[1], fz - liveHip[2]);
    const strain = Math.abs(finalDist - L) / Math.max(0.15, L);
    if (strain > maxLegStrain) maxLegStrain = strain;
    if (fy < minFootY) minFootY = fy;

    const qLimbAlign = qFromTo(
      fc.pos[0] - fc.hipPos[0],
      fc.pos[1] - fc.hipPos[1],
      fc.pos[2] - fc.hipPos[2],
      fx - liveHip[0],
      fy - liveHip[1],
      fz - liveHip[2],
      [0, 0, 0, 1],
    );

    const comp = clamp(1 - effDist / L, 0, 0.42);
    const bowAmt = Math.sqrt(Math.max(0, comp * (2 - comp))) * L * (planted ? 0.2 : 0.42);
    const bowX = fc.isSplayed ? fc.side * bowAmt * 0.25 : 0;
    const bowY = fc.isSplayed ? bowAmt * 0.85 : 0;
    const bowZ = fc.isSplayed ? 0 : bowAmt * (fc.isFrontPair ? -0.72 : 0.72);

    for (const sh of fc.shaftBones) {
      const bp = rig.pivots[sh.bone]!;
      const bowW = Math.sin(sh.u * Math.PI);
      qRotateVec(qLimbAlign, bp[0] - fc.hipPos[0], bp[1] - fc.hipPos[1], bp[2] - fc.hipPos[2], relVec);
      const scaleAlong = finalDist / Math.max(1e-5, L);
      const lx = liveHip[0] + relVec[0] * scaleAlong + bowX * bowW;
      const ly = Math.max(0.01, liveHip[1] + relVec[1] * scaleAlong + bowY * bowW);
      const lz = liveHip[2] + relVec[2] * scaleAlong + bowZ * bowW;
      writeBoneRigidFromBind(sh.bone, bp, qLimbAlign, [lx, ly, lz], outPaletteF32, basePalette);
    }

    const footLift = Math.max(0, fy - fc.pos[1]);
    const footQ: Quat4Tuple =
      footLift < 0.04
        ? _ID_QUAT
        : qSlerp(_ID_QUAT, qLimbAlign, clamp(footLift / (L * 0.35), 0, 0.7), [0, 0, 0, 1]);
    for (const fb of fc.bones) {
      const bp = rig.pivots[fb]!;
      qRotateVec(footQ, bp[0] - fc.pos[0], bp[1] - fc.pos[1], bp[2] - fc.pos[2], relVec);
      writeBoneRigidFromBind(
        fb,
        bp,
        footQ,
        [fx + relVec[0], Math.max(0, fy + relVec[1]), fz + relVec[2]],
        outPaletteF32,
        basePalette,
      );
    }
  }

  if (rig.neutralMounts.length > 0) {
    driveNeutralMountFollowers(rig.neutralMounts, outPaletteF32);
  }
  return {
    maxLegStrain: +maxLegStrain.toFixed(4),
    minFootY: Number.isFinite(minFootY) ? +minFootY.toFixed(4) : null,
    mouthOpen: +mouthOpen.toFixed(3),
    wingVal: +wingVal.toFixed(3),
  };
}
