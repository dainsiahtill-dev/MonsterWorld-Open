import type { Packet } from './actors';
import * as T from 'three';

// Seam copies share one constraint. No positional welding across different
// anatomical shells (mouth, eyes, horns and toe pads can overlap on purpose).
function topology(a: Packet) {
  const count = a.header.surface.coreCount;
  const ids = new Uint32Array(count),
    seen = new Map<string, number>();
  const edges = new Map<number, number>(),
    faces: number[] = [];
  for (let j = 0; j < count; j++) {
    const pos = a.positions;
    const key = pos[j * 3] + ',' + pos[j * 3 + 1] + ',' + pos[j * 3 + 2];
    if (!seen.has(key)) seen.set(key, j);
    ids[j] = seen.get(key)!;
  }
  for (let i = 0; i < a.header.lod0Count; i += 3)
    if (a.index[i] < count) {
      for (let k = 0; k < 3; k++) {
        const x = ids[a.index[i + k]],
          y = ids[a.index[i + ((k + 1) % 3)]];
        if (x >= count || y >= count) throw Error('无效的体表索引');
        faces.push(x);
        if (x !== y) edges.set(Math.min(x, y) * count + Math.max(x, y), 0);
      }
    }
  const links = new Uint32Array(2 * edges.size);
  let k = 0;
  for (const e of edges.keys()) {
    links[k++] = Math.floor(e / count);
    links[k++] = e % count;
  }
  return { links, ids, count, faces: Uint32Array.from(faces) };
}
const graphs = new WeakMap<Packet, ReturnType<typeof topology>>();
export function coreGraph(a: Packet) {
  let g = graphs.get(a);
  if (!g) graphs.set(a, (g = topology(a)));
  return g;
}
function area(p: Float32Array, i: number, j: number, k: number, out: T.Vector3) {
  const x = p[j] - p[i],
    y = p[j + 1] - p[i + 1],
    z = p[j + 2] - p[i + 2];
  const X = p[k] - p[i],
    Y = p[k + 1] - p[i + 1],
    Z = p[k + 2] - p[i + 2];
  return out.set(y * Z - z * Y, z * X - x * Z, x * Y - y * X);
}
export function relaxCore(a: Packet, delta: Float32Array) {
  const { links, ids, count, faces } = coreGraph(a);
  const p = a.positions,
    avg = new Float32Array(3 * count),
    degrees = new Uint16Array(count);
  for (const i of links) degrees[i]++;
  const xyz = new Float32Array(3 * count),
    n0 = new T.Vector3(),
    n1 = n0.clone();
  for (let pass = 0; pass < 6; pass++) {
    avg.fill(0);
    for (let k = 0; k < links.length; k += 2) {
      const x = links[k] * 3,
        y = links[k + 1] * 3;
      for (let j = 0; j < 3; j++) {
        avg[x + j] += delta[y + j];
        avg[y + j] += delta[x + j];
      }
    }
    for (let i = 0; i < count; i++)
      if (degrees[i]) {
        for (let k = 3 * i; k < 3 * i + 3; k++) delta[k] = 0.53 * delta[k] + (0.47 * avg[k]) / degrees[i];
      }
  }
  // A single thin triangle must not invalidate a whole morphology. Project
  // each endangered triangle's relative displacement back to the safe side
  // of its original tangent plane, then test the neighbours again.
  function folds(scale: number, repair: boolean, round = 0) {
    for (let j = 0; j < xyz.length; j++) xyz[j] = p[j] + scale * delta[j];
    let hits = 0;
    for (let m = 0; m < faces.length; m += 3) {
      const x = 3 * faces[m],
        y = 3 * faces[m + 1],
        z = 3 * faces[m + 2];
      area(p, x, y, z, n0);
      const ref = n0.lengthSq();
      if (ref < 1e-23 || area(xyz, x, y, z, n1).dot(n0) > ref * 0.065) continue;
      hits++;
      if (!repair) continue;
      if (round >= 5) {
        // Relax only the affected fan if successive triangles compete.
        for (let j = 0; j < 3; j++) {
          const mean = (delta[x + j] + delta[y + j] + delta[z + j]) / 3;
          for (const v of [x, y, z]) delta[v + j] = 0.72 * delta[v + j] + 0.28 * mean;
        }
      }
      // Smallest change to the projected area using its three gradients.
      const normal = n0.normalize(),
        e1 = new T.Vector3().fromArray(xyz, y).sub(new T.Vector3().fromArray(xyz, x));
      const e2 = new T.Vector3().fromArray(xyz, z).sub(new T.Vector3().fromArray(xyz, x));
      const gy = e2.cross(normal),
        gz = normal.clone().cross(e1),
        gx = gy.clone().add(gz).negate();
      const step =
        (0.23 * Math.sqrt(ref) - n1.dot(n0)) /
        Math.max(1e-18, gy.lengthSq() + gz.lengthSq() + gx.lengthSq());
      for (const [id, gr] of [
        [x, gx],
        [y, gy],
        [z, gz],
      ] as const) {
        for (let j = 0; j < 3; j++) {
          delta[id + j] += gr.getComponent(j) * step;
          xyz[id + j] = p[id + j] + delta[id + j];
        }
      }
    }
    return hits;
  }
  for (let k = 0; k < 21; k++) if (!folds(1, true, k)) break;
  let fraction = 1;
  while (fraction > 0.05 && folds(fraction, false)) fraction *= 0.88;
  if (fraction <= 0.05) fraction = 0;
  for (let i = 0; i < count; i++)
    if (ids[i] !== i) for (let j = 0; j < 3; j++) delta[i * 3 + j] = delta[ids[i] * 3 + j];
  return { adjusted: delta, fraction };
}
export function correctedNormals(a: Packet, pos: Float32Array, out: Float32Array) {
  const { count, ids, faces } = coreGraph(a),
    n = new T.Vector3(),
    acc = new Float32Array(count * 3);
  for (let k = 0; k < faces.length; k += 3) {
    area(pos, 3 * faces[k], 3 * faces[k + 1], 3 * faces[k + 2], n);
    for (let u = k; u < k + 3; u++) {
      const i = 3 * faces[u];
      acc[i] += n.x;
      acc[i + 1] += n.y;
      acc[i + 2] += n.z;
    }
  }
  for (let j = 0; j < count; j++) {
    n.fromArray(acc, 3 * ids[j]);
    if (n.lengthSq() < 1e-19) continue;
    if (n.x * a.normals[3 * j] + n.y * a.normals[3 * j + 1] + n.z * a.normals[3 * j + 2] < 0) n.negate();
    n.normalize().toArray(out, j * 3);
  }
}
