import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { actorReader } from '../packages/creature-runtime/src/actors.ts';
import { RosterModel } from '../packages/creature-runtime/src/model.ts';
import { neutral } from '../packages/creature-runtime/src/structure.ts';
import { readCreation } from '../packages/creature-runtime/src/document.ts';
import { CreatureHistory } from '../packages/creature-runtime/src/history.ts';
import {
  clampBodyMove,
  defaultSpineGraph,
  dragSpineNode,
  extendSpineTip,
  insertSpineNode,
  removeSpineNodeSpec,
  resizeSpineVertebra,
  retractSpineTip,
} from '../packages/creature-runtime/src/spine-graph.ts';

const catalog = JSON.parse(readFileSync('public/species/index.json', 'utf8'));
const read = actorReader(
  async (name) => Uint8Array.from(gunzipSync(readFileSync('public/species/' + name))).buffer,
);
const noSources = new Map();

test('V1: C001 supports variable spine insert/delete/extend, girth resize, body drag, hybrid WASM rebuild, paint preservation and undo', async () => {
  const data = await read('C001');
  const actor = new RosterModel(data);
  const history = new CreatureHistory(32);

  const baseCreation = {
    schema: 'monsterworld.atlas/v2',
    id: 'C001',
    mode: 'rest',
    finish: 0,
    studioLight: false,
    edits: {},
    fur: true,
    color: '#ffae4e',
    mix: 0,
    gain: 1,
    strokes: [],
    structure: neutral(),
  };
  history.reset(baseCreation, '初始形态');

  // 1. Paint a mark on the core surface before any topology rebuild
  const brush = actor.getBrush();
  const coreMark = {
    face: 20,
    slot: '',
    u: 0.3,
    v: 0.3,
    radius: 0.06,
    color: '#44ffdd',
    style: 'ink',
  };
  const markPt = brush.point(coreMark);
  coreMark.pos = [markPt.x, markPt.y, markPt.z];
  actor.replay([coreMark]);
  const marks = [coreMark];

  // 2. Build variable spine graph: insert 2 nodes, extend head tip, resize girth, drag torso
  const s1 = neutral();
  let graph = defaultSpineGraph(actor.frame.spine.length);
  const ins1 = insertSpineNode(graph, 4, actor.frame);
  graph = ins1.nodes;
  const ins2 = insertSpineNode(graph, 6, actor.frame);
  graph = ins2.nodes;
  assert.equal(graph.length, 12);

  const ext = extendSpineTip(graph, 'head', actor.frame);
  assert.equal(ext.warning, undefined);
  graph = ext.nodes;
  assert.equal(graph.length, 13);

  // Resize vertebra girth with neighbor falloff
  const sized = resizeSpineVertebra(graph, 5, 4, actor.frame);
  assert.equal(sized.changed, true);
  graph = sized.nodes;
  assert(graph[5].radius > 1.2);
  assert(graph[4].radius > 1.0);

  // Spring drag on middle node
  graph = dragSpineNode(graph, 6, [0, 0.08, 0.03], 'spring');

  // Remove one unlocked interior node (13 -> 12)
  const rem = removeSpineNodeSpec(graph, 5, actor.frame);
  assert.equal(rem.warning, undefined);
  graph = rem.nodes;
  assert.equal(graph.length, 12);

  // Whole-body torso drag (raise height & shift forward)
  const bodyOffset = clampBodyMove(undefined, 0.12, 0.08, actor.legs.length > 0);
  s1.spineGraph = graph;
  s1.bodyOffset = bodyOffset;
  s1.dragMode = 'spring';

  actor.reshape(s1, {}, noSources, marks);
  assert.equal(actor.isImplicitCore, true);
  assert.equal(actor.handles.length, 12);
  assert(actor.fur && actor.fur.count > 0, 'fur preserved after hybrid WASM rebuild');

  // Verify horns (K02), eyes (V03), head (H01), hooves (L01) all remain present with finite coords
  const g = actor.mesh.geometry;
  assert(g.attributes.mwRest.count === g.attributes.position.count);
  assert(g.attributes.mwAxis.count === g.attributes.position.count);
  const posArr = g.attributes.position.array;
  for (let i = 0; i < posArr.length; i++) assert(Number.isFinite(posArr[i]));
  const slotSet = new Set(actor.data.slot);
  // C001 K02-1 is slot 8, K02-2 is slot 9, H01-1 is slot 2, L01-1..4 are slots 11..14
  for (const s of [2, 8, 9, 11, 12, 13, 14]) {
    assert(slotSet.has(s), 'expected preserved organ slot ' + s);
  }

  // Verify animations & grounded foot contact across native and neutral actions
  for (const mode of ['rest', 'walk', 'run', 'headbutt', 'dance']) {
    actor.play(mode, 0.35);
    assert(actor.skin.data.every(Number.isFinite), 'finite DQS palette in ' + mode);
    assert(Math.abs(actor.group.position.y) < 3.5, 'bounded root height in ' + mode);
  }

  // Verify v2 Creation validation & round-trip persistence
  const savedV2 = { ...baseCreation, structure: actor.structure, strokes: [marks] };
  const parsed = readCreation(catalog, JSON.parse(JSON.stringify(savedV2)));
  assert.equal(parsed.schema, 'monsterworld.atlas/v2');
  assert.equal(parsed.structure.spineGraph.length, 12);

  // Verify unified history push / undo / redo & exact reset
  history.push(savedV2, '脊柱自由改造');
  assert.equal(history.canUndo, true);
  const undone = history.undo();
  assert.ok(undone);
  actor.reshape(undone.state.structure, {}, noSources, []);
  assert.equal(actor.isImplicitCore, false);
  assert.deepEqual(actor.mesh.geometry.attributes.position.array, data.positions);

  const redone = history.redo();
  assert.ok(redone);
  actor.reshape(redone.state.structure, {}, noSources, marks);
  assert.equal(actor.isImplicitCore, true);
  assert.equal(actor.handles.length, 12);

  // Verify retract tip works down to foot-protected minimum
  let retracted = graph;
  for (let k = 0; k < 2; k++) {
    const r = retractSpineTip(retracted, 'head', actor.frame);
    if (!r.warning) retracted = r.nodes;
  }
  assert(retracted.length < graph.length);

  actor.dispose();
});

test('per-vertebra girth resize without topology change keeps crisp native mesh and alters radial profile', async () => {
  const data = await read('C001');
  const actor = new RosterModel(data);
  const s = neutral();
  const baseGraph = defaultSpineGraph(actor.frame.spine.length);
  const res = resizeSpineVertebra(baseGraph, 5, 5, actor.frame);
  s.spineGraph = res.nodes;
  actor.reshape(s, {}, noSources, []);
  assert.equal(actor.isImplicitCore, false, 'non-topological girth edit stays on fast native core track');
  assert.equal(actor.mesh.geometry.attributes.position.count, data.header.vertCount);
  assert.notDeepEqual(actor.mesh.geometry.attributes.position.array, data.positions);
  actor.dispose();
});
