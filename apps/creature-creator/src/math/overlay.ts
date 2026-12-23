import type { Mode } from '../../../../packages/creature-runtime/src/actors';
import type { Exhibit, Studio } from './stage';
import { type Layout, type Layer, colors, clamp } from './analysis';
import { type Ctx, V, arc, pt, path, line, tag, mint, gold, coral, paper } from './drawing';
import { gait, triangle, groom } from './signals';

export function overlay(
  c: Ctx,
  b: Layout,
  world: Studio,
  a: Exhibit,
  layer: Layer,
  mode: Mode,
  t: number,
  yaw: number,
) {
  const { s, projection: v } = a,
    { u, vw, vh } = b;
  c.save();
  c.beginPath();
  c.rect(0, 0, vw, vh);
  c.clip();
  c.lineCap = 'round';
  c.lineJoin = 'round';
  if (layer === 'gait' || layer === 'bones') {
    const g = gait(s, mode, yaw, t);
    const edges = s.links;
    if (layer === 'bones') {
      for (let i = 0; i < edges.length; i += 2) {
        const p = v[edges[i]],
          q = v[edges[i + 1]];
        line(c, p.x, p.y, q.x, q.y, '#062026bc', 4.2 * u);
        line(c, p.x, p.y, q.x, q.y, mint, 1.65 * u);
      }
      for (const k of new Set(edges)) pt(c, v[k], 2.7 * u, gold);
    }
    const inGait = layer === 'gait';
    if (inGait)
      for (const f of s.feet) {
        if (!g.legs.includes(f)) pt(c, v[f.end], 2.65 * u, '#c0dcd0');
      }
    // Align the time labels below all hooves, even while a foot is lifted.
    const rail = clamp(Math.max(0, ...s.feet.map((f) => v[f.end].y)) + 44 * u, 29 * u, vh - 19 * u);
    const center = g.legs.reduce((sum, f) => sum + v[f.end].x, 0) / Math.max(1, g.legs.length);
    const spacing = Math.min(83 * u, vw / (g.legs.length + 2));
    const ordered = g.legs.slice().sort((l, r) => v[l.end].x - v[r.end].x);
    g.legs.forEach((leg, i) => {
      if (!inGait && leg.end === leg.source) return;
      const col = colors[i % 4];
      const coords = leg.chain.map((id) => v[id]);
      const p = v[leg.end];
      const curve = g.paths[i];
      if (inGait && curve.length > 1) {
        const frame = Math.floor(g.clip * (curve.length - 1));
        let last = p;
        for (let j = 1; j <= 12; j++) {
          const q = world.project(curve[(frame - j + curve.length) % (curve.length - 1)].clone());
          c.globalAlpha = (1 - j / 13) * 0.83;
          line(c, last.x, last.y, q.x, q.y, col, 2.3 * u);
          last = q;
        }
        c.globalAlpha = 1;
      }
      path(c, coords, '#041816a8', 4 * u);
      path(c, coords, col, 1.65 * u);
      coords.forEach((q, j) => pt(c, q, (j === coords.length - 1 ? 4.25 : 2.45) * u, col));
      if (inGait && g.shifted) {
        const bank = ordered.indexOf(leg) - (g.legs.length - 1) * 0.5;
        const margin = spacing * (g.legs.length - 1) * 0.5 + 24 * u;
        const x = clamp(center, margin, vw - margin) + bank * spacing,
          y = rail;
        line(c, p.x, p.y + 6 * u, x, y, col + 'bc', 1.2 * u);
        tag(c, s.field ? (leg.offset === 0 ? '0' : '½') : i ? '+' + g.clock.steps[i] : '0', x, y, col, u);
      }
    });
  }
  if (layer === 'ik') {
    const tri = triangle(a, yaw);
    if (tri) {
      const [p, q, r] = [tri.hip, tri.knee, tri.ankle].map((x) => world.project(x.clone()));
      path(c, [p, q, r], mint + '44', 0.7 * u, '#5ffedc30');
      c.setLineDash([4 * u, 4 * u]);
      line(c, p.x, p.y, r.x, r.y, paper, 1.2 * u);
      c.setLineDash([]);
      for (const [x, y, col] of [
        [p, q, mint],
        [q, r, gold],
      ] as const) {
        line(c, x.x, x.y, y.x, y.y, '#0b2728d0', 6 * u);
        line(c, x.x, x.y, y.x, y.y, col, 2.7 * u);
      }
      pt(c, p, 4 * u, mint);
      pt(c, q, 4.5 * u, coral);
      pt(c, r, 5 * u, gold);
      const x = clamp(q.x + (q.x < b.cx ? -85 : 85) * u, 40 * u, vw - 40 * u);
      line(c, q.x, q.y, x, q.y, coral, 1 * u);
      tag(c, tri.degrees.toFixed(1) + '°', x, q.y, coral, u);
    }
  }
  const probe = a.view.probe;
  if ((layer === 'weights' || layer === 'focus') && probe.face >= 0) {
    const h = world.project(probe.position.clone());
    const p = probe.corners.map((q) => world.project(q.clone()));
    path(c, p, gold, 1.5 * u, '#ffb85950');
    arc(c, h.x, h.y, 15 * u, paper, 1.2 * u);
    arc(c, h.x, h.y, 19 * u, mint + '66', 0.8 * u);
    pt(c, h, 2.6 * u, coral);
    for (const sign of [-1, 1]) {
      line(c, h.x + 10 * u * sign, h.y, h.x + 24 * u * sign, h.y, paper, u);
      line(c, h.x, h.y + 10 * u * sign, h.x, h.y + 24 * u * sign, paper, u);
    }
    if (layer === 'weights' && v[probe.active]) {
      const p = v[probe.active];
      pt(c, p, 4 * u, gold);
      tag(c, '#' + probe.active, p.x, p.y - 20 * u, gold, u);
    }
  }
  if (layer === 'fur' && s.fur?.mesh.visible) {
    const sample = groom(s);
    if (sample) {
      const x = V(),
        y = V(),
        z = V();
      const centerZ = world.project(a.bounds.center.clone()).z;
      for (let i = 0; i < sample.data.length; i += 18) {
        const q = sample.data;
        x.fromArray(q, i);
        y.fromArray(q, i + 3);
        z.fromArray(q, i + 6);
        x.lerp(y, 0.5).applyMatrix4(sample.matrix);
        z.applyMatrix4(sample.matrix);
        world.project(x);
        world.project(z);
        if (x.z > centerZ || x.distanceTo(z) < 0.0001) continue;
        line(c, x.x, x.y, z.x, z.y, '#eeffbfab', 1.05 * u);
      }
    }
  }
  c.restore();
}
