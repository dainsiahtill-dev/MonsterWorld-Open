// Motion ids, Y-up rig tags and context for the neutral solver.
import type { WingSocket } from './TrueDqsPacker';

/** Canonical 24 neutral creature behavior & reaction action identifiers. */
export type NeutralId =
  | 'bite'
  | 'strike'
  | 'charge'
  | 'headbutt'
  | 'spit'
  | 'roar'
  | 'roar_epic'
  | 'hover_flap'
  | 'flinch'
  | 'block'
  | 'stun'
  | 'scared'
  | 'death'
  | 'alert'
  | 'eat'
  | 'drink'
  | 'sleep'
  | 'dust_roll'
  | 'sneeze'
  | 'swim'
  | 'happy'
  | 'angry'
  | 'dance'
  | 'look_around';

export interface ProceduralFootBoneTag {
  readonly bone: number;
  readonly x: number;
  readonly z: number;
  readonly side: number;
  readonly chain?: readonly number[];
}

export interface ProceduralSecondaryBoneTag {
  readonly bone: number;
  readonly kind: 'tail' | 'wing' | 'ear';
  readonly stiffness: number;
  readonly damping: number;
}

export interface ProceduralRigTags {
  readonly spineBones: readonly number[];
  readonly headBones: readonly number[];
  readonly footBones: readonly ProceduralFootBoneTag[];
  readonly secondaryBones: readonly ProceduralSecondaryBoneTag[];
  readonly wingSockets?: readonly WingSocket[];
  readonly neutralMounts?: readonly {
    readonly bones: readonly number[];
    readonly host: readonly number[];
  }[];
}

export type CreatureLocomotionMode = 'ground' | 'aerial' | 'float_swim';

export type CreaturePostureState = 'normal' | 'guard' | 'stunned' | 'toppled' | 'dying' | 'fleeing';

export interface CreatureMotionContext {
  readonly altitudeM?: number;
  readonly locomotionMode?: CreatureLocomotionMode;
  readonly inCombat?: boolean;
  readonly postureState?: CreaturePostureState;
  readonly preferredEcoClip?: NeutralId | null;
  readonly combatIntentClip?: NeutralId | null;
}
