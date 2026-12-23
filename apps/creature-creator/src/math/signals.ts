import * as T from 'three';
import { posed } from '../../../../packages/creature-runtime/src/skin';
import type { Mode } from '../../../../packages/creature-runtime/src/actors';
import { solveTwoBoneIK } from '../../../../packages/engine-math/src/IKSolvers';
import { type Specimen, family } from './specimens';
import type { Exhibit } from './stage';
import { fract, angle } from './analysis';
import { V } from './drawing';

const gaitCache = new WeakMap<Specimen, Map<Mode, T.Vector3[][]>>();
export function trace(s: Specimen, m: Mode) {
  const cache = gaitCache.get(s) ?? new Map<Mode, T.Vector3[][]>();
  gaitCache.set(s, cache);
  if (!cache.has(m)) {
    const paths = s.feet.map(() => [] as T.Vector3[]);
    const dur = s.duration(m);
    // Sample the real controller including its floor correction. Use full,
    // normalized clip time so scrubbing does not depend on rendering speed.
    for (let j = 0; j <= 64; j++) {
      s.play(m, (dur * j) / 64);
      s.feet.forEach((f, i) => paths[i].push(s.joints[f.end].clone()));
    }
    cache.set(m, paths);
  }
  return cache.get(m)!;
}
export function gait(s: Specimen, m: Mode, yaw: number, t: number) {
  const legs = family(s, Math.sin(yaw) > 0 ? 1 : -1);
  const radii = legs.map((l) => l.offset);
  const clock = s.clock(m === 'run', radii);
  const loop = m === 'walk' || m === 'run';
  const shifted = loop && legs.length > 1 && (s.field || legs.some((l) => l.source !== l.end));
  const current = t / s.duration(m);
  const traces = gaitCache.get(s)?.get(m);
  return {
    legs,
    clock,
    shifted,
    phase: fract(current * (loop ? clock.turns : 1)),
    clip: fract(current),
    paths: legs.map((f) => traces?.[s.feet.indexOf(f)] ?? []),
  };
}
export function triangle(a: Exhibit, yaw: number) {
  const { s } = a;
  const side = Math.sin(yaw) > 0 ? 1 : -1;
  const f =
    s.feet.find((t) => t.side === side && t.chain.length > 2) ?? s.feet.find((t) => t.chain.length > 2);
  if (!f) return;
  const [i, j, k] = f.chain;
  const [hip, pole, ankle] = [i, j, k].map((b) => s.joints[b]);
  const l = hip.distanceTo(pole),
    r = pole.distanceTo(ankle),
    d = hip.distanceTo(ankle);
  const theta = angle(l, r, d);
  if (theta == null || d < 1e-6) return;
  const knee = solveTwoBoneIK(hip, ankle, pole, l, r).mid;
  return { hip, knee, ankle, l, r, d, degrees: (theta * 180) / Math.PI };
}

// Extract a subset of the real triangular hair cards. Each segment uses
// the actual base and tip skin influences, including their DQS transform.
const fibers = new WeakMap<Specimen, { g: T.BufferGeometry; points: Float32Array }>();
export function groom(s: Specimen) {
  const mesh = s.fur?.mesh;
  if (!mesh || !s.fur?.count) return;
  let sample = fibers.get(s);
  if (!sample) {
    const g = new T.BufferGeometry(),
      src = mesh.geometry;
    const step = Math.max(1, Math.ceil(s.fur.count / 1250));
    for (const k of ['position', 'normal', 'mwJoint', 'mwWeight']) {
      const attr = src.attributes[k],
        buffer = [];
      for (let i = 0; i < s.fur.count; i += step)
        for (let j = 0; j < 3; j++) {
          const n = (3 * i + j) * attr.itemSize;
          for (let q = 0; q < attr.itemSize; q++) buffer.push(attr.array[n + q]);
        }
      g.setAttribute(k, new T.Float32BufferAttribute(buffer, attr.itemSize));
    }
    sample = { g, points: new Float32Array(g.attributes.position.count * 3) };
    fibers.set(s, sample);
  }
  const data = posed(sample.g, s.skin.data, sample.points);
  return { data, matrix: mesh.matrixWorld };
}
export function lengths(t: ReturnType<typeof groom>) {
  if (!t) return [];
  const a = V(),
    b = V(),
    end = V();
  const distances = [];
  for (let i = 0; i < t.data.length; i += 9) {
    a.fromArray(t.data, i);
    b.fromArray(t.data, i + 3);
    end.fromArray(t.data, i + 6);
    distances.push(a.lerp(b, 0.5).distanceTo(end));
  }
  return distances;
}
