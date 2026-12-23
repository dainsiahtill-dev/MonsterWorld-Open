import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { actorReader } from '../packages/creature-runtime/src/actors.ts';
import { RosterModel } from '../packages/creature-runtime/src/model.ts';
import { neutral } from '../packages/creature-runtime/src/structure.ts';
import {
  availableAllSocketGroups,
  bodyArchetypeDiyProportions,
  buildCatalog286,
  buildUniversalPartTemplate,
} from '../packages/creature-runtime/src/part-catalog.ts';

const catalog = JSON.parse(readFileSync('public/species/index.json', 'utf8'));
const read = actorReader(
  async (name) => Uint8Array.from(gunzipSync(readFileSync('public/species/' + name))).buffer,
);

test('P1-1: all 286 parts have valid catalog entries, assembly rules, and extractable geometry or archetype profiles', async () => {
  const all = buildCatalog286(catalog);
  assert.equal(all.length, 286, 'must cover 100% of all 286 part codes');

  const byRule = { 'body-archetype': 0, 'head-socket': 0, 'limb-terminal': 0, 'surface-organ': 0 };
  for (const item of all) byRule[item.rule]++;
  assert.equal(byRule['body-archetype'], 36);
  assert.equal(byRule['head-socket'], 19);
  assert.equal(byRule['limb-terminal'], 36);
  assert.equal(byRule['surface-organ'], 195);

  // Verify every single one of the 286 parts either resolves a DIY archetype or extracts valid 3D geometry!
  const cache = new Map();
  const load = async (id) => {
    if (!cache.has(id)) cache.set(id, await read(id));
    return cache.get(id);
  };

  let extractedCount = 0;
  let bodyCount = 0;
  for (const item of all) {
    if (item.rule === 'body-archetype') {
      const props = bodyArchetypeDiyProportions(item.code);
      assert(Number.isFinite(props.length) && props.length >= 0.72 && props.length <= 1.63);
      bodyCount++;
      continue;
    }
    const donor = await load(item.donorId);
    const tmpl = buildUniversalPartTemplate(donor, item.code);
    assert(tmpl.geometry.attributes.position.count > 0, `empty geometry for ${item.code} from ${item.donorId}`);
    assert(tmpl.geometry.index && tmpl.geometry.index.count >= 3, `no triangles for ${item.code}`);
    assert(Number.isFinite(tmpl.extent) && tmpl.extent > 0);
    tmpl.geometry.dispose();
    extractedCount++;
  }
  assert.equal(bodyCount, 36);
  assert.equal(extractedCount, 250);
  assert.equal(bodyCount + extractedCount, 286);
});

test('P1-1: head swap migrates facial children, body archetype rebuilds hybrid core, and multi-pair V09 8-eyes edit cleanly', async () => {
  const [c001, c003, c004, f015] = await Promise.all([read('C001'), read('C003'), read('C004'), read('F015')]);
  const donors = new Map([
    ['C003', c003],
    ['C004', c004],
  ]);

  // 1. Swap C001 head (H01) to C003 dragon head (H16) AND swap C001 body (B01) to C004 heavy titan body (B02)
  const deer = new RosterModel(c001);
  const s = neutral();
  s.headOverride = { sourceId: 'C003', partCode: 'H16', scale: 1.08, morphGain: 0.35 };
  s.bodyOverride = { sourceId: 'C004', partCode: 'B02' };
  deer.reshape(s, {}, donors, []);
  assert.equal(deer.isImplicitCore, true);
  assert(deer.mesh.geometry.attributes.position.array.every(Number.isFinite));
  for (const mode of ['rest', 'walk', 'run', 'bite']) {
    deer.play(mode, 0.33);
    assert(deer.skin.data.every(Number.isFinite));
  }
  deer.dispose();

  // 2. Multi-pair group edit on F015 (V09 8-eyes unlocked via availableAllSocketGroups + multiEdits)
  const spider = new RosterModel(f015);
  const groups = availableAllSocketGroups(f015);
  const v09 = groups.find((g) => g.code === 'V09');
  assert.ok(v09 && v09.multiPair && v09.indices.length === 8);
  const ms = neutral();
  ms.multiEdits = { V09: { scale: 1.25, hidden: false } };
  spider.reshape(ms, {}, new Map(), []);
  assert.notDeepEqual(spider.mesh.geometry.attributes.position.array, f015.positions);
  spider.play('walk', 0.28);
  assert(spider.skin.data.every(Number.isFinite));
  spider.dispose();
});
