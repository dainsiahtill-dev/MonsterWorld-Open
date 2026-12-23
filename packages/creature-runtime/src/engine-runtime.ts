import * as T from 'three';
import { FlatBVH } from '../../engine-math/src/FlatBVH';
import { simplifyGeometryQEM, taubinSmoothGeometry } from '../../engine-math/src/MeshProcessing';

export type DisplayMeshMode = 'native' | 'taubin' | 'lod1' | 'lod2';
export type GraphicsQualityTier = 'low' | 'medium' | 'high';
export type EnvironmentPresetId = 'valley_day' | 'studio_soft' | 'dusk_warm' | 'night_cool';

export interface EnvironmentPreset {
  id: EnvironmentPresetId;
  label: string;
  exposure: number;
  fogColor: string;
  fogDensity: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  keyColor: string;
  keyIntensity: number;
  fillColor: string;
  fillIntensity: number;
}

export const ENVIRONMENT_PRESETS: Record<EnvironmentPresetId, EnvironmentPreset> = {
  valley_day: {
    id: 'valley_day',
    label: '山谷日光',
    exposure: 0.98,
    fogColor: '#bee4eb',
    fogDensity: 0.032,
    hemiSky: '#e4f2ff',
    hemiGround: '#dfb591',
    hemiIntensity: 1.45,
    keyColor: '#fff4d5',
    keyIntensity: 1.62,
    fillColor: '#ffebc6',
    fillIntensity: 1.86,
  },
  studio_soft: {
    id: 'studio_soft',
    label: '柔光棚拍',
    exposure: 1.06,
    fogColor: '#dbe8ec',
    fogDensity: 0.018,
    hemiSky: '#ffffff',
    hemiGround: '#cfd8df',
    hemiIntensity: 1.65,
    keyColor: '#fffaf0',
    keyIntensity: 1.45,
    fillColor: '#dcecff',
    fillIntensity: 1.25,
  },
  dusk_warm: {
    id: 'dusk_warm',
    label: '黄昏暖光',
    exposure: 1.02,
    fogColor: '#e8b691',
    fogDensity: 0.036,
    hemiSky: '#ffd4a3',
    hemiGround: '#825747',
    hemiIntensity: 1.28,
    keyColor: '#ffad66',
    keyIntensity: 2.05,
    fillColor: '#b38aff',
    fillIntensity: 0.95,
  },
  night_cool: {
    id: 'night_cool',
    label: '星夜冷光',
    exposure: 0.92,
    fogColor: '#1d2d46',
    fogDensity: 0.044,
    hemiSky: '#78a6e8',
    hemiGround: '#243045',
    hemiIntensity: 1.05,
    keyColor: '#9fd0ff',
    keyIntensity: 1.42,
    fillColor: '#69ffe3',
    fillIntensity: 0.85,
  },
};

export interface ComplexityBudget {
  boneCount: number;
  maxBones: number;
  vertexCount: number;
  triangleCount: number;
  freeMountCount: number;
  editCount: number;
  budgetRatio: number;
  tier: 'light' | 'balanced' | 'dense' | 'near_limit';
  summary: string;
}

export function computeComplexityBudget(input: {
  boneCount: number;
  maxBones?: number;
  vertexCount: number;
  triangleCount: number;
  freeMountCount: number;
  editCount: number;
}): ComplexityBudget {
  const maxBones = input.maxBones ?? 128;
  const boneScore = input.boneCount / maxBones;
  const vertScore = input.vertexCount / 62000;
  const partScore = (input.freeMountCount + input.editCount) / 48;
  const budgetRatio = Math.min(1, Math.max(boneScore, vertScore * 0.85, partScore * 0.65));
  const tier =
    budgetRatio >= 0.85
      ? 'near_limit'
      : budgetRatio >= 0.6
        ? 'dense'
        : budgetRatio >= 0.32
          ? 'balanced'
          : 'light';
  const summary = `${input.boneCount}/${maxBones} 骨 · ${(input.triangleCount / 1000).toFixed(1)}k 面${
    input.freeMountCount ? ` · +${input.freeMountCount} 自由件` : ''
  }`;
  return {
    boneCount: input.boneCount,
    maxBones,
    vertexCount: input.vertexCount,
    triangleCount: input.triangleCount,
    freeMountCount: input.freeMountCount,
    editCount: input.editCount,
    budgetRatio,
    tier,
    summary,
  };
}

/**
 * Apply real-time Taubin volume-preserving smoothing or QEM LOD decimation
 * while reprojecting all True GPU DQS skinning and SkinPaint shader attributes
 * (`mwJoint`, `mwWeight`, `color`, `mwRest`, `mwAxis`, `mwLens`, `mwSurface`, `mwCavity`).
 */
