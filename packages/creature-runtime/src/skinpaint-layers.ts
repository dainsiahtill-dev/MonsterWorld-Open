import * as T from 'three';
import { FlatBVH } from '../../engine-math/src/FlatBVH';

export type CoatPatternId = 'none' | 'spots' | 'stripes' | 'rings' | 'dorsal' | 'turing';
export type DetailPatternId = 'none' | 'freckles' | 'veins' | 'scales' | 'belly_fade';
export type PaintRegionMask = 'all' | 'torso' | 'dorsal' | 'limbs' | 'head';
export type MaterialFinishPreset = 'natural' | 'iridescent' | 'biolum' | 'crystal' | 'astral_gold';

export interface SkinPaintLayersSpec {
  baseColor: string;
  baseStrength: number;
  coatPattern: CoatPatternId;
  coatColor: string;
  coatStrength: number;
  coatScale: number;
  detailPattern: DetailPatternId;
  detailColor: string;
  detailStrength: number;
  regionMask: PaintRegionMask;
  materialPreset: MaterialFinishPreset;
}

export interface FurStyleSpec {
  style: 'auto' | 'short' | 'plush' | 'mane' | 'tufted' | 'feather';
  lengthScale: number;
  densityScale: number;
  clumping: number;
  combBias: number;
  lodScale: number;
}

export const MATERIAL_PRESETS: Record<
  MaterialFinishPreset,
  {
    label: string;
    roughness: number;
    metalness: number;
    emissive: string;
    emissiveIntensity: number;
  }
> = {
  natural: { label: '自然皮质', roughness: 0.72, metalness: 0.0, emissive: '#000000', emissiveIntensity: 0 },
  iridescent: { label: '星海虹彩', roughness: 0.42, metalness: 0.24, emissive: '#1a2748', emissiveIntensity: 0.22 },
  biolum: { label: '深空萤光', roughness: 0.56, metalness: 0.08, emissive: '#105c64', emissiveIntensity: 0.45 },
  crystal: { label: '水晶甲壳', roughness: 0.28, metalness: 0.34, emissive: '#1a3854', emissiveIntensity: 0.18 },
  astral_gold: { label: '星金铸造', roughness: 0.34, metalness: 0.58, emissive: '#3d2806', emissiveIntensity: 0.16 },
};

export function defaultSkinLayers(): SkinPaintLayersSpec {
  return {
    baseColor: '#d99a5b',
    baseStrength: 0,
    coatPattern: 'none',
    coatColor: '#2d3f4d',
    coatStrength: 0,
    coatScale: 1.2,
    detailPattern: 'none',
    detailColor: '#fff2cf',
    detailStrength: 0,
    regionMask: 'all',
    materialPreset: 'natural',
  };
}

export function defaultFurStyle(): FurStyleSpec {
  return {
    style: 'auto',
    lengthScale: 1,
    densityScale: 1,
    clumping: 0,
    combBias: 0,
    lodScale: 1,
  };
}

export function isDefaultFurStyle(fur: FurStyleSpec | undefined): boolean {
  if (!fur) return true;
  return (
    fur.style === 'auto' &&
    Math.abs(fur.lengthScale - 1) <= 0.001 &&
    Math.abs(fur.densityScale - 1) <= 0.001 &&
    fur.clumping <= 0.001 &&
    Math.abs(fur.combBias) <= 0.001 &&
    Math.abs(fur.lodScale - 1) <= 0.001
  );
}

export function isDefaultSkinLayers(layers: SkinPaintLayersSpec | undefined): boolean {
  if (!layers) return true;
  return (
    layers.baseStrength <= 0.001 &&
    (layers.coatPattern === 'none' || layers.coatStrength <= 0.001) &&
    (layers.detailPattern === 'none' || layers.detailStrength <= 0.001) &&
    layers.materialPreset === 'natural'
  );
}

