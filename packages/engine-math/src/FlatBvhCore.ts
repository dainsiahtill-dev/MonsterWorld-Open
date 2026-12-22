// UTF-8. Engine-Agnostic Cache-Coherent Surface-Area-Heuristic (SAH) Flat-Array BVH.
// Zero external dependencies (no Three.js, no Cocos, no DOM).
// Supports both `Uint16Array` and `Uint32Array` index buffers, optional per-triangle `triMask` filtering,
// front-to-back ray traversal with barycentric `(u, v)` output, and exact Ericson closest-point projection.

export interface BvhCoreRayHit {
  distance: number;
  triangleIndex: number;
  u: number;
  v: number;
  pointX: number;
  pointY: number;
  pointZ: number;
  normalX: number;
  normalY: number;
  normalZ: number;
}

export interface BvhCoreClosestPoint {
  distanceSq: number;
  triangleIndex: number;
  pointX: number;
  pointY: number;
  pointZ: number;
  normalX: number;
  normalY: number;
  normalZ: number;
}

const MAX_LEAF_TRIS = 6;
const SAH_BINS = 8;

export class FlatBvhCore {
  readonly positions: Float32Array;
  readonly indices: Uint16Array | Uint32Array;
  readonly triCount: number;
  readonly nodeCount: number;

  private readonly bounds: Float32Array;
  private readonly meta: Int32Array;
  private readonly triOrder: Uint32Array;
  private readonly stack: Int32Array;
  private readonly projected = [0, 0, 0];

  private constructor(
    positions: Float32Array,
    indices: Uint16Array | Uint32Array,
    bounds: Float32Array,
    meta: Int32Array,
    triOrder: Uint32Array,
    nodeCount: number,
  ) {
    this.positions = positions;
    this.indices = indices;
    this.triCount = Math.floor(indices.length / 3);
    this.bounds = bounds;
    this.meta = meta;
    this.triOrder = triOrder;
    this.nodeCount = nodeCount;
    this.stack = new Int32Array(Math.max(1, nodeCount));
  }

