// UTF-8. Clean-Room Graph-Agnostic Bounded Biharmonic Weights (Jacobson et al., SIGGRAPH 2011)
// Solved via Geodesic Harmonic SOR Warm-Start + Projected Biharmonic Smoothing
// with Duchi (2008) Exact Probability Simplex Projection.

import { projectOntoSimplex } from './Scalar.ts';

export interface WeightedGraphAdjacency {
  readonly neighbors: readonly Int32Array[];
  readonly weights: readonly Float32Array[];
  readonly diagSum: Float32Array;
}

export interface BoundedBiharmonicGraphOptions {
  readonly harmonicIters?: number;
  readonly biharmonicIters?: number;
  readonly omegaSor?: number;
  readonly biharmonicStep?: number;
  /** Optional predicate returning true when `(nodeIndex, boneIndex)` must be pinned to 0 (e.g. contralateral limb / oral fissure cut). */
  readonly isForbidden?: (nodeIndex: number, boneIndex: number) => boolean;
  /** When true, prevents biharmonic smoothing from bleeding into bones that had zero harmonic support. */
  readonly enforceHarmonicSupportBarrier?: boolean;
  /** Optional fallback bone index per node for disconnected floating micro-shells whose harmonic row sum is 0. */
  readonly fallbackBonePerNode?: ArrayLike<number>;
}

/**
 * Solves Bounded Biharmonic Weights in-place on `bbw` (`Float32Array[nodeCount * boneCount]`)
 * over an arbitrary weighted Laplacian graph (tetrahedral cage or cotangent triangle surface).
 *
 * Callers pre-populate `bbw` with Dirichlet boundary conditions where `isPinned[i] === 1`
 * and initial guesses on free nodes (`isPinned[i] === 0`).
 */
export function solveBoundedBiharmonicOnGraph(
  graph: WeightedGraphAdjacency,
  nodeCount: number,
  boneCount: number,
  bbw: Float32Array,
  isPinned: Uint8Array,
  options: BoundedBiharmonicGraphOptions = {},
): Float32Array {
  const { neighbors, weights, diagSum } = graph;
  const harmIters = options.harmonicIters ?? 90;
  const biharmIters = options.biharmonicIters ?? 45;
  const omegaSor = options.omegaSor ?? 1.48;
  const stepSize = options.biharmonicStep ?? 0.22;
  const isForbidden = options.isForbidden;
  const enforceBarrier = options.enforceHarmonicSupportBarrier ?? false;
  const fallbackBone = options.fallbackBonePerNode;

  // Stage A: Geodesic Harmonic SOR solve (L w = 0 -> zero air-gap cross-bleed, exact [0, 1] bounds)
  for (let it = 0; it < harmIters; it++) {
    for (let i = 0; i < nodeCount; i++) {
      if (isPinned[i]) continue;
      const nb = neighbors[i]!;
      if (nb.length === 0) continue;
      const wt = weights[i]!;
      const invD = 1 / diagSum[i]!;
      const base = i * boneCount;

      for (let j = 0; j < boneCount; j++) {
        if (isForbidden?.(i, j)) {
          bbw[base + j] = 0;
          continue;
        }
        let acc = 0;
        for (let k = 0; k < nb.length; k++) {
          acc += wt[k]! * bbw[nb[k]! * boneCount + j]!;
        }
        const avg = acc * invD;
        bbw[base + j] = Math.max(0, bbw[base + j]! + omegaSor * (avg - bbw[base + j]!));
      }
    }
  }

  const scratch = new Float32Array(boneCount);
  for (let i = 0; i < nodeCount; i++) {
    if (isPinned[i]) continue;
    const base = i * boneCount;
    if (fallbackBone) {
      let rowSum = 0;
      for (let j = 0; j < boneCount; j++) rowSum += bbw[base + j]!;
      if (rowSum < 1e-6) {
        bbw[base + fallbackBone[i]!] = 1.0;
        isPinned[i] = 1;
        continue;
      }
    }
    projectOntoSimplex(bbw, base, boneCount, scratch);
  }

  if (biharmIters <= 0) return bbw;

  let harmonicSupport: Uint8Array | null = null;
  if (enforceBarrier) {
    harmonicSupport = new Uint8Array(nodeCount * boneCount);
    for (let k = 0; k < bbw.length; k++) {
      if (bbw[k]! > 1e-4) harmonicSupport[k] = 1;
    }
  }

  // Stage B: Projected Biharmonic Energy Minimization min 0.5 * || L w ||^2 s.t. w in Simplex & Dirichlet BCs
  const lap = new Float32Array(nodeCount * boneCount);
  for (let it = 0; it < biharmIters; it++) {
    for (let i = 0; i < nodeCount; i++) {
      const nb = neighbors[i]!;
      if (nb.length === 0) continue;
      const wt = weights[i]!;
      const invD = 1 / diagSum[i]!;
      const base = i * boneCount;
      for (let j = 0; j < boneCount; j++) {
        let avg = 0;
        for (let k = 0; k < nb.length; k++) avg += wt[k]! * bbw[nb[k]! * boneCount + j]!;
        lap[base + j] = bbw[base + j]! - avg * invD;
      }
    }

    for (let i = 0; i < nodeCount; i++) {
      if (isPinned[i]) continue;
      const nb = neighbors[i]!;
      if (nb.length === 0) continue;
      const wt = weights[i]!;
      const invD = 1 / diagSum[i]!;
      const base = i * boneCount;
      for (let j = 0; j < boneCount; j++) {
        if ((harmonicSupport && !harmonicSupport[base + j]) || isForbidden?.(i, j)) {
          bbw[base + j] = 0;
          continue;
        }
        let avgLap = 0;
        for (let k = 0; k < nb.length; k++) avgLap += wt[k]! * lap[nb[k]! * boneCount + j]!;
        const bilap = lap[base + j]! - avgLap * invD;
        const nextVal = bbw[base + j]! - stepSize * bilap;
        bbw[base + j] = harmonicSupport ? Math.max(0, nextVal) : nextVal;
      }
      projectOntoSimplex(bbw, base, boneCount, scratch);
    }
  }

  return bbw;
}
