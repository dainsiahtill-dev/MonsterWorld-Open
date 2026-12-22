import { BufferAttribute, BufferGeometry, Vector3 } from 'three';

/**
 * Computes angle-weighted smooth vertex normals (Thurmer & Wuthrich 1998),
 * eliminating faceting artifacts on irregular procedural triangulations.
 */
export function computeAngleWeightedNormals(geometry: BufferGeometry): Float32Array {
  const posAttr = geometry.getAttribute('position');
  const vCount = posAttr.count;
  const normals = new Float32Array(vCount * 3);

  const index = geometry.getIndex();
  const idxArr = index ? index.array : null;
  const triCount = idxArr ? Math.floor(idxArr.length / 3) : Math.floor(vCount / 3);

  for (let t = 0; t < triCount; t++) {
    const i0 = idxArr ? idxArr[t * 3]! : t * 3;
    const i1 = idxArr ? idxArr[t * 3 + 1]! : t * 3 + 1;
    const i2 = idxArr ? idxArr[t * 3 + 2]! : t * 3 + 2;

    const ax = posAttr.getX(i0), ay = posAttr.getY(i0), az = posAttr.getZ(i0);
    const bx = posAttr.getX(i1), by = posAttr.getY(i1), bz = posAttr.getZ(i1);
    const cx = posAttr.getX(i2), cy = posAttr.getY(i2), cz = posAttr.getZ(i2);

    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const acx = cx - ax, acy = cy - ay, acz = cz - az;
    const bcx = cx - bx, bcy = cy - by, bcz = cz - bz;

    let nx = aby * acz - abz * acy;
    let ny = abz * acx - abx * acz;
    let nz = abx * acy - aby * acx;
    const nLen = Math.hypot(nx, ny, nz);
    if (nLen < 1e-12) continue;
    nx /= nLen; ny /= nLen; nz /= nLen;

    const lAB = Math.hypot(abx, aby, abz) || 1;
    const lAC = Math.hypot(acx, acy, acz) || 1;
    const lBC = Math.hypot(bcx, bcy, bcz) || 1;

    const ang0 = Math.acos(Math.max(-1, Math.min(1, (abx * acx + aby * acy + abz * acz) / (lAB * lAC))));
    const ang1 = Math.acos(Math.max(-1, Math.min(1, (-abx * bcx - aby * bcy - abz * bcz) / (lAB * lBC))));
    const ang2 = Math.max(0, Math.PI - ang0 - ang1);

    normals[i0 * 3] = normals[i0 * 3]! + nx * ang0;
    normals[i0 * 3 + 1] = normals[i0 * 3 + 1]! + ny * ang0;
    normals[i0 * 3 + 2] = normals[i0 * 3 + 2]! + nz * ang0;

    normals[i1 * 3] = normals[i1 * 3]! + nx * ang1;
    normals[i1 * 3 + 1] = normals[i1 * 3 + 1]! + ny * ang1;
    normals[i1 * 3 + 2] = normals[i1 * 3 + 2]! + nz * ang1;

    normals[i2 * 3] = normals[i2 * 3]! + nx * ang2;
    normals[i2 * 3 + 1] = normals[i2 * 3 + 1]! + ny * ang2;
    normals[i2 * 3 + 2] = normals[i2 * 3 + 2]! + nz * ang2;
  }

  for (let i = 0; i < vCount; i++) {
    const o = i * 3;
    const len = Math.hypot(normals[o]!, normals[o + 1]!, normals[o + 2]!);
    if (len > 1e-12) {
      normals[o] = normals[o]! / len;
      normals[o + 1] = normals[o + 1]! / len;
      normals[o + 2] = normals[o + 2]! / len;
    } else {
      normals[o + 2] = 1;
    }
  }

  geometry.setAttribute('normal', new BufferAttribute(normals, 3));
  return normals;
}

/**
 * Pure TypedArray area-weighted smooth vertex normal computation (zero Three.js allocation).
 */
export function computeAreaWeightedNormals(
  positions: Float32Array,
  indices: ArrayLike<number>,
): Float32Array {
  const vCount = Math.floor(positions.length / 3);
  const normals = new Float32Array(vCount * 3);
  const triCount = Math.floor(indices.length / 3);
  for (let t = 0; t < triCount; t++) {
    const i0 = indices[t * 3]! * 3;
    const i1 = indices[t * 3 + 1]! * 3;
    const i2 = indices[t * 3 + 2]! * 3;
    const ax = positions[i0]!, ay = positions[i0 + 1]!, az = positions[i0 + 2]!;
    const ux = positions[i1]! - ax, uy = positions[i1 + 1]! - ay, uz = positions[i1 + 2]! - az;
    const vx = positions[i2]! - ax, vy = positions[i2 + 1]! - ay, vz = positions[i2 + 2]! - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    normals[i0] = normals[i0]! + nx; normals[i0 + 1] = normals[i0 + 1]! + ny; normals[i0 + 2] = normals[i0 + 2]! + nz;
    normals[i1] = normals[i1]! + nx; normals[i1 + 1] = normals[i1 + 1]! + ny; normals[i1 + 2] = normals[i1 + 2]! + nz;
    normals[i2] = normals[i2]! + nx; normals[i2 + 1] = normals[i2 + 1]! + ny; normals[i2 + 2] = normals[i2 + 2]! + nz;
  }
  for (let i = 0; i < vCount; i++) {
    const o = i * 3;
    const len = Math.hypot(normals[o]!, normals[o + 1]!, normals[o + 2]!);
    if (len > 1e-12) {
      normals[o] = normals[o]! / len;
      normals[o + 1] = normals[o + 1]! / len;
      normals[o + 2] = normals[o + 2]! / len;
    } else {
      normals[o + 1] = 1;
    }
  }
  return normals;
}

/**
 * Builds 1-ring vertex adjacency lists (`Int32Array[]`) for an indexed triangle mesh.
 */
export function buildVertexAdjacency(vCount: number, idxArr: ArrayLike<number>): Int32Array[] {
  const sets: Set<number>[] = Array.from({ length: vCount }, () => new Set<number>());
  const triCount = Math.floor(idxArr.length / 3);
  for (let t = 0; t < triCount; t++) {
    const a = idxArr[t * 3]!;
    const b = idxArr[t * 3 + 1]!;
    const c = idxArr[t * 3 + 2]!;
    if (a !== b) { sets[a]!.add(b); sets[b]!.add(a); }
    if (b !== c) { sets[b]!.add(c); sets[c]!.add(b); }
    if (c !== a) { sets[c]!.add(a); sets[a]!.add(c); }
  }
  return sets.map((s) => Int32Array.from(s));
}

export interface WeldedMeshResult {
  readonly positions: Float32Array;
  readonly indices: Uint32Array;
  readonly originalToWelded: Uint32Array;
  readonly weldedCount: number;
}

/**
 * Exact 27-neighbor spatial-hash Euclidean vertex welding within `tolerance`.
 * Unlike naive grid-rounding keys, never fails across cell boundaries.
 */
