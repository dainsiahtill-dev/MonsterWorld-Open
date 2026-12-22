import { Quaternion, Vector3 } from 'three';

export interface CurveFrame {
  position: Vector3;
  tangent: Vector3;
  normal: Vector3;
  binormal: Vector3;
  u: number;
}

/**
 * Evaluates a single Centripetal Catmull-Rom spline segment (α = 0.5) using
 * the Barry-Goldman pyramidal formulation. Guaranteed free of cusps and
 * self-intersections even with unevenly spaced control points.
 */
export function evalCentripetalCatmullRom(
  p0: Vector3,
  p1: Vector3,
  p2: Vector3,
  p3: Vector3,
  u: number,
  out = new Vector3(),
): Vector3 {
  const t0 = 0;
  const span = Math.sqrt(p1.distanceTo(p2));
  if (span === 0) return out.copy(p1);
  const t1 = t0 + (Math.sqrt(p0.distanceTo(p1)) || span);
  const t2 = t1 + span;
  const t3 = t2 + (Math.sqrt(p2.distanceTo(p3)) || span);

  const t = t1 + u * (t2 - t1);

  const lerp2 = (a: Vector3, b: Vector3, ta: number, tb: number, dst: Vector3) => {
    const denom = tb - ta;
    const w = denom !== 0 ? (t - ta) / denom : 0;
    dst.set(a.x + (b.x - a.x) * w, a.y + (b.y - a.y) * w, a.z + (b.z - a.z) * w);
  };

  const a1 = new Vector3();
  const a2 = new Vector3();
  const a3 = new Vector3();
  const b1 = new Vector3();
  const b2 = new Vector3();
  lerp2(p0, p1, t0, t1, a1);
  lerp2(p1, p2, t1, t2, a2);
  lerp2(p2, p3, t2, t3, a3);
  lerp2(a1, a2, t0, t2, b1);
  lerp2(a2, a3, t1, t3, b2);
  lerp2(b1, b2, t1, t2, out);
  return out;
}

/**
 * Arc-length parameterized Centripetal Catmull-Rom 3D curve with
 * Parallel Transport (Bishop) Rotation-Minimizing Frames (RMF).
 *
 * Unlike Frenet-Serret frames, Bishop frames never abruptly flip at curvature
 * inflection points — essential for procedural spines, tails, necks, and camera rails.
 */
export class CentripetalSpline {
  readonly points: readonly Vector3[];
  private readonly arcLengths: Float64Array;
  readonly totalLength: number;
  readonly closed: boolean;

  constructor(controlPoints: readonly Vector3[], lutResolution = 128, closed = false) {
    if (controlPoints.length < 2) {
      throw new Error('CentripetalSpline requires at least 2 control points');
    }
    if (!Number.isSafeInteger(lutResolution) || lutResolution < 1) {
      throw new RangeError('Invalid arc table resolution');
    }
    this.closed = closed;
    this.points = controlPoints.map((p) => p.clone());
    const samples = Math.max(8, lutResolution);
    this.arcLengths = new Float64Array(samples + 1);
    const previous = new Vector3();

    let accum = 0;
    for (let i = 0; i <= samples; i++) {
      const u = i / samples;
      const p = this.evaluate(u);
      if (i > 0) accum += p.distanceTo(previous);
      previous.copy(p);
      this.arcLengths[i] = accum;
    }
    this.totalLength = accum;
  }

  evaluate(u: number, out = new Vector3()): Vector3 {
    const pts = this.points;
    const n = pts.length;
    const clamped = Math.max(0, Math.min(1, u));
    const segCount = this.closed ? n : n - 1;
    const scaled = clamped * segCount;
    const seg = Math.min(segCount - 1, Math.floor(scaled));
    const localU = scaled - seg;

    const p1 = pts[seg]!;
    const p2 = pts[(seg + 1) % n]!;
    // Ghost endpoints via reflection for smooth C1 boundary derivatives
    const p0 = this.closed
      ? pts[(seg + n - 1) % n]!
      : seg > 0
        ? pts[seg - 1]!
        : p1.clone().multiplyScalar(2).sub(p2);
    const p3 = this.closed
      ? pts[(seg + 2) % n]!
      : seg + 2 < n
        ? pts[seg + 2]!
        : p2.clone().multiplyScalar(2).sub(p1);

    return evalCentripetalCatmullRom(p0, p1, p2, p3, localU, out);
  }

