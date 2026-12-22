// UTF-8. G2 · 基因驱动反应扩散花纹（Gray-Scott Reaction-Diffusion SkinPaint 层）
//
// 数学方程：
//   ∂U/∂t = Du·∇²U − U·V² + F·(1 − U)
//   ∂V/∂t = Dv·∇²V + U·V² − (F + k)·V
//
// 参数 (F, k) 编码在 B1 二倍体基因组 Chr6 中，可遗传、杂交与突变：
// - spots   (F=0.035, k=0.065) → 斑点 / 豹纹
// - stripes (F=0.026, k=0.055) → 斑马条纹
// - coral   (F=0.054, k=0.062) → 珊瑚分枝
// - maze    (F=0.029, k=0.057) → 迷宫回纹
//
// 产出无缝平铺的 RGBA 色彩图与切线空间凹凸法线图，可直接叠印到 512×512 SkinPaint 皮肤贴图上。

import { srgbHexToBytes } from '@monster-world/engine-math/ColorMath';
import { mulberry32 } from '@monster-world/engine-math/Rng';
import { clamp } from '@monster-world/engine-math/Scalar';

export interface GrayScottParams {
  readonly feed: number;
  readonly kill: number;
  readonly seed?: number;
  /** 模拟分辨率（默认 96，约 3–6ms 即可跑完 420 步收敛，再双线性上采样至任意贴图尺寸）。 */
  readonly gridSize?: number;
  readonly iterations?: number;
  readonly du?: number;
  readonly dv?: number;
}

export interface TuringPatternField {
  readonly size: number;
  /** 化学物质 V 的稳态浓度场 [0..1]，高值对应斑纹凸起区域。 */
  readonly fieldV: Float32Array;
  readonly minV: number;
  readonly maxV: number;
}


function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(clean)) return [200, 140, 80];
  return srgbHexToBytes(clean);
}

/** 求解周期边界 2D Gray-Scott 反应扩散 PDE，输出归一化斑纹场 V ∈ [0, 1]。 */
export function solveGrayScottField(params: GrayScottParams): TuringPatternField {
  const iterations = Math.max(80, Math.min(1400, Math.round(params.iterations ?? 440)));
  return solveGrayScottStages(params, [iterations])[0]!;
}

/** Snapshots of the same periodic simulation. Earlier stages do not restart or reseed the solver. */
export function solveGrayScottStages(params: GrayScottParams, steps: readonly number[]): TuringPatternField[] {
  if (!steps.length || steps.some((n, i) => !Number.isInteger(n) || n < 1 || n > 1400 || (i > 0 && n <= steps[i - 1]!))) {
    throw new RangeError('Gray-Scott snapshots require increasing steps between 1 and 1400');
  }
  const stages: TuringPatternField[] = [];
  const N = Math.max(24, Math.min(192, Math.round(params.gridSize ?? 80)));
  const F = clamp(params.feed, 0.012, 0.08);
  const k = clamp(params.kill, 0.042, 0.072);
  const du = params.du ?? 0.16;
  const dv = params.dv ?? 0.08;
  const iters = steps[steps.length - 1]!;

  const len = N * N;
  let u = new Float32Array(len).fill(1);
  let v = new Float32Array(len);
  let uNext = new Float32Array(len);
  let vNext = new Float32Array(len);

  // 确定性播种 14 个微小扰动核心
  const rand = mulberry32((params.seed ?? Math.round(F * 1e6 + k * 1e4)) || 1337);
  const patches = Math.max(8, Math.round((N / 80) * 16));
  for (let p = 0; p < patches; p++) {
    const cx = Math.floor(rand() * N);
    const cy = Math.floor(rand() * N);
    const r = Math.max(2, Math.floor(N * 0.045));
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > r * r) continue;
        const x = (cx + dx + N) % N;
        const y = (cy + dy + N) % N;
        const idx = y * N + x;
        u[idx] = 0.5 + (rand() - 0.5) * 0.06;
        v[idx] = 0.25 + (rand() - 0.5) * 0.06;
      }
    }
  }

  for (let step = 0; step < iters; step++) {
    for (let y = 0; y < N; y++) {
      const ym = ((y - 1 + N) % N) * N;
      const y0 = y * N;
      const yp = ((y + 1) % N) * N;
      for (let x = 0; x < N; x++) {
        const xm = (x - 1 + N) % N;
        const xp = (x + 1) % N;
        const i = y0 + x;
        const uc = u[i]!;
        const vc = v[i]!;

        // 9 点各向同性拉普拉斯核（权重：正交 0.2，对角 0.05，中心 -1.0）
        const lapU =
          0.2 * (u[y0 + xm]! + u[y0 + xp]! + u[ym + x]! + u[yp + x]!) +
          0.05 * (u[ym + xm]! + u[ym + xp]! + u[yp + xm]! + u[yp + xp]!) -
          uc;
        const lapV =
          0.2 * (v[y0 + xm]! + v[y0 + xp]! + v[ym + x]! + v[yp + x]!) +
          0.05 * (v[ym + xm]! + v[ym + xp]! + v[yp + xm]! + v[yp + xp]!) -
          vc;

        const uvv = uc * vc * vc;
        uNext[i] = clamp(uc + du * lapU - uvv + F * (1 - uc), 0, 1);
        vNext[i] = clamp(vc + dv * lapV + uvv - (F + k) * vc, 0, 1);
      }
    }
    const tu = u; u = uNext; uNext = tu;
    const tv = v; v = vNext; vNext = tv;
    if (step + 1 === steps[stages.length]) stages.push(snapshot(N, v));
  }
  return stages;
}

