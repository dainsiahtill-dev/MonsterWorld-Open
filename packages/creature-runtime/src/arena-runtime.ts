import * as T from 'three';
import { World, defineComponent } from '../../engine-ecs/src/World';
import type { Mode } from './actors';

export interface ArenaLocomotionState {
  x: number;
  z: number;
  heading: number;
  speed: number;
  maxWalkSpeed: number;
  maxRunSpeed: number;
  turnRate: number;
  arenaRadius: number;
  targetX?: number;
  targetZ?: number;
  aiWander: boolean;
  wanderWait: number;
  inputForward: number;
  inputRight: number;
  sprint: boolean;
  activeAction: Mode;
  overrideAction?: Mode;
  overrideRemaining: number;
  whistlePulse: number;
  whistleX: number;
  whistleZ: number;
  arrivedCount: number;
}

const arenaComp = defineComponent<ArenaLocomotionState>('arenaLocomotion');

function wrapAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * ECS-driven Living Test-Drive Arena controller shared by Atlas and DIY modes:
 * - Click-to-walk target navigation with smooth steering, auto-run/walk transition, exact arrival
 * - Camera-relative WASD/Arrow + Shift sprint free roaming
 * - Autonomous AI wander mode with periodic idle poses
 * - Whistle sonic-ring call & creature response
 */
export class TestDriveArenaRuntime {
  readonly world = new World();
  private readonly entity: number;
  private rng = 0x51a7c3;

  constructor(options?: { arenaRadius?: number; maxWalkSpeed?: number; maxRunSpeed?: number }) {
    this.entity = this.world.spawn();
    this.world.addComponent(this.entity, arenaComp, {
      x: 0,
      z: 0,
      heading: 0,
      speed: 0,
      maxWalkSpeed: options?.maxWalkSpeed ?? 1.85,
      maxRunSpeed: options?.maxRunSpeed ?? 3.6,
      turnRate: 4.8,
      arenaRadius: options?.arenaRadius ?? 11.5,
      aiWander: false,
      wanderWait: 1.5,
      inputForward: 0,
      inputRight: 0,
      sprint: false,
      activeAction: 'rest',
      overrideRemaining: 0,
      whistlePulse: 0,
      whistleX: 0,
      whistleZ: 0,
      arrivedCount: 0,
    });
  }

  get state(): ArenaLocomotionState {
    return this.world.getComponent(this.entity, arenaComp)!;
  }

  private rand(): number {
    this.rng = (this.rng * 1664525 + 1013904223) >>> 0;
    return this.rng / 0xffffffff;
  }

  reset(): void {
    const s = this.state;
    s.x = 0;
    s.z = 0;
    s.heading = 0;
    s.speed = 0;
    s.targetX = undefined;
    s.targetZ = undefined;
    s.aiWander = false;
    s.inputForward = 0;
    s.inputRight = 0;
    s.sprint = false;
    s.activeAction = 'rest';
    s.overrideAction = undefined;
    s.overrideRemaining = 0;
    s.whistlePulse = 0;
  }

  setWalkTarget(x: number, z: number): { x: number; z: number } {
    const s = this.state;
    const dist = Math.hypot(x, z);
    const cap = s.arenaRadius - 0.6;
    const scale = dist > cap ? cap / dist : 1;
    s.targetX = x * scale;
    s.targetZ = z * scale;
    s.overrideAction = undefined;
    s.overrideRemaining = 0;
    return { x: s.targetX, z: s.targetZ };
  }

  clearTarget(): void {
    this.state.targetX = undefined;
    this.state.targetZ = undefined;
  }

  setManualInput(forward: number, right: number, sprint: boolean): void {
    const s = this.state;
    s.inputForward = forward;
    s.inputRight = right;
    s.sprint = sprint;
    if (Math.abs(forward) > 0.01 || Math.abs(right) > 0.01) {
      s.targetX = undefined;
      s.targetZ = undefined;
      s.overrideAction = undefined;
      s.overrideRemaining = 0;
    }
  }

  setWander(enabled: boolean): void {
    const s = this.state;
    s.aiWander = enabled;
    if (!enabled) {
      s.targetX = undefined;
      s.targetZ = undefined;
    } else {
      s.wanderWait = 0.2;
    }
  }

  triggerAction(mode: Mode, durationSec = 2.0): void {
    const s = this.state;
    s.overrideAction = mode;
    s.overrideRemaining = durationSec;
    s.targetX = undefined;
    s.targetZ = undefined;
    s.speed = 0;
  }

  triggerWhistle(callX?: number, callZ?: number): void {
    const s = this.state;
    s.whistlePulse = 1.0;
    s.whistleX = callX ?? s.x;
    s.whistleZ = callZ ?? s.z;
    if (callX !== undefined && callZ !== undefined) {
      const dx = callX - s.x;
      const dz = callZ - s.z;
      if (Math.hypot(dx, dz) > 0.4) s.heading = Math.atan2(dx, dz);
    }
    this.triggerAction('happy', 1.6);
  }