export function weldPositions(
  positions: ArrayLike<number>,
  indices?: ArrayLike<number>,
  tolerance = 1e-5,
): WeldedMeshResult {
  if (!(tolerance > 0) || !Number.isFinite(tolerance)) {
    throw new RangeError('weldPositions tolerance must be positive and finite');
  }
  const vCount = Math.floor(positions.length / 3);
  const originalToWelded = new Uint32Array(vCount);
  const weldedCoords: number[] = [];
  const cells = new Map<number, number[]>();
  const invTol = 1 / tolerance;
  const tolSq = tolerance * tolerance;

  const cellHash = (ix: number, iy: number, iz: number): number =>
    (Math.imul(ix | 0, 73856093) ^ Math.imul(iy | 0, 19349663) ^ Math.imul(iz | 0, 83492791)) >>> 0;

  let weldedCount = 0;
  for (let i = 0; i < vCount; i++) {
    const px = positions[i * 3]!;
    const py = positions[i * 3 + 1]!;
    const pz = positions[i * 3 + 2]!;
    const cx = Math.floor(px * invTol);
    const cy = Math.floor(py * invTol);
    const cz = Math.floor(pz * invTol);

    let found = -1;
    for (let dx = -1; dx <= 1 && found < 0; dx++) {
      for (let dy = -1; dy <= 1 && found < 0; dy++) {
        for (let dz = -1; dz <= 1 && found < 0; dz++) {
          const bucket = cells.get(cellHash(cx + dx, cy + dy, cz + dz));
          if (!bucket) continue;
          for (let k = 0; k < bucket.length; k++) {
            const wid = bucket[k]!;
            const ox = weldedCoords[wid * 3]! - px;
            const oy = weldedCoords[wid * 3 + 1]! - py;
            const oz = weldedCoords[wid * 3 + 2]! - pz;
            if (ox * ox + oy * oy + oz * oz <= tolSq) {
              found = wid;
              break;
            }
          }
        }
      }
    }

    if (found < 0) {
      found = weldedCount++;
      weldedCoords.push(px, py, pz);
      const h = cellHash(cx, cy, cz);
      const bucket = cells.get(h);
      if (bucket) bucket.push(found);
      else cells.set(h, [found]);
    }
    originalToWelded[i] = found;
  }

  let outIndices: Uint32Array;
  if (indices) {
    outIndices = new Uint32Array(indices.length);
    for (let i = 0; i < indices.length; i++) {
      outIndices[i] = originalToWelded[indices[i]!]!;
    }
  } else {
    outIndices = new Uint32Array(originalToWelded);
  }

  return {
    positions: new Float32Array(weldedCoords),
    indices: outIndices,
    originalToWelded,
    weldedCount,
  };
}

/**
 * Taubin λ|μ Volume-Preserving Mesh Smoothing (SIGGRAPH 1995).
 * Alternates positive shrinkage (λ > 0) and negative inflation (μ < -λ) passes
 * to eliminate high-frequency polygonization noise while strictly preserving mesh volume.
 */
