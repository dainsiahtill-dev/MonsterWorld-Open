import { Matrix4, Quaternion, Ray, Vector2, Vector3 } from 'three';

/**
 * Reusable zero-allocation scratch pool for hot render, picking, and simulation loops.
 * Eliminates per-frame GC spikes from temporary Vector3/Matrix4/Quaternion objects.
 */
export const Scratch = {
  v2a: new Vector2(),
  v2b: new Vector2(),
  v3a: new Vector3(),
  v3b: new Vector3(),
  v3c: new Vector3(),
  v3d: new Vector3(),
  qA: new Quaternion(),
  qB: new Quaternion(),
  m4a: new Matrix4(),
  m4b: new Matrix4(),
  ray: new Ray(),
} as const;
