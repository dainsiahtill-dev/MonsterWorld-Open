import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { actorReader, modes } from '../packages/creature-runtime/src/actors.ts';
import { posed } from '../packages/creature-runtime/src/skin.ts';
const actors = JSON.parse(fs.readFileSync('public/species/index.json')).actors;
const read = actorReader(
  async (f) => Uint8Array.from(gunzipSync(fs.readFileSync('public/species/' + f))).buffer,
);
import { coreGraph } from '../packages/creature-runtime/src/tissue.ts';
import { neutral } from '../packages/creature-runtime/src/structure.ts';
import { RosterModel } from '../packages/creature-runtime/src/model.ts';
import assert from 'node:assert/strict';
let good = 0;
const problems = [];
for (const row of actors) {
  if (!row.legs || (process.argv.length > 2 && !process.argv.includes(row.id))) continue;
  const a = await read(row.id),
    actor = new RosterModel(a),
    base = actor.mesh.geometry;
  const { ids, count } = coreGraph(a);
  function edges(g) {
    const idx = g.index.array,
      p = g.attributes.position.array,
      n = p.length / 3,
      links = new Map(),
      extended = new Set(g.userData.support?.addedCore);
    const alias = (i) => (i < count ? ids[i] : i);
    let faces = 0;
    for (let j = 0; j < idx.length; j += 3)
      if (idx[j] < count || extended.has(idx[j])) {
        faces++;
        for (let k = 0; k < 3; k++) {
          const a = alias(idx[j + k]),
            b = alias(idx[j + ((k + 1) % 3)]),
            id = Math.min(a, b) * n + Math.max(a, b);
          links.set(id, (links.get(id) || 0) + 1);
        }
      }
    return [...links.values()].filter((i) => i !== 2).length;
  }
  const old = edges(base);
  for (const n of [2, 4, 6, 8]) {
    if (row.legs === n) continue;
    actor.reshape({ ...neutral(), support: n }, {}, new Map(), []);
    const g = actor.mesh.geometry;
    const extra = edges(g) - old;
    if (extra > 0) problems.push([row.id, n, old, extra]);
    assert.equal(actor.legs.length, n, row.id);
    const rt = actor.motion,
      out = new Float32Array(g.attributes.position.array.length);
    assert.ok(g.attributes.mwJoint.array.every((i) => i < rt.rig.header.boneCount));
    assert.ok(g.index.array.every((i) => i < g.attributes.position.count));
    for (const [m] of modes) {
      actor.play(m, rt.duration(m) * 0.34);
      const q = actor.skin.data;
      assert(q.every(Number.isFinite) && Number.isFinite(rt.rig.floorY(q)));
      posed(g, q, out);
      assert(out.every(Number.isFinite));
    }
    good++;
    if (process.argv.length > 2) console.log(row.id, n, rt.rig.header.boneCount, extra);
  }
  if (good % 45 === 0) console.log('checked', good);
  actor.dispose();
}
console.log({ good, frames: good * modes.length, issues: problems.length, problems: problems.slice(0, 5) });
assert.equal(problems.length, 0);
if (process.argv.length === 2) {
  assert.equal(good, 411);
}
