import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { actorReader, modes } from '../packages/creature-runtime/src/actors.ts';
import { RosterModel } from '../packages/creature-runtime/src/model.ts';
import { neutral, validateShape } from '../packages/creature-runtime/src/structure.ts';
import { ContactError } from '../packages/creature-runtime/src/clearance.ts';
import { readCreation } from '../packages/creature-runtime/src/document.ts';
import { coreGraph } from '../packages/creature-runtime/src/tissue.ts';
import { posed } from '../packages/creature-runtime/src/skin.ts';
const catalog = JSON.parse(readFileSync('public/species/index.json'));
const read = actorReader(
  async (name) => Uint8Array.from(gunzipSync(readFileSync('public/species/' + name))).buffer,
);
const noEdits = new Map();
test('native shape is optional, strictly bounded and cannot synthesize feet on a swimming bell', async () => {
  const legacy = {
    schema: 'monsterworld.atlas/v1',
    id: 'C024',
    mode: 'swim',
    finish: 0,
    studioLight: false,
    edits: {},
    fur: false,
    mix: 0,
    color: '#ff66aa',
    gain: 1,
    strokes: [],
  };
  assert.equal(readCreation(catalog, legacy).structure, undefined);
  for (const delta of [
    { length: NaN },
    { height: 1.9 },
    { spine: [[1, 0, 0]] },
    { limbs: [] },
    { support: 3 },
  ])
    assert.throws(() => validateShape({ ...neutral(), ...delta }));
  assert.throws(() => readCreation(catalog, { ...legacy, structure: { ...neutral(), support: 2 } }));
  const model = new RosterModel(await read('C024')),
    before = model.mesh.geometry;
  assert.throws(() => model.reshape({ ...neutral(), support: 4 }, {}, noEdits, []));
  assert.equal(before, model.mesh.geometry);
  const shape = neutral();
  shape.spine[2][1] = 0.1;
  model.reshape(shape, {}, noEdits, []);
  assert.equal(model.legs.length, 0);
  model.play('swim', 0.25);
  assert(model.skin.data.every(Number.isFinite));
  model.dispose();
});
test('a real spine edit changes the bind, keeps fur and material aligned, and has an exact reset', async () => {
  const data = await read('C001'),
    model = new RosterModel(data),
    q = model.skin.data;
  const d = neutral();
  d.height = 1.27;
  d.length = 1.32;
  d.spine[4][1] = 0.126;
  d.stance = 1.2;
  model.editing = true;
  model.preview(d);
  model.play('walk', 0.23);
  assert(model.handles[4].y > model.frame.spine[4].y);
  model.reshape(d, {}, noEdits, []);
  assert.equal(model.skin.data, q);
  assert.equal(model.motion.palette, q);
  assert(model.fur.count > 0);
  const g = model.mesh.geometry;
  assert.notDeepEqual(g.attributes.position.array, data.positions);
  assert.deepEqual(g.attributes.mwRest.array, data.positions);
  assert.equal(model.fur.mesh.geometry.attributes.mwRest.count, model.fur.count * 3);
  model.editing = false;
  const output = new Float32Array(data.positions.length),
    graph = coreGraph(data);
  for (const mode of ['walk', 'run', 'dance', 'death']) {
    model.play(mode, 0.314);
    posed(g, q, output);
    for (let i = 0; i < graph.ids.length; i++)
      for (let k = 0; k < 3; k++)
        assert(Math.abs(output[i * 3 + k] - output[graph.ids[i] * 3 + k]) < 0.00005);
  }
  model.reshape(neutral(), {}, noEdits, []);
  assert.deepEqual(model.mesh.geometry.attributes.position.array, data.positions);
  assert.deepEqual(model.mesh.geometry.index.array, data.index.subarray(0, data.header.lod0Count));
  model.dispose();
});
test('new leg pairs have independent motion tracks and editable foot points without losing pigment or the original face ids', async () => {
  const actor = new RosterModel(await read('C001'));
  const d = { ...neutral(), length: 1.31, support: 8 };
  actor.reshape(d, {}, noEdits, []);
  const g = actor.mesh.geometry;
  assert.equal(actor.legHandles.length, 8);
  assert.equal(actor.legs.length, 8);
  assert.equal(actor.motion.rig.header.boneCount, 55);
  const clone = g.userData.support.clones[0],
    [from, to] = clone.at(-1);
  actor.play('walk', 0.47);
  assert.notDeepEqual(
    actor.skin.data.slice(from * 8, from * 8 + 8),
    actor.skin.data.slice(to * 8, to * 8 + 8),
  );
  assert(g.attributes.position.count > actor.data.header.vertCount);
  assert(g.userData.extra.some((k) => k.startsWith('extra-')));
  const original = actor.motion.pivots[3 * to];
  d.limbs[2][0] = 0.07;
  actor.reshape(d, {}, noEdits, []);
  assert(Math.abs(actor.motion.pivots[3 * to] - original) > 0.03);
  for (const [mode] of modes) {
    actor.play(mode, 0.39);
    assert(actor.skin.data.every(Number.isFinite));
  }
  const exported = actor.baked();
  assert.equal(exported.geometry.attributes.mwRest, undefined);
  assert.equal(exported.geometry.attributes.mwJoint, undefined);
  exported.geometry.dispose();
  exported.material.dispose();
  actor.dispose();
});
test('a rejected donor keeps the current mesh, palette, and working rig', async () => {
  const actor = new RosterModel(await read('C008')),
    before = actor.mesh.geometry,
    track = actor.motion;
  const donor = await read('C001');
  assert.throws(
    () =>
      actor.apply(
        { S01: { source: 'C001', part: 'S07', scale: 1.03, hidden: false } },
        new Map([['C001', donor]]),
        [],
      ),
    ContactError,
  );
  assert.equal(actor.mesh.geometry, before);
  assert.equal(actor.motion, track);
  actor.play('dance', 0.55);
  assert(actor.skin.data.every(Number.isFinite));
  actor.dispose();
});
test('tight morphs protect an exposed gland and save the applied amount', async () => {
  const actor = new RosterModel(await read('N023'));
  const d = { ...neutral(), length: 0.71, height: 0.72, depth: 1.32, stance: 0.76 };
  d.spine[4][1] = -0.19;
  d.spine[0][0] = -0.11;
  actor.reshape(d, {}, noEdits, []);
  assert(actor.structure.length > d.length && actor.structure.length < 1);
  assert(actor.mesh.geometry.userData.clearance.every((v) => v.after <= 0.13));
  assert(actor.warnings.some((s) => s.includes('已应用')));
  const saved = structuredClone(actor.structure);
  const p = actor.mesh.geometry.attributes.position.array;
  actor.reshape(saved, {}, noEdits, []);
  assert.deepEqual(actor.mesh.geometry.attributes.position.array, p);
  actor.dispose();
});
