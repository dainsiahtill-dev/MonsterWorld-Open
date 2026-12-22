import { Vector3 } from 'three';
import { fnv1a32 } from '../../../packages/engine-math/src/Hash';
import { computeMultiLegPhaseOffset01, sampleGaitCycle } from '../../../packages/engine-math/src/Gait';
import { solveTwoBoneIK } from '../../../packages/engine-math/src/IKSolvers';
import {
  sanitizeLifeGenome,
  type LifeSkeletonNodeV1,
} from '../../../packages/life-protocol/src/LifeGenome';

export const palettes = [
  ['柿子糖', '#e7592c', '#ffae3a', '#ffebbc', '#264452', '#2fdbc5'],
  ['湖水蓝', '#147da5', '#55d9cd', '#e0fff2', '#20265c', '#ffbc47'],
  ['薄荷芽', '#1ba079', '#abe967', '#fff4bb', '#12415d', '#ffc142'],
  ['星云紫', '#8052cd', '#f599e2', '#fff1ce', '#272256', '#68f5ed'],
  ['炭火黑', '#32374e', '#ea7043', '#f9d8ab', '#14132a', '#ffbc38'],
  ['樱花雪', '#f293a5', '#fff3de', '#fff4e1', '#853d67', '#b8ed78'],
] as const;
export const addOns = {
  horns: '鹿角',
  wings: '飞羽',
  tuft: '芽冠',
  ears: '长耳',
  tail: '蓬尾',
  echo_pinna: '集声耳',
  branchial_plume: '羽枝鳃',
  pleated_sail: '褶帆',
  imbricate_scutes: '叠甲',
  lamellar_club: '扇须',
  forked_fluke: '燕尾鳍',
};
export type Organ = keyof typeof addOns;
export const parts = Object.keys(addOns) as Organ[];
export const counts = [1, 2, 4, 6, 8];
export const coats = ['素色', '星斑', '虎纹', '珊瑚纹'];
export interface Design {
  name: string;
  legs: number;
  length: number;
  lift: number;
  height: number;
  stance: number;
  colour: number;
  pattern: number;
  balance: number;
  size: number;
  stride: number;
  parts: Organ[];
}
export const basic: Design = {
  name: '柿柿',
  legs: 4,
  length: 1,
  lift: 0,
  height: 1,
  stance: 1,
  colour: 0,
  pattern: 1,
  balance: 0,
  size: 1,
  stride: 1,
  parts: ['ears', 'tuft', 'tail'],
};
export const preset = (data: Partial<Design>): Design => ({ ...basic, ...data });
export const specimens = [
  basic,
  preset({
    name: '潮汐',
    legs: 8,
    length: 1.36,
    height: 0.86,
    colour: 1,
    pattern: 2,
    parts: ['branchial_plume', 'pleated_sail', 'forked_fluke'],
  }),
  preset({ name: '森林铃', legs: 2, length: 0.84, colour: 2, parts: ['horns', 'ears', 'wings', 'tail'] }),
  preset({
    name: '星芒',
    legs: 6,
    length: 1.23,
    colour: 3,
    pattern: 3,
    parts: ['lamellar_club', 'echo_pinna', 'imbricate_scutes', 'tail'],
  }),
];
export const limits = {
  length: [0.72, 1.63],
  lift: [-0.27, 0.32],
  height: [0.68, 1.36],
  stance: [0.64, 1.38],
  balance: [-0.31, 0.31],
  size: [0.65, 1.38],
  stride: [0.45, 1.42],
} as const;
export type Slider = keyof typeof limits;
export function validate(input: unknown): Design {
  if (!input || typeof input !== 'object') throw Error('缺少造物数据');
  const v = input as Design;
  const a = preset({});
  if (
    !counts.includes(v.legs) ||
    !Number.isInteger(v.colour) ||
    !palettes[v.colour] ||
    !Number.isInteger(v.pattern) ||
    !coats[v.pattern] ||
    !Array.isArray(v.parts) ||
    v.parts.some((p) => !parts.includes(p))
  )
    throw Error('造物数据不匹配');
  for (const k of Object.keys(limits) as Slider[]) {
    if (!Number.isFinite(v[k])) throw Error('缺少体型参数');
    a[k] = Math.max(limits[k][0], Math.min(limits[k][1], v[k]));
  }
  return {
    ...a,
    name: String(v.name || '小兽')
      .trim()
      .slice(0, 18),
    colour: v.colour,
    pattern: v.pattern,
    legs: v.legs,
    parts: [...new Set(v.parts)],
  };
}
export const hipHeight = (d: Design) => 0.38 + 0.65 * d.height + 0.045 * d.legs ** 0.5;
export const strideLength = (d: Design) => 0.7 * d.stride * d.height * (d.legs >= 6 ? 0.7 : 1);
export const duty = (d: Design) => (d.legs === 1 ? 0.55 : d.legs > 4 ? 0.64 : 0.59);
export function legSlot(d: Design, index: number) {
  const n = d.legs,
    pairs = n / 2,
    i = Math.floor(index / 2);
  const side = n === 1 ? 0 : index % 2 ? 1 : -1;
  const place = pairs <= 1 ? 0 : 1 - (i * 2) / (pairs - 1);
  const many = n >= 6;
  const hip = new Vector3(side * (many ? 0.47 : 0.38), -0.24, 0.04 + place * 0.75 * d.length);
  const x = side * (many ? 1.03 : 0.53) * d.stance;
  const z = place * (0.89 * d.length + (many ? 0.25 : 0)) + 0.11;
  const reach = Math.hypot(hipHeight(d) - 0.39, x - hip.x, z - hip.z);
  const total = (reach + 0.225 + (many ? 0.18 : 0)) * (1 + side * d.balance);
  const phase = n === 1 ? 0 : computeMultiLegPhaseOffset01(i, pairs, side > 0, 'trot');
  return { hip, side, place, x, z, total, phase };
}
export const groundLift = (d: Design, t: number) => {
  const ph = t - Math.floor(t);
  if (d.legs !== 1) return 0.046 * Math.cos((t - 0.08) * 4 * Math.PI);
  const stance = duty(d);
  return ph < stance
    ? -0.15 * Math.sin((Math.PI * ph) / stance)
    : 0.47 * Math.sin((Math.PI * (ph - stance)) / (1 - stance));
};
export function legPose(
  d: Design,
  slot: ReturnType<typeof legSlot>,
  root: Vector3,
  t: number,
  motion: number,
) {
  const { phase, x, z, side, place, total } = slot;
  const pose = sampleGaitCycle(t, strideLength(d), d.legs === 1 ? 0.56 : 0.24 * d.height, duty(d), phase);
  const target = new Vector3(x, 0.144 + motion * pose.lift, z + motion * pose.forward);
  const bend = side * (d.legs > 4 ? 1.1 : 0.49);
  const pole = root.clone().add(new Vector3(bend, d.legs > 4 ? 0.56 : 0, place > 0.1 ? -0.8 : 0.8));
  const ik = solveTwoBoneIK(root, target, pole, total * 0.51, total * 0.49);
  return { ...ik, contact: motion < 0.01 || pose.contact, side };
}
export function genome(d: Design) {
  const nodes: LifeSkeletonNodeV1[] = [];
  const add = (
    id: string,
    parentId: string | null,
    kind: LifeSkeletonNodeV1['kind'],
    v: Vector3,
    radius: number,
  ) => {
    nodes.push({ id, parentId, kind, symmetry: 'center', position: [v.x, -v.z, v.y], radius });
  };
  const bodyY = hipHeight(d);
  add('belly', null, 'spine', new Vector3(0, bodyY, 0), 0.64);
  add('hip', 'belly', 'spine', new Vector3(0, bodyY, -0.72 * d.length), 0.54);
  add('brow', 'belly', 'neck', new Vector3(0, bodyY + 0.48 + d.lift, 0.97 * d.length), 0.68);
  for (let i = 0; i < d.legs; i++) {
    const slot = legSlot(d, i),
      pose = legPose(d, slot, slot.hip.clone().add(new Vector3(0, bodyY, 0)), 0, 0);
    add('hip' + i, 'belly', 'limb', pose.root, 0.17);
    add('knee' + i, 'hip' + i, 'limb', pose.mid, 0.128);
    add('paw' + i, 'knee' + i, 'limb', pose.end, 0.152);
  }
  const [, baseHex, accentHex, bellyHex] = palettes[d.colour];
  return sanitizeLifeGenome({
    id: 'sprig-' + fnv1a32(JSON.stringify(validate(d))).toString(36),
    name: d.name,
    seed: 1937,
    skeleton: { nodes },
    integument: { baseHex, accentHex, bellyHex, roughness: 0.77, iridescence: 0.04 },
    organs: d.parts.map((key) => ({
      organId: 'mw:' + key,
      anchorNodeId: ['tail', 'forked_fluke'].includes(key)
        ? 'hip'
        : ['wings', 'imbricate_scutes', 'pleated_sail'].includes(key)
          ? 'belly'
          : 'brow',
      rotationQuat: [0, 0, 0, 1],
      localOffset: [0, 0, 0],
      scale: d.size,
      mirror: ['horns', 'wings', 'ears', 'echo_pinna', 'branchial_plume', 'lamellar_club'].includes(key),
    })),
  });
}
