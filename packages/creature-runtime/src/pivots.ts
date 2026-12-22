export function computeSpeciesBonePivots(
  header: { vertCount: number; boneCount: number },
  positions: Float32Array,
  boneIndicesU8: Uint8Array,
  boneWeightsU8: Uint8Array,
): Float32Array {
  const nv = header.vertCount;
  const bonePivots = new Float32Array(header.boneCount * 3);
  const boneWeightSums = new Float32Array(header.boneCount);
  for (let v = 0; v < nv; v++) {
    const px = positions[v * 3]!;
    const py = positions[v * 3 + 1]!;
    const pz = positions[v * 3 + 2]!;
    const o4 = v * 4;
    for (let k = 0; k < 4; k++) {
      const w = boneWeightsU8[o4 + k]!;
      if (w === 0) continue;
      const b = boneIndicesU8[o4 + k]!;
      if (b < header.boneCount) {
        bonePivots[b * 3]! += px * w;
        bonePivots[b * 3 + 1]! += py * w;
        bonePivots[b * 3 + 2]! += pz * w;
        boneWeightSums[b]! += w;
      }
    }
  }
  for (let b = 0; b < header.boneCount; b++) {
    const ws = boneWeightSums[b]!;
    if (ws > 0) {
      const inv = 1 / ws;
      bonePivots[b * 3]! *= inv;
      bonePivots[b * 3 + 1]! *= inv;
      bonePivots[b * 3 + 2]! *= inv;
    }
  }
  return bonePivots;
}
