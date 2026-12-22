import { Vector3 } from 'three';
import { SecondOrderScalar, SpringTransition } from './SecondOrderDynamicsCore.ts';

export { SecondOrderScalar };

/**
 * Zero-allocation Three.js `Vector3` Second-Order Spring-Damper Dynamics.
 * Delegates closed-form analytical transition math to `SpringTransition` in `SecondOrderDynamicsCore`.
 */
export class SecondOrderVector3 {
  readonly value = new Vector3();
  readonly velocity = new Vector3();
  private readonly xp = new Vector3();
  private readonly transition = new SpringTransition();

  constructor(f: number, zeta: number, r: number, initial = new Vector3()) {
    this.reset(initial);
    this.configure(f, zeta, r);
  }

  configure(f: number, zeta: number, r: number): void {
    this.transition.configure(f, zeta, r);
  }

  reset(initial: Vector3): void {
    this.value.copy(initial);
    this.xp.copy(initial);
    this.velocity.set(0, 0, 0);
  }

  update(dt: number, target: Vector3, out = this.value): Vector3 {
    if (dt <= 0) return out === this.value ? this.value : out.copy(this.value);
    const t = this.transition;
    t.advance(dt);
    for (let k = 0; k < 3; k++) {
      const x = target.getComponent(k);
      const last = this.xp.getComponent(k);
      const y = this.value.getComponent(k);
      const v = this.velocity.getComponent(k);
      const d = x - last;
      const slope = d / dt;
      this.value.setComponent(k, t.position(y, v, last, d, slope));
      this.velocity.setComponent(k, t.derivative(y, v, last, slope, slope));
      this.xp.setComponent(k, x);
    }
    return out === this.value ? this.value : out.copy(this.value);
  }
}
