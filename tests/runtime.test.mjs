import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import * as T from 'three';
import { actorReader, modes } from '../packages/creature-runtime/src/actors.ts';
import { RosterModel } from '../packages/creature-runtime/src/model.ts';
import { readCreation } from '../packages/creature-runtime/src/document.ts';
import { Brush } from '../packages/creature-runtime/src/brush.ts';
import { posed } from '../packages/creature-runtime/src/skin.ts';
import {
  createIdentityDqsPaletteBuffer,
  applyDqsBoneDeltaAboutPivot,
} from '../packages/creature-runtime/src/TrueDqsPacker.ts';
import { basic, validate, cross, genome, fitPart, specimens } from '../apps/creature-creator/src/design.ts';
import { createAnimal } from '../apps/creature-creator/src/creature.ts';
import { projectSocket } from '../apps/creature-creator/src/graft.ts';
import { anatomy } from '../apps/creature-creator/src/field.ts';
import { recipe } from '../apps/creature-creator/src/card.ts';
import { injectPngAncillaryChunk } from '../packages/life-protocol/src/LifeCardCodec.ts';

const path = new URL('../public/species/', import.meta.url);
const read = actorReader(async (f) => Uint8Array.from(gunzipSync(readFileSync(new URL(f, path)))).buffer);
const catalog = JSON.parse(readFileSync(new URL('index.json', path)));

