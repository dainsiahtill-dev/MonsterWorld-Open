import { BufferAttribute, BufferGeometry, Vector2, Vector3 } from 'three';

export interface SurfaceFace {
  /** Triangle offset in the original index stream, including skipped degenerate faces. */
  sourceTriangle?: number;
  ids: [number, number, number];
  p: [Vector3, Vector3, Vector3];
  normal: Vector3;
  neighbors: [number, number, number];
  axis: number;
  chart: number;
  projection: [Vector2, Vector2, Vector2];
  uv: [Vector2, Vector2, Vector2];
}
interface Chart {
  id: number;
  faces: number[];
  min: Vector2;
  max: Vector2;
  x: number;
  y: number;
}
export interface SurfaceAtlas {
  faces: SurfaceFace[];
  geometry: BufferGeometry;
  charts: number;
  size: number;
  gutter: number;
}

function project(p: Vector3, axis: number): Vector2 {
  switch (axis) {
    case 0:
      return new Vector2(-p.z, p.y);
    case 1:
      return new Vector2(p.z, p.y);
    case 2:
      return new Vector2(p.x, -p.z);
    case 3:
      return new Vector2(p.x, p.z);
    case 4:
      return new Vector2(p.x, p.y);
    default:
      return new Vector2(-p.x, p.y);
  }
}
import { packChartBounds, uvInteriorsOverlap } from './ChartPacking.js';
export { packChartBounds, uvInteriorsOverlap } from './ChartPacking.js';
export function unwrapSixDirections(
  source: BufferGeometry,
  size = 512,
  gutter = 2,
  weldTolerance = 1e-6,
): SurfaceAtlas {
  if (
    !Number.isInteger(size) ||
    size < 4 ||
    !Number.isInteger(gutter) ||
    gutter < 0 ||
    !(weldTolerance > 0)
  )
    throw new RangeError('Invalid atlas options');
  const attr = source.getAttribute('position'),
    norm = source.getAttribute('normal'),
    index = source.index;
  if (!attr || (index?.count ?? attr.count) % 3) throw new RangeError('Expected triangle geometry');
  const welded: Vector3[] = [],
    cells = new Map<string, number[]>(),
    mapping: number[] = [];
  const cell = (x: number, y: number, z: number) => x + ',' + y + ',' + z;
  for (let i = 0; i < attr.count; i++) {
    const p = new Vector3().fromBufferAttribute(attr, i);
    if (![p.x, p.y, p.z].every(Number.isFinite)) throw new RangeError('Invalid position');
    const x = Math.floor(p.x / weldTolerance),
      y = Math.floor(p.y / weldTolerance),
      z = Math.floor(p.z / weldTolerance);
    let id: number | undefined;
    for (let a = -1; a <= 1 && id === undefined; a++)
      for (let b = -1; b <= 1 && id === undefined; b++)
        for (let c = -1; c <= 1 && id === undefined; c++) {
          id = cells
            .get(cell(x + a, y + b, z + c))
            ?.find((j) => welded[j]!.distanceToSquared(p) <= weldTolerance * weldTolerance);
        }
    if (id === undefined) {
      id = welded.push(p) - 1;
      const key = cell(x, y, z);
      const bucket = cells.get(key) ?? [];
      bucket.push(id);
      cells.set(key, bucket);
    }
    mapping.push(id);
  }
  const faces: SurfaceFace[] = [],
    edges = new Map<string, [number, number][]>(),
    normals: number[] = [];
  for (let i = 0; i < (index?.count ?? attr.count); i += 3) {
    const src = [0, 1, 2].map((k) => index?.getX(i + k) ?? i + k);
    const ids = src.map((k) => mapping[k]!) as SurfaceFace['ids'];
    if (ids.some((k) => k === undefined)) throw new RangeError('Invalid vertex index');
    const p = ids.map((k) => welded[k]!) as SurfaceFace['p'];
    const n = new Vector3().subVectors(p[1], p[0]).cross(new Vector3().subVectors(p[2], p[0]));
    if (n.lengthSq() === 0) continue;
    n.normalize();
    const abs = [Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)],
      k = abs.indexOf(Math.max(...abs));
    const axis = 2 * k + (n.getComponent(k) < 0 ? 1 : 0),
      face = faces.length;
    const projection = p.map((v) => project(v, axis)) as SurfaceFace['projection'];
    faces.push({
      sourceTriangle: i / 3,
      ids,
      p,
      normal: n,
      neighbors: [-1, -1, -1],
      axis,
      chart: -1,
      projection,
      uv: [new Vector2(), new Vector2(), new Vector2()],
    });
    for (let j = 0; j < 3; j++) {
      const a = ids[(j + 1) % 3]!,
        b = ids[(j + 2) % 3]!,
        key = Math.min(a, b) + ',' + Math.max(a, b);
      const group = edges.get(key) ?? [];
      group.push([face, j]);
      edges.set(key, group);
      const v = norm ? new Vector3().fromBufferAttribute(norm, src[j]!) : n;
      normals.push(v.x, v.y, v.z);
    }
  }
  for (const group of edges.values())
    if (group.length === 2) {
      const [a, i] = group[0]!,
        [b, j] = group[1]!;
      faces[a]!.neighbors[i] = b;
      faces[b]!.neighbors[j] = a;
    }
  // Broad phase in each chart's projection; the exact SAT test still decides overlap.
  const worldMin = new Vector3(Infinity, Infinity, Infinity),
    worldMax = worldMin.clone().negate();
  for (const p of welded) {
    worldMin.min(p);
    worldMax.max(p);
  }
  const span = worldMax.sub(worldMin);
  const cellWidth =
    Math.max(span.x, span.y, span.z, weldTolerance) / Math.max(1, Math.sqrt(faces.length / 6));
  const boxes = faces.map(
    ({ projection: [a, b, c] }) =>
      [
        Math.floor(Math.min(a.x, b.x, c.x) / cellWidth),
        Math.floor(Math.max(a.x, b.x, c.x) / cellWidth),
        Math.floor(Math.min(a.y, b.y, c.y) / cellWidth),
        Math.floor(Math.max(a.y, b.y, c.y) / cellWidth),
      ] as const,
  );
  const visited = new Uint32Array(faces.length);
  let query = 0;
  const charts: Chart[] = [];
  for (let seed = 0; seed < faces.length; seed++) {
    if (faces[seed]!.chart >= 0) continue;
    const chart: Chart = {
      id: charts.length,
      faces: [],
      min: new Vector2(Infinity, Infinity),
      max: new Vector2(-Infinity, -Infinity),
      x: 0,
      y: 0,
    };
    const bins = new Map<string, number[]>(),
      broad: number[] = [];
    function overlapsChart(id: number, insert: boolean) {
      const [left, right, bottom, top] = boxes[id]!;
      const huge = (right - left + 1) * (top - bottom + 1) > 128;
      query++;
      const hit = (other: number) => {
        if (visited[other] === query) return false;
        visited[other] = query;
        return uvInteriorsOverlap(faces[id]!.projection, faces[other]!.projection);
      };
      if (!insert && (huge ? chart.faces : broad).some(hit)) return true;
      if (huge) {
        if (insert) broad.push(id);
        return false;
      }
      for (let y = bottom; y <= top; y++)
        for (let x = left; x <= right; x++) {
          const key = x + ',' + y,
            bucket = bins.get(key);
          if (insert) {
            if (bucket) bucket.push(id);
            else bins.set(key, [id]);
          } else if (bucket?.some(hit)) return true;
        }
      return false;
    }
    const queue = [seed],
      seen = new Set<number>(queue);
    for (let i = 0; i < queue.length; i++) {
      const id = queue[i]!,
        f = faces[id]!;
      if (f.chart >= 0 || f.axis !== faces[seed]!.axis || overlapsChart(id, false)) continue;
      overlapsChart(id, true);
      chart.faces.push(id);
      f.chart = chart.id;
      for (const uv of f.projection) {
        chart.min.min(uv);
        chart.max.max(uv);
      }
      for (const j of f.neighbors)
        if (j >= 0 && !seen.has(j)) {
          seen.add(j);
          queue.push(j);
        }
    }
    charts.push(chart);
  }
  if (!charts.length) throw new RangeError('No nondegenerate faces');
  const lo = packChartBounds(charts, size, gutter);
  const positions: number[] = [],
    uvs: number[] = [];
  for (const f of faces)
    for (let k = 0; k < 3; k++) {
      const c = charts[f.chart]!,
        v = f.uv[k]!.copy(f.projection[k]!).sub(c.min).multiplyScalar(lo);
      v.set((v.x + c.x) / size, (v.y + c.y) / size);
      uvs.push(v.x, v.y);
      const p = f.p[k]!;
      positions.push(p.x, p.y, p.z);
    }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(Float32Array.from(positions), 3));
  geometry.setAttribute('normal', new BufferAttribute(Float32Array.from(normals), 3));
  geometry.setAttribute('uv', new BufferAttribute(Float32Array.from(uvs), 2));
  return { geometry, faces, charts: charts.length, size, gutter };
}
