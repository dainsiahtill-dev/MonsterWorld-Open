// UTF-8. 100% Clean-Room Universal LifeGenome v1 -> Outward-Winding 3D Manifold +
// Bilateral Turing PBR + SkinnedMesh + AnimationClips + GLB Compiler.
// Guarantees positive Gauss-divergence signed volume, Nyquist voxel thickness floor,
// single connected shell, and strict GPU resource disposal.

import {
  AnimationClip,
  AnimationMixer,
  Bone,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  DataTexture,
  Group,
  LinearFilter,
  Mesh,
  MeshPhysicalMaterial,
  Quaternion,
  QuaternionKeyframeTrack,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
  Skeleton,
  SkinnedMesh,
  UnsignedByteType,
  Vector3,
  VectorKeyframeTrack,
} from 'three';
import {
  extractSurfaceNets,
  sdfEllipsoid,
  sdfSphere,
  sminPoly,
} from '@monster-world/engine-math/SDF';
import {
  assignSeamFreeBilateralUvs,
  computeAngleWeightedNormals,
  computeSignedMeshVolume,
  computeVertexCurvature,
  keepLargestConnectedShell,
  taubinSmoothGeometry,
} from '@monster-world/engine-math/MeshProcessing';
import {
  computeAutomaticSkinWeights,
  exportRiggedCreatureToGlb,
  synthesizeProceduralGlbClips,
  type RiggedGlbBoneSpec,
  type RiggedGlbExportResult,
  type RiggedGlbRgbaImage,
  type TargetEngineCoordSystem,
} from '@monster-world/engine-formats/export/RiggedGlbExporter';
import { evaluateLifeAllometry, type LifeGenomeV1, type LifeNodeKind } from './LifeGenome';
import {
  attachSculptedOrgansToRig,
  bakeRichBiologicalPbrTextures,
  sdfTaperedCapsule,
  smaxPoly,
} from './CreatureAnatomySculptor';

interface SdfPrim {
  readonly kind: 'capsule' | 'sphere' | 'ellipsoid' | 'carve';
  readonly a: readonly [number, number, number];
  readonly b?: readonly [number, number, number];
  readonly r: number;
  readonly rB?: number;
  readonly radii?: readonly [number, number, number];
  readonly blendK: number;
}

export interface CompiledLifeMeshData {
  readonly genome: LifeGenomeV1;
  readonly bonesZUp: readonly RiggedGlbBoneSpec[];
  readonly headPositionZUp: readonly [number, number, number];
  readonly headForwardZUp: readonly [number, number, number];
  readonly headRadius: number;
  readonly geometryZUp: BufferGeometry;
  readonly skinIndices: Uint16Array;
  readonly skinWeights: Float32Array;
  readonly baseColorImage: RiggedGlbRgbaImage;
  readonly normalImage: RiggedGlbRgbaImage;
  readonly ormImage: RiggedGlbRgbaImage;
  readonly volumeM3: number;
  readonly massKg: number;
  readonly groundMinZ: number;
  readonly heightM: number;
  readonly triangleCount: number;
  readonly compileMs: number;
}

export interface LiveThreeCreatureInstance {
  readonly root: Group;
  readonly skinnedMesh: SkinnedMesh;
  readonly skeleton: Skeleton;
  readonly mixer: AnimationMixer;
  readonly clips: Record<'Idle' | 'Walk' | 'Run' | 'Attack', AnimationClip>;
  readonly volumeM3: number;
  readonly massKg: number;
  readonly heightM: number;
  readonly triangleCount: number;
  readonly compileMs: number;
  dispose(): void;
}

function mapNodeKindToBoneKind(kind: LifeNodeKind, isRoot: boolean, isHead: boolean): RiggedGlbBoneSpec['kind'] {
  if (isRoot) return 'root';
  if (isHead) return 'head';
  if (kind === 'limb') return 'leg';
  if (kind === 'wing') return 'wing';
  if (kind === 'tail') return 'tail';
  if (kind === 'neck') return 'neck';
  return 'spine';
}

function computeSignedVolume(geo: BufferGeometry): number {
  return computeSignedMeshVolume(geo);
}

