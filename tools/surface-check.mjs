import assert from 'node:assert/strict';
import { buildField } from '../apps/creature-creator/src/field.ts';
import { basic } from '../apps/creature-creator/src/design.ts';
import { createAnimal } from '../apps/creature-creator/src/creature.ts';
import { Group, Vector3 } from 'three';
import { posed } from '../packages/creature-runtime/src/skin.ts';
function topology(data) {
  const idx = data.g.index.array,
    w = data.weights,
    n = w.length / 4;
  const parents = Array.from({ length: n }, (_, i) => i);
  const root = (i) => (parents[i] === i ? i : (parents[i] = root(parents[i])));
  const edges = new Map();
  for (let j = 0; j < idx.length; j += 3) {
    for (let i = 0; i < 3; i++) {
      const a = idx[j + i],
        b = idx[j + ((i + 1) % 3)],
        e = Math.min(a, b) * n + Math.max(a, b);
      edges.set(e, (edges.get(e) || 0) + 1);
      const ra = root(a),
        rb = root(b);
      if (ra !== rb) parents[ra] = rb;
    }
  }
  let seam = 0;
  for (let i = 0; i < n; i++) {
    const k = 4 * i;
    assert.ok(Math.abs(w[k] + w[k + 1] + w[k + 2] + w[k + 3] - 1) < 1e-5);
    if (data.leg[i] > 0.04 && data.leg[i] < 0.96) seam++;
  }
  return {
    n,
    pieces: new Set(parents.map(root)).size,
    open: [...edges.values()].filter((i) => i !== 2).length,
    seam,
  };
}
let faults = 0;
for (const cfg of [
  { legs: 1 },
  { legs: 2 },
  { legs: 4 },
  { legs: 6 },
  { legs: 8, length: 1.43 },
  { legs: 8, length: 0.72, stance: 0.64, height: 0.68 },
  { legs: 8, length: 1.63, stance: 1.38, height: 1.36 },
  { legs: 4, balance: 0.31 },
  { legs: 2, balance: -0.31, height: 1.36, lift: 0.32 },
  { legs: 6, balance: -0.31, stance: 1.38 },
  { legs: 4, height: 0.68, lift: -0.27, stance: 0.64 },
  { legs: 8, balance: 0.31, height: 1.36, length: 1.63, stance: 1.38, stride: 1.42 },
]) {
  const d = { ...basic, ...cfg };
  for (const backend of ['draft', 'final']) {
    const field = buildField(d, backend === 'draft'),
      check = topology(field);
    if (check.open || check.pieces !== 1 || !check.seam) faults++;
    console.log(d.legs, d.length, backend, JSON.stringify(check));
  }
  const a = createAnimal(new Group(), d);
  const g = a.coat.mesh.geometry,
    points = new Float32Array(g.attributes.position.array.length);
  let peak = -Infinity,
    low = Infinity;
  for (let k = 0; k < 32; k++) {
    a.pose(k / 32, k / 32, 1, false, 0);
    posed(g, a.coat.skin.data, points);
    let y = Infinity;
    const v = new Vector3();
    for (let j = 0; j < points.length; j += 3)
      y = Math.min(y, v.fromArray(points, j).applyQuaternion(a.body.quaternion).y + a.body.position.y);
    low = Math.min(low, y);
    peak = Math.max(peak, y);
    assert.ok(points.every(Number.isFinite), 'invalid surface pose');
  }
  assert.ok(
    low > -0.007 && low < 0.009 && peak < (d.legs === 1 ? 0.62 : 0.013),
    'foot height outside contact range',
  );
  console.log('floor range', low.toFixed(3), peak.toFixed(3));
  a.dispose();
}
console.log('faults', faults);
assert.equal(faults, 0);