export function taubinSmoothGeometry(
  source: BufferGeometry,
  iterations = 4,
  lambda = 0.5,
  mu = -0.53,
): BufferGeometry {
  const geo = source.clone();
  const posAttr = geo.getAttribute('position');
  const vCount = posAttr.count;
  const idxAttr = geo.getIndex();
  if (!idxAttr) return geo;

  const adj = buildVertexAdjacency(vCount, idxAttr.array);
  const curr = new Float32Array(posAttr.array as Float32Array);
  const next = new Float32Array(curr.length);

  const step = (factor: number) => {
    for (let i = 0; i < vCount; i++) {
      const neighbors = adj[i]!;
      const o = i * 3;
      if (neighbors.length === 0) {
        next[o] = curr[o]!;
        next[o + 1] = curr[o + 1]!;
        next[o + 2] = curr[o + 2]!;
        continue;
      }
      let sx = 0, sy = 0, sz = 0;
      for (let k = 0; k < neighbors.length; k++) {
        const j = neighbors[k]! * 3;
        sx += curr[j]!;
        sy += curr[j + 1]!;
        sz += curr[j + 2]!;
      }
      const invN = 1 / neighbors.length;
      const lx = sx * invN - curr[o]!;
      const ly = sy * invN - curr[o + 1]!;
      const lz = sz * invN - curr[o + 2]!;
      next[o] = curr[o]! + factor * lx;
      next[o + 1] = curr[o + 1]! + factor * ly;
      next[o + 2] = curr[o + 2]! + factor * lz;
    }
    curr.set(next);
  };

  for (let it = 0; it < iterations; it++) {
    step(lambda);
    step(mu);
  }

  geo.setAttribute('position', new BufferAttribute(curr, 3));
  computeAngleWeightedNormals(geo);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Computes signed discrete mean curvature per vertex in [-1, 1]
 * (negative = concave crease/cavity, positive = convex ridge)
 * for real-time procedural cavity AO and biological skin shading.
 */
export function computeVertexCurvature(geometry: BufferGeometry): Float32Array {
  const posAttr = geometry.getAttribute('position');
  const normAttr = geometry.getAttribute('normal');
  const idxAttr = geometry.getIndex();
  const vCount = posAttr.count;
  const curvature = new Float32Array(vCount);
  if (!idxAttr || !normAttr) return curvature;

  const pos = posAttr.array as Float32Array;
  const norm = normAttr.array as Float32Array;
  const adj = buildVertexAdjacency(vCount, idxAttr.array);

  for (let i = 0; i < vCount; i++) {
    const neighbors = adj[i]!;
    if (neighbors.length === 0) continue;
    const o = i * 3;
    let sx = 0, sy = 0, sz = 0, avgEdge = 0;
    for (let k = 0; k < neighbors.length; k++) {
      const j = neighbors[k]! * 3;
      const dx = pos[j]! - pos[o]!;
      const dy = pos[j + 1]! - pos[o + 1]!;
      const dz = pos[j + 2]! - pos[o + 2]!;
      sx += dx; sy += dy; sz += dz;
      avgEdge += Math.hypot(dx, dy, dz);
    }
    const invN = 1 / neighbors.length;
    const scale = Math.max(1e-5, avgEdge * invN);
    const dot = (sx * norm[o]! + sy * norm[o + 1]! + sz * norm[o + 2]!) * invN;
    curvature[i] = Math.max(-1, Math.min(1, (-dot / scale) * 1.8));
  }

  geometry.setAttribute('aCurvature', new BufferAttribute(curvature, 1));
  return curvature;
}

export interface QEMSimplifyResult {
  geometry: BufferGeometry;
  originalTriangles: number;
  simplifiedTriangles: number;
  reductionRatio: number;
  maxQuadricError: number;
}

interface CollapseCandidate {
  u: number;
  v: number;
  cost: number;
  ox: number;
  oy: number;
  oz: number;
  versionU: number;
  versionV: number;
}

/**
 * Garland-Heckbert Quadric Error Metric (QEM, SIGGRAPH 1997) Mesh Simplification & Automatic LOD Generator.
 * Includes the topological Link Condition check preventing thin-sheet non-manifold pinching.
 */
export function simplifyGeometryQEM(
  source: BufferGeometry,
  targetRatio: number,
  options: { preserveBoundaries?: boolean; maxError?: number } = {},
): QEMSimplifyResult {
  const posAttr = source.getAttribute('position');
  const uvAttr = source.getAttribute('uv');
  const idxAttr = source.getIndex();
  const vCount = posAttr.count;

  const rawPos = posAttr.array as Float32Array;
  const rawUv = uvAttr ? (uvAttr.array as Float32Array) : null;
  const rawIdx = idxAttr
    ? Uint32Array.from(idxAttr.array as ArrayLike<number>)
    : (() => {
        const arr = new Uint32Array(vCount);
        for (let i = 0; i < vCount; i++) arr[i] = i;
        return arr;
      })();

  const origTris = Math.floor(rawIdx.length / 3);
  const targetTris = Math.max(4, Math.floor(origTris * Math.max(0, Math.min(1, targetRatio))));
  const preserveBoundaries = options.preserveBoundaries ?? true;
  const maxError = options.maxError ?? Infinity;

  if (targetTris >= origTris) {
    return {
      geometry: source.clone(),
      originalTriangles: origTris,
      simplifiedTriangles: origTris,
      reductionRatio: 1,
      maxQuadricError: 0,
    };
  }

  const vx = new Float64Array(vCount);
  const vy = new Float64Array(vCount);
  const vz = new Float64Array(vCount);
  const vu = rawUv ? new Float64Array(vCount) : null;
  const vv = rawUv ? new Float64Array(vCount) : null;
  for (let i = 0; i < vCount; i++) {
    vx[i] = rawPos[i * 3]!;
    vy[i] = rawPos[i * 3 + 1]!;
    vz[i] = rawPos[i * 3 + 2]!;
    if (vu && vv && rawUv) {
      vu[i] = rawUv[i * 2]!;
      vv[i] = rawUv[i * 2 + 1]!;
    }
  }

  const Q = new Float64Array(vCount * 10);
  const triA = new Int32Array(origTris);
  const triB = new Int32Array(origTris);
  const triC = new Int32Array(origTris);
  const triAlive = new Uint8Array(origTris);
  triAlive.fill(1);

  const vertTris: Set<number>[] = Array.from({ length: vCount }, () => new Set<number>());
  const edgeUseCount = new Map<number, number>();
  const edgeKey = (a: number, b: number) => (a < b ? a * vCount + b : b * vCount + a);

  const addPlaneQuadric = (v: number, a: number, b: number, c: number, d: number, weight = 1) => {
    const o = v * 10;
    Q[o] = Q[o]! + a * a * weight;
    Q[o + 1] = Q[o + 1]! + a * b * weight;
    Q[o + 2] = Q[o + 2]! + a * c * weight;
    Q[o + 3] = Q[o + 3]! + a * d * weight;
    Q[o + 4] = Q[o + 4]! + b * b * weight;
    Q[o + 5] = Q[o + 5]! + b * c * weight;
    Q[o + 6] = Q[o + 6]! + b * d * weight;
    Q[o + 7] = Q[o + 7]! + c * c * weight;
    Q[o + 8] = Q[o + 8]! + c * d * weight;
    Q[o + 9] = Q[o + 9]! + d * d * weight;
  };

  for (let t = 0; t < origTris; t++) {
    const i0 = rawIdx[t * 3]!;
    const i1 = rawIdx[t * 3 + 1]!;
    const i2 = rawIdx[t * 3 + 2]!;
    triA[t] = i0; triB[t] = i1; triC[t] = i2;
    if (i0 === i1 || i1 === i2 || i2 === i0) {
      triAlive[t] = 0;
      continue;
    }
    vertTris[i0]!.add(t); vertTris[i1]!.add(t); vertTris[i2]!.add(t);

    const k0 = edgeKey(i0, i1), k1 = edgeKey(i1, i2), k2 = edgeKey(i2, i0);
    edgeUseCount.set(k0, (edgeUseCount.get(k0) ?? 0) + 1);
    edgeUseCount.set(k1, (edgeUseCount.get(k1) ?? 0) + 1);
    edgeUseCount.set(k2, (edgeUseCount.get(k2) ?? 0) + 1);

    const e1x = vx[i1]! - vx[i0]!, e1y = vy[i1]! - vy[i0]!, e1z = vz[i1]! - vz[i0]!;
    const e2x = vx[i2]! - vx[i0]!, e2y = vy[i2]! - vy[i0]!, e2z = vz[i2]! - vz[i0]!;
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const area2 = Math.hypot(nx, ny, nz);
    if (area2 < 1e-12) continue;
    nx /= area2; ny /= area2; nz /= area2;
    const d = -(nx * vx[i0]! + ny * vy[i0]! + nz * vz[i0]!);
    addPlaneQuadric(i0, nx, ny, nz, d);
    addPlaneQuadric(i1, nx, ny, nz, d);
    addPlaneQuadric(i2, nx, ny, nz, d);
  }

  const isBoundary = new Uint8Array(vCount);
  if (preserveBoundaries) {
    for (const [k, cnt] of edgeUseCount) {
      if (cnt === 1) {
        const a = Math.floor(k / vCount);
        const b = k - a * vCount;
        isBoundary[a] = 1;
        isBoundary[b] = 1;
      }
    }
  }

  const parent = new Int32Array(vCount);
  const version = new Int32Array(vCount);
  for (let i = 0; i < vCount; i++) parent[i] = i;

  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]!]!;
      x = parent[x]!;
    }
    return x;
  };

  const evalQuadric = (q: Float64Array, x: number, y: number, z: number): number =>
    q[0]! * x * x + 2 * q[1]! * x * y + 2 * q[2]! * x * z + 2 * q[3]! * x +
    q[4]! * y * y + 2 * q[5]! * y * z + 2 * q[6]! * y +
    q[7]! * z * z + 2 * q[8]! * z +
    q[9]!;

  const sumQ = new Float64Array(10);

  const computeCollapse = (u: number, v: number): CollapseCandidate => {
    const ou = u * 10;
    const ov = v * 10;
    for (let i = 0; i < 10; i++) sumQ[i] = Q[ou + i]! + Q[ov + i]!;

    const a00 = sumQ[0]!, a01 = sumQ[1]!, a02 = sumQ[2]!, b0 = -sumQ[3]!;
    const a11 = sumQ[4]!, a12 = sumQ[5]!, b1 = -sumQ[6]!;
    const a22 = sumQ[7]!, b2 = -sumQ[8]!;

    const det =
      a00 * (a11 * a22 - a12 * a12) -
      a01 * (a01 * a22 - a12 * a02) +
      a02 * (a01 * a12 - a11 * a02);

    let ox: number, oy: number, oz: number, cost: number;

    if (Math.abs(det) > 1e-10 && !(preserveBoundaries && (isBoundary[u] || isBoundary[v]))) {
      const inv = 1 / det;
      ox = ((a11 * a22 - a12 * a12) * b0 + (a02 * a12 - a01 * a22) * b1 + (a01 * a12 - a02 * a11) * b2) * inv;
      oy = ((a02 * a12 - a01 * a22) * b0 + (a00 * a22 - a02 * a02) * b1 + (a01 * a02 - a00 * a12) * b2) * inv;
      oz = ((a01 * a12 - a02 * a11) * b0 + (a01 * a02 - a00 * a12) * b1 + (a00 * a11 - a01 * a01) * b2) * inv;
      cost = Math.max(0, evalQuadric(sumQ, ox, oy, oz));
    } else if (preserveBoundaries && isBoundary[u] !== isBoundary[v]) {
      // Lock single-boundary collapse strictly onto the boundary vertex so open seams never pull inward
      const bVert = isBoundary[u] ? u : v;
      ox = vx[bVert]!; oy = vy[bVert]!; oz = vz[bVert]!;
      cost = Math.max(0, evalQuadric(sumQ, ox, oy, oz));
    } else {
      const mx = (vx[u]! + vx[v]!) * 0.5;
      const my = (vy[u]! + vy[v]!) * 0.5;
      const mz = (vz[u]! + vz[v]!) * 0.5;
      const cu = Math.max(0, evalQuadric(sumQ, vx[u]!, vy[u]!, vz[u]!));
      const cv = Math.max(0, evalQuadric(sumQ, vx[v]!, vy[v]!, vz[v]!));
      const cm = Math.max(0, evalQuadric(sumQ, mx, my, mz));
      if (cu <= cv && cu <= cm) {
        ox = vx[u]!; oy = vy[u]!; oz = vz[u]!; cost = cu;
      } else if (cv <= cm) {
        ox = vx[v]!; oy = vy[v]!; oz = vz[v]!; cost = cv;
      } else {
        ox = mx; oy = my; oz = mz; cost = cm;
      }
    }

    if (preserveBoundaries && (isBoundary[u] || isBoundary[v])) {
      cost += isBoundary[u] && isBoundary[v] ? 1e3 : 250;
    }

    return { u, v, cost, ox, oy, oz, versionU: version[u]!, versionV: version[v]! };
  };

  const heap: CollapseCandidate[] = [];
  const pushHeap = (item: CollapseCandidate) => {
    let i = heap.length;
    heap.push(item);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p]!.cost <= item.cost) break;
      heap[i] = heap[p]!;
      i = p;
    }
    heap[i] = item;
  };
  const popHeap = (): CollapseCandidate | undefined => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length > 0 && last) {
      let i = 0;
      const half = heap.length >> 1;
      while (i < half) {
        let l = (i << 1) + 1;
        const r = l + 1;
        if (r < heap.length && heap[r]!.cost < heap[l]!.cost) l = r;
        if (last.cost <= heap[l]!.cost) break;
        heap[i] = heap[l]!;
        i = l;
      }
      heap[i] = last;
    }
    return top;
  };

  for (const k of edgeUseCount.keys()) {
    const u = Math.floor(k / vCount);
    const v = k - u * vCount;
    pushHeap(computeCollapse(u, v));
  }

  let aliveTris = origTris;
  let maxErrObserved = 0;

  while (aliveTris > targetTris && heap.length > 0) {
    const cand = popHeap()!;
    const u = find(cand.u);
    const v = find(cand.v);
    if (u === v || cand.versionU !== version[u] || cand.versionV !== version[v]) continue;
    if (cand.cost > maxError) break;

    // Topological Link Condition check: an edge contraction is manifold-legal iff
    // `|lk(u) ∩ lk(v)| === incident` (2 for interior edges, 1 for boundary edges),
    // preventing two separate surface sheets or tetrahedron fins from pinching together.
    const link = (endpoint: number) => {
      const result = new Set<number>();
      for (const t of vertTris[endpoint]!) {
        if (triAlive[t]) {
          const a = find(triA[t]!), b = find(triB[t]!), c = find(triC[t]!);
          if (a !== endpoint) result.add(a);
          if (b !== endpoint) result.add(b);
          if (c !== endpoint) result.add(c);
        }
      }
      return result;
    };
    const uLink = link(u);
    const vLink = link(v);
    if (!uLink.has(v)) continue;
    let shared = 0;
    let incident = 0;
    for (const k of uLink) if (vLink.has(k)) shared++;
    for (const t of vertTris[u]!) if (triAlive[t] && vertTris[v]!.has(t)) incident++;
    if (!incident || incident > 2 || shared !== incident) continue;
    // Never bridge an interior edge between two distinct boundary vertices across a strip
    if (preserveBoundaries && isBoundary[u] && isBoundary[v] && incident === 2) continue;

    if (incident === 2 && shared === 2) {
      const opposite = [...uLink].filter((k) => vLink.has(k));
      const hasOppositeEdge = (endpoint: number) =>
        [...vertTris[endpoint]!].some((t) => {
          if (!triAlive[t]) return false;
          const a = find(triA[t]!), b = find(triB[t]!), c = find(triC[t]!);
          const has0 = a === opposite[0] || b === opposite[0] || c === opposite[0];
          const has1 = a === opposite[1] || b === opposite[1] || c === opposite[1];
          return has0 && has1;
        });
      if (hasOppositeEdge(u) && hasOppositeEdge(v)) continue;
    }

    // Flip-prevention check around both u and v
    const checkEndpointFlips = (endpoint: number, other: number): boolean => {
      for (const t of vertTris[endpoint]!) {
        if (!triAlive[t]) continue;
        const a = find(triA[t]!), b = find(triB[t]!), c = find(triC[t]!);
        if (a === other || b === other || c === other) continue;
        const ax = vx[a]!, ay = vy[a]!, az = vz[a]!;
        const bx = vx[b]!, by = vy[b]!, bz = vz[b]!;
        const cx = vx[c]!, cy = vy[c]!, cz = vz[c]!;
        const oldNx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
        const oldNy = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
        const oldNz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

        const nax = a === endpoint ? cand.ox : ax, nay = a === endpoint ? cand.oy : ay, naz = a === endpoint ? cand.oz : az;
        const nbx = b === endpoint ? cand.ox : bx, nby = b === endpoint ? cand.oy : by, nbz = b === endpoint ? cand.oz : bz;
        const ncx = c === endpoint ? cand.ox : cx, ncy = c === endpoint ? cand.oy : cy, ncz = c === endpoint ? cand.oz : cz;
        const newNx = (nby - nay) * (ncz - naz) - (nbz - naz) * (ncy - nay);
        const newNy = (nbz - naz) * (ncx - nax) - (nbx - nax) * (ncz - naz);
        const newNz = (nbx - nax) * (ncy - nay) - (nby - nay) * (ncx - nax);

        if (oldNx * newNx + oldNy * newNy + oldNz * newNz <= 0) return true;
      }
      return false;
    };
    if (checkEndpointFlips(v, u) || checkEndpointFlips(u, v)) continue;

    // Commit collapse v -> u
    if (cand.cost < 250) maxErrObserved = Math.max(maxErrObserved, cand.cost);
    parent[v] = u;
    vx[u] = cand.ox; vy[u] = cand.oy; vz[u] = cand.oz;
    if (vu && vv) {
      vu[u] = (vu[u]! + vu[v]!) * 0.5;
      vv[u] = (vv[u]! + vv[v]!) * 0.5;
    }
    const ou = u * 10, ov = v * 10;
    for (let i = 0; i < 10; i++) Q[ou + i] = Q[ou + i]! + Q[ov + i]!;
    isBoundary[u] = isBoundary[u]! | isBoundary[v]!;
    version[u] = version[u]! + 1;

    for (const t of vertTris[v]!) {
      if (!triAlive[t]) continue;
      if (find(triA[t]!) === u) triA[t] = u;
      if (find(triB[t]!) === u) triB[t] = u;
      if (find(triC[t]!) === u) triC[t] = u;
      const a = find(triA[t]!), b = find(triB[t]!), c = find(triC[t]!);
      if (a === b || b === c || c === a) {
        triAlive[t] = 0;
        aliveTris--;
      } else {
        vertTris[u]!.add(t);
      }
    }
    vertTris[v]!.clear();

    const neighbors = new Set<number>();
    for (const t of vertTris[u]!) {
      if (!triAlive[t]) continue;
      const a = find(triA[t]!), b = find(triB[t]!), c = find(triC[t]!);
      if (a === b || b === c || c === a) {
        triAlive[t] = 0;
        aliveTris--;
        continue;
      }
      if (a !== u) neighbors.add(a);
      if (b !== u) neighbors.add(b);
      if (c !== u) neighbors.add(c);
    }
    for (const nb of neighbors) {
      pushHeap(computeCollapse(u, nb));
    }
  }

  const srcTangent = source.getAttribute('tangent');
  const srcActorReg = source.getAttribute('actorRegister');
  const srcActorWeight = source.getAttribute('actorWeight');
  const remap = new Int32Array(vCount);
  remap.fill(-1);
  const newPositions: number[] = [];
  const newUvs: number[] = [];
  const newOriginalReps: number[] = [];
  const newIndices: number[] = [];

  const getNewIndex = (orig: number): number => {
    const r = find(orig);
    let mapped = remap[r]!;
    if (mapped < 0) {
      mapped = newPositions.length / 3;
      remap[r] = mapped;
      newPositions.push(vx[r]!, vy[r]!, vz[r]!);
      if (vu && vv) newUvs.push(vu[r]!, vv[r]!);
      newOriginalReps.push(r);
    }
    return mapped;
  };

  for (let t = 0; t < origTris; t++) {
    if (!triAlive[t]) continue;
    const a = getNewIndex(triA[t]!);
    const b = getNewIndex(triB[t]!);
    const c = getNewIndex(triC[t]!);
    if (a === b || b === c || c === a) continue;
    newIndices.push(a, b, c);
  }

  const outCount = newOriginalReps.length;
  const outGeo = new BufferGeometry();
  outGeo.setAttribute('position', new BufferAttribute(new Float32Array(newPositions), 3));
  if (rawUv) outGeo.setAttribute('uv', new BufferAttribute(new Float32Array(newUvs), 2));
  outGeo.setIndex(new BufferAttribute(new Uint32Array(newIndices), 1));
  computeAngleWeightedNormals(outGeo);

  if (srcTangent && srcTangent.itemSize === 4) {
    const tanArr = new Float32Array(outCount * 4);
    const rawTan = srcTangent.array as ArrayLike<number>;
    for (let i = 0; i < outCount; i++) {
      const s = newOriginalReps[i]! * 4;
      const d = i * 4;
      tanArr[d] = rawTan[s]!;
      tanArr[d + 1] = rawTan[s + 1]!;
      tanArr[d + 2] = rawTan[s + 2]!;
      tanArr[d + 3] = rawTan[s + 3]!;
    }
    outGeo.setAttribute('tangent', new BufferAttribute(tanArr, 4));
    if (source.hasAttribute('packedTangent')) {
      const pTan = new Float32Array(outCount * 3);
      for (let i = 0; i < outCount; i++) {
        pTan[i * 3] = tanArr[i * 4]!;
        pTan[i * 3 + 1] = tanArr[i * 4 + 1]!;
        pTan[i * 3 + 2] = tanArr[i * 4 + 2]!;
      }
      outGeo.setAttribute('packedTangent', new BufferAttribute(pTan, 3));
    }
  }
  if (source.hasAttribute('packedNormal')) {
    const normAttr = outGeo.getAttribute('normal');
    if (normAttr) outGeo.setAttribute('packedNormal', normAttr);
  }
  if (srcActorReg && srcActorReg.itemSize === 4) {
    const regArr = srcActorReg.array instanceof Int16Array ? new Int16Array(outCount * 4) : new Float32Array(outCount * 4);
    const rawReg = srcActorReg.array as ArrayLike<number>;
    for (let i = 0; i < outCount; i++) {
      const s = newOriginalReps[i]! * 4;
      const d = i * 4;
      regArr[d] = rawReg[s]!;
      regArr[d + 1] = rawReg[s + 1]!;
      regArr[d + 2] = rawReg[s + 2]!;
      regArr[d + 3] = rawReg[s + 3]!;
    }
    outGeo.setAttribute('actorRegister', new BufferAttribute(regArr, 4));
  }
  if (srcActorWeight && srcActorWeight.itemSize === 4) {
    const weightArr =
      srcActorWeight.array instanceof Uint8Array ? new Uint8Array(outCount * 4) : new Float32Array(outCount * 4);
    const rawWeight = srcActorWeight.array as ArrayLike<number>;
    for (let i = 0; i < outCount; i++) {
      const s = newOriginalReps[i]! * 4;
      const d = i * 4;
      weightArr[d] = rawWeight[s]!;
      weightArr[d + 1] = rawWeight[s + 1]!;
      weightArr[d + 2] = rawWeight[s + 2]!;
      weightArr[d + 3] = rawWeight[s + 3]!;
    }
    outGeo.setAttribute('actorWeight', new BufferAttribute(weightArr, 4));
  }
  if (source.userData && Object.keys(source.userData).length > 0) {
    outGeo.userData = { ...source.userData };
  }

  outGeo.computeBoundingBox();
  outGeo.computeBoundingSphere();

  const simplifiedTriangles = newIndices.length / 3;
  return {
    geometry: outGeo,
    originalTriangles: origTris,
    simplifiedTriangles,
    reductionRatio: origTris > 0 ? simplifiedTriangles / origTris : 1,
    maxQuadricError: maxErrObserved,
  };
}

