import * as T from 'three';
import { ContactError } from '../../../packages/creature-runtime/src/clearance';
import type { Structure } from '../../../packages/creature-runtime/src/structure';
import { type Catalog, type Packet, type Mode } from '../../../packages/creature-runtime/src/actors';
import { type RosterModel, packet } from '../../../packages/creature-runtime/src/model';
import { type Creation, readCreation } from '../../../packages/creature-runtime/src/document';
import { CreatureHistory } from '../../../packages/creature-runtime/src/history';
import { type Mark } from '../../../packages/creature-runtime/src/brush';
import { untouched, type Edit } from '../../../packages/creature-runtime/src/sockets';
import { neutral } from '../../../packages/creature-runtime/src/structure';
import {
  MAX_FREE_MOUNT_SCALE,
  MAX_MORPH_GAIN,
  MIN_FREE_MOUNT_SCALE,
  MIN_MORPH_GAIN,
  syncMirrorPartner,
  type FreeMountSpec,
} from '../../../packages/creature-runtime/src/free-mount';
import { PartPlacementController } from './part-placement';
import {
  availableAllSocketGroups,
  buildCatalog286,
} from '../../../packages/creature-runtime/src/part-catalog';
import {
  defaultFurStyle,
  defaultSkinLayers,
  isDefaultFurStyle,
  isDefaultSkinLayers,
  MATERIAL_PRESETS,
  type CoatPatternId,
  type DetailPatternId,
  type FurStyleSpec,
  type MaterialFinishPreset,
  type PaintRegionMask,
} from '../../../packages/creature-runtime/src/skinpaint-layers';

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const select = (id: string) => get<HTMLSelectElement>(id);
const input = (id: string) => get<HTMLInputElement>(id);
const active = (id: string, v: boolean) => get(id).setAttribute('aria-pressed', String(v));
const SHELF_CATS: [string, string][] = [
  ['*', '全部'],
  ['K', '角冠'],
  ['S', '附肢'],
  ['W', '翼鳍'],
  ['T', '尾部'],
  ['G', '腺体'],
  ['M', '口鼻'],
  ['V', '眼睛'],
  ['A', '甲壳'],
  ['D', '首领'],
  ['H', '头部'],
];
export const panel = `
 <section class="organs" hidden>
  <div class="label">躯干原型与换头 <small>36 躯干 · 19 头部子件随迁</small></div>
  <label for="bodyOverride">躯干原型 (B01–B36)</label>
  <select id="bodyOverride" aria-label="躯干原型"></select>
  <label for="headOverride">头部替换 (H01–H19 · 自动迁移眼口角耳)</label>
  <select id="headOverride" aria-label="头部替换"></select>
  <div id="headScaleRow" hidden>
   <label for="headScale">头部大小 <output id="headScaleOut">1.00×</output></label>
   <input type="range" id="headScale" min="0.65" max="1.6" step="0.02" value="1">
  </div>
  <div class="label">自由体表拖放 <small id="shelfCount">286 全库 · 点击或拖到体表</small></div>
  <div class="shelfTools">
   <input id="shelfSearch" type="search" placeholder="搜索零件名或编号" autocomplete="off">
   <button id="shelfAsym" aria-pressed="false" title="开启后可单侧非对称安装">镜像</button>
  </div>
  <div id="shelfCats">${SHELF_CATS.map(([k, n]) => '<button data-cat="' + k + '">' + n + '</button>').join('')}</div>
  <div id="partShelf"></div>
  <div id="freeMountInspector" hidden>
   <div class="label"><span id="fmTitle">已选自由零件</span> <small id="fmBadge"></small></div>
   <label for="fmMorph">形态形变 (gain) <output id="fmMorphOut">0.20</output></label>
   <input type="range" id="fmMorph" min="${MIN_MORPH_GAIN}" max="${MAX_MORPH_GAIN}" step="0.02" value="0.2">
   <label for="fmScale">整体缩放 <output id="fmScaleOut">1.00</output></label>
   <input type="range" id="fmScale" min="${MIN_FREE_MOUNT_SCALE}" max="${MAX_FREE_MOUNT_SCALE}" step="0.02" value="1">
   <div class="row"><button id="fmDelete">删除此件</button><button id="fmClear">清空自由件</button></div>
   <p>拖动青球旋转、橙锥形变、绿块缩放；按住 Alt 拖件复制整棵子树，拖到空白处删除。</p>
  </div>
  <div id="freeMountList"></div>
  <div class="label">独立零件 <small>按类型和数量匹配</small></div>
  <div id="mounts"></div>
  <label for="donor">替换来源</label><select id="donor"></select>
  <label for="extent">末端大小 <output id="size">1.00</output></label><input type="range" id="extent" step=".01">
  <div class="row"><button id="hide">卸下</button><button id="restore">恢复原件</button></div>
  <div id="fitNote" role="status"></div>
  <a id="transfer" class="transfer">带到自由塑形</a>
  <div class="label">固定结构</div><div id="fixed"></div><p>在「骨架」里拖动脊柱或足点，身体与已装器官一起调整。</p>
 </section>
 <section class="motion" hidden>
  <div class="row"><button id="bones">骨架</button><button id="wire">线框</button></div>
  <label for="progress">动作进度 <output id="timing"></output></label><input type="range" id="progress" min="0" max="999" step="1" value="0">
  <div class="label">原生轨道</div><div id="track"></div>
  <div class="label">按体型重定向</div><div id="moves"></div>
 </section>
 <section class="paint" hidden>
  <div class="row"><button id="valley">山谷</button><button id="studio">棚拍</button></div>
  <select id="finish" aria-label="笔触方式"><option value="0">原色</option><option value="1">水粉</option><option value="2">淡彩</option><option value="3">干刷</option></select>
  <div class="row"><button id="fur">短绒毛</button><button id="clear">恢复体色</button></div>
  <label for="colour">叠色 <input id="colour" type="color" value="#ffae4e"></label>
  <input aria-label="叠色强度" type="range" id="mix" min="0" max=".9" value="0" step=".01"><label for="gain">原生纹理强度</label><input type="range" id="gain" min="0" max="1" value="1" step=".01">
  <div id="skinLayerBox">
   <div class="label">多层 SkinPaint <small>底色 · 纹样 · 细节 · PBR</small></div>
   <div class="presetRow" id="matPresets">${Object.entries(MATERIAL_PRESETS)
     .map(([k, v]) => `<button data-matpreset="${k}" aria-pressed="${k === 'natural'}">${v.label}</button>`)
     .join('')}</div>
   <label for="spRegion">涂装区域遮罩</label>
   <select id="spRegion"><option value="all">全身</option><option value="torso">躯干</option><option value="dorsal">脊背</option><option value="limbs">四肢</option><option value="head">头部</option></select>
   <label for="spBaseCol">底层色 <input id="spBaseCol" type="color" value="#d99a5b"></label>
   <input aria-label="底层强度" type="range" id="spBaseStr" min="0" max="1" step="0.02" value="0">
   <label for="spCoatPat">花纹层 <input id="spCoatCol" type="color" value="#2d3f4d"></label>
   <select id="spCoatPat"><option value="none">无花纹</option><option value="spots">斑点</option><option value="stripes">条纹</option><option value="rings">环纹</option><option value="dorsal">脊背条带</option><option value="turing">图灵斑纹</option></select>
   <label for="spCoatStr">花纹强度 <output id="spCoatStrOut">0.00</output></label>
   <input type="range" id="spCoatStr" min="0" max="1" step="0.01" value="0">
   <label for="spCoatScale">花纹密度 <output id="spCoatScaleOut">1.20</output></label>
   <input type="range" id="spCoatScale" min="0.4" max="3.5" step="0.05" value="1.2">
   <label for="spDetPat">细节层 <input id="spDetCol" type="color" value="#fff2cf"></label>
   <select id="spDetPat"><option value="none">无细节</option><option value="freckles">雀斑</option><option value="veins">脉络</option><option value="scales">鳞片</option><option value="belly_fade">浅色腹晕</option></select>
   <label for="spDetStr">细节强度 <output id="spDetStrOut">0.00</output></label>
   <input type="range" id="spDetStr" min="0" max="1" step="0.01" value="0">
  </div>
  <div id="furStyleBox">
   <div class="label">毛发梳流与样式 <small>长度 · 密度 · 聚束 · LOD</small></div>
   <select id="furStyleSel" aria-label="毛发样式"><option value="auto">默认自然</option><option value="short">短绒贴皮</option><option value="plush">蓬松长绒</option><option value="mane">鬃毛厚丛</option><option value="tufted">簇状野毛</option><option value="feather">羽状宽丝</option></select>
   <label for="furLen">毛长 <output id="furLenOut">1.00×</output></label>
   <input type="range" id="furLen" min="0.45" max="2.2" step="0.05" value="1">
   <label for="furDens">密度 <output id="furDensOut">1.00×</output></label>
   <input type="range" id="furDens" min="0.35" max="1.6" step="0.05" value="1">
   <label for="furClump">聚束感 <output id="furClumpOut">0.00</output></label>
   <input type="range" id="furClump" min="0" max="1" step="0.05" value="0">
   <label for="furComb">梳流倾角 <output id="furCombOut">0.00</output></label>
   <input type="range" id="furComb" min="-1" max="1" step="0.05" value="0">
   <label for="furLod">性能 LOD <output id="furLodOut">100%</output></label>
   <input type="range" id="furLod" min="0.35" max="1" step="0.05" value="1">
  </div>
  <div class="label">曲面画笔 <input id="ink" type="color" aria-label="笔触颜色" value="#55ffde"></div>
  <select id="stamp" aria-label="笔触类型"><option value="ink">柔边画笔</option><option value="claw">爪印</option><option value="blade">切痕</option><option value="lightning">闪电</option><option value="frost">霜裂</option><option value="scorch">灼痕</option><option value="stump">年轮</option></select>
  <label for="radius">笔触大小</label><input type="range" id="radius" min=".01" max=".16" step=".005" value=".065">
  <button id="brush">开始绘制</button>
  <div class="row"><button id="undoInk">撤销一笔</button><button id="clearInk">清空笔迹</button></div>
  <p>绘制时姿态暂停。按住 Shift 拖动可旋转观察。关闭画笔后继续播放。</p>
 </section>`;