export function validateSkinLayers(l: SkinPaintLayersSpec | undefined): void {
  if (l === undefined) return;
  const hex = (s: unknown) => typeof s === 'string' && /^#[0-9a-f]{6}$/i.test(s);
  const unit = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1;
  if (
    !l ||
    !hex(l.baseColor) ||
    !unit(l.baseStrength) ||
    !hex(l.coatColor) ||
    !unit(l.coatStrength) ||
    !Number.isFinite(l.coatScale) ||
    l.coatScale < 0.35 ||
    l.coatScale > 4.0 ||
    !hex(l.detailColor) ||
    !unit(l.detailStrength) ||
    !['none', 'spots', 'stripes', 'rings', 'dorsal', 'turing'].includes(l.coatPattern) ||
    !['none', 'freckles', 'veins', 'scales', 'belly_fade'].includes(l.detailPattern) ||
    !['all', 'torso', 'dorsal', 'limbs', 'head'].includes(l.regionMask) ||
    !(l.materialPreset in MATERIAL_PRESETS)
  ) {
    throw Error('多层涂装配置无效');
  }
}

export function validateFurStyle(f: FurStyleSpec | undefined): void {
  if (f === undefined) return;
  if (
    !f ||
    !['auto', 'short', 'plush', 'mane', 'tufted', 'feather'].includes(f.style) ||
    !Number.isFinite(f.lengthScale) ||
    f.lengthScale < 0.4 ||
    f.lengthScale > 2.4 ||
    !Number.isFinite(f.densityScale) ||
    f.densityScale < 0.35 ||
    f.densityScale > 1.8 ||
    !Number.isFinite(f.clumping) ||
    f.clumping < 0 ||
    f.clumping > 1 ||
    !Number.isFinite(f.combBias) ||
    f.combBias < -1 ||
    f.combBias > 1 ||
    !Number.isFinite(f.lodScale) ||
    f.lodScale < 0.3 ||
    f.lodScale > 1
  ) {
    throw Error('毛发样式参数无效');
  }
}

function hash3(x: number, y: number, z: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453123;
  return s - Math.floor(s);
}

function valueNoise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x),
    iy = Math.floor(y),
    iz = Math.floor(z);
  const fx = x - ix,
    fy = y - iy,
    fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx),
    uy = fy * fy * (3 - 2 * fy),
    uz = fz * fz * (3 - 2 * fz);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const c000 = hash3(ix, iy, iz),
    c100 = hash3(ix + 1, iy, iz);
  const c010 = hash3(ix, iy + 1, iz),
    c110 = hash3(ix + 1, iy + 1, iz);
  const c001 = hash3(ix, iy, iz + 1),
    c101 = hash3(ix + 1, iy, iz + 1);
  const c011 = hash3(ix, iy + 1, iz + 1),
    c111 = hash3(ix + 1, iy + 1, iz + 1);
  return lerp(
    lerp(lerp(c000, c100, ux), lerp(c010, c110, ux), uy),
    lerp(lerp(c001, c101, ux), lerp(c011, c111, ux), uy),
    uz,
  );
}

function evalCoatPattern(pattern: CoatPatternId, x: number, y: number, z: number, scale: number, ny: number): number {
  if (pattern === 'none') return 0;
  const px = x * scale * 3.8,
    py = y * scale * 3.8,
    pz = z * scale * 3.8;
  if (pattern === 'spots') {
    const n = valueNoise3(px * 1.4, py * 1.4, pz * 1.4);
    return T.MathUtils.smoothstep(n, 0.56, 0.72);
  }
  if (pattern === 'stripes') {
    const warp = valueNoise3(px * 0.7, py * 0.7, pz * 0.7) * 2.1;
    const wave = Math.sin(pz * 3.2 + py * 0.9 + warp) * 0.5 + 0.5;
    return T.MathUtils.smoothstep(wave, 0.52, 0.74);
  }
  if (pattern === 'rings') {
    const r = Math.hypot(px * 0.9, py * 0.9, pz * 0.9);
    const wave = Math.sin(r * 4.4 + valueNoise3(px, py, pz) * 1.8) * 0.5 + 0.5;
    return T.MathUtils.smoothstep(wave, 0.55, 0.76);
  }
  if (pattern === 'dorsal') {
    const ridge = T.MathUtils.smoothstep(ny, 0.12, 0.72);
    const med = 1 - T.MathUtils.smoothstep(Math.abs(x), 0.12, 0.42);
    return ridge * med;
  }
  // 'turing': multi-scale reaction-diffusion approximation
  const a = valueNoise3(px * 1.6, py * 1.6, pz * 1.6);
  const b = valueNoise3(px * 3.1 + 11.3, py * 3.1 - 7.1, pz * 3.1 + 5.7);
  const diff = a - b * 0.75 + 0.35;
  return T.MathUtils.smoothstep(diff, 0.48, 0.64);
}

