import * as T from 'three';
import { colors, clamp, tau } from './analysis';
export type Ctx = CanvasRenderingContext2D;
export type XY = { x: number; y: number };
export const paper = '#f2f5e8',
  mist = '#a4bebc',
  pale = '#6f9295',
  grid = '#8bcec427',
  dark = '#071b20',
  mint = colors[1],
  gold = colors[0],
  coral = colors[2];
export const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
export function text(
  c: Ctx,
  t: string,
  x: number,
  y: number,
  n: number,
  color = paper,
  align: CanvasTextAlign = 'center',
  bold = 500,
  mono = false,
  max?: number,
) {
  c.font =
    bold +
    ' ' +
    n +
    'px ' +
    (mono
      ? 'Consolas, "SFMono-Regular", monospace, "Microsoft Yahei"'
      : '"Microsoft YaHei",system-ui,sans-serif');
  c.fillStyle = color;
  c.textBaseline = 'middle';
  c.textAlign = align;
  if (max) c.fillText(t, x, y, max);
  else c.fillText(t, x, y);
}
export function arc(c: Ctx, x: number, y: number, r: number, col: string, size = 0, start = 0, end = tau) {
  c.beginPath();
  c.arc(x, y, Math.max(0.01, r), start, end);
  if (size) {
    c.strokeStyle = col;
    c.lineWidth = size;
    c.stroke();
  } else {
    c.fillStyle = col;
    c.fill();
  }
}
export function line(c: Ctx, x: number, y: number, u: number, v: number, col: string, l = 1) {
  c.lineWidth = l;
  c.strokeStyle = col;
  c.beginPath();
  c.moveTo(x, y);
  c.lineTo(u, v);
  c.stroke();
}
export function path(c: Ctx, p: XY[], col: string, size: number, fill?: string) {
  c.beginPath();
  p.forEach((v) => c.lineTo(v.x, v.y));
  if (fill) {
    c.closePath();
    c.fillStyle = fill;
    c.fill();
  }
  c.lineWidth = size;
  c.strokeStyle = col;
  c.stroke();
}
export function tag(c: Ctx, t: string, x: number, y: number, col: string, u: number) {
  const w = (t.length * 7.4 + 17) * u;
  c.fillStyle = '#061d23ec';
  c.beginPath();
  c.roundRect(x - w / 2, y - 11 * u, w, 22 * u, 6 * u);
  c.fill();
  text(c, t, x, y, 13 * u, col, 'center', 700, true);
}
export function pt(c: Ctx, p: XY, r: number, col: string) {
  arc(c, p.x, p.y, r * 2.7, col + '1b');
  arc(c, p.x, p.y, r * 1.35, dark);
  arc(c, p.x, p.y, r, col);
}
export function progress(
  c: Ctx,
  x: number,
  y: number,
  w: number,
  value: number,
  col: string,
  thickness = 4,
) {
  c.lineCap = 'round';
  line(c, x, y, x + w, y, grid, thickness);
  line(c, x, y, x + w * clamp(value), y, col, thickness);
}
export function wave(c: Ctx, samples: number[][], phase: number, top: number, bottom: number) {
  const n = samples.length;
  for (let i = 0; i < n; i++) {
    const series = samples[i],
      lo = Math.min(...series),
      hi = Math.max(...series);
    const col = colors[i % colors.length];
    const y = top + ((bottom - top) * (i + 1)) / n;
    const h = ((bottom - top) / n) * 0.73;
    line(c, -116, y, 116, y, grid);
    const p = series.map((v, j) => ({
      x: -116 + (232 * j) / (series.length - 1),
      y: y - (h * (v - lo)) / Math.max(hi - lo, 0.0001),
    }));
    path(c, p, col, 1.7);
    const x = -116 + 232 * phase;
    pt(c, { x, y: p[Math.round(phase * (series.length - 1))].y }, 3, col);
  }
  const x = -116 + 232 * phase;
  line(c, x, top, x, bottom + 2, '#e3fff16b', 0.8);
}
