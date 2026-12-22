import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  ImplicitMesher,
  toGeometry,
  massProperties,
  smoothClosedVolume,
  generateLODs,
} from '../src/index.ts';
const kernel = await ImplicitMesher.create(),
  grid = (n) => ({ size: [n, n, n], min: [-1.4, -1.4, -1.4], max: [1.4, 1.4, 1.4] }),
  sphere = (x, y, z) => Math.hypot(x, y, z) - 1;
const almost = (a, b, t) => assert.ok(Math.abs(a - b) < t, a + ' vs ' + b);
test('native module has no host imports and produces a convergent consistently wound sphere', async () => {
  const m = await WebAssembly.compile(await readFile(new URL('../native/implicit.wasm', import.meta.url)));
  assert.deepEqual(WebAssembly.Module.imports(m), []);
  assert.ok(WebAssembly.Module.exports(m).some((e) => e.name === 'polygonize' && e.kind === 'function'));
  const err = [13, 25].map((n) => {
    const s = massProperties(toGeometry(kernel.meshSdf(grid(n), sphere)));
    assert.ok(s.closed && s.signedVolume > 0);
    return Math.abs(s.volume - (4 * Math.PI) / 3);
  });
  assert.ok(err[1] < err[0] * 0.34);
});
test('WASM metaballs agree with independently sampled compact support field; previous results survive reuse', () => {
  const g = grid(18),
    balls = [
      { center: [-0.3, 0, 0], radius: 0.9 },
      { center: [0.35, 0, 0], radius: 0.8, strength: 0.7 },
    ],
    threshold = 0.22;
  const first = kernel.meshMetaballs(g, balls, threshold),
    snapshot = first.positions.slice();
  const second = kernel.meshSdf(
    g,
    (x, y, z) =>
      threshold -
      balls.reduce(
        (a, b) =>
          a +
          (b.strength ?? 1) * Math.max(0, 1 - ((x - b.center[0]) ** 2 + y * y + z * z) / b.radius ** 2) ** 3,
        0,
      ),
  );
  assert.deepEqual(first.indices, second.indices);
  assert.deepEqual(first.positions, snapshot);
  for (let i = 0; i < first.positions.length; i++) almost(first.positions[i], second.positions[i], 8e-6);
  assert.equal(kernel.meshSdf(g, () => 1).indices.length, 0);
});
test('cube moments include inertia about a translated centre and respect orientation', () => {
  const xyz = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1];
  const indices = Uint32Array.from([
    0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6,
    5,
  ]);
  const g = toGeometry({ positions: Float32Array.from(xyz), indices });
  g.translate(120, -18, 3);
  const m = massProperties(g, 3);
  almost(m.mass, 3, 1e-12);
  almost(m.area, 6, 1e-12);
  almost(m.centroid.x, 120.5, 1e-10);
  m.inertia.forEach((v, i) => almost(v, i % 4 === 0 ? 0.5 : 0, 1e-11));
  const reversed = g.clone();
  reversed.index.array.reverse();
  almost(massProperties(reversed).signedVolume, -1, 1e-12);
});
test('closed-volume smoothing preserves volume/centroid and QEM LOD retains torus topology', () => {
  const g = toGeometry(kernel.meshSdf(grid(20), (x, y, z) => Math.hypot(Math.hypot(x, z) - 0.75, y) - 0.3));
  const m = massProperties(g),
    sm = smoothClosedVolume(g, 3),
    after = massProperties(sm);
  almost(m.volume / after.volume, 1, 2e-6);
  almost(m.centroid.distanceTo(after.centroid), 0, 2e-6);
  const levels = generateLODs(sm, [0.55, 0.28]);
  for (const l of levels) {
    const props = massProperties(l.geometry);
    assert.ok(props.closed);
    almost(props.volume / m.volume, 1, 0.045);
    const F = l.simplifiedTriangles,
      V = l.geometry.attributes.position.count;
    assert.equal(V - (3 * F) / 2 + F, 0);
  }
  assert.ok(levels[1].simplifiedTriangles < levels[0].simplifiedTriangles);
});
test('empty, open and nonfinite inputs have explicit outcomes', () => {
  assert.throws(() => kernel.meshSdf(grid(760), () => 1), /triangle counter/);
  assert.throws(() => kernel.meshSdf(grid(3), () => NaN));
  assert.throws(() => kernel.meshSamples(grid(4), new Float32Array(3)));
  const open = toGeometry({
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    indices: new Uint32Array([0, 1, 2]),
  });
  assert.throws(() => massProperties(open), /closed/);
});
