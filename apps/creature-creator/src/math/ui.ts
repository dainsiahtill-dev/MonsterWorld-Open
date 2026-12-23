import { chapters } from './analysis';
const paths: Record<string, string> = {
  gait: 'M6 7a3 3 0 1 0 0 6a3 3 0 1 0 0-6 M17 2a3 3 0 1 0 0 6a3 3 0 1 0 0-6 M5 17v3m12-8v4',
  bones:
    'M3 17l7-10 9 6M3 15a2 2 0 1 1 0 4a2 2 0 0 1 0-4 M10 5a2 2 0 1 1 0 4a2 2 0 0 1 0-4 M19 11a2 2 0 1 1 0 4a2 2 0 0 1 0-4',
  ik: 'M4 19h16L10 4z M8 19a5 5 0 0 0-2-4m10-2 2 4',
  field: 'M2 8c4-9 10 1 16-3s6 14-1 13S2 26 2 8z M6 10c0-5 4 1 10-1s2 6-1 5-9 5-9-4Z',
  mesh: 'M12 2 3 8v10l9 4 9-4V8z M3 8l9 5 9-5m-9 5v9M12 2v11L3 18m9-5 9 5',
  weights: 'M3 12h15 M12 4v16 M5 5l14 14M5 19 19 5 M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0',
  focus: 'M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5 M8 12a4 4 0 1 0 8 0a4 4 0 1 0-8 0',
  fur: 'M3 20Q4 9 17 2 M8 21Q9 11 21 6M14 21Q15 15 21 12',
  beauty: 'M4 12a8 8 0 1 1 16 0a8 8 0 1 1-16 0 M12 4c5 2-5 14 0 16M15 10h.1',
  play: 'M7 4l12 8-12 8z',
  pause: 'M8 5v14m8-14v14',
  next: 'M5 5l9 7-9 7zM18 5v14',
  prev: 'M19 5l-9 7 9 7zM6 5v14',
  still: 'M3 7h5l2-3h4l2 3h5v13H3z M8 13a4 4 0 1 0 8 0a4 4 0 1 0-8 0',
  record: 'M3 5h18v14H3z M10 9l5 3-5 3z',
  clean: 'M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5',
  back: 'M15 5l-7 7 7 7',
  reset: 'M4 11a8 8 0 1 1 1 6 M4 4v7h7',
  share: 'M9 14l6-6 M6 10l-2 2a5 5 0 0 0 7 7l2-2 M11 7l2-2a5 5 0 0 1 7 7l-2 2',
};
export function glyph(k: string) {
  return (
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="' +
    (k === 'play' ? 'currentColor' : 'none') +
    '" stroke="currentColor" stroke-width="' +
    (k === 'pause' ? 3.8 : 1.65) +
    '" stroke-linecap="round" stroke-linejoin="round"><path d="' +
    paths[k] +
    '"/></svg>'
  );
}
const btn = (k: string, title: string, caption = '') =>
  '<button id="viz-' +
  k +
  '" title="' +
  title +
  '" aria-label="' +
  title +
  '">' +
  glyph(k) +
  (caption ? '<span>' + caption + '</span>' : '') +
  '</button>';
export const el = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById('viz-' + id) as T;
export const select = (id: string) => el<HTMLSelectElement>(id);
export const input = (id: string) => el<HTMLInputElement>(id);
export function createUI(canvas: HTMLCanvasElement) {
  const root = document.getElementById('app')!;
  root.classList.add('math');
  document.title = '生物演算室 · MonsterWorld';
  root.innerHTML = `
 <div class="v-head">
 <a class="v-brand" id="viz-back" title="返回图鉴" href="./">${glyph('back')}<img src="./sprig.svg" alt=""><strong>生物演算室</strong></a>
 <div class="v-picks">
 <select id="viz-actor" aria-label="选择生物"></select>
 <select id="viz-mode" aria-label="选择动作"></select>
 <div id="viz-legs" role="group" aria-label="重建支撑足">${[2, 4, 6, 8].map((i) => '<button data-count="' + i + '">' + i + ' 足</button>').join('')}</div></div>
 <div class="v-actions">${btn('record', '播放 50 秒八足鹿实机演示', '实机演示')}${btn('share', '复制当前演示链接')}${btn('still', '保存实机画面 PNG')}${btn('clean', '隐藏面板 · H')}</div></div>
 <div id="viz-show"><canvas id="viz-backdrop"></canvas><canvas id="viz-hud"></canvas>
 <div id="viz-wait" role="status">正在读取骨骼与表面…</div><div id="viz-tip" role="status" hidden></div>
 <button id="viz-exit" aria-label="显示面板" title="显示面板 · H">${glyph('clean')}</button></div>
 <div class="v-tools">
 <div class="v-controls">
 ${btn('play', '暂停')}${btn('prev', '后退一个时间步')}${btn('next', '前进一个时间步')}
 <output id="viz-clock"></output>
 <input type="range" min="0" max="10000" step="1" value="0" id="viz-time" aria-label="动作进度">
 <select id="viz-rate" aria-label="播放速度">${[0.25, 0.5, 1, 1.5].map((n) => '<option value="' + n + '" ' + (n === 1 ? 'selected' : '') + '>' + n + '×</option>').join('')}</select>
 <div class="v-angle" id="viz-angle"><button data-view="side">侧面</button><button data-view="front">正面</button><button data-view="top">俯视</button>${btn('reset', '还原镜头')}</div>
 </div>
 <div class="v-layers" id="viz-layers" role="group" aria-label="演示图层">
 ${chapters.map(([key, title], i) => '<button data-layer="' + key + '" title="' + (i + 1) + ' · ' + title + '">' + glyph(key) + '<span>' + title + '</span></button>').join('')}
 </div>
 <div id="viz-story" hidden><strong>浏览器造物实验 · 八足鹿</strong><button id="viz-close">结束演示</button></div>
 </div>
 <div id="viz-step" hidden></div>`;
  el('show').insertBefore(canvas, el('hud'));
  return root;
}
