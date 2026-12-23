import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import * as T from 'three';
import { actorReader } from '../packages/creature-runtime/src/actors.ts';
import { RosterModel } from '../packages/creature-runtime/src/model.ts';
import { readCreation } from '../packages/creature-runtime/src/document.ts';
import {
  defaultFurStyle,
  defaultSkinLayers,
  MATERIAL_PRESETS,
  blendMountedRootTissue,
} from '../packages/creature-runtime/src/skinpaint-layers.ts';
import { TestDriveArenaRuntime } from '../packages/creature-runtime/src/arena-runtime.ts';
import { neutral } from '../packages/creature-runtime/src/structure.ts';
import { defaultSpineGraph, extendSpineTip } from '../packages/creature-runtime/src/spine-graph.ts';
import { buildPartTemplate, calibratedFreeEmbed, nextFreeMountUid } from '../packages/creature-runtime/src/free-mount.ts';

const catalog = JSON.parse(readFileSync('public/species/index.json', 'utf8'));
const loadPacket = actorReader(async (name) => {
  const bytes = readFileSync('public/species/' + name);
  const out = bytes[0] === 31 && bytes[1] === 139 ? gunzipSync(bytes) : bytes;
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
});

test('Multi-layer SkinPaint (base/coat/detail/region/PBR) persists across WASM spine rebuild & keeps eyeballs clean', async () => {
  const c001 = await loadPacket('C001');
  const model = new RosterModel(c001);
  const beforeColors = Float32Array.from(model.mesh.geometry.attributes.color.array);
  const surf = model.mesh.geometry.attributes.mwSurface;

  const layers = {
    ...defaultSkinLayers(),
    baseColor: '#cc6b2d',
    baseStrength: 0.45,
    coatPattern: 'turing',
    coatColor: '#1b3847',
    coatStrength: 0.72,
    coatScale: 1.5,
    detailPattern: 'scales',
    detailColor: '#fff5d1',
    detailStrength: 0.35,
    regionMask: 'all',
    materialPreset: 'crystal',
  };
  model.setSkinLayers(layers, []);

  assert.equal(model.coat.m.roughness, MATERIAL_PRESETS.crystal.roughness);
  assert.equal(model.coat.m.metalness, MATERIAL_PRESETS.crystal.metalness);
  const afterColors = Float32Array.from(model.mesh.geometry.attributes.color.array);

  let changedBodyVerts = 0;
  let eyeChecked = 0;
  for (let i = 0; i < surf.count; i++) {
    const isEye = Math.abs(surf.getX(i) - 1) < 0.4;
    const diff =
      Math.abs(afterColors[i * 3] - beforeColors[i * 3]) +
      Math.abs(afterColors[i * 3 + 1] - beforeColors[i * 3 + 1]) +
      Math.abs(afterColors[i * 3 + 2] - beforeColors[i * 3 + 2]);
    if (isEye) {
      eyeChecked++;
      assert.ok(diff < 1e-5, 'Eye vertex must never be overwritten by SkinPaint layers');
    } else if (diff > 0.02) {
      changedBodyVerts++;
    }
  }
  assert.ok(eyeChecked > 0, 'C001 should have eye vertices verified');
  assert.ok(changedBodyVerts > 500, 'Layered SkinPaint should visibly modify body dermis');

  // Now trigger a WASM implicit spine rebuild and verify layered SkinPaint & PBR preset survive
  const graph = extendSpineTip(defaultSpineGraph(model.frame.spine.length), 'tail', model.frame).nodes;
  const s = neutral();
  s.spineGraph = graph;
  s.implicitBody = true;
  model.reshape(s, {}, new Map(), [], []);
  assert.equal(model.isImplicitCore, true);
  assert.equal(model.coat.m.metalness, MATERIAL_PRESETS.crystal.metalness);
  assert.equal(model.skinLayers.coatPattern, 'turing');

  model.dispose();
});

test('Fur styles (plush/short/feather + clumping + combBias + density) customize strand geometry cleanly', async () => {
  const c001 = await loadPacket('C001');
  const model = new RosterModel(c001);

  model.setFur(true, {
    ...defaultFurStyle(),
    style: 'plush',
    lengthScale: 1.5,
    densityScale: 1.0,
    clumping: 0.65,
    combBias: 0.4,
    lodScale: 0.85,
  });
  assert.ok(model.fur && model.fur.count > 100);
  const plushCount = model.fur.count;

  model.setFur(true, {
    ...defaultFurStyle(),
    style: 'short',
    lengthScale: 0.7,
    densityScale: 0.5,
    clumping: 0.1,
    combBias: -0.3,
    lodScale: 0.7,
  });
  assert.ok(model.fur && model.fur.count < plushCount, 'Reducing densityScale must thin hair strand count');
  assert.ok(model.fur.count > 50);

  model.dispose();
});