  /**
   * Maps normalized arc-length `s ∈ [0, 1]` to parameter `u ∈ [0, 1]` via binary search.
   */
  arcLengthToU(s: number): number {
    const clamped = Math.max(0, Math.min(1, s));
    if (this.totalLength === 0) return clamped;
    const target = clamped * this.totalLength;
    const lut = this.arcLengths;
    let lo = 0;
    let hi = lut.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (lut[mid]! < target) lo = mid;
      else hi = mid;
    }
    const segLen = lut[hi]! - lut[lo]!;
    const frac = segLen > 0 ? (target - lut[lo]!) / segLen : 0;
    return (lo + frac) / (lut.length - 1);
  }

  sampleByArcLength(s: number, out = new Vector3()): Vector3 {
    return this.evaluate(this.arcLengthToU(s), out);
  }

  /**
   * Computes `count` evenly arc-length spaced twist-free Parallel Transport (Bishop) frames.
   */
  computeBishopFrames(count: number, initialUp = new Vector3(0, 0, 1)): CurveFrame[] {
    if (!Number.isSafeInteger(count) || count < 0) {
      throw new RangeError('Invalid number of frames');
    }
    const n = Math.max(this.closed ? 4 : 2, count);
    const frames: CurveFrame[] = [];
    const positions: Vector3[] = [];
    const tangents: Vector3[] = [];

    for (let i = 0; i < n; i++) {
      const s = i / (n - 1);
      positions.push(this.sampleByArcLength(s));
    }

    for (let i = 0; i < n; i++) {
      const t = new Vector3();
      if (this.closed && (i === 0 || i === n - 1)) t.subVectors(positions[1]!, positions[n - 2]!);
      else if (i === 0) t.subVectors(positions[1]!, positions[0]!);
      else if (i === n - 1) t.subVectors(positions[n - 1]!, positions[n - 2]!);
      else t.subVectors(positions[i + 1]!, positions[i - 1]!);
      if (t.lengthSq() === 0) {
        let k = i + 1;
        while (k < n && positions[k]!.equals(positions[i]!)) k++;
        if (k < n) t.subVectors(positions[k]!, positions[i]!);
        else if (i > 0) t.copy(tangents[i - 1]!);
        else t.set(0, 1, 0);
      }
      t.normalize();
      tangents.push(t);
    }

    // Initial orthonormal frame
    const t0 = tangents[0]!;
    let normal = initialUp.clone().addScaledVector(t0, -initialUp.dot(t0));
    if (normal.lengthSq() < 1e-8) {
      const alt = Math.abs(t0.x) < 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
      normal = alt.addScaledVector(t0, -alt.dot(t0));
    }
    normal.normalize();
    let binormal = new Vector3().crossVectors(t0, normal).normalize();
    frames.push({ position: positions[0]!, tangent: t0, normal: normal.clone(), binormal: binormal.clone(), u: 0 });

    const q = new Quaternion();
    for (let i = 1; i < n; i++) {
      const prevT = tangents[i - 1]!;
      const currT = tangents[i]!;
      if (prevT.dot(currT) < -1 + 1e-12) q.setFromAxisAngle(normal, Math.PI);
      else q.setFromUnitVectors(prevT, currT);
      normal = normal.clone().applyQuaternion(q);
      normal.addScaledVector(currT, -normal.dot(currT)).normalize();
      binormal = new Vector3().crossVectors(currT, normal).normalize();
      frames.push({
        position: positions[i]!,
        tangent: currT,
        normal: normal.clone(),
        binormal: binormal.clone(),
        u: i / (n - 1),
      });
    }

    if (this.closed) {
      const last = frames[n - 1]!;
      const first = frames[0]!;
      const angle = Math.atan2(
        first.tangent.dot(new Vector3().crossVectors(last.normal, first.normal)),
        last.normal.dot(first.normal),
      );
      for (const fr of frames) {
        fr.normal.applyAxisAngle(fr.tangent, angle * fr.u);
        fr.binormal.crossVectors(fr.tangent, fr.normal).normalize();
      }
    }
    return frames;
  }
}