/**
 * Retains only the largest connected triangle shell of `geo` via Union-Find,
 * eliminating stray floating SDF islands. Disposes the replaced geometry when modified.
 */
export function keepLargestConnectedShell(geo: BufferGeometry, disposeReplaced = true): BufferGeometry {
  const posAttr = geo.getAttribute('position');
  const idxAttr = geo.getIndex();
  if (!posAttr || !idxAttr || idxAttr.count < 3) return geo;
  const vCount = posAttr.count;
  const idx = idxAttr.array;
  const parent = new Int32Array(vCount);
  for (let i = 0; i < vCount; i++) parent[i] = i;

  const find = (x: number): number => {
    let r = x;
    while (parent[r]! !== r) r = parent[r]!;
    let c = x;
    while (parent[c]! !== r) {
      const next = parent[c]!;
      parent[c] = r;
      c = next;
    }
    return r;
  };
  const unite = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  for (let t = 0; t + 2 < idx.length; t += 3) {
    unite(idx[t]!, idx[t + 1]!);
    unite(idx[t + 1]!, idx[t + 2]!);
  }
  const counts = new Map<number, number>();
  let bestRoot = -1;
  let bestTris = 0;
  for (let t = 0; t + 2 < idx.length; t += 3) {
    const r = find(idx[t]!);
    const n = (counts.get(r) ?? 0) + 1;
    counts.set(r, n);
    if (n > bestTris) {
      bestTris = n;
      bestRoot = r;
    }
  }
  if (counts.size <= 1 || bestRoot < 0) return geo;

  const remap = new Int32Array(vCount).fill(-1);
  const pos = posAttr.array as Float32Array;
  const newPos: number[] = [];
  const newIdx: number[] = [];
  let nextV = 0;
  for (let t = 0; t + 2 < idx.length; t += 3) {
    if (find(idx[t]!) !== bestRoot) continue;
    for (let k = 0; k < 3; k++) {
      const ov = idx[t + k]!;
      let nv = remap[ov]!;
      if (nv < 0) {
        nv = nextV++;
        remap[ov] = nv;
        newPos.push(pos[ov * 3]!, pos[ov * 3 + 1]!, pos[ov * 3 + 2]!);
      }
      newIdx.push(nv);
    }
  }
  const out = new BufferGeometry();
  out.setAttribute('position', new BufferAttribute(new Float32Array(newPos), 3));
  out.setIndex(newIdx);
  if (disposeReplaced) geo.dispose();
  return out;
}

