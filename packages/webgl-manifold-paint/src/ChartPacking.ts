import { Vector2 } from 'three';

/** Strict interior overlap test; touching edges can share a chart. */
export function uvInteriorsOverlap(a: Vector2[], b: Vector2[]) {
  for (const tri of [a, b])
    for (let i = 0; i < 3; i++) {
      const p = tri[i]!,
        q = tri[(i + 1) % 3]!,
        x = p.y - q.y,
        y = q.x - p.x;
      const a0 = a[0]!.x * x + a[0]!.y * y,
        a1 = a[1]!.x * x + a[1]!.y * y,
        a2 = a[2]!.x * x + a[2]!.y * y;
      const b0 = b[0]!.x * x + b[0]!.y * y,
        b1 = b[1]!.x * x + b[1]!.y * y,
        b2 = b[2]!.x * x + b[2]!.y * y;
      const eps =
        Number.EPSILON *
        32 *
        Math.max(
          Number.MIN_VALUE,
          Math.abs(a0),
          Math.abs(a1),
          Math.abs(a2),
          Math.abs(b0),
          Math.abs(b1),
          Math.abs(b2),
        );
      if (
        Math.min(Math.max(a0, a1, a2), Math.max(b0, b1, b2)) -
          Math.max(Math.min(a0, a1, a2), Math.min(b0, b1, b2)) <=
        eps
      )
        return false;
    }
  return true;
}

/** Introsort with a bounded quicksort depth and an in-place heap fallback. */
function sortCharts<T>(items: T[], less: (a: T, b: T) => boolean) {
  const swap = (i: number, j: number) => {
    const v = items[i]!;
    items[i] = items[j]!;
    items[j] = v;
  };
  function heap(lo: number, hi: number) {
    const n = hi - lo;
    const sift = (root: number, count: number) => {
      for (let child = 2 * root + 1; child < count; child = 2 * root + 1) {
        if (child + 1 < count && less(items[lo + child]!, items[lo + child + 1]!)) child++;
        if (!less(items[lo + root]!, items[lo + child]!)) break;
        swap(lo + root, lo + child);
        root = child;
      }
    };
    for (let i = (n >> 1) - 1; i >= 0; i--) sift(i, n);
    for (let i = n - 1; i > 0; i--) {
      swap(lo, lo + i);
      sift(0, i);
    }
  }
  function order(lo: number, hi: number, depth: number) {
    if (hi - lo <= 16) {
      for (let i = lo + 1; i < hi; i++) {
        const v = items[i]!;
        let j = i;
        while (j > lo && less(v, items[j - 1]!)) {
          items[j] = items[j - 1]!;
          j--;
        }
        items[j] = v;
      }
      return;
    }
    if (depth === 0) {
      heap(lo, hi);
      return;
    }
    const pivot = items[(lo + hi) >> 1]!;
    let l = lo,
      r = hi - 1;
    while (l <= r) {
      while (less(items[l]!, pivot)) l++;
      while (less(pivot, items[r]!)) r--;
      if (l <= r) swap(l++, r--);
    }
    if (lo < r + 1) order(lo, r + 1, depth - 1);
    if (l < hi) order(l, hi, depth - 1);
  }
  order(0, items.length, 2 * Math.floor(Math.log2(Math.max(2, items.length))));
}
/** Packs chart rectangles with a common scale. Writes the lower left pixel origin to x/y. */
export function packChartBounds(
  charts: { id: number; min: Vector2; max: Vector2; x: number; y: number }[],
  size: number,
  gutter: number,
) {
  const ordered = charts.slice();
  const height = (c: (typeof charts)[number]) => c.max.y - c.min.y;
  sortCharts(ordered, (a, b) => height(a) > height(b) || (height(a) === height(b) && a.id < b.id));
  // Heights decrease monotonically. The tree finds the first existing shelf with enough
  // width, so a later small chart can occupy a gap left by a wider chart.
  if (
    !ordered.length ||
    !Number.isSafeInteger(size) ||
    size < 1 ||
    !Number.isSafeInteger(gutter) ||
    gutter < 0
  )
    throw new RangeError('Invalid chart packing options');
  const capacity = 2 ** Math.ceil(Math.log2(ordered.length));
  const free = new Int32Array(2 * capacity),
    heights = new Int32Array(ordered.length),
    widths = new Int32Array(ordered.length);
  const pack = (scale: number) => {
    free.fill(0);
    const rows: number[][] = [];
    let shelfCount = 0,
      top = 0;
    for (const [index, c] of ordered.entries()) {
      const w = Math.max(1, Math.ceil((c.max.x - c.min.x) * scale)) + 2 * gutter;
      const h = Math.max(1, Math.ceil((c.max.y - c.min.y) * scale)) + 2 * gutter;
      if (w > size || h > size) return false;
      let node = 1;
      if (free[node]! < w) {
        if (top + h > 2 * size) return false;
        node = capacity + shelfCount;
        rows[shelfCount++] = [];
        top += h;
        free[node] = size;
      } else {
        while (node < capacity) {
          node *= 2;
          if (free[node]! < w) node++;
        }
      }
      const shelf = node - capacity,
        remaining = free[node]!;
      c.x = (shelf % 2 ? remaining - w : size - remaining) + gutter;
      heights[index] = h;
      widths[index] = w;
      rows[shelf]!.push(index);
      free[node] = remaining - w;
      while (node > 1) {
        node = Math.floor(node / 2);
        free[node] = Math.max(free[2 * node]!, free[2 * node + 1]!);
      }
    }
    // Upper shelves are right-to-left and top-aligned. Compress each pair against its actual horizontal height profiles.
    let base = 0;
    for (let ri = 0; ri < rows.length; ri += 2) {
      const lower = rows[ri]!,
        upper = rows[ri + 1] ?? [];
      let h = Math.max(heights[lower[0]!]!, upper.length ? heights[upper[0]!]! : 0),
        i = 0,
        j = upper.length - 1;
      while (i < lower.length && j >= 0) {
        const a = lower[i]!,
          b = upper[j]!,
          ax = ordered[a]!.x - gutter,
          bx = ordered[b]!.x - gutter;
        const ae = ax + widths[a]!,
          be = bx + widths[b]!;
        if (ax < be && bx < ae) h = Math.max(h, heights[a]! + heights[b]!);
        if (ae <= be) i++;
        if (be <= ae) j--;
      }
      if (base + h > size) return false;
      for (const k of lower) ordered[k]!.y = base + gutter;
      for (const k of upper) ordered[k]!.y = base + h - heights[k]! + gutter;
      base += h;
    }
    return true;
  };
  if (!pack(0)) throw new RangeError('Increase atlas size or reduce gutter');
  let lo = 0,
    hi =
      size /
      ordered.reduce(
        (extent, c) => Math.max(extent, c.max.x - c.min.x, c.max.y - c.min.y),
        Number.EPSILON,
      );
  for (let n = 0; n < 32; n++) {
    const mid = (lo + hi) / 2;
    if (pack(mid)) lo = mid;
    else hi = mid;
  }
  pack(lo);
  return lo;
}
