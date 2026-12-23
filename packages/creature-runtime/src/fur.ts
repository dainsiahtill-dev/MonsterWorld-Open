import { combDocument } from './DocumentCoat';
import type { Packet } from './actors';
import type { FurStyleSpec } from './skinpaint-layers';
import * as T from 'three';
import { sampleFollicles, GroomVolume, traceStrand } from '../../fur-and-scars/src/Groom';
import { StrandLOD } from '../../fur-and-scars/src/StrandLOD';

export interface LimbFurMask {
  readonly leg: Float32Array;
  readonly toe: Float32Array;
  readonly hipY: number;
}

export function fleece(
  base: T.Mesh,
  span: number,
  field?: GroomVolume,
  data?: Packet,
  limbMask?: LimbFurMask,
  furStyle?: FurStyleSpec,
) {
  const g = base.geometry,
    idx = g.index!.array,
    attr = g.attributes;
  const strand = new T.BufferGeometry();
  const point = new T.Vector3(),
    rootPos = point.clone(),
    tangent = point.clone(),
    n = point.clone(),
    dir = point.clone(),
    tip = point.clone(),
    tri = new T.Triangle(),
    bary = new T.Vector3(),
    crossCheck = point.clone();
  const scale = span * 0.011;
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
  const roots = authored.length ? authored : sampleFollicles(g, field ? 15600 : 16800, 517);
  const max = roots.length * 3;
  const p = new Float32Array(max * 3),
    normal = p.slice(),
    rgb = p.slice(),
    baseOff = p.slice(),
    strandDir = new Float32Array(max * 4),
    joints = new Uint8Array(max * 4),
    weights = new Float32Array(max * 4),
    rank = new Float32Array(max),
    surface = new Float32Array(max * 2);
  const ao = new Float32Array(max);
  const ids = new Uint32Array(max),
    source = new Uint32Array(roots.length);
  const styleLenMul =
    furStyle?.style === 'plush'
      ? 1.42
      : furStyle?.style === 'mane'
        ? 1.65
        : furStyle?.style === 'short'
          ? 0.68
          : furStyle?.style === 'feather'
            ? 1.28
            : furStyle?.style === 'tufted'
              ? 1.18
              : 1;
  const styleWidthMul =
    furStyle?.style === 'feather' ? 1.55 : furStyle?.style === 'plush' ? 1.22 : furStyle?.style === 'short' ? 0.88 : 1;
  const lenMul = (furStyle?.lengthScale ?? 1) * styleLenMul;
  const densityKeep = furStyle ? T.MathUtils.clamp(furStyle.densityScale, 0.35, 1.8) : 1;
  const clumpStrength = furStyle ? T.MathUtils.clamp(furStyle.clumping, 0, 1) : 0;
  const combBias = furStyle?.combBias ?? 0;

  let count = 0;
  let rootCursor = 0;
  for (const r of roots) {
    rootCursor++;
    if (densityKeep < 0.99 && ((rootCursor * 0.6180339887) % 1) > densityKeep) continue;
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
    if (!lock && limbMask) {
      if (limbMask.toe[nearest]! > 0.08) continue;
      const legW = limbMask.leg[nearest]!;
      if (legW > 0.45 && r.position.y < -limbMask.hipY * 0.34) continue;
    }
    n.fromBufferAttribute(attr.normal, nearest).normalize();
    if (n.lengthSq() < 0.5 || n.y < (lock ? -0.92 : -0.82)) continue;
    if (lock && n.y < -0.52) {
      const ci = nearest * 3;
      const lum =
        attr.color.array[ci]! * 0.2126 +
        attr.color.array[ci + 1]! * 0.7152 +
        attr.color.array[ci + 2]! * 0.0722;
      if (lum < 0.055) continue;
    }
    const t = r.rank * 0.6180339887,
      i = t - Math.floor(t);
    const limbTaper =
      !lock && limbMask && limbMask.leg[nearest]! > 0.25 ? Math.max(0.45, 1 - limbMask.leg[nearest]! * 0.52) : 1;
    const length =
      (lock ? lock.length * (0.86 + 0.22 * i) : span * (0.025 + 0.015 * i) * limbTaper) * lenMul;
    const halfW =
      (lock
        ? lock.width * 0.88
        : Math.min(length * 0.145, span * (0.0032 + 0.0012 * i)) * limbTaper) * styleWidthMul;
    if (lock) dir.copy(lock.normal).normalize();
    else if (field)
      dir
        .copy(traceStrand(field, r.position, length, 2)[2])
        .sub(r.position)
        .normalize();
    else {
      dir.set((i - 0.5) * 0.22, -0.42, -0.88);
      dir
        .addScaledVector(n, -dir.dot(n))
        .normalize()
        .addScaledVector(n, 0.44 + 0.12 * i)
        .normalize();
    }
    if (Math.abs(combBias) > 0.01) {
      dir.y += combBias * 0.35;
      dir.z -= combBias * 0.42;
      dir.normalize();
    }
    if (clumpStrength > 0.01) {
      // Gently pull adjacent strand directions toward spatial clump attractors
      const cx = Math.sin(Math.floor(r.position.x * 18) * 12.9898 + Math.floor(r.position.z * 18) * 78.233);
      const cz = Math.cos(Math.floor(r.position.z * 18) * 39.346 + Math.floor(r.position.y * 18) * 11.135);
      dir.x += cx * 0.28 * clumpStrength;
      dir.z += cz * 0.28 * clumpStrength;
      dir.normalize();
    }
    if (dir.lengthSq() < 0.25) continue;
    tangent.crossVectors(n, dir);
    if (tangent.lengthSq() < 1e-4) {
      tangent.set(Math.abs(dir.y) < 0.9 ? 0 : 1, Math.abs(dir.y) < 0.9 ? 1 : 0, 0).cross(dir);
    }
    tangent.normalize();
    if (crossCheck.crossVectors(tangent, dir).dot(n) < 0) tangent.negate();
    rootPos.copy(r.position).addScaledVector(n, lock ? 0 : -length * 0.18);
    tip.copy(rootPos).addScaledVector(dir, length);
    source[count] = nearest;
    for (let j = 0; j < 3; j++) {
      const v = 3 * count + j;
      if (j === 2) {
        point.copy(tip);
        baseOff[v * 3] = baseOff[v * 3 + 1] = baseOff[v * 3 + 2] = 0;
      } else {
        const s = (j ? 1 : -1) * halfW;
        baseOff[v * 3] = tangent.x * s;
        baseOff[v * 3 + 1] = tangent.y * s;
        baseOff[v * 3 + 2] = tangent.z * s;
        point.copy(rootPos).addScaledVector(tangent, s);
      }
      point.toArray(p, v * 3);
      n.toArray(normal, 3 * v);
      strandDir[v * 4] = dir.x;
      strandDir[v * 4 + 1] = dir.y;
      strandDir[v * 4 + 2] = dir.z;
      strandDir[v * 4 + 3] = halfW;
      rank[v] = count;
      ids[v] = v;
      ao[v] = Math.max(0.45, attr.mwCavity.getX(nearest));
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
  add('mwStrand', strandDir, 4);
  add('mwBase', baseOff, 3);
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
  soft.side = T.DoubleSide;
  soft.roughness = 0.88;
  soft.customProgramCacheKey = () => mat.customProgramCacheKey() + '-velvet-billboard-v3';
  soft.onBeforeCompile = (shader, renderer) => {
    mat.onBeforeCompile(shader, renderer);
    const skinned = shader.vertexShader.includes('vec3 mwPoint=position,mwNormal=normal; mwPose(mwPoint,mwNormal);');
    shader.vertexShader =
      'attribute vec2 mwFiber;\nattribute vec4 mwStrand;\nattribute vec3 mwBase;\nvarying vec2 strandCoord;\nvarying float strandSeed;\n' +
      shader.vertexShader;
    if (skinned) {
      shader.vertexShader = shader.vertexShader.replace(
        'vec3 mwPoint=position,mwNormal=normal; mwPose(mwPoint,mwNormal);',
        'vec3 mwPoint=position-mwBase,mwNormal=normal; mwPose(mwPoint,mwNormal); vec3 mwStrandDir=mwStrand.xyz; vec3 _mwZero=vec3(0.0); mwPose(_mwZero,mwStrandDir);',
      );
    } else {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        'vec3 transformed = position - mwBase; vec3 mwStrandDir = mwStrand.xyz;',
      );
    }
    shader.vertexShader = shader.vertexShader.replace(
      '#include <project_vertex>',
      `
      strandCoord = mwFiber;
      strandSeed = fract(sin(dot(mwStrand.xyz, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
      vec4 mvPosition = vec4( transformed, 1.0 );
      #ifdef USE_BATCHING
        mvPosition = batchingMatrix * mvPosition;
      #endif
      #ifdef USE_INSTANCING
        mvPosition = instanceMatrix * mvPosition;
      #endif
      mvPosition = modelViewMatrix * mvPosition;
      vec3 vAxisRaw = mat3(modelViewMatrix) * mwStrandDir;
      float vScale = length(vAxisRaw) / max(0.0001, length(mwStrandDir));
      vec3 vAxis = vAxisRaw / max(0.0001, length(vAxisRaw));
      float vCamDist = max(0.25, length(mvPosition.xyz));
      vec3 vToCam = -mvPosition.xyz / vCamDist;
      vec3 vAcross = cross(vAxis, vToCam);
      float vAcrossLen = length(vAcross);
      vAcross = vAcrossLen > 0.02
        ? vAcross / vAcrossLen
        : normalize(cross(abs(vToCam.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), vToCam));
      float vBaseW = mwStrand.w * vScale;
      float vEffW = min(vBaseW * 2.1, max(vBaseW, vCamDist * 0.0009));
      mvPosition.xyz += vAcross * (mwFiber.x * vEffW);
      gl_Position = projectionMatrix * mvPosition;
      `,
    );
    shader.fragmentShader =
      'varying vec2 strandCoord;\nvarying float strandSeed;\n' +
      shader.fragmentShader
        .replace('vec4 tissue=vec4(0.);', 'vec4 tissue=vec4(0.,0.,0.,1.);')
        .replace(
          '#include <normal_fragment_begin>',
          '#include <normal_fragment_begin>\n#ifndef FLAT_SHADED\nnormal = normalize( vNormal );\n#endif',
        )
        .replace(
          '#include <opaque_fragment>',
          `
          float furT = clamp(strandCoord.y, 0.0, 1.0);
          float furU = clamp(abs(strandCoord.x) / max(0.02, 1.0 - furT), 0.0, 1.0);
          float furEdge = 1.0 - smoothstep(0.46, 1.0, furU);
          float furRoot = smoothstep(0.0, 0.24, furT);
          float furTip = 1.0 - smoothstep(0.68, 1.0, furT);
          diffuseColor.a *= furEdge * furTip * (0.28 + 0.62 * furRoot);
          float furDepth = mix(0.95, 1.07, smoothstep(0.0, 0.85, furT));
          float furNdv = clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0);
          float furRim = pow(1.0 - furNdv, 2.0);
          vec3 furTint = mix(diffuseColor.rgb, vec3(1.0, 0.97, 0.90), 0.26);
          outgoingLight *= furDepth * (0.985 + 0.04 * strandSeed);
          outgoingLight += furTint * (0.092 * furT * (0.14 + 0.86 * furRim));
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
    for (let j = 0; j < count; j++) {
      const shade = 0.985 + 0.035 * Math.sin(j * 1.713);
      for (let k = 0; k < 3; k++) {
        const color = attr.color.array[source[j] * 3 + k];
        rgb[j * 9 + k] = rgb[j * 9 + 3 + k] = color;
        rgb[j * 9 + 6 + k] = Math.min(1.25, color * (1.035 * shade));
        if (attr.mwSurface)
          for (let v = 0; v < 3; v++) surface[(3 * j + v) * 2 + 1] = attr.mwSurface.getY(source[j]);
      }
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
