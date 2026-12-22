import {
  Vector3,
  type BufferGeometry,
  type OrthographicCamera,
  type PerspectiveCamera,
  type ShaderMaterial,
  type Sphere,
} from 'three';
import { strandRange, strandRank } from './StrandLayout.js';

const viewCenter = new Vector3();

/** Project a world-space bounding sphere to drawing-buffer pixels using the active lens.
 * The area includes the whole silhouette of a partially clipped sphere, capped at one viewport.
 * Completely outside spheres have zero area. */
export function projectedSphereArea(
  camera: PerspectiveCamera | OrthographicCamera,
  sphere: Sphere,
  width: number,
  height: number,
): number {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 0 || height < 0) {
    throw new RangeError('Invalid drawing-buffer dimensions');
  }
  const r = sphere.radius;
  if (
    !Number.isFinite(r) ||
    !Number.isFinite(sphere.center.x) ||
    !Number.isFinite(sphere.center.y) ||
    !Number.isFinite(sphere.center.z)
  ) {
    throw new RangeError('Invalid world-space sphere');
  }
  if (r <= 0 || width === 0 || height === 0) return 0;
  camera.updateWorldMatrix(true, false);
  const { x, y, z } = viewCenter.copy(sphere.center).applyMatrix4(camera.matrixWorldInverse);
  const depth = -z;
  if (depth + r <= camera.near || depth - r >= camera.far) return 0;

  // Signed distances to both pairs of side planes, before normalizing their normals.
  // The translation terms allow asymmetric cameras and tiled view offsets.
  const p = camera.projectionMatrix.elements;
  const w = p[11] * z + p[15];
  const clipX = p[0] * x + p[8] * z + p[12];
  const clipY = p[5] * y + p[9] * z + p[13];
  if (
    w + clipX < -r * Math.hypot(p[0], p[11] + p[8]) ||
    w - clipX < -r * Math.hypot(p[0], p[11] - p[8]) ||
    w + clipY < -r * Math.hypot(p[5], p[11] + p[9]) ||
    w - clipY < -r * Math.hypot(p[5], p[11] - p[9])
  )
    return 0;

  const viewport = width * height;
  let area = (Math.PI * r * r * Math.abs(p[0] * p[5]) * viewport) / 4;
  if ('isPerspectiveCamera' in camera) {
    if (depth <= r) return viewport;
    // Perspective projection of the tangent circle is an ellipse. The off-axis
    // factor is one on the optical axis; using distance to the eye alone misses it.
    const depthSquared = (depth - r) * (depth + r);
    area *= Math.sqrt(1 + (x * x + y * y) / depthSquared) / depthSquared;
  }
  return Math.min(area, viewport);
}

/** Trim an indexed strand draw to the last triangle with a contributing rank.
 * The original triangle order and initially configured draw range are preserved.
 * Recreate the controller after replacing the index or rank data. */
export class StrandLOD {
  readonly fullTriangles: number;
  private readonly firstIndex: number;
  private readonly ranks: number[] = [];
  private readonly ends: number[] = [];
  private continuousLevel = 0;

  constructor(
    private readonly geometry: BufferGeometry,
    private readonly material: Pick<ShaderMaterial, 'uniforms'>,
  ) {
    const { index, rank, start, end } = strandRange(geometry);
    if (!material.uniforms.visible) throw new RangeError('Expected a strand visibility uniform');
    this.firstIndex = start;
    this.fullTriangles = (end - this.firstIndex) / 3;

    // Store only suffix minima. For unordered or repeated ranks this still gives
    // the shortest safe prefix, without reordering transparent strands.
    let minimum = Infinity;
    for (let i = end - 3; i >= this.firstIndex; i -= 3) {
      const ordinal = strandRank(rank, index.getX(i), index.getX(i + 1), index.getX(i + 2));
      if (ordinal < minimum) {
        minimum = ordinal;
        this.ranks.push(ordinal);
        this.ends.push(i + 3);
      }
    }
    this.ranks.reverse();
    this.ends.reverse();
    this.setVisible(material.uniforms.visible.value);
  }

  /** Effective binary32 cutoff used by the shader. */
  get visible(): number {
    return Math.fround(this.continuousLevel);
  }

  /** Apply a rank cutoff immediately and return the number of submitted geometry triangles. */
  setVisible(level: number): number {
    if (!Number.isFinite(Math.fround(level))) throw new RangeError('Invalid follicle cutoff');
    this.continuousLevel = Math.max(0, level);
    const cutoff = this.visible;
    let lo = 0,
      hi = this.ranks.length;
    while (lo < hi) {
      const mid = lo + Math.floor((hi - lo) / 2);
      if (this.ranks[mid]! < cutoff) lo = mid + 1;
      else hi = mid;
    }
    const count = lo === 0 ? 0 : this.ends[lo - 1]! - this.firstIndex;
    this.material.uniforms.visible!.value = cutoff;
    this.geometry.setDrawRange(this.firstIndex, count);
    return count / 3;
  }

  /** Exponential response in seconds. Keep the continuous state in binary64 so very small frame steps accumulate. */
  approachVisible(target: number, seconds: number, halfLife: number): number {
    if (
      !Number.isFinite(Math.fround(target)) ||
      !Number.isFinite(seconds) ||
      seconds < 0 ||
      !Number.isFinite(halfLife) ||
      halfLife < 0
    )
      throw new RangeError('Invalid LOD transition');
    target = Math.max(0, target);
    if (seconds === 0) return this.setVisible(this.continuousLevel);
    if (halfLife === 0) return this.setVisible(target);
    const weight = -Math.expm1((-Math.LN2 * seconds) / halfLife);
    const next = this.continuousLevel + (target - this.continuousLevel) * weight;
    // Even with a one-rank fade, this residual changes smoothstep alpha by less than 1/32768.
    const settled = Math.abs(next - target) < 1 / 65536 || Math.fround(next) === Math.fround(target);
    return this.setVisible(settled ? target : next);
  }
}
