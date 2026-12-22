import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import assert from 'node:assert/strict';
import { actorReader, modes } from '../packages/creature-runtime/src/actors.ts';
import { posed } from '../packages/creature-runtime/src/skin.ts';
import { coreGraph } from '../packages/creature-runtime/src/tissue.ts';
import { RosterModel } from '../packages/creature-runtime/src/model.ts';
import { neutral } from '../packages/creature-runtime/src/structure.ts';
import * as T from 'three';
const actors = JSON.parse(fs.readFileSync('public/species/index.json')).actors;
const read = actorReader(
  async (f) => Uint8Array.from(gunzipSync(fs.readFileSync('public/species/' + f))).buffer,
);
const fixes = [],
  flags = [],
  folds = [],
  guards = [],
  reduced = [];
let frames = 0,
  total = 0,
  corrections = 0;
for (const row of actors) {
  if (process.argv.length > 2 && !process.argv.includes(row.id)) continue;
  const packet = await read(row.id),
    actor = new RosterModel(packet);
  const base = packet.positions.slice();
  actor.setFur(false);
  const { ids, count, faces } = coreGraph(packet);
  const u = new T.Vector3(),
    v = u.clone(),
    w = v.clone(),
    n = w.clone(),
    m = w.clone();
  function area(out, p, i) {
    u.fromArray(p, 3 * faces[i]);
    v.fromArray(p, 3 * faces[i + 1]);
    w.fromArray(p, 3 * faces[i + 2]);
    return out.crossVectors(v.sub(u), w.sub(u));
  }
  for (const dir of [-1, 1]) {
    const s = neutral();
    Object.assign(
      s,
      dir === 1
        ? { length: 1.52, height: 1.45, stance: 1.36, depth: 0.78 }
        : { length: 0.71, height: 0.72, stance: 0.76, depth: 1.32 },
    );
    s.spine[4][1] = dir * 0.19;
    s.spine[0][0] = dir * 0.11;
    if (row.legs >= 4) {
      s.limbs[0][2] = -0.09;
      s.limbs[1][2] = 0.09;
    }
    actor.reshape(s, {}, new Map(), []);
    const g = actor.mesh.geometry,
      pts = g.attributes.position.array,
      out = new Float32Array(pts.length);
    const label = row.id + '/' + dir;
    for (let k = 0; k < faces.length; k += 3) {
      const ref = area(n, base, k).lengthSq();
      if (ref > 1e-22 && area(m, pts, k).dot(n) <= 0) folds.push([label, k]);
    }
    for (const a of g.userData.clearance ?? []) {
      assert(a.after <= a.before);
      if (a.after < a.before) fixes.push({ label, ...a });
      if (a.after > 0.13) flags.push({ label, ...a });
    }
    if (actor.warnings.some((x) => x.includes('表面折叠'))) guards.push(label);
    if (actor.warnings.some((x) => x.includes('已应用'))) reduced.push(label);
    assert(g.attributes.mwRest.array.every((x, i) => x === base[i]));
    for (const [mode] of modes) {
      actor.play(mode, actor.motion.duration(mode) * 0.42);
      const q = actor.skin.data;
      assert(q.every(Number.isFinite) && Number.isFinite(actor.group.position.y));
      if (actor.motion.corrections) corrections++;
      if (['walk', 'run', 'hover_flap', 'strike', 'bite'].includes(mode)) {
        posed(g, q, out);
        assert(out.every(Number.isFinite));
        for (let i = 0; i < count; i++)
          if (ids[i] !== i)
            for (let k = 0; k < 3; k++)
              assert(Math.abs(out[i * 3 + k] - out[3 * ids[i] + k]) < 0.00005, label + ' seam');
      }
      frames++;
    }
    total++;
  }
  assert.deepEqual(packet.positions, base);
  actor.dispose();
  if (total % 50 === 0) console.log('checked', total);
}
const result = {
  total,
  frames,
  folds: folds.length,
  fit: fixes.length,
  risks: flags.length,
  guards: guards.length,
  reduced: reduced.length,
  corrections,
};
console.log(result, 'risk samples', flags.slice(0, 4), 'fold samples', folds.slice(0, 4));
if (process.env.REPORT)
  fs.writeFileSync(process.env.REPORT, JSON.stringify({ result, flags, folds, fixes, guards, reduced }));
assert.equal(folds.length, 0);
assert.equal(flags.length, 0);
if (process.argv.length === 2) assert.equal(total, 402);
