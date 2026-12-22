import { Vector3, type BufferGeometry, type Ray } from 'three';
import {
  FlatBvhCore,
  type BvhCoreClosestPoint,
  type BvhCoreRayHit,
} from './FlatBvhCore.ts';

export { FlatBvhCore, type BvhCoreClosestPoint, type BvhCoreRayHit };

export interface BVHRayHit {
  distance: number;
  triangleIndex: number;
  point: Vector3;
  normal: Vector3;
  u: number;
  v: number;
}

export interface BVHClosestPoint {
  distanceSq: number;
  triangleIndex: number;
  point: Vector3;
  normal: Vector3;
}

/**
 * Three.js adapter around the engine-agnostic SAH `FlatBvhCore`.
 */
export class FlatBVH {
  readonly positions: Float32Array;
  readonly indices: Uint32Array;
  readonly triCount: number;
  readonly nodeCount: number;
  private readonly core: FlatBvhCore;
  private readonly rayScratch: BvhCoreRayHit = {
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
  private readonly closestScratch: BvhCoreClosestPoint = {
    distanceSq: 0,
    triangleIndex: 0,
    pointX: 0,
    pointY: 0,
    pointZ: 0,
    normalX: 0,
    normalY: 0,
    normalZ: 0,
  };

  private constructor(core: FlatBvhCore, indices: Uint32Array) {
    this.core = core;
    this.positions = core.positions;
    this.indices = indices;
    this.triCount = core.triCount;
    this.nodeCount = core.nodeCount;
  }

  static fromGeometry(geometry: BufferGeometry): FlatBVH {
    const posAttr = geometry.getAttribute('position');
    if (!posAttr) throw new Error('FlatBVH: BufferGeometry missing position attribute');
    const positions =
      posAttr.array instanceof Float32Array
        ? posAttr.array
        : Float32Array.from(posAttr.array as ArrayLike<number>);

    let indices: Uint32Array;
    if (geometry.index) {
      const raw = geometry.index.array;
      indices = raw instanceof Uint32Array ? raw : Uint32Array.from(raw as ArrayLike<number>);
    } else {
      const count = posAttr.count;
      indices = new Uint32Array(count);
      for (let i = 0; i < count; i++) indices[i] = i;
    }

    return FlatBVH.build(positions, indices);
  }

  static build(positions: Float32Array, indices: Uint32Array): FlatBVH {
    return new FlatBVH(FlatBvhCore.build(positions, indices), indices);
  }

  /** Packed, depth-first node arrays for read-only traversal by a batch accelerator. */
  traversalView() {
    return this.core.traversalView();
  }

  raycastFirst(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDistance = Infinity,
    doubleSide = true,
    startNodeOrResult: number | BVHRayHit = 0,
    result?: BVHRayHit,
  ): BVHRayHit | undefined {
    const startNode = typeof startNodeOrResult === 'number' ? startNodeOrResult : 0;
    const outHit = typeof startNodeOrResult === 'number' ? result : startNodeOrResult;
    const raw = this.core.raycastFirstCoords(
      ox, oy, oz, dx, dy, dz,
      maxDistance, doubleSide, startNode, 0, null,
      this.rayScratch,
    );
    if (!raw) return undefined;
    const hit = outHit ?? {
      distance: 0,
      triangleIndex: 0,
      point: new Vector3(),
      normal: new Vector3(),
      u: 0,
      v: 0,
    };
    hit.distance = raw.distance;
    hit.triangleIndex = raw.triangleIndex;
    hit.u = raw.u;
    hit.v = raw.v;
    hit.point.set(raw.pointX, raw.pointY, raw.pointZ);
    hit.normal.set(raw.normalX, raw.normalY, raw.normalZ);
    return hit;
  }

  raycastFirstInto(
    out: BVHRayHit,
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDistance = Infinity,
    doubleSide = true,
    startNode = 0,
  ): boolean {
    return this.raycastFirst(ox, oy, oz, dx, dy, dz, maxDistance, doubleSide, startNode, out) !== undefined;
  }

  closestPointInto(
    out: BVHClosestPoint,
    x: number,
    y: number,
    z: number,
    maxDistanceSq = Infinity,
  ): boolean {
    return this.closestPointToPoint(x, y, z, maxDistanceSq, out) !== undefined;
  }

  intersectRay(ray: Ray, maxDistance = Infinity, doubleSide = true, out?: BVHRayHit): BVHRayHit | undefined {
    return this.raycastFirst(
      ray.origin.x,
      ray.origin.y,
      ray.origin.z,
      ray.direction.x,
      ray.direction.y,
      ray.direction.z,
      maxDistance,
      doubleSide,
      0,
      out,
    );
  }

  closestPointToPoint(
    px: number,
    py: number,
    pz: number,
    maxDistSq = Infinity,
    result?: BVHClosestPoint,
  ): BVHClosestPoint | undefined {
    const raw = this.core.closestPointCoords(px, py, pz, maxDistSq, null, this.closestScratch);
    if (!raw) return undefined;
    const hit = result ?? {
      distanceSq: 0,
      triangleIndex: 0,
      point: new Vector3(),
      normal: new Vector3(),
    };
    hit.distanceSq = raw.distanceSq;
    hit.triangleIndex = raw.triangleIndex;
    hit.point.set(raw.pointX, raw.pointY, raw.pointZ);
    hit.normal.set(raw.normalX, raw.normalY, raw.normalZ);
    return hit;
  }
}
