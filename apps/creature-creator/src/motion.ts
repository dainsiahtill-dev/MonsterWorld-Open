import * as T from 'three';
import type { Field } from './field';
import { hipHeight, type Design } from './design';
import { face } from './skin';
import { V } from './shape';
import { analyzeCreatureRig } from '../../../packages/creature-runtime/src/NeutralRigAnalyzer';
import {
  applyNeutralActionToDqsPalette,
  sampleNeutralActionFrame,
} from '../../../packages/creature-runtime/src/NeutralPoseSolver';
import { getFallbackNeutralClip } from '../../../packages/creature-runtime/src/ProceduralNeutralClips';
import {
  createIdentityDqsPaletteBuffer,
  transformPointByDqsBone,
} from '../../../packages/creature-runtime/src/TrueDqsPacker';
import type { NeutralId } from '../../../packages/creature-runtime/src/NeutralTypes';
import { solveTwoBoneIK } from '../../../packages/dqs-ik-gait/src/IKSolvers';

export type Action = NeutralId | 'walk';
// The anatomical landmarks are taken from this exact SDF bind, not a
// quadruped template. Neutral targets feed the regular two-bone leg solver.
export function buildMotion(d: Design, field: Field) {
  const height = hipHeight(d),
    center = V(0, height, 0),
    skull = face(d).add(center);
  const points = [center, skull];
  const tags = field.limbs.map((l, i) => {
    const first = 2 + 3 * i;
    points.push(...[l.a, l.middle, l.foot].map((p) => p.clone().add(center)));
    return { bone: first + 2, x: l.foot.x, z: l.foot.z, side: l.slot.side, chain: [first, first + 1] };
  });
  const skeleton = analyzeCreatureRig(
    {
      id: 'studio',
      height: height + 0.49 + d.lift + 0.715,
      boneCount: points.length,
      span: 3.1 * d.length,
      minPos: field.boundsMin,
      maxPos: field.boundsMax,
      mouthBone: 1,
      mouthRest: skull
        .clone()
        .add(V(0, -0.18, 0.89))
        .toArray(),
      rigTags: { spineBones: [0], headBones: [1], footBones: tags, secondaryBones: [] },
    },
    points.flatMap((p) => p.toArray()),
  );
  const q = createIdentityDqsPaletteBuffer(),
    row = new Float32Array(46);
  function world(i: number) {
    const p = points[i],
      out = V();
    transformPointByDqsBone(q, i, p.x, p.y, p.z, out);
    return out;
  }
  return (action: NeutralId, time: number, body: T.Group, head: T.Group) => {
    const clip = getFallbackNeutralClip(action)!;
    const phase = (time / clip.durationSec) % 1;
    const result = applyNeutralActionToDqsPalette(skeleton, clip, phase, q);
    sampleNeutralActionFrame(clip, phase, row);
    body.position.copy(world(0));
    body.quaternion.fromArray(q, 0).normalize();
    const inv = body.quaternion.clone().invert();
    head.quaternion.fromArray(q, 8).normalize().premultiply(inv);
    const location = world(1).sub(body.position).applyQuaternion(inv);
    const free = clip.rootMode === 'freebody' && action !== 'death' && action !== 'sleep';
    function leg(i: number, slot: Field['limbs'][number]['slot'], anchor: T.Vector3) {
      const end = world(4 + 3 * i);
      const bend = slot.side * (d.legs > 4 ? 1.1 : 0.49);
      const pole = V(bend, d.legs > 4 ? 0.56 : 0, slot.place > 0.1 ? -0.8 : 0.8)
        .applyQuaternion(body.quaternion)
        .add(anchor);
      const ik = solveTwoBoneIK(anchor, end, pole, slot.total * 0.51, slot.total * 0.49);
      return { ...ik, contact: !free && end.y <= points[4 + 3 * i].y + 0.04 };
    }
    return { location, leg, free, phase, ear: row[43], ...result };
  };
}
