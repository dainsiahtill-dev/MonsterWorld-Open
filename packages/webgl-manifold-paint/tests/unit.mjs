import test from 'node:test';
import assert from 'node:assert/strict';
import { BufferAttribute, BufferGeometry, BoxGeometry, TorusGeometry, Vector3 } from 'three';
import {
  unwrapSixDirections,
  walkSurface,
  locateOnFace,
  surfacePosition,
  SurfacePaint,
  atlasGutters,
} from '../src/index.ts';
const mesh = (p, idx) => {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
};
test('six signed charts are repeatable and all chart interiors are disjoint at texel centres', () => {
  const cube = unwrapSixDirections(new BoxGeometry(2, 2, 2), 128, 3);
  assert.equal(cube.charts, 6);
  assert.equal(cube.faces.length, 12);
  assert.deepEqual(
    cube.geometry.attributes.uv.array,
    unwrapSixDirections(new BoxGeometry(2, 2, 2), 128, 3).geometry.attributes.uv.array,
  );
  const atlas = unwrapSixDirections(new TorusGeometry(1, 0.32, 9, 24), 128, 2),
    owner = new Int32Array(128 * 128).fill(-1);
  for (const [id, f] of atlas.faces.entries()) {
    const [a, b, c] = f.uv,
      det = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
    for (const u of f.uv) assert.ok(u.x >= 0 && u.y >= 0 && u.x <= 1 && u.y <= 1);
    for (let y = 0; y < 128; y++)
      for (let x = 0; x < 128; x++) {
        const u = (x + 0.5) / 128 - c.x,
          v = (y + 0.5) / 128 - c.y,
          wa = ((b.y - c.y) * u + (c.x - b.x) * v) / det,
          wb = ((c.y - a.y) * u + (a.x - c.x) * v) / det;
        if (Math.min(wa, wb, 1 - wa - wb) < 1e-8) continue;
        const k = y * 128 + x;
        assert.equal(owner[k], -1, 'overlap at ' + k);
        owner[k] = id;
      }
  }
});
const folded = mesh([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], [0, 1, 2, 1, 0, 3]);
test('intrinsic travel unfolds a right angle with unchanged arc length and stops at boundaries', () => {
  const atlas = unwrapSixDirections(folded, 128, 2),
    start = locateOnFace(atlas, 0, new Vector3(0.35, 0.2, 0));
  const walk = walkSurface(atlas, start, new Vector3(0, -1, 0), 0.5);
  assert.equal(walk.point.face, 1);
  assert.equal(walk.crossed, 1);
  assert.ok(surfacePosition(atlas, walk.point).distanceTo(new Vector3(0.35, 0, 0.3)) < 1e-8);
  assert.ok(Math.abs(walk.direction.z - 1) < 1e-8);
  const back = walkSurface(atlas, walk.point, walk.direction.clone().negate(), 0.5);
  assert.ok(surfacePosition(atlas, back.point).distanceTo(surfacePosition(atlas, start)) < 1e-8);
  assert.equal(walkSurface(atlas, start, new Vector3(-1, 0, 0), 3).reason, 'boundary');
});
test('a radius straddling a UV split stamps both charts and excludes a disconnected nearby sheet; gutters copy interior ink', () => {
  const g = mesh(
    [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0.009, 1, 0, 0.009, 0, 1, 0.009],
    [0, 1, 2, 1, 0, 3, 4, 5, 6],
  );
  const atlas = unwrapSixDirections(g, 160, 3),
    p = new SurfacePaint(atlas, 160, [0, 0, 0, 255]),
    c = locateOnFace(atlas, 0, new Vector3(0.38, 0.005, 0));
  const s = p.stamp(c, 0.19, [255, 50, 20]);
  assert.equal(s.charts, 2);
  assert.equal(s.faces, 2);
  function sample(face, point) {
    const f = atlas.faces[face],
      b = locateOnFace(atlas, face, point).bary;
    const uv = f.uv[0]
      .clone()
      .multiplyScalar(b[0])
      .addScaledVector(f.uv[1], b[1])
      .addScaledVector(f.uv[2], b[2]);
    return p.pixels[(Math.floor(uv.y * 160) * 160 + Math.floor(uv.x * 160)) * 4];
  }
  assert.ok(sample(0, new Vector3(0.38, 0.04, 0)) > 230);
  assert.ok(sample(1, new Vector3(0.38, 0, 0.04)) > 230);
  assert.equal(sample(2, new Vector3(0.38, 0.04, 0.009)), 0);
  const sum = (a) => a.reduce((s, x, i) => s + (i % 4 === 0 && x > 0 ? 1 : 0), 0),
    before = sum(p.pixels);
  atlasGutters(atlas)(p.pixels);
  assert.ok(sum(p.pixels) > before);
});