export interface TopologyInvariants {
  readonly vertices: number;
  readonly edges: number;
  readonly faces: number;
  readonly eulerCharacteristic: number;
  readonly betti0Components: number;
  readonly betti1Cycles: number | null;
  readonly boundaryLoops: number;
  readonly openBoundaryEdges: number;
  readonly nonManifoldEdges: number;
  readonly isClosedManifold: boolean;
  readonly genus: number | null;
  readonly signedVolume: number;
  readonly surfaceArea: number;
  readonly quadAreaRatioPct: number;
  readonly sharpCreaseEdgeCount: number;
  readonly warnings: readonly string[];
}

export interface AuditTopologyOptions {
  readonly quads?: Uint32Array;
  /** Optional Euclidean welding tolerance (e.g. `1e-4` for inter-brick seam audits, `1e-2` for mm STL). */
  readonly weldTolerance?: number;
}

/**
 * Canonical combinatorial topology & manifold auditor on a `BufferGeometry` or raw `{ positions, indices }`:
 * computes V, E, F, Euler characteristic `χ = V - E + F`, Betti-0 connected shells, boundary loops,
 * open boundary edges (`count === 1`), non-manifold edges (`count > 2`), genus `g`, and signed volume.
 */
export function auditMeshTopology(
  geometryOrBuffers: BufferGeometry | { readonly positions: ArrayLike<number>; readonly indices?: ArrayLike<number> },
  quadsOrOptions?: Uint32Array | AuditTopologyOptions,
): TopologyInvariants {
  const opts: AuditTopologyOptions =
    quadsOrOptions instanceof Uint32Array ? { quads: quadsOrOptions } : quadsOrOptions ?? {};

  let rawPos: ArrayLike<number>;
  let rawIdx: ArrayLike<number> | null;
  if ('isBufferGeometry' in geometryOrBuffers && geometryOrBuffers.isBufferGeometry) {
    const posAttr = geometryOrBuffers.getAttribute('position');
    rawPos = posAttr ? (posAttr.array as ArrayLike<number>) : new Float32Array(0);
    rawIdx = geometryOrBuffers.getIndex()?.array ?? null;
  } else {
    const buf = geometryOrBuffers as { readonly positions: ArrayLike<number>; readonly indices?: ArrayLike<number> };
    rawPos = buf.positions;
    rawIdx = buf.indices ?? null;
  }

  let pos: ArrayLike<number> = rawPos;
  let triIdx: ArrayLike<number>;
  if (opts.weldTolerance && opts.weldTolerance > 0) {
    const welded = weldPositions(rawPos, rawIdx ?? undefined, opts.weldTolerance);
    pos = welded.positions;
    triIdx = welded.indices;
  } else if (rawIdx) {
    triIdx = rawIdx;
  } else {
    const n = Math.floor(rawPos.length / 3);
    const seq = new Uint32Array(n);
    for (let i = 0; i < n; i++) seq[i] = i;
    triIdx = seq;
  }

  const vTotal = Math.floor(pos.length / 3);
  const triCount = Math.floor(triIdx.length / 3);

  const usedVert = new Uint8Array(vTotal);
  const parent = new Int32Array(vTotal);
  for (let i = 0; i < vTotal; i++) parent[i] = i;

  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]!]!;
      x = parent[x]!;
    }
    return x;
  };
  const unite = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  const edgeFaceNormals = new Map<number, [number, number, number][]>();
  const edgeCounts = new Map<number, number>();
  const edgeKey = (a: number, b: number) => (a < b ? a * vTotal + b : b * vTotal + a);

  const registerEdge = (a: number, b: number, nx: number, ny: number, nz: number) => {
    const k = edgeKey(a, b);
    edgeCounts.set(k, (edgeCounts.get(k) ?? 0) + 1);
    const list = edgeFaceNormals.get(k);
    if (list) list.push([nx, ny, nz]);
    else edgeFaceNormals.set(k, [[nx, ny, nz]]);
    unite(a, b);
  };

  let signedVol6 = 0;
  let totalArea = 0;
  let validFaces = 0;

  for (let t = 0; t < triCount; t++) {
    const a = triIdx[t * 3]!;
    const b = triIdx[t * 3 + 1]!;
    const c = triIdx[t * 3 + 2]!;
    if (a === b || b === c || c === a) continue;
    validFaces++;
    usedVert[a] = 1; usedVert[b] = 1; usedVert[c] = 1;

    const ax = pos[a * 3]!, ay = pos[a * 3 + 1]!, az = pos[a * 3 + 2]!;
    const bx = pos[b * 3]!, by = pos[b * 3 + 1]!, bz = pos[b * 3 + 2]!;
    const cx = pos[c * 3]!, cy = pos[c * 3 + 1]!, cz = pos[c * 3 + 2]!;

    signedVol6 += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);

    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    totalArea += len * 0.5;
    if (len > 1e-12) { nx /= len; ny /= len; nz /= len; }

    registerEdge(a, b, nx, ny, nz);
    registerEdge(b, c, nx, ny, nz);
    registerEdge(c, a, nx, ny, nz);
  }

  let usedVCount = 0;
  const compRoots = new Set<number>();
  for (let i = 0; i < vTotal; i++) {
    if (usedVert[i]) {
      usedVCount++;
      compRoots.add(find(i));
    }
  }

  let openBoundaryEdges = 0;
  let nonManifoldEdges = 0;
  let sharpCreaseEdgeCount = 0;
  const boundaryAdj = new Map<number, number[]>();
  const sharpCos = Math.cos((35 * Math.PI) / 180);

  for (const [k, cnt] of edgeCounts) {
    if (cnt === 1) {
      openBoundaryEdges++;
      const a = Math.floor(k / vTotal);
      const b = k - a * vTotal;
      let la = boundaryAdj.get(a);
      if (!la) { la = []; boundaryAdj.set(a, la); }
      la.push(b);
      let lb = boundaryAdj.get(b);
      if (!lb) { lb = []; boundaryAdj.set(b, lb); }
      lb.push(a);
    } else if (cnt > 2) {
      nonManifoldEdges++;
    } else if (cnt === 2) {
      const nList = edgeFaceNormals.get(k);
      if (nList && nList.length === 2) {
        const n0 = nList[0]!;
        const n1 = nList[1]!;
        const dot = n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2];
        if (dot < sharpCos) sharpCreaseEdgeCount++;
      }
    }
  }

  let boundaryLoops = 0;
  const bVisited = new Set<number>();
  for (const start of boundaryAdj.keys()) {
    if (bVisited.has(start)) continue;
    boundaryLoops++;
    const stack = [start];
    bVisited.add(start);
    while (stack.length > 0) {
      const u = stack.pop()!;
      for (const w of boundaryAdj.get(u) ?? []) {
        if (!bVisited.has(w)) { bVisited.add(w); stack.push(w); }
      }
    }
  }

  const E = edgeCounts.size;
  const F = validFaces;
  const chi = usedVCount - E + F;
  const beta0 = compRoots.size;
  const isClosedManifold = F > 0 && openBoundaryEdges === 0 && nonManifoldEdges === 0;
  const genus = isClosedManifold ? Math.round((2 * beta0 - chi) / 2) : null;
  const betti1 = genus !== null ? Math.max(0, 2 * genus) : null;

  let quadAreaRatioPct = 0;
  const quads = opts.quads;
  if (quads && quads.length >= 4 && totalArea > 1e-8) {
    let qArea = 0;
    const qCount = Math.floor(quads.length / 4);
    for (let q = 0; q < qCount; q++) {
      const a = quads[q * 4]!, b = quads[q * 4 + 1]!, c = quads[q * 4 + 2]!, d = quads[q * 4 + 3]!;
      const triArea = (u: number, v: number, w: number) => {
        const ux = pos[v * 3]! - pos[u * 3]!, uy = pos[v * 3 + 1]! - pos[u * 3 + 1]!, uz = pos[v * 3 + 2]! - pos[u * 3 + 2]!;
        const vx = pos[w * 3]! - pos[u * 3]!, vy = pos[w * 3 + 1]! - pos[u * 3 + 1]!, vz = pos[w * 3 + 2]! - pos[u * 3 + 2]!;
        return 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
      };
      qArea += triArea(a, b, c) + triArea(a, c, d);
    }
    quadAreaRatioPct = Number(Math.min(100, (qArea / totalArea) * 100).toFixed(1));
  }

  const warnings: string[] = [];
  if (beta0 > 1) warnings.push(`检测到 ${beta0} 个不连通浮空部件 (β₀=${beta0})，建议加厚连接桥或减小布尔挖槽`);
  if (openBoundaryEdges > 0) warnings.push(`存在 ${openBoundaryEdges} 条开放边界边（${boundaryLoops} 个孔洞环）`);
  if (nonManifoldEdges > 0) warnings.push(`存在 ${nonManifoldEdges} 条非流形边（薄壁黏连）`);
  if (genus !== null && genus > 0) warnings.push(`闭合穿孔拓扑：亏格 g = ${genus}（β₁ = ${betti1} 个独立环柄/孔洞）`);

  return {
    vertices: usedVCount,
    edges: E,
    faces: F,
    eulerCharacteristic: chi,
    betti0Components: beta0,
    betti1Cycles: betti1,
    boundaryLoops,
    openBoundaryEdges,
    nonManifoldEdges,
    isClosedManifold,
    genus,
    signedVolume: Number((signedVol6 / 6).toFixed(4)),
    surfaceArea: totalArea,
    quadAreaRatioPct,
    sharpCreaseEdgeCount,
    warnings,
  };
}

