import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3, Quaternion, MeshStandardMaterial } from 'three';
import {
  DualQuaternion,
  skinVerticesDualQuaternion,
  solveTwoBoneIK,
  solveFABRIK,
  sampleGaitCycle,
  SecondOrderScalar,
  CentripetalSpline,
  enableDualQuaternionSkinning,
} from '../src/index.ts';
const y = new Vector3(0, 1, 0),
  origin = new Vector3(),
  near = (a, b, t = 1e-6) => assert.ok(Math.abs(a - b) <= t, a + ' vs ' + b);
test('equal weights preserve a half-turn ring; zero-weight unused indices do not participate', () => {
  const a = DualQuaternion.identity(),
    b = DualQuaternion.fromRotationTranslation(new Quaternion().setFromAxisAngle(y, Math.PI), origin);
  const p = new Float32Array([0.7, 0, 0, 0.7, 0, 0, 0, 1, 4]),
    out = new Float32Array(9),
    norm = new Float32Array(9);
  skinVerticesDualQuaternion(
    p,
    p,
    new Uint16Array([8, 0, 1, 0, 0, 1, 0, 0, 99, 99, 99, 99]),
    new Float32Array([0, 0.5, 0.5, 0, 0.5, 0.5, 0, 0, 0, 0, 0, 0]),
    [a, b],
    out,
    norm,
  );
  near(Math.hypot(...out.subarray(0, 3)), 0.7);
  assert.deepEqual(out.subarray(0, 3), out.subarray(3, 6));
  assert.deepEqual(out.subarray(6), p.subarray(6));
  assert.deepEqual(out, norm);
});
test('ScLERP reproduces rigid endpoints, translation and constant screw increments', () => {
  const a = DualQuaternion.fromRotationTranslation(
    new Quaternion().setFromAxisAngle(y, 0.32),
    new Vector3(2, 1, 0),
  );
  const step = DualQuaternion.fromRotationTranslation(
      new Quaternion().setFromAxisAngle(y, 1.7),
      new Vector3(0.7, 1, 2),
    ),
    b = a.multiply(step);
  const p = new Vector3(0.2, -0.5, 0.6);
  near(DualQuaternion.sclerp(a, b, 1).transformPoint(p).distanceTo(b.transformPoint(p)), 0);
  const half = DualQuaternion.sclerp(DualQuaternion.identity(), step, 0.5);
  near(half.multiply(half).transformPoint(p).distanceTo(step.transformPoint(p)), 0);
  const moved = DualQuaternion.sclerp(
    DualQuaternion.identity(),
    DualQuaternion.fromRotationTranslation(new Quaternion(), new Vector3(2, 0, 0)),
    0.3,
  );
  near(moved.getTranslation().x, 0.6);
});
test('analytic IK preserves lengths, reach limits, and the pole side', () => {
  for (const z of [0.4, 1, 2, 9]) {
    const a = solveTwoBoneIK(origin, new Vector3(0, 0, z), new Vector3(1, 0, 0), 1.2, 0.9);
    near(a.mid.distanceTo(a.root), 1.2);
    near(a.end.distanceTo(a.mid), 0.9);
    assert.ok(a.mid.x >= 0);
    assert.equal(a.reachable, z < 3);
  }
});
test('FABRIK enforces a cone for an initially folded antiparallel joint at its target', () => {
  const chain = [origin, new Vector3(1, 0, 0), new Vector3(0.2, 0, 0)];
  const r = solveFABRIK(chain, chain[2], { maxConeAngles: [Math.PI, 0.48], maxIterations: 20 });
  const a = r.positions[1].clone().sub(r.positions[0]),
    b = r.positions[2].clone().sub(r.positions[1]);
  near(a.length(), 1);
  near(b.length(), 0.8);
  assert.ok(a.angleTo(b) <= 0.48001);
});
test('second-order response settles after irregular timesteps and Bishop frames stay orthonormal', () => {
  const spring = new SecondOrderScalar(2, 0.8, 0);
  for (let i = 0; i < 300; i++) spring.update(i % 19 === 0 ? 0.09 : 0.016, 1);
  near(spring.value, 1, 1e-4);
  const frames = new CentripetalSpline([
    origin,
    new Vector3(1, 0.1, 0),
    new Vector3(2, 0.7, 0.4),
    new Vector3(2.6, 1, 1),
  ]).computeBishopFrames(24);
  for (const f of frames) {
    near(f.tangent.dot(f.normal), 0);
    near(f.normal.dot(f.binormal), 0);
    near(f.normal.length(), 1);
  }
  for (let i = 1; i < frames.length; i++) assert.ok(frames[i].normal.dot(frames[i - 1].normal) > 0.8);
});
test('material integration is idempotent and composes an existing shader hook', () => {
  const m = new MeshStandardMaterial();
  let called = 0;
  m.onBeforeCompile = () => called++;
  enableDualQuaternionSkinning(m);
  const key = m.customProgramCacheKey();
  enableDualQuaternionSkinning(m);
  const shader = {
    vertexShader: '#include <skinning_pars_vertex>\n#include <skinbase_vertex>\n#include <skinning_vertex>',
  };
  m.onBeforeCompile(shader, {});
  assert.equal(called, 1);
  assert.equal(key, m.customProgramCacheKey());
  assert.match(shader.vertexShader, /mwTranslation/);
});
test('gait timing matches stance velocity at liftoff and touchdown and repeats for negative cycles', () => {
  const at = (t) => sampleGaitCycle(t, 0.8, 0.25, 0.6),
    eps = 1e-5;
  near(at(0.3).lift, 0);
  near(at(0.8).lift, 0.25);
  near(at(-0.2).forward, at(0.8).forward);
  for (const t of [0, 0.6]) {
    near((at(t + eps).forward - at(t - eps).forward) / (2 * eps), -0.8 / 0.6, 0.001);
    near(at(t).lift, 0);
  }
});
