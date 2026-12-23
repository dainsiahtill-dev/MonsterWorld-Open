import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { actorReader } from '../packages/creature-runtime/src/actors.ts';
import { RosterModel } from '../packages/creature-runtime/src/model.ts';
import { readCreation } from '../packages/creature-runtime/src/document.ts';
import { CreatureHistory } from '../packages/creature-runtime/src/history.ts';
import {
  buildPartTemplate,
  calibratedFreeEmbed,
  duplicateFreeMountSubtree,
  nextFreeMountUid,
  propagateFreeMountDelta,
  removeFreeMountSubtree,
  syncMirrorPartner,
} from '../packages/creature-runtime/src/free-mount.ts';
import {
  bboxCenterSnapWidth,
  prefersMidline,
  resolveSurfaceSnap,
} from '../packages/creature-runtime/src/surface-snap.ts';

const catalog = JSON.parse(readFileSync('public/species/index.json', 'utf8'));
const read = actorReader(
  async (name) => Uint8Array.from(gunzipSync(readFileSync('public/species/' + name))).buffer,
);

test('V2: surface snap enforces midline strong snap vs bilateral mirror with zero-drift pose', () => {
  const axis = new T.Vector3(0, 1, 0);
  const width = bboxCenterSnapWidth(-0.2, 0.2);

  // Near X = 0 -> strong midline snap onto X = 0
  const centered = resolveSurfaceSnap(
    new T.Vector3(0.03, 1.2, 0.4),
    new T.Vector3(0.08, 0.9, 0.42).normalize(),
    axis,
    { width, scale: 1, preferMidline: prefersMidline('M01'), allowCenter: true },
    { parentCentered: true },
  );
  assert.equal(centered.centered, true);
  assert.equal(centered.point.x, 0);
  assert.equal(centered.mirrorPoint, undefined);

  // Far from X = 0 -> off-center with exact bilateral mirror partner
  const paired = resolveSurfaceSnap(
    new T.Vector3(0.32, 1.15, 0.2),
    new T.Vector3(0.75, 0.55, 0.2).normalize(),
    axis,
    { width, scale: 1, preferMidline: false, allowCenter: true },
    { parentCentered: true },
  );
  assert.equal(paired.centered, false);
  assert.ok(paired.mirrorPoint);
  assert(Math.abs(paired.mirrorPoint.x + paired.point.x) < 1e-6);
  assert(Math.abs(paired.mirrorNormal.x + paired.normal.x) < 1e-6);

  // Force asymmetric -> no mirror partner
  const asym = resolveSurfaceSnap(
    new T.Vector3(0.32, 1.15, 0.2),
    new T.Vector3(0.75, 0.55, 0.2).normalize(),
    axis,
    { width, scale: 1, preferMidline: false, allowCenter: true },
    { parentCentered: true, forceAsymmetric: true },
  );
  assert.equal(asym.centered, false);
  assert.equal(asym.mirrorPoint, undefined);
});

