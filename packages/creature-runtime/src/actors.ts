import {
  readCreatureDocument,
  readDocumentPart,
  type CreatureDocument,
  type DocumentPart,
} from './CreatureDocument';
import {
  NeutralMotion,
  NEUTRAL_ACTIONS,
  type NeutralId,
  type NeutralMotionBodyHeader,
} from './NeutralMotion';
import { footClearance } from './clearance';
import { computeSpeciesBonePivots } from './pivots';
import { getFallbackNeutralClip } from './ProceduralNeutralClips';
import {
  blendDqsFramesIntoPalette,
  createIdentityDqsPaletteBuffer,
  seatWingPalettes,
  transformPointByDqsBone,
} from './TrueDqsPacker';
export interface Catalog {
  actors: {
    id: string;
    name: string;
    family: string;
    legs: number;
    mounts: number;
    parts: string[];
    sockets: Record<string, number>;
  }[];
  parts: Record<string, { name: string; category: string }>;
}
export type Header = CreatureDocument &
  NeutralMotionBodyHeader & {
    surface: { coreCount: number };
    gaitCycles: number;
    walkDistance: number;
    runDistance: number;
  };
export type Packet = Awaited<ReturnType<typeof readCreatureDocument<Header>>>;
export type Mode = 'rest' | 'walk' | 'run' | 'pose' | NeutralId;
export const modes: [Mode, string][] = [
  ['rest', '呼吸'],
  ['walk', '行走'],
  ['run', '奔跑'],
  ['pose', '招牌动作'],
  ...NEUTRAL_ACTIONS.map((m) => [m[1], m[2]] as [Mode, string]),
];
export function actorReader(read: (path: string) => Promise<ArrayBuffer>) {
  const cache = new Map<string, Promise<DocumentPart>>();
  return async (id: string) => {
    if (!/^[NCF]\d{3}$/.test(id)) throw Error('Invalid specimen identifier');
    return readCreatureDocument<Header>(id, await read(id + '.bin'), async (key) => {
      if (!cache.has(key)) {
        if (cache.size >= 64) cache.delete(cache.keys().next().value!);
        const request = read('parts/' + key + '.bin').then(readDocumentPart);
        request.catch(() => cache.delete(key));
        cache.set(key, request);
      }
      return cache.get(key)!;
    });
  };
}
export function motionTrack(
  data: Packet,
  bind?: { palette: Float32Array; native?: (p: Float32Array, m: Mode) => void; pivots?: Float32Array },
) {
  const { header: h, positions, bones, weights, tracks } = data;
  const pivots = bind?.pivots ?? computeSpeciesBonePivots(h, positions, bones, weights);
  const rig = new NeutralMotion(h, pivots, positions, bones, weights);
  const stride = 8 * h.boneCount,
    n = h.restFrames,
    r = h.runFrames || 0,
    w = h.walkFrames - r;
  const set = [
    tracks.subarray(0, n * stride),
    tracks.subarray(n * stride, (n + w) * stride),
    tracks.subarray((n + w) * stride, (n + h.walkFrames) * stride),
    tracks.subarray((n + h.walkFrames) * stride),
  ];
  const palette = bind?.palette ?? createIdentityDqsPaletteBuffer();
  const safeFeet = footClearance(data);
  let corrections = 0;
  function pose(mode: Mode, phase: number) {
    const i = ['rest', 'walk', 'run', 'pose'].indexOf(mode);
    const clip = i < 0 ? getFallbackNeutralClip(mode as NeutralId) : null;
    if (i < 0 && !clip) throw Error('Unknown action: ' + mode);
    const looping = !clip || clip.loop;
    const p = looping ? ((phase % 1) + 1) % 1 : Math.max(0, Math.min(1, phase));
    const frame = clip ? rig.sample(clip, p).data : set[i === 2 && !r ? 1 : i];
    const count = frame.length / stride,
      step = p * (looping ? count : count - 1);
    const a = Math.min(count - 1, Math.floor(step));
    blendDqsFramesIntoPalette(frame, h.boneCount, a, (a + 1) % count, step - a, palette);
    if (clip) rig.applyFinalNeutralConstraints(palette, clip);
    else {
      bind?.native?.(palette, mode);
      seatWingPalettes(palette, h.rigTags?.wingSockets);
    }
    corrections =
      bind?.native && mode !== 'death' && mode !== 'swim' && mode !== 'hover_flap'
        ? safeFeet(palette, pivots)
        : 0;
    return palette;
  }
  function duration(mode: Mode) {
    if (mode === 'rest') return 3.16;
    if (mode === 'walk') return (h.gaitCycles || 1) * 0.85;
    if (mode === 'run') return (h.gaitCycles || 1) * 0.53;
    if (mode === 'pose') return 1.62;
    return getFallbackNeutralClip(mode)!.durationSec;
  }
  function point(bone: number, point = { x: 0, y: 0, z: 0 }) {
    transformPointByDqsBone(
      palette,
      bone,
      pivots[3 * bone],
      pivots[3 * bone + 1],
      pivots[3 * bone + 2],
      point,
    );
    return point;
  }
  return {
    pose,
    duration,
    palette,
    rig,
    point,
    pivots,
    settleFeet: () => safeFeet(palette, pivots),
    get corrections() {
      return corrections;
    },
  };
}
export function chains(h: Header) {
  const seen = new Set<number>();
  return (h.rigTags?.footBones ?? []).filter((b) => {
    const key = b.chain?.[0] ?? b.bone;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
