import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import * as T from 'three';
import { actorReader } from '../packages/creature-runtime/src/actors.ts';
import { RosterModel } from '../packages/creature-runtime/src/model.ts';
import {
  applyDisplayMeshMode,
  CoalescedAsyncPump,
  computeComplexityBudget,
} from '../packages/creature-runtime/src/engine-runtime.ts';

const loadPacket = actorReader(async (name) => {
  const bytes = readFileSync('public/species/' + name);
  const out = bytes[0] === 31 && bytes[1] === 139 ? gunzipSync(bytes) : bytes;
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
});

test('Taubin smoothing and QEM LOD1/LOD2 preserve all True GPU DQS & SkinPaint attributes cleanly', async () => {
  const c001 = await loadPacket('C001');
  const model = new RosterModel(c001);
  const nativeVerts = model.mesh.geometry.attributes.position.count;
  const nativeTris = model.mesh.geometry.index.count / 3;

  // Taubin smoothing keeps vertex/tri count and smooths normals
  model.setDisplayMeshMode('taubin');
  assert.equal(model.mesh.geometry.attributes.position.count, nativeVerts);
  assert.ok(model.mesh.geometry.attributes.mwJoint);
  assert.ok(model.mesh.geometry.attributes.mwWeight);
  assert.ok(model.mesh.geometry.attributes.mwRest);

  // QEM LOD1 reduces triangles cleanly while reprojecting skinning & paint attributes
  model.setDisplayMeshMode('lod1');
  const lod1Tris = model.mesh.geometry.index.count / 3;
  assert.ok(lod1Tris < nativeTris * 0.72, `LOD1 triangles (${lod1Tris}) must be reduced below 72% of ${nativeTris}`);
  assert.ok(lod1Tris > nativeTris * 0.35);
  for (const attrName of ['position', 'normal', 'color', 'mwJoint', 'mwWeight', 'mwRest', 'mwAxis', 'mwSurface']) {
    assert.ok(model.mesh.geometry.attributes[attrName], `LOD1 must preserve attribute ${attrName}`);
  }

  // QEM LOD2 reduces further
  model.setDisplayMeshMode('lod2');
  const lod2Tris = model.mesh.geometry.index.count / 3;
  assert.ok(lod2Tris < lod1Tris, `LOD2 (${lod2Tris}) must be lower than LOD1 (${lod1Tris})`);

  // Switching back to native restores exact original geometry
  model.setDisplayMeshMode('native');
  assert.equal(model.mesh.geometry.index.count / 3, nativeTris);
  model.dispose();
});

test('computeComplexityBudget classifies tiers accurately and CoalescedAsyncPump drops burst duplicates', async () => {
  const light = computeComplexityBudget({
    boneCount: 22,
    vertexCount: 4000,
    triangleCount: 6800,
    freeMountCount: 0,
    editCount: 0,
  });
  assert.equal(light.tier, 'light');
  assert.ok(light.summary.includes('22/128 骨'));

  const near = computeComplexityBudget({
    boneCount: 118,
    vertexCount: 44000,
    triangleCount: 72000,
    freeMountCount: 20,
    editCount: 8,
  });
  assert.equal(near.tier, 'near_limit');

  const seen = [];
  const pump = new CoalescedAsyncPump((val) => {
    seen.push(val);
  });
  pump.enqueue(1);
  pump.enqueue(2);
  pump.enqueue(3);
  await new Promise((r) => setTimeout(r, 15));
  assert.deepEqual(seen, [3]);
  assert.equal(pump.coalescedDrops, 2);
  assert.equal(pump.totalRuns, 1);
});

test('applyDisplayMeshMode on native returns identical BufferGeometry reference', () => {
  const g = new T.BoxGeometry(1, 1, 1);
  assert.equal(applyDisplayMeshMode(g, 'native'), g);
  g.dispose();
});