export function applyDisplayMeshMode(source: T.BufferGeometry, mode: DisplayMeshMode): T.BufferGeometry {
  if (mode === 'native') return source;
  if (mode === 'taubin') {
    return taubinSmoothGeometry(source, 3, 0.45, -0.48);
  }
  const ratio = mode === 'lod1' ? 0.55 : 0.32;
  const qem = simplifyGeometryQEM(source, ratio, { preserveBoundaries: true });
  const dst = qem.geometry;
  const srcPos = source.attributes.position as T.BufferAttribute;
  const srcIdx = source.index;
  const dstPos = dst.attributes.position as T.BufferAttribute;

  if (!srcIdx || !dstPos.count) return dst;
  const bvh = FlatBVH.build(srcPos.array as Float32Array, new Uint32Array(srcIdx.array));

  const copyFloatAttr = (name: string, itemSize: number) => {
    const srcAttr = source.attributes[name] as T.BufferAttribute | undefined;
    if (!srcAttr) return;
    const out = new Float32Array(dstPos.count * itemSize);
    dst.setAttribute(name, new T.BufferAttribute(out, itemSize));
  };
  const srcJoint = source.attributes.mwJoint as T.BufferAttribute | undefined;
  const dstJoint = srcJoint ? new Uint8Array(dstPos.count * 4) : undefined;
  if (dstJoint) dst.setAttribute('mwJoint', new T.Uint8BufferAttribute(dstJoint, 4));

  const floatAttrs: Array<[string, number]> = [
    ['color', 3],
    ['mwWeight', 4],
    ['mwRest', 3],
    ['mwAxis', 3],
    ['mwLens', 3],
    ['mwSurface', 2],
    ['mwCavity', 1],
  ];
  for (const [name, size] of floatAttrs) copyFloatAttr(name, size);

  for (let i = 0; i < dstPos.count; i++) {
    const hit = bvh.closestPointToPoint(dstPos.getX(i), dstPos.getY(i), dstPos.getZ(i));
    const v0 = hit ? bvh.indices[hit.triangleIndex * 3]! : 0;
    if (dstJoint && srcJoint) {
      for (let k = 0; k < 4; k++) dstJoint[i * 4 + k] = srcJoint.array[v0 * 4 + k]!;
    }
    for (const [name, size] of floatAttrs) {
      const sAttr = source.attributes[name] as T.BufferAttribute | undefined;
      const dAttr = dst.attributes[name] as T.BufferAttribute | undefined;
      if (!sAttr || !dAttr) continue;
      for (let k = 0; k < size; k++) {
        (dAttr.array as Float32Array)[i * size + k] = sAttr.array[v0 * size + k]!;
      }
    }
  }
  dst.userData = { ...source.userData, displayMeshMode: mode, qemReduction: qem.reductionRatio };
  dst.computeBoundingSphere();
  return dst;
}

/**
 * Coalesces burst geometry/sculpt rebuild requests so rapid pointer/slider input
 * executes only the latest pending payload per frame without redundant WASM stalls.
 */
export class CoalescedAsyncPump<T> {
  private pending?: T;
  private scheduled = false;
  lastDurationMs = 0;
  totalRuns = 0;
  coalescedDrops = 0;

  constructor(private readonly worker: (payload: T) => void | Promise<void>) {}

  enqueue(payload: T): void {
    if (this.pending !== undefined) this.coalescedDrops++;
    this.pending = payload;
    if (this.scheduled) return;
    this.scheduled = true;
    const schedule =
      typeof requestAnimationFrame === 'function'
        ? (fn: () => void) => requestAnimationFrame(fn)
        : (fn: () => void) => queueMicrotask(fn);
    schedule(() => {
      void this.flush();
    });
  }

  async flush(): Promise<void> {
    this.scheduled = false;
    if (this.pending === undefined) return;
    const payload = this.pending;
    this.pending = undefined;
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    await this.worker(payload);
    this.lastDurationMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
    this.totalRuns++;
    if (this.pending !== undefined && !this.scheduled) {
      this.enqueue(this.pending);
    }
  }

  cancel(): void {
    this.pending = undefined;
    this.scheduled = false;
  }
}

/** Apply an environment lighting & fog preset cleanly onto an existing Three.js scene. */
export function applyEnvironmentPreset(
  scene: T.Scene,
  renderer: T.WebGLRenderer,
  presetId: EnvironmentPresetId,
): void {
  const p = ENVIRONMENT_PRESETS[presetId] ?? ENVIRONMENT_PRESETS.valley_day;
  renderer.toneMappingExposure = p.exposure;
  if (scene.fog instanceof T.FogExp2) {
    scene.fog.color.set(p.fogColor);
    scene.fog.density = p.fogDensity;
  }
  const dirLights: T.DirectionalLight[] = [];
  for (const child of scene.children) {
    if (child instanceof T.HemisphereLight) {
      child.color.set(p.hemiSky);
      child.groundColor.set(p.hemiGround);
      child.intensity = p.hemiIntensity;
    } else if (child instanceof T.DirectionalLight) {
      dirLights.push(child);
    }
  }
  if (dirLights[0]) {
    dirLights[0].color.set(p.keyColor);
    dirLights[0].intensity = p.keyIntensity;
  }
  if (dirLights[1]) {
    dirLights[1].color.set(p.fillColor);
    dirLights[1].intensity = p.fillIntensity;
  }
}

export function applyGraphicsQuality(
  renderer: T.WebGLRenderer,
  canvas: HTMLCanvasElement,
  tier: GraphicsQualityTier,
): number {
  const dpr = typeof devicePixelRatio === 'number' ? devicePixelRatio : 1;
  const ratio = tier === 'low' ? 0.85 : tier === 'medium' ? Math.min(1.25, dpr) : Math.min(2, dpr);
  renderer.shadowMap.enabled = tier !== 'low';
  renderer.setPixelRatio(ratio);
  renderer.setSize(canvas.clientWidth || 1, canvas.clientHeight || 1, false);
  return ratio;
}
