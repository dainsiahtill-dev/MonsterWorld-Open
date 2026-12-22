import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import assert from 'node:assert/strict';
import { actorReader, motionTrack } from '../packages/creature-runtime/src/actors.ts';
import { available, Wardrobe } from '../packages/creature-runtime/src/sockets.ts';
const path = new URL('../public/species/', import.meta.url);
const catalog = JSON.parse(readFileSync(new URL('index.json', path)));

const read = actorReader(async (f) => {
  const bytes = gunzipSync(readFileSync(new URL(f, path)));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
});

import { posed } from '../packages/creature-runtime/src/skin.ts';
import { rawGeometry, RosterModel } from '../packages/creature-runtime/src/model.ts';
import { ContactError } from '../packages/creature-runtime/src/clearance.ts';
import * as T from 'three';
const bins = new Map();
let pairs = 0,
  mounts = 0,
  bodyCount = 0,
  rejected = 0,
  resumed = 0;
for (const row of catalog.actors)
  for (const [k, n] of Object.entries(row.sockets)) {
    const label = k[0] + n;
    if (!bins.has(label)) bins.set(label, new Map());
    if (!bins.get(label).has(k)) bins.get(label).set(k, row.id);
  }
const donors = new Map();
const adjustments = [],
  pending = [];
for (const row of catalog.actors) {
  const a = await read(row.id),
    rig = motionTrack(a);
  const base = rawGeometry(a);
  base.setAttribute('mwJoint', new T.Uint8BufferAttribute(a.bones, 4));
  base.setAttribute('mwWeight', new T.BufferAttribute(a.colors, 4));
  const w = new Wardrobe(a, base),
    edits = {};
  for (const { code, indices } of available(a)) {
    const choices = bins.get(code[0] + indices.length);
    const alt = [...choices.keys()].filter((k) => k !== code);
    const k = alt[(bodyCount + mounts) % alt.length];
    if (!k) edits[code] = { scale: 1.08, hidden: false };
    else {
      const id = choices.get(k);
      if (!donors.has(id)) donors.set(id, await read(id));
      edits[code] = { scale: 1.03, hidden: false, part: k, source: id };
      pairs++;
    }
    mounts += indices.length;
  }
  const g = w.build(edits, donors),
    out = new Float32Array(g.attributes.position.count * 3);
  for (const hit of g.userData.clearance) {
    assert(hit.after <= hit.before);
    if (hit.before > hit.after) adjustments.push([row.id, hit.part]);
    if (hit.after > 0.13) pending.push([row.id, hit.part, hit.after]);
  }
  // Wardrobe.build reports the raw candidate. Check that the same candidate
  // cannot replace a working model, including when several sockets conflict.
  const conflicts = g.userData.clearance.filter((v) => v.after > 0.13);
  if (conflicts.length) {
    const actor = new RosterModel(a);
    const live = actor.mesh.geometry,
      track = actor.motion;
    const snapshot = live.attributes.position.array.slice();
    const retry = { ...edits };
    try {
      assert.throws(() => actor.apply(edits, donors, []), ContactError, row.id);
      assert.equal(actor.mesh.geometry, live);
      assert.equal(actor.motion, track);
      assert.deepEqual(live.attributes.position.array, snapshot);
      actor.play('walk', 0.2);
      assert(actor.skin.data.every(Number.isFinite));
      rejected++;
      for (const hit of conflicts) delete retry[hit.part];
      // A restored eye can change the fit of a second organ. In that case
      // restore the newly conflicting socket too, while keeping safe edits.
      while (true) {
        try {
          actor.apply(retry, donors, []);
          break;
        } catch (e) {
          if (!(e instanceof ContactError) || !retry[e.part]) throw e;
          delete retry[e.part];
        }
      }
      assert.notEqual(actor.mesh.geometry, live);
      assert(actor.mesh.geometry.userData.clearance.every((v) => v.after <= 0.13));
      actor.play('run', 0.3);
      assert(actor.skin.data.every(Number.isFinite));
      resumed++;
    } finally {
      actor.dispose();
    }
  }
  const cols = g.attributes.mwWeight.array,
    joints = g.attributes.mwJoint.array;
  rig.rig.rebuildContacts(g.attributes.position.array, joints, cols, g.index.array);
  for (let i = 0; i < cols.length; i += 4) {
    assert(Math.abs(cols[i] + cols[i + 1] + cols[i + 2] + cols[i + 3] - 1) < 1e-5);
    for (let k = i; k < i + 4; k++) assert(joints[k] < a.header.boneCount);
  }
  assert.ok(g.index.array.every((k) => k < g.attributes.position.count));
  for (const mode of ['walk', 'run', 'hover_flap', 'dance', 'bite']) {
    posed(g, rig.pose(mode, 0.37), out);
    assert.ok(out.every(Number.isFinite), row.id + ' ' + mode);
    assert(Number.isFinite(rig.rig.floorY(rig.palette)));
  }
  g.dispose();
  w.dispose();
  bodyCount++;
  if (bodyCount % 25 === 0) console.log('checked', bodyCount);
}
assert.equal(bodyCount, 201);
assert.equal(mounts, 1143);
assert.equal(pairs, 785);
assert.equal(rejected, new Set(pending.map(([id]) => id)).size);
assert.equal(rejected, resumed);
console.log({
  bodyCount,
  pairs,
  mounts,
  adjustments: adjustments.length,
  risks: pending.length,
  rejected,
  resumed,
});
if (process.env.REPORT) writeFileSync(process.env.REPORT, JSON.stringify({ pending, adjustments }));