  static build(positions: Float32Array, indices: Uint16Array | Uint32Array): FlatBvhCore {
    const triCount = Math.floor(indices.length / 3);
    const maxNodes = Math.max(1, triCount * 2);
    const bounds = new Float32Array(maxNodes * 6);
    const meta = new Int32Array(maxNodes * 4);
    const triOrder = new Uint32Array(triCount);

    const triMinX = new Float32Array(triCount);
    const triMinY = new Float32Array(triCount);
    const triMinZ = new Float32Array(triCount);
    const triMaxX = new Float32Array(triCount);
    const triMaxY = new Float32Array(triCount);
    const triMaxZ = new Float32Array(triCount);
    const centX = new Float32Array(triCount);
    const centY = new Float32Array(triCount);
    const centZ = new Float32Array(triCount);

    for (let t = 0; t < triCount; t++) {
      triOrder[t] = t;
      const i0 = indices[t * 3]! * 3;
      const i1 = indices[t * 3 + 1]! * 3;
      const i2 = indices[t * 3 + 2]! * 3;

      const ax = positions[i0]!, ay = positions[i0 + 1]!, az = positions[i0 + 2]!;
      const bx = positions[i1]!, by = positions[i1 + 1]!, bz = positions[i1 + 2]!;
      const cx = positions[i2]!, cy = positions[i2 + 1]!, cz = positions[i2 + 2]!;

      const minX = ax < bx ? (ax < cx ? ax : cx) : bx < cx ? bx : cx;
      const minY = ay < by ? (ay < cy ? ay : cy) : by < cy ? by : cy;
      const minZ = az < bz ? (az < cz ? az : cz) : bz < cz ? bz : cz;
      const maxX = ax > bx ? (ax > cx ? ax : cx) : bx > cx ? bx : cx;
      const maxY = ay > by ? (ay > cy ? ay : cy) : by > cy ? by : cy;
      const maxZ = az > bz ? (az > cz ? az : cz) : bz > cz ? bz : cz;

      triMinX[t] = minX; triMinY[t] = minY; triMinZ[t] = minZ;
      triMaxX[t] = maxX; triMaxY[t] = maxY; triMaxZ[t] = maxZ;
      centX[t] = (minX + maxX) * 0.5;
      centY[t] = (minY + maxY) * 0.5;
      centZ[t] = (minZ + maxZ) * 0.5;
    }

    const binCounts = new Int32Array(SAH_BINS);
    const binMinX = new Float32Array(SAH_BINS);
    const binMinY = new Float32Array(SAH_BINS);
    const binMinZ = new Float32Array(SAH_BINS);
    const binMaxX = new Float32Array(SAH_BINS);
    const binMaxY = new Float32Array(SAH_BINS);
    const binMaxZ = new Float32Array(SAH_BINS);
    const leftArea = new Float32Array(SAH_BINS - 1);
    const leftCount = new Int32Array(SAH_BINS - 1);

    let nextNode = 0;

    function buildNode(start: number, count: number): number {
      const nodeIdx = nextNode++;
      const b6 = nodeIdx * 6;
      const m4 = nodeIdx * 4;

      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      let cMinX = Infinity, cMinY = Infinity, cMinZ = Infinity;
      let cMaxX = -Infinity, cMaxY = -Infinity, cMaxZ = -Infinity;

      for (let i = start; i < start + count; i++) {
        const t = triOrder[i]!;
        if (triMinX[t]! < minX) minX = triMinX[t]!;
        if (triMinY[t]! < minY) minY = triMinY[t]!;
        if (triMinZ[t]! < minZ) minZ = triMinZ[t]!;
        if (triMaxX[t]! > maxX) maxX = triMaxX[t]!;
        if (triMaxY[t]! > maxY) maxY = triMaxY[t]!;
        if (triMaxZ[t]! > maxZ) maxZ = triMaxZ[t]!;

        const x = centX[t]!, y = centY[t]!, z = centZ[t]!;
        if (x < cMinX) cMinX = x;
        if (y < cMinY) cMinY = y;
        if (z < cMinZ) cMinZ = z;
        if (x > cMaxX) cMaxX = x;
        if (y > cMaxY) cMaxY = y;
        if (z > cMaxZ) cMaxZ = z;
      }

      bounds[b6] = minX; bounds[b6 + 1] = minY; bounds[b6 + 2] = minZ;
      bounds[b6 + 3] = maxX; bounds[b6 + 4] = maxY; bounds[b6 + 5] = maxZ;

      if (count <= MAX_LEAF_TRIS) {
        meta[m4] = start;
        meta[m4 + 1] = -1;
        meta[m4 + 2] = count;
        meta[m4 + 3] = 0;
        return nodeIdx;
      }

      const ex = cMaxX - cMinX;
      const ey = cMaxY - cMinY;
      const ez = cMaxZ - cMinZ;
      const axis = ex >= ey && ex >= ez ? 0 : ey >= ez ? 1 : 2;
      const axisMin = axis === 0 ? cMinX : axis === 1 ? cMinY : cMinZ;
      const axisExtent = axis === 0 ? ex : axis === 1 ? ey : ez;
      const centroids = axis === 0 ? centX : axis === 1 ? centY : centZ;

      if (axisExtent < 1e-7) {
        meta[m4] = start;
        meta[m4 + 1] = -1;
        meta[m4 + 2] = count;
        meta[m4 + 3] = axis;
        return nodeIdx;
      }

      binCounts.fill(0);
      binMinX.fill(Infinity); binMinY.fill(Infinity); binMinZ.fill(Infinity);
      binMaxX.fill(-Infinity); binMaxY.fill(-Infinity); binMaxZ.fill(-Infinity);

      const scale = SAH_BINS / axisExtent;
      for (let i = start; i < start + count; i++) {
        const t = triOrder[i]!;
        const b = Math.min(SAH_BINS - 1, Math.max(0, Math.floor((centroids[t]! - axisMin) * scale)));
        binCounts[b] = binCounts[b]! + 1;
        if (triMinX[t]! < binMinX[b]!) binMinX[b] = triMinX[t]!;
        if (triMinY[t]! < binMinY[b]!) binMinY[b] = triMinY[t]!;
        if (triMinZ[t]! < binMinZ[b]!) binMinZ[b] = triMinZ[t]!;
        if (triMaxX[t]! > binMaxX[b]!) binMaxX[b] = triMaxX[t]!;
        if (triMaxY[t]! > binMaxY[b]!) binMaxY[b] = triMaxY[t]!;
        if (triMaxZ[t]! > binMaxZ[b]!) binMaxZ[b] = triMaxZ[t]!;
      }

      let lMinX = Infinity, lMinY = Infinity, lMinZ = Infinity;
      let lMaxX = -Infinity, lMaxY = -Infinity, lMaxZ = -Infinity;
      let lCnt = 0;
      for (let b = 0; b < SAH_BINS - 1; b++) {
        lCnt += binCounts[b]!;
        leftCount[b] = lCnt;
        if (binCounts[b]! > 0) {
          if (binMinX[b]! < lMinX) lMinX = binMinX[b]!;
          if (binMinY[b]! < lMinY) lMinY = binMinY[b]!;
          if (binMinZ[b]! < lMinZ) lMinZ = binMinZ[b]!;
          if (binMaxX[b]! > lMaxX) lMaxX = binMaxX[b]!;
          if (binMaxY[b]! > lMaxY) lMaxY = binMaxY[b]!;
          if (binMaxZ[b]! > lMaxZ) lMaxZ = binMaxZ[b]!;
        }
        const dx = Math.max(0, lMaxX - lMinX);
        const dy = Math.max(0, lMaxY - lMinY);
        const dz = Math.max(0, lMaxZ - lMinZ);
        leftArea[b] = lCnt > 0 ? dx * dy + dy * dz + dz * dx : 0;
      }

      let rMinX = Infinity, rMinY = Infinity, rMinZ = Infinity;
      let rMaxX = -Infinity, rMaxY = -Infinity, rMaxZ = -Infinity;
      let rCnt = 0;
      let bestBin = -1;
      let bestCost = Infinity;

      for (let b = SAH_BINS - 1; b > 0; b--) {
        rCnt += binCounts[b]!;
        if (binCounts[b]! > 0) {
          if (binMinX[b]! < rMinX) rMinX = binMinX[b]!;
          if (binMinY[b]! < rMinY) rMinY = binMinY[b]!;
          if (binMinZ[b]! < rMinZ) rMinZ = binMinZ[b]!;
          if (binMaxX[b]! > rMaxX) rMaxX = binMaxX[b]!;
          if (binMaxY[b]! > rMaxY) rMaxY = binMaxY[b]!;
          if (binMaxZ[b]! > rMaxZ) rMaxZ = binMaxZ[b]!;
        }
        const lc = leftCount[b - 1]!;
        if (lc === 0 || rCnt === 0) continue;
        const dx = Math.max(0, rMaxX - rMinX);
        const dy = Math.max(0, rMaxY - rMinY);
        const dz = Math.max(0, rMaxZ - rMinZ);
        const rArea = dx * dy + dy * dz + dz * dx;
        const cost = lc * leftArea[b - 1]! + rCnt * rArea;
        if (cost < bestCost) {
          bestCost = cost;
          bestBin = b;
        }
      }

      let mid = start;
      if (bestBin > 0) {
        const splitPos = axisMin + (bestBin * axisExtent) / SAH_BINS;
        let i = start;
        let j = start + count - 1;
        while (i <= j) {
          if (centroids[triOrder[i]!]! < splitPos) {
            i++;
          } else {
            const tmp = triOrder[i]!;
            triOrder[i] = triOrder[j]!;
            triOrder[j] = tmp;
            j--;
          }
        }
        mid = i;
      }
      if (mid <= start || mid >= start + count) {
        mid = start + (count >> 1);
      }

      const left = buildNode(start, mid - start);
      const right = buildNode(mid, start + count - mid);
      meta[m4] = left;
      meta[m4 + 1] = right;
      meta[m4 + 2] = 0;
      meta[m4 + 3] = axis;
      return nodeIdx;
    }

    if (triCount > 0) buildNode(0, triCount);
    return new FlatBvhCore(
      positions,
      indices,
      bounds.subarray(0, nextNode * 6),
      meta.subarray(0, nextNode * 4),
      triOrder,
      nextNode,
    );
  }