function evalDetailPattern(pattern: DetailPatternId, x: number, y: number, z: number, ny: number): number {
  if (pattern === 'none') return 0;
  if (pattern === 'freckles') {
    const n = valueNoise3(x * 16, y * 16, z * 16);
    return T.MathUtils.smoothstep(n, 0.68, 0.82);
  }
  if (pattern === 'veins') {
    const n = Math.abs(valueNoise3(x * 7, y * 7, z * 7) - 0.5) * 2;
    return 1 - T.MathUtils.smoothstep(n, 0.04, 0.16);
  }
  if (pattern === 'scales') {
    const gx = Math.abs(Math.sin(x * 22 + z * 11));
    const gz = Math.abs(Math.sin(z * 22 - y * 11));
    return T.MathUtils.smoothstep(gx * gz, 0.35, 0.75);
  }
  // 'belly_fade'
  return T.MathUtils.smoothstep(-ny, 0.15, 0.82);
}

/**
 * Apply multi-layer procedural SkinPaint (Base + Coat pattern + Detail + Region mask)
 * directly in bind-space (`mwRest` / `mwAxis`), preserving eyes (`region === 1`) and
 * ensuring identical look across WASM implicit-field or spine rebuilds.
 */
export function applySkinPaintLayers(
  geometry: T.BufferGeometry,
  material: T.MeshStandardMaterial,
  layers: SkinPaintLayersSpec,
  bounds: { minPos: readonly number[]; maxPos: readonly number[]; span: number },
): void {
  const preset = MATERIAL_PRESETS[layers.materialPreset] ?? MATERIAL_PRESETS.natural;
  material.roughness = preset.roughness;
  material.metalness = preset.metalness;
  material.emissive.set(preset.emissive);
  material.emissiveIntensity = preset.emissiveIntensity;
  material.needsUpdate = true;

  if (
    layers.baseStrength <= 0.001 &&
    (layers.coatPattern === 'none' || layers.coatStrength <= 0.001) &&
    (layers.detailPattern === 'none' || layers.detailStrength <= 0.001)
  ) {
    return;
  }

  const colAttr = geometry.attributes.color as T.BufferAttribute | undefined;
  const restAttr = (geometry.attributes.mwRest ?? geometry.attributes.position) as T.BufferAttribute;
  const axisAttr = (geometry.attributes.mwAxis ?? geometry.attributes.normal) as T.BufferAttribute;
  const surfAttr = geometry.attributes.mwSurface as T.BufferAttribute | undefined;
  if (!colAttr || !restAttr) return;

  const baseCol = new T.Color(layers.baseColor);
  const coatCol = new T.Color(layers.coatColor);
  const detailCol = new T.Color(layers.detailColor);
  const cx = (bounds.minPos[0]! + bounds.maxPos[0]!) * 0.5;
  const cy = (bounds.minPos[1]! + bounds.maxPos[1]!) * 0.5;
  const cz = (bounds.minPos[2]! + bounds.maxPos[2]!) * 0.5;
  const invSpan = 1 / Math.max(0.1, bounds.span);
  const cur = new T.Color();

  for (let i = 0; i < colAttr.count; i++) {
    // Never paint over eyeballs (region === 1)
    if (surfAttr && Math.abs(surfAttr.getX(i) - 1) < 0.4) continue;

    const rx = (restAttr.getX(i) - cx) * invSpan;
    const ry = (restAttr.getY(i) - cy) * invSpan;
    const rz = (restAttr.getZ(i) - cz) * invSpan;
    const ny = axisAttr ? axisAttr.getY(i) : 0;

    let regionW = 1;
    if (layers.regionMask === 'dorsal') regionW = T.MathUtils.smoothstep(ny, 0.05, 0.55);
    else if (layers.regionMask === 'head') regionW = T.MathUtils.smoothstep(rz, 0.12, 0.34);
    else if (layers.regionMask === 'limbs') regionW = T.MathUtils.smoothstep(-ry, 0.08, 0.36);
    else if (layers.regionMask === 'torso')
      regionW = (1 - T.MathUtils.smoothstep(-ry, 0.14, 0.38)) * (1 - T.MathUtils.smoothstep(rz, 0.25, 0.45));
    if (regionW <= 0.005) continue;

    cur.setRGB(colAttr.getX(i), colAttr.getY(i), colAttr.getZ(i));
    if (layers.baseStrength > 0.001) {
      cur.lerp(baseCol, layers.baseStrength * regionW);
    }
    if (layers.coatPattern !== 'none' && layers.coatStrength > 0.001) {
      const m = evalCoatPattern(layers.coatPattern, rx, ry, rz, layers.coatScale, ny);
      if (m > 0.001) cur.lerp(coatCol, m * layers.coatStrength * regionW);
    }
    if (layers.detailPattern !== 'none' && layers.detailStrength > 0.001) {
      const m = evalDetailPattern(layers.detailPattern, rx, ry, rz, ny);
      if (m > 0.001) cur.lerp(detailCol, m * layers.detailStrength * regionW);
    }
    colAttr.setXYZ(i, cur.r, cur.g, cur.b);
  }
  colAttr.needsUpdate = true;
}

