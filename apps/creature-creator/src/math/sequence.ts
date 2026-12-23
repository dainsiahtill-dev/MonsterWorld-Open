import { cue, ease, type Layout } from './analysis';
import { type Ctx, text, line, mint, gold, paper, mist } from './drawing';

const titles = [
  [0, '八条腿，走路会打结吗？', '给一只鹿多装四条腿'],
  [3, '不用 Unity、Cocos 或 UE', '这只鹿跑在浏览器里'],
  [6, '它原本只有四条腿', 'Three.js   /   WebGL 2   /   TypeScript'],
  [9, '先找到原来的骨链', '每对腿都有自己的关节'],
  [12, '多加一对', '重建腿根，连上新骨链'],
  [14, '再加一对', '四足变八足，骨骼也跟着增加'],
  [16, '三条腿，怎么错开迈？', '同侧的三条腿，共用一段原始动作'],
  [19.5, '走一轮，分成 24 格', '72 个采样点，覆盖 3 个步态周期'],
  [23, '让新腿错开节拍', '第一对错开 8 格，第二对错开 16 格'],
  [25.8, '多出来的四条腿', '不用再手画一套走路动画'],
  [28, '这个关节弯了多少度？', '用余弦定理，从三条边反推夹角'],
  [32.5, '一根骨头能带动多少皮肤？', '暖色区域受这根骨头影响更大'],
  [36, '让皮肤跟上每一次迈步', 'GPU 双四元数蒙皮   /   DQS'],
  [39, '回到原速，看中间的两对腿', '八足岔枝领鹿  ·  实机运行'],
  [43, '现在，它能走起来了', '一套步态，三种采样相位'],
  [46, '反过来呢？', '给一只蜘蛛，只留四条腿'],
  [48, '下一只，怎么改？', '在评论里留一个造物难题'],
] as const;

export function storyType(c: Ctx, b: Layout, q: ReturnType<typeof cue>, count: number) {
  const { w, tall, u, vw, vh } = b;
  const index = titles.reduce((i, [when], j) => (q.t >= when ? j : i), 0);
  const [start, caption, extra] = titles[index];
  const lift = 1 - ease((q.t - start) / 0.3);
  const width = tall ? w : vw,
    solo = q.layer === 'beauty';
  const lead = Math.min(width * 0.059, solo ? 40 * u : 31 * u, vh * (solo ? 0.072 : 0.051));
  const x = width * 0.5;
  const y = (solo ? vh * 0.139 : vh * 0.085) + lift * 4 * u;
  c.save();
  if (q.detail) {
    const shade = c.createLinearGradient(0, 0, 0, vh * 0.32);
    shade.addColorStop(0, '#03151a');
    shade.addColorStop(0.48, '#03151ae6');
    shade.addColorStop(1, '#03151a00');
    c.globalAlpha = q.detail;
    c.fillStyle = shade;
    c.fillRect(0, 0, width, vh * 0.32);
    c.globalAlpha = 1;
  }
  c.shadowColor = '#001117';
  c.shadowBlur = 6 * u;
  text(c, caption, x, y, lead, '#fff4d7', 'center', 760, false, width * 0.91);
  c.globalAlpha = 0.84 + 0.16 * (1 - lift);
  text(
    c,
    extra,
    x,
    y + lead * 1.21,
    Math.min(lead * 0.59, 18 * u),
    mint,
    'center',
    580,
    false,
    width * 0.91,
  );
  c.restore();
  if (solo) {
    const py = vh * (tall ? 0.858 : 0.918);
    const tag =
      q.t < 3
        ? '01   /   生物演算室'
        : q.t < 9
          ? '原生骨架   /   C001'
          : q.t < 46
            ? '08 足    ·    ' + count + ' 骨'
            : '04 足    ·    玉瓷甲蛛';
    text(c, tag, x, py, 14 * u, paper, 'center', 630, false, width * 0.89);
    line(c, x - 110 * u, py, x - 80 * u, py, gold, 1.5 * u);
    line(c, x + 80 * u, py, x + 110 * u, py, gold, 1.5 * u);
  }
  if (!tall || solo)
    text(c, 'MONSTERWORLD   /   01', width * 0.5, vh - 20 * u, 10 * u, mist, 'center', 500, true);
  line(c, 0, b.h - 1.4 * u, (b.w * q.t) / 50, b.h - 1.4 * u, gold, u * 2.8);
}