test('Mounted root tissue blending smoothly interpolates proximal skirt & dynamic gait clearance checks walk/run', async () => {
  const c001 = await loadPacket('C001');
  const model = new RosterModel(c001);
  const tmpl = buildPartTemplate(c001, 'K02');
  const mount = {
    uid: nextFreeMountUid('t'),
    sourceId: 'C001',
    partCode: 'K02',
    donorSlot: tmpl.slotIndex,
    parentUid: 'body',
    centered: true,
    mirrored: false,
    position: [0, c001.header.maxPos[1] * 0.65, c001.header.maxPos[2] * 0.2],
    normal: [0, 1, 0],
    rotation: [0, 0, 0, 1],
    scale: 1,
    morphGain: 0.25,
    embedDepth: calibratedFreeEmbed(c001.header.span, tmpl.extent, 'K02'),
  };
  tmpl.geometry.dispose();

  model.apply({}, new Map([['C001', c001]]), [], [mount]);
  assert.ok(model.mesh.geometry.attributes.position.count > c001.header.vertCount);

  // Verify blendMountedRootTissue runs safely and produces finite colors/normals
  blendMountedRootTissue(
    model.mesh.geometry,
    c001.header.vertCount,
    c001.header.surface.coreCount,
    c001.header.span * 0.05,
  );
  const cols = model.mesh.geometry.attributes.color.array;
  for (let i = c001.header.vertCount * 3; i < cols.length; i++) {
    assert.ok(Number.isFinite(cols[i]));
  }

  // Dynamic gait clearance across walk & run phases
  const report = model.checkDynamicClearance(['walk', 'run']);
  assert.equal(report.phasesChecked, 8);
  assert.equal(report.passed, true);
  assert.ok(report.maxPenetration <= 0.25);

  model.dispose();
});

test('TestDriveArenaRuntime click-to-walk arrives accurately, supports WASD+Shift sprint, AI wander, and whistle', () => {
  const arena = new TestDriveArenaRuntime({ arenaRadius: 10 });

  // 1. Click-to-walk far target -> should run, then walk, then arrive within 0.16m
  arena.setWalkTarget(5.5, 3.0);
  let sawRun = false;
  let arrived = false;
  for (let i = 0; i < 400; i++) {
    const res = arena.step(0.033, 0);
    if (res.mode === 'run') sawRun = true;
    if (res.arrived) {
      arrived = true;
      break;
    }
  }
  assert.equal(sawRun, true, 'Long click-to-walk distance should transition into run');
  assert.equal(arrived, true, 'Creature must reach clicked beacon');
  assert.ok(Math.hypot(arena.state.x - 5.5, arena.state.z - 3.0) < 0.2);

  // 2. WASD + Shift sprint
  arena.setManualInput(1, 0, true);
  let moved = 0;
  const startX = arena.state.x,
    startZ = arena.state.z;
  for (let i = 0; i < 45; i++) {
    const res = arena.step(0.033, 0);
    if (i > 20) assert.equal(res.mode, 'run');
  }
  moved = Math.hypot(arena.state.x - startX, arena.state.z - startZ);
  assert.ok(moved > 2.5, 'WASD + Shift sprint should move creature briskly');
  arena.setManualInput(0, 0, false);

  // 3. Whistle sonic pulse + happy response
  arena.triggerWhistle(0, 0);
  const wRes = arena.step(0.033, 0);
  assert.equal(wRes.mode, 'happy');
  assert.ok(wRes.whistlePulse > 0.8);

  // 4. AI wander assigns waypoint automatically
  arena.reset();
  arena.setWander(true);
  let gotWaypoint = false;
  for (let i = 0; i < 30; i++) {
    const res = arena.step(0.05, 0);
    if (res.hasTarget) {
      gotWaypoint = true;
      break;
    }
  }
  assert.equal(gotWaypoint, true, 'AI wander must schedule autonomous waypoints');
  arena.dispose();
});

test('v2 Creation schema validates & round-trips skinLayers and furStyle cleanly', () => {
  const doc = {
    schema: 'monsterworld.atlas/v2',
    id: 'C001',
    mode: 'walk',
    finish: 0,
    studioLight: false,
    edits: {},
    freeMounts: [],
    fur: true,
    furStyle: {
      style: 'mane',
      lengthScale: 1.4,
      densityScale: 0.9,
      clumping: 0.5,
      combBias: 0.2,
      lodScale: 0.85,
    },
    skinLayers: {
      ...defaultSkinLayers(),
      coatPattern: 'stripes',
      coatStrength: 0.65,
      materialPreset: 'biolum',
    },
    color: '#ffae4e',
    mix: 0,
    gain: 1,
    strokes: [],
  };
  const parsed = readCreation(catalog, JSON.parse(JSON.stringify(doc)));
  assert.equal(parsed.skinLayers?.coatPattern, 'stripes');
  assert.equal(parsed.skinLayers?.materialPreset, 'biolum');
  assert.equal(parsed.furStyle?.style, 'mane');

  // Invalid material preset rejected
  assert.throws(() =>
    readCreation(catalog, {
      ...doc,
      skinLayers: { ...doc.skinLayers, materialPreset: 'invalid_preset' },
    }),
  );
  // Invalid fur length rejected
  assert.throws(() =>
    readCreation(catalog, {
      ...doc,
      furStyle: { ...doc.furStyle, lengthScale: 9.9 },
    }),
  );
});
