// UTF-8. Discrete Differential Geometry & Meyer Mixed-Voronoi Cotangent Laplacian Operators.
// 100% Clean-Room implementation over indexed triangle meshes (`SparseCSR` stiffness + lumped mass).

import { Vector3 } from 'three';
import { weldPositions } from './MeshProcessing.ts';
import { fromRows, type SparseCSR } from './SparseCSR.ts';

export interface CotangentMeshOperators {
  readonly vertexCount: number;
  readonly meanEdgeLength: number;
  readonly weldedPositions: Float32Array;
  readonly weldedIndices: Uint32Array;
  readonly originalToWelded: Int32Array;
  readonly massDiag: Float64Array;
  readonly laplacian: SparseCSR;
  readonly clampedNegativeCotEdges: number;
  readonly faceAreas: Float64Array;
  /** Three barycentric basis gradients (xyz each) per face. */
  readonly basisGradients: Float64Array;
  readonly components: Int32Array;
  readonly componentCount: number;
  readonly componentMeanEdgeLengths?: Float64Array;
}

export function weldRestPositions(
  positions: Float32Array,
  tolerance = 1e-5,
): { weldedPositions: Float32Array; originalToWelded: Int32Array } {
  if (!positions.length || positions.length % 3 || !positions.every(Number.isFinite) || !(tolerance > 0)) {
    throw new RangeError('Invalid rest positions');
  }
  const res = weldPositions(positions, undefined, tolerance);
  return {
    weldedPositions: res.positions,
    originalToWelded: new Int32Array(res.originalToWelded),
  };
}

export function addSymmetricCotEdge(
  edges: Map<number, number>,
  n: number,
  a: number,
  b: number,
  weight: number,
): void {
  const key = Math.min(a, b) * n + Math.max(a, b);
  edges.set(key, (edges.get(key) ?? 0) + weight);
}

export function assembleClippedLaplacianEdges(
  n: number,
  edges: ReadonlyMap<number, number>,
): { matrix: SparseCSR; clamped: number } {
  const rows = Array.from({ length: n }, () => new Map<number, number>());
  let clamped = 0;
  for (const [key, raw] of edges) {
    const a = Math.floor(key / n);
    const b = key % n;
    if (raw < 0) clamped++;
    const w = Math.max(0, raw);
    if (!w) continue;
    rows[a]!.set(b, -w);
    rows[b]!.set(a, -w);
    rows[a]!.set(a, (rows[a]!.get(a) ?? 0) + w);
    rows[b]!.set(b, (rows[b]!.get(b) ?? 0) + w);
  }
  return { matrix: fromRows(rows), clamped };
}

export function connectedComponents(k: SparseCSR): { components: Int32Array; componentCount: number } {
  const components = new Int32Array(k.n).fill(-1);
  let componentCount = 0;
  for (let i = 0; i < k.n; i++) {
    if (components[i] !== -1) continue;
    const stack = [i];
    components[i] = componentCount;
    while (stack.length) {
      const v = stack.pop()!;
      for (let j = k.rowPtr[v]!; j < k.rowPtr[v + 1]!; j++) {
        const neighbor = k.colIdx[j]!;
        if (k.values[j] !== 0 && components[neighbor] === -1) {
          components[neighbor] = componentCount;
          stack.push(neighbor);
        }
      }
    }
    componentCount++;
  }
  return { components, componentCount };
}

function weldedTopology(positions: Float32Array, indices: Uint32Array | Uint16Array) {
  const { weldedPositions, originalToWelded } = weldRestPositions(positions);
  if (!indices.length || indices.length % 3 || indices.some((i) => i >= originalToWelded.length)) {
    throw new RangeError('Invalid triangle indices');
  }
  const weldedIndices = Uint32Array.from(indices, (i) => originalToWelded[i]!);
  const vertexCount = weldedPositions.length / 3;
  return { vertexCount, weldedPositions, weldedIndices, originalToWelded };
}