  traversalView(): { bounds: Float32Array; meta: Int32Array; triOrder: Uint32Array } {
    return { bounds: this.bounds, meta: this.meta, triOrder: this.triOrder };
  }

  raycastFirstCoords(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDistance = Infinity,
    doubleSide = true,
    startNode = 0,
    minDistance = 0,
    triMask?: Uint8Array | null,
    out?: BvhCoreRayHit,
  ): BvhCoreRayHit | undefined {
    if (this.nodeCount === 0) return undefined;
    if (!Number.isInteger(startNode) || startNode < 0 || startNode >= this.nodeCount) {
      throw new RangeError('BVH start node out of range');
    }

    const invX = 1 / dx;
    const invY = 1 / dy;
    const invZ = 1 / dz;

    let bestDist = maxDistance;
    let bestTri = -1;
    let bestU = 0;
    let bestV = 0;

    const bounds = this.bounds;
    const meta = this.meta;
    const triOrder = this.triOrder;
    const positions = this.positions;
    const indices = this.indices;
    const stack = this.stack;

    const nearStart = rayBox(bounds, startNode, ox, oy, oz, invX, invY, invZ, bestDist);
    if (nearStart === Infinity || (startNode !== 0 && nearStart >= bestDist)) return undefined;

    let sp = 0;
    stack[sp++] = startNode;

    while (sp > 0) {
      const node = stack[--sp]!;
      const m4 = node * 4;
      const count = meta[m4 + 2]!;

      if (count > 0) {
        const start = meta[m4]!;
        for (let i = start; i < start + count; i++) {
          const tIdx = triOrder[i]!;
          if (triMask && !triMask[tIdx]) continue;
          const i0 = indices[tIdx * 3]! * 3;
          const i1 = indices[tIdx * 3 + 1]! * 3;
          const i2 = indices[tIdx * 3 + 2]! * 3;

          const ax = positions[i0]!, ay = positions[i0 + 1]!, az = positions[i0 + 2]!;
          const e1x = positions[i1]! - ax, e1y = positions[i1 + 1]! - ay, e1z = positions[i1 + 2]! - az;
          const e2x = positions[i2]! - ax, e2y = positions[i2 + 1]! - ay, e2z = positions[i2 + 2]! - az;

          const px = dy * e2z - dz * e2y;
          const py = dz * e2x - dx * e2z;
          const pz = dx * e2y - dy * e2x;
          const det = e1x * px + e1y * py + e1z * pz;
          const detTolerance = 8 * Number.EPSILON * (Math.abs(e1x * px) + Math.abs(e1y * py) + Math.abs(e1z * pz));
          if (doubleSide ? Math.abs(det) <= detTolerance : det <= detTolerance) continue;

          const invDet = 1 / det;
          const tx = ox - ax, ty = oy - ay, tz = oz - az;
          const u = (tx * px + ty * py + tz * pz) * invDet;
          if (u < -1e-7 || u > 1 + 1e-7) continue;

          const qx = ty * e1z - tz * e1y;
          const qy = tz * e1x - tx * e1z;
          const qz = tx * e1y - ty * e1x;
          const v = (dx * qx + dy * qy + dz * qz) * invDet;
          if (v < -1e-7 || u + v > 1 + 1e-7) continue;

          const dist = (e2x * qx + e2y * qy + e2z * qz) * invDet;
          const accept =
            startNode !== 0
              ? dist >= minDistance && dist < bestDist
              : dist >= minDistance && dist <= bestDist && (dist < bestDist || bestTri < 0 || tIdx < bestTri);
          if (accept) {
            bestDist = dist;
            bestTri = tIdx;
            bestU = u;
            bestV = v;
          }
        }
      } else {
        const left = meta[m4]!;
        const right = meta[m4 + 1]!;
        const dl = rayBox(bounds, left, ox, oy, oz, invX, invY, invZ, bestDist);
        const dr = rayBox(bounds, right, ox, oy, oz, invX, invY, invZ, bestDist);
        const canVisit = (d: number) => Number.isFinite(d) && (startNode !== 0 ? d < bestDist : d <= bestDist);
        if (dl < dr) {
          if (canVisit(dr)) stack[sp++] = right;
          if (canVisit(dl)) stack[sp++] = left;
        } else {
          if (canVisit(dl)) stack[sp++] = left;
          if (canVisit(dr)) stack[sp++] = right;
        }
      }
    }

    if (bestTri < 0) return undefined;

    const i0 = indices[bestTri * 3]! * 3;
    const i1 = indices[bestTri * 3 + 1]! * 3;
    const i2 = indices[bestTri * 3 + 2]! * 3;
    const ax = positions[i0]!, ay = positions[i0 + 1]!, az = positions[i0 + 2]!;
    const e1x = positions[i1]! - ax, e1y = positions[i1 + 1]! - ay, e1z = positions[i1 + 2]! - az;
    const e2x = positions[i2]! - ax, e2y = positions[i2 + 1]! - ay, e2z = positions[i2 + 2]! - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const nl = Math.hypot(nx, ny, nz);
    const invNl = nl > 0 ? 1 / nl : 0;

    const hit: BvhCoreRayHit = out ?? {
      distance: 0,
      triangleIndex: 0,
      u: 0,
      v: 0,
      pointX: 0,
      pointY: 0,
      pointZ: 0,
      normalX: 0,
      normalY: 0,
      normalZ: 0,
    };
    hit.distance = bestDist;
    hit.triangleIndex = bestTri;
    hit.u = bestU;
    hit.v = bestV;
    hit.pointX = ox + dx * bestDist;
    hit.pointY = oy + dy * bestDist;
    hit.pointZ = oz + dz * bestDist;
    hit.normalX = nx * invNl;
    hit.normalY = ny * invNl;
    hit.normalZ = nz * invNl;
    return hit;
  }

