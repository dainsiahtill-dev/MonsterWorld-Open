// UTF-8. Engine-Agnostic Closed-Form Analytical Second-Order Spring-Damper Dynamics.
// Zero external dependencies (no Three.js, no Cocos, no DOM).

import { type Vec3Like, v3, v3Copy, v3Set } from './DualQuaternionCore.ts';

/**
 * Exact closed-form state transition of `y'' + 2ζωy' + ω²y = ω²x + rζωx'`
 * for a linearly interpolated input over arbitrary `dt` (frame-rate independent, zero Euler drift).
 */
export class SpringTransition {
  omega = 1;
  damping = 1;
  response = 0;
  step = 0;
  ramp = 0;
  drift = 0;
  restoring = 0;
  velocity = 1;
  feedPosition = 0;
  feedVelocity = 0;

  configure(f: number, zeta: number, r: number): void {
    if (![f, zeta, r].every(Number.isFinite) || zeta < 0) {
      throw new RangeError('Invalid spring parameters');
    }
    this.omega = 2 * Math.PI * Math.max(0.001, f);
    this.damping = zeta;
    this.response = r;
  }

  advance(dt: number): void {
    if (!Number.isFinite(dt)) throw new RangeError('Invalid spring timestep');
    const omega = this.omega;
    const z = this.damping;
    const x = omega * dt;
    let b: number;
    let step: number;
    let ramp: number;
    if (x * (1 + z) < 0.05) {
      let previous = 0;
      let current = (x * x) / 2;
      step = current;
      b = x;
      ramp = current / 3;
      for (let n = 3; n <= 12; n++) {
        const next = (-2 * z * x * (n - 1) * current - x * x * previous) / (n * (n - 1));
        previous = current;
        current = next;
        step += next;
        b += (n * next) / x;
        ramp += next / (n + 1);
      }
    } else {
      let a: number;
      if (z < 1) {
        const v = Math.sqrt((1 - z) * (1 + z));
        const decay = Math.exp(-z * x);
        b = (decay * Math.sin(x * v)) / v;
        a = decay * Math.cos(x * v) + z * b;
      } else if (z === 1) {
        const decay = Math.exp(-x);
        b = x * decay;
        a = decay + b;
      } else {
        const fast = -z - Math.sqrt(z - 1) * Math.sqrt(z + 1);
        const slow = 1 / fast;
        const h = Math.exp(slow * x);
        b = (-h * Math.expm1((fast - slow) * x)) / (slow - fast);
        a = h - slow * b;
      }
      step = 1 - a;
      ramp = 1 - (b + 2 * z * step) / x;
    }
    this.step = step;
    this.ramp = ramp;
    this.drift = b / omega;
    this.restoring = omega * b;
    this.velocity = 1 - step - 2 * z * b;
    this.feedPosition = (step * this.response * z) / omega;
    this.feedVelocity = b * this.response * z;
  }

  position(y: number, v: number, last: number, delta: number, feed: number): number {
    return y + this.step * (last - y) + this.drift * v + this.ramp * delta + this.feedPosition * feed;
  }

  derivative(y: number, v: number, last: number, slope: number, feed: number): number {
    return this.restoring * (last - y) + this.velocity * v + this.step * slope + this.feedVelocity * feed;
  }
}

/**
 * Second-Order Spring-Damper Dynamics (f, ζ, r parameterization) for procedural animation,
 * camera damping, and organic secondary motion (ears, antennae, tails, feathers).
 */
export class SecondOrderScalar {
  private xp: number;
  private y: number;
  private yd = 0;
  private readonly transition = new SpringTransition();

  constructor(f: number, zeta: number, r: number, initialValue = 0) {
    this.xp = this.y = initialValue;
    this.configure(f, zeta, r);
  }

  configure(f: number, zeta: number, r: number): void {
    this.transition.configure(f, zeta, r);
  }

  reset(value: number): void {
    this.xp = this.y = value;
    this.yd = 0;
  }

  get value(): number {
    return this.y;
  }

  get velocity(): number {
    return this.yd;
  }

  update(dt: number, target: number, targetVelocity?: number): number {
    if (dt <= 0) return this.y;
    const t = this.transition;
    t.advance(dt);
    const delta = target - this.xp;
    const slope = delta / dt;
    const feed = targetVelocity ?? slope;
    const next = t.position(this.y, this.yd, this.xp, delta, feed);
    this.yd = t.derivative(this.y, this.yd, this.xp, slope, feed);
    this.y = next;
    this.xp = target;
    return next;
  }
}

/**
 * Zero-allocation engine-agnostic 3D Second-Order Spring-Damper Dynamics (`Vec3Like`).
 */
export class SecondOrderVec3 {
  public readonly value = v3();
  public readonly velocity = v3();
  private readonly xp = v3();
  private readonly tr = new SpringTransition();

  constructor(f: number, zeta: number, r: number, initial?: Readonly<Vec3Like>) {
    if (initial) this.reset(initial);
    this.tr.configure(f, zeta, r);
  }

  public configure(f: number, zeta: number, r: number): void {
    this.tr.configure(f, zeta, r);
  }

  public reset(initial: Readonly<Vec3Like>): void {
    v3Copy(this.value, initial);
    v3Copy(this.xp, initial);
    v3Set(this.velocity, 0, 0, 0);
  }

  public update<T extends Vec3Like = Vec3Like>(
    dt: number,
    target: Readonly<Vec3Like>,
    out: T = this.value as T,
  ): T {
    if (dt <= 0) {
      if (out !== (this.value as unknown as T)) v3Copy(out, this.value);
      return out;
    }
    const t = this.tr;
    t.advance(dt);

    const dx = target.x - this.xp.x, sx = dx / dt;
    const nx = t.position(this.value.x, this.velocity.x, this.xp.x, dx, sx);
    this.velocity.x = t.derivative(this.value.x, this.velocity.x, this.xp.x, sx, sx);
    this.value.x = nx;
    this.xp.x = target.x;

    const dy = target.y - this.xp.y, sy = dy / dt;
    const ny = t.position(this.value.y, this.velocity.y, this.xp.y, dy, sy);
    this.velocity.y = t.derivative(this.value.y, this.velocity.y, this.xp.y, sy, sy);
    this.value.y = ny;
    this.xp.y = target.y;

    const dz = target.z - this.xp.z, sz = dz / dt;
    const nz = t.position(this.value.z, this.velocity.z, this.xp.z, dz, sz);
    this.velocity.z = t.derivative(this.value.z, this.velocity.z, this.xp.z, sz, sz);
    this.value.z = nz;
    this.xp.z = target.z;

    if (out !== (this.value as unknown as T)) v3Copy(out, this.value);
    return out;
  }
}