function snapshot(N: number, v: Float32Array): TuringPatternField {
  const len = v.length;
  let minV = Infinity;
  let maxV = -Infinity;
  for (let i = 0; i < len; i++) {
    const val = v[i]!;
    if (val < minV) minV = val;
    if (val > maxV) maxV = val;
  }
  const span = maxV - minV;
  const normalized = new Float32Array(len);
  if (span > 1e-4) {
    for (let i = 0; i < len; i++) normalized[i] = clamp((v[i]! - minV) / span, 0, 1);
  }
  return { size: N, fieldV: normalized, minV, maxV };
}

/** 双线性周期采样斑纹场。 */
export function sampleTuringField(field: TuringPatternField, u: number, v: number): number {
  const N = field.size;
  const fx = (((u % 1) + 1) % 1) * N;
  const fy = (((v % 1) + 1) % 1) * N;
  const x0 = Math.floor(fx) % N;
  const y0 = Math.floor(fy) % N;
  const x1 = (x0 + 1) % N;
  const y1 = (y0 + 1) % N;
  const tx = fx - Math.floor(fx);
  const ty = fy - Math.floor(fy);

  const a = field.fieldV[y0 * N + x0]!;
  const b = field.fieldV[y0 * N + x1]!;
  const c = field.fieldV[y1 * N + x0]!;
  const d = field.fieldV[y1 * N + x1]!;
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

/** 将反应扩散场渲染为指定分辨率的无缝 RGBA 色彩图与切线空间凹凸法线图。 */
export function rasterizeTuringTextures(
  field: TuringPatternField,
  options: {
    width?: number;
    baseHex: string;
    patternHex: string;
    tileRepeat?: number;
    contrast?: number;
    bumpStrength?: number;
  },
): { width: number; diffuseRgba: Uint8Array; normalRgba: Uint8Array } {
  const W = Math.max(32, Math.min(512, Math.round(options.width ?? 256)));
  const repeat = clamp(options.tileRepeat ?? 2.0, 0.5, 6.0);
  const contrast = clamp(options.contrast ?? 1.8, 0.5, 4.0);
  const bump = clamp(options.bumpStrength ?? 2.4, 0, 6);
  const [br, bg, bb] = hexToRgb(options.baseHex);
  const [pr, pg, pb] = hexToRgb(options.patternHex);

  const diffuseRgba = new Uint8Array(W * W * 4);
  const normalRgba = new Uint8Array(W * W * 4);
  const heights = new Float32Array(W * W);

  for (let y = 0; y < W; y++) {
    const vCoord = (y / W) * repeat;
    for (let x = 0; x < W; x++) {
      const uCoord = (x / W) * repeat;
      const raw = sampleTuringField(field, uCoord, vCoord);
      // S 曲线锐化花纹边界
      const m = clamp(0.5 + (raw - 0.5) * contrast, 0, 1);
      const mask = m * m * (3 - 2 * m);
      heights[y * W + x] = mask;
      const o = (y * W + x) * 4;
      diffuseRgba[o] = Math.round(br + (pr - br) * mask);
      diffuseRgba[o + 1] = Math.round(bg + (pg - bg) * mask);
      diffuseRgba[o + 2] = Math.round(bb + (pb - bb) * mask);
      diffuseRgba[o + 3] = 255;
    }
  }

  for (let y = 0; y < W; y++) {
    const ym = (y - 1 + W) % W;
    const yp = (y + 1) % W;
    for (let x = 0; x < W; x++) {
      const xm = (x - 1 + W) % W;
      const xp = (x + 1) % W;
      const dx = (heights[y * W + xp]! - heights[y * W + xm]!) * bump;
      const dy = (heights[yp * W + x]! - heights[ym * W + x]!) * bump;
      const inv = 1 / Math.hypot(-dx, -dy, 1);
      const o = (y * W + x) * 4;
      normalRgba[o] = Math.round(((-dx * inv) * 0.5 + 0.5) * 255);
      normalRgba[o + 1] = Math.round(((-dy * inv) * 0.5 + 0.5) * 255);
      normalRgba[o + 2] = Math.round(((inv) * 0.5 + 0.5) * 255);
      normalRgba[o + 3] = 255;
    }
  }

  return { width: W, diffuseRgba, normalRgba };
}

/** 将 Turing 花纹混合叠加到已有 SkinPaint RGBA 漫反射图集（原地非破坏性可调透明度）。 */
export function compositeTuringOntoSkinAtlas(
  atlasRgba: Uint8Array,
  atlasSize: number,
  field: TuringPatternField,
  patternHex: string,
  strength = 0.65,
  tileRepeat = 2.5,
): void {
  const [pr, pg, pb] = hexToRgb(patternHex);
  const alphaMax = clamp(strength, 0, 1);
  for (let y = 0; y < atlasSize; y++) {
    const vCoord = (y / atlasSize) * tileRepeat;
    for (let x = 0; x < atlasSize; x++) {
      const uCoord = (x / atlasSize) * tileRepeat;
      const raw = sampleTuringField(field, uCoord, vCoord);
      const t = clamp((raw - 0.35) / 0.45, 0, 1);
      const mask = t * t * (3 - 2 * t) * alphaMax;
      if (mask <= 0.004) continue;
      const o = (y * atlasSize + x) * 4;
      atlasRgba[o] = Math.round(atlasRgba[o]! * (1 - mask) + pr * mask);
      atlasRgba[o + 1] = Math.round(atlasRgba[o + 1]! * (1 - mask) + pg * mask);
      atlasRgba[o + 2] = Math.round(atlasRgba[o + 2]! * (1 - mask) + pb * mask);
    }
  }
}