/**
 * Compiles any `LifeGenomeV1` into outward-facing Z-up geometry, skeleton, automatic skin weights,
 * Voronoi-scale + Gray-Scott Turing PBR textures, anatomical curvature cavity AO, and exact Gauss mass.
 */
export function compileLifeGenomeToMesh(
  genome: LifeGenomeV1,
  options?: { maxAxisResolution?: number; textureSize?: number },
): CompiledLifeMeshData {
  const t0 = performance.now();
  const allo = evaluateLifeAllometry(genome.lifeHistory.age01);
  const scale = allo.bodyScale;
  const maxAxisRes = options?.maxAxisResolution ?? 34;
  const texSize = options?.textureSize ?? 256;

  const bonesZUp: RiggedGlbBoneSpec[] = [];
  const worldPos: [number, number, number][] = [];
  const nodeRadii: number[] = [];
  const prims: SdfPrim[] = [];

  // Map `(nodeId, sideTag)` -> boneIndex
  const boneIndexMap = new Map<string, number>();

  // Unambiguous head identification supporting both -Y and +Y forward genome conventions:
  // 1) Explicit id containing 'head'/'skull' -> 2) Farthest 'neck' node -> 3) minY spine fallback
  let headNodeId = genome.skeleton.nodes[0]!.id;
  const explicitHead = genome.skeleton.nodes.find((n, idx) => idx > 0 && /(head|skull)/i.test(n.id));
  if (explicitHead) {
    headNodeId = explicitHead.id;
  } else {
    const neckNodes = genome.skeleton.nodes.filter((n, idx) => idx > 0 && n.kind === 'neck');
    if (neckNodes.length > 0) {
      const rootP = genome.skeleton.nodes[0]!.position;
      let bestDist = -1;
      for (const n of neckNodes) {
        const d = Math.hypot(n.position[0] - rootP[0], n.position[1] - rootP[1], n.position[2] - rootP[2]);
        if (d > bestDist) { bestDist = d; headNodeId = n.id; }
      }
    } else {
      let minY = Infinity;
      for (const n of genome.skeleton.nodes) {
        if ((n.kind === 'neck' || n.kind === 'spine') && n.position[1] < minY) {
          minY = n.position[1];
          headNodeId = n.id;
        }
      }
    }
  }

  let headPositionZUp: [number, number, number] = [0, -0.5, 0.7];
  let headForwardZUp: [number, number, number] = [0, -1, 0];
  let headRadius = 0.2;
  let legGroupCounter = 0;

  for (let i = 0; i < genome.skeleton.nodes.length; i++) {
    const n = genome.skeleton.nodes[i]!;
    const isRoot = i === 0;
    const isHead = n.id === headNodeId && !isRoot;
    const sides: readonly ('center' | 'left' | 'right')[] =
      n.symmetry === 'bilateral' ? ['left', 'right'] : [n.symmetry];

    for (const side of sides) {
      const sign = side === 'left' ? -1 : side === 'right' ? 1 : 0;
      const xRaw = side === 'center' ? n.position[0] : Math.abs(n.position[0]) * sign;
      const wPos: [number, number, number] = [
        xRaw * scale,
        n.position[1] * scale,
        n.position[2] * scale,
      ];
      const rad = n.radius * scale * (isHead ? allo.headToBodyRatio : 1.0);

      let parentIdx = -1;
      if (!isRoot && n.parentId) {
        parentIdx =
          boneIndexMap.get(`${n.parentId}:${side}`) ??
          boneIndexMap.get(`${n.parentId}:center`) ??
          0;
      }

      const boneIdx = bonesZUp.length;
      const parentW = parentIdx >= 0 ? worldPos[parentIdx]! : [0, 0, 0];
      const parentR = parentIdx >= 0 ? nodeRadii[parentIdx]! : rad;
      const bKind = mapNodeKindToBoneKind(n.kind, isRoot, isHead);
      const isLimbRoot = n.kind === 'limb' && parentIdx >= 0 && bonesZUp[parentIdx]!.kind !== 'leg';
      const limbGroup = isLimbRoot && side === 'left' ? legGroupCounter++ : Math.max(0, legGroupCounter - 1);

      bonesZUp.push({
        name: side === 'center' ? n.id : `${n.id}_${side === 'left' ? 'L' : 'R'}`,
        parentIndex: parentIdx,
        localPosition: [wPos[0] - parentW[0]!, wPos[1] - parentW[1]!, wPos[2] - parentW[2]!],
        kind: bKind,
        side,
        chainIndex: parentIdx >= 0 && bonesZUp[parentIdx]!.kind === bKind ? 1 : 0,
        limbGroupIndex: bKind === 'leg' ? limbGroup : undefined,
        influenceRadius: rad * 1.45,
      });
      worldPos.push(wPos);
      nodeRadii.push(rad);
      boneIndexMap.set(`${n.id}:${side}`, boneIdx);

      if (isHead) {
        headPositionZUp = wPos;
        headRadius = rad;
        const fy = wPos[1] - parentW[1]!;
        headForwardZUp = [0, fy >= 0 ? 1 : -1, 0];
      }

      if (parentIdx >= 0) {
        const pW = worldPos[parentIdx]!;
        // Tapered anatomical cone-capsule (muscular proximal -> sleek distal, no uniform sausages!)
        const proxR =
          n.kind === 'limb' && bonesZUp[parentIdx]!.kind !== 'leg'
            ? rad * 1.38
            : n.kind === 'tail'
              ? Math.max(rad, parentR * 0.85)
              : Math.max(rad * 0.82, parentR * 0.92);
        const distR = n.kind === 'tail' ? rad * 0.62 : n.kind === 'wing' ? rad * 0.68 : rad;

        prims.push({
          kind: 'capsule',
          a: pW,
          b: wPos,
          r: proxR,
          rB: distR,
          blendK: rad * (n.kind === 'wing' ? 0.52 : n.kind === 'limb' ? 0.36 : 0.42),
        });

        // Muscular shoulder / haunch deltoid pad where limb meets torso
        if (n.kind === 'limb' && bonesZUp[parentIdx]!.kind !== 'leg') {
          prims.push({
            kind: 'ellipsoid',
            a: [pW[0] * 0.45 + wPos[0] * 0.55, pW[1] * 0.65 + wPos[1] * 0.35, pW[2] * 0.65 + wPos[2] * 0.35],
            r: rad * 1.15,
            radii: [rad * 1.18, rad * 1.32, rad * 1.15],
            blendK: rad * 0.38,
          });
        }
        // Splayed grounded paw/foot pad at distal leg tip
        if (n.kind === 'limb' && bonesZUp[parentIdx]!.kind === 'leg') {
          prims.push({
            kind: 'ellipsoid',
            a: [wPos[0], wPos[1] + headForwardZUp[1] * rad * 0.32, wPos[2] - rad * 0.14],
            r: rad * 0.95,
            radii: [rad * 1.15, rad * 1.38, rad * 0.62],
            blendK: rad * 0.25,
          });
        }
        // Sculpted airfoil wing arm + dorsal musculature
        if (n.kind === 'wing') {
          prims.push({
            kind: 'ellipsoid',
            a: [(pW[0] + wPos[0]) * 0.5, (pW[1] + wPos[1]) * 0.5 - headForwardZUp[1] * rad * 0.75, (pW[2] + wPos[2]) * 0.5],
            r: rad * 0.75,
            radii: [Math.max(rad, Math.abs(wPos[0] - pW[0]) * 0.52), rad * 1.65, rad * 0.42],
            blendK: rad * 0.45,
          });
        }
        // Subtle dorsal spinal ridge on torso segments
        if (n.kind === 'spine') {
          prims.push({
            kind: 'ellipsoid',
            a: [(pW[0] + wPos[0]) * 0.5, (pW[1] + wPos[1]) * 0.5, (pW[2] + wPos[2]) * 0.5 + rad * 0.72],
            r: rad * 0.35,
            radii: [rad * 0.28, rad * 0.85, rad * 0.48],
            blendK: rad * 0.24,
          });
        }
      } else {
        prims.push({ kind: 'sphere', a: wPos, r: rad, blendK: rad * 0.45 });
      }

      if (isHead) {
        const fY = headForwardZUp[1];
        // Sculpted tapered predator muzzle / snout along exact headForwardZUp
        prims.push({
          kind: 'capsule',
          a: [wPos[0], wPos[1] + fY * rad * 0.25, wPos[2] - rad * 0.04],
          b: [wPos[0], wPos[1] + fY * rad * 1.32, wPos[2] - rad * 0.12],
          r: rad * 0.72,
          rB: rad * 0.38,
          blendK: rad * 0.28,
        });
        // Pronounced lower jaw + brow ridges
        prims.push({
          kind: 'capsule',
          a: [wPos[0], wPos[1] + fY * rad * 0.12, wPos[2] - rad * 0.36],
          b: [wPos[0], wPos[1] + fY * rad * 1.05, wPos[2] - rad * 0.34],
          r: rad * 0.48,
          rB: rad * 0.28,
          blendK: rad * 0.22,
        });
        for (const bs of [-1, 1] as const) {
          // Raised brow ridge overhanging recessed orbital socket
          prims.push({
            kind: 'ellipsoid',
            a: [wPos[0] + bs * rad * 0.56, wPos[1] + fY * rad * 0.68, wPos[2] + rad * 0.44],
            r: rad * 0.24,
            radii: [rad * 0.28, rad * 0.36, rad * 0.18],
            blendK: rad * 0.16,
          });
          // Carved orbital eye socket indentation so eyes sit naturally inside the skull!
          prims.push({
            kind: 'carve',
            a: [wPos[0] + bs * rad * 0.64, wPos[1] + fY * rad * 0.86, wPos[2] + rad * 0.22],
            r: rad * 0.24,
            blendK: rad * 0.12,
          });
        }
      }
    }
  }

  // Clean-Room procedural organ primitives (horns, dorsal crest, ear fins)
  for (const org of genome.organs) {
    const anchorIdx = boneIndexMap.get(`${org.anchorNodeId}:center`) ?? 0;
    const aW = worldPos[anchorIdx] ?? headPositionZUp;
    const sides = org.mirror ? [-1, 1] : [1];
    const oScale = org.scale * scale;
    for (const sgn of sides) {
      const base: [number, number, number] = [
        aW[0] + org.localOffset[0] * oScale * sgn,
        aW[1] + org.localOffset[1] * oScale,
        aW[2] + org.localOffset[2] * oScale,
      ];
      if (org.organId.includes('horn') || org.organId.includes('ear')) {
        const tip: [number, number, number] = [
          base[0] + sgn * 0.17 * oScale,
          base[1] - headForwardZUp[1] * 0.16 * oScale,
          base[2] + 0.22 * oScale,
        ];
        prims.push({
          kind: 'capsule',
          a: base,
          b: tip,
          r: 0.048 * oScale,
          rB: 0.018 * oScale,
          blendK: 0.036 * oScale,
        });
      } else if (org.organId.includes('crest') || org.organId.includes('fin')) {
        prims.push({
          kind: 'ellipsoid',
          a: [base[0], base[1], base[2] + 0.12 * oScale],
          r: 0.07 * oScale,
          radii: [0.05 * oScale, 0.20 * oScale, 0.16 * oScale],
          blendK: 0.06 * oScale,
        });
      }
    }
  }

  // Compute tight bounding box + isotropic Nyquist Surface Nets grid
  const bMin: [number, number, number] = [Infinity, Infinity, Infinity];
  const bMax: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  const expand = (pt: readonly [number, number, number], r: number) => {
    for (let k = 0; k < 3; k++) {
      if (pt[k]! - r < bMin[k]!) bMin[k] = pt[k]! - r;
      if (pt[k]! + r > bMax[k]!) bMax[k] = pt[k]! + r;
    }
  };
  for (const pr of prims) {
    const pad = (pr.radii ? Math.max(...pr.radii) : pr.r) + pr.blendK * 0.45;
    expand(pr.a, pad);
    if (pr.b) expand(pr.b, pad);
  }
  const margin = 0.14;
  for (let k = 0; k < 3; k++) {
    bMin[k] = bMin[k]! - margin;
    bMax[k] = bMax[k]! + margin;
  }

  const extX = Math.max(0.2, bMax[0] - bMin[0]);
  const extY = Math.max(0.2, bMax[1] - bMin[1]);
  const extZ = Math.max(0.2, bMax[2] - bMin[2]);
  const maxExt = Math.max(extX, extY, extZ);
  const targetVoxel = maxExt / maxAxisRes;
  const clampR = (v: number) => Math.max(16, Math.min(maxAxisRes, Math.ceil(v)));
  const res: [number, number, number] = [clampR(extX / targetVoxel), clampR(extY / targetVoxel), clampR(extZ / targetVoxel)];
  const actualMaxVoxel = Math.max(extX / res[0], extY / res[1], extZ / res[2]);
  const minR = actualMaxVoxel * 1.18;

  const safePrims: SdfPrim[] = prims.map((pr) => ({
    ...pr,
    r: pr.kind === 'carve' ? pr.r : Math.max(pr.r, minR),
    rB: pr.rB !== undefined ? Math.max(pr.rB, minR * 0.85) : undefined,
    radii: pr.radii ? ([Math.max(pr.radii[0], minR * 0.8), Math.max(pr.radii[1], minR * 0.8), Math.max(pr.radii[2], minR * 0.8)] as const) : undefined,
    blendK: Math.max(pr.blendK, minR * 0.32),
  }));

  const evalSdf = (x: number, y: number, z: number): number => {
    let d = Infinity;
    for (let i = 0; i < safePrims.length; i++) {
      const p = safePrims[i]!;
      if (p.kind === 'carve') {
        const dc = sdfSphere(x, y, z, p.a[0], p.a[1], p.a[2], p.r);
        d = smaxPoly(d, -dc, p.blendK);
        continue;
      }
      const di =
        p.kind === 'capsule'
          ? sdfTaperedCapsule(x, y, z, p.a[0], p.a[1], p.a[2], p.b![0], p.b![1], p.b![2], p.r, p.rB ?? p.r)
          : p.kind === 'ellipsoid'
            ? sdfEllipsoid(x, y, z, p.a[0], p.a[1], p.a[2], p.radii![0], p.radii![1], p.radii![2])
            : sdfSphere(x, y, z, p.a[0], p.a[1], p.a[2], p.r);
      d = i === 0 ? di : sminPoly(d, di, p.blendK);
    }
    return d;
  };

  const rawGeo = extractSurfaceNets(evalSdf, { boundsMin: bMin, boundsMax: bMax, resolution: res });
  const shellGeo = keepLargestConnectedShell(rawGeo);
  const geometryZUp = taubinSmoothGeometry(shellGeo, 1, 0.38, -0.40);
  shellGeo.dispose();
  computeAngleWeightedNormals(geometryZUp);
  assignSeamFreeBilateralUvs(geometryZUp);

  // Bake curvature cavity AO + subtle warm subsurface crease modulation into vertex colors
  const curv = computeVertexCurvature(geometryZUp);
  const vc = new Float32Array(curv.length * 3);
  for (let i = 0; i < curv.length; i++) {
    const h = curv[i]!;
    const cavity = Math.max(0.62, Math.min(1.06, 0.94 + h * 0.38));
    // Concave folds carry subtle warm subsurface blood-tint
    vc[i * 3] = Math.min(1, cavity * (h < 0 ? 1.04 : 1.0));
    vc[i * 3 + 1] = Math.min(1, cavity * (h < 0 ? 0.94 : 1.0));
    vc[i * 3 + 2] = Math.min(1, cavity * (h < 0 ? 0.90 : 1.0));
  }
  geometryZUp.setAttribute('color', new BufferAttribute(vc, 3));

  const signedVol = computeSignedVolume(geometryZUp);
  if (signedVol <= 0) {
    throw new Error(`Outward winding invariant violated for ${genome.id}: signedVolume=${signedVol}`);
  }
  const volumeM3 = Number(Math.max(0.005, signedVol).toFixed(4));
  const massKg = Number((volumeM3 * 920).toFixed(2));
  geometryZUp.computeBoundingBox();
  const bb = geometryZUp.boundingBox!;
  const groundMinZ = bb.min.z;
  const heightM = Number((bb.max.z - bb.min.z).toFixed(3));

  const posArr = geometryZUp.getAttribute('position').array as Float32Array;
  const { skinIndices, skinWeights } = computeAutomaticSkinWeights(posArr, bonesZUp);
  const textures = bakeRichBiologicalPbrTextures(genome, texSize);

  return {
    genome,
    bonesZUp,
    headPositionZUp,
    headForwardZUp,
    headRadius,
    geometryZUp,
    skinIndices,
    skinWeights,
    baseColorImage: textures.baseColor,
    normalImage: textures.normal,
    ormImage: textures.orm,
    volumeM3,
    massKg,
    groundMinZ,
    heightM,
    triangleCount: Math.floor((geometryZUp.getIndex()?.count ?? 0) / 3),
    compileMs: Number((performance.now() - t0).toFixed(1)),
  };
}

