import * as T from 'three';
import { DualQuaternion } from '../../../packages/engine-math/src/DualQuaternion';
import { paintLight, cavity } from '../../../packages/creature-runtime/src/valley';
import { Brush, type Mark } from '../../../packages/creature-runtime/src/brush';
import { GroomVolume } from '../../../packages/fur-and-scars/src/Groom';
import { fleece } from '../../../packages/creature-runtime/src/fur';
import { BoneTexture } from '../../../packages/creature-runtime/src/skin';
import { buildField } from './field';
import {
  sampleTuringField,
  solveGrayScottField,
} from '../../../packages/engine-skinpaint/src/palette/turing-pattern';
import { V, geometry, dyed } from './shape';
import { palettes, hipHeight, type Design } from './design';

const field = solveGrayScottField({ gridSize: 80, iterations: 295, feed: 0.034, kill: 0.061, seed: 130 });
const soft = (n: number, a: number, b: number) => T.MathUtils.smoothstep(n, a, b);
export const face = (d: Design) => V(0, 0.49 + d.lift, 0.96 * d.length);
export function makeCoat(d: Design, body: T.Group, head: T.Group, draft = false) {
  const F = face(d),
    L = d.length,
    h = F.y,
    zf = F.z;
  const data = buildField(d, draft);
  const g = data.g.clone(),
    pos = g.getAttribute('position'),
    count = pos.count,
    rest = pos.array;
  const rgb = new Float32Array(count * 3);
  const [, base, hi, cream, ink, accent] = palettes[d.colour];
  const B = new T.Color(base),
    H = new T.Color(hi),
    C = new T.Color(cream),
    D = new T.Color(ink),
    A = new T.Color(accent);
  const colour = new T.Color();
  for (let i = 0; i < count; i++) {
    const x = Math.abs(rest[3 * i]),
      y = rest[3 * i + 1],
      z = rest[3 * i + 2],
      u = z - zf,
      v = y - h;
    const brow = soft(u + 0.66 * v, -0.86, -0.18);
    const wave = 0.015 * Math.sin(19 * z + 7 * x) + 0.006 * Math.cos(26 * y + 13 * z);
    colour.copy(B).lerp(H, 0.12 + 0.37 * soft(y - v * brow, -0.35, 0.72));
    let mark = 0;
    if (d.pattern === 1) {
      const zz = (z / L + 1.3) * 3.11,
        yy = (y + 0.1) * 3.9;
      const c = Math.cos(6.28 * zz + Math.sin(4 * y)) + Math.cos(6.28 * yy + 0.73 * Math.sin(6 * z));
      mark = soft(c, 0.9, 1.61);
    }
    if (d.pattern === 2)
      mark = soft(Math.sin((16 * z) / L + 3.6 * x + 3 * y) + 0.3 * Math.sin(7 * y), 0.28, 0.74);
    if (d.pattern === 3)
      mark = soft(sampleTuringField(field, x * 0.33 + z * 0.48, y * 0.46 + z * 0.14), 0.125, 0.27);
    colour.lerp(
      d.pattern === 1 ? C : d.pattern === 2 ? D : A,
      mark * 0.78 * (1 - brow) * soft(y, -0.25, 0.05),
    );
    const cheek = soft(-v + wave, 0.055, 0.115) * soft(u, -0.26, 0.23);
    const bib = soft(-y + 0.18 * z + 0.045 * Math.sin(6 * z) + wave, 0.226, 0.279);
    colour.lerp(C, Math.max(cheek, bib));
    if (u > 0) {
      const flame = 0.19 * Math.sin(7 * v) + 0.81;
      colour.lerp(H, (1 - soft(x + 0.1 * Math.sin(8 * v), 0.12, 0.19)) * soft(v, 0.09, 0.37) * flame);
    }
    colour.multiplyScalar(
      1 +
        0.019 * Math.sin(57 * x + 19 * z) * Math.sin(75 * y + z) +
        0.028 * Math.sin(44 * x - 31 * y + 14 * z),
    );
    const limb = data.leg[i];
    if (limb > 0) {
      const down = soft(-y, 0.29, 0.93);
      colour.lerp(B.clone().lerp(D, 0.51 * down), limb * 0.89);
      const cuff = soft(-y, hipHeight(d) - 0.405, hipHeight(d) - 0.272);
      colour.lerp(C, cuff * limb * 0.89).lerp(D, data.toe[i] * 0.9);
    }
    colour.toArray(rgb, i * 3);
  }
  g.setAttribute('color', new T.BufferAttribute(rgb, 3));
  const mesh = geometry(body, g);
  mesh.material = dyed.clone();
  cavity(g, draft);
  const lighting = paintLight(mesh.material, d.finish ?? 0, false);
  if (d.studioLight) lighting.light.value = 0;
  const skin = new BoneTexture();
  skin.attach(mesh, data.joint, data.weights);
  const bones = skin.data,
    dq = DualQuaternion.identity();
  function put(id: number, q: T.Quaternion, start: T.Vector3, end: T.Vector3, scale = 1) {
    const shift = end.clone().sub(start.clone().multiplyScalar(scale).applyQuaternion(q));
    DualQuaternion.fromRotationTranslation(q, shift, dq);
    dq.real.toArray(bones, id * 8);
    dq.dual.toArray(bones, id * 8 + 4);
    if (scale !== 1) for (let j = id * 8; j < id * 8 + 8; j++) bones[j] *= scale;
  }
  const pivot = F.clone().add(V(0, -0.17, -0.27)),
    offset = F.clone().sub(pivot);
  function begin(target?: T.Vector3) {
    const q = head.quaternion;
    head.position.copy(offset).applyQuaternion(q).add(pivot);
    if (target) head.position.copy(target);
    put(1, q, F, head.position);
  }
  function limb(i: number, knee: T.Vector3, end: T.Vector3, angle: number, free = false) {
    const { a, middle, foot } = data.field.limbs[i],
      b = i * 3 + 2;
    const inv = body.quaternion.clone().invert();
    const point = (p: T.Vector3) => p.clone().sub(body.position).applyQuaternion(inv);
    const k = point(knee),
      e = point(end);
    const turn = (from: T.Vector3, to: T.Vector3) =>
      new T.Quaternion().setFromUnitVectors(from.normalize(), to.normalize());
    put(
      b,
      turn(middle.clone().sub(a), k.clone().sub(a)),
      a,
      a,
      k.distanceTo(a) / Math.max(0.01, middle.distanceTo(a)),
    );
    put(
      b + 1,
      turn(foot.clone().sub(middle), e.clone().sub(k)),
      middle,
      k,
      e.distanceTo(k) / Math.max(0.01, foot.distanceTo(middle)),
    );
    put(
      b + 2,
      (free ? new T.Quaternion() : inv).multiply(new T.Quaternion().setFromAxisAngle(V(1, 0, 0), angle)),
      foot,
      e,
    );
  }
  const { surface, boundsMin, boundsMax } = data.field;
  let brush: Brush | undefined;
  const getBrush = () => (brush ??= new Brush(g, 3.1));
  function encode(mark: Mark) {
    const p = getBrush().point(mark);
    const h = hipHeight(d);
    return {
      ...mark,
      coord: [p.x, p.y < 0 ? p.y / h : p.y / (1.2 + d.lift), p.z / d.length] as [number, number, number],
    };
  }
  if (d.paint && !draft) {
    const paint = getBrush();
    for (const s of d.paint) {
      const [x, y, z] = s.coord;
      const hit = paint.project(s, V(x, y < 0 ? y * hipHeight(d) : y * (1.2 + d.lift), z * d.length));
      if (hit) paint.stamp(hit);
    }
  }
  const down =
    d.fur && !draft
      ? fleece(
          mesh,
          3.18,
          new GroomVolume({
            min: V(...boundsMin),
            max: V(...boundsMax),
            size: [26, 30, 40],
            lift: 0.32,
            sdf: (p) => surface(p.x, p.y, p.z),
            comb: (pt) => V(pt.x * 0.08, -0.64, -0.91),
          }),
          undefined,
          { leg: data.leg, toe: data.toe, hipY: hipHeight(d) },
        )
      : undefined;
  const dispose = () => {
    down?.dispose();
    skin.dispose();
    mesh.material.dispose();
    mesh.customDepthMaterial?.dispose();
  };
  return { begin, limb, mesh, encode, getBrush, lighting, down, skin, dispose, field: data.field };
}
