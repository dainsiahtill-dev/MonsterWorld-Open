import * as T from 'three';

export type Point3 = [number, number, number];
export type Mat3 = [number, number, number, number, number, number, number, number, number];

export interface CenterSnapInput {
  /** Half-width snap band in creature model units (default computed from part X bbox * 0.3). */
  width: number;
  scale: number;
  /** Prefer strong midline snap (e.g. mouths, dorsal sails, tails, single horns). */
  preferMidline: boolean;
  /** Allow snapping onto X=0 symmetry plane at all. */
  allowCenter: boolean;
}

export interface SurfaceSnapResult {
  point: T.Vector3;
  normal: T.Vector3;
  rotation: T.Quaternion;
  centered: boolean;
  strongSnap: boolean;
  mirrorPoint?: T.Vector3;
  mirrorNormal?: T.Vector3;
  mirrorRotation?: T.Quaternion;
}

const f32 = Math.fround;
const SNAP_WIDTH_MIN = f32(0.015);
const SNAP_WIDTH_MAX = f32(0.14);
const SNAP_WIDTH_RATIO = f32(0.3);

export function bboxCenterSnapWidth(minX: number, maxX: number): number {
  if (!Number.isFinite(minX) || !Number.isFinite(maxX) || maxX < minX) return SNAP_WIDTH_MIN;
  return Math.max(SNAP_WIDTH_MIN, Math.min(SNAP_WIDTH_MAX, f32((maxX - minX) * SNAP_WIDTH_RATIO)));
}

/**
 * Reflect a bind-space orientation quaternion across the X = 0 sagittal symmetry plane.
 * Reflection matrix S = diag(-1, 1, 1); for a proper rotation R (with mesh X-mirrored too),
 * the mirrored orientation quaternion of (x, y, z, w) is (x, -y, -z, w).
 */
export function mirrorQuaternionX(q: T.Quaternion, out = new T.Quaternion()): T.Quaternion {
  return out.set(q.x, -q.y, -q.z, q.w).normalize();
}

/**
 * Align an outward surface normal onto the X = 0 symmetry plane and build a clean upright
 * mounting quaternion whose local +Y (or part axis) aligns with the snapped surface normal.
 */
export function surfaceAlignmentQuaternion(
  partAxis: T.Vector3,
  surfaceNormal: T.Vector3,
  centered: boolean,
): T.Quaternion {
  const n = surfaceNormal.clone();
  if (centered) {
    n.x = 0;
    if (n.lengthSq() < 1e-6) n.set(0, 0, 1);
  }
  n.normalize();
  const axis = partAxis.lengthSq() > 1e-6 ? partAxis.clone().normalize() : new T.Vector3(0, 1, 0);
  const q = new T.Quaternion().setFromUnitVectors(axis, n);
  if (centered) {
    // Eliminate stray lateral roll around the symmetry plane so midline parts sit dead-upright.
    const localX = new T.Vector3(1, 0, 0).applyQuaternion(q);
    const desiredX = new T.Vector3(1, 0, 0);
    // Project desiredX orthogonal to n (since n.x === 0, desiredX is already orthogonal to n!)
    const projX = localX.clone().addScaledVector(n, -localX.dot(n));
    if (projX.lengthSq() > 1e-6) {
      projX.normalize();
      const twist = new T.Quaternion().setFromUnitVectors(projX, desiredX);
      q.premultiply(twist).normalize();
    }
  }
  return q;
}

/**
 * Project a drag ray onto the X = 0 symmetry plane when the camera is not edge-on,
 * ported from center-mount projectOntoSymmetryPlane.
 */
