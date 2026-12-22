import type { BufferGeometry, BufferAttribute, InterleavedBufferAttribute } from 'three';

/** Original, triangle-aligned index interval shared by draw trimming and area integration. */
export function strandRange(geometry: BufferGeometry) {
  const index = geometry.getIndex(),
    rank = geometry.getAttribute('rank');
  if (!index || index.itemSize !== 1 || index.count % 3 || !rank || rank.itemSize !== 1) {
    throw new RangeError('Expected indexed strand triangles and scalar ranks');
  }
  const { start, count } = geometry.drawRange;
  if (
    !Number.isSafeInteger(start) ||
    start < 0 ||
    start % 3 ||
    (count !== Infinity && (!Number.isSafeInteger(count) || count < 0 || count % 3))
  ) {
    throw new RangeError('Strand draw range must contain whole triangles');
  }
  return { index, rank, start: Math.min(start, index.count), end: Math.min(start + count, index.count) };
}

export function strandRank(
  attribute: BufferAttribute | InterleavedBufferAttribute,
  a: number,
  b: number,
  c: number,
): number {
  const value = Math.fround(attribute.getX(a));
  if (
    !Number.isFinite(value) ||
    value < 0 ||
    Math.fround(attribute.getX(b)) !== value ||
    Math.fround(attribute.getX(c)) !== value
  ) {
    throw new RangeError('Each strand triangle needs one finite nonnegative rank');
  }
  return value;
}
