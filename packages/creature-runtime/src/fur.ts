import { combDocument } from './DocumentCoat';
import type { Packet } from './actors';
import * as T from 'three';
import { sampleFollicles, GroomVolume, traceStrand } from '../../fur-and-scars/src/Groom';
import { StrandLOD } from '../../fur-and-scars/src/StrandLOD';

export function fleece(base: T.Mesh, span: number, field?: GroomVolume, data?: Packet) {
  const g = base.geometry,
    idx = g.index!.array,
    attr = g.attributes;
  const strand = new T.BufferGeometry();
  const point = new T.Vector3(),
    tangent = point.clone(),
    n = point.clone(),
    dir = point.clone(),
    tip = point.clone(),
    tri = new T.Triangle(),
    bary = new T.Vector3();
  const scale = span * 0.0056;
  type Lock = { v: number; length: number; width: number };
  const authored: Array<{ position: T.Vector3; normal: T.Vector3; rank: number; face: number } & Lock> = [];
  if (data) {
    const h = data.header;
    const prefix = g.index!.array;
    const end = prefix.findIndex((v) => v >= data.slot.length);
    combDocument(
      {
        positions: data.positions,
        normals: data.normals,
        uvs: data.uv,
        uv1: data.tone,
        colors: data.colors,
        tangents: Float32Array.from(data.bones),
      },
      Uint32Array.from(prefix.subarray(0, end === -1 ? prefix.length : end)),
      h.span,
      h.body,
      {
        id: h.id,
        nodes: h.nodes,
        local: data.local,
        furOrgans: h.furOrgans,
        footBones: h.rigTags?.footBones,
      },
      (v, x, y, z, dx, dy, dz, length, width, rank) => {
        authored.push({
          v,
          rank,
          position: new T.Vector3(x, y, z),
          normal: new T.Vector3(dx, dy, dz),
          length,
          width,
          face: -1,
        });
      },
    );
  }
  const roots = authored.length ? authored : sampleFollicles(g, field ? 14800 : 19500, 517);
  const max = roots.length * 3;
  const p = new Float32Array(max * 3),
    normal = p.slice(),
    rgb = p.slice(),
    joints = new Uint8Array(max * 4),
    weights = new Float32Array(max * 4),
    rank = new Float32Array(max),
    surface = new Float32Array(max * 2);
  const ao = new Float32Array(max);
  const ids = new Uint32Array(max),
    source = new Uint32Array(roots.length);
  let count = 0;
  for (const r of roots) {
    const f = r.face * 3;
    const a = idx[f],
      b = idx[f + 1],
      c = idx[f + 2];
    const mask = attr.mwSurface;
    const lock = r.face < 0 ? (r as (typeof authored)[number]) : undefined;
    if (!lock && mask && (mask.getX(a) !== 0 || mask.getY(a) < 0.32)) continue;
    if (!mask && r.position.z > span * 0.34) continue;
    if (!lock) {
      tri.a.fromBufferAttribute(attr.position, a);
      tri.b.fromBufferAttribute(attr.position, b);
      tri.c.fromBufferAttribute(attr.position, c);
      if (!tri.getBarycoord(r.position, bary)) continue;
    }
    const nearest = lock?.v ?? (bary.x >= Math.max(bary.y, bary.z) ? a : bary.y >= bary.z ? b : c);
    n.fromBufferAttribute(attr.normal, nearest).normalize();
    if (n.lengthSq() < 0.5 || n.y < -0.81) continue;
    const t = r.rank * 0.6180339887,
      i = t - Math.floor(t),
      length = lock ? lock.length * (0.32 + 0.26 * i) : scale * (1.05 + 0.86 * i);
    if (lock) dir.copy(lock.normal);
    else if (field)
      dir
        .copy(traceStrand(field, r.position, length, 2)[2])
        .sub(r.position)
        .normalize();
    else {
      dir.set((i - 0.5) * 0.35, -0.65, -0.73);
      dir
        .addScaledVector(n, -dir.dot(n))
        .normalize()
        .addScaledVector(n, 0.5 + 0.15 * i)
        .normalize();
    }
    tangent.crossVectors(n, dir).normalize();
    if (tangent.lengthSq() < 0.5) continue;
    tangent.applyAxisAngle(dir, (i - 0.5) * 1.25);
    tip
      .copy(r.position)
      .addScaledVector(dir, length)
      .addScaledVector(n, scale * 0.1);
    if (new T.Vector3().crossVectors(tangent, dir).dot(n) < 0) tangent.negate();
    source[count] = nearest;
    for (let j = 0; j < 3; j++) {
      const v = 3 * count + j;
      if (j === 2) point.copy(tip);
      else
        point
          .copy(r.position)
          .addScaledVector(n, lock ? 0 : -scale * 0.16)
          .addScaledVector(tangent, (j ? 1 : -1) * (lock ? lock.width * 0.43 : scale * (0.15 + 0.13 * i)));
      point.toArray(p, v * 3);
      n.toArray(normal, 3 * v);
      rank[v] = count;
      ids[v] = v;
      ao[v] = Math.max(0.78, attr.mwCavity.getX(nearest));
      if (mask) {
        surface[v * 2] = 8;
        surface[v * 2 + 1] = mask.getY(nearest);
      }
      for (let k = 0; k < 4; k++) {
        joints[v * 4 + k] = attr.mwJoint.array[nearest * 4 + k];
        weights[v * 4 + k] = attr.mwWeight.array[nearest * 4 + k];
      }
    }
    count++;
  }
  const add = (key: string, x: Float32Array | Uint8Array, width: number) =>
    strand.setAttribute(key, new T.BufferAttribute(x.subarray(0, count * 3 * width), width));
  add('mwCavity', ao, 1);
  add('position', p, 3);
  add('normal', normal, 3);
  add('color', rgb, 3);
  add('mwJoint', joints, 4);
  add('mwWeight', weights, 4);
  add('rank', rank, 1);
  if (attr.mwSurface) add('mwSurface', surface, 2);
  strand.setIndex(new T.BufferAttribute(ids.subarray(0, count * 3), 1));
  const fiber = new Float32Array(count * 3 * 2);
  for (let i = 0; i < count; i++) fiber.set([-1, 0, 1, 0, 0, 1], i * 6);
  strand.setAttribute('mwFiber', new T.BufferAttribute(fiber, 2));
  for (const name of ['mwRest', 'mwAxis', 'mwLens'])
    if (attr[name]) {
      const values = new Float32Array(count * 9);
      for (let i = 0; i < count; i++)
        for (let j = 0; j < 9; j++) values[i * 9 + j] = attr[name].array[source[i] * 3 + (j % 3)];
      strand.setAttribute(name, new T.BufferAttribute(values, 3));
    }
  const mat = base.material as T.MeshStandardMaterial;
  const soft = mat.clone();
  soft.transparent = true;
  soft.forceSinglePass = true;
  soft.depthWrite = false;
  soft.roughness = 0.86;
  soft.customProgramCacheKey = () => mat.customProgramCacheKey() + '-tapered-strand';
  soft.onBeforeCompile = (shader, renderer) => {
    mat.onBeforeCompile(shader, renderer);
    shader.vertexShader =
      'attribute vec2 mwFiber;varying vec2 strandCoord;\n' +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        'strandCoord=mwFiber;\n#include <project_vertex>',
      );
    shader.fragmentShader =
      'varying vec2 strandCoord;\n' +
      shader.fragmentShader
        .replace(
          '#include <normal_fragment_begin>',
          '#include <normal_fragment_begin>\nnormal*=faceDirection;',
        )
        .replace(
          '#include <opaque_fragment>',
          `
         float t=clamp(strandCoord.y,0.,1.);
         float u=abs(strandCoord.x)/max(.015,1.-t);
         float edge=1.-smoothstep(.32,1.,u);
         float root=smoothstep(0.,.28,t);
         float fade=1.-smoothstep(.38,1.,t);
         diffuseColor.a*=edge*fade*(.31+.33*root);
         outgoingLight=mix(outgoingLight,diffuseColor.rgb,.16)*(.91+.16*t);
         #include <opaque_fragment>
       `,
        );
  };
  const mesh = new T.Mesh(strand, soft);
  mesh.renderOrder = 2;
  mesh.name = 'Fleece';
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  mesh.userData.skinned = true;
  const lod = new StrandLOD(strand, { uniforms: { visible: { value: count } } });
  function dye() {
    for (let j = 0; j < count; j++)
      for (let k = 0; k < 3; k++) {
        const color = attr.color.array[source[j] * 3 + k];
        rgb[j * 9 + k] = rgb[j * 9 + 3 + k] = color * 0.94;
        rgb[j * 9 + 6 + k] = color * (1.06 + 0.105 * Math.sin(j));
        if (attr.mwSurface)
          for (let v = 0; v < 3; v++) surface[(3 * j + v) * 2 + 1] = attr.mwSurface.getY(source[j]);
      }
    strand.attributes.color.needsUpdate = true;
    if (attr.mwSurface) strand.attributes.mwSurface.needsUpdate = true;
  }
  dye();
  base.add(mesh);
  return {
    mesh,
    dye,
    count,
    lod,
    dispose() {
      mesh.removeFromParent();
      strand.dispose();
      soft.dispose();
    },
  };
}
