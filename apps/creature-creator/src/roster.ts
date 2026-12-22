import * as T from 'three';
import { gallery } from './stage';
import { library, packet, RosterModel } from '../../../packages/creature-runtime/src/model';
import { modes, type Mode } from '../../../packages/creature-runtime/src/actors';
import { icon } from './controls';
import { card, recipe } from './card';
import { atelier, panel } from './atelier';
import { readCreation, type Creation } from '../../../packages/creature-runtime/src/document';
import { snapshot } from '../../../packages/creature-runtime/src/skin';
import { boneEditor, bonePanel } from './bone-editor';
import { framing } from './focus';
import './roster.css';

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const select = (id: string) => get<HTMLSelectElement>(id);
const input = (id: string) => get<HTMLInputElement>(id);
const param = new URLSearchParams(location.search);
export async function run(canvas: HTMLCanvasElement) {
  const [catalog, view] = await Promise.all([library(), gallery(canvas)]);
  const root = get('app');
  get('loading').remove();
  root.classList.add('roster');
  root.insertAdjacentHTML(
    'beforeend',
    `
 <header><div class="brand"><img src="./sprig.svg" alt="">MonsterWorld <b>OPEN</b></div>
 <a class="switchApp" href="?diy=1">自由塑形</a>
 <div class="actions"><button id="open">导入</button><button id="photo" aria-label="拍照">${icon('still')}<span>拍照</span></button><button id="share" aria-label="保存">${icon('save')}<span>保存</span></button></div></header>
 <aside>
 <div class="caption">CREATURE ATLAS <i>201</i></div>
 <div id="animalName">正在载入</div>
 <nav><button id="list">图鉴</button><button id="shape">骨架</button><button id="organs">零件</button><button id="motion">动作</button><button id="paint">涂装</button></nav>
 <section class="list"><input id="search" type="search" placeholder="名称、编号或零件名" autocomplete="off">
 <div id="filters">${[
   ['*', '全部'],
   ['N', '普通'],
   ['C', '首领'],
   ['F', '观察'],
 ]
   .map(([a, b]) => '<button data-type="' + a + '">' + b + '</button>')
   .join('')}</div>
 <div id="grid"></div></section>
 ${bonePanel}
 ${panel}
 </aside>
 <input type="file" id="import" accept=".json,.png" hidden>
 <dialog><form method="dialog"><button id="close" aria-label="关闭">×</button></form>
 <h2>保存你的设计</h2><p>作品会保留骨架、器官、体表及动作。静态模型保存当前姿态和顶点色。</p><div id="savegrid"><button id="json">作品 JSON</button><button id="model">静态 GLB</button></div></dialog>
 <div id="world-info"><i></i><strong id="info"></strong><span id="state"></span></div>
 <button id="portrait" aria-pressed="false" title="双击身体可对焦该处">头部特写</button>
 <div id="shapeControls" hidden><button id="side">侧面</button><button id="front">正面</button><button id="top">俯视</button><button id="poseTest">试走</button></div>
 <div id="tray"><button id="prev" title="上一只">‹</button><select id="actions" aria-label="动作"></select><button id="run" aria-label="暂停">${icon('stop')}</button><button id="speed">1×</button><button id="next" title="下一只">›</button></div>
 <div class="hint">拖动旋转 · 滚轮缩放 · 双击局部特写</div>
 <div id="message" role="status"></div>`,
  );
  let actor: RosterModel,
    chosen = '',
    ticket = 0,
    category = '*',
    yaw = 0.69,
    pitch = 0.16,
    zoom = 1,
    playing = true,
    time = 0,
    rate = 1,
    last = performance.now(),
    mode: Mode = 'rest';
  let timer = 0;
  const note = (s: string) => {
    get('message').textContent = s;
    get('message').style.display = 'block';
    clearTimeout(timer);
    timer = window.setTimeout(() => (get('message').style.display = 'none'), 1900);
  };
  const active = (b: HTMLElement, v: boolean) => b.setAttribute('aria-pressed', String(v));
  const button = () => {
    get('run').innerHTML = icon(playing ? 'stop' : 'play');
    get('run').setAttribute('aria-label', playing ? '暂停' : '播放');
  };
  let prior = true;
  const bench = atelier(canvas, catalog, view.camera, note, (yes) => {
    if (yes) {
      prior = playing;
      playing = false;
    } else playing = prior;
    button();
  });
  const portrait = framing(canvas, view.camera);
  function focus(on: boolean) {
    portrait.set(on);
    zoom = 1;
    if (on) {
      yaw = 0.86;
      pitch = 0.12;
    }
  }
  get('portrait').onclick = () => focus(!portrait.enabled);
  canvas.ondblclick = (e) => {
    if (!actor || actor.editing || get('brush').getAttribute('aria-pressed') === 'true') return;
    if (portrait.pick(actor, e.clientX, e.clientY)) zoom = 1;
  };
  const bone = boneEditor(
    canvas,
    view.camera,
    (s) => bench.reshape(s),
    (key) => {
      yaw = key === 'front' ? 0 : Math.PI * 0.5;
      pitch = key === 'top' ? 1.3 : 0.075;
      zoom = 1;
    },
    (yes) => {
      if (yes) {
        setMode('walk');
        playing = true;
      }
      button();
    },
  );
  function tab(k: string) {
    if (k === 'shape' && !bone.opened) {
      portrait.set(false);
      yaw = 1.37;
      pitch = 0.145;
      zoom = 1;
    }
    bone.open(k === 'shape');
    root.classList.toggle('editingShape', k === 'shape');
    if (k !== 'paint') bench.stop();
    for (const key of ['list', 'shape', 'organs', 'motion', 'paint']) {
      active(get(key), key === k);
      document.querySelector<HTMLElement>('section.' + key)!.hidden = key !== k;
    }
  }
  for (const k of ['list', 'shape', 'organs', 'motion', 'paint']) get(k).onclick = () => tab(k);
  function shown() {
    const q = input('search').value.trim().toLowerCase();
    return catalog.actors.filter(
      (a) =>
        (category === '*' || a.id[0] === category) &&
        [a.id, a.name, a.family, ...a.parts, ...a.parts.map((id) => catalog.parts[id].name)]
          .join(' ')
          .toLowerCase()
          .includes(q),
    );
  }
  function list() {
    const items = shown();
    get('grid').innerHTML =
      items
        .map(
          (a) =>
            '<button data-id="' +
            a.id +
            '"><small>' +
            a.id +
            '</small><strong>' +
            a.name +
            '</strong><span>' +
            a.mounts +
            ' 件</span></button>',
        )
        .join('') || '<p>没有匹配项</p>';
    document.querySelectorAll<HTMLElement>('[data-id]').forEach((b) => {
      active(b, b.dataset.id === chosen);
      b.onclick = () => load(b.dataset.id!);
    });
    document.querySelectorAll<HTMLElement>('[data-type]').forEach((b) => {
      active(b, b.dataset.type === category);
      b.onclick = () => {
        category = b.dataset.type!;
        list();
      };
    });
  }
  input('search').oninput = list;
  const setMode = (v: Mode) => {
    bench.stop();
    mode = v;
    select('actions').value = v;
    time = 0;
    document
      .querySelectorAll<HTMLElement>('[data-mode]')
      .forEach((b) => active(b, b.dataset.mode === mode));
  };
  select('actions').innerHTML = modes
    .map(([id, label]) => '<option value="' + id + '">' + label + '</option>')
    .join('');
  for (const [id, set] of [
    ['track', modes.slice(0, 4)],
    ['moves', modes.slice(4)],
  ] as const)
    get(id).innerHTML = set
      .map(([id, label]) => '<button data-mode="' + id + '">' + label + '</button>')
      .join('');
  document
    .querySelectorAll<HTMLElement>('[data-mode]')
    .forEach((b) => (b.onclick = () => setMode(b.dataset.mode as Mode)));
  select('actions').onchange = () => {
    const saved = select('actions').value as Mode;
    bone.test();
    setMode(saved);
  };
  async function load(id: string, creation?: Creation) {
    const row = catalog.actors.find((r) => r.id === id);
    if (!row) return;
    const req = ++ticket;
    get('animalName').textContent = '载入 ' + row.name;
    try {
      const data = await packet(id);
      if (req !== ticket) return;
      const candidate = new RosterModel(data);
      const enter = await bench.prepare(candidate, creation).catch((e) => {
        candidate.dispose();
        throw e;
      });
      if (req !== ticket) {
        candidate.dispose();
        return;
      }
      enter();
      actor?.dispose();
      actor = candidate;
      bone.reset(actor);
      portrait.set(false);
      zoom = 1;
      chosen = id;
      view.model.add(actor.group);
      get('animalName').textContent = row.name;
      get('info').textContent = id + ' · ' + row.mounts + ' 个安装位';
      get('state').textContent = data.header.boneCount + ' 骨';
      // Preserve the opening preset on reload. It belongs only to the first specimen.
      if (req !== 1 || param.get('species') !== id) history.replaceState(null, '', '?species=' + id);
      list();
      setMode(creation?.mode ?? mode);
    } catch (e) {
      if (ticket === req) {
        get('animalName').textContent = catalog.actors.find((i) => i.id === chosen)?.name ?? '载入失败';
        note('请重试 ' + row.name);
        console.error(e);
      }
    }
  }
  input('progress').oninput = () => {
    if (!actor) return;
    bench.stop();
    playing = false;
    button();
    time = (actor.motion.duration(mode) * +input('progress').value) / 1000;
  };
  function move(delta: number) {
    const rows = shown();
    if (rows.length)
      load(rows[(rows.findIndex((r) => r.id === chosen) + rows.length + delta) % rows.length].id);
  }
  get('prev').onclick = () => move(-1);
  get('next').onclick = () => move(1);
  get('run').onclick = () => {
    bench.stop();
    if (bone.opened && !bone.posing) {
      bone.test();
      return;
    }
    playing = !playing;
    button();
  };
  get('speed').onclick = () => {
    rate = rate === 1 ? 0.5 : rate === 0.5 ? 1.5 : 1;
    get('speed').textContent = rate + '×';
  };
  window.onkeydown = (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    if (e.key === ' ' && e.target === document.body) {
      e.preventDefault();
      get('run').click();
    }
    if (e.key === 'ArrowLeft') move(-1);
    if (e.key === 'ArrowRight') move(1);
  };
  const save = (blob: Blob, ext: string) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = chosen + '.' + ext;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  get('photo').onclick = () => {
    if (actor)
      card(canvas, bench.save(mode))
        .then((blob) => save(blob, 'png'))
        .catch(() => note('保存照片失败'));
  };
  const dialog = document.querySelector('dialog')!;
  get('share').onclick = () => {
    if (actor) dialog.showModal();
  };
  get('open').onclick = () => input('import').click();
  input('import').onchange = async () => {
    const file = input('import').files?.[0];
    if (!file) return;
    try {
      const d = readCreation(catalog, JSON.parse(await recipe(file)));
      await load(d.id, d);
    } catch {
      note('请选择图鉴作品 JSON 或原始 PNG');
    } finally {
      input('import').value = '';
    }
  };
  get('json').onclick = () => {
    save(new Blob([JSON.stringify(bench.save(mode))], { type: 'application/json' }), 'json');
    dialog.close();
  };
  get('model').onclick = async () => {
    dialog.close();
    const body = actor.baked();
    body.geometry.deleteAttribute('mwSurface');
    body.geometry.userData = {};
    if (actor.fur?.mesh.visible) {
      const g = snapshot(actor.fur.mesh, actor.skin.data);
      g.deleteAttribute('mwSurface');
      g.deleteAttribute('rank');
      body.add(new T.Mesh(g, body.material));
    }
    try {
      const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
      const bytes = await new GLTFExporter().parseAsync(body, { binary: true });
      if (!(bytes instanceof ArrayBuffer)) throw Error('模型格式错误');
      save(new Blob([bytes], { type: 'model/gltf-binary' }), 'glb');
    } catch (e) {
      console.error(e);
      note('模型导出失败');
    } finally {
      body.traverse((c) => {
        if (c instanceof T.Mesh) c.geometry.dispose();
      });
      body.material.dispose();
    }
  };
  const drag = new Map<number, { x: number; y: number }>();
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    if (bone.down(e) || bench.down(e)) return;
    drag.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };
  canvas.onpointermove = (e) => {
    if (bone.move(e)) return;
    const p = drag.get(e.pointerId);
    if (!p) {
      bench.move(e);
      return;
    }
    if (drag.size === 1) {
      yaw -= (e.clientX - p.x) * 0.007;
      pitch = Math.min(1.33, Math.max(-0.08, pitch + (e.clientY - p.y) * 0.005));
    } else {
      const other = [...drag.values()].find((v) => v !== p)!;
      zoom = T.MathUtils.clamp(
        (zoom * Math.hypot(p.x - other.x, p.y - other.y)) /
          Math.max(1, Math.hypot(e.clientX - other.x, e.clientY - other.y)),
        0.46,
        2,
      );
    }
    p.x = e.clientX;
    p.y = e.clientY;
  };
  canvas.onpointerup =
    canvas.onpointercancel =
    canvas.onlostpointercapture =
      (e) => {
        drag.delete(e.pointerId);
        bone.up(e);
        bench.up(e);
      };
  canvas.onwheel = (e) => {
    e.preventDefault();
    zoom = T.MathUtils.clamp(zoom * Math.exp(0.001 * e.deltaY), 0.46, 2);
  };
  const size = () => view.resize(canvas.clientWidth, canvas.clientHeight, Math.min(2, devicePixelRatio));
  new ResizeObserver(size).observe(canvas);
  size();
  list();
  tab('list');
  await load(catalog.actors.find((x) => x.id === param.get('species'))?.id ?? 'C001');
  const landing = param.get('panel');
  if (view.model.children.length && landing && ['shape', 'organs', 'paint', 'motion'].includes(landing))
    tab(landing);
  if (view.model.children.length && param.get('legs') && actor!.frame.legs.length) {
    const layout = Number(param.get('legs'));
    if ([2, 4, 6, 8].includes(layout))
      document.querySelector<HTMLButtonElement>('[data-support="' + layout + '"]')?.click();
  }
  if (param.get('portrait') === '1' && !bone.opened) focus(true);
  if (param.get('action') && modes.some(([id]) => id === param.get('action')))
    setMode(param.get('action') as Mode);
  function draw() {
    if (!actor) return;
    actor.play(mode, time);
    const state =
      actor.motion.rig.header.boneCount +
      ' 骨' +
      (actor.structure.support ? ' · ' + actor.legs.length + ' 足' : '');
    if (get('state').textContent !== state) get('state').textContent = state;
    const duration = actor.motion.duration(mode);
    input('progress').value = String(Math.floor(((time / duration) % 1) * 1000));
    get('timing').textContent = (time % duration).toFixed(2) + ' / ' + duration.toFixed(2) + ' s';
    if (actor.fur?.mesh.visible) actor.fur.lod.setVisible(actor.fur.count * Math.min(1, 1 / zoom ** 2));
    const aspect = view.camera.aspect;
    const viewPoint = portrait.target(actor, aspect);
    const h = actor.height,
      D = (viewPoint?.distance ?? Math.max(6.8, 5.1 + h * 1.25, 9.85 / aspect)) * zoom;
    view.draw(
      {
        time,
        cycles: 0,
        yaw,
        pitch,
        distance: D,
        target: actor.target,
        aim: viewPoint?.aim,
        rig: false,
        motion: 0,
        travel: !actor.editing && (mode === 'walk' || mode === 'run') ? time * 1.34 : 0,
      },
      actor.feet,
    );
    bone.update();
  }
  function frame(now: number) {
    if (playing && !actor?.editing) time += Math.min(0.045, Math.max(0, (now - last) / 1000)) * rate;
    last = now;
    draw();
    requestAnimationFrame(frame);
  }
  if (param.has('inspect'))
    Object.defineProperty(window, 'inspectMW', {
      value: {
        load,
        bench,
        bone,
        get actor() {
          return actor;
        },
        view,
        get id() {
          return chosen;
        },
        pose(m: Mode, t: number, ang = 0.66, el = 0.17, z = 1) {
          playing = false;
          if (mode !== m) setMode(m);
          if (get('run').getAttribute('aria-label') !== '播放') button();
          mode = m;
          time = t;
          yaw = ang;
          pitch = el;
          zoom = z;
          draw();
        },
      },
    });
  frame(last);
}