function makeDataTexture(img: RiggedGlbRgbaImage, isColor: boolean): DataTexture {
  const tex = new DataTexture(img.rgba, img.width, img.height, RGBAFormat, UnsignedByteType);
  tex.colorSpace = isColor ? SRGBColorSpace : '';
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearFilter;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds a live, grounded, Y-up Three.js `SkinnedMesh` + `Skeleton` + glossy animated eyes +
 * `AnimationMixer` (`Idle`, `Walk`, `Run`, `Attack`) ready for the 4K Grassland Wall or Takeaway Turntable.
 */
export function buildLiveThreeCreature(
  genome: LifeGenomeV1,
  options?: { maxAxisResolution?: number; textureSize?: number },
): LiveThreeCreatureInstance {
  const compiled = compileLifeGenomeToMesh(genome, options);
  const root = new Group();
  root.name = `Creature_${genome.id}`;

  // Convert Z-up positions & normals to Three.js Y-up (`(x, y, z) -> (x, z - groundMinZ, -y)`), det = +1
  const srcPos = compiled.geometryZUp.getAttribute('position').array as Float32Array;
  const srcNorm = compiled.geometryZUp.getAttribute('normal').array as Float32Array;
  const srcUv = compiled.geometryZUp.getAttribute('uv').array as Float32Array;
  const srcIdx = compiled.geometryZUp.getIndex()!.array;
  const vCount = Math.floor(srcPos.length / 3);
  const yPos = new Float32Array(vCount * 3);
  const yNorm = new Float32Array(vCount * 3);
  for (let i = 0; i < vCount; i++) {
    const o = i * 3;
    yPos[o] = srcPos[o]!;
    yPos[o + 1] = srcPos[o + 2]! - compiled.groundMinZ;
    yPos[o + 2] = -srcPos[o + 1]!;
    yNorm[o] = srcNorm[o]!;
    yNorm[o + 1] = srcNorm[o + 2]!;
    yNorm[o + 2] = -srcNorm[o + 1]!;
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(yPos, 3));
  geo.setAttribute('normal', new BufferAttribute(yNorm, 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(srcUv), 2));
  const srcCol = compiled.geometryZUp.getAttribute('color');
  if (srcCol) geo.setAttribute('color', new BufferAttribute(new Float32Array(srcCol.array as Float32Array), 3));
  geo.setAttribute('skinIndex', new BufferAttribute(compiled.skinIndices, 4));
  geo.setAttribute('skinWeight', new BufferAttribute(compiled.skinWeights, 4));
  geo.setIndex(new BufferAttribute(Uint32Array.from(srcIdx as ArrayLike<number>), 1));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  compiled.geometryZUp.dispose();

  const albedoTex = makeDataTexture(compiled.baseColorImage, true);
  const normalTex = makeDataTexture(compiled.normalImage, false);
  const ormTex = makeDataTexture(compiled.ormImage, false);

  const material = new MeshPhysicalMaterial({
    map: albedoTex,
    normalMap: normalTex,
    roughnessMap: ormTex,
    metalnessMap: ormTex,
    aoMap: ormTex,
    vertexColors: Boolean(srcCol),
    roughness: 0.92,
    metalness: 0.18,
    sheen: 0.55,
    sheenRoughness: 0.45,
    sheenColor: genome.integument.accentHex,
    clearcoat: 0.22,
    clearcoatRoughness: 0.35,
    iridescence: Math.min(0.85, genome.integument.iridescence * 1.4),
  });

  // Build Y-up Bone hierarchy matching Z-up -> Y-up R_x(-90°)
  const threeBones: Bone[] = [];
  let headBone: Bone | null = null;
  for (let i = 0; i < compiled.bonesZUp.length; i++) {
    const spec = compiled.bonesZUp[i]!;
    const bone = new Bone();
    bone.name = spec.name;
    if (spec.parentIndex < 0) {
      bone.position.set(spec.localPosition[0], spec.localPosition[2] - compiled.groundMinZ, -spec.localPosition[1]);
    } else {
      bone.position.set(spec.localPosition[0], spec.localPosition[2], -spec.localPosition[1]);
      threeBones[spec.parentIndex]!.add(bone);
    }
    if (spec.kind === 'head') headBone = bone;
    threeBones.push(bone);
  }

  const skeleton = new Skeleton(threeBones);
  const skinnedMesh = new SkinnedMesh(geo, material);
  skinnedMesh.castShadow = true;
  skinnedMesh.receiveShadow = true;
  skinnedMesh.add(threeBones[0]!);
  skinnedMesh.bind(skeleton);
  root.add(skinnedMesh);

  // Mount full sculpted organ suite (iris eyes, ribbed horns, fangs/beak, dorsal plates, claws, wing membranes, tail blade, mane tufts)
  const eyeParent = headBone ?? threeBones[Math.min(2, threeBones.length - 1)]!;
  const headForwardYUp = new Vector3(
    compiled.headForwardZUp[0],
    compiled.headForwardZUp[2],
    -compiled.headForwardZUp[1],
  );
  const organBundle = attachSculptedOrgansToRig({
    genome,
    bonesZUp: compiled.bonesZUp,
    threeBones,
    headBone: eyeParent,
    headRadius: compiled.headRadius,
    headForwardYUp,
  });

  // Convert procedural Z-up clips into Y-up Three.js AnimationClips via R_x(-90°) conjugation
  const qConv = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);
  const qConvInv = qConv.clone().invert();
  const qTmp = new Quaternion();

  const rawClips = synthesizeProceduralGlbClips(compiled.bonesZUp);
  const clipMap = {} as Record<'Idle' | 'Walk' | 'Run' | 'Attack', AnimationClip>;

  for (const raw of rawClips) {
    const tracks: (QuaternionKeyframeTrack | VectorKeyframeTrack)[] = [];
    for (const tr of raw.tracks) {
      const bone = threeBones[tr.boneIndex];
      const spec = compiled.bonesZUp[tr.boneIndex];
      if (!bone || !spec) continue;
      if (tr.rotations) {
        const vals = new Float32Array(tr.rotations.length);
        for (let k = 0; k < tr.times.length; k++) {
          qTmp
            .set(
              tr.rotations[k * 4]!,
              tr.rotations[k * 4 + 1]!,
              tr.rotations[k * 4 + 2]!,
              tr.rotations[k * 4 + 3]!,
            )
            .normalize()
            .premultiply(qConv)
            .multiply(qConvInv)
            .normalize();
          vals[k * 4] = qTmp.x;
          vals[k * 4 + 1] = qTmp.y;
          vals[k * 4 + 2] = qTmp.z;
          vals[k * 4 + 3] = qTmp.w;
        }
        tracks.push(new QuaternionKeyframeTrack(`${bone.name}.quaternion`, Array.from(tr.times), Array.from(vals)));
      }
      if (tr.translations) {
        const zShift = spec.parentIndex < 0 ? compiled.groundMinZ : 0;
        const vals = new Float32Array(tr.translations.length);
        for (let k = 0; k < tr.times.length; k++) {
          const tx = tr.translations[k * 3]!;
          const ty = tr.translations[k * 3 + 1]!;
          const tz = tr.translations[k * 3 + 2]!;
          vals[k * 3] = tx;
          vals[k * 3 + 1] = tz - zShift;
          vals[k * 3 + 2] = -ty;
        }
        tracks.push(new VectorKeyframeTrack(`${bone.name}.position`, Array.from(tr.times), Array.from(vals)));
      }
    }
    const name = raw.name as 'Idle' | 'Walk' | 'Run' | 'Attack';
    clipMap[name] = new AnimationClip(name, -1, tracks);
  }

  const mixer = new AnimationMixer(root);
  const dispose = () => {
    mixer.stopAllAction();
    mixer.uncacheRoot(root);
    geo.dispose();
    albedoTex.dispose();
    normalTex.dispose();
    ormTex.dispose();
    material.dispose();
    organBundle.dispose();
  };

  return {
    root,
    skinnedMesh,
    skeleton,
    mixer,
    clips: clipMap,
    volumeM3: compiled.volumeM3,
    massKg: compiled.massKg,
    heightM: compiled.heightM,
    triangleCount: compiled.triangleCount,
    compileMs: compiled.compileMs,
    dispose,
  };
}

