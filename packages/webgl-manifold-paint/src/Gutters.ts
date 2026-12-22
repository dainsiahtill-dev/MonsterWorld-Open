import type { SurfaceAtlas } from './Atlas.js';
/** A reusable nearest-interior map for the atlas gutters. Coordinates use lower-left UV origin. */
export function atlasGutters(atlas: SurfaceAtlas, size = atlas.size) {
  const nearest = new Int32Array(size * size).fill(-1);
  let front: number[] = [];
  for (const {
    uv: [a, b, c],
  } of atlas.faces) {
    const det = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
    for (
      let y = Math.max(0, Math.floor(size * Math.min(a.y, b.y, c.y)));
      y < Math.min(size, Math.ceil(size * Math.max(a.y, b.y, c.y)));
      y++
    )
      for (
        let x = Math.max(0, Math.floor(size * Math.min(a.x, b.x, c.x)));
        x < Math.min(size, Math.ceil(size * Math.max(a.x, b.x, c.x)));
        x++
      ) {
        const u = (x + 0.5) / size - c.x,
          v = (y + 0.5) / size - c.y,
          wa = ((b.y - c.y) * u + (c.x - b.x) * v) / det,
          wb = ((c.y - a.y) * u + (a.x - c.x) * v) / det;
        const id = y * size + x;
        if (wa >= 0 && wb >= 0 && wa + wb <= 1 && nearest[id] === -1) {
          nearest[id] = id;
          front.push(id);
        }
      }
  }
  const outside: number[] = [];
  for (let step = 0; step < Math.ceil((atlas.gutter * size) / atlas.size); step++) {
    const next: number[] = [];
    for (const src of front) {
      const x = src % size,
        y = Math.floor(src / size);
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) {
          const xx = x + i,
            yy = y + j,
            id = yy * size + xx;
          if (xx < 0 || yy < 0 || xx >= size || yy >= size || nearest[id] !== -1) continue;
          nearest[id] = nearest[src]!;
          next.push(id);
          outside.push(id);
        }
    }
    front = next;
  }
  return (rgba: Uint8Array) => {
    if (rgba.length !== size * size * 4) throw new RangeError('Invalid RGBA image length');
    for (const dst of outside) {
      const src = nearest[dst]! * 4;
      for (let k = 0; k < 4; k++) rgba[dst * 4 + k] = rgba[src + k]!;
    }
    return rgba;
  };
}