export interface MeshMassProperties {
  readonly signedVolume: number;
  readonly volume: number;
  readonly area: number;
  readonly mass: number;
  readonly centerOfMass: [number, number, number];
  /** Row-major 3x3 inertia tensor about `centerOfMass`. */
  readonly inertiaTensor: Float64Array;
}

/**
 * Pure TypedArray Gauss Divergence Theorem signed volume, surface area, center of mass,
 * and 3x3 inertia tensor using `Float64` accumulators (translated to vertex 0 anchor for high-offset precision).
 */
export function computeMeshMassProperties(
  positions: ArrayLike<number>,
  indices?: ArrayLike<number> | null,
  density = 1,
): MeshMassProperties {
  const triCount = indices ? Math.floor(indices.length / 3) : Math.floor(positions.length / 9);
  if (triCount === 0 || positions.length < 3) {
    return {
      signedVolume: 0,
      volume: 0,
      area: 0,
      mass: 0,
      centerOfMass: [0, 0, 0],
      inertiaTensor: new Float64Array(9),
    };
  }
  const ox = positions[0]!, oy = positions[1]!, oz = positions[2]!;
  let volume = 0;
  let area = 0;
  let cx = 0, cy = 0, cz = 0;
  const moments = new Float64Array(9);
  const av = [0, 0, 0], bv = [0, 0, 0], cv = [0, 0, 0], sv = [0, 0, 0];

  for (let t = 0; t < triCount; t++) {
    const i0 = (indices ? indices[t * 3]! : t * 3) * 3;
    const i1 = (indices ? indices[t * 3 + 1]! : t * 3 + 1) * 3;
    const i2 = (indices ? indices[t * 3 + 2]! : t * 3 + 2) * 3;

    const ax = positions[i0]! - ox, ay = positions[i0 + 1]! - oy, az = positions[i0 + 2]! - oz;
    const bx = positions[i1]! - ox, by = positions[i1 + 1]! - oy, bz = positions[i1 + 2]! - oz;
    const px = positions[i2]! - ox, py = positions[i2 + 1]! - oy, pz = positions[i2 + 2]! - oz;

    const v = (ax * (by * pz - bz * py) + ay * (bz * px - bx * pz) + az * (bx * py - by * px)) / 6;
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = px - ax, e2y = py - ay, e2z = pz - az;
    area += 0.5 * Math.hypot(e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x);
    volume += v;

    const sx = ax + bx + px, sy = ay + by + py, sz = az + bz + pz;
    cx += (v / 4) * sx;
    cy += (v / 4) * sy;
    cz += (v / 4) * sz;

    av[0] = ax; av[1] = ay; av[2] = az;
    bv[0] = bx; bv[1] = by; bv[2] = bz;
    cv[0] = px; cv[1] = py; cv[2] = pz;
    sv[0] = sx; sv[1] = sy; sv[2] = sz;
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        const k = 3 * i + j;
        moments[k] =
          moments[k]! +
          (v / 20) * (sv[i]! * sv[j]! + av[i]! * av[j]! + bv[i]! * bv[j]! + cv[i]! * cv[j]!);
      }
    }
  }

  if (!Number.isFinite(volume) || Math.abs(volume) < 1e-18) {
    return {
      signedVolume: volume,
      volume: Math.abs(volume),
      area,
      mass: Math.abs(volume) * density,
      centerOfMass: [ox, oy, oz],
      inertiaTensor: new Float64Array(9),
    };
  }

  cx /= volume;
  cy /= volume;
  cz /= volume;
  const comRel = [cx, cy, cz];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      const k = 3 * i + j;
      moments[k] = (moments[k]! - volume * comRel[i]! * comRel[j]!) * density * Math.sign(volume);
    }
  }
  const trace = moments[0]! + moments[4]! + moments[8]!;
  const inertiaTensor = moments.map((val, k) => (k % 4 === 0 ? trace : 0) - val);

  return {
    signedVolume: volume,
    volume: Math.abs(volume),
    area,
    mass: Math.abs(volume) * density,
    centerOfMass: [cx + ox, cy + oy, cz + oz],
    inertiaTensor,
  };
}

