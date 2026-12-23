import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import * as T from 'three';
import {
  angle,
  cue,
  frameBox,
  movieLength,
  timing,
  layerOf,
} from '../apps/creature-creator/src/math/analysis.ts';
import { actorReader } from '../packages/creature-runtime/src/actors.ts';
import { RosterModel } from '../packages/creature-runtime/src/model.ts';
import { neutral } from '../packages/creature-runtime/src/structure.ts';
import { Probe } from '../apps/creature-creator/src/math/surface.ts';
const read = actorReader(
  async (path) => Uint8Array.from(gunzipSync(readFileSync('public/species/' + path))).buffer,
);

test('the displayed knee angle closes the measured triangle, including near-straight limbs', () => {
  assert.equal(angle(3, 4, 5), Math.PI / 2);
  assert.equal(angle(1, 1, 2.000000001), Math.PI);
  assert.equal(angle(0, 4, 5), null);
});
test('deer annotations are sourced from the same cloned joints and gait timing as the editor', async () => {
  const a = new RosterModel(await read('C001'));
  try {
    const h = a.source.header;
    a.reshape({ ...neutral(), support: 8, length: 1.32 }, {}, new Map(), []);
    const { phases, clones } = a.mesh.geometry.userData.support;
    assert.equal(h.boneCount, 39);
    assert.equal(a.motion.rig.header.boneCount, 55);
    assert.equal(clones.length, 4);
    assert.deepEqual(phases, [1 / 3, 2 / 3, 1 / 3, 2 / 3]);
    const g = timing(h.walkFrames, h.runFrames, h.gaitCycles, false, [0, ...phases.slice(0, 2)]);
    assert.deepEqual(g, { period: 24, turns: 3, samples: 72, steps: [0, 8, 16] });
    assert.deepEqual(timing(135, 25, 2, true, [0, 0.5]).steps, [0, 6]);
  } finally {
    a.dispose();
  }
});
test('a picked skin point stays at the barycentric position of the same triangle during motion', async () => {
  const a = new RosterModel(await read('C001'));
  const p = new Probe(a);
  try {
    a.play('walk', 0.2);
    a.group.updateMatrixWorld(true);
    assert(p.pick(new T.Ray(new T.Vector3(8, 1.1, 0), new T.Vector3(-1, 0, 0))));
    const f = p.face;
    assert(Math.abs(p.weights.reduce((n, w) => n + w.w, 0) - 1) < 0.001);
    assert(p.patch.triangles.length > 3);
    const initial = p.position.clone();
    for (const t of [0.28, 0.46, 0.83]) {
      a.play('walk', t);
      a.group.updateMatrixWorld(true);
      p.update();
      const v = new T.Vector3();
      p.corners.forEach((x, i) => v.addScaledVector(x, p.bary[i]));
      assert(v.distanceTo(p.position) < 1e-6);
      assert(p.patch.sample(a).every((p) => Number.isFinite(p.x + p.y)));
      assert.equal(p.face, f);
    }
    assert(initial.distanceTo(p.position) > 0.00001);
  } finally {
    p.dispose();
    a.dispose();
  }
});
test('all 1500 storyboard frame cues have increasing motion time and stable camera values', () => {
  let t = -1;
  for (let i = 0; i < movieLength * 30; i++) {
    const q = cue(i / 30);
    assert(q.tempoTime > t);
    assert(q.zoom > 0.68 && q.zoom < 1.4 && Number.isFinite(q.yaw));
    assert.equal(layerOf(q.layer), q.layer);
    t = q.tempoTime;
  }
  assert.deepEqual(
    [0, 9, 12, 14, 46].map((t) => cue(t).specimen),
    ['eight', 'four', 'six', 'eight', 'spider'],
  );
});
test('diagram and scene are separated on both horizontal and vertical frames', () => {
  for (const [w, h] of [
    [1280, 800],
    [1080, 1920],
    [360, 580],
    [750, 286],
  ]) {
    const b = frameBox(w, h, false);
    assert(b.vw > 0 && b.vh > 0);
    assert(b.tall ? b.vh < b.dy : b.vw < b.dx);
    assert.equal(frameBox(w, h, true).aside, 0);
  }
});
