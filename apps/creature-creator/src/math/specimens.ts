import * as T from 'three';
import { RosterModel, packet } from '../../../../packages/creature-runtime/src/model';
import { neutral } from '../../../../packages/creature-runtime/src/structure';
import { transformPointByDqsBone } from '../../../../packages/creature-runtime/src/TrueDqsPacker';
import { getFallbackNeutralClip } from '../../../../packages/creature-runtime/src/ProceduralNeutralClips';
import type { Mode } from '../../../../packages/creature-runtime/src/actors';
import { posed } from '../../../../packages/creature-runtime/src/skin';
import { createAnimal } from '../creature';
import { basic } from '../design';
import { loadSculpts, clear } from '../shape';
import { timing } from './analysis';

export type Foot = { end: number; chain: number[]; side: number; source: number; offset: number };
const points = (count: number) => Array.from({ length: count }, () => new T.Vector3());
export async function native(id: string, count: number, length?: number) {
  const source = await packet(id);
  const a = new RosterModel(source);
  try {
    const natural = a.legs.length;
    if (count && count !== natural && natural) {
      const s = neutral();
      s.support = count;
      s.length = length ?? (count > natural ? Math.min(1.36, 1 + 0.08 * (count - natural)) : 1);
      if (id === 'C001' && count === 8) s.limbs[2][0] = 0.075;
      a.reshape(s, {}, new Map(), []);
    } else if (length && length !== 1) a.reshape({ ...neutral(), length }, {}, new Map(), []);
    const g = a.mesh.geometry;
    const extra = g.userData.support as { clones: [number, number][][]; phases: number[] } | undefined;
    const joints = points(a.motion.rig.header.boneCount);
    const feet: Foot[] = a.legs.map((t) => {
      const c = extra?.clones.findIndex((set) => set.some(([_, b]) => t.bone === b)) ?? -1;
      const src = extra?.clones[c]?.find(([_, b]) => b === t.bone)?.[0] ?? t.bone;
      return {
        end: t.bone,
        chain: [...(t.chain ?? []), t.bone],
        side: t.x < 0 ? -1 : 1,
        source: src,
        offset: extra?.phases[c] ?? 0,
      };
    });
    const h = a.data.header;
    function play(mode: Mode, t: number) {
      a.play(mode, t);
      a.group.updateMatrixWorld(true);
      for (let i = 0; i < joints.length; i++) {
        a.motion.point(i, joints[i]);
        joints[i].applyMatrix4(a.mesh.matrixWorld);
      }
    }
    play('walk', 0);
    return {
      id,
      natural,
      group: a.group,
      mesh: a.mesh,
      skin: a.skin,
      fur: a.fur,
      joints,
      feet,
      links: a.rig.links,
      play,
      baseBones: source.header.boneCount,
      duration: (mode: Mode) => a.motion.duration(mode),
      clock: (running: boolean, offsets: number[]) =>
        timing(h.walkFrames, h.runFrames || 0, h.gaitCycles, running, offsets),
      dispose: () => a.dispose(),
      field: undefined,
    };
  } catch (err) {
    a.dispose();
    throw err;
  }
}

let sculpts: Promise<void> | undefined;
export async function parametric(count: number, height: number) {
  await (sculpts ??= loadSculpts().catch((e) => {
    sculpts = undefined;
    throw e;
  }));
  const group = new T.Group();
  const a = createAnimal(group, {
    ...basic,
    legs: count || 4,
    colour: 1,
    height,
    pattern: 3,
    fur: true,
    length: count > 4 ? 1.26 : 1.03,
    parts: ['ears', 'tail', 'tuft'],
  });
  const { field, mesh, skin, down } = a.coat;
  const feet: Foot[] = field.limbs.map((l, i) => ({
    end: 4 + i * 3,
    chain: [2 + i * 3, 3 + i * 3, 4 + i * 3],
    side: l.slot.side,
    source: 4 + i * 3,
    offset: l.slot.phase,
  }));
  const joints = points(feet.length * 3 + 2);
  const links = [0, 1, ...feet.flatMap(({ chain: [a, b, c] }) => [0, a, a, b, b, c])];
  const { body, head } = a;
  const play = (mode: Mode, t: number) => {
    const gait = mode === 'walk' || mode === 'run';
    const cycles = gait ? t * (mode === 'walk' ? 1.28 : 1.95) : 0;
    a.pose(
      t,
      cycles,
      gait ? 1 : 0,
      false,
      0,
      gait || mode === 'rest' || mode === 'pose' ? 'walk' : mode,
      t,
    );
    group.updateMatrixWorld(true);
    body.getWorldPosition(joints[0]);
    head.getWorldPosition(joints[1]);
    field.limbs.forEach(({ a, middle, foot }, i) => {
      [a, middle, foot].forEach((p, j) => {
        const b = 2 + i * 3 + j;
        transformPointByDqsBone(skin.data, b, p.x, p.y, p.z, joints[b]);
        joints[b].applyMatrix4(mesh.matrixWorld);
      });
    });
  };
  play('walk', 0);
  return {
    id: 'DIY',
    natural: 4,
    baseBones: joints.length,
    group,
    mesh,
    skin,
    fur: down,
    joints,
    feet,
    links,
    play,
    field,
    duration: (mode: Mode) =>
      mode === 'walk'
        ? 1 / 1.28
        : mode === 'run'
          ? 1 / 1.95
          : mode === 'rest' || mode === 'pose'
            ? 3.16
            : getFallbackNeutralClip(mode)!.durationSec,
    clock: (_running: boolean, offsets: number[]) => ({ period: 1, samples: 0, turns: 1, steps: offsets }),
    dispose: () => {
      group.removeFromParent();
      a.dispose();
      clear(group);
    },
  };
}
export type Specimen = Awaited<ReturnType<typeof native>> | Awaited<ReturnType<typeof parametric>>;
export function frameBounds(s: Specimen) {
  const g = s.mesh.geometry;
  const p = posed(g, s.skin.data, new Float32Array(g.attributes.position.count * 3));
  const b = new T.Box3(),
    v = new T.Vector3();
  // Removed limbs can leave unreferenced vertices in the source buffer.
  for (const i of g.index!.array) b.expandByPoint(v.fromArray(p, i * 3));
  b.applyMatrix4(s.mesh.matrixWorld);
  const size = b.getSize(v);
  return { center: b.getCenter(new T.Vector3()), size, span: Math.max(size.x, size.y, size.z) };
}
// Group a limb with the actual cloned chains of the same source. The
// poster's three markers are not three arbitrary legs from an array.
export function family(s: Specimen, side: number) {
  const front = s.feet.filter((f) => f.side === side);
  const options = front.length ? front : s.feet;
  const src = options.find((f) => f.offset > 0 && f.source !== f.end);
  if (!src) return options;
  return options.filter((f) => f.source === src.source).sort((a, b) => a.offset - b.offset);
}
