import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import assert from 'node:assert/strict';
import { actorReader, chains, motionTrack, modes } from '../packages/creature-runtime/src/actors.ts';
import { available } from '../packages/creature-runtime/src/sockets.ts';
const path = new URL('../public/species/', import.meta.url);
const catalog = JSON.parse(readFileSync(new URL('index.json', path)));
const keys = new Set();
const read = actorReader(async (f) => {
  if (f.startsWith('parts/')) keys.add(f);
  const bytes = gunzipSync(readFileSync(new URL(f, path)));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
});
const ids = process.argv.slice(2).filter((s) => /^[NCF]\d{3}$/.test(s));
const results = [];
let slots = 0,
  poses = 0,
  empty = 0,
  neutral = 0,
  fur = 0;
const parts = new Set();
const clean = process.argv.includes('--refresh');
for (const row of catalog.actors) {
  if (ids.length && !ids.includes(row.id)) continue;
  const data = await read(row.id),
    h = data.header,
    rig = motionTrack(data);
  const counts = new Uint32Array(h.nodes.length + 1);
  for (const k of data.slot) counts[k]++;
  const feet = chains(h);
  const sockets = Object.fromEntries(available(data).map((m) => [m.code, m.indices.length]));
  if (clean) row.sockets = sockets;
  else {
    assert.deepEqual(row.sockets, sockets);
    assert.equal(row.legs, feet.length);
    assert.equal(row.mounts, h.nodes.length);
  }
  for (const [j, m] of h.nodes.entries()) {
    slots++;
    parts.add(m.part);
    if (!counts[j + 1]) empty++;
    assert(catalog.parts[m.part]);
  }
  if (clean) row.legs = feet.length;
  const skips = [];
  for (const [mode] of modes) {
    const frames = mode === 'walk' || mode === 'run' ? 14 : 4;
    let delta = 0;
    for (let j = 0; j < frames; j++) {
      const palette = rig.pose(mode, (j + 0.25) / frames);
      assert.ok(palette.every(Number.isFinite), row.id + ' ' + mode);
      for (let i = 0; i < 8 * h.boneCount; i++) {
        const q = palette[i] - (i % 8 === 3 ? 1 : 0);
        delta = Math.max(delta, Math.abs(q));
      }
      poses++;
    }
    if (delta < 0.00001) skips.push(mode);
    assert(delta >= 0.00001, row.id + ' ' + mode + ' identity at every sample');
    if (!['rest', 'walk', 'run', 'pose'].includes(mode)) neutral++;
  }
  if (h.furCoat) fur++;
  results.push({ id: row.id, vertices: h.vertCount, limbs: feet.length, fur: !!h.furCoat, skips });
  if (ids.length)
    console.log(
      row.id,
      row.name,
      'feet',
      feet.length,
      'fur',
      h.furCoat,
      h.furOrgans,
      skips,
      h.nodes.map((v, i) => v.id + '=' + counts[i + 1]).join(' '),
    );
}
if (!ids.length) {
  assert.equal(results.length, 201);
  assert.equal(parts.size, 286);
  assert.equal(keys.size, 388);
  assert.equal(slots, 2972);
  assert.equal(neutral, 201 * 24);
  if (clean) writeFileSync(new URL('index.json', path), JSON.stringify(catalog) + '\n');
}
console.log(
  JSON.stringify({
    count: results.length,
    organTypes: parts.size,
    shared: keys.size,
    slots,
    patchOnly: empty,
    frames: poses,
    neutral,
    fur,
    stationary: results.filter((v) => v.skips.length).length,
  }),
);
if (process.env.REPORT) writeFileSync(process.env.REPORT, JSON.stringify(results, null, 2));
