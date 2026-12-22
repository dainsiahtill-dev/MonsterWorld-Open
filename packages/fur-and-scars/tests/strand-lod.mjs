import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BufferGeometry,
  Float32BufferAttribute,
  OrthographicCamera,
  PerspectiveCamera,
  Sphere,
  Vector3,
} from 'three';
import { createFurMaterial, projectedSphereArea, StrandLOD, RibbonCoverage } from '../src/index.ts';

function ribbons(triangleRanks, level = 0, start = 0, count = Infinity) {
  const geometry = new BufferGeometry();
  const ranks = triangleRanks.flatMap((rank) => [rank, rank, rank]);
  geometry.setAttribute('rank', new Float32BufferAttribute(ranks, 1));
  geometry.setIndex(Array.from(ranks, (_, i) => i));
  geometry.setDrawRange(start, count);
  const material = createFurMaterial(level);
  return { geometry, material, lod: new StrandLOD(geometry, material) };
}

test('sparse, repeated and unordered strand ranks trim to exactly the last live triangle in the original draw range', () => {
  for (const ranks of [[0, 0, 3, 3, 8, 11, 18], [9, 3, 7, 3, 1, 11, 8], [], [16777216, 16777216, 16777218]]) {
    for (const [start, count] of [
      [0, Infinity],
      [3, 12],
    ]) {
      const { geometry, material, lod } = ribbons(ranks, 0, start, count);
      const original = geometry.index.array,
        attr = geometry.attributes.rank,
        begin = Math.min(ranks.length, start / 3);
      const candidates = ranks.slice(begin, Math.min(ranks.length, (start + count) / 3));
      assert.equal(lod.fullTriangles, candidates.length);
      for (const input of [
        0, 1e-30, 0.499, 1, 3, 3.000000001, 3.0001, 8, 9, 17, 16777217, 16777218, 1e17, -2,
      ]) {
        const value = Math.max(0, Math.fround(input));
        const last = candidates.findLastIndex((r) => Math.fround(r) < value);
        assert.equal(lod.setVisible(input), last + 1);
        assert.deepEqual(geometry.drawRange, { start: begin * 3, count: (last + 1) * 3 });
        assert.equal(material.uniforms.visible.value, value);
        assert.equal(geometry.index.array, original);
        assert.equal(geometry.attributes.rank, attr);
        assert.equal(attr.version, 0);
      }
    }
  }
});
test('the rank cutoff follows a frame-independent half-life and settles exactly at zero', () => {
  const ranks = Array.from({ length: 100 }, (_, i) => i),
    fixed = ribbons(ranks, 20).lod,
    whole = ribbons(ranks, 20).lod;
  for (let i = 0; i < 60; i++) fixed.approachVisible(100, 1 / 60, 0.25);
  whole.approachVisible(100, 1, 0.25);
  assert.equal(fixed.visible, 95);
  assert.equal(fixed.visible, whole.visible);
  fixed.approachVisible(0, 0, 0.1);
  assert.equal(fixed.visible, 95);
  fixed.approachVisible(0, 4, 0.1);
  assert.equal(fixed.visible, 0);
  assert.equal(fixed.approachVisible(4.5, 0.1, 0), 5);
  assert.throws(() => fixed.approachVisible(10, -1, 0.1));
  assert.throws(() => fixed.setVisible(NaN));
});
test('malformed strand layouts fail before changing the draw range or uniform', () => {
  const { geometry, material } = ribbons([2, 3], 10);
  geometry.attributes.rank.setX(1, 25);
  assert.throws(() => new StrandLOD(geometry, material), /one finite/);
  assert.equal(material.uniforms.visible.value, 10);
  geometry.setDrawRange(1, 3);
  assert.throws(() => new StrandLOD(geometry, material), /whole triangles/);
});
// Numerical oracle: construct the circle of tangent points in camera space, project its
// boundary through Three's camera matrix, then integrate polygon area by the shoelace rule.
function tangentPolygonArea(camera, sphere, width, height) {
  camera.updateWorldMatrix(true, false);
  const c = sphere.center.clone().applyMatrix4(camera.matrixWorldInverse),
    d = c.length(),
    r = sphere.radius;
  const centre = c.clone().multiplyScalar(1 - (r / d) ** 2),
    rad = r * Math.sqrt(1 - (r / d) ** 2);
  const axis = c.clone().normalize(),
    u = new Vector3(Math.abs(axis.x) < 0.85 ? 1 : 0, Math.abs(axis.x) < 0.85 ? 0 : 1, 0)
      .cross(axis)
      .normalize(),
    v = new Vector3().crossVectors(axis, u);
  const point = new Vector3();
  let lastX = 0,
    lastY = 0,
    twice = 0;
  for (let i = 0; i <= 4096; i++) {
    const angle = (i * Math.PI) / 2048;
    point
      .copy(centre)
      .addScaledVector(u, rad * Math.cos(angle))
      .addScaledVector(v, rad * Math.sin(angle))
      .applyMatrix4(camera.projectionMatrix);
    const x = (point.x * width) / 2,
      y = (point.y * height) / 2;
    if (i) twice += lastX * y - lastY * x;
    lastX = x;
    lastY = y;
  }
  return Math.abs(twice / 2);
}
test('projected pixel area matches independently integrated on-axis, off-axis and asymmetric perspective silhouettes', () => {
  const camera = new PerspectiveCamera(47, 1.6, 0.1, 80),
    width = 960,
    height = 600;
  camera.position.set(1.2, 0.3, 2);
  camera.lookAt(0.1, -0.2, -2);
  camera.updateWorldMatrix(true, false);
  for (const offset of [false, true]) {
    if (offset) camera.setViewOffset(1100, 800, 90, 40, 960, 600);
    camera.zoom = 1.2;
    camera.updateProjectionMatrix();
    for (const local of [new Vector3(0, 0, -4), new Vector3(1, 0.5, -4), new Vector3(-0.7, -0.35, -3)]) {
      const s = new Sphere(local.applyMatrix4(camera.matrixWorld), 0.34);
      const analytic = projectedSphereArea(camera, s, width, height),
        polygon = tangentPolygonArea(camera, s, width, height);
      assert.ok(Math.abs(analytic / polygon - 1) < 5e-7);
      assert.ok(Math.abs(projectedSphereArea(camera, s, width / 2, height / 2) / analytic - 0.25) < 1e-12);
    }
  }
});
test('orthographic zoom, far and side culling, viewport saturation and the eye plane have finite budgets', () => {
  const camera = new OrthographicCamera(-3, 3, 2, -2, 0.1, 20),
    s = new Sphere(new Vector3(0.2, 0.1, -5), 0.35);
  const area = projectedSphereArea(camera, s, 600, 400);
  assert.ok(Math.abs(area - Math.PI * 35 ** 2) < 1e-8);
  camera.zoom = 2;
  camera.updateProjectionMatrix();
  s.center.z = -12;
  assert.ok(Math.abs(projectedSphereArea(camera, s, 600, 400) - 4 * area) < 1e-8);
  const p = new PerspectiveCamera(50, 1, 0.1, 15);
  for (const c of [
    [8, 0, -3],
    [0, -8, -3],
    [0, 0, 4],
    [0, 0, -18],
  ])
    assert.equal(projectedSphereArea(p, new Sphere(new Vector3(...c), 1), 200, 200), 0);
  assert.equal(projectedSphereArea(p, new Sphere(new Vector3(0, 0, -0.2), 1), 200, 200), 40000);
  assert.equal(projectedSphereArea(p, s, 0, 300), 0);
  assert.throws(() => projectedSphereArea(p, s, -1, 300));
  assert.equal(projectedSphereArea(p, new Sphere(), 10, 10), 0);
});
test('ribbon coverage integrates triangle areas across a rank fade and bounds every expanded vertex', () => {
  const ranks = [0, 4, 2, 4],
    areas = [1, 4, 0.3, 2],
    positions = [],
    offsets = [];
  for (const [i, area] of areas.entries()) {
    positions.push(i, 0, 0, i + 2 * area, 0, 0, i, 1, 0);
    offsets.push(-0.2, 0, 0, 0.2, 0, 0, 0, 0, 0);
  }
  const { geometry } = ribbons(ranks, 100);
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('strandOffset', new Float32BufferAttribute(offsets, 3));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  const coverage = new RibbonCoverage(geometry, 4),
    point = new Vector3();
  for (const fade of [1, 3, 24])
    for (const cutoff of [0, 0.5, 3, 5, 40]) {
      const direct = areas.reduce((sum, area, i) => {
        const t = Math.max(0, Math.min(1, (cutoff - ranks[i]) / fade));
        return sum + area * t * t * (3 - 2 * t);
      }, 0);
      assert.ok(Math.abs(coverage.areaAt(cutoff, fade) - direct) < 1e-6);
    }
  for (let i = 0; i < positions.length / 3; i++)
    for (const gain of [1, 2.5, 4]) {
      point.fromArray(positions, i * 3).addScaledVector(new Vector3().fromArray(offsets, i * 3), gain - 1);
      assert.ok(point.distanceTo(geometry.boundingSphere.center) <= geometry.boundingSphere.radius + 1e-6);
      assert.ok(geometry.boundingBox.clone().expandByScalar(1e-6).containsPoint(point));
    }
  assert.equal(coverage.widthScale(0, 0), 1);
  assert.equal(coverage.widthScale(0, 40), 4);
  assert.equal(coverage.widthScale(40, 40), 1);
  assert.ok(
    Math.abs(coverage.widthScale(4.5, 40, 1) - Math.sqrt(coverage.areaAt(40, 1) / coverage.areaAt(4.5, 1))) <
      1e-8,
  );
  assert.throws(() => new RibbonCoverage(geometry, 0.5));
});
