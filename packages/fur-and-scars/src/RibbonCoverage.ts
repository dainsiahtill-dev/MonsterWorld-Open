import { Box3, Sphere, Vector3, type BufferGeometry } from 'three';
import { strandRange, strandRank } from './StrandLayout.js';
import { follicleOpacity } from './Groom.js';

/** Rest-area weights per strand rank for preserving apparent coat density as ribbons are culled.
 * Construct against the intended full draw range, before applying StrandLOD. */
export class RibbonCoverage {
  readonly restBounds: Sphere;
  private readonly ranks: number[];
  private readonly cumulative: Float64Array;

  constructor(
    geometry: BufferGeometry,
    readonly maximumWidthScale = 3,
  ) {
    if (!Number.isFinite(Math.fround(maximumWidthScale)) || maximumWidthScale < 1) {
      throw new RangeError('Maximum ribbon width scale must be finite and at least one');
    }
    const position = geometry.getAttribute('position'),
      offset = geometry.getAttribute('strandOffset');
    const { index, rank, start, end } = strandRange(geometry);
    if (
      !position ||
      !offset ||
      position.itemSize !== 3 ||
      offset.itemSize !== 3 ||
      position.count !== offset.count ||
      position.count !== rank.count
    ) {
      throw new RangeError('Expected a signed width offset and a rank per ribbon vertex');
    }
    const weights = new Map<number, number>();
    const a = new Vector3(),
      b = new Vector3(),
      c = new Vector3();
    for (let i = start; i < end; i += 3) {
      const ia = index.getX(i),
        ib = index.getX(i + 1),
        ic = index.getX(i + 2);
      const ordinal = strandRank(rank, ia, ib, ic);
      a.fromBufferAttribute(position, ia);
      b.fromBufferAttribute(position, ib).sub(a);
      c.fromBufferAttribute(position, ic).sub(a);
      const area = 0.5 * b.cross(c).length();
      if (!Number.isFinite(area)) throw new RangeError('Invalid ribbon positions');
      weights.set(ordinal, (weights.get(ordinal) ?? 0) + area);
    }
    this.ranks = [...weights.keys()].sort((x, y) => x - y);
    this.cumulative = new Float64Array(this.ranks.length + 1);
    for (let i = 0; i < this.ranks.length; i++)
      this.cumulative[i + 1] = this.cumulative[i]! + weights.get(this.ranks[i]!)!;

    // A widened vertex lies on the segment between its rest and maximum-scale positions.
    // Both endpoints must stay inside Three's CPU-side frustum-culling bounds.
    const box = new Box3();
    for (let i = 0; i < position.count; i++) box.expandByPoint(a.fromBufferAttribute(position, i));
    const center = box.getCenter(new Vector3());
    let restSq = 0,
      wideSq = 0;
    for (let i = 0; i < position.count; i++) {
      a.fromBufferAttribute(position, i);
      restSq = Math.max(restSq, center.distanceToSquared(a));
      a.addScaledVector(b.fromBufferAttribute(offset, i), maximumWidthScale - 1);
      wideSq = Math.max(wideSq, center.distanceToSquared(a));
      box.expandByPoint(a);
    }
    if (!Number.isFinite(wideSq) || !Number.isFinite(restSq)) throw new RangeError('Invalid ribbon bounds');
    this.restBounds = new Sphere(center, Math.sqrt(restSq));
    const wide = new Sphere(center.clone(), Math.sqrt(Math.max(restSq, wideSq)));
    if (geometry.boundingSphere) geometry.boundingSphere.union(wide);
    else geometry.boundingSphere = wide;
    geometry.boundingBox?.union(box);
  }

  /** Sum of original triangle areas weighted by the same per-follicle smoothstep used for rendering. */
  areaAt(cutoff: number, fade = 24): number {
    cutoff = Math.fround(cutoff);
    fade = Math.fround(fade);
    if (!Number.isFinite(cutoff) || !Number.isFinite(fade))
      throw new RangeError('Invalid coverage cutoff or fade');
    fade = Math.max(1, fade);
    let lo = 0,
      hi = this.ranks.length;
    while (lo < hi) {
      const mid = lo + Math.floor((hi - lo) / 2);
      if (this.ranks[mid]! <= cutoff - fade) lo = mid + 1;
      else hi = mid;
    }
    let sum = this.cumulative[lo]!;
    for (let i = lo; i < this.ranks.length && this.ranks[i]! < cutoff; i++) {
      const area = this.cumulative[i + 1]! - this.cumulative[i]!;
      sum += area * follicleOpacity(this.ranks[i]!, cutoff, fade);
    }
    return sum;
  }

  /** Linear root spacing grows with the square root of the represented area per sample.
   * Bound this footprint to keep sparse highlights from turning into broad cards. */
  widthScale(cutoff: number, referenceCutoff: number, fade = 24): number {
    const reference = this.areaAt(referenceCutoff, fade);
    if (reference === 0) return 1;
    const current = this.areaAt(cutoff, fade);
    return current > 0
      ? Math.min(this.maximumWidthScale, Math.max(1, Math.sqrt(reference / current)))
      : this.maximumWidthScale;
  }
}
