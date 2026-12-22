const HEMISPHERE_DIRS_Y_UP: readonly (readonly [number, number, number])[] = [
  [0, 1, 0],
  [0, -1, 0],
  [0.866, 0.5, 0],
  [-0.866, 0.5, 0],
  [0, 0.5, 0.866],
  [0, 0.5, -0.866],
  [0.707, -0.35, 0.61],
  [-0.707, -0.35, -0.61],
];

const HEMISPHERE_DIRS_Z_UP: readonly (readonly [number, number, number])[] = [
  [0, 0, 1],
  [0, 0, -1],
  [0.866, 0, 0.5],
  [-0.866, 0, 0.5],
  [0, 0.866, 0.5],
  [0, -0.866, 0.5],
  [0.707, 0.61, -0.35],
  [-0.707, -0.61, -0.35],
];

export function computeTsVertexCavityAo(
  positions: ArrayLike<number>,
  normals: ArrayLike<number>,
  indices: ArrayLike<number>,
  isZUp = false,
): Float32Array {
  const nv = Math.floor(positions.length / 3);
  const ao = new Float32Array(nv);
  if (nv <= 0) return ao;

  let minX = Infinity,
    minY = Infinity,
    minZ = Infinity;
  let maxX = -Infinity,
    maxY = -Infinity,
    maxZ = -Infinity;
  for (let v = 0; v < nv; v++) {
    const px = positions[v * 3]!;
    const py = positions[v * 3 + 1]!;
    const pz = positions[v * 3 + 2]!;
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
    if (pz < minZ) minZ = pz;
    if (pz > maxZ) maxZ = pz;
  }

  const cavSum = new Float32Array(nv);
  const cavCnt = new Uint16Array(nv);
  const nIdx = indices.length;
  for (let t = 0; t + 2 < nIdx; t += 3) {
    const i0 = indices[t]!;
    const i1 = indices[t + 1]!;
    const i2 = indices[t + 2]!;
    for (let k = 0; k < 3; k++) {
      const a = k === 0 ? i0 : k === 1 ? i1 : i2;
      const b = k === 0 ? i1 : k === 1 ? i2 : i0;
      if (a >= nv || b >= nv) continue;
      const dx = positions[b * 3]! - positions[a * 3]!;
      const dy = positions[b * 3 + 1]! - positions[a * 3 + 1]!;
      const dz = positions[b * 3 + 2]! - positions[a * 3 + 2]!;
      const invL = 1.0 / Math.max(1e-5, Math.hypot(dx, dy, dz));
      const ex = dx * invL,
        ey = dy * invL,
        ez = dz * invL;
      const dotA = normals[a * 3]! * ex + normals[a * 3 + 1]! * ey + normals[a * 3 + 2]! * ez;
      const dotB = -(normals[b * 3]! * ex + normals[b * 3 + 1]! * ey + normals[b * 3 + 2]! * ez);
      if (dotA > 0) cavSum[a]! += dotA;
      cavCnt[a]!++;
      if (dotB > 0) cavSum[b]! += dotB;
      cavCnt[b]!++;
    }
  }

  const G = 28;
  const G2 = G * G;
  const grid = new Float32Array(G * G * G);
  const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 0.25);
  const pad = 0.08 * span;
  const ox = minX - pad,
    oy = minY - pad,
    oz = minZ - pad;
  const sx = (G - 1) / Math.max(1e-4, maxX + pad - ox);
  const sy = (G - 1) / Math.max(1e-4, maxY + pad - oy);
  const sz = (G - 1) / Math.max(1e-4, maxZ + pad - oz);

  const weightPerVert = Math.min(1.0, 2400.0 / Math.max(nv, 1));
  for (let v = 0; v < nv; v++) {
    const gx = Math.min(G - 2, Math.max(0, (positions[v * 3]! - ox) * sx));
    const gy = Math.min(G - 2, Math.max(0, (positions[v * 3 + 1]! - oy) * sy));
    const gz = Math.min(G - 2, Math.max(0, (positions[v * 3 + 2]! - oz) * sz));
    const ix = gx | 0,
      iy = gy | 0,
      iz = gz | 0;
    const fx = gx - ix,
      fy = gy - iy,
      fz = gz - iz;
    const base = ix + iy * G + iz * G2;
    grid[base]! += (1 - fx) * (1 - fy) * (1 - fz) * weightPerVert;
    grid[base + 1]! += fx * (1 - fy) * (1 - fz) * weightPerVert;
    grid[base + G]! += (1 - fx) * fy * (1 - fz) * weightPerVert;
    grid[base + G2]! += (1 - fx) * (1 - fy) * fz * weightPerVert;
  }

  const dirs = isZUp ? HEMISPHERE_DIRS_Z_UP : HEMISPHERE_DIRS_Y_UP;
  const minUp = isZUp ? minZ : minY;
  const upSpan = Math.max(0.2, (isZUp ? maxZ : maxY) - minUp);

  for (let v = 0; v < nv; v++) {
    const px = positions[v * 3]!;
    const py = positions[v * 3 + 1]!;
    const pz = positions[v * 3 + 2]!;
    const nx = normals[v * 3]!;
    const ny = normals[v * 3 + 1]!;
    const nz = normals[v * 3 + 2]!;
    const gx0 = (px - ox) * sx,
      gy0 = (py - oy) * sy,
      gz0 = (pz - oz) * sz;

    let occ = 0;
    let wTot = 0;
    for (let d = 0; d < dirs.length; d++) {
      const dir = dirs[d]!;
      const nd = nx * dir[0] + ny * dir[1] + nz * dir[2];
      if (nd <= 0.05) continue;
      wTot += nd;
      let rayOcc = 0;
      for (let s = 1; s <= 4; s++) {
        const step = s * 1.15;
        const qx = Math.round(gx0 + dir[0] * step);
        const qy = Math.round(gy0 + dir[1] * step);
        const qz = Math.round(gz0 + dir[2] * step);
        if (qx >= 0 && qx < G && qy >= 0 && qy < G && qz >= 0 && qz < G) {
          rayOcc += grid[qx + qy * G + qz * G2]! / (0.8 + s * 0.55);
        }
      }
      occ += nd * Math.min(1.0, rayOcc * 0.22);
    }

    const volVis = 1.0 - 0.52 * (wTot > 1e-4 ? occ / wTot : 0);
    const meanCav = cavCnt[v]! > 0 ? cavSum[v]! / cavCnt[v]! : 0;
    const creaseVis = 1.0 - Math.min(0.46, Math.max(0, meanCav - 0.06) * 1.35);
    const pUp = isZUp ? pz : py;
    const nUp = isZUp ? nz : ny;
    const h01 = Math.min(1, Math.max(0, (pUp - minUp) / upSpan));
    const groundVis = 1.0 - 0.22 * Math.max(0, -nUp) * (1.0 - Math.min(1, h01 * 1.6));

    ao[v] = Math.max(0.2, Math.min(1.0, volVis * creaseVis * groundVis));
  }
  return ao;
}