  /**
   * Step simulation by `dt` seconds using optional camera yaw for WASD basis.
   * Returns current locomotion mode, world coordinates, heading, and whistle pulse [0..1].
   */
  step(dt: number, cameraYaw = 0): {
    x: number;
    z: number;
    heading: number;
    speed: number;
    mode: Mode;
    hasTarget: boolean;
    targetX: number;
    targetZ: number;
    arrived: boolean;
    whistlePulse: number;
  } {
    const s = this.state;
    const safeDt = Math.min(0.1, Math.max(0, dt));
    let arrived = false;

    if (s.whistlePulse > 0) {
      s.whistlePulse = Math.max(0, s.whistlePulse - safeDt * 1.15);
    }

    if (s.overrideRemaining > 0 && s.overrideAction) {
      s.overrideRemaining = Math.max(0, s.overrideRemaining - safeDt);
      s.speed *= Math.max(0, 1 - safeDt * 8);
      s.activeAction = s.overrideAction;
      if (s.overrideRemaining === 0) s.overrideAction = undefined;
      return {
        x: s.x,
        z: s.z,
        heading: s.heading,
        speed: s.speed,
        mode: s.activeAction,
        hasTarget: false,
        targetX: s.x,
        targetZ: s.z,
        arrived: false,
        whistlePulse: s.whistlePulse,
      };
    }

    // Manual WASD / Arrow drive
    const manualMag = Math.hypot(s.inputForward, s.inputRight);
    if (manualMag > 0.05) {
      const fwdX = -Math.sin(cameraYaw),
        fwdZ = -Math.cos(cameraYaw);
      const rightX = Math.cos(cameraYaw),
        rightZ = -Math.sin(cameraYaw);
      const dirX = fwdX * s.inputForward + rightX * s.inputRight;
      const dirZ = fwdZ * s.inputForward + rightZ * s.inputRight;
      const desiredYaw = Math.atan2(dirX, dirZ);
      const diff = wrapAngle(desiredYaw - s.heading);
      s.heading = wrapAngle(s.heading + T.MathUtils.clamp(diff, -s.turnRate * safeDt, s.turnRate * safeDt));

      const targetSpeed = s.sprint ? s.maxRunSpeed : s.maxWalkSpeed;
      s.speed += (targetSpeed - s.speed) * Math.min(1, safeDt * 6);
      s.x += Math.sin(s.heading) * s.speed * safeDt;
      s.z += Math.cos(s.heading) * s.speed * safeDt;
      s.activeAction = s.speed > s.maxWalkSpeed * 1.25 ? 'run' : 'walk';
    } else if (s.targetX !== undefined && s.targetZ !== undefined) {
      // Click-to-walk / AI waypoint navigation
      const dx = s.targetX - s.x;
      const dz = s.targetZ - s.z;
      const dist = Math.hypot(dx, dz);
      if (dist <= 0.16) {
        s.x = s.targetX;
        s.z = s.targetZ;
        s.targetX = undefined;
        s.targetZ = undefined;
        s.speed = 0;
        s.activeAction = 'rest';
        s.arrivedCount++;
        arrived = true;
        if (s.aiWander) s.wanderWait = 1.2 + this.rand() * 2.4;
      } else {
        const desiredYaw = Math.atan2(dx, dz);
        const diff = wrapAngle(desiredYaw - s.heading);
        s.heading = wrapAngle(
          s.heading + T.MathUtils.clamp(diff, -s.turnRate * safeDt, s.turnRate * safeDt),
        );
        const alignFactor = Math.max(0.25, Math.cos(Math.min(Math.PI * 0.5, Math.abs(diff))));
        const wantRun = s.sprint || dist > 4.2;
        const desiredSpeed = Math.min(wantRun ? s.maxRunSpeed : s.maxWalkSpeed, dist * 3.2) * alignFactor;
        s.speed += (desiredSpeed - s.speed) * Math.min(1, safeDt * 7);
        const stepLen = Math.min(dist, s.speed * safeDt);
        s.x += Math.sin(s.heading) * stepLen;
        s.z += Math.cos(s.heading) * stepLen;
        s.activeAction = s.speed > s.maxWalkSpeed * 1.25 ? 'run' : 'walk';
      }
    } else {
      // Idle or AI wander countdown
      s.speed *= Math.max(0, 1 - safeDt * 8);
      if (s.speed < 0.02) s.speed = 0;
      s.activeAction = s.speed > 0.15 ? 'walk' : 'rest';
      if (s.aiWander) {
        s.wanderWait -= safeDt;
        if (s.wanderWait <= 0) {
          const angle = this.rand() * Math.PI * 2;
          const r = 1.8 + this.rand() * Math.min(6.8, s.arenaRadius * 0.65);
          this.setWalkTarget(Math.cos(angle) * r, Math.sin(angle) * r);
        }
      }
    }

    // Keep creature neatly inside the meadow boundary
    const radial = Math.hypot(s.x, s.z);
    if (radial > s.arenaRadius) {
      const k = s.arenaRadius / radial;
      s.x *= k;
      s.z *= k;
    }

    return {
      x: s.x,
      z: s.z,
      heading: s.heading,
      speed: s.speed,
      mode: s.activeAction,
      hasTarget: s.targetX !== undefined && s.targetZ !== undefined,
      targetX: s.targetX ?? s.x,
      targetZ: s.targetZ ?? s.z,
      arrived,
      whistlePulse: s.whistlePulse,
    };
  }

  dispose(): void {
    this.world.clear();
  }
}
