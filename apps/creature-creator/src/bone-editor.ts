import * as T from 'three';
import {
  blank,
  limits,
  isRest,
  neutral,
  type Structure,
  clamp,
} from '../../../packages/creature-runtime/src/structure';
import type { RosterModel } from '../../../packages/creature-runtime/src/model';

type Global = keyof typeof limits;
type Handle = { index: number; leg: boolean; side: number; x: number; y: number; point: T.Vector3 };
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const inp = (id: string) => el<HTMLInputElement>(id);
const axes = ['横移', '高低', '前后'];
const captions = { length: '躯干长度', depth: '躯干宽度', height: '站立高度', stance: '左右站距' };
const keys = Object.keys(limits) as Global[];
const slider = (id: string, name: string, min: number, max: number, step: number) =>
  `<label for="${id}"><span>${name}</span><output></output></label><input type="range" id="${id}" min="${min}" max="${max}" step="${step}">`;
export const bonePanel = `
<section class="shape" hidden>
 <div class="shapeBar"><button id="stepBack">撤销</button><button id="stepForward">重做</button><button id="resetShape">还原骨架</button></div>
 <div class="switch" id="legLayout" aria-label="成对支撑足数量">${[2, 4, 6, 8].map((n) => '<button data-support="' + n + '">' + n + ' 足</button>').join('')}</div>
 <div class="label">整体比例 <small id="support"></small></div>
 <div class="proportions">${keys.map((k) => '<div id="wrap-' + k + '">' + slider('frame-' + k, captions[k], limits[k][0], limits[k][1], 0.01) + '</div>').join('')}</div>
 <div class="label">局部调整 <button id="resetPin">复位选中点</button></div>
 <select id="pin" aria-label="选择骨骼"></select>
 <div id="pinSliders">${axes.map((name, i) => slider('axis-' + i, name, -0.22, 0.22, 0.005)).join('')}</div>
 <div id="shapeNotice" role="status"></div>
 <p>拖动金色脊柱点调整轮廓，青色足点成对移动。拖动空白处旋转，按住 Shift 可穿过控制点旋转。</p>
</section>`;
export function boneEditor(
  canvas: HTMLCanvasElement,
  camera: T.PerspectiveCamera,
  commit: (s: Structure) => void,
  setAngle: (key: string) => void,
  play: (yes: boolean) => void,
) {
  const layer = document.createElement('canvas');
  layer.id = 'pinLayer';
  canvas.after(layer);
  const ctx = layer.getContext('2d')!;
  const pin = el<HTMLSelectElement>('pin');
  const controls = el('shapeControls');
  let actor: RosterModel,
    current = neutral(),
    before: Structure[] = [],
    after: Structure[] = [];
  let open = false,
    live = false,
    draft: Structure | undefined,
    index = 4,
    leg = false;
  let handles: Handle[] = [];
  let gesture:
    | { handle: Handle; id: number; x: number; y: number; scale: number; right: T.Vector3; up: T.Vector3 }
    | undefined;
  const value = () => draft ?? current;
  const out = (i: HTMLInputElement) => i.previousElementSibling!.querySelector('output')!;
  function render() {
    if (!actor) return;
    const d = value();
    const usable = Math.max(actor.legs.length, actor.frame.legs.length) / 2;
    if (pin.options.length !== 10 + usable) {
      pin.replaceChildren(
        ...current.spine.map((_, i) => new Option('脊柱  ·  ' + String(i + 1).padStart(2, '0'), 's' + i)),
        ...Array.from(
          { length: usable },
          (_, i) =>
            new Option(
              (i >= actor.frame.legs.length / 2 ? '新增' : '原生') + ' · 第 ' + (i + 1) + ' 对支撑足',
              'l' + i,
            ),
        ),
      );
    }
    const disabled = new Set(
      actor.frame.legs.filter((v) => !actor.legs.some((k) => k.bone === v.feet[0])).map((l) => l.pair),
    );
    if (leg && (index >= usable || disabled.has(index))) {
      leg = false;
      index = 4;
    }
    const target = leg ? d.limbs[index] : d.spine[index];
    pin.value = (leg ? 'l' : 's') + index;
    for (const key of keys) {
      const i = inp('frame-' + key);
      i.value = String(d[key]);
      out(i).textContent = Math.round(d[key] * 100) + '%';
    }
    for (let n = 0; n < 3; n++) {
      const i = inp('axis-' + n),
        range = leg ? 0.15 : 0.22;
      i.previousElementSibling!.querySelector('span')!.textContent = leg
        ? ['足部外展', '膝节前后', '落足前后'][n]
        : axes[n];
      i.min = String(-range);
      i.max = String(range);
      i.value = String(target[n]);
      const length = target[n] * actor.frame.axial;
      out(i).textContent = (length > 0 ? '+' : '') + length.toFixed(2);
    }
    el<HTMLButtonElement>('stepBack').disabled = !before.length;
    el<HTMLButtonElement>('stepForward').disabled = !after.length;
    el<HTMLButtonElement>('resetShape').disabled = isRest(current) && !current.support;
    const feet = actor.legs.length;
    el('legLayout').hidden = !actor.frame.legs.length;
    for (const button of document.querySelectorAll<HTMLButtonElement>('[data-support]'))
      button.setAttribute('aria-pressed', String(Number(button.dataset.support) === feet));
    el('support').textContent = feet
      ? feet + ' 足 · ' + actor.motion.rig.header.boneCount + ' 骨'
      : '无支撑足链';
    for (const item of pin.options)
      item.disabled = item.value[0] === 'l' && disabled.has(+item.value.slice(1));
    el('shapeNotice').textContent = [...new Set(actor.draft?.cuts ?? actor.warnings)].join(' · ');
    el('poseTest').textContent = live ? '继续调整' : '试走';
    layer.hidden = !open || live;
    controls.hidden = !open;
  }
  function toggle(yes: boolean) {
    live = yes;
    actor.editing = open && !live;
    play(yes);
    render();
  }
  function cancel() {
    gesture = undefined;
    draft = undefined;
    actor?.clearPreview();
    render();
  }
  function apply(d: Structure, history?: { from: Structure[]; to: Structure[] }) {
    if (!actor) return;
    if (JSON.stringify(d) === JSON.stringify(current)) {
      cancel();
      return;
    }
    try {
      commit(d);
    } catch (e) {
      cancel();
      el('shapeNotice').textContent = e instanceof Error ? e.message : '无法建立连续表面';
      return;
    }
    // A newly fitted organ can make an older pose unsafe. Only advance
    // history after the mesh and its attachments have committed together.
    if (history) {
      history.from.pop();
      history.to.push(current);
    } else {
      before.push(current);
      if (before.length > 36) before.shift();
      after = [];
    }
    current = actor.structure;
    cancel();
  }
  function preview(d: Structure) {
    if (live) toggle(false);
    draft = d;
    actor.preview(d);
    render();
  }
  const round = (v: number, bound: number) => clamp(Math.round(v * 1000) / 1000, -bound, bound);
  function beginSlider(id: string, set: (s: Structure, n: number) => void) {
    const input = inp(id);
    input.oninput = () => {
      if (!actor) return;
      const d = structuredClone(current);
      set(d, input.valueAsNumber);
      preview(d);
    };
    input.onchange = () => {
      if (draft) apply(draft);
    };
  }
  for (const k of keys) beginSlider('frame-' + k, (s, n) => (s[k] = n));
  for (let j = 0; j < 3; j++) beginSlider('axis-' + j, (s, n) => ((leg ? s.limbs : s.spine)[index][j] = n));
  pin.onchange = () => {
    leg = pin.value[0] === 'l';
    index = Number(pin.value.slice(1));
    if (live) toggle(false);
    render();
  };
  el('stepBack').onclick = () => {
    if (before.length) apply(before.at(-1)!, { from: before, to: after });
  };
  el('stepForward').onclick = () => {
    if (after.length) apply(after.at(-1)!, { from: after, to: before });
  };
  el('resetPin').onclick = () => {
    const d = structuredClone(current);
    (leg ? d.limbs : d.spine)[index] = blank();
    apply(d);
  };
  el('resetShape').onclick = () => {
    index = 4;
    leg = false;
    apply(neutral());
  };
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-support]')) {
    b.onclick = () => {
      if (!actor || Number(b.dataset.support) === actor.legs.length) return;
      const d = structuredClone(current);
      if (Number(b.dataset.support) === actor.frame.legs.length) delete d.support;
      else d.support = +b.dataset.support!;
      index = 4;
      leg = false;
      apply(d);
    };
  }
  el('poseTest').onclick = () => toggle(!live);
  for (const key of ['side', 'front', 'top']) el(key).onclick = () => setAngle(key);
  function project(v: T.Vector3, i: number, isLeg: boolean, side: number, w: number, h: number) {
    const p = v.clone().applyMatrix4(actor.group.matrixWorld).project(camera);
    return { x: (p.x + 1) * 0.5 * w, y: (1 - p.y) * 0.5 * h, index: i, side, leg: isLeg, point: v };
  }
  return {
    get opened() {
      return open;
    },
    get posing() {
      return live;
    },
    reset(next: RosterModel) {
      actor = next;
      before = [];
      after = [];
      current = next.structure;
      index = 4;
      leg = false;
      live = false;
      actor.editing = open;
      handles = [];
      const pairs = new Set(actor.frame.legs.map((l) => l.pair));
      pin.replaceChildren(
        ...current.spine.map((_, i) => new Option('脊柱  ·  ' + String(i + 1).padStart(2, '0'), 's' + i)),
        ...[...pairs].sort().map((i) => new Option('第 ' + (i + 1) + ' 对支撑足', 'l' + i)),
      );
      el('support').textContent = pairs.size ? actor.frame.legs.length + ' 足 · 左右联动' : '无支撑足链';
      el('wrap-height').hidden = el('wrap-stance').hidden = !pairs.size;
      cancel();
    },
    open(yes: boolean) {
      open = yes;
      live = false;
      if (actor) {
        actor.editing = yes;
        cancel();
      } else {
        layer.hidden = true;
        controls.hidden = true;
      }
    },
    test() {
      if (open && !live) toggle(true);
    },
    update() {
      if (!open || live || !actor) return;
      const w = canvas.clientWidth,
        h = canvas.clientHeight,
        dpr = Math.min(2, devicePixelRatio);
      if (w <= 0 || h <= 0) return;
      if (layer.width !== Math.round(w * dpr) || layer.height !== Math.round(h * dpr)) {
        layer.width = Math.round(w * dpr);
        layer.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      handles = actor.handles.map((p, i) => project(p, i, false, 0, w, h));
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#ffec9ae8';
      ctx.shadowBlur = 2;
      ctx.shadowColor = '#241709';
      ctx.beginPath();
      handles.forEach((v) => ctx.lineTo(v.x, v.y));
      ctx.stroke();
      ctx.shadowBlur = 0;
      for (const { pair, side, point } of actor.legHandles)
        handles.push(project(point, pair, true, side, w, h));
      for (const v of handles) {
        const chosen = v.index === index && leg === v.leg;
        const r = chosen ? 7 : 4.7;
        ctx.beginPath();
        ctx.arc(v.x, v.y, r, 0, Math.PI * 2);
        ctx.fillStyle = v.leg ? '#73ffe3' : '#ffda67';
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = '#183e37';
        ctx.stroke();
        if (chosen) {
          ctx.lineWidth = 2;
          ctx.strokeStyle = 'white';
          ctx.beginPath();
          ctx.arc(v.x, v.y, 10, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    },
    down(e: PointerEvent) {
      if (!open || live || !actor || e.shiftKey) return false;
      if (gesture) return true;
      const rect = canvas.getBoundingClientRect(),
        x = e.clientX - rect.left,
        y = e.clientY - rect.top;
      const dist = (q: Handle) => Math.hypot(q.x - x, q.y - y);
      const item = handles.slice().sort((a, b) => dist(a) - dist(b))[0];
      if (!item || dist(item) > (e.pointerType === 'touch' ? 20 : 12)) return false;
      const local = item.point
        .clone()
        .applyMatrix4(actor.group.matrixWorld)
        .applyMatrix4(camera.matrixWorldInverse);
      const scale =
        (2 * -local.z * Math.tan((camera.fov * Math.PI) / 360)) /
        (rect.height * actor.scale * actor.frame.axial);
      gesture = {
        handle: item,
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        scale,
        right: new T.Vector3().setFromMatrixColumn(camera.matrixWorld, 0),
        up: new T.Vector3().setFromMatrixColumn(camera.matrixWorld, 1),
      };
      index = item.index;
      leg = item.leg;
      render();
      return true;
    },
    move(e: PointerEvent) {
      if (!gesture || gesture.id !== e.pointerId) return false;
      const { x, y, right, up, scale, handle } = gesture;
      const delta = right
        .clone()
        .multiplyScalar(e.clientX - x)
        .addScaledVector(up, y - e.clientY)
        .multiplyScalar(scale);
      const d = structuredClone(current);
      if (leg) {
        const o = d.limbs[index];
        o[0] = round(o[0] + delta.x * handle.side, 0.15);
        o[2] = round(o[2] + delta.z, 0.15);
      } else {
        for (let i = 0; i < 3; i++)
          d.spine[index][i] = round(d.spine[index][i] + delta.getComponent(i), 0.22);
      }
      preview(d);
      return true;
    },
    up(e: PointerEvent) {
      if (!gesture || gesture.id !== e.pointerId) return;
      if (e.type === 'pointerup' && draft) apply(draft);
      else cancel();
    },
  };
}
