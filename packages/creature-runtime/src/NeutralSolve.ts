// Neutral motion math and rig exports.
export {
  driveNeutralMountFollowers,
  packRigidToDqs,
  qConj,
  qFromAxisAngle,
  qFromTo,
  qMul,
  qRotateVec,
  qScaleAngle,
  qSlerp,
  writeBoneRigidFromBind,
  type NeutralMountFollowerLink,
  type Quat4Tuple,
  type Vec3Tuple,
} from './NeutralQuatMath';

export {
  analyzeCreatureRig,
  type AnalyzedCreatureRig,
  type AnalyzedFootCluster,
  type AnalyzedShaftBone,
  type AnalyzedTailNode,
  type AnalyzedTorsoAccessory,
  type AnalyzedWingNode,
  type NeutralRigInputHeader,
} from './NeutralRigAnalyzer';

export {
  applyNeutralActionToDqsPalette,
  sampleNeutralActionFrame,
  type NeutralActionSampleSource,
  type NeutralSolveOptions,
  type NeutralSolveStats,
} from './NeutralPoseSolver';