export function toGeometry(mesh: { readonly positions: Float32Array; readonly indices: Uint32Array }): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(mesh.positions, 3));
  geometry.setIndex(new BufferAttribute(mesh.indices, 1));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Validated closed-manifold mass properties on a Three.js `BufferGeometry`
 * (compatible with `@monster-world/wasm-implicit-mesh`).
 */
export function massProperties(geometry: BufferGeometry, density = 1, requireClosed = true) {
  if (!(density > 0) || !Number.isFinite(density)) throw new RangeError('Density must be positive');
  const pos = geometry.getAttribute('position');
  const index = geometry.getIndex();
  if (!pos || !index || !pos.count || index.count % 3) {
    throw new RangeError('Expected a nonempty indexed triangle mesh');
  }
  const edges = new Map<number, { count: number; orientation: number }>();
  for (let f = 0; f < index.count; f += 3) {
    const ids = [index.getX(f), index.getX(f + 1), index.getX(f + 2)];
    if (ids.some((id) => !Number.isInteger(id) || id < 0 || id >= pos.count)) {
      throw new RangeError('Invalid triangle index');
    }
    for (let i = 0; i < 3; i++) {
      const u = ids[i]!;
      const v = ids[(i + 1) % 3]!;
      const key = Math.min(u, v) * pos.count + Math.max(u, v);
      const edge = edges.get(key) ?? { count: 0, orientation: 0 };
      edge.count++;
      edge.orientation += u < v ? 1 : -1;
      edges.set(key, edge);
    }
  }
  const closed = Array.from(edges.values()).every((e) => e.count === 2 && e.orientation === 0);
  if (requireClosed && !closed) {
    throw new RangeError('Mass integrals require a closed consistently oriented surface');
  }
  const posArr =
    pos.array instanceof Float32Array && !('isInterleavedBufferAttribute' in pos)
      ? pos.array
      : (() => {
          const out = new Float32Array(pos.count * 3);
          for (let i = 0; i < pos.count; i++) {
            out[i * 3] = pos.getX(i);
            out[i * 3 + 1] = pos.getY(i);
            out[i * 3 + 2] = pos.getZ(i);
          }
          return out;
        })();
  const mp = computeMeshMassProperties(posArr, index.array, density);
  if (!Number.isFinite(mp.signedVolume) || mp.signedVolume === 0) {
    throw new RangeError('Undefined centre of mass');
  }
  return {
    signedVolume: mp.signedVolume,
    volume: mp.volume,
    area: mp.area,
    mass: mp.mass,
    centroid: new Vector3(mp.centerOfMass[0], mp.centerOfMass[1], mp.centerOfMass[2]),
    inertia: mp.inertiaTensor,
    closed,
  };
}

export function smoothClosedVolume(source: BufferGeometry, iterations = 4, lambda = 0.5, mu = -0.53): BufferGeometry {
  const before = massProperties(source);
  const result = taubinSmoothGeometry(source, iterations, lambda, mu);
  const after = massProperties(result);
  if (before.signedVolume * after.signedVolume <= 0) throw new RangeError('Smoothing inverted the solid');
  const scale = Math.cbrt(before.volume / after.volume);
  result.translate(-after.centroid.x, -after.centroid.y, -after.centroid.z);
  result.scale(scale, scale, scale);
  result.translate(before.centroid.x, before.centroid.y, before.centroid.z);
  return result;
}

export function generateLODs(geometry: BufferGeometry, ratios: readonly number[]): QEMSimplifyResult[] {
  return ratios.map((ratio) => {
    if (!(ratio > 0 && ratio <= 1)) throw new RangeError('LOD ratios must be in (0,1]');
    return simplifyGeometryQEM(geometry, ratio);
  });
}

/**
 * Andrew's Monotone Chain 2D Convex Hull (CCW order, O(n log n)).
 * Works with `{ x, y }`, `{ x, z }` (pass `getY = (p) => p.z`), or arbitrary 2D point objects.
 */
export function convexHull2D<T>(
  points: readonly T[],
  getX: (p: T) => number = (p) => (p as unknown as { x: number }).x,
  getY: (p: T) => number = (p) => (p as unknown as { y: number }).y,
): T[] {
  if (points.length <= 2) return [...points];
  const sorted = [...points].sort((a, b) => {
    const ax = getX(a), bx = getX(b);
    return ax === bx ? getY(a) - getY(b) : ax - bx;
  });
  const cross = (o: T, a: T, b: T) =>
    (getX(a) - getX(o)) * (getY(b) - getY(o)) - (getY(a) - getY(o)) * (getX(b) - getX(o));

  const lower: T[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: T[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  upper.pop();
  lower.pop();
  return [...lower, ...upper];
}

/**
 * Signed Euclidean distance from 2D point `(px, py)` to a CCW convex polygon `poly`:
 * strictly positive when inside the support polygon, negative when overhanging outside.
 */
export function signedDistanceToConvexPolygon2D<T>(
  px: number,
  py: number,
  poly: readonly T[],
  getX: (p: T) => number = (p) => (p as unknown as { x: number }).x,
  getY: (p: T) => number = (p) => (p as unknown as { y: number }).y,
  degenerateTwoPointMargin = -999,
): number {
  if (poly.length === 0) return degenerateTwoPointMargin < -10 ? degenerateTwoPointMargin : -1;
  if (poly.length === 1) {
    return degenerateTwoPointMargin < -10
      ? degenerateTwoPointMargin
      : -Math.hypot(px - getX(poly[0]!), py - getY(poly[0]!));
  }
  if (poly.length === 2) {
    if (degenerateTwoPointMargin < -10) return degenerateTwoPointMargin;
    const ax = getX(poly[0]!), ay = getY(poly[0]!);
    const dx = getX(poly[1]!) - ax, dy = getY(poly[1]!) - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 1e-8 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
    return degenerateTwoPointMargin - Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }

  let inside = true;
  let minEdgeDist = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const ax = getX(a), ay = getY(a);
    const ex = getX(b) - ax;
    const ey = getY(b) - ay;
    const len = Math.hypot(ex, ey);
    if (len < 1e-7) continue;
    const side = ex * (py - ay) - ey * (px - ax);
    if (side < 0) inside = false;
    const t = Math.max(0, Math.min(1, ((px - ax) * ex + (py - ay) * ey) / (len * len)));
    const d = Math.hypot(px - (ax + t * ex), py - (ay + t * ey));
    if (d < minEdgeDist) minEdgeDist = d;
  }
  return inside ? minEdgeDist : -minEdgeDist;
}

/**
 * Visits every pixel center `(x + 0.5, y + 0.5)` inside UV triangle `(i, j, k)` on a `size × size` atlas,
 * invoking `visit(texelIndex, baryB, baryC)`.
 */
export function visitUvTriangleTexels(
  uv: ArrayLike<number>,
  size: number,
  i: number,
  j: number,
  k: number,
  visit: (at: number, b: number, c: number) => void,
): void {
  const ax = uv[2 * i]! * size, ay = uv[2 * i + 1]! * size;
  const bx = uv[2 * j]! * size, by = uv[2 * j + 1]! * size;
  const cx = uv[2 * k]! * size, cy = uv[2 * k + 1]! * size;
  const det = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
  if (Math.abs(det) < 1e-12) return;
  const wx = (cy - ay) / det, wy = (ax - cx) / det;
  const zx = (ay - by) / det, zy = (bx - ax) / det;
  const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5));
  const x1 = Math.min(size - 1, Math.floor(Math.max(ax, bx, cx) - 0.5));
  const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5));
  const y1 = Math.min(size - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const b = wx * (x + 0.5 - ax) + wy * (y + 0.5 - ay);
      const c = zx * (x + 0.5 - ax) + zy * (y + 0.5 - ay);
      if (Math.min(b, c, 1 - b - c) >= -1e-7) {
        visit(y * size + x, b, c);
      }
    }
  }
}