/**
 * Organic tissue root blending for grafted/free-mounted parts: smoothly transitions proximal
 * skirt vertex colors and shading normals into the host dermis along a calibrated distance band.
 */
export function blendMountedRootTissue(
  mergedGeometry: T.BufferGeometry,
  hostVertCount: number,
  hostCoreCount: number,
  blendRadius: number,
): void {
  const posAttr = mergedGeometry.attributes.position as T.BufferAttribute;
  const colAttr = mergedGeometry.attributes.color as T.BufferAttribute | undefined;
  const normAttr = mergedGeometry.attributes.normal as T.BufferAttribute | undefined;
  const idx = mergedGeometry.index?.array;
  if (!colAttr || !normAttr || !idx || posAttr.count <= hostVertCount || hostCoreCount < 3) return;

  const coreTris: number[] = [];
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i]!,
      b = idx[i + 1]!,
      c = idx[i + 2]!;
    if (a < hostCoreCount && b < hostCoreCount && c < hostCoreCount) coreTris.push(a, b, c);
  }
  if (!coreTris.length) return;

  const bvh = FlatBVH.build(posAttr.array as Float32Array, new Uint32Array(coreTris));
  const maxDistSq = blendRadius * blendRadius;
  const hostN = new T.Vector3();
  const partN = new T.Vector3();

  for (let i = hostVertCount; i < posAttr.count; i++) {
    const hit = bvh.closestPointToPoint(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i), maxDistSq);
    if (!hit) continue;
    const dist = Math.sqrt(hit.distanceSq);
    const t = 1 - T.MathUtils.smoothstep(dist, 0, blendRadius);
    if (t <= 0.01) continue;

    const v0 = bvh.indices[hit.triangleIndex * 3]!;
    const blendC = t * 0.72;
    colAttr.setXYZ(
      i,
      colAttr.getX(i) + (colAttr.getX(v0) - colAttr.getX(i)) * blendC,
      colAttr.getY(i) + (colAttr.getY(v0) - colAttr.getY(i)) * blendC,
      colAttr.getZ(i) + (colAttr.getZ(v0) - colAttr.getZ(i)) * blendC,
    );
    hostN.set(normAttr.getX(v0), normAttr.getY(v0), normAttr.getZ(v0));
    partN.set(normAttr.getX(i), normAttr.getY(i), normAttr.getZ(i));
    partN.lerp(hostN, t * 0.45).normalize();
    normAttr.setXYZ(i, partN.x, partN.y, partN.z);
  }
  colAttr.needsUpdate = true;
  normAttr.needsUpdate = true;
}