/**
 * Exports any `LifeGenomeV1` directly to a standards-compliant rigged+animated `.glb` binary.
 */
export function exportLifeGenomeToGlb(
  genome: LifeGenomeV1,
  targetEngine: TargetEngineCoordSystem = 'threejs',
): RiggedGlbExportResult {
  const compiled = compileLifeGenomeToMesh(genome, { maxAxisResolution: 32, textureSize: 128 });
  const pos = new Float32Array(compiled.geometryZUp.getAttribute('position').array as Float32Array);
  const norm = new Float32Array(compiled.geometryZUp.getAttribute('normal').array as Float32Array);
  const uv = new Float32Array(compiled.geometryZUp.getAttribute('uv').array as Float32Array);
  const idx = Uint32Array.from(compiled.geometryZUp.getIndex()!.array as ArrayLike<number>);
  compiled.geometryZUp.dispose();

  return exportRiggedCreatureToGlb(
    compiled.bonesZUp,
    [
      {
        name: genome.id,
        positions: pos,
        normals: norm,
        uvs: uv,
        indices: idx,
        skinIndices: compiled.skinIndices,
        skinWeights: compiled.skinWeights,
        material: {
          name: `${genome.id}_PBR`,
          baseColorFactor: [1, 1, 1, 1],
          roughnessFactor: 1.0,
          metallicFactor: 0.35,
          baseColorImage: compiled.baseColorImage,
          normalImage: compiled.normalImage,
          ormImage: compiled.ormImage,
        },
      },
    ],
    { name: genome.name, targetEngine, groundToZero: true, autoClips: true },
  );
}

/** Helper for crisp HTML Canvas nameplate texture with strict disposal responsibility on caller. */
export function createCreatureNameplateTexture(
  creatorName: string,
  creatureName: string,
  generation: number,
  accentHex: string,
): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 128);

  // Rounded pill background
  const r = 28;
  ctx.fillStyle = 'rgba(12, 22, 36, 0.82)';
  ctx.strokeStyle = accentHex;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(12, 14, 488, 96, r);
  ctx.fill();
  ctx.stroke();

  // Accent dot
  ctx.fillStyle = accentHex;
  ctx.beginPath();
  ctx.arc(46, 62, 12, 0, Math.PI * 2);
  ctx.fill();

  // Main title + creator subtitle
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 34px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(creatureName.slice(0, 12), 72, 56);

  ctx.fillStyle = '#bae6fd';
  ctx.font = '600 22px "PingFang SC", "Microsoft YaHei", sans-serif';
  const genTag = generation > 1 ? ` · F${generation} 混血` : '';
  ctx.fillText(`画师：${creatorName.slice(0, 12)}${genTag}`, 72, 92);

  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
