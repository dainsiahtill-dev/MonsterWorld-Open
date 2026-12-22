import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { parts, type Organ } from './design';
export const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
export const PI = Math.PI,
  TAU = 2 * PI;
const sphere = new T.SphereGeometry(1, 32, 20);
const materials = new Map<string, T.MeshStandardMaterial>();
const models = new Map<string, T.Object3D>();
export async function loadSculpts() {
  const loader = new GLTFLoader();
  await Promise.all(
    parts
      .filter((id) => id.includes('_'))
      .map(async (id) => {
        const gltf = await loader.loadAsync(import.meta.env.BASE_URL + 'organs/' + id + '.glb');
        models.set(id, gltf.scene);
      }),
  );
}
export function mat(color: string, glaze = 0.7, metal = 0) {
  const id = color + ':' + glaze + ':' + metal;
  if (!materials.has(id))
    materials.set(id, new T.MeshStandardMaterial({ color, roughness: glaze, metalness: metal }));
  return materials.get(id)!;
}
export const group = (p: T.Object3D, x = 0, y = 0, z = 0) => {
  const g = new T.Group();
  p.add(g);
  g.position.set(x, y, z);
  return g;
};
export function sculpt(key: Organ, p: T.Object3D, colors: readonly string[]) {
  const mesh = models.get(key)!.clone();
  mesh.traverse((node) => {
    if (node instanceof T.Mesh) {
      const name = node.material.name;
      node.material = mat(
        name.endsWith('rim') ? colors[2] : name.endsWith('recess') ? colors[4] : colors[1],
        0.46,
      );
      node.castShadow = true;
      node.receiveShadow = true;
    }
  });
  p.add(mesh);
  return mesh;
}
export function ball(
  p: T.Object3D,
  color: string | T.Material,
  x: number,
  y: number,
  z: number,
  w: number,
  h = w,
  d = w,
) {
  const obj = new T.Mesh(sphere, typeof color === 'string' ? mat(color) : color);
  obj.position.set(x, y, z);
  obj.scale.set(w, h, d);
  obj.castShadow = true;
  obj.receiveShadow = true;
  p.add(obj);
  return obj;
}
export const dyed = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.68, side: T.DoubleSide });
type Ring = [number, number, number, number, string, number?];
// Parallel-transported sections keep pinnae, whiskers and digits round at bends.
export function sweep(p: T.Object3D, rows: Ring[], facets = 12, steps = 3, base = V(1, 0, 0)) {
  const path = new T.CatmullRomCurve3(rows.map((q) => V(q[0], q[1], q[2])));
  const count = steps * (rows.length - 1);
  const positions = [],
    normals = [],
    colours = [],
    idx = [];
  let axis = base.clone();
  for (let j = 0; j <= count; j++) {
    const t = j / count,
      center = path.getPoint(t),
      tangent = path.getTangent(t);
    if (Math.abs(axis.dot(tangent)) > 0.99) axis = Math.abs(tangent.z) < 0.9 ? V(0, 0, 1) : V(0, 1, 0);
    axis.addScaledVector(tangent, -tangent.dot(axis)).normalize();
    const b = V().crossVectors(tangent, axis).normalize();
    const k = Math.min(rows.length - 2, Math.floor(j / steps)),
      f = j / steps - k,
      a0 = rows[k],
      a1 = rows[k + 1];
    const lerp = (n: number, m: number) => n + (m - n) * f;
    const r = Math.max(0.0004, lerp(a0[3], a1[3])),
      flat = lerp(a0[5] ?? 1, a1[5] ?? 1);
    const ink = new T.Color(a0[4]).lerp(new T.Color(a1[4]), f);
    for (let i = 0; i < facets; i++) {
      const u = (TAU * i) / facets,
        ca = Math.cos(u),
        sa = Math.sin(u);
      const offset = axis
        .clone()
        .multiplyScalar(ca * r)
        .addScaledVector(b, sa * r * flat);
      positions.push(...offset.add(center).toArray());
      normals.push(
        ...axis
          .clone()
          .multiplyScalar(ca)
          .addScaledVector(b, sa / flat)
          .normalize()
          .toArray(),
      );
      colours.push(ink.r, ink.g, ink.b);
      if (j < count) {
        const a = j * facets + i,
          c = j * facets + ((i + 1) % facets);
        idx.push(a, c, a + facets, c, c + facets, a + facets);
      }
    }
  }
  for (let k = 1; k < facets - 1; k++) {
    const n = count * facets;
    idx.push(0, k + 1, k, n, n + k, n + k + 1);
  }
  const g = new T.BufferGeometry();
  g.setIndex(idx);
  g.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  g.setAttribute('normal', new T.Float32BufferAttribute(normals, 3));
  g.setAttribute('color', new T.Float32BufferAttribute(colours, 3));
  g.computeVertexNormals();
  return geometry(p, g);
}
export function geometry(parent: T.Object3D, g: T.BufferGeometry) {
  g.userData.owned = true;
  const mesh = new T.Mesh(g, dyed);
  mesh.castShadow = mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}
export function clear(parent: T.Object3D) {
  parent.traverse((n) => {
    if (n instanceof T.Mesh && n.geometry.userData.owned) n.geometry.dispose();
  });
  parent.clear();
}
const up = V(0, 1, 0);
export function between(b: T.Object3D, a: T.Vector3, c: T.Vector3) {
  const dir = c.clone().sub(a);
  b.position.copy(a);
  b.scale.y = dir.length();
  b.quaternion.setFromUnitVectors(up, dir.normalize());
}