  closestPointCoords(
    px: number,
    py: number,
    pz: number,
    maxDistSq = Infinity,
    triMask?: Uint8Array | null,
    out?: BvhCoreClosestPoint,
  ): BvhCoreClosestPoint | undefined {
    if (this.nodeCount === 0) return undefined;

    let bestDistSq = maxDistSq;
    let bestTri = -1;
    let bestX = 0, bestY = 0, bestZ = 0;

    const bounds = this.bounds;
    const meta = this.meta;
    const triOrder = this.triOrder;
    const positions = this.positions;
    const indices = this.indices;
    const stack = this.stack;

    if (boxDistSq(bounds, 0, px, py, pz) > bestDistSq) return undefined;

    let sp = 0;
    stack[sp++] = 0;
    const proj = this.projected;

    while (sp > 0) {
      const node = stack[--sp]!;
      const m4 = node * 4;
      const count = meta[m4 + 2]!;
      if (count > 0) {
        const start = meta[m4]!;
        for (let i = start; i < start + count; i++) {
          const tIdx = triOrder[i]!;
          if (triMask && !triMask[tIdx]) continue;
          const i0 = indices[tIdx * 3]! * 3;
          const i1 = indices[tIdx * 3 + 1]! * 3;
          const i2 = indices[tIdx * 3 + 2]! * 3;
          const dSq = closestPointOnTriangle(
            px, py, pz,
            positions[i0]!, positions[i0 + 1]!, positions[i0 + 2]!,
            positions[i1]!, positions[i1 + 1]!, positions[i1 + 2]!,
            positions[i2]!, positions[i2 + 1]!, positions[i2 + 2]!,
            proj,
          );
          if (dSq <= bestDistSq && (dSq < bestDistSq || bestTri < 0 || tIdx < bestTri)) {
            bestDistSq = dSq;
            bestTri = tIdx;
            bestX = proj[0]!; bestY = proj[1]!; bestZ = proj[2]!;
          }
        }
      } else {
        const left = meta[m4]!;
        const right = meta[m4 + 1]!;
        const dl = boxDistSq(bounds, left, px, py, pz);
        const dr = boxDistSq(bounds, right, px, py, pz);
        if (dl < dr) {
          if (dr <= bestDistSq) stack[sp++] = right;
          if (dl <= bestDistSq) stack[sp++] = left;
        } else {
          if (dl <= bestDistSq) stack[sp++] = left;
          if (dr <= bestDistSq) stack[sp++] = right;
        }
      }
    }

    if (bestTri < 0) return undefined;
    const i0 = indices[bestTri * 3]! * 3;
    const i1 = indices[bestTri * 3 + 1]! * 3;
    const i2 = indices[bestTri * 3 + 2]! * 3;
    const ax = positions[i0]!, ay = positions[i0 + 1]!, az = positions[i0 + 2]!;
    const e1x = positions[i1]! - ax, e1y = positions[i1 + 1]! - ay, e1z = positions[i1 + 2]! - az;
    const e2x = positions[i2]! - ax, e2y = positions[i2 + 1]! - ay, e2z = positions[i2 + 2]! - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const nl = Math.hypot(nx, ny, nz);
    const invNl = nl > 0 ? 1 / nl : 0;

    const hit: BvhCoreClosestPoint = out ?? {
      distanceSq: 0,
      triangleIndex: 0,
      pointX: 0,
      pointY: 0,
      pointZ: 0,
      normalX: 0,
      normalY: 0,
      normalZ: 0,
    };
    hit.distanceSq = bestDistSq;
    hit.triangleIndex = bestTri;
    hit.pointX = bestX;
    hit.pointY = bestY;
    hit.pointZ = bestZ;
    hit.normalX = nx * invNl;
    hit.normalY = ny * invNl;
    hit.normalZ = nz * invNl;
    return hit;
  }
}