function faceDifferentials(
  { weldedPositions, weldedIndices }: ReturnType<typeof weldedTopology>,
  visit?: (ids: Uint32Array, side: Vector3[], twiceArea: number) => void,
) {
  const faceAreas = new Float64Array(weldedIndices.length / 3);
  const basisGradients = new Float64Array(weldedIndices.length * 3);
  const points = [new Vector3(), new Vector3(), new Vector3()];
  const side = [new Vector3(), new Vector3(), new Vector3()];
  const cross = new Vector3();
  const grad = new Vector3();

  for (let base = 0; base < weldedIndices.length; base += 3) {
    const ids = weldedIndices.subarray(base, base + 3);
    for (let j = 0; j < 3; j++) points[j]!.fromArray(weldedPositions, 3 * ids[j]!);
    // side[j] is the oriented edge opposite vertex j.
    for (let j = 0; j < 3; j++) side[j]!.subVectors(points[(j + 2) % 3]!, points[(j + 1) % 3]!);
    cross.crossVectors(side[1]!, side[2]!);
    const twiceArea = cross.length();
    if (twiceArea === 0) continue;
    faceAreas[base / 3] = twiceArea / 2;
    for (let j = 0; j < 3; j++) {
      grad
        .crossVectors(cross, side[j]!)
        .multiplyScalar(1 / (twiceArea * twiceArea))
        .toArray(basisGradients, 3 * (base + j));
    }
    visit?.(ids, side, twiceArea);
  }
  return { faceAreas, basisGradients };
}

export function buildSurfaceDifferentials(positions: Float32Array, indices: Uint32Array | Uint16Array) {
  const topology = weldedTopology(positions, indices);
  return { ...topology, ...faceDifferentials(topology) };
}

export function buildCotangentOperators(
  positions: Float32Array,
  indices: Uint32Array | Uint16Array,
): CotangentMeshOperators {
  const topology = weldedTopology(positions, indices);
  const { vertexCount, weldedPositions, weldedIndices, originalToWelded } = topology;
  const massDiag = new Float64Array(vertexCount);
  const edges = new Map<number, number>();
  const { faceAreas, basisGradients } = faceDifferentials(topology, (ids, side, twiceArea) => {
    const area = twiceArea / 2;
    const cot = side.map((_, j) => -side[(j + 1) % 3]!.dot(side[(j + 2) % 3]!) / twiceArea);
    const obtuse = cot.findIndex((c) => c < 0);
    for (let j = 0; j < 3; j++) {
      const b = (j + 1) % 3;
      const c = (j + 2) % 3;
      const mixedArea =
        obtuse < 0
          ? (side[b]!.lengthSq() * cot[b]! + side[c]!.lengthSq() * cot[c]!) / 8
          : area * (j === obtuse ? 0.5 : 0.25);
      massDiag[ids[j]!] = massDiag[ids[j]!]! + mixedArea;
      addSymmetricCotEdge(edges, vertexCount, ids[b]!, ids[c]!, cot[j]! / 2);
    }
  });
  if (massDiag.some((a) => !(a > 0))) {
    throw new RangeError('Mesh contains a vertex without incident surface area');
  }
  const { matrix: laplacian, clamped } = assembleClippedLaplacianEdges(vertexCount, edges);
  const graph = connectedComponents(laplacian);
  const lengths = new Float64Array(graph.componentCount);
  const counts = new Uint32Array(graph.componentCount);
  let lengthSum = 0;
  const aPoint = new Vector3();
  const bPoint = new Vector3();
  for (const key of edges.keys()) {
    const a = Math.floor(key / vertexCount);
    const b = key % vertexCount;
    const length = aPoint.fromArray(weldedPositions, 3 * a).distanceTo(bPoint.fromArray(weldedPositions, 3 * b));
    const c = graph.components[a]!;
    lengths[c] = lengths[c]! + length;
    counts[c] = counts[c]! + 1;
    lengthSum += length;
  }
  return {
    vertexCount,
    meanEdgeLength: lengthSum / edges.size,
    weldedPositions,
    weldedIndices,
    originalToWelded,
    massDiag,
    faceAreas,
    basisGradients,
    laplacian,
    clampedNegativeCotEdges: clamped,
    ...graph,
    componentMeanEdgeLengths: lengths.map((length, c) => length / counts[c]!),
  };
}

export function broadcastField(mesh: CotangentMeshOperators, field: ArrayLike<number>): Float32Array {
  if (field.length !== mesh.vertexCount) throw new RangeError('Welded field size mismatch');
  return Float32Array.from(mesh.originalToWelded, (i) => field[i]!);
}
