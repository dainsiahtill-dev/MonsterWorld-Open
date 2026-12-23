import type { Mode } from '../../../../packages/creature-runtime/src/actors';
import type { Exhibit } from './stage';
import {
  type Ctx,
  arc,
  pt,
  text,
  path,
  line,
  wave,
  progress,
  grid,
  mint,
  mist,
  pale,
  paper,
  dark,
  gold,
  coral,
} from './drawing';
import { type Layout, type Layer, colors, clamp, chapters, tau, layerIndex } from './analysis';
import { gait, triangle, lengths, groom } from './signals';

function dial(c: Ctx, phase: number, steps: number[], period: number, label: string) {
  const divisions = period > 1 ? Math.min(80, Math.round(period)) : 32;
  arc(c, 0, 0, 104, '#14393c54');
  arc(c, 0, 0, 115, grid, 1);
  const at = (i: number, r: number) => ({ x: r * Math.sin(tau * i), y: -r * Math.cos(tau * i) });
  for (let i = 0; i < divisions; i++) {
    const long = i % (divisions % 4 ? 5 : 4) === 0;
    const p = at(i / divisions, long ? 92 : 98),
      q = at(i / divisions, 106);
    line(c, p.x, p.y, q.x, q.y, long ? '#8aada8' : '#436365', long ? 1.5 : 1);
  }
  const known = new Set<number>();
  for (const [index, step] of steps.entries()) {
    if (known.has(step)) continue;
    known.add(step);
    const col = colors[index % 4],
      t = phase + step / period;
    const p = at(t, 83),
      q = at(t, 112);
    arc(c, 0, 0, 83, col + '36', 1.5);
    arc(c, 0, 0, 83, col, 3, t * tau - Math.PI * 0.83, t * tau - Math.PI * 0.5);
    line(c, p.x, p.y, q.x, q.y, col, 1.3);
    pt(c, p, 5, col);
  }
  text(c, label, 0, -9, label.length > 4 ? 30 : 42, paper, 'center', 650, true);
  text(c, period === 1 ? '周期进度' : '每周期采样点', 0, 25, 12, mist);
}
function diagram(c: Ctx, a: Exhibit, l: Layer, m: Mode, t: number, yaw: number) {
  const { s, view } = a;
  const n = s.joints.length;
  if (l === 'gait') {
    const g = gait(s, m, yaw, t),
      { clock } = g;
    if (g.shifted) {
      const period = clock.period;
      dial(
        c,
        g.phase,
        clock.steps,
        period,
        s.field ? Math.round(g.phase * 100) + '%' : String(+period.toFixed(1)),
      );
      if (s.field)
        return [
          '交替支撑',
          'φ  =  (t + δ) mod 1',
          '每条腿都有自己的抬脚时间。',
          '亮点对应模型标出的足链。',
        ];
      const stride = clock.steps[1];
      const num = clock.steps.length;
      const simple = stride * num === period;
      return [
        '步态相位',
        simple ? period + '  ÷  ' + num + '  =  ' + stride : 'Δφ  =  1 / ' + num,
        '以同侧原有的腿为起点，',
        '新增腿依次错开 ' + stride + ' 个采样点。',
      ];
    }
    if (g.paths.length) {
      wave(
        c,
        g.paths.map((q) => q.map((p) => p.y)),
        g.clip,
        -92,
        92,
      );
      return [
        '足端轨迹',
        'Y(t)  ·  ' + g.paths.length + ' 条曲线',
        '每条线记录一只脚的高度。',
        '亮点跟随这一刻的足端。',
      ];
    }
    dial(c, g.clip, [0], 1, Math.round(g.clip * 100) + '%');
    return ['运动周期', 't / T', '这只生物没有成对支撑足。', '切换动作，观察躯干的运动。'];
  }
  if (l === 'bones') {
    const count = s.links.length / 2;
    const pts = s.joints;
    const edges = s.links;
    const nodes = Array.from(new Set(edges as number[])).map((i) => pts[i]);
    const x0 = Math.min(...nodes.map((p) => p.z)),
      x1 = Math.max(...nodes.map((p) => p.z));
    const y0 = Math.min(...nodes.map((p) => p.y)),
      y1 = Math.max(...nodes.map((p) => p.y));
    const u = Math.min(229 / Math.max(0.01, x1 - x0), 185 / Math.max(0.01, y1 - y0));
    const dots = pts.map((v) => ({ x: u * ((x1 + x0) / 2 - v.z), y: u * ((y1 + y0) / 2 - v.y) }));
    for (let k = 0; k < count * 2; k += 2) path(c, [dots[edges[k]], dots[edges[k + 1]]], mint, 1.5);
    for (const i of new Set(edges as number[])) pt(c, dots[i], 2.55, i >= s.baseBones ? coral : gold);
    return [
      '骨链重建',
      s.baseBones === n ? n + ' 根骨骼' : s.baseBones + '  +  ' + (n - s.baseBones) + '  =  ' + n,
      '侧视骨架与模型同步。',
      n > s.baseBones ? '珊瑚色关节来自新增的足链。' : '每个关节都在传递运动。',
    ];
  }
  if (l === 'ik') {
    const tri = triangle(a, yaw);
    if (!tri) {
      text(c, '∅', 0, 0, 66, mist);
      return ['关节测量', '无两段支撑链', '选择有支撑足的生物，', '或切换到自由塑形样本。'];
    }
    const r = 176 / (tri.l + tri.r);
    const p = { x: -30, y: -tri.l * r },
      q = { x: 40, y: 0 },
      z = { x: -30, y: tri.r * r };
    const theta = (tri.degrees * Math.PI) / 180;
    p.x = q.x - tri.l * r * Math.cos(theta / 2);
    z.x = q.x - tri.r * r * Math.cos(theta / 2);
    p.y = -tri.l * r * Math.sin(theta / 2);
    z.y = tri.r * r * Math.sin(theta / 2);
    c.setLineDash([3, 5]);
    path(c, [p, z], mist, 1.3);
    c.setLineDash([]);
    arc(c, q.x, q.y, 28, coral, 1.6, Math.PI - theta / 2, Math.PI + theta / 2);
    path(c, [p, q], mint, 2.7);
    path(c, [q, z], gold, 2.7);
    pt(c, p, 5, mint);
    pt(c, z, 5, gold);
    pt(c, q, 5, coral);
    text(c, 'a', p.x + 20, p.y - 5, 16, mint);
    text(c, 'b', z.x + 20, z.y + 4, 16, gold);
    text(c, 'd', Math.min(p.x - 17, z.x - 17, q.x - 48), 0, 16, mist);
    text(c, tri.degrees.toFixed(1) + '°', q.x + 14, 0, 17, coral, 'left', 600, true);
    return [
      s.field ? '逆向运动学' : '关节角反解',
      'cos θ = (a² + b² − d²) / 2ab',
      s.field ? '指定脚的位置，反求膝盖。' : '读取当前姿态的三个关节。',
      s.field ? '调整站高，观察三角形的夹角。' : '用两段骨长和跨距反求夹角。',
    ];
  }
  if (l === 'field' && view.slice) {
    const el = view.slice.canvas;
    const h = (254 * el.height) / el.width;
    for (let i = -4; i <= 4; i++) {
      line(c, -126, i * 22, 126, i * 22, grid);
      line(c, i * 28, -94, i * 28, 94, grid);
    }
    c.drawImage(el, -127, -h * 0.5, 254, h);
    text(c, 'x = ' + view.slice.x.toFixed(2), 0, 106, 15, mint, 'center', 500, true);
    return ['隐式场剖面', 'F(x, y, z) = 0', '浅色轮廓是零等值线。', '剖面与网格使用同一个距离场。'];
  }
  if (l === 'mesh') {
    const geo = s.mesh.geometry;
    const num = geo.index!.count / 3;
    const patch = view.probe.patch;
    if (patch) {
      const v = patch.sample(s),
        ix = patch.triangles;
      for (let i = 0; i < ix.length; i += 3)
        path(c, [v[ix[i]], v[ix[i + 1]], v[ix[i + 2]], v[ix[i]]], '#78dbc79e', 0.85);
      path(c, v.slice(0, 3), gold, 1.3, gold + '37');
      for (const p of v) pt(c, p, 1.6, gold);
    }
    text(c, '局部拓扑展开', 0, 110, 12, mist);
    return [
      '三角网格',
      num.toLocaleString('en') + ' 个三角面',
      '点击模型，放大附近三圈网格。',
      '线框随骨骼一起运动。',
    ];
  }
  if (l === 'weights') {
    const p = view.probe;
    const grad = c.createLinearGradient(-116, 0, 116, 0);
    ['#183b50', '#3bddc4', '#f6e378', '#ff682e'].forEach((s, i) => grad.addColorStop(i / 3, s));
    c.fillStyle = grad;
    c.fillRect(-116, -99, 232, 6);
    text(c, '0%', -116, -77, 12, mist, 'left');
    text(c, '100%', 116, -77, 12, mist, 'right');
    p.weights.slice(0, 4).forEach(({ id, w }, i) => {
      const y = -45 + i * 41;
      const col = id === p.active ? gold : mint;
      text(c, '#' + id, -116, y, 14, col, 'left', 600, true);
      progress(c, -67, y, 119, w, col, 6);
      text(c, (100 * w).toFixed(1) + '%', 115, y, 14, paper, 'right', 550, true);
    });
    return ['蒙皮权重', 'Σ wᵢ = 1', '点击皮肤，查看命中点的权重。', '暖色表示所选骨骼影响更强。'];
  }
  if (l === 'focus') {
    const p = view.probe;
    const x = [
      { x: 0, y: -99 },
      { x: -104, y: 77 },
      { x: 104, y: 77 },
    ];
    path(c, x, mint, 1.5, '#60efcf0d');
    const h = x.reduce((v, q, i) => ({ x: v.x + q.x * p.bary[i], y: v.y + q.y * p.bary[i] }), {
      x: 0,
      y: 0,
    });
    x.forEach((q, i) => {
      path(c, [q, h], colors[i], 1.4);
      pt(c, q, 4, colors[i]);
      text(c, p.bary[i].toFixed(2), q.x, q.y + (i ? 20 : -17), 14, colors[i], 'center', 600, true);
    });
    pt(c, h, 5, paper);
    return ['曲面追踪', 'P = uA + vB + wC', '点击任意一片皮肤。', '镜头跟随命中三角面上的点。'];
  }
  if (l === 'fur') {
    const values = lengths(groom(s));
    if (values.length) {
      const max = Math.max(...values),
        bins = new Uint32Array(24);
      for (const v of values) bins[Math.min(23, Math.floor((v / (max + 1e-8)) * 24))]++;
      const cap = Math.max(...bins);
      bins.forEach((n, i) => {
        const x = -114 + 10 * i;
        line(c, x, 70, x, 70 - (157 * n) / cap, i < 12 ? mint : gold, 5);
      });
      text(c, '短   ←   毛束长度分布   →   长', 0, 101, 13, mist);
      return [
        '顺势毛流',
        s.fur!.count.toLocaleString('en') + ' 束毛发',
        '线段采自毛束的根和尖。',
        '开关绒毛，比较皮肤轮廓。',
      ];
    }
    // Illustration of the local two-lattice nearest site construction in detail.ts.
    for (let j = -4; j <= 4; j++)
      for (let i = -3; i <= 3; i++) {
        const x = i * 29 + (j % 2) * 14.5,
          y = j * 25;
        if (Math.hypot(x, y) > 109) continue;
        const k = clamp(1 - Math.hypot(x + 24 * Math.sin(t * 2), y + 22) / 122);
        path(
          c,
          Array.from({ length: 6 }, (_, m) => ({
            x: x + 15.4 * Math.sin((m * tau) / 6),
            y: y + 15.4 * Math.cos((m * tau) / 6),
          })),
          gold + '6e',
          0.9,
          'rgba(255,202,99,' + k * 0.78 + ')',
        );
      }
    return ['组织微表面', '复眼分面示意', '这个样本没有开启绒毛。', '可选 N052 观察复眼的细小分面。'];
  }
  return ['', '', '', ''];
}

