import './style.css';
import { modes } from '../../../packages/creature-runtime/src/actors';
import type { Action } from './motion';
import { library } from '../../../packages/creature-runtime/src/model';
import type { Mark } from '../../../packages/creature-runtime/src/brush';
import { card, recipe } from './card';
import { cross, groups, fitPart, type Stroke } from './design';
import { preload } from './graft';
import { buildStage, type Shot } from './stage';
import { bars, icon } from './controls';
import {
  basic,
  specimens,
  parts,
  palettes,
  coats,
  counts,
  genome,
  validate,
  duty,
  strideLength,
  hipHeight,
  type Slider,
  type Design,
  type Organ,
} from './design';
import { CosmicAudioEngine } from './app/CosmicAudio';
const by = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const params = new URLSearchParams(location.search);
const key = 'mw.open.document.v1';
const canvas = by<HTMLCanvasElement>('world');
const cinema = params.has('cinema');
function read(v: string) {
  const obj = JSON.parse(v);
  return validate(obj.schema === 'monsterworld.studio/v1' ? obj.creature : obj);
}
function start() {
  if (location.hash.startsWith('#dna=')) return read(decodeURIComponent(location.hash.slice(5)));
  if (params.has('sample')) return specimens[Number(params.get('sample'))] || basic;
  return read(localStorage.getItem(key) || JSON.stringify(basic));
}
async function main() {
  const stage = await buildStage(canvas);
  by('loading').remove();
  if (cinema) {
    document.body.classList.add('cinema');
    const app = Object.assign(stage, { validate, preload, genome, specimens, strideLength, duty });
    Object.defineProperty(window, 'studio', { value: app });
    stage.resize(innerWidth, innerHeight);
    stage.draw({
      time: 0,
      cycles: 0,
      yaw: 0.77,
      pitch: 0.16,
      distance: stage.framing(),
      target: 1.49,
      motion: 0,
      travel: 0,
      rig: false,
    });
    return;
  }
  let d: Design;
  try {
    d = start();
    await preload(d);
  } catch {
    d = basic;
  }
  const catalog = await library();
  const requested = params.get('organ');
  if (requested) {
    try {
      const attached = d.fitted?.includes(requested) ? d : fitPart(d, requested);
      await preload(attached);
      d = attached;
      history.replaceState(null, '', '?diy=1');
      localStorage.setItem(key, JSON.stringify(d));
    } catch {
      console.warn('该零件未能载入');
    }
  }
  by('app').insertAdjacentHTML('beforeend', bars(basic));
  const galleryLink = document.createElement('a');
  galleryLink.className = 'switchApp';
  galleryLink.href = './';
  galleryLink.textContent = '图鉴 201';
  document.querySelector('.actions')!.prepend(galleryLink);
  const audio = new CosmicAudioEngine();
  // Keep a document separate from live meshes. Undo/redo preserves a single
  // entry for an entire slider drag or a continuous handle gesture.
  let yaw = 0.75,
    pitch = 0.134,
    zoom = 1,
    playing = true,
    phase = 0,
    travel = 0,
    rig = false,
    rate = 1,
    elapsed = 0;
  let last = performance.now(),
    moving = 1,
    pending = true,
    coasting = 0;
  const selector = by<HTMLSelectElement>('studio-mode');
  for (const [k, n] of [modes[1], ...modes.slice(4)]) selector.add(new Option(n, k));
  let action: Action = 'walk',
    actionTime = 0;
  selector.onchange = () => {
    action = selector.value as Action;
    actionTime = 0;
  };
  const undo: Design[] = [],
    redo: Design[] = [];
  let messageTimer = 0;
  function note(message: string) {
    by('message').textContent = message;
    by('message').style.display = 'block';
    clearTimeout(messageTimer);
    messageTimer = window.setTimeout(() => (by('message').style.display = 'none'), 1450);
  }
  const active = (b: HTMLElement, v: boolean) => b.setAttribute('aria-pressed', String(v));
  const buttons = (attr: string, fn: (v: string, e: HTMLButtonElement) => void) => {
    document
      .querySelectorAll<HTMLButtonElement>('[data-' + attr + ']')
      .forEach((e) => fn(e.dataset[attr]!, e));
  };
  const input = (key: string) => by<HTMLInputElement>(key);
  let wire = false,
    painting = false,
    inkPointer = -1,
    pen: [number, number] = [0, 0];
  let stroke: Stroke[] = [];
  function finishPaint() {
    painting = false;
    canvas.style.cursor = '';
    active(by('draw'), false);
    by('draw').textContent = '绘制';
    inkPointer = -1;
    stroke = [];
  }
  by('draw').onclick = () => {
    if (painting) {
      finishPaint();
      return;
    }
    painting = true;
    active(by('draw'), true);
    by('draw').textContent = '完成';
    canvas.style.cursor = 'crosshair';
    note('拖动画笔，按住 Shift 可旋转');
  };
  by('erase').onclick = () => edit({ paint: [] });
  by('sun').onclick = () => edit({ studioLight: false });
  by('softbox').onclick = () => edit({ studioLight: true });
  buttons('finish', (v, b) => (b.onclick = () => edit({ finish: +v })));
  function paintAt(e: PointerEvent) {
    const single = by<HTMLSelectElement>('diy-tip').value as Mark['style'];
    if (stroke.length && (single !== 'ink' || Math.hypot(e.clientX - pen[0], e.clientY - pen[1]) < 6))
      return;
    if ((d.paint?.length ?? 0) + stroke.length >= 200) {
      note('画笔记录已满');
      return;
    }
    const hit = stage.brushPick(e.clientX, e.clientY);
    if (!hit) return;
    const coat = stage.animal.coat;
    const mark: Mark = {
      ...hit,
      style: single,
      color: input('diy-ink').value,
      radius: single === 'ink' ? 0.051 : 0.112,
    };
    if (coat.getBrush().stamp(mark) > 0) {
      stroke.push(coat.encode(mark));
      pen = [e.clientX, e.clientY];
      coat.down?.dye();
    }
  }
  const source = by<HTMLSelectElement>('organ-source');
  const rows = catalog.actors.flatMap((a) =>
    Object.keys(a.sockets)
      .filter((k) => /^[KSTGW]/.test(k))
      .map((k) => ({ name: catalog.parts[k].name + ' · ' + a.name, key: a.id + '/' + k })),
  );
  rows.sort((a, b) => a.key.slice(5).localeCompare(b.key.slice(5)));
  for (const r of rows) source.add(new Option(r.name, r.key));
  source.value = requested && rows.some((r) => r.key === requested) ? requested : 'C001/K02';
  source.onchange = () => (by('fit').textContent = d.fitted?.includes(source.value) ? '卸下' : '装上');
  by('fit').onclick = async () => {
    const ref = source.value;
    const button = by<HTMLButtonElement>('fit');
    button.disabled = true;
    try {
      await preload(fitPart(d, ref));
      replace(fitPart(d, ref));
      audio.playAttach();
    } catch {
      note('这个器官暂时无法装配');
    } finally {
      button.disabled = false;
    }
  };
  by('fleece').onclick = () => edit({ fur: !d.fur });
  by('mesh').onclick = () => active(by('mesh'), (wire = !wire));
  function refresh() {
    active(by('fleece'), !!d.fur);
    active(by('sun'), !d.studioLight);
    active(by('softbox'), !!d.studioLight);
    buttons('finish', (v, b) => active(b, (d.finish ?? 0) === +v));
    by('fit').textContent = d.fitted?.includes(source.value) ? '卸下' : '装上';
    by('fitted').replaceChildren();
    for (const ref of d.fitted ?? []) {
      const b = document.createElement('button');
      b.textContent = catalog.parts[ref.slice(5)].name + ' ×';
      b.onclick = () => replace(fitPart(d, ref));
      by('fitted').append(b);
    }
    input('name').value = d.name;
    buttons('age', (v, b) => active(b, (d.age ?? 0.72) === +v));
    by('generation').textContent = '第 ' + (d.generation ?? 1) + ' 代';
    buttons('part', (k, b) => active(b, d.parts.includes(k as Organ)));
    buttons('legs', (k, b) => active(b, d.legs === +k));
    buttons('palette', (k, b) => active(b, d.colour === +k));
    buttons('coat', (k, b) => active(b, d.pattern === +k));
    document.querySelectorAll<HTMLInputElement>('input[type=range]').forEach((el) => {
      el.value = String(d[el.id as Slider]);
      el.previousElementSibling!.querySelector('output')!.textContent = Number(el.value).toFixed(2);
    });
    by<HTMLButtonElement>('undo').disabled = !undo.length;
    by<HTMLButtonElement>('redo').disabled = !redo.length;
    by('info').textContent =
      d.legs +
      ' 足  ·  ' +
      (d.legs === 1
        ? '弹跳'
        : d.legs === 2
          ? '交替踏步'
          : d.legs === 4
            ? '对角小跑'
            : d.legs === 6
              ? '三足支撑'
              : '四足交替支撑');
    active(by('rig'), rig);
    active(by('sound'), !audio.isMuted);
  }
  function replace(next: Design, remember = true) {
    const a = validate(next);
    if (remember && JSON.stringify(d) !== JSON.stringify(a)) {
      undo.push(d);
      if (undo.length > 45) undo.shift();
      redo.length = 0;
    }
    d = a;
    pending = true;
    refresh();
    try {
      localStorage.setItem(key, JSON.stringify(d));
    } catch {
      note('浏览器未允许本地保存');
    }
  }
  const edit = (delta: Partial<Design>) => replace({ ...d, ...delta });
  buttons('age', (v, b) => (b.onclick = () => edit({ age: +v })));
  by<HTMLSelectElement>('parent').value = '1';
  by('cross').onclick = () => {
    replace(
      cross(d, specimens[+by<HTMLSelectElement>('parent').value], Math.floor(Math.random() * 0x7fffffff)),
    );
    note('第 ' + d.generation + ' 代 · ' + d.name);
  };
  function tab(index: number) {
    if (painting) finishPaint();
    document.querySelectorAll('section').forEach((node, i) => {
      node.hidden = index !== i;
      active(by('tab' + i), i === index);
    });
    document.querySelector('.scroll')!.scrollTop = 0;
  }
  for (let i = 0; i < 3; i++)
    by('tab' + i).onclick = () => {
      tab(i);
      audio.playModeSwitch();
    };
  function organ(k: Organ, addOnly = false) {
    if (d.parts.includes(k)) {
      if (!addOnly) {
        edit({ parts: d.parts.filter((p) => p !== k) });
        audio.playDelete();
      }
    } else {
      const exclude: Partial<Record<Organ, Organ>> = {
        ears: 'echo_pinna',
        echo_pinna: 'ears',
        tail: 'forked_fluke',
        forked_fluke: 'tail',
        tuft: 'lamellar_club',
        lamellar_club: 'tuft',
        imbricate_scutes: 'pleated_sail',
        pleated_sail: 'imbricate_scutes',
      };
      edit({
        parts: [...d.parts.filter((id) => id !== exclude[k]), k],
        fitted: d.fitted?.filter((r) => !groups[r[5]].includes(k)),
      });
      audio.playAttach();
    }
  }
  buttons('part', (k, button) => {
    button.onclick = () => organ(k as Organ);
    button.ondragstart = (e) => e.dataTransfer?.setData('text/plain', k);
  });
  buttons(
    'specimen',
    (k, btn) =>
      (btn.onclick = () => {
        replace(specimens[+k]);
        audio.playAttach();
        zoom = 1;
      }),
  );
  buttons(
    'coat',
    (k, btn) =>
      (btn.onclick = () => {
        edit({ pattern: +k });
        audio.playPaintChord();
      }),
  );
  buttons(
    'palette',
    (k, btn) =>
      (btn.onclick = () => {
        edit({ colour: +k });
        audio.playPaintChord();
      }),
  );
  buttons(
    'legs',
    (k, btn) =>
      (btn.onclick = () => {
        edit({ legs: +k });
        audio.playAttach();
      }),
  );
  let before: Design | undefined;
  function preview(k: Slider, n: number) {
    if (!before) before = d;
    d = validate({ ...d, [k]: n });
    pending = true;
    refresh();
  }
  function apply() {
    if (before) {
      const next = d;
      d = before;
      before = undefined;
      replace(next);
    }
  }
  document.querySelectorAll<HTMLInputElement>('input[type=range]').forEach((el) => {
    el.oninput = () => preview(el.id as Slider, el.valueAsNumber);
    el.onchange = apply;
  });
  input('name').onchange = () => edit({ name: input('name').value.trim() || '小兽' });
  by('undo').onclick = () => {
    if (undo.length) {
      redo.push(d);
      replace(undo.pop()!, false);
    }
  };
  by('redo').onclick = () => {
    if (redo.length) {
      undo.push(d);
      replace(redo.pop()!, false);
    }
  };
  by('reset').onclick = () => {
    replace(basic);
    pitch = 0.134;
    yaw = 0.75;
    zoom = 1;
  };
  by('roll').onclick = () => {
    const choice = <T>(xs: readonly T[]) => xs[Math.floor(Math.random() * xs.length)];
    const specimen = choice(specimens);
    replace({
      ...specimen,
      colour: Math.floor(Math.random() * palettes.length),
      pattern: Math.floor(Math.random() * coats.length),
      legs: choice(counts),
      length: 0.83 + Math.random() * 0.71,
      height: 0.78 + Math.random() * 0.51,
    });
    audio.playAttach();
  };
  by('sound').onclick = () => {
    const mute = audio.toggleMute();
    active(by('sound'), !mute);
    note(mute ? '已静音' : '音效已开启');
  };
  by('run').onclick = () => {
    playing = !playing;
    by('run').innerHTML = icon(playing ? 'stop' : 'play') + (playing ? '停下' : '试走');
    by('run').setAttribute('aria-label', playing ? '停下' : '试走');
    by('run').title = playing ? '停下' : '试走';
  };
  by('speed').onclick = () => {
    rate = rate === 1 ? 0.5 : rate === 0.5 ? 1.5 : 1;
    by('speed').textContent = rate + '×';
  };
  by('rig').onclick = () => {
    rig = !rig;
    active(by('rig'), rig);
  };
  function saveFile(file: Blob, suffix: string) {
    const a = document.createElement('a'),
      url = URL.createObjectURL(file);
    a.href = url;
    a.download = d.name + '.' + suffix;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
  by('photo').onclick = () => {
    card(canvas, { schema: 'monsterworld.studio/v1', creature: d }, genome(d))
      .then((blob) => saveFile(blob, 'png'))
      .catch(() => note('保存照片失败'));
    audio.playPhotoShutter();
  };
  const dialog = document.querySelector('dialog')!;
  by('save').onclick = () => {
    dialog.showModal();
  };
  const blob = (v: unknown) => new Blob([JSON.stringify(v, null, 2)], { type: 'application/json' });
  by('json').onclick = () => {
    saveFile(blob({ schema: 'monsterworld.studio/v1', creature: d }), 'json');
    dialog.close();
  };
  by('dna').onclick = () => {
    saveFile(blob(genome(d)), 'genome.json');
    dialog.close();
  };
  by('model').onclick = async () => {
    const prev = rig;
    rig = false;
    try {
      draw(performance.now(), false);
      saveFile(await stage.glb(), 'glb');
      dialog.close();
    } catch {
      dialog.close();
      note('模型导出失败');
    } finally {
      rig = prev;
    }
  };
  by('copy').onclick = async () => {
    const url = location.origin + location.pathname + '#dna=' + encodeURIComponent(JSON.stringify(d));
    try {
      await navigator.clipboard.writeText(url);
      dialog.close();
      note('造物链接已复制');
    } catch {
      window.prompt('复制造物链接', url);
    }
  };
  by('load').onclick = () => input('file').click();
  input('file').onchange = async () => {
    const file = input('file').files?.[0];
    if (!file) return;
    try {
      const imported = read(await recipe(file));
      await preload(imported);
      replace(imported);
      note('已导入作品');
    } catch {
      note('请选择工坊作品 JSON 或原始 PNG');
    } finally {
      input('file').value = '';
    }
  };
  const layout = matchMedia('(max-width:760px),(max-height:620px)');
  const placeSamples = () => {
    document.querySelector(layout.matches ? '.scroll' : 'aside')!.append(by('specimens'));
  };
  layout.addEventListener('change', placeSamples);
  placeSamples();
  const resize = () => stage.resize(canvas.clientWidth, canvas.clientHeight, Math.min(2, devicePixelRatio));
  new ResizeObserver(resize).observe(canvas);
  resize();
  canvas.ondragover = (e) => e.preventDefault();
  canvas.ondrop = (e) => {
    e.preventDefault();
    const k = e.dataTransfer?.getData('text/plain') as Organ;
    if (parts.includes(k)) organ(k, true);
  };
  const pointers = new Map<number, [number, number]>();
  let startY = 0,
    stand = 1,
    raise = false,
    pinch = 0;
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    if (painting && !e.shiftKey) {
      if (inkPointer < 0) {
        inkPointer = e.pointerId;
        stroke = [];
        stage.animal.coat.getBrush().prepare(stage.animal.coat.skin.data);
        paintAt(e);
      }
      return;
    }
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    startY = e.clientY;
    stand = d.height;
    coasting = 0;
    raise = pointers.size === 1 && stage.pick(e.clientX, e.clientY) === 'torso' && !e.shiftKey;
    if (pointers.size > 1) pinch = gap();
  };
  const gap = () => {
    const [a, b] = Array.from(pointers.values());
    return Math.hypot(a[0] - b[0], a[1] - b[1]);
  };
  const clamp = (v: number) => Math.max(0.65, Math.min(1.65, v));
  canvas.onpointermove = (e) => {
    if (inkPointer === e.pointerId) {
      paintAt(e);
      return;
    }
    const old = pointers.get(e.pointerId);
    if (!old) return;
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    if (pointers.size > 1) {
      const r = gap();
      zoom = clamp((zoom * pinch) / Math.max(1, r));
      pinch = r;
      return;
    }
    if (raise) preview('height', stand + (startY - e.clientY) * 0.004);
    else {
      coasting = -(e.clientX - old[0]) * 0.007;
      yaw += coasting;
      pitch = Math.max(0.025, Math.min(1.25, pitch + (e.clientY - old[1]) * 0.005));
    }
  };
  canvas.onpointerup =
    canvas.onpointercancel =
    canvas.onlostpointercapture =
      (e) => {
        if (inkPointer === e.pointerId) {
          inkPointer = -1;
          if (stroke.length) {
            edit({ paint: [...(d.paint ?? []), ...stroke] });
            // This stroke is already on the live field. Rebuild only on
            // topology changes, explicit undo or re-import.
            lastBuilt = JSON.stringify(d);
          }
          stroke = [];
          return;
        }
        pointers.delete(e.pointerId);
        apply();
        raise = false;
      };
  canvas.onwheel = (e) => {
    e.preventDefault();
    zoom = clamp(zoom * Math.exp(e.deltaY * 0.001));
  };
  window.onhashchange = async () => {
    if (location.hash.startsWith('#dna=')) {
      try {
        const imported = read(decodeURIComponent(location.hash.slice(5)));
        await preload(imported);
        replace(imported);
      } catch {
        note('这个造物链接无效');
      }
    }
  };
  window.onkeydown = (e) => {
    if (
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLSelectElement ||
      e.target instanceof HTMLButtonElement ||
      dialog.open
    )
      return;
    if (e.code === 'Space') {
      e.preventDefault();
      by('run').click();
    }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
      e.preventDefault();
      by(e.shiftKey ? 'redo' : 'undo').click();
    }
  };
  let lastBuilt = '',
    count = 0;
  function draw(now: number, schedule = true) {
    const dt = Math.max(0, Math.min((now - last) / 1000, 0.05));
    last = now;
    if (!painting) elapsed += dt * rate;
    if (!pointers.size) {
      coasting *= Math.exp(-dt * 10);
      yaw += coasting;
    }
    if (pending) {
      const draft = !!before;
      const signature = JSON.stringify(d) + (draft ? 'draft' : '');
      if (signature !== lastBuilt) stage.build(d, draft);
      lastBuilt = signature;
      pending = false;
    }
    if (!painting) moving += ((playing ? 1 : 0) - moving) * (1 - Math.exp(-dt * 14));
    const delta = painting ? 0 : dt * rate * 1.28 * moving;
    if (playing && !painting) actionTime += dt * rate;
    phase += delta;
    if (action === 'walk') travel += (delta * strideLength(d)) / duty(d);
    const q: Shot = {
      time: elapsed,
      cycles: phase,
      yaw,
      pitch,
      distance: stage.framing() * zoom,
      target: (hipHeight(d) + 0.125 + 0.41 * d.lift) * stage.model.scale.y,
      motion: moving,
      action,
      actionTime,
      travel,
      rig,
      look: 0.19 * Math.sin(yaw),
    };
    stage.animal.coat.mesh.material.wireframe = wire;
    count = stage.draw(q);
    by('state').textContent = painting ? '绘制中' : !playing ? '观察中' : count + ' 足着地';
    if (schedule) requestAnimationFrame(draw);
  }
  refresh();
  tab(requested ? 1 : 0);
  draw(last);
}
const diy =
  params.has('diy') || params.has('sample') || params.has('cinema') || location.hash.startsWith('#dna=');
const launch = diy ? main() : import('./roster').then((m) => m.run(canvas));
launch.catch((err) => {
  console.error(err);
  by('app').textContent = '启动失败，请检查是否安装依赖并启用 WebGL 2。';
});
