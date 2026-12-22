import { BufferAttribute, BufferGeometry, Vector3 } from 'three';
import { computeAngleWeightedNormals } from './MeshProcessing.ts';

export type SDFFunction = (x: number, y: number, z: number) => number;

/** Polynomial Smooth Minimum (Inigo Quilez) for C1 organic metaball blending. */
export function sminPoly(a: number, b: number, k: number): number {
  if (k <= 1e-6) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/** Exponential Smooth Minimum for C∞ blending. */
export function sminExp(a: number, b: number, k: number): number {
  const res = Math.exp(-k * a) + Math.exp(-k * b);
  return -Math.log(Math.max(1e-30, res)) / k;
}

export function smaxPoly(a: number, b: number, k: number): number {
  return -sminPoly(-a, -b, k);
}

export function sdfSphere(x: number, y: number, z: number, cx: number, cy: number, cz: number, r: number): number {
  return Math.hypot(x - cx, y - cy, z - cz) - r;
}

export function sdfCapsule(
  x: number, y: number, z: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  r: number,
): number {
  const pax = x - ax, pay = y - ay, paz = z - az;
  const bax = bx - ax, bay = by - ay, baz = bz - az;
  const baLenSq = bax * bax + bay * bay + baz * baz;
  const h = baLenSq > 1e-10 ? Math.max(0, Math.min(1, (pax * bax + pay * bay + paz * baz) / baLenSq)) : 0;
  return Math.hypot(pax - bax * h, pay - bay * h, paz - baz * h) - r;
}

export function sdfEllipsoid(
  x: number, y: number, z: number,
  cx: number, cy: number, cz: number,
  rx: number, ry: number, rz: number,
): number {
  const px = x - cx, py = y - cy, pz = z - cz;
  const k0 = Math.hypot(px / rx, py / ry, pz / rz);
  if (k0 < 1e-10) return -Math.min(rx, ry, rz);
  const k1 = Math.hypot(px / (rx * rx), py / (ry * ry), pz / (rz * rz));
  return (k0 * (k0 - 1)) / k1;
}

export function sdfGradient(fn: SDFFunction, x: number, y: number, z: number, eps = 1e-3, out = new Vector3()): Vector3 {
  const gx = fn(x + eps, y, z) - fn(x - eps, y, z);
  const gy = fn(x, y + eps, z) - fn(x, y - eps, z);
  const gz = fn(x, y, z + eps) - fn(x, y, z - eps);
  return out.set(gx, gy, gz).normalize();
}

export interface SurfaceNetsOptions {
  boundsMin: readonly [number, number, number];
  boundsMax: readonly [number, number, number];
  resolution: readonly [number, number, number];
}

const CUBE_EDGES: readonly [number, number][] = [
  [0, 1], [1, 3], [3, 2], [2, 0],
  [4, 5], [5, 7], [7, 6], [6, 4],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

/**
 * Fast Naive Surface Nets isosurface polygonizer for real-time SDF creature/terrain sculpting.
 * Produces clean quad-derived indexed triangle meshes with one dual vertex per sign-changing voxel.
 */
export function extractSurfaceNets(sdf: SDFFunction, options: SurfaceNetsOptions): BufferGeometry {
  const [nx, ny, nz] = options.resolution;
  const [minX, minY, minZ] = options.boundsMin;
  const [maxX, maxY, maxZ] = options.boundsMax;

  const dx = (maxX - minX) / nx;
  const dy = (maxY - minY) / ny;
  const dz = (maxZ - minZ) / nz;

  const gx = nx + 1;
  const gy = ny + 1;
  const gz = nz + 1;
  const values = new Float32Array(gx * gy * gz);
  const gIdx = (x: number, y: number, z: number) => (z * gy + y) * gx + x;

  for (let z = 0; z < gz; z++) {
    const wz = minZ + z * dz;
    for (let y = 0; y < gy; y++) {
      const wy = minY + y * dy;
      for (let x = 0; x < gx; x++) {
        values[gIdx(x, y, z)] = sdf(minX + x * dx, wy, wz);
      }
    }
  }

  const cellVert = new Int32Array(nx * ny * nz);
  cellVert.fill(-1);
  const cIdx = (x: number, y: number, z: number) => (z * ny + y) * nx + x;
  const positions: number[] = [];
  const cornerVal = new Float32Array(8);

  for (let z = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          const val = values[gIdx(x + (c & 1), y + ((c >> 1) & 1), z + ((c >> 2) & 1))]!;
          cornerVal[c] = val;
          if (val < 0) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;

        let px = 0, py = 0, pz = 0, crossings = 0;
        for (const [e0, e1] of CUBE_EDGES) {
          const v0 = cornerVal[e0]!, v1 = cornerVal[e1]!;
          if ((v0 < 0) === (v1 < 0)) continue;
          const denom = v0 - v1;
          const t = Math.abs(denom) > 1e-10 ? v0 / denom : 0.5;
          const x0 = e0 & 1, y0 = (e0 >> 1) & 1, z0 = (e0 >> 2) & 1;
          const x1 = e1 & 1, y1 = (e1 >> 1) & 1, z1 = (e1 >> 2) & 1;
          px += x0 + (x1 - x0) * t;
          py += y0 + (y1 - y0) * t;
          pz += z0 + (z1 - z0) * t;
          crossings++;
        }
        if (crossings === 0) continue;

        const inv = 1 / crossings;
        cellVert[cIdx(x, y, z)] = positions.length / 3;
        positions.push(minX + (x + px * inv) * dx, minY + (y + py * inv) * dy, minZ + (z + pz * inv) * dz);
      }
    }
  }

  const indices: number[] = [];
  const emitQuad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) {
      indices.push(a, c, b, a, d, c);
    } else {
      indices.push(a, b, c, a, c, d);
    }
  };

  for (let z = 1; z < nz; z++) {
    for (let y = 1; y < ny; y++) {
      for (let x = 1; x < nx; x++) {
        const v0 = values[gIdx(x, y, z)]! < 0;

        if (x < nx && (values[gIdx(x + 1, y, z)]! < 0) !== v0) {
          emitQuad(
            cellVert[cIdx(x, y - 1, z - 1)]!,
            cellVert[cIdx(x, y, z - 1)]!,
            cellVert[cIdx(x, y, z)]!,
            cellVert[cIdx(x, y - 1, z)]!,
            !v0,
          );
        }
        if (y < ny && (values[gIdx(x, y + 1, z)]! < 0) !== v0) {
          emitQuad(
            cellVert[cIdx(x - 1, y, z - 1)]!,
            cellVert[cIdx(x - 1, y, z)]!,
            cellVert[cIdx(x, y, z)]!,
            cellVert[cIdx(x, y, z - 1)]!,
            !v0,
          );
        }
        if (z < nz && (values[gIdx(x, y, z + 1)]! < 0) !== v0) {
          emitQuad(
            cellVert[cIdx(x - 1, y - 1, z)]!,
            cellVert[cIdx(x, y - 1, z)]!,
            cellVert[cIdx(x, y, z)]!,
            cellVert[cIdx(x - 1, y, z)]!,
            !v0,
          );
        }
      }
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setIndex(new BufferAttribute(new Uint32Array(indices), 1));
  computeAngleWeightedNormals(geometry);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

// 6 positive-orientation Kühn tetrahedra subdividing a unit cube along diagonal (0,0,0)->(1,1,1).
// Every shared cube face uses identical diagonal splitting, mathematically guaranteeing a strictly
// watertight 2-manifold (`openBoundaryEdges === 0 && nonManifoldEdges === 0`) even for thin hollow shells!
const KUHN_TETS: readonly [number, number, number, number][] = [
  [0, 1, 2, 6],
  [0, 2, 3, 6],
  [0, 3, 7, 6],
  [0, 7, 4, 6],
  [0, 4, 5, 6],
  [0, 5, 1, 6],
];

const CUBE_OFFSETS: readonly [number, number, number][] = [
  [0, 0, 0], // 0
  [1, 0, 0], // 1
  [1, 1, 0], // 2
  [0, 1, 0], // 3
  [0, 0, 1], // 4
  [1, 0, 1], // 5
  [1, 1, 1], // 6
  [0, 1, 1], // 7
];

export interface MarchingTetrahedraBufferOptions extends SurfaceNetsOptions {
  /** Optional cell sub-range `[[x0, y0, z0], [x1, y1, z1]]` for sparse brick polygonization. */
  readonly cellRange?: readonly [[number, number, number], [number, number, number]];
  /** When sampling an `SDFFunction` over the full grid, forces positive border shell values (default `true`). */
  readonly sealOuterBoundary?: boolean;
  /** Optional interpolation clamp `[tMin, tMax]` along sign-changing edges (default `[0.05, 0.95]`). */
  readonly edgeClamp?: readonly [number, number];
}

export interface MarchingTetrahedraBuffers {
  readonly positions: Float32Array;
  readonly indices: Uint32Array;
}

/**
 * Zero-Three.js Conformal 6-Tetrahedra Kühn Isosurface Polygonizer over either an `SDFFunction`
 * or a pre-sampled `(nx + 1) * (ny + 1) * (nz + 1)` scalar `Float32Array` (supporting sparse brick sub-ranges).
 */
export function extractMarchingTetrahedraBuffers(
  sdfOrValues: SDFFunction | Float32Array,
  options: MarchingTetrahedraBufferOptions,
): MarchingTetrahedraBuffers {
  const [nx, ny, nz] = options.resolution;
  const [minX, minY, minZ] = options.boundsMin;
  const [maxX, maxY, maxZ] = options.boundsMax;
  const dx = (maxX - minX) / nx;
  const dy = (maxY - minY) / ny;
  const dz = (maxZ - minZ) / nz;

  const gx = nx + 1;
  const gy = ny + 1;
  const gz = nz + 1;
  const gIdx = (x: number, y: number, z: number) => x + gx * (y + gy * z);

  let values: Float32Array;
  if (typeof sdfOrValues === 'function') {
    const seal = options.sealOuterBoundary ?? true;
    values = new Float32Array(gx * gy * gz);
    for (let z = 0; z < gz; z++) {
      const wz = minZ + z * dz;
      for (let y = 0; y < gy; y++) {
        const wy = minY + y * dy;
        for (let x = 0; x < gx; x++) {
          const wx = minX + x * dx;
          const onBorder = seal && (x === 0 || y === 0 || z === 0 || x === nx || y === ny || z === nz);
          let v = onBorder ? Math.max(1e-3, sdfOrValues(wx, wy, wz)) : sdfOrValues(wx, wy, wz);
          if (v === 0) v = 1e-6;
          values[gIdx(x, y, z)] = v;
        }
      }
    }
  } else {
    values = sdfOrValues;
  }

  const [tMin, tMax] = options.edgeClamp ?? [0.05, 0.95];
  const [[x0, y0, z0], [x1, y1, z1]] = options.cellRange ?? [
    [0, 0, 0],
    [nx, ny, nz],
  ];

  const positions: number[] = [];
  const indices: number[] = [];
  const edgeVert = new Map<string, number>();

  const getCoord = (idx: number): [number, number, number] => {
    const x = idx % gx;
    const rem = (idx - x) / gx;
    const y = rem % gy;
    const z = (rem - y) / gy;
    return [minX + x * dx, minY + y * dy, minZ + z * dz];
  };

  const getEdgeVertex = (a: number, b: number): number => {
    const lo = a < b ? a : b;
    const hi = a < b ? b : a;
    const key = `${lo}_${hi}`;
    const hit = edgeVert.get(key);
    if (hit !== undefined) return hit;

    const va = values[lo]!;
    const vb = values[hi]!;
    const rawT = va / (va - vb);
    const t = Math.max(tMin, Math.min(tMax, Number.isFinite(rawT) ? rawT : 0.5));
    const pa = getCoord(lo);
    const pb = getCoord(hi);
    const vid = positions.length / 3;
    positions.push(
      pa[0] + (pb[0] - pa[0]) * t,
      pa[1] + (pb[1] - pa[1]) * t,
      pa[2] + (pb[2] - pa[2]) * t,
    );
    edgeVert.set(key, vid);
    return vid;
  };

  const emitOrientedTri = (v0: number, v1: number, v2: number, outDirX: number, outDirY: number, outDirZ: number) => {
    const ax = positions[v0 * 3]!, ay = positions[v0 * 3 + 1]!, az = positions[v0 * 3 + 2]!;
    const bx = positions[v1 * 3]!, by = positions[v1 * 3 + 1]!, bz = positions[v1 * 3 + 2]!;
    const cx = positions[v2 * 3]!, cy = positions[v2 * 3 + 1]!, cz = positions[v2 * 3 + 2]!;
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx0 = uy * vz - uz * vy;
    const ny0 = uz * vx - ux * vz;
    const nz0 = ux * vy - uy * vx;
    if (nx0 * outDirX + ny0 * outDirY + nz0 * outDirZ >= 0) {
      indices.push(v0, v1, v2);
    } else {
      indices.push(v0, v2, v1);
    }
  };

  const corners = new Int32Array(8);
  for (let z = z0; z < z1; z++) {
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        let negCount = 0;
        for (let c = 0; c < 8; c++) {
          const [ox, oy, oz] = CUBE_OFFSETS[c]!;
          const id = gIdx(x + ox, y + oy, z + oz);
          corners[c] = id;
          if (values[id]! < 0) negCount++;
        }
        if (negCount === 0 || negCount === 8) continue;

        for (let t = 0; t < 6; t++) {
          const tet = KUHN_TETS[t]!;
          const inside: number[] = [];
          const outside: number[] = [];
          for (let k = 0; k < 4; k++) {
            const cid = corners[tet[k]!]!;
            if (values[cid]! < 0) inside.push(cid);
            else outside.push(cid);
          }
          if (inside.length === 0 || outside.length === 0) continue;

          let inX = 0, inY = 0, inZ = 0;
          for (const cid of inside) {
            const p = getCoord(cid);
            inX += p[0]; inY += p[1]; inZ += p[2];
          }
          inX /= inside.length; inY /= inside.length; inZ /= inside.length;
          let outX = 0, outY = 0, outZ = 0;
          for (const cid of outside) {
            const p = getCoord(cid);
            outX += p[0]; outY += p[1]; outZ += p[2];
          }
          outX /= outside.length; outY /= outside.length; outZ /= outside.length;
          const dirX = outX - inX;
          const dirY = outY - inY;
          const dirZ = outZ - inZ;

          if (inside.length === 1) {
            const i0 = inside[0]!;
            emitOrientedTri(
              getEdgeVertex(i0, outside[0]!),
              getEdgeVertex(i0, outside[1]!),
              getEdgeVertex(i0, outside[2]!),
              dirX, dirY, dirZ,
            );
          } else if (outside.length === 1) {
            const o0 = outside[0]!;
            emitOrientedTri(
              getEdgeVertex(o0, inside[0]!),
              getEdgeVertex(o0, inside[1]!),
              getEdgeVertex(o0, inside[2]!),
              dirX, dirY, dirZ,
            );
          } else {
            const i0 = inside[0]!, i1 = inside[1]!;
            const o0 = outside[0]!, o1 = outside[1]!;
            const a = getEdgeVertex(i0, o0);
            const b = getEdgeVertex(i0, o1);
            const c = getEdgeVertex(i1, o1);
            const d = getEdgeVertex(i1, o0);
            emitOrientedTri(a, b, c, dirX, dirY, dirZ);
            emitOrientedTri(a, c, d, dirX, dirY, dirZ);
          }
        }
      }
    }
  }

  return {
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices),
  };
}

/**
 * Conformal Marching Tetrahedra isosurface extractor (6-tet Kühn subdivision per voxel).
 * Guarantees strictly watertight 2-manifold output (`openBoundaryEdges === 0`, `nonManifoldEdges === 0`)
 * with outward CCW winding for solid, thin-walled hollow, and CSG-carved fabrication SDFs.
 */
export function extractMarchingTetrahedra(sdf: SDFFunction, options: SurfaceNetsOptions): BufferGeometry {
  const { positions, indices } = extractMarchingTetrahedraBuffers(sdf, options);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setIndex(new BufferAttribute(indices, 1));
  computeAngleWeightedNormals(geometry);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}