export function panel(
  c: Ctx,
  b: Layout,
  a: Exhibit,
  l: Layer,
  m: Mode,
  t: number,
  yaw: number,
  film = false,
) {
  if (!b.aside) return;
  c.save();
  const { u, tall, dx, dy, vw, vh } = b;
  const i = layerIndex(l);
  const [, , title, eng] = chapters[i];
  const h = tall ? b.aside : b.h;
  const scale = tall ? Math.min(u * 0.69, h / 272) : Math.min(u, h / 544);
  if (tall) line(c, 20 * u, vh, b.w - 20 * u, vh, grid);
  else line(c, vw, dy - scale * 240, vw, dy + scale * 240, grid);
  c.save();
  c.translate(tall ? b.w * 0.255 : dx, tall ? dy : dy - 12 * scale);
  c.scale(scale, scale);
  c.lineCap = 'round';
  let [heading, formula, first, second] = diagram(c, a, l, m, t, yaw);
  if (film && l === 'mesh') {
    first = '展开刚才选中点附近的网格。';
    second = '金色面片和邻面一起运动。';
  }
  if (film && l === 'weights') {
    first = '每个顶点最多混合四根骨骼。';
    second = '数值来自准星选中的皮肤。';
  }
  c.restore();
  const size = tall ? Math.min(u, b.aside / 177) : scale;
  const x = tall ? b.w * 0.505 : dx - 141 * size;
  const width = tall ? b.w * 0.45 : 282 * size;
  const yy = tall ? dy - 68 * size : dy - 219 * size;
  text(c, '0' + (i + 1) + '   /   ' + eng, x, yy, 13 * size, mint, 'left', 600, true, width);
  text(
    c,
    l === 'ik' || l === 'gait' || l === 'fur' ? heading : title,
    x,
    yy + 36 * size,
    (tall ? 23 : 31) * size,
    paper,
    'left',
    730,
    false,
    width,
  );
  const y = tall ? dy + 3 * size : dy + 150 * size;
  text(c, formula, x, y, (tall ? 17 : 21) * size, gold, 'left', 650, true, width);
  text(c, first, x, y + 33 * size, 15 * size, mist, 'left', 500, false, width);
  text(c, second, x, y + 57 * size, 15 * size, mist, 'left', 500, false, width);
  c.restore();
}
