import {
  addOns,
  parts,
  palettes,
  limits,
  counts,
  coats,
  specimens,
  type Design,
  type Slider,
} from './design';
const drawings: Record<string, string> = {
  horns: 'M16 27V16M16 22Q2 18 6 5M16 22Q30 18 26 5M7 15L2 11M25 15L30 11M12 19L11 11M20 19L21 11',
  wings: 'M4 25Q3 9 28 4Q29 13 18 13L24 14Q19 22 12 20L14 23Q10 28 4 25ZM4 25L17 13',
  tuft: 'M16 28V16M16 19Q2 19 3 6Q16 6 16 19ZM16 19Q16 3 29 4Q30 17 16 19Z',
  ears: 'M11 26C4 25 0 7 7 4S16 19 11 26ZM21 26C28 25 32 7 25 4S16 19 21 26Z',
  tail: 'M4 23Q4 11 15 12Q25 12 23 3Q36 19 20 23Q8 23 9 28ZM17 12L21 17L15 17',
  echo_pinna: 'M10 27Q0 12 8 4Q21 6 11 20L14 24ZM22 27Q32 12 24 4Q11 6 21 20L18 24Z',
  branchial_plume: 'M4 28L26 4M10 21Q4 18 11 11M15 16Q11 7 19 4M13 18Q22 22 27 12M8 24Q13 30 20 24',
  pleated_sail: 'M3 24Q8 6 27 3Q23 12 29 25ZM6 24L19 9M11 24L22 14M17 24L23 19',
  imbricate_scutes: 'M3 7Q16 0 29 7L16 16ZM5 13L16 21L27 13M5 19L16 28L27 19',
  lamellar_club: 'M5 26Q14 26 16 16M16 16Q3 10 11 4Q16 9 16 16Q16 3 23 4L16 16Q25 8 29 13Q26 19 16 16',
  forked_fluke: 'M16 27Q21 18 29 19L26 5Q18 7 16 16Q14 7 6 5L3 19Q11 18 16 27Z',
  undo: 'M12 8L4 15L12 22M5 15H20Q28 15 27 24',
  redo: 'M20 8L28 15L20 22M27 15H12Q4 15 5 24',
  reset: 'M6 13A11 11 0 1 1 6 21M5 5V14H14',
  dice: 'M5 6Q5 3 9 3H23Q28 3 28 7V24Q28 28 24 28H9Q5 28 5 24ZM11 10V11M17 15V16M22 21V22M22 10V11M11 21V22',
  rig: 'M5 22L13 9L25 19L22 26M8 22A3 3 0 1 0 2 22A3 3 0 1 0 8 22M16 9A3 3 0 1 0 10 9A3 3 0 1 0 16 9M28 19A3 3 0 1 0 22 19A3 3 0 1 0 28 19',
  play: 'M8 5L26 16L8 27Z',
  stop: 'M10 6V26M22 6V26',
  box: 'M16 3L28 10V23L16 29L4 23V10ZM4 10L16 17L28 10M16 17V29',
  save: 'M16 3V21L9 14M16 21L23 14M5 21V27H27V21',
  paint: 'M16 28A12 12 0 1 1 28 16Q28 22 21 21Q16 20 19 25Q20 28 16 28ZM9 15V16M14 10V11M21 12V13',
  steps: 'M4 18Q2 4 9 4Q17 4 12 18ZM5 22H12Q9 30 5 22ZM20 11Q17 24 29 24Q32 11 25 9Q22 8 20 11ZM22 27H28',
  sound: 'M4 13H10L17 6V26L10 19H4ZM21 11Q26 16 21 21M25 7Q32 16 25 25',
  still: 'M3 10H10L13 6H19L22 10H29V26H3ZM21 18A5 5 0 1 1 11 18A5 5 0 1 1 21 18',
};
export function icon(key: string) {
  return (
    '<svg aria-hidden="true" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="' +
    drawings[key] +
    '"/></svg>'
  );
}
const button = (id: string, label: string, symbol: string, short = false) =>
  '<button id="' +
  id +
  '" title="' +
  label +
  '" aria-label="' +
  label +
  '">' +
  icon(symbol) +
  (short ? '' : '<span>' + label + '</span>') +
  '</button>';
