import { readFileSync } from 'node:fs';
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
import { rawGeometry } from '../packages/creature-runtime/src/model.ts';
import * as T from 'three';
const bins = new Map();
let pairs = 0,
  mounts = 0,
  bodyCount = 0;
for (const row of catalog.actors)
  for (const [k, n] of Object.entries(row.sockets)) {
    const label = k[0] + n;
    if (!bins.has(label)) bins.set(label, new Map());
    if (!bins.get(label).has(k)) bins.get(label).set(k, row.id);
  }
const donors = new Map();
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
console.log({ bodyCount, pairs, mounts });
