import * as T from 'three';
import { extractSurfaceNets, sdfEllipsoid, sminPoly } from '../../../packages/engine-math/src/SDF';
import {
  DualQuaternion,
  skinVerticesDualQuaternion,
} from '../../../packages/engine-math/src/DualQuaternion';
import {
  sampleTuringField,
  solveGrayScottField,
} from '../../../packages/engine-skinpaint/src/palette/turing-pattern';
import { V, geometry } from './shape';
import { palettes, type Design } from './design';

const field = solveGrayScottField({ gridSize: 80, iterations: 295, feed: 0.034, kill: 0.061, seed: 130 });
const soft = (n: number, a: number, b: number) => T.MathUtils.smoothstep(n, a, b);
export const face = (d: Design) => V(0, 0.49 + d.lift, 0.96 * d.length);
// The field is invariant under changes in stride, leg count, ornaments or
// paint. Cache the undeformed surface and keep DQS writes in the live copy.
let source: { length: number; lift: number; geometry: T.BufferGeometry } | undefined;
function bodySurface(d: Design, draft: boolean) {
  const cache = source;
  if (cache && cache.length === d.length && cache.lift === d.lift) return cache.geometry.clone();
  if (cache && draft) {
    const copy = cache.geometry.clone(),
      pos = copy.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const z = pos.getZ(i);
      pos.setZ(i, z + (d.length - cache.length) * Math.min(0.96, z / cache.length));
      pos.setY(i, pos.getY(i) + (d.lift - cache.lift) * soft(z / cache.length, 0.18, 0.83));
    }
    copy.computeBoundingBox();
    copy.computeBoundingSphere();
    return copy;
  }
  const L = d.length,
    F = face(d),
    h = F.y,
    zf = F.z;
  const g = extractSurfaceNets(
    (x, y, z) => {
      const mid = sdfEllipsoid(x, y, z, 0, 0.027, -0.07 * L, 0.677, 0.645, 1.197 * L);
      const chest = sdfEllipsoid(x, y, z, 0, 0.085, 0.47 * L, 0.566, 0.652, 0.65);
      const n = sdfEllipsoid(x, y, z, 0, h * 0.48, 0.735 * L, 0.48, 0.545, 0.536);
      const skull = sdfEllipsoid(x, y, z, 0, h, zf, 0.782, 0.715, 0.713);
      const jowl = sdfEllipsoid(x, y, z, 0, h - 0.195, zf + 0.266, 0.743, 0.442, 0.513);
      const pout = sdfEllipsoid(x, y, z, 0, h - 0.143, zf + 0.647, 0.405, 0.265, 0.27);
      return sminPoly(
        sminPoly(sminPoly(mid, chest, 0.205), n, 0.19),
        sminPoly(sminPoly(skull, jowl, 0.146), pout, 0.107),
        0.182,
      );
    },
    {
      boundsMin: [-0.98, -0.83, -1.36 * L - 0.15],
      boundsMax: [0.98, 1.43 + d.lift, zf + 1.05],
      resolution: [55, 69, 96],
    },
  );
  const pos = g.getAttribute('position'),
    normal = g.getAttribute('normal'),
    count = pos.count;
  let volume = 0;
  for (let i = 0; i < count; i++) volume += pos.getX(i) * normal.getX(i);
  if (volume < 0) {
    const ii = g.index!.array;
    for (let i = 0; i < ii.length; i += 3) [ii[i], ii[i + 2]] = [ii[i + 2], ii[i]];
    g.computeVertexNormals();
  }
  source?.geometry.dispose();
  source = { geometry: g, length: d.length, lift: d.lift };
  return g.clone();
}
export function makeCoat(d: Design, body: T.Group, head: T.Group, draft = false) {
  const F = face(d),
    L = d.length,
    h = F.y,
    zf = F.z;
  const g = bodySurface(d, draft);
  const pos = g.getAttribute('position'),
    normal = g.getAttribute('normal'),
    count = pos.count;
  const rest = new Float32Array(pos.array),
    nr = new Float32Array(normal.array);
  const rgb = new Float32Array(count * 3),
    ids = new Uint16Array(count * 4),
    weights = new Float32Array(count * 4);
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
    const neck = soft(u + 0.8 * v, -0.89, -0.14);
    ids[4 * i + 1] = 1;
    weights[4 * i] = 1 - neck;
    weights[4 * i + 1] = neck;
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
    colour.toArray(rgb, i * 3);
  }
  g.setAttribute('color', new T.BufferAttribute(rgb, 3));
  geometry(body, g);
  const pivot = F.clone().add(V(0, -0.17, -0.27)),
    offset = F.clone().sub(pivot);
  const bones = [DualQuaternion.identity(), DualQuaternion.identity()];
  return () => {
    const q = head.quaternion;
    head.position.copy(offset).applyQuaternion(q).add(pivot);
    const shift = pivot.clone().sub(pivot.clone().applyQuaternion(q));
    DualQuaternion.fromRotationTranslation(q, shift, bones[1]);
    skinVerticesDualQuaternion(
      rest,
      nr,
      ids,
      weights,
      bones,
      pos.array as Float32Array,
      normal.array as Float32Array,
    );
    pos.needsUpdate = true;
    normal.needsUpdate = true;
  };
}