const labels: Record<Slider, string> = {
  length: '体长',
  height: '腿长',
  lift: '抬头',
  stance: '站距',
  balance: '左右腿差',
  size: '器官大小',
  stride: '步幅',
};
function slider(k: Slider, d: Design) {
  return (
    '<label for="' +
    k +
    '">' +
    labels[k] +
    '<output>' +
    d[k].toFixed(2) +
    '</output></label><input type="range" id="' +
    k +
    '" min="' +
    limits[k][0] +
    '" max="' +
    limits[k][1] +
    '" step=".01" value="' +
    d[k] +
    '">'
  );
}
export const bars = (d: Design) => `
<header><div class="brand"><img src="./sprig.svg" alt="">MonsterWorld <b>OPEN</b></div>
 <div class="tools">${button('undo', '撤销', 'undo', true)}${button('redo', '重做', 'redo', true)}${button('reset', '恢复初始', 'reset', true)}</div>
 <div class="actions"><button id="load">导入</button>${button('save', '保存作品', 'save')}</div></header>
<aside>
 <div class="caption">CREATURE STUDIO <i>01</i></div>
 <div class="namebar"><input id="name" maxlength="18" aria-label="生物名字" value="${d.name}">${button('roll', '随机变异', 'dice', true)}</div>
 <nav>${['体型', '器官', '涂装'].map((name, i) => button('tab' + i, name, ['steps', 'box', 'paint'][i])).join('')}</nav>
 <div class="scroll">
 <section>
  <div class="label">动作预览 <small>同一套身体</small></div><select id="studio-mode" aria-label="动作预览"></select>
  <div class="switch grow"><button data-age=".14">幼崽</button><button data-age=".39">亚成</button><button data-age=".72">成体</button><button data-age="1">古兽</button></div>
  <div class="label">足数 <small>步态随足数变化</small></div>
  <div class="switch">${counts.map((n) => '<button data-legs="' + n + '">' + n + '</button>').join('')}</div>
  <div class="sliders">${(['length', 'height', 'lift', 'stance', 'balance', 'stride'] as const).map((k) => slider(k, d)).join('')}</div>
  <div class="label">性状遗传 <small id="generation"></small></div>
  <div class="catalog-tools"><select id="parent" aria-label="另一个亲本">${specimens.map((s, i) => '<option value="' + i + '">' + s.name + '</option>').join('')}</select><button id="cross">生成后代</button></div>
 </section>
 <section hidden><div class="label">器官库 <small>点击装上，再点卸下</small></div>
 <div class="catalog-tools">
  <select id="organ-source" aria-label="图鉴器官"></select>
  <button id="fit">装上</button>
 </div>
 <div id="fitted"></div>
 <div class="label">基础器官</div>
 <div id="part-grid">${parts.map((k) => '<button draggable="true" data-part="' + k + '">' + icon(k) + addOns[k] + '</button>').join('')}</div>
 <div class="sliders">${slider('size', d)}</div></section>
 <section hidden><div class="label">体色</div>
 <div id="palettes">${palettes.map(([name, b, h, c], i) => '<button data-palette="' + i + '"><i style="background:linear-gradient(115deg,' + b + ' 41%,' + h + ' 41% 71%,' + c + ' 71%)"></i>' + name + '</button>').join('')}</div>
 <div class="label">毛流与表面</div>
 <div class="switch"><button id="fleece">柔短绒</button><button id="mesh">看线框</button></div>
  <div class="label">光照与笔触</div>
 <div class="switch"><button id="sun">山谷</button><button id="softbox">棚拍</button></div>
 <div class="switch" id="finishes">${['原色', '水粉', '淡彩', '干刷'].map((t, i) => '<button data-finish="' + i + '">' + t + '</button>').join('')}</div>
 <div class="label">曲面画笔 <input type="color" id="diy-ink" value="#296e66" aria-label="画笔颜色"></div>
 <div class="catalog-tools">
 <select id="diy-tip" aria-label="画笔样式"><option value="ink">柔边</option><option value="claw">爪印</option><option value="blade">切痕</option><option value="lightning">闪电</option><option value="frost">霜裂</option><option value="scorch">灼痕</option><option value="stump">年轮</option></select>
 <button id="draw">绘制</button><button id="erase">清空</button></div>
 <div class="label">花纹</div><div class="switch">${coats.map((a, i) => '<button data-coat="' + i + '">' + a + '</button>').join('')}</div>
 </section>
 </div>
 <div id="specimens"><div class="label">从样本出发</div>${specimens.map((s, i) => '<button data-specimen="' + i + '"><i style="background:' + palettes[s.colour][1] + '"></i>' + s.name + '</button>').join('')}</div>
</aside>
<div id="world-info"><i></i><strong id="info"></strong><span id="state"></span></div>
<div id="tray">${button('rig', '骨架', 'rig')}<button id="speed" title="动作速度">1×</button>
 ${button('run', '停下', 'stop')}${button('photo', '拍照', 'still', true)}${button('sound', '音效', 'sound', true)}</div>
<div class="hint">上下拖动身体调节站高　·　拖动空白处旋转　·　滚轮缩放</div>
<div id="message" role="status"></div>
<dialog><form method="dialog"><button id="close" aria-label="关闭">×</button></form>
 <h2>保存你的生物</h2><p>保留可编辑的身体配方，或导出此刻的模型。</p>
 <div id="savegrid"><button id="json">作品 JSON</button><button id="dna">LifeGenome</button><button id="model">模型 GLB</button><button id="copy">复制造物链接</button></div></dialog>
<input type="file" id="file" accept=".json,.png" hidden>
`;