test('V2: drag-drop free mounts on C001 support MDP1 morphGain, rotation propagation, Alt subtree duplication, mirror sync and undo', async () => {
  const [hostData, donorData] = await Promise.all([read('C001'), read('C005')]);
  const actor = new RosterModel(hostData);
  const donors = new Map([['C005', donorData]]);
  const history = new CreatureHistory(32);

  const initialCreation = {
    schema: 'monsterworld.atlas/v2',
    id: 'C001',
    mode: 'rest',
    finish: 0,
    studioLight: false,
    edits: {},
    freeMounts: [],
    fur: true,
    color: '#ffae4e',
    mix: 0,
    gain: 1,
    strokes: [],
  };
  history.reset(initialCreation, '初始');

  // 1. Verify MDP1 morph channel visibly deforms geometry when morphGain changes
  const tmplBase = buildPartTemplate(donorData, 'W04', 0.1);
  const tmplMorphed = buildPartTemplate(donorData, 'W04', 1.2);
  assert.equal(tmplBase.hasMorphChannel, true);
  assert.notDeepEqual(tmplBase.geometry.attributes.position.array, tmplMorphed.geometry.attributes.position.array);
  tmplBase.geometry.dispose();
  tmplMorphed.geometry.dispose();

  // 2. Raycast host body surface to pick real bind-space drop site
  const hit = actor.pickBindSurface(new T.Ray(new T.Vector3(1.5, 1.35, 0.1), new T.Vector3(-1, 0, 0)));
  assert.ok(hit, 'expected ray hit on C001 lateral torso');
  const tmpl = buildPartTemplate(donorData, 'W04');
  const snapped = resolveSurfaceSnap(
    hit.point,
    hit.normal,
    tmpl.axis,
    { width: bboxCenterSnapWidth(-tmpl.widthX * 0.5, tmpl.widthX * 0.5), scale: 1, preferMidline: false, allowCenter: true },
    { parentCentered: true },
  );
  assert.equal(snapped.centered, false);
  assert.ok(snapped.mirrorPoint);
  const embed = calibratedFreeEmbed(hostData.header.span, tmpl.extent, 'W04');

  // Create bilateral pair + child organ mounted onto primary wing
  const pUid = nextFreeMountUid('wing');
  const mUid = nextFreeMountUid('wing');
  const childUid = nextFreeMountUid('crest');
  const mChildUid = nextFreeMountUid('crest');

  const mounts = [
    {
      uid: pUid,
      sourceId: 'C005',
      partCode: 'W04',
      donorSlot: tmpl.slotIndex,
      parentUid: 'body',
      mirrorUid: mUid,
      centered: false,
      mirrored: false,
      position: snapped.point.toArray(),
      normal: snapped.normal.toArray(),
      rotation: [snapped.rotation.x, snapped.rotation.y, snapped.rotation.z, snapped.rotation.w],
      scale: 0.9,
      morphGain: 0.4,
      embedDepth: embed,
    },
    {
      uid: mUid,
      sourceId: 'C005',
      partCode: 'W04',
      donorSlot: tmpl.slotIndex,
      parentUid: 'body',
      mirrorUid: pUid,
      centered: false,
      mirrored: true,
      position: snapped.mirrorPoint.toArray(),
      normal: snapped.mirrorNormal.toArray(),
      rotation: [
        snapped.mirrorRotation.x,
        snapped.mirrorRotation.y,
        snapped.mirrorRotation.z,
        snapped.mirrorRotation.w,
      ],
      scale: 0.9,
      morphGain: 0.4,
      embedDepth: embed,
    },
    {
      uid: childUid,
      sourceId: 'C001',
      partCode: 'K02',
      parentUid: pUid,
      mirrorUid: mChildUid,
      centered: false,
      mirrored: false,
      position: [snapped.point.x + 0.18, snapped.point.y + 0.12, snapped.point.z],
      normal: [0, 1, 0],
      rotation: [0, 0, 0, 1],
      scale: 0.65,
      morphGain: 0.25,
      embedDepth: -0.02,
    },
    {
      uid: mChildUid,
      sourceId: 'C001',
      partCode: 'K02',
      parentUid: mUid,
      mirrorUid: childUid,
      centered: false,
      mirrored: true,
      position: [-snapped.point.x - 0.18, snapped.point.y + 0.12, snapped.point.z],
      normal: [0, 1, 0],
      rotation: [0, 0, 0, 1],
      scale: 0.65,
      morphGain: 0.25,
      embedDepth: -0.02,
    },
  ];
  tmpl.geometry.dispose();

  actor.apply({}, donors, [], mounts);
  const ranges = actor.mesh.geometry.userData.freeMountRanges;
  assert.equal(ranges.length, 4);
  history.push({ ...initialCreation, freeMounts: structuredClone(mounts) }, '安装双翼与子角');

  // 3. Rotate parent wing -> child follows rigidly & mirror partner syncs!
  const beforePos = new T.Vector3(...mounts[0].position);
  const beforeQuat = new T.Quaternion(...mounts[0].rotation);
  const childBeforePos = new T.Vector3(...mounts[2].position);
  const deltaRot = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), 0.55);
  const afterQuat = beforeQuat.clone().premultiply(deltaRot).normalize();
  mounts[0].rotation = [afterQuat.x, afterQuat.y, afterQuat.z, afterQuat.w];
  propagateFreeMountDelta(mounts, pUid, beforePos, beforeQuat, beforePos, afterQuat);
  syncMirrorPartner(mounts[0], mounts[1]);
  const childAfterPos = new T.Vector3(...mounts[2].position);
  assert(childAfterPos.distanceTo(childBeforePos) > 0.04, 'child position must follow parent rotation');
  assert(
    Math.abs(childAfterPos.distanceTo(beforePos) - childBeforePos.distanceTo(beforePos)) < 1e-5,
    'rigid lever arm preserved during rotation',
  );

  // 4. Alt-drag deep subtree duplication clones parent + child + mirror pairs cleanly
  const dupPos = new T.Vector3(snapped.point.x, snapped.point.y + 0.05, snapped.point.z - 0.25);
  const dup = duplicateFreeMountSubtree(
    mounts,
    pUid,
    dupPos,
    snapped.normal,
    afterQuat,
    { pos: new T.Vector3(-dupPos.x, dupPos.y, dupPos.z), normal: snapped.mirrorNormal, quat: snapped.mirrorRotation },
  );
  assert.equal(dup.createdUids.length, 4);
  assert.equal(dup.next.length, 8);
  actor.apply({}, donors, [], dup.next);
  assert.equal(actor.mesh.geometry.userData.freeMountRanges.length, 8);

  // Verify animations remain completely finite with 8 mounted subtree parts
  for (const mode of ['rest', 'walk', 'run', 'dance']) {
    actor.play(mode, 0.41);
    assert(actor.skin.data.every(Number.isFinite));
  }

  // Verify JSON v2 validation & persistence round-trip
  const parsed = readCreation(catalog, JSON.parse(JSON.stringify({ ...initialCreation, freeMounts: dup.next })));
  assert.equal(parsed.freeMounts.length, 8);

  // 5. Delete duplicated subtree + undo restoration
  const afterDel = removeFreeMountSubtree(dup.next, dup.createdPrimaryUid);
  assert.equal(afterDel.length, 4);
  const undone = history.undo();
  assert.ok(undone);
  assert.equal(undone.state.freeMounts.length, 0);
  actor.apply({}, donors, [], undone.state.freeMounts);
  assert.equal(actor.mesh.geometry.userData.freeMountRanges.length, 0);

  actor.dispose();
});