function rayBox(
  b: Float32Array,
  node: number,
  ox: number,
  oy: number,
  oz: number,
  ix: number,
  iy: number,
  iz: number,
  limit: number,
): number {
  const j = node * 6;
  let lo = 0;
  let hi = limit;
  for (let k = 0; k < 3; k++) {
    const o = k === 0 ? ox : k === 1 ? oy : oz;
    const inv = k === 0 ? ix : k === 1 ? iy : iz;
    const min = b[j + k]!;
    const max = b[j + k + 3]!;
    if (!Number.isFinite(inv)) {
      if (o < min || o > max) return Infinity;
      continue;
    }
    const a = (min - o) * inv;
    const c = (max - o) * inv;
    lo = Math.max(lo, Math.min(a, c));
    hi = Math.min(hi, Math.max(a, c));
    if (lo > hi) return Infinity;
  }
  return lo;
}

function boxDistSq(bounds: Float32Array, node: number, px: number, py: number, pz: number): number {
  const b6 = node * 6;
  const cx = px < bounds[b6]! ? bounds[b6]! : px > bounds[b6 + 3]! ? bounds[b6 + 3]! : px;
  const cy = py < bounds[b6 + 1]! ? bounds[b6 + 1]! : py > bounds[b6 + 4]! ? bounds[b6 + 4]! : py;
  const cz = pz < bounds[b6 + 2]! ? bounds[b6 + 2]! : pz > bounds[b6 + 5]! ? bounds[b6 + 5]! : pz;
  const dx = px - cx;
  const dy = py - cy;
  const dz = pz - cz;
  return dx * dx + dy * dy + dz * dz;
}