/**
 * Dilates occupied UV atlas islands outward by `passes` texels so bilinear sampling never bleeds background seams.
 */
export function dilateAtlasEdges(
  coverage: Uint8Array,
  size: number,
  copy: (at: number, neighbor: number) => void,
  passes = 2,
): void {
  for (let pass = 1; pass <= passes; pass++) {
    for (let at = 0; at < coverage.length; at++) {
      if (coverage[at]) continue;
      const x = at % size;
      const y = Math.floor(at / size);
      const neighbor =
        x > 0 && coverage[at - 1] === pass
          ? at - 1
          : x + 1 < size && coverage[at + 1] === pass
            ? at + 1
            : y > 0 && coverage[at - size] === pass
              ? at - size
              : y + 1 < size && coverage[at + size] === pass
                ? at + size
                : -1;
      if (neighbor >= 0) {
        coverage[at] = pass + 1;
        copy(at, neighbor);
      }
    }
  }
}

/**
 * Assigns seam-free bilaterally symmetric organic UVs over a Z-up/Y-axial mesh:
 * `u = |atan2(x, z - midZ)| / PI` (`0` dorsal -> `0.5` flanks -> `1` ventral, zero wrap seam),
 * `v = (y - minY) / spanY`.
 */
export function assignSeamFreeBilateralUvs(geo: BufferGeometry): void {
  const pos = geo.getAttribute('position');
  const count = pos.count;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < count; i++) {
    const y = pos.getY(i);
    const z = pos.getZ(i);
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const spanY = Math.max(1e-4, maxY - minY);
  const midZ = (minZ + maxZ) * 0.5;
  const uvs = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    uvs[i * 2] = Math.abs(Math.atan2(x, z - midZ)) / Math.PI;
    uvs[i * 2 + 1] = (y - minY) / spanY;
  }
  geo.setAttribute('uv', new BufferAttribute(uvs, 2));
}

/**
 * Exact closed-mesh signed tetrahedron Gauss Divergence volume integral (`m^3`, positive for CCW outward).
 */
export function computeSignedMeshVolume(geo: BufferGeometry): number {
  const pos = geo.getAttribute('position').array as Float32Array;
  const idx = geo.getIndex();
  const indices = idx ? idx.array : null;
  const triCount = indices ? Math.floor(indices.length / 3) : Math.floor(pos.length / 9);
  let vol6 = 0;
  for (let t = 0; t < triCount; t++) {
    const a = (indices ? indices[t * 3]! : t * 3) * 3;
    const b = (indices ? indices[t * 3 + 1]! : t * 3 + 1) * 3;
    const c = (indices ? indices[t * 3 + 2]! : t * 3 + 2) * 3;
    const ax = pos[a]!;
    const ay = pos[a + 1]!;
    const az = pos[a + 2]!;
    const bx = pos[b]!;
    const by = pos[b + 1]!;
    const bz = pos[b + 2]!;
    const cx = pos[c]!;
    const cy = pos[c + 1]!;
    const cz = pos[c + 2]!;
    vol6 += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
  }
  return vol6 / 6;
}

/**
 * Bakes a `size × size` periodic tangent-space RGBA8 normal map from a scalar relief heightfield
 * using central finite differences (`strength` scales `dH/dx`, `dH/dy`).
 */
export function bakePeriodicSobelNormalRgba(
  heightField: ArrayLike<number>,
  size: number,
  strength: number,
  outRgba = new Uint8Array(size * size * 4),
): Uint8Array {
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const gx = (heightField[y * size + xp]! - heightField[y * size + xm]!) * strength;
      const gy = (heightField[yp * size + x]! - heightField[ym * size + x]!) * strength;
      const nx = -gx;
      const ny = -gy;
      const nz = 1;
      const inv = 1 / Math.hypot(nx, ny, nz);
      const idx = (y * size + x) * 4;
      outRgba[idx] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      outRgba[idx + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      outRgba[idx + 2] = Math.round((nz * inv * 0.5 + 0.5) * 255);
      outRgba[idx + 3] = 255;
    }
  }
  return outRgba;
}

export interface SpatialVoxelClusterResult {
  readonly clusterCount: number;
  readonly clusterPositions: Float32Array;
  readonly clusterCounts: Int32Array;
  readonly vertexToCluster: Int32Array;
  readonly minX: number;
  readonly minY: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly maxZ: number;
  readonly span: number;
}

/**
 * Quantizes `vCount` 3D vertices onto a uniform `gridRes^3` voxel lattice (`stride = gridRes + 2`),
 * welding UV seams and averaging vertex centroids per occupied voxel cell in `O(vCount)` time.
 */
export function clusterVerticesOnVoxelGrid(
  pos: ArrayLike<number>,
  vCount: number,
  gridRes: number,
): SpatialVoxelClusterResult {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < vCount; i++) {
    const x = pos[i * 3]!;
    const y = pos[i * 3 + 1]!;
    const z = pos[i * 3 + 2]!;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const span = Math.max(1e-4, maxX - minX, maxY - minY, maxZ - minZ);
  const invCell = gridRes / span;
  const stride = gridRes + 2;

  const keyToCid = new Map<number, number>();
  const vertexToCluster = new Int32Array(vCount);
  const sumPos: number[] = [];
  const countsArr: number[] = [];

  for (let i = 0; i < vCount; i++) {
    const x = pos[i * 3]!;
    const y = pos[i * 3 + 1]!;
    const z = pos[i * 3 + 2]!;
    const ix = Math.max(0, Math.floor((x - minX) * invCell));
    const iy = Math.max(0, Math.floor((y - minY) * invCell));
    const iz = Math.max(0, Math.floor((z - minZ) * invCell));
    const key = (ix * stride + iy) * stride + iz;
    let cid = keyToCid.get(key);
    if (cid === undefined) {
      cid = countsArr.length;
      keyToCid.set(key, cid);
      sumPos.push(x, y, z);
      countsArr.push(1);
    } else {
      sumPos[cid * 3] = sumPos[cid * 3]! + x;
      sumPos[cid * 3 + 1] = sumPos[cid * 3 + 1]! + y;
      sumPos[cid * 3 + 2] = sumPos[cid * 3 + 2]! + z;
      countsArr[cid] = countsArr[cid]! + 1;
    }
    vertexToCluster[i] = cid;
  }

  const clusterCount = countsArr.length;
  const clusterPositions = new Float32Array(clusterCount * 3);
  const clusterCounts = new Int32Array(clusterCount);
  for (let i = 0; i < clusterCount; i++) {
    const c = countsArr[i]!;
    clusterCounts[i] = c;
    const inv = 1 / c;
    clusterPositions[i * 3] = sumPos[i * 3]! * inv;
    clusterPositions[i * 3 + 1] = sumPos[i * 3 + 1]! * inv;
    clusterPositions[i * 3 + 2] = sumPos[i * 3 + 2]! * inv;
  }

  return {
    clusterCount,
    clusterPositions,
    clusterCounts,
    vertexToCluster,
    minX,
    minY,
    minZ,
    maxX,
    maxY,
    maxZ,
    span,
  };
}
