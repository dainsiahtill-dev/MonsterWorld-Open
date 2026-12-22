import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { readFileSync } from 'node:fs';
import {
  basic,
  specimens,
  legSlot,
  legPose,
  hipHeight,
  counts,
  groundLift,
  validate,
  genome,
} from '../apps/creature-creator/src/design.ts';
import { decodeLifeGenomeCode, encodeLifeGenomeCode } from '../packages/life-protocol/src/index.ts';

test('one, two, four, six and eight legs solve with finite bone lengths throughout the stride', () => {
  for (const n of counts)
    for (const balance of [0, 0.27, -0.27]) {
      const d = { ...basic, legs: n, balance, length: n === 8 ? 1.4 : 1 };
      const slots = Array.from({ length: n }, (_, i) => legSlot(d, i));
      let smallest = n,
        largest = 0;
      for (let i = 0; i < 120; i++) {
        let planted = 0;
        for (const s of slots) {
          const t = i / 120;
          const r = s.hip.clone().add(new Vector3(0, hipHeight(d) + groundLift(d, t), 0));
          const q = legPose(d, s, r, t, 1);
          assert.ok(Math.abs(q.mid.distanceTo(q.root) - s.total * 0.51) < 0.00001);
          assert.ok(Math.abs(q.mid.distanceTo(q.end) - s.total * 0.49) < 0.00001);
          if (q.contact) planted++;
        }
        smallest = Math.min(smallest, planted);
        largest = Math.max(largest, planted);
      }
      assert.equal(smallest, n === 1 ? 0 : n / 2);
      assert.equal(largest, n);
    }
});
test('mirror groups never lift four neighbouring feet together', () => {
  const d = { ...basic, legs: 8 };
  const phase = Array.from({ length: 8 }, (_, i) => legSlot(d, i).phase);
  assert.deepEqual(phase, [0, 0.5, 0.5, 0, 0, 0.5, 0.5, 0]);
});
test('malformed, duplicate and out of range fields cannot create arbitrary meshes', () => {
  for (const invalid of [
    { legs: 3 },
    { legs: NaN },
    { colour: -1 },
    { pattern: 47 },
    { parts: ['unknown'] },
    { height: Infinity },
  ]) {
    assert.throws(() => validate({ ...basic, ...invalid }));
  }
  assert.deepEqual(validate({ ...basic, parts: ['wings', 'wings'], length: 52 }).parts, ['wings']);
  assert.equal(validate({ ...basic, length: 52 }).length, 1.63);
});
test('LifeGenome stores three nodes per leg and roundtrips its card code', () => {
  for (const d of specimens) {
    const dna = genome(d);
    assert.equal(dna.skeleton.nodes.length, 3 + 3 * d.legs);
    assert.equal(dna.organs.length, d.parts.length);
    const copy = decodeLifeGenomeCode(encodeLifeGenomeCode(dna));
    assert.equal(copy.skeleton.nodes.length, dna.skeleton.nodes.length);
  }
});
test('saved examples are importable', () => {
  for (const name of ['octo', 'tide', 'uneven']) {
    const data = JSON.parse(readFileSync(new URL('../examples/' + name + '.json', import.meta.url)));
    assert.deepEqual(validate(data.creature), data.creature);
  }
});
