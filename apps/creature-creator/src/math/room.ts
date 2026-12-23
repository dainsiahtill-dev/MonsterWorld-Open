import { library } from '../../../../packages/creature-runtime/src/model';
import { modes, type Mode } from '../../../../packages/creature-runtime/src/actors';
import { Studio, Exhibit } from './stage';
import { cue, movieLength, clamp, chapters, frameBox, layerOf, layerIndex, type Layer } from './analysis';
import { createUI, glyph, select, el, input } from './ui';
import { native, parametric } from './specimens';
import { trace } from './signals';
import { panel } from './diagram';
import { overlay } from './overlay';
import { text, mint, gold, mist, line } from './drawing';
import { storyType } from './sequence';
import './room.css';

export async function openRoom(canvas: HTMLCanvasElement) {
  const root = createUI(canvas),
    screen = el('show');
  const world = new Studio(canvas, el<HTMLCanvasElement>('backdrop'), el<HTMLCanvasElement>('hud'));
  const catalog = await library();
  const p = new URLSearchParams(location.search);
  const names = new Map(catalog.actors.map((a) => [a.id, a.name]));
  names.set('DIY', '自由塑形');
  const pick = select('actor');
  pick.add(new Option('自由塑形 · IK', 'DIY'));
  for (const a of catalog.actors) pick.add(new Option(a.id + '  ' + a.name, a.id));
  const actions = select('mode');
  for (const [k, label] of modes) actions.add(new Option(label, k));
  const choices = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-count]'));
  const layers = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-layer]'));
  let layer = layerOf(p.get('view'));
  let mode: Mode = modes.find(([k]) => k === p.get('action'))?.[0] ?? 'walk';
  let active: Exhibit,
    field: Exhibit | undefined,
    film: Record<'four' | 'six' | 'eight' | 'spider', Exhibit> | undefined;
  let scanner = false;
  let token = 0,
    loading = false,
    play = p.get('pause') !== '1',
    time = 0,
    last = 0,
    rate = 1;
  let yaw = 1.21,
    pitch = 0.135,
    zoom = 1,
    height = 1,
    cut = 0.48,
    hair = true,
    angle = '',
    dirty = true;
  let hide = p.has('clean'),
    tipTimer = 0;
  function note(s: string) {
    el('tip').textContent = s;
    el('tip').hidden = false;
    clearTimeout(tipTimer);
    tipTimer = window.setTimeout(() => (el('tip').hidden = true), 3000);
  }
  function item() {
    return layer === 'field' && field ? field : active;
  }
  function duration() {
    return film ? movieLength : layer === 'field' ? 1 : item().s.duration(mode);
  }
  function address() {
    const q = new URLSearchParams({ math: '1' });
    if (film) q.set('film', '1');
    else {
      q.set('species', active.s.id);
      q.set('view', layer);
      q.set('action', mode);
      if (active.s.feet.length) q.set('legs', String(active.s.feet.length));
      if (height !== 1) q.set('height', String(height));
      if (layer === 'field' && field) q.set('sampleLegs', String(field.s.feet.length));
      if (layer === 'field') q.set('slice', String(cut));
      if (!hair) q.set('hair', '0');
    }
    if (hide) q.set('clean', '1');
    if (!play) q.set('pause', '1');
    if (!play) q.set('time', time.toFixed(4));
    return '?' + q;
  }
  function toggle(value: boolean) {
    play = value;
    el('play').innerHTML = glyph(play ? 'pause' : 'play');
    el('play').setAttribute('aria-label', play ? '暂停' : '播放');
    el('play').title = play ? '暂停 · 空格键' : '播放 · 空格键';
    dirty = true;
  }
  function refresh() {
    const a = item();
    pick.value = film ? 'C001' : a.s.id;
    if (a.s.field && mode === 'pose') mode = 'rest';
    actions.value = mode;
    for (const o of actions.options) o.disabled = !!a.s.field && o.value === 'pose';
    actions.disabled = !!film || layer === 'field';
    pick.disabled = !!film;
    input('time').disabled = layer === 'field' && !film;
    for (const id of ['play', 'prev', 'next', 'rate'])
      el<HTMLButtonElement>(id).disabled = layer === 'field' && !film;
    el('legs').hidden = !a.s.natural || !!film;
    for (const b of choices)
      b.setAttribute('aria-pressed', String(Number(b.dataset.count) === a.s.feet.length));
    for (const b of layers) b.setAttribute('aria-pressed', String(b.dataset.layer === layer));
    for (const b of root.querySelectorAll<HTMLButtonElement>('[data-view]'))
      b.setAttribute('aria-pressed', String(b.dataset.view === angle));
    el('layers').hidden = !!film;
    el('story').hidden = !film;
    el('angle').hidden = !!film;
    el('record').setAttribute('aria-pressed', String(!!film));
    el('record').querySelector('span')!.textContent = film ? '结束演示' : '实机演示';
    el('record').setAttribute('aria-label', film ? '结束演示' : '播放实机演示');
    root.classList.toggle('stealth', hide);
    const opt = el('step');
    opt.replaceChildren();
    if (!film) {
      if (layer === 'field' || (layer === 'ik' && a.s.field)) {
        const slice = layer === 'field';
        opt.innerHTML =
          '<label for="viz-slide">' +
          (slice ? '剖面' : '站高') +
          '</label><input id="viz-slide" type="range" step=".01"><output></output>';
        const input = opt.querySelector('input')!,
          out = opt.querySelector('output')!;
        input.min = slice ? '-.68' : '.68';
        input.max = slice ? '.68' : '1.36';
        input.value = String(slice ? cut : height);
        out.textContent = input.valueAsNumber.toFixed(2);
        input.oninput = () => {
          out.textContent = input.valueAsNumber.toFixed(2);
          if (slice) {
            scanner = false;
            cut = input.valueAsNumber;
            dirty = true;
            opt.querySelector('button')!.textContent = '扫描';
          }
        };
        input.onchange = () => {
          if (!slice) void change('DIY', a.s.feet.length, input.valueAsNumber);
        };
        if (slice) {
          const scan = document.createElement('button');
          scan.textContent = scanner ? '停止' : '扫描';
          scan.onclick = () => {
            scanner = !scanner;
            scan.textContent = scanner ? '停止' : '扫描';
          };
          opt.append(scan);
        }
      } else if (layer === 'fur' && a.s.fur) {
        const b = document.createElement('button');
        b.textContent = hair ? '隐藏绒毛' : '显示绒毛';
        b.onclick = () => {
          hair = !hair;
          refresh();
        };
        opt.append(b);
      } else if (layer === 'ik' && !a.s.field) {
        const b = document.createElement('button');
        b.textContent = '用自由塑形试 IK';
        b.onclick = () => void change('DIY', 4);
        opt.append(b);
      } else if (layer === 'weights') {
        const b = document.createElement('button');
        b.textContent = '轮换骨骼';
        b.onclick = () => {
          const { probe } = a.view;
          const i = probe.weights.findIndex((w) => w.id === probe.active);
          const entry = probe.weights[(i + 1) % probe.weights.length];
          if (entry) probe.active = entry.id;
          dirty = true;
        };
        opt.append(b);
      }
    }
    opt.hidden = !opt.childElementCount;
    dirty = true;
    if (active) history.replaceState(null, '', address());
  }
  function reset() {
    yaw = 1.21;
    pitch = 0.135;
    zoom = 1;
    angle = '';
    dirty = true;
  }
  function start(text: string) {
    loading = true;
    el('wait').textContent = text;
    el('wait').hidden = false;
    return ++token;
  }
  function finish(id: number) {
    if (id === token) {
      loading = false;
      el('wait').hidden = true;
      last = performance.now();
      refresh();
    }
  }
  function ready(a: Exhibit, m: Mode) {
    if (a.s.feet.length) trace(a.s, m);
  }
  async function change(id: string, n = 0, h = height) {
    const ticket = start('正在装配 ' + names.get(id) + '…');
    try {
      await new Promise<void>((r) => requestAnimationFrame(() => r()));
      if (ticket !== token) return;
      const s = id === 'DIY' ? await parametric(n, h) : await native(id, n);
      if (ticket !== token) {
        s.dispose();
        return;
      }
      const fresh = new Exhibit(s, names.get(id)!);
      if (active !== undefined && active.s.id !== id) reset();
      if (layer === 'field' && id !== 'DIY') layer = 'gait';
      if (layer === 'field' && field && active?.s.id !== 'DIY' && id === 'DIY') {
        field.dispose();
        field = fresh;
      } else {
        if (field) {
          field.dispose();
          field = undefined;
        }
        active?.dispose();
        active = fresh;
      }
      if (id === 'DIY') height = h;
      if (s.field && mode === 'pose') mode = 'rest';
      time = 0;
    } catch (e) {
      if (ticket !== token) return;
      if (!active) throw e;
      note(e instanceof Error ? e.message : '装配失败，请重试');
    } finally {
      if (active) finish(ticket);
    }
  }
  async function switchLayer(next: Layer) {
    if (film || loading) return;
    if (next === 'field' && !active.s.field && !field) {
      const ticket = start('生成连续曲面…');
      try {
        const requested = Number(p.get('sampleLegs'));
        const s = await parametric(
          [2, 4, 6, 8].includes(requested) ? requested : active.s.feet.length || 4,
          height,
        );
        p.delete('sampleLegs');
        if (ticket !== token) {
          s.dispose();
          return;
        }
        field = new Exhibit(s, '自由塑形');
      } catch {
        note('无法载入场样本');
        return;
      } finally {
        finish(ticket);
      }
    }
    scanner = false;
    if (next === 'field') {
      yaw = 0.99;
      pitch = 0.14;
      zoom = 1;
    }
    if (layer === 'field' && next !== 'field') reset();
    layer = next;
    refresh();
  }
  let saved: { t: number; playing: boolean; rate: number } | undefined;
  async function movie() {
    if (loading) return;
    if (film) {
      for (const a of Object.values(film)) a.dispose();
      film = undefined;
      time = saved?.t ?? 0;
      rate = saved?.rate ?? 1;
      select('rate').value = String(rate);
      toggle(saved?.playing ?? true);
      refresh();
      return;
    }
    const seq = start('准备四足与八足骨架…');
    const staged: Exhibit[] = [];
    const make = async (id: string, n: number) => {
      const a = new Exhibit(await native(id, n), names.get(id)!);
      staged.push(a);
      return a;
    };
    try {
      const four = await make('C001', 4);
      const six = await make('C001', 6);
      const eight = await make('C001', 8);
      const spider = await make('F015', 4);
      ready(eight, 'walk');
      saved = { t: time, playing: play, rate };
      film = { four, six, eight, spider };
      time = 0;
      rate = 1;
      select('rate').value = '1';
      toggle(true);
    } catch (e) {
      for (const a of staged) a.dispose();
      note('演示构建失败');
      console.error(e);
    } finally {
      finish(seq);
    }
  }
  function draw() {
    if (!active) return;
    const story = film && cue(time);
    const a = story ? film![story.specimen] : item();
    if (story && pick.value !== a.s.id) pick.value = a.s.id;
    if (story && actions.value !== 'walk') actions.value = 'walk';
    const kind = story?.layer ?? layer;
    const m = story ? 'walk' : mode;
    const t = story?.tempoTime ?? time;
    const w = screen.clientWidth,
      h = screen.clientHeight;
    if (!w || !h) return;
    const b = frameBox(w, h, kind === 'beauty');
    const { u, vw, vh } = b;
    const turn = story?.yaw ?? yaw;
    if (kind === 'gait') ready(a, m);
    if (kind === 'field') a.s.play('rest', 0);
    else a.s.play(m, t);
    world.size(b, Math.min(devicePixelRatio || 1, 2));
    world.mount(a);
    const c = world.draw(
      kind,
      turn,
      story ? (story.layer === 'beauty' ? 0.18 : 0.13) : pitch,
      story ? story.zoom * (b.tall ? 1 : 1.12) : zoom,
      cut,
      story ? true : hair,
      story?.detail,
    );
    overlay(c, b, world, a, kind, m, t, turn);
    panel(c, b, a, kind, m, t, turn, !!story);
    if (story) storyType(c, b, story, a.s.joints.length);
    else if (kind !== 'beauty' || !hide) {
      const d = 23 * u,
        x = w < 488 ? 12 : d,
        y = d + 8 * u;
      line(c, x, y - 6 * u, x, y + 6 * u, gold, 2.4 * u);
      text(
        c,
        (a.s.id === 'DIY' ? 'SDF' : a.s.id) + '   /   ' + a.name,
        x + 12 * u,
        y,
        15 * u,
        '#e3f4e6',
        'left',
        650,
      );
      const compact = w < 488 && (!el('step').hidden || kind === 'field');
      text(
        c,
        (a.s.feet.length ? a.s.feet.length + ' 足   ·   ' : '') +
          a.s.joints.length +
          ' 骨' +
          (compact ? '' : '   ·   ' + (kind === 'field' ? '绑定姿态' : modes.find(([k]) => m === k)?.[1])),
        x + 12 * u,
        y + 25 * u,
        13 * u,
        mist,
        'left',
      );
    }
    const seconds = duration(),
      frac = clamp(time / seconds);
    input('time').value = String(Math.round(frac * 10000));
    el('clock').textContent = kind === 'field' ? '静止剖面' : time.toFixed(2) + ' / ' + seconds.toFixed(2);
    dirty = false;
  }
  function tick(now: number) {
    const dt = Math.max(0, Math.min(0.08, (now - last) / 1000));
    last = now;
    if (!loading && active && !film && layer === 'field' && scanner) {
      cut = Math.round((cut - 0.25 * dt) * 1000) / 1000;
      if (cut < -0.68) cut = 0.68;
      input('slide').value = String(cut);
      el('step').querySelector('output')!.textContent = cut.toFixed(2);
      dirty = true;
    }
    if (!loading && active && (film || layer !== 'field') && play) {
      time = (time + dt * rate) % duration();
      dirty = true;
    }
    if (dirty) draw();
    requestAnimationFrame(tick);
  }
  function seek(value: number) {
    toggle(false);
    time = clamp(value, 0, duration());
    draw();
  }
  function step(dir: number) {
    const a = item().s;
    const n =
      (film
        ? movieLength * 30
        : mode === 'walk' || mode === 'run'
          ? a.clock(mode === 'run', []).samples
          : 0) || Math.round(30 * duration());
    seek(time + (dir * duration()) / n);
  }
  actions.onchange = () => {
    mode = actions.value as Mode;
    time = 0;
    refresh();
  };
  pick.onchange = () => void change(pick.value);
  for (const b of choices)
    b.onclick = () => {
      if (item().s.feet.length !== Number(b.dataset.count)) void change(item().s.id, +b.dataset.count!);
    };
  for (const b of layers) b.onclick = () => void switchLayer(layerOf(b.dataset.layer!));
  el('play').onclick = () => toggle(!play);
  el('next').onclick = () => step(1);
  el('prev').onclick = () => step(-1);
  input('time').oninput = () => seek(input('time').valueAsNumber * 0.0001 * duration());
  select('rate').onchange = () => {
    rate = +select('rate').value;
  };
  el('record').onclick = el('close').onclick = () => void movie();
  el('reset').onclick = () => {
    reset();
    refresh();
  };
  for (const b of root.querySelectorAll<HTMLButtonElement>('[data-view]'))
    b.onclick = () => {
      angle = b.dataset.view!;
      yaw = angle === 'front' ? 0 : Math.PI / 2;
      pitch = angle === 'top' ? 1.5 : 0.06;
      zoom = 1;
      refresh();
    };
  el('clean').onclick = el('exit').onclick = () => {
    hide = !hide;
    refresh();
  };
  el('share').onclick = async () => {
    const url = new URL(address(), location.href).href;
    try {
      await navigator.clipboard.writeText(url);
      note('演示链接已复制');
    } catch {
      history.replaceState(null, '', url);
      note('请复制地址栏中的链接');
    }
  };
  el('still').onclick = () => {
    draw();
    world.capture().toBlob((blob) => {
      if (!blob) return;
      const link = document.createElement('a');
      link.download =
        'MW-' + (film ? 'C001-film' : item().s.id + '-' + layer) + '-' + time.toFixed(2) + '.png';
      link.href = URL.createObjectURL(blob);
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 3000);
    });
  };
  window.addEventListener('keydown', (e) => {
    if (!active || e.altKey || e.ctrlKey || e.metaKey || e.target instanceof HTMLSelectElement) return;
    if (e.key === 'Escape') {
      if (hide) el('exit').click();
      else if (film) void movie();
      return;
    }
    if (e.key.toLowerCase() === 'h') el('clean').click();
    if (e.code === 'Space') {
      e.preventDefault();
      el('play').click();
    }
    if (['ArrowLeft', 'ArrowRight'].includes(e.key) && !(e.target instanceof HTMLInputElement)) {
      e.preventDefault();
      step(e.key === 'ArrowLeft' ? -1 : 1);
    }
    if (/^[1-9]$/.test(e.key)) void switchLayer(chapters[+e.key - 1][0]);
  });
  interactions(
    canvas,
    (x, y) => {
      if (hide && film) {
        hide = false;
        refresh();
        return;
      }
      if (!film && ['focus', 'weights', 'mesh'].includes(layer)) {
        if (!world.pick(x, y)) note('请点在身体表面');
        dirty = true;
      } else if (hide) {
        hide = false;
        refresh();
      }
    },
    (x, y, k) => {
      if (film) return;
      angle = '';
      yaw -= x * 0.007;
      pitch = clamp(pitch + y * 0.006, -0.015, 1.51);
      zoom = clamp(zoom * k, 0.46, 1.8);
      dirty = true;
    },
  );
  new ResizeObserver(() => (dirty = true)).observe(screen);
  document.addEventListener('visibilitychange', () => {
    last = performance.now();
    dirty = true;
  });
  const id = names.has(p.get('species') ?? '') ? p.get('species')! : 'C001';
  const requested = Number(p.get('legs'));
  const n = [2, 4, 6, 8].includes(requested) ? requested : id === 'C001' ? 8 : 0;
  cut = clamp(Number(p.get('slice') ?? cut) || 0, -0.68, 0.68);
  hair = p.get('hair') !== '0';
  const opening = layer;
  layer = 'gait';
  await change(id, n, clamp(Number(p.get('height')) || 1, 0.68, 1.36));
  await switchLayer(opening);
  if (p.has('film')) await movie();
  time = clamp(Number(p.get('time')) || 0, 0, duration());
  toggle(p.get('pause') !== '1');
  refresh();
  draw();
  if (p.has('inspect'))
    Object.defineProperty(window, 'mathRoom', {
      value: {
        seek,
        capture: () => world.capture(),
        world,
        change,
        switchLayer,
        get specimen() {
          return film ? film[cue(time).specimen] : item();
        },
        get time() {
          return time;
        },
        get layer() {
          return layer;
        },
        get loading() {
          return loading;
        },
        get movie() {
          return !!film;
        },
        get duration() {
          return duration();
        },
      },
    });
  last = performance.now();
  requestAnimationFrame(tick);
}
function interactions(
  c: HTMLCanvasElement,
  click: (x: number, y: number) => void,
  drag: (x: number, y: number, k: number) => void,
) {
  const pointers = new Map<number, { x: number; y: number }>();
  let motion = 0;
  c.onpointerdown = (e) => {
    c.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    motion = pointers.size === 1 ? 0 : 10;
  };
  c.onpointermove = (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const x = e.clientX - p.x,
      y = e.clientY - p.y;
    motion += Math.abs(x) + Math.abs(y);
    if (pointers.size === 1) drag(x, y, 1);
    else {
      const q = Array.from(pointers.values()).find((v) => v !== p)!;
      drag(
        0,
        0,
        Math.hypot(p.x - q.x, p.y - q.y) / Math.max(1, Math.hypot(e.clientX - q.x, e.clientY - q.y)),
      );
    }
    p.x = e.clientX;
    p.y = e.clientY;
  };
  c.onpointerup = (e) => {
    if (motion < 5 && pointers.has(e.pointerId)) {
      const rect = c.getBoundingClientRect();
      click(e.clientX - rect.left, e.clientY - rect.top);
    }
    pointers.delete(e.pointerId);
  };
  c.onpointercancel = c.onlostpointercapture = (e) => pointers.delete(e.pointerId);
  c.ondblclick = () => el('reset').click();
  c.onwheel = (e) => {
    e.preventDefault();
    drag(0, 0, Math.exp(e.deltaY * 0.001));
  };
}
