import { kernel } from './kernel-bytes.js';

export type Triple = readonly [number, number, number];
export interface Grid {
  size: Triple;
  min: Triple;
  max: Triple;
}
export interface Mesh {
  positions: Float32Array;
  indices: Uint32Array;
}
export interface Metaball {
  center: Triple;
  radius: number;
  strength?: number;
}
interface Native {
  memory: WebAssembly.Memory;
  __heap_base: WebAssembly.Global;
  sample_balls: (...args: number[]) => void;
  count_triangles: (...args: number[]) => number;
  polygonize: (...args: number[]) => void;
}

function dimensions(grid: Grid) {
  if (grid.size.length !== 3 || grid.min.length !== 3 || grid.max.length !== 3)
    throw new RangeError('Expected a 3D grid');
  const count = grid.size.reduce((n, s) => n * s, 1);
  if (!grid.size.every((s) => Number.isInteger(s) && s >= 2) || count > 0x1fffffff)
    throw new RangeError('Invalid wasm32 grid dimensions');
  // Six tetrahedra can emit up to twelve triangles per cell. Bound the native u32 counter before sampling.
  const cells = grid.size.reduce((n, s) => n * (s - 1), 1);
  if (cells > Math.floor(0xffffffff / 12)) throw new RangeError('Grid exceeds wasm32 triangle counter');
  const origin = grid.min.map(Math.fround) as [number, number, number];
  const step = grid.max.map((v, i) => Math.fround((Math.fround(v) - origin[i]!) / (grid.size[i]! - 1))) as [
    number,
    number,
    number,
  ];
  if (!origin.every(Number.isFinite) || !step.every((v) => Number.isFinite(v) && v > 0))
    throw new RangeError('Invalid grid bounds');
  return { count, origin, step };
}

let compiled: Promise<WebAssembly.Module> | undefined;
export class ImplicitMesher {
  private constructor(private readonly native: Native) {}
  static async create(module?: WebAssembly.Module) {
    const instance = await WebAssembly.instantiate(
      module ?? (await (compiled ??= WebAssembly.compile(kernel))),
    );
    return new ImplicitMesher(instance.exports as unknown as Native);
  }
  private reserve(end: number) {
    if (!Number.isSafeInteger(end) || end > 0x7fffffff) throw new RangeError('Mesh workspace exceeds 2 GiB');
    const mem = this.native.memory;
    if (end > mem.buffer.byteLength) mem.grow(Math.ceil((end - mem.buffer.byteLength) / 65536));
    return mem.buffer;
  }
  meshSamples(grid: Grid, values: Float32Array, iso = 0): Mesh {
    const { count } = dimensions(grid);
    if (values.length !== count || !values.every(Number.isFinite))
      throw new RangeError('Expected a finite field sample at each grid node');
    const start = Number(this.native.__heap_base.value);
    new Float32Array(this.reserve(start + 4 * count), start, count).set(values);
    return this.extract(grid, iso);
  }
  meshSdf(grid: Grid, sdf: (x: number, y: number, z: number) => number, iso = 0): Mesh {
    const { count, origin, step } = dimensions(grid);
    const values = new Float32Array(count);
    let i = 0;
    for (let z = 0; z < grid.size[2]; z++)
      for (let y = 0; y < grid.size[1]; y++)
        for (let x = 0; x < grid.size[0]; x++)
          values[i++] = sdf(origin[0] + x * step[0], origin[1] + y * step[1], origin[2] + z * step[2]);
    return this.meshSamples(grid, values, iso);
  }
  meshMetaballs(grid: Grid, balls: readonly Metaball[], threshold = 0.2): Mesh {
    const { count, origin, step } = dimensions(grid);
    if (!Number.isFinite(Math.fround(threshold))) throw new RangeError('Invalid threshold');
    const start = Number(this.native.__heap_base.value),
      offset = start + 4 * count;
    const packed = new Float32Array(this.reserve(offset + 20 * balls.length), offset, 5 * balls.length);
    for (const [i, b] of balls.entries()) {
      const v = [...b.center, b.radius, b.strength ?? 1].map(Math.fround);
      if (v.length !== 5 || !v.every(Number.isFinite) || !(v[3]! > 0))
        throw new RangeError('Invalid metaball');
      packed.set(v, 5 * i);
    }
    this.native.sample_balls(start, ...grid.size, ...origin, ...step, offset, balls.length, threshold);
    return this.extract(grid, 0);
  }
  private extract(grid: Grid, iso: number): Mesh {
    iso = Math.fround(iso);
    if (!Number.isFinite(iso)) throw new RangeError('Invalid isovalue');
    const { count, origin, step } = dimensions(grid),
      start = Number(this.native.__heap_base.value);
    const triangles = this.native.count_triangles(start, ...grid.size, iso) >>> 0;
    if (!triangles) return { positions: new Float32Array(), indices: new Uint32Array() };
    const capacity = 3 * triangles,
      slots = 2 ** Math.ceil(Math.log2(capacity * 2));
    const keys = start + 4 * count,
      ids = keys + 4 * slots,
      pos = ids + 4 * slots,
      idx = pos + 12 * capacity,
      counts = idx + 4 * capacity;
    const buffer = this.reserve(counts + 8);
    new Uint32Array(buffer, keys, slots).fill(0);
    this.native.polygonize(
      start,
      ...grid.size,
      iso,
      ...origin,
      ...step,
      keys,
      ids,
      slots - 1,
      pos,
      idx,
      counts,
    );
    const sizes = new Uint32Array(buffer, counts, 2);
    return {
      positions: new Float32Array(buffer, pos, 3 * sizes[0]!).slice(),
      indices: new Uint32Array(buffer, idx, 3 * sizes[1]!).slice(),
    };
  }
}