export function atelier(
  canvas: HTMLCanvasElement,
  catalog: Catalog,
  camera: T.Camera,
  note: (s: string) => void,
  pause: (yes: boolean) => void,
) {
  let actor: RosterModel,
    code = '',
    serial = 0,
    pointer = -1,
    painting = false,
    last = [0, 0];
  let d: Creation,
    packets = new Map<string, Packet>();
  const history = new CreatureHistory<Creation>(60);
  let onHistorySync: (() => void) | undefined;
  let shelfCat = '*';
  let shelfAsymmetric = false;
  const e = () => d.edits[code] ?? untouched();
  const ensureDonor = async (sourceId: string) => {
    if (actor && sourceId === actor.source.header.id) return actor.source;
    if (!packets.has(sourceId)) packets.set(sourceId, await packet(sourceId));
    return packets.get(sourceId)!;
  };
  const syncFreeMountUI = () => {
    const mounts = d?.freeMounts ?? [];
    const selUid = placement.selectedUid;
    const chosen = selUid ? mounts.find((m) => m.uid === selUid) : undefined;
    get('freeMountInspector').hidden = !chosen;
    if (chosen) {
      get('fmTitle').textContent = catalog.parts[chosen.partCode]?.name ?? chosen.partCode;
      get('fmBadge').textContent = chosen.centered
        ? '中线吸附'
        : chosen.mirrorUid
          ? '左右镜像'
          : '单侧非对称';
      input('fmMorph').value = String(chosen.morphGain);
      get('fmMorphOut').textContent = chosen.morphGain.toFixed(2);
      input('fmScale').value = String(chosen.scale);
      get('fmScaleOut').textContent = chosen.scale.toFixed(2) + '×';
    }
    const listEl = get('freeMountList');
    listEl.replaceChildren();
    const seenPairs = new Set<string>();
    for (const m of mounts) {
      if (seenPairs.has(m.uid)) continue;
      if (m.mirrorUid) seenPairs.add(m.mirrorUid);
      const b = document.createElement('button');
      b.textContent =
        (catalog.parts[m.partCode]?.name ?? m.partCode) +
        (m.centered ? ' · 中' : m.mirrorUid ? ' ×2' : ' · 单');
      b.setAttribute('aria-pressed', String(m.uid === selUid || m.mirrorUid === selUid));
      b.onclick = () => placement.select(m.uid);
      listEl.append(b);
    }
  };
  const applyFreeMounts = (nextMounts: FreeMountSpec[], commitLabel?: string) => {
    if (!actor || !d) return;
    d.freeMounts = nextMounts;
    if (nextMounts.length) d.schema = 'monsterworld.atlas/v2';
    actor.apply(d.edits, packets, d.strokes.flat(), nextMounts);
    if (commitLabel) {
      history.push(d, commitLabel);
      onHistorySync?.();
    }
    syncFreeMountUI();
  };
  const placement = new PartPlacementController(
    canvas,
    camera as T.PerspectiveCamera,
    catalog,
    ensureDonor,
    () => packets,
    () => d?.freeMounts ?? [],
    applyFreeMounts,
    () => syncFreeMountUI(),
    note,
  );

  // Build complete 286-part master catalog (36 bodies, 19 heads, 36 limbs, 195 surface organs including 23 baked A/D)
  const catalog286 = buildCatalog286(catalog);
  const bodySelect = select('bodyOverride');
  bodySelect.replaceChildren(
    new Option('保持原躯干', ''),
    ...catalog286
      .filter((p) => p.rule === 'body-archetype')
      .map((p) => new Option(`${p.code} ${p.name} · ${p.donorName}`, `${p.donorId}/${p.code}`)),
  );
  const headSelect = select('headOverride');
  headSelect.replaceChildren(
    new Option('保持原头部', ''),
    ...catalog286
      .filter((p) => p.rule === 'head-socket')
      .map((p) => new Option(`${p.code} ${p.name} · ${p.donorName}`, `${p.donorId}/${p.code}`)),
  );

  const syncArchetypeUI = () => {
    const bo = d?.structure?.bodyOverride;
    const ho = d?.structure?.headOverride;
    bodySelect.value = bo ? `${bo.sourceId}/${bo.partCode}` : '';
    headSelect.value = ho ? `${ho.sourceId}/${ho.partCode}` : '';
    get('headScaleRow').hidden = !ho;
    if (ho) {
      input('headScale').value = String(ho.scale);
      get('headScaleOut').textContent = ho.scale.toFixed(2) + '×';
    }
  };

  bodySelect.onchange = async () => {
    if (!actor || !d) return;
    const nextShape = structuredClone(d.structure ?? neutral());
    const val = bodySelect.value;
    if (!val) {
      delete nextShape.bodyOverride;
    } else {
      const [sourceId, partCode] = val.split('/');
      if (!sourceId || !partCode) return;
      await ensureDonor(sourceId);
      nextShape.bodyOverride = { sourceId, partCode };
    }
    try {
      actor.reshape(nextShape, d.edits, packets, d.strokes.flat(), d.freeMounts ?? []);
      d.structure = actor.structure;
      d.schema = 'monsterworld.atlas/v2';
      history.push(d, val ? '切换躯干原型' : '恢复原躯干');
      onHistorySync?.();
      syncArchetypeUI();
      renderList();
    } catch (err) {
      note(err instanceof Error ? err.message : '切换躯干失败');
      syncArchetypeUI();
    }
  };

  const applyHeadOverride = async (commitLabel: string) => {
    if (!actor || !d) return;
    const nextShape = structuredClone(d.structure ?? neutral());
    const val = headSelect.value;
    if (!val) {
      delete nextShape.headOverride;
    } else {
      const [sourceId, partCode] = val.split('/');
      if (!sourceId || !partCode) return;
      await ensureDonor(sourceId);
      nextShape.headOverride = {
        sourceId,
        partCode,
        scale: input('headScale').valueAsNumber || 1,
        morphGain: 0.25,
      };
    }
    try {
      actor.reshape(nextShape, d.edits, packets, d.strokes.flat(), d.freeMounts ?? []);
      d.structure = actor.structure;
      d.schema = 'monsterworld.atlas/v2';
      history.push(d, commitLabel);
      onHistorySync?.();
      syncArchetypeUI();
      renderList();
    } catch (err) {
      note(err instanceof Error ? err.message : '换头失败');
      syncArchetypeUI();
    }
  };
  headSelect.onchange = () => void applyHeadOverride(headSelect.value ? '更换头部(子件已迁)' : '恢复原头部');
  input('headScale').oninput = () => (get('headScaleOut').textContent = input('headScale').valueAsNumber.toFixed(2) + '×');
  input('headScale').onchange = () => void applyHeadOverride('调整替换头部大小');

  // All surface-draggable organs (195 surface organs + 19 heads; limbs L01-L36 live in dedicated Limb Editor)
  const shelfEntries = catalog286
    .filter((item) => item.rule === 'surface-organ' || item.rule === 'head-socket')
    .map((item) => ({
      partCode: item.code,
      sourceId: item.donorId,
      name: item.name,
      species: item.donorName,
    }));
  const renderShelf = () => {
    const q = input('shelfSearch').value.trim().toLowerCase();
    const box = get('partShelf');
    box.replaceChildren();
    const shown = shelfEntries.filter(
      (item) =>
        (shelfCat === '*' || item.partCode[0] === shelfCat) &&
        (!q || (item.partCode + ' ' + item.name + ' ' + item.species).toLowerCase().includes(q)),
    );
    get('shelfCount').textContent = `${shown.length} 件 · 点击或拖到体表`;
    for (const item of shown) {
      const chip = document.createElement('button');
      chip.className = 'partChip';
      chip.dataset.part = item.partCode;
      chip.dataset.source = item.sourceId;
      chip.innerHTML = `<small>${item.partCode}</small><span>${item.name}</span>`;
      chip.title = `点击快速安装，或按住拖到生物表面精确选点 · 来源：${item.species}`;
      chip.onpointerdown = (ev) => {
        if (ev.button !== 0) return;
        ev.preventDefault();
        void placement.beginCatalogDrag(item.sourceId, item.partCode, ev, shelfAsymmetric);
      };
      box.append(chip);
    }
    for (const b of document.querySelectorAll<HTMLButtonElement>('#shelfCats button')) {
      b.setAttribute('aria-pressed', String(b.dataset.cat === shelfCat));
    }
  };
  for (const b of document.querySelectorAll<HTMLButtonElement>('#shelfCats button')) {
    b.onclick = () => {
      shelfCat = b.dataset.cat ?? '*';
      renderShelf();
    };
  }
  input('shelfSearch').oninput = renderShelf;
  get('shelfAsym').onclick = () => {
    shelfAsymmetric = !shelfAsymmetric;
    active('shelfAsym', shelfAsymmetric);
    get('shelfAsym').textContent = shelfAsymmetric ? '单侧' : '镜像';
  };
  input('fmMorph').oninput = () => {
    const uid = placement.selectedUid;
    if (!uid || !d?.freeMounts) return;
    const next = d.freeMounts.map((m) => structuredClone(m));
    const item = next.find((m) => m.uid === uid);
    if (!item) return;
    item.morphGain = input('fmMorph').valueAsNumber;
    const partner = item.mirrorUid ? next.find((m) => m.uid === item.mirrorUid) : undefined;
    if (partner) partner.morphGain = item.morphGain;
    applyFreeMounts(next);
  };
  input('fmMorph').onchange = () => {
    if (d?.freeMounts) {
      history.push(d, '调整零件形变');
      onHistorySync?.();
    }
  };
  input('fmScale').oninput = () => {
    const uid = placement.selectedUid;
    if (!uid || !d?.freeMounts) return;
    const next = d.freeMounts.map((m) => structuredClone(m));
    const item = next.find((m) => m.uid === uid);
    if (!item) return;
    item.scale = input('fmScale').valueAsNumber;
    const partner = item.mirrorUid ? next.find((m) => m.uid === item.mirrorUid) : undefined;
    if (partner) syncMirrorPartner(item, partner);
    applyFreeMounts(next);
  };
  input('fmScale').onchange = () => {
    if (d?.freeMounts) {
      history.push(d, '调整零件缩放');
      onHistorySync?.();
    }
  };
  get('fmDelete').onclick = () => placement.deleteSelected();
  get('fmClear').onclick = () => {
    placement.select(undefined);
    applyFreeMounts([], '清空自由装配零件');
  };
  renderShelf();
  const matches = (key: string) => catalog.actors.find((a) => a.id === d.id)!.sockets[key];
  get('valley').onclick = () => {
    if (actor) {
      d.studioLight = false;
      tint();
    }
  };
  get('studio').onclick = () => {
    if (actor) {
      d.studioLight = true;
      tint();
    }
  };
  select('finish').onchange = () => {
    if (actor) {
      d.finish = +select('finish').value;
      tint();
    }
  };
  function tint() {
    active('valley', !d.studioLight);
    active('studio', d.studioLight);
    actor.coat.light.value = d.studioLight ? 0 : 1;
    actor.coat.finish.value = d.finish;
    select('finish').value = String(d.finish);
    const c = new T.Color(d.color);
    actor.coat.tint.set(c.r, c.g, c.b, d.mix);
    actor.coat.intensity.value = d.gain;
  }
  function paintUI() {
    get<HTMLButtonElement>('undoInk').disabled = get<HTMLButtonElement>('clearInk').disabled =
      !d.strokes.length;
    active('fur', d.fur);
    const sl = d.skinLayers ?? defaultSkinLayers();
    select('spRegion').value = sl.regionMask;
    input('spBaseCol').value = sl.baseColor;
    input('spBaseStr').value = String(sl.baseStrength);
    select('spCoatPat').value = sl.coatPattern;
    input('spCoatCol').value = sl.coatColor;
    input('spCoatStr').value = String(sl.coatStrength);
    get('spCoatStrOut').textContent = sl.coatStrength.toFixed(2);
    input('spCoatScale').value = String(sl.coatScale);
    get('spCoatScaleOut').textContent = sl.coatScale.toFixed(2);
    select('spDetPat').value = sl.detailPattern;
    input('spDetCol').value = sl.detailColor;
    input('spDetStr').value = String(sl.detailStrength);
    get('spDetStrOut').textContent = sl.detailStrength.toFixed(2);
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-matpreset]')) {
      b.setAttribute('aria-pressed', String(b.dataset.matpreset === sl.materialPreset));
    }
    const fs = d.furStyle ?? defaultFurStyle();
    select('furStyleSel').value = fs.style;
    input('furLen').value = String(fs.lengthScale);
    get('furLenOut').textContent = fs.lengthScale.toFixed(2) + '×';
    input('furDens').value = String(fs.densityScale);
    get('furDensOut').textContent = fs.densityScale.toFixed(2) + '×';
    input('furClump').value = String(fs.clumping);
    get('furClumpOut').textContent = fs.clumping.toFixed(2);
    input('furComb').value = String(fs.combBias);
    get('furCombOut').textContent = fs.combBias.toFixed(2);
    input('furLod').value = String(fs.lodScale);
    get('furLodOut').textContent = Math.round(fs.lodScale * 100) + '%';
  }
  const applySkinLayersFromUI = (commitLabel?: string) => {
    if (!actor || !d) return;
    const prev = d.skinLayers ?? defaultSkinLayers();
    const next = {
      ...prev,
      regionMask: select('spRegion').value as PaintRegionMask,
      baseColor: input('spBaseCol').value,
      baseStrength: input('spBaseStr').valueAsNumber,
      coatPattern: select('spCoatPat').value as CoatPatternId,
      coatColor: input('spCoatCol').value,
      coatStrength: input('spCoatStr').valueAsNumber,
      coatScale: input('spCoatScale').valueAsNumber,
      detailPattern: select('spDetPat').value as DetailPatternId,
      detailColor: input('spDetCol').value,
      detailStrength: input('spDetStr').valueAsNumber,
    };
    if (next.coatPattern !== 'none' && next.coatStrength === 0 && prev.coatPattern === 'none') {
      next.coatStrength = 0.65;
    }
    if (next.detailPattern !== 'none' && next.detailStrength === 0 && prev.detailPattern === 'none') {
      next.detailStrength = 0.45;
    }
    d.skinLayers = next;
    if (!isDefaultSkinLayers(next)) d.schema = 'monsterworld.atlas/v2';
    actor.setSkinLayers(next, d.strokes.flat());
    paintUI();
    if (commitLabel) {
      history.push(d, commitLabel);
      onHistorySync?.();
    }
  };
  for (const id of ['spBaseCol', 'spBaseStr', 'spCoatCol', 'spCoatStr', 'spCoatScale', 'spDetCol', 'spDetStr']) {
    input(id).oninput = () => applySkinLayersFromUI();
    input(id).onchange = () => applySkinLayersFromUI('多层涂装调整');
  }
  for (const id of ['spRegion', 'spCoatPat', 'spDetPat']) {
    select(id).onchange = () => applySkinLayersFromUI('切换花纹涂装');
  }
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-matpreset]')) {
    b.onclick = () => {
      if (!actor || !d) return;
      const preset = b.dataset.matpreset as MaterialFinishPreset;
      d.skinLayers = { ...(d.skinLayers ?? defaultSkinLayers()), materialPreset: preset };
      if (!isDefaultSkinLayers(d.skinLayers)) d.schema = 'monsterworld.atlas/v2';
      actor.setSkinLayers(d.skinLayers, d.strokes.flat());
      paintUI();
      history.push(d, '切换材质预设');
      onHistorySync?.();
    };
  }
  const applyFurStyleFromUI = (commitLabel?: string) => {
    if (!actor || !d) return;
    const next: FurStyleSpec = {
      style: select('furStyleSel').value as FurStyleSpec['style'],
      lengthScale: input('furLen').valueAsNumber,
      densityScale: input('furDens').valueAsNumber,
      clumping: input('furClump').valueAsNumber,
      combBias: input('furComb').valueAsNumber,
      lodScale: input('furLod').valueAsNumber,
    };
    d.furStyle = next;
    if (!isDefaultFurStyle(next)) d.schema = 'monsterworld.atlas/v2';
    if (!d.fur && next.style !== 'auto') d.fur = true;
    actor.setFur(d.fur, next);
    paintUI();
    if (commitLabel) {
      history.push(d, commitLabel);
      onHistorySync?.();
    }
  };
  select('furStyleSel').onchange = () => applyFurStyleFromUI('切换毛发样式');
  for (const id of ['furLen', 'furDens', 'furClump', 'furComb', 'furLod']) {
    input(id).oninput = () => {
      const outMap: Record<string, string> = {
        furLen: input('furLen').valueAsNumber.toFixed(2) + '×',
        furDens: input('furDens').valueAsNumber.toFixed(2) + '×',
        furClump: input('furClump').valueAsNumber.toFixed(2),
        furComb: input('furComb').valueAsNumber.toFixed(2),
        furLod: Math.round(input('furLod').valueAsNumber * 100) + '%',
      };
      get(id + 'Out').textContent = outMap[id] ?? '';
      if (id === 'furLod' && actor && d) {
        d.furStyle = { ...(d.furStyle ?? defaultFurStyle()), lodScale: input('furLod').valueAsNumber };
        actor.furStyle.lodScale = d.furStyle.lodScale;
      }
    };
    input(id).onchange = () => applyFurStyleFromUI('调整毛发参数');
  }
  function choose(k: string) {
    code = k;
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-slot]'))
      b.setAttribute('aria-pressed', String(b.dataset.slot === k));
    if (!k) return;
    const edit = e();
    const donor = select('donor');
    donor.replaceChildren(new Option('原件 · ' + catalog.parts[k].name, ''));
    for (const a of catalog.actors)
      for (const [part, n] of Object.entries(a.sockets)) {
        if (part[0] !== k[0] || n !== matches(k) || (a.id === d.id && part === k)) continue;
        donor.add(new Option(catalog.parts[part].name + ' · ' + a.name, a.id + '/' + part));
      }
    donor.value = edit.source ? edit.source + '/' + edit.part : '';
    donor.disabled = donor.length < 2;
    const range = input('extent'),
      face = /^[MV]/.test(k);
    range.min = face ? '.87' : '.65';
    range.max = face ? '1.16' : '1.44';
    range.value = String(edit.scale);
    get('size').textContent = edit.scale.toFixed(2);
    range.disabled = edit.hidden;
    get('hide').hidden = face;
    get('hide').textContent = edit.hidden ? '装回' : '卸下';
    const link = get<HTMLAnchorElement>('transfer');
    link.hidden = !/^[KSTGW]/.test(k) || edit.hidden;
    link.href = '?diy=1&organ=' + (donor.value || d.id + '/' + k);
  }
  function renderList() {
    get('fitNote').textContent = actor.warnings.join(' · ');
    const entries = actor.wardrobe.slots
      .slice()
      .sort((a, b) => Number(/^[MV]/.test(a.code)) - Number(/^[MV]/.test(b.code)));
    const row = catalog.actors.find((a) => a.id === d.id)!;
    const root = get('mounts');
    root.replaceChildren();
    for (const { code: k, indices } of entries) {
      const b = document.createElement('button'),
        v = d.edits[k];
      b.dataset.slot = k;
      b.textContent =
        catalog.parts[v?.part ?? k].name + (v?.hidden ? ' · 已卸下' : indices.length === 2 ? ' ×2' : '');
      b.onclick = () => choose(k);
      root.append(b);
    }
    const multiGroups = actor ? availableAllSocketGroups(actor.source).filter((g) => g.multiPair) : [];
    const bo = d?.structure?.bodyOverride;
    const ho = d?.structure?.headOverride;
    const fixedParts = row.parts
      .filter((k) => !row.sockets[k])
      .map((k) => {
        if (k[0] === 'B' && bo) return `${catalog.parts[bo.partCode]?.name ?? bo.partCode}(已换)`;
        if (k[0] === 'H' && ho) return `${catalog.parts[ho.partCode]?.name ?? ho.partCode}(已换)`;
        return catalog.parts[k]!.name;
      })
      .join('、');
    get('fixed').textContent = multiGroups.length
      ? `${fixedParts || '全部部位已开放'}（多组可编辑：${multiGroups.map((g) => catalog.parts[g.code]?.name ?? g.code).join('、')}）`
      : fixedParts || '无固定锁定部位';
    for (const el of document.querySelectorAll<HTMLElement>('.organs > *:not(#fixed):not(.label):not(p)'))
      el.hidden = !entries.length;
    choose(entries.find((s) => s.code === code)?.code ?? entries[0]?.code ?? '');
  }
  async function edit(next: Edit) {
    const key = code,
      token = ++serial,
      base = actor;
    try {
      const value = { ...d.edits, [key]: next };
      if (next.source && !packets.has(next.source)) {
        const add = await packet(next.source);
        if (token !== serial || base !== actor) return;
        packets.set(next.source, add);
      }
      actor.apply(value, packets, d.strokes.flat(), d.freeMounts ?? []);
      d.edits = value;
      const used = new Set([
        ...Object.values(value).map((v) => v.source),
        ...(d.freeMounts ?? []).map((m) => m.sourceId),
      ]);
      for (const key of packets.keys()) if (!used.has(key)) packets.delete(key);
      history.push(d, '替换零件');
      onHistorySync?.();
      renderList();
    } catch (err) {
      if (token === serial) {
        note('无法安装该零件，已保留原件');
        renderList();
        if (err instanceof ContactError) {
          const part = err.part === key ? next.part ?? key : d.edits[err.part]?.part ?? err.part;
          const label = catalog.parts[part]?.name ?? part;
          get('fitNote').textContent =
            label + ' 的活动空间不足。原装配已保留，可以恢复相邻零件或调整体宽。';
          if (next.source && !Object.values(d.edits).some((v) => v.source === next.source))
            packets.delete(next.source);
        } else console.error(err);
      }
    }
  }
  get('restore').onclick = () => edit(untouched());
  get('hide').onclick = () => edit({ ...e(), hidden: !e().hidden });
  select('donor').onchange = () => {
    const [source, part] = select('donor').value.split('/');
    edit(source ? { ...untouched(), source, part } : untouched());
  };
  input('extent').oninput = () => (get('size').textContent = (+input('extent').value).toFixed(2));
  input('extent').onchange = () => edit({ ...e(), scale: +input('extent').value });
  get('bones').onclick = () => {
    if (actor) active('bones', (actor.rig.helper.visible = !actor.rig.helper.visible));
  };
  get('wire').onclick = () => {
    if (actor) active('wire', (actor.coat.m.wireframe = !actor.coat.m.wireframe));
  };
  for (const k of ['mix', 'gain', 'colour'])
    input(k).oninput = () => {
      if (!actor) return;
      if (k === 'colour' && !+input('mix').value) input('mix').value = '.55';
      d.color = input('colour').value;
      d.mix = +input('mix').value;
      d.gain = +input('gain').value;
      tint();
    };
  get('clear').onclick = () => {
    input('mix').value = '0';
    input('gain').value = '1';
    if (d && actor) {
      d.skinLayers = defaultSkinLayers();
      actor.setSkinLayers(d.skinLayers, d.strokes.flat());
    }
    input('gain').dispatchEvent(new Event('input'));
    paintUI();
  };
  get('fur').onclick = () => {
    if (actor) {
      actor.setFur((d.fur = !d.fur), d.furStyle);
      paintUI();
    }
  };
  function stop() {
    if (!painting) return;
    painting = false;
    pointer = -1;
    canvas.style.cursor = '';
    active('brush', false);
    get('brush').textContent = '开始绘制';
    pause(false);
  }
  get('brush').onclick = () => {
    if (!actor || painting) {
      stop();
      return;
    }
    pause(true);
    painting = true;
    active('brush', true);
    get('brush').textContent = '完成绘制';
    canvas.style.cursor = 'crosshair';
    actor.getBrush().prepare(actor.skin.data);
  };
  get('undoInk').onclick = () => {
    d.strokes.pop();
    actor.replay(d.strokes.flat());
    paintUI();
  };
  get('clearInk').onclick = () => {
    d.strokes = [];
    actor.replay([]);
    paintUI();
  };
  const ray = new T.Raycaster();
  function dab(ev: PointerEvent, first = false) {
    if (
      d.strokes.flat().length >= 700 ||
      (d.strokes.length >= 150 && (first || (d.strokes.at(-1)?.length ?? 0) >= 90))
    ) {
      note('画笔记录已满');
      return;
    }
    if (
      !first &&
      (select('stamp').value !== 'ink' || Math.hypot(ev.clientX - last[0], ev.clientY - last[1]) < 5)
    )
      return;
    last = [ev.clientX, ev.clientY];
    const box = canvas.getBoundingClientRect();
    ray.setFromCamera(
      new T.Vector2(
        (2 * (ev.clientX - box.left)) / box.width - 1,
        1 - (2 * (ev.clientY - box.top)) / box.height,
      ),
      camera,
    );
    const brush = actor.getBrush();
    const hit = brush.pick(ray.ray.applyMatrix4(actor.mesh.matrixWorld.clone().invert()));
    if (!hit) return;
    const mark: Mark = {
      ...hit,
      radius: +input('radius').value,
      color: input('ink').value,
      style: select('stamp').value as Mark['style'],
    };
    if (!mark.slot) {
      const pt = brush.point(mark);
      mark.pos = [pt.x, pt.y, pt.z];
    }
    if (!brush.stamp(mark)) return;
    if (pointer === -1) {
      pointer = ev.pointerId;
      d.strokes.push([]);
    }
    const line = d.strokes.at(-1)!;
    if (line.length >= 90) d.strokes.push([mark]);
    else line.push(mark);
    actor.fur?.dye();
    paintUI();
  }
  async function restoreSnapshot(snap: Creation, label: string) {
    if (!actor) return;
    for (const item of Object.values(snap.edits)) {
      if (item.source && !packets.has(item.source)) packets.set(item.source, await packet(item.source));
    }
    for (const fm of snap.freeMounts ?? []) {
      if (fm.sourceId !== actor.source.header.id && !packets.has(fm.sourceId)) {
        packets.set(fm.sourceId, await packet(fm.sourceId));
      }
    }
    for (const le of Object.values(snap.structure?.limbEdits ?? {})) {
      if (le.terminal && le.terminal.sourceId !== actor.source.header.id && !packets.has(le.terminal.sourceId)) {
        packets.set(le.terminal.sourceId, await packet(le.terminal.sourceId));
      }
    }
    for (const cl of snap.structure?.customLimbs ?? []) {
      if (cl.terminal && cl.terminal.sourceId !== actor.source.header.id && !packets.has(cl.terminal.sourceId)) {
        packets.set(cl.terminal.sourceId, await packet(cl.terminal.sourceId));
      }
    }
    if (snap.structure?.headOverride && !packets.has(snap.structure.headOverride.sourceId)) {
      packets.set(snap.structure.headOverride.sourceId, await packet(snap.structure.headOverride.sourceId));
    }
    if (snap.structure?.bodyOverride && !packets.has(snap.structure.bodyOverride.sourceId)) {
      packets.set(snap.structure.bodyOverride.sourceId, await packet(snap.structure.bodyOverride.sourceId));
    }
    const nextShape = snap.structure ?? neutral();
    actor.skinLayers = structuredClone(snap.skinLayers ?? defaultSkinLayers());
    actor.furStyle = structuredClone(snap.furStyle ?? defaultFurStyle());
    actor.reshape(nextShape, snap.edits, packets, snap.strokes.flat(), snap.freeMounts ?? []);
    actor.setSkinLayers(actor.skinLayers, snap.strokes.flat());
    actor.setFur(snap.fur, actor.furStyle);
    d = structuredClone(snap);
    d.structure = actor.structure;
    input('colour').value = d.color;
    input('mix').value = String(d.mix);
    input('gain').value = String(d.gain);
    tint();
    paintUI();
    renderList();
    syncFreeMountUI();
    syncArchetypeUI();
    onHistorySync?.();
    note(label);
  }
  return {
    placement,
    ensureDonor,
    get current() {
      return d;
    },
    get canUndo() {
      return history.canUndo;
    },
    get canRedo() {
      return history.canRedo;
    },
    setHistoryListener(fn: () => void) {
      onHistorySync = fn;
    },
    async undo() {
      const entry = history.undo();
      if (entry) await restoreSnapshot(entry.state, '已撤销：' + entry.label);
    },
    async redo() {
      const entry = history.redo();
      if (entry) await restoreSnapshot(entry.state, '已重做：' + entry.label);
    },
    stop,
    down(ev: PointerEvent) {
      if (placement.down(ev)) return true;
      if (!painting || ev.shiftKey) return false;
      if (pointer === -1) dab(ev, true);
      return true;
    },
    move(ev: PointerEvent) {
      if (placement.move(ev)) return true;
      if (ev.pointerId === pointer) {
        dab(ev);
        return true;
      }
      return false;
    },
    up(ev: PointerEvent) {
      if (placement.up(ev)) return;
      if (ev.pointerId === pointer) {
        pointer = -1;
        history.push(d, '体表绘画');
        onHistorySync?.();
      }
    },
    reshape(s: Structure, label = '骨架调整') {
      if (!actor) return;
      actor.reshape(s, d.edits, packets, d.strokes.flat(), d.freeMounts ?? []);
      d.structure = actor.structure;
      if (
        d.structure.spineGraph ||
        d.structure.bodyOffset ||
        d.structure.implicitBody ||
        (d.structure.limbEdits && Object.keys(d.structure.limbEdits).length > 0) ||
        d.structure.customLimbs?.length ||
        d.freeMounts?.length
      ) {
        d.schema = 'monsterworld.atlas/v2';
      }
      history.push(d, label);
      onHistorySync?.();
      get('fitNote').textContent = actor.warnings.join(' · ');
    },
    async prepare(base: RosterModel, creation?: Creation) {
      const cache = new Map<string, Packet>();
      if (creation) {
        readCreation(catalog, creation);
        for (const item of Object.values(creation.edits))
          if (item.source && !cache.has(item.source)) cache.set(item.source, await packet(item.source));
        for (const fm of creation.freeMounts ?? [])
          if (fm.sourceId !== base.source.header.id && !cache.has(fm.sourceId))
            cache.set(fm.sourceId, await packet(fm.sourceId));
        for (const le of Object.values(creation.structure?.limbEdits ?? {}))
          if (le.terminal && le.terminal.sourceId !== base.source.header.id && !cache.has(le.terminal.sourceId))
            cache.set(le.terminal.sourceId, await packet(le.terminal.sourceId));
        for (const cl of creation.structure?.customLimbs ?? [])
          if (cl.terminal && cl.terminal.sourceId !== base.source.header.id && !cache.has(cl.terminal.sourceId))
            cache.set(cl.terminal.sourceId, await packet(cl.terminal.sourceId));
        if (creation.structure?.headOverride && !cache.has(creation.structure.headOverride.sourceId))
          cache.set(creation.structure.headOverride.sourceId, await packet(creation.structure.headOverride.sourceId));
        if (creation.structure?.bodyOverride && !cache.has(creation.structure.bodyOverride.sourceId))
          cache.set(creation.structure.bodyOverride.sourceId, await packet(creation.structure.bodyOverride.sourceId));
        if (creation.skinLayers) base.skinLayers = structuredClone(creation.skinLayers);
        if (creation.furStyle) base.furStyle = structuredClone(creation.furStyle);
        if (creation.structure)
          base.reshape(
            creation.structure,
            creation.edits,
            cache,
            creation.strokes.flat(),
            creation.freeMounts ?? [],
          );
        else base.apply(creation.edits, cache, creation.strokes.flat(), creation.freeMounts ?? []);
        if (creation.skinLayers) base.setSkinLayers(creation.skinLayers, creation.strokes.flat());
        base.setFur(creation.fur, creation.furStyle);
      }
      return () => {
        serial++;
        stop();
        actor = base;
        packets = cache;
        code = '';
        if (creation?.structure) creation.structure = actor.structure;
        d = creation ?? {
          schema: 'monsterworld.atlas/v1',
          id: base.data.header.id,
          mode: 'rest',
          finish: base.coat.finish.value,
          studioLight: false,
          strokes: [],
          edits: {},
          freeMounts: [],
          fur: !!base.fur?.mesh.visible,
          furStyle: defaultFurStyle(),
          skinLayers: defaultSkinLayers(),
          color: '#ffae4e',
          mix: 0,
          gain: 1,
        };
        placement.attach(base);
        history.reset(d, '初始形态');
        input('colour').value = d.color;
        input('mix').value = String(d.mix);
        input('gain').value = String(d.gain);
        active('bones', false);
        active('wire', false);
        tint();
        paintUI();
        renderList();
        syncFreeMountUI();
        syncArchetypeUI();
        onHistorySync?.();
      };
    },
    save(mode: Mode) {
      const isV2 = Boolean(
        d.structure?.spineGraph ||
          d.structure?.bodyOffset ||
          d.structure?.implicitBody ||
          (d.structure?.limbEdits && Object.keys(d.structure.limbEdits).length > 0) ||
          d.structure?.customLimbs?.length ||
          d.structure?.headOverride ||
          d.structure?.bodyOverride ||
          (d.structure?.multiEdits && Object.keys(d.structure.multiEdits).length > 0) ||
          d.freeMounts?.length ||
          !isDefaultSkinLayers(d.skinLayers) ||
          !isDefaultFurStyle(d.furStyle),
      );
      return { ...d, schema: isV2 ? 'monsterworld.atlas/v2' : d.schema, mode };
    },
  };
}
