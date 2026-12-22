import * as T from 'three';
import { ContactError } from '../../../packages/creature-runtime/src/clearance';
import type { Structure } from '../../../packages/creature-runtime/src/structure';
import { type Catalog, type Packet, type Mode } from '../../../packages/creature-runtime/src/actors';
import { type RosterModel, packet } from '../../../packages/creature-runtime/src/model';
import { type Creation, readCreation } from '../../../packages/creature-runtime/src/document';
import { type Mark } from '../../../packages/creature-runtime/src/brush';
import { untouched, type Edit } from '../../../packages/creature-runtime/src/sockets';

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const select = (id: string) => get<HTMLSelectElement>(id);
const input = (id: string) => get<HTMLInputElement>(id);
const active = (id: string, v: boolean) => get(id).setAttribute('aria-pressed', String(v));
export const panel = `
 <section class="organs" hidden>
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
  const e = () => d.edits[code] ?? untouched();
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
    get('fixed').textContent = row.parts
      .filter((k) => !row.sockets[k])
      .map((k) => catalog.parts[k].name)
      .join('、');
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
      actor.apply(value, packets, d.strokes.flat());
      d.edits = value;
      const used = new Set(Object.values(value).map((v) => v.source));
      for (const key of packets.keys()) if (!used.has(key)) packets.delete(key);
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
    input('gain').dispatchEvent(new Event('input'));
  };
  get('fur').onclick = () => {
    if (actor) {
      actor.setFur((d.fur = !d.fur));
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
  return {
    get current() {
      return d;
    },
    stop,
    down(ev: PointerEvent) {
      if (!painting || ev.shiftKey) return false;
      if (pointer === -1) dab(ev, true);
      return true;
    },
    move(ev: PointerEvent) {
      if (ev.pointerId === pointer) dab(ev);
    },
    up(ev: PointerEvent) {
      if (ev.pointerId === pointer) pointer = -1;
    },
    reshape(s: Structure) {
      if (!actor) return;
      actor.reshape(s, d.edits, packets, d.strokes.flat());
      d.structure = actor.structure;
      get('fitNote').textContent = actor.warnings.join(' · ');
    },
    async prepare(base: RosterModel, creation?: Creation) {
      const cache = new Map<string, Packet>();
      if (creation) {
        readCreation(catalog, creation);
        for (const item of Object.values(creation.edits))
          if (item.source && !cache.has(item.source)) cache.set(item.source, await packet(item.source));
        if (creation.structure)
          base.reshape(creation.structure, creation.edits, cache, creation.strokes.flat());
        else base.apply(creation.edits, cache, creation.strokes.flat());
        base.setFur(creation.fur);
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
          fur: !!base.fur?.mesh.visible,
          color: '#ffae4e',
          mix: 0,
          gain: 1,
        };
        input('colour').value = d.color;
        input('mix').value = String(d.mix);
        input('gain').value = String(d.gain);
        active('bones', false);
        active('wire', false);
        tint();
        paintUI();
        renderList();
      };
    },
    save(mode: Mode) {
      return { ...d, mode };
    },
  };
}
