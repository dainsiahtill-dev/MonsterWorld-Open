import './strand-lod.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { PlaneGeometry, SphereGeometry, Vector3 } from 'three';
import {
  GroomVolume,
  traceStrand,
  sampleFollicles,
  follicleOpacity,
  strandGeometry,
  createFurMaterial,
  scarStyles,
  scarDistance,
  scarHeight,
  scarNormal,
  scarGLSL,
} from '../src/index.ts';
const opt = {
    min: new Vector3(-2, -2, -2),
    max: new Vector3(2, 2, 2),
    size: [25, 25, 25],
    sdf: (p) => p.z,
    comb: (p) => new Vector3(-p.y, p.x, 1),
    lift: 0,
  },
  field = new GroomVolume(opt);
test('trilinear distances reproduce a plane, and midpoint streamlines converge on circular flow', () => {
  const sample = field.sample(new Vector3(0.31, 0.47, 0.33));
  assert.ok(Math.abs(sample.distance - 0.33) < 1e-7);
  assert.ok(Math.abs(sample.direction.z) < 1e-9);
  const exact = new Vector3(Math.cos(1), Math.sin(1), 0);
  const errors = [2, 4, 8].map((s) =>
    traceStrand(field, new Vector3(1, 0, 0), 1, s)
      .at(-1)
      .distanceTo(exact),
  );
  assert.ok(errors[1] < errors[0] * 0.46 && errors[2] < errors[1] * 0.65, errors.join(','));
});
test('surface roots have a stable prefix, correct area weighting and smooth rank transitions', () => {
  const g = new PlaneGeometry(2, 2, 1, 1),
    a = sampleFollicles(g, 200, 3),
    b = sampleFollicles(g, 1200, 3);
  assert.deepEqual(a, b.slice(0, a.length));
  assert.ok(Math.abs(b.filter((r) => r.face === 1).length / 1200 - 0.5) < 0.005);
  assert.equal(follicleOpacity(10, 10), 0);
  assert.equal(follicleOpacity(10, 34), 1);
  assert.ok(follicleOpacity(10, 22) > 0.49 && follicleOpacity(10, 22) < 0.51);
});
test('ribbons have tapered tips, explicit tangent/rank data and two-lobe material uniforms', () => {
  const roots = sampleFollicles(new SphereGeometry(1, 12, 8), 20),
    g = strandGeometry(field, roots, 0.25, 0.018, 6);
  assert.equal(g.attributes.position.count, 20 * 14);
  const a = g.attributes.position;
  for (let i = 0; i < 20; i++) {
    const p = new Vector3().fromBufferAttribute(a, 14 * i + 12),
      q = new Vector3().fromBufferAttribute(a, 14 * i + 13);
    assert.deepEqual(p, q);
  }
  assert.equal(g.attributes.rank.getX(14), 1);
  assert.ok(createFurMaterial(19).fragmentShader.includes('lobe(t,n,halfDir,.30,17.)'));
});
test('all six signed patterns have distinct footprints, exterior support and normalized relief normals', () => {
  const signatures = new Set();
  for (const style of scarStyles) {
    let inside = 0,
      signature = 0;
    for (let i = -20; i <= 20; i++)
      for (let j = -20; j <= 20; j++) {
        const x = i / 20,
          y = j / 20,
          d = scarDistance(style, x, y);
        assert.ok(Number.isFinite(scarHeight(style, x, y)));
        if (d < 0) {
          inside++;
          signature += (i + 21) * 181 + (j + 21) * 811;
        }
      }
    assert.ok(inside > 10 && inside < 900);
    assert.ok(scarDistance(style, 2, 2) > 0.5);
    assert.ok(Math.abs(Math.hypot(...scarNormal(style, 0.22, 0.12)) - 1) < 1e-10);
    signatures.add(signature);
  }
  assert.equal(signatures.size, 6);
  assert.ok(scarGLSL.includes('mwScarDistance'));
});