// Christer Ericson "Real-Time Collision Detection" Section 5.1.5 exact point-triangle projection
function closestPointOnTriangle(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  out: number[],
): number {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;

  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) {
    out[0] = ax; out[1] = ay; out[2] = az;
    return (px - ax) ** 2 + (py - ay) ** 2 + (pz - az) ** 2;
  }

  const bpx = px - bx, bpy = py - by, bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) {
    out[0] = bx; out[1] = by; out[2] = bz;
    return (px - bx) ** 2 + (py - by) ** 2 + (pz - bz) ** 2;
  }

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    const x = ax + v * abx, y = ay + v * aby, z = az + v * abz;
    out[0] = x; out[1] = y; out[2] = z;
    return (px - x) ** 2 + (py - y) ** 2 + (pz - z) ** 2;
  }

  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) {
    out[0] = cx; out[1] = cy; out[2] = cz;
    return (px - cx) ** 2 + (py - cy) ** 2 + (pz - cz) ** 2;
  }

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    const x = ax + w * acx, y = ay + w * acy, z = az + w * acz;
    out[0] = x; out[1] = y; out[2] = z;
    return (px - x) ** 2 + (py - y) ** 2 + (pz - z) ** 2;
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    const x = bx + w * (cx - bx), y = by + w * (cy - by), z = bz + w * (cz - bz);
    out[0] = x; out[1] = y; out[2] = z;
    return (px - x) ** 2 + (py - y) ** 2 + (pz - z) ** 2;
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  const x = ax + abx * v + acx * w;
  const y = ay + aby * v + acy * w;
  const z = az + abz * v + acz * w;
  out[0] = x; out[1] = y; out[2] = z;
  return (px - x) ** 2 + (py - y) ** 2 + (pz - z) ** 2;
}
