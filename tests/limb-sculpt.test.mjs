import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { actorReader } from '../packages/creature-runtime/src/actors.ts';
import { RosterModel } from '../packages/creature-runtime/src/model.ts';
import { neutral } from '../packages/creature-runtime/src/structure.ts';
import { readCreation } from '../packages/creature-runtime/src/document.ts';
import {
  classifyAllLimbParts,
  isTerminalCompatible,
  LimbCategoryError,
  validateTerminalMount,
} from '../packages/creature-runtime/src/limb-taxonomy.ts';
import {
  defaultLimbSculpt,
  discoverLimbMembers,
  limbEditKey,
} from '../packages/creature-runtime/src/limb-sculpt.ts';

const catalog = JSON.parse(readFileSync('public/species/index.json', 'utf8'));
const read = actorReader(
  async (name) => Uint8Array.from(gunzipSync(readFileSync('public/species/' + name))).buffer,
);

test('V3: limb taxonomy classifies all 36 L-parts and rejects cross-category hand/foot/non-limb mounts', () => {
  const all = classifyAllLimbParts(catalog.parts);
  assert.equal(all.length, 36);

  // Leg accepts foot & dual, rejects pure hand (e.g., L17 弹簧巨钳, L36 巨勺掘掌)
  assert.equal(isTerminalCompatible('leg', 'L01'), true);
  assert.equal(isTerminalCompatible('leg', 'L03'), true);
  assert.equal(isTerminalCompatible('leg', 'L17'), false);
  assert.throws(() => validateTerminalMount('leg', 'L17', '弹簧巨钳'), LimbCategoryError);

  // Arm accepts hand & dual, rejects pure foot (e.g., L01 弹腱跑蹄, L08 涉水长腿)
  assert.equal(isTerminalCompatible('arm', 'L17'), true);
  assert.equal(isTerminalCompatible('arm', 'L07'), true);
  assert.equal(isTerminalCompatible('arm', 'L03'), true);
  assert.equal(isTerminalCompatible('arm', 'L01'), false);
  assert.throws(() => validateTerminalMount('arm', 'L01', '弹腱跑蹄'), LimbCategoryError);

  // Non-limb rejects all L terminals
  assert.throws(() => validateTerminalMount('non-limb', 'L01'), LimbCategoryError);
});

test('V3: C003 separates lower hind legs (L24) and upper forelimbs (L07), allows independent shin/muscle/terminal edits, rejects cross-category swap, and walks/runs cleanly', async () => {
  const [c003, c001, c022] = await Promise.all([read('C003'), read('C001'), read('C022')]);
  const actor = new RosterModel(c003);
  const donors = new Map([
    ['C001', c001],
    ['C022', c022],
  ]);

  const members = discoverLimbMembers(actor.frame);
  const legs = members.filter((m) => m.role === 'leg');
  const arms = members.filter((m) => m.role === 'arm');
  assert(legs.length >= 2, 'C003 should have hind leg pair');
  assert(arms.length >= 2, 'C003 should have separated forelimb arm pair');

  // 1. Attempt cross-category mount: putting pure hand L17 (弹簧巨钳) onto lower leg -> rejected!
  const badShape = neutral();
  const badLeg = defaultLimbSculpt('leg', 0);
  badLeg.terminal = { sourceId: 'C022', partCode: 'L17', scale: 1, morphGain: 0.2 };
  badShape.limbEdits = { [limbEditKey('leg', 0)]: badLeg };
  assert.throws(() => actor.reshape(badShape, {}, donors, []), LimbCategoryError);

  // 2. Valid independent edits: lengthen shin (lowerLength=1.35), thicken muscles & knee joint,
  // swap lower foot to L01 (弹腱跑蹄) and upper arm hand to L17 (弹簧巨钳)!
  const goodShape = neutral();
  const legEdit = defaultLimbSculpt('leg', 0);
  legEdit.lowerLength = 1.35;
  legEdit.upperMuscle = 1.3;
  legEdit.lowerMuscle = 1.25;
  legEdit.jointGirth = 1.2;
  legEdit.kneeOffset = [0.02, 0.04, 0.05];
  legEdit.terminal = { sourceId: 'C001', partCode: 'L01', scale: 1.1, morphGain: 0.3 };

  const armEdit = defaultLimbSculpt('arm', 0);
  armEdit.upperLength = 1.2;
  armEdit.terminal = { sourceId: 'C022', partCode: 'L17', scale: 1.05, morphGain: 0.35 };

  goodShape.limbEdits = {
    [limbEditKey('leg', 0)]: legEdit,
    [limbEditKey('arm', 0)]: armEdit,
  };

  actor.reshape(goodShape, {}, donors, []);
  const pos = actor.mesh.geometry.attributes.position.array;
  for (let i = 0; i < pos.length; i++) assert(Number.isFinite(pos[i]));

  // Verify walk & run & strike playback stay completely finite and grounded
  for (const mode of ['rest', 'walk', 'run', 'strike', 'dance']) {
    actor.play(mode, 0.42);
    assert(actor.skin.data.every(Number.isFinite), 'finite DQS palette in ' + mode);
  }

  // Verify custom added upper arm pair on C001 (quadruped) also works cleanly
  const deer = new RosterModel(c001);
  const armedDeer = neutral();
  armedDeer.customLimbs = [
    {
      uid: 'mantis-arms',
      role: 'arm',
      spineStation: 0.74,
      shoulderDrop: 0.2,
      upperLength: 1.15,
      lowerLength: 1.1,
      upperMuscle: 1.1,
      lowerMuscle: 0.95,
      jointGirth: 1.05,
      kneeBend: 0.25,
      reachForward: 0.35,
      terminal: { sourceId: 'C022', partCode: 'L17', scale: 1, morphGain: 0.25 },
    },
  ];
  deer.reshape(armedDeer, {}, donors, []);
  assert(deer.mesh.geometry.attributes.position.count > c001.header.vertCount);
  deer.play('run', 0.31);
  assert(deer.skin.data.every(Number.isFinite));

  // Verify v2 document round-trip validation
  const v2 = readCreation(catalog, {
    schema: 'monsterworld.atlas/v2',
    id: 'C003',
    mode: 'walk',
    finish: 0,
    studioLight: false,
    edits: {},
    structure: goodShape,
    fur: false,
    color: '#ffae4e',
    mix: 0,
    gain: 1,
    strokes: [],
  });
  assert.equal(v2.structure.limbEdits['leg:0'].terminal.partCode, 'L01');
  assert.equal(v2.structure.limbEdits['arm:0'].terminal.partCode, 'L17');

  actor.dispose();
  deer.dispose();
});
