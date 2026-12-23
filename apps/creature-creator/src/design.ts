import { validMark, type Mark } from '../../../packages/creature-runtime/src/brush';
import { validateFreeMounts, type FreeMountSpec } from '../../../packages/creature-runtime/src/free-mount';
import { Vector3 } from 'three';
import { fnv1a32 } from '../../../packages/engine-math/src/Hash';
import { computeMultiLegPhaseOffset01, sampleGaitCycle } from '../../../packages/engine-math/src/Gait';
import { solveTwoBoneIK } from '../../../packages/engine-math/src/IKSolvers';
import {
  breedLifeGenomes,
  evaluateLifeAllometry,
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
export type Stroke = Mark & { coord: [number, number, number] };
export interface Design {
  paint?: Stroke[];
  finish?: number;
  studioLight?: boolean;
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
  age?: number;
  generation?: number;
  fur?: boolean;
  fitted?: string[];
  /** Free surface-placed organs (midline snap, bilateral mirror, rotation, morph gain). */
  surfaceMounts?: FreeMountSpec[];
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
export const groups: Record<string, Organ[]> = {
  K: ['horns', 'tuft', 'lamellar_club'],
  S: ['ears', 'echo_pinna', 'branchial_plume'],
  T: ['tail', 'forked_fluke'],
  G: ['pleated_sail', 'imbricate_scutes'],
  W: ['wings'],
};
export function fitPart(d: Design, value: string) {
  const keep = (d.fitted ?? []).filter((r) => r[5] !== value[5]);
  if (!(d.fitted ?? []).includes(value)) keep.push(value);
  return validate({ ...d, fitted: keep });
}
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
  if (
    v.fitted !== undefined &&
    (!Array.isArray(v.fitted) ||
      v.fitted.length > 5 ||
      v.fitted.some((k) => typeof k !== 'string' || !/^[NCF]\d{3}\/[KSTGW]\d{2}$/.test(k)) ||
      new Set(v.fitted.map((k) => k[5])).size !== v.fitted.length)
  )
    throw Error('安装位重复或格式错误');
  if (v.age !== undefined && (!Number.isFinite(v.age) || v.age < 0 || v.age > 1)) throw Error('无效年龄');
  if (
    v.generation !== undefined &&
    (!Number.isInteger(v.generation) || v.generation < 1 || v.generation > 9999)
  )
    throw Error('无效代数');
  if (
    v.paint !== undefined &&
    (!Array.isArray(v.paint) ||
      v.paint.length > 200 ||
      !v.paint.every(
        (s) =>
          validMark(s) &&
          s.slot === '' &&
          Array.isArray(s.coord) &&
          s.coord.length === 3 &&
          s.coord.every((x) => Number.isFinite(x) && Math.abs(x) < 6),
      ))
  )
    throw Error('无效笔迹');
  if (v.finish !== undefined && (!Number.isInteger(v.finish) || v.finish < 0 || v.finish > 3))
    throw Error('未知涂装');
  if (v.surfaceMounts !== undefined) validateFreeMounts(v.surfaceMounts);
  const remove = (v.fitted ?? []).flatMap((k) => groups[k[5]]);
  return {
    ...a,
    ...(v.fitted?.length ? { fitted: [...v.fitted] } : {}),
    ...(v.surfaceMounts?.length ? { surfaceMounts: v.surfaceMounts.map((m) => structuredClone(m)) } : {}),
    ...(v.age !== undefined ? { age: v.age } : {}),
    ...(v.generation ? { generation: v.generation } : {}),
    ...(v.fur === true ? { fur: true } : {}),
    ...(v.paint?.length ? { paint: v.paint } : {}),
    ...(v.finish ? { finish: v.finish } : {}),
    ...(v.studioLight ? { studioLight: true } : {}),
    name: String(v.name || '小兽')
      .trim()
      .slice(0, 18),
    colour: v.colour,
    pattern: v.pattern,
    legs: v.legs,
    parts: [...new Set(v.parts)].filter((k) => !remove.includes(k)),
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
export function genome(input: Design) {
  const d = mature(input);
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
    seed: fnv1a32(d.name + d.legs + d.colour),
    generation: d.generation ?? 1,
    lifeHistory: {
      age01: d.age ?? 0.72,
      scars: (d.paint ?? [])
        .filter((s): s is Stroke & { style: Exclude<Mark['style'], 'ink'> } => s.style !== 'ink')
        .map((s) => ({
          style: s.style,
          anchorNodeId: 'belly',
          localPos: [s.coord[0], -s.coord[2] * d.length, s.coord[1]],
          localDir: [0, 0, 1],
          lengthM: s.radius * 3.1,
          ageSec: 0,
        })),
    },
    skeleton: { nodes },
    integument: {
      baseHex,
      accentHex,
      bellyHex,
      roughness: 0.77,
      iridescence: 0.04,
      ...(d.fur ? { fur: { style: 'short', lengthM: 0.029, density: 1 } } : {}),
      ...(d.pattern === 3 ? { turing: { feed: 0.034, kill: 0.061, anisotropy: 1 } } : {}),
    },
    organs: [...d.parts, ...(d.fitted ?? [])].map((key) => ({
      organId: 'mw:' + key.replace('/', '-'),
      anchorNodeId:
        key[5] === 'T' || ['tail', 'forked_fluke'].includes(key)
          ? 'hip'
          : key[5] === 'W' || key[5] === 'G' || ['wings', 'imbricate_scutes', 'pleated_sail'].includes(key)
            ? 'belly'
            : 'brow',
      rotationQuat: [0, 0, 0, 1],
      localOffset: [0, 0, 0],
      scale: d.size,
      mirror:
        key[5] === 'W' ||
        key[5] === 'S' ||
        key[5] === 'K' ||
        ['horns', 'wings', 'ears', 'echo_pinna', 'branchial_plume', 'lamellar_club'].includes(key),
    })),
  });
}
export function mature(d: Design) {
  if (d.age === undefined) return d;
  const age = evaluateLifeAllometry(d.age);
  return {
    ...d,
    length: Math.max(0.72, d.length / Math.sqrt(age.headToBodyRatio)),
    height: Math.max(0.68, d.height * age.legLengthRatio),
  };
}
export function cross(a: Design, b: Design, seed: number) {
  const offspring = breedLifeGenomes(genome(a), genome(b), seed);
  const traits = offspring.organs.map((o) => o.organId.slice(3).replace(/^([NCF]\d{3})-/, '$1/'));
  const fitted: string[] = [],
    original: Organ[] = [];
  for (const key of traits) {
    if (parts.includes(key as Organ)) {
      if (
        !Object.values(groups).some(
          (group) => group.includes(key as Organ) && group.some((v) => original.includes(v)),
        )
      )
        original.push(key as Organ);
    } else if (/^[NCF]\d{3}\/[KSTGW]\d{2}$/.test(key) && !fitted.some((v) => v[5] === key[5]))
      fitted.push(key);
  }
  const n = offspring.skeleton.nodes.filter((v) => v.kind === 'limb').length / 3;
  const dominant = counts.includes(n) ? n : a.legs;
  return validate({
    ...a,
    name: offspring.name,
    legs: dominant,
    generation: offspring.generation,
    age: 0.15,
    stance: (a.stance + b.stance) / 2,
    height: (a.height + b.height) / 2,
    length: (a.length + b.length) / 2,
    colour: seed % 2 === 1 ? a.colour : b.colour,
    pattern: seed % 3 === 1 ? b.pattern : a.pattern,
    paint: [],
    fitted,
    parts: original,
  });
}