export function projectRayOntoSymmetryPlane(
  rayOrigin: T.Vector3,
  rayDirection: T.Vector3,
  camForward: T.Vector3,
): T.Vector3 | undefined {
  const camXZ = Math.hypot(camForward.x, camForward.z);
  if (camXZ <= 1e-6 || Math.abs(camForward.x / camXZ) >= 0.85) return undefined;
  if (Math.abs(rayDirection.x) <= 1e-6) return undefined;
  const t = -rayOrigin.x / rayDirection.x;
  if (!Number.isFinite(t) || t <= 0) return undefined;
  return new T.Vector3(0, rayOrigin.y + t * rayDirection.y, rayOrigin.z + t * rayDirection.z);
}

/**
 * Evaluate midline snapping, crest re-projection, and bilateral mirror pose for surface placement.
 * - Within snap width (1.5x for midline-preferring parts like mouths/tails/sails) on a centered parent,
 *   snaps firmly onto X = 0 as a single centered part.
 * - Outside snap width (or if `forceAsymmetric` is true), places at the exact surface hit and computes
 *   the bilateral X-mirrored partner pose unless `forceAsymmetric` is set.
 */
export function resolveSurfaceSnap(
  hitPoint: T.Vector3,
  hitNormal: T.Vector3,
  partAxis: T.Vector3,
  input: CenterSnapInput,
  options: {
    parentCentered: boolean;
    forceAsymmetric?: boolean;
    crestQuery?: (origin: T.Vector3, direction: T.Vector3) => { point: T.Vector3; normal: T.Vector3 } | undefined;
  },
): SurfaceSnapResult {
  const width = Math.max(SNAP_WIDTH_MIN, Math.min(SNAP_WIDTH_MAX, f32(input.width * input.scale)));
  const factor = input.preferMidline ? 1.5 : 1.0;
  const maxSnapDist = width * factor;
  const point = hitPoint.clone();
  const normal = hitNormal.clone().normalize();

  let centered = false;
  let strongSnap = false;

  if (input.allowCenter && !options.forceAsymmetric && Math.abs(point.x) < maxSnapDist) {
    const yz = new T.Vector3(0, normal.y, normal.z);
    if (options.parentCentered && yz.length() > 0.35 && Math.abs(normal.x) < factor * 0.58) {
      centered = true;
      strongSnap = true;
      point.x = 0;
      normal.copy(yz.normalize());
      // Re-project onto the actual X = 0 body crest so midline organs sit flush without sinking inside.
      if (options.crestQuery && Math.abs(hitPoint.x) > 1e-4) {
        const offset = maxSnapDist + 0.45;
        const origin = new T.Vector3(0, point.y + normal.y * offset, point.z + normal.z * offset);
        const dir = new T.Vector3(0, -normal.y, -normal.z).normalize();
        const crest = options.crestQuery(origin, dir);
        if (crest && crest.point.distanceTo(point) <= maxSnapDist * 1.65) {
          point.set(0, crest.point.y, crest.point.z);
          const cn = new T.Vector3(0, crest.normal.y, crest.normal.z);
          if (cn.lengthSq() > 1e-5) normal.copy(cn.normalize());
        }
      }
    } else if (Math.abs(point.x) < width * 0.22) {
      centered = true;
      strongSnap = false;
      point.x = 0;
      if (yz.lengthSq() > 1e-5) normal.copy(yz.normalize());
    }
  }

  const rotation = surfaceAlignmentQuaternion(partAxis, normal, centered);

  if (centered || options.forceAsymmetric) {
    return { point, normal, rotation, centered, strongSnap };
  }

  const mirrorPoint = new T.Vector3(-point.x, point.y, point.z);
  const mirrorNormal = new T.Vector3(-normal.x, normal.y, normal.z).normalize();
  const mirrorRotation = mirrorQuaternionX(rotation);
  return {
    point,
    normal,
    rotation,
    centered: false,
    strongSnap: false,
    mirrorPoint,
    mirrorNormal,
    mirrorRotation,
  };
}

/** Parts whose anatomical convention strongly prefers midline (X = 0) placement. */
export function prefersMidline(partCode: string): boolean {
  const c = partCode[0];
  return c === 'M' || c === 'T' || c === 'H' || c === 'D' || c === 'A';
}