test('document load resolves the real local part graph and rejects unlisted paths', async () => {
  await assert.rejects(read('../F001'));
  const a = await read('C001');
  assert.equal(a.header.nodes.length, 15);
  assert.equal(a.header.boneCount, 39);
  assert.equal(modes.length, 28);
  assert.equal(new Set(modes.map(([k]) => k)).size, 28);
});
test('swap paired horns, hide, restore and replay a mounted stroke on its original face', async () => {
  const actor = new RosterModel(await read('C001'));
  const src = await read('C019'),
    sources = new Map([['C019', src]]);
  const base = actor.mesh.geometry.index.count;
  assert(!actor.wardrobe.slots.some((s) => s.code === 'L01' || s.code === 'H01'));
  const swap = { K02: { scale: 1.19, hidden: false, source: 'C019', part: 'K04' } };
  actor.apply(swap, sources, []);
  const tri = actor.mesh.geometry;
  assert.equal(tri.userData.extra.length, 2);
  const mark = {
    slot: tri.userData.extra[0],
    face: 4,
    u: 0.29,
    v: 0.25,
    style: 'ink',
    radius: 0.04,
    color: '#00eefa',
  };
  assert.ok(actor.getBrush().stamp(mark) > 0);
  const ink = tri.attributes.color.array.slice();
  actor.apply({ K02: { ...swap.K02, hidden: true } }, sources, [mark]);
  assert(actor.mesh.geometry.index.count < base);
  assert.equal(actor.getBrush().stamp(mark), 0);
  actor.apply(swap, sources, [mark]);
  assert.deepEqual(actor.mesh.geometry.attributes.color.array, ink);
  actor.play('headbutt', 0.32);
  assert.ok(Number.isFinite(actor.group.position.y));
  assert.ok(actor.baked().geometry.attributes.position.array.every(Number.isFinite));
  actor.apply({}, sources, []);
  assert.equal(actor.mesh.geometry.index.count, base);
  assert.deepEqual(actor.mesh.geometry.attributes.position.array, actor.data.positions);
  actor.dispose();
  assert.equal(actor.wardrobe.world.entityCount, 0);
});
test('part edits cannot cross organ families or overwrite fused limb roots', () => {
  const a = {
    schema: 'monsterworld.atlas/v1',
    id: 'C001',
    mode: 'walk',
    fur: true,
    edits: {},
    color: '#00ff00',
    mix: 0.5,
    gain: 1,
    strokes: [],
    finish: 0,
    studioLight: false,
  };
  assert.equal(readCreation(catalog, a).id, 'C001');
  for (const edits of [
    { L01: { hidden: true, scale: 1 } },
    { K02: { hidden: false, scale: 1, source: 'F003', part: 'W07' } },
    { K02: { scale: NaN, hidden: false } },
    { M01: { hidden: true, scale: 1 } },
  ])
    assert.throws(() => readCreation(catalog, { ...a, edits }));
  assert.throws(() => readCreation(catalog, { ...a, strokes: [[{}]] }));
});
test('BVH follows scaled dual quaternions and the tangent brush crosses duplicate seam vertices without bleeding to a second sheet', () => {
  const g = new T.BufferGeometry();
  g.setAttribute(
    'position',
    new T.Float32BufferAttribute(
      [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, -0.02, 1, 0, -0.02, 0, 1, -0.02],
      3,
    ),
  );
  g.setIndex([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  g.computeVertexNormals();
  g.setAttribute('color', new T.Float32BufferAttribute(new Float32Array(27), 3));
  g.setAttribute('mwJoint', new T.Uint8BufferAttribute(new Uint8Array(36), 4));
  g.setAttribute(
    'mwWeight',
    new T.Float32BufferAttribute(
      Array.from({ length: 36 }, (_, j) => (j % 4 ? 0 : 1)),
      4,
    ),
  );
  const q = createIdentityDqsPaletteBuffer();
  applyDqsBoneDeltaAboutPivot(q, 0, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0);
  for (let i = 0; i < 8; i++) q[i] *= 2;
  const brush = new Brush(g, 10);
  brush.prepare(q);
  const result = brush.pick(new T.Ray(new T.Vector3(1.7, 0.6, 1), new T.Vector3(0, 0, -1)));
  assert.equal(result.face, 0);
  assert(Math.abs(result.u - 0.35) < 1e-6 && Math.abs(result.v - 0.3) < 1e-6);
  const mark = { ...result, style: 'ink', radius: 0.14, color: '#ff6600' };
  assert.equal(brush.stamp(mark), 6);
  assert(g.attributes.color.getX(4) > 0.05);
  assert.equal(g.attributes.color.getX(7), 0);
  brush.reset();
  assert(g.attributes.color.array.every((x) => x === 0));
  for (const style of ['blade', 'claw', 'lightning', 'frost', 'scorch', 'stump'])
    brush.stamp({ ...mark, style });
  assert(g.attributes.normal.array.every(Number.isFinite));
});
test('the same five foot topologies support all procedural neutral actions without non-finite skin transforms', () => {
  for (const legs of [1, 2, 4, 6, 8]) {
    const animal = createAnimal(new T.Group(), { ...basic, legs, length: legs > 4 ? 1.43 : 1 }, true);
    const coat = animal.coat;
    const pts = new Float32Array(coat.mesh.geometry.attributes.position.array.length);
    const samples = new Set();
    for (const [k] of modes.slice(4)) {
      animal.pose(0.37, 0.35, 0, false, 0, k, 0.37);
      const q = coat.skin.data;
      assert(q.every(Number.isFinite));
      assert(posed(coat.mesh.geometry, q, pts).every(Number.isFinite));
      samples.add([...q.subarray(0, 16)].map((y) => y.toFixed(5)).join(','));
      assert(animal.feet.every((p) => Number.isFinite(p.y)));
    }
    assert(samples.size > 16);
    animal.dispose();
  }
});
test('socket depth is controlled by the field for stretched and short bodies', () => {
  for (const length of [0.72, 1.63]) {
    const d = { ...basic, length },
      f = anatomy(d);
    for (const dir of [
      [1, 0.7, 0],
      [-1, 0.7, 0],
      [0, 0.15, -1],
    ]) {
      const p = projectSocket(f, new T.Vector3(), new T.Vector3(...dir).normalize(), 0.085);
      assert(Math.abs(f.torso(...p.toArray()) + 0.085) < 0.0001);
    }
  }
});
test('inheritable traits, fitted parts and card metadata round trip with validation', async () => {
  const d = fitPart({ ...basic, parts: ['horns', 'tuft', 'tail'] }, 'C001/K02');
  assert.deepEqual(d.parts, ['tail']);
  assert.equal(genome(d).organs.length, 2);
  assert.equal(cross(d, specimens[1], 23).generation, 2);
  assert.throws(() => validate({ ...d, fitted: ['C001/K02', 'C019/K04'] }));
  assert.throws(() => validate({ ...d, fitted: ['../file'] }));
  const input = readFileSync(new URL('../public/valley/trees.png', import.meta.url));
  const bytes = injectPngAncillaryChunk(input, 'mwED', new TextEncoder().encode(JSON.stringify(d)));
  assert.deepEqual(JSON.parse(await recipe(new File([bytes], 'creature.png'))), d);
  await assert.rejects(recipe(new File([input], 'no-data.png')));
});
test('the diagnostic skeleton stays in pixel units at every distance', async () => {
  const actor = new RosterModel(await read('F015'));
  const dots = actor.rig.helper.children.find((m) => m.isPoints);
  assert.equal(dots.material.sizeAttenuation, false);
  assert(dots.material.size >= 4 && dots.material.size <= 8);
  actor.rig.helper.visible = true;
  actor.play('walk', 0.45);
  assert.ok(dots.geometry.attributes.position.array.every(Number.isFinite));
  const lines = actor.rig.helper.children.find((m) => m.isLineSegments);
  assert.ok(lines.geometry.index.array.every((n) => n < actor.data.header.boneCount));
  actor.dispose();
});
