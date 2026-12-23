import * as T from 'three';
import { FlatBVH } from '../../../packages/engine-math/src/FlatBVH';
import { posed } from '../../../packages/creature-runtime/src/skin';
import {
  blank,
  limits,
  isRest,
  neutral,
  type Structure,
  clamp,
} from '../../../packages/creature-runtime/src/structure';
import {
  clampBodyMove,
  cloneSpineGraph,
  defaultSpineGraph,
  dragSpineNode,
  extendSpineTip,
  insertSpineNode,
  MAX_SPINE_NODES,
  MAX_SPINE_RADIUS,
  MIN_SPINE_NODES,
  MIN_SPINE_RADIUS,
  removeSpineNodeSpec,
  resizeSpineVertebra,
  retractSpineTip,
  spineHeadSide,
  spineLockReason,
  SPINE_OFFSET_LIMIT,
  type SpineDragMode,
  type SpineNodeSpec,
} from '../../../packages/creature-runtime/src/spine-graph';
import type { RosterModel } from '../../../packages/creature-runtime/src/model';
import { limbSectionHtml } from './limb-editor';

type Global = keyof typeof limits;
type HandleKind = 'spine' | 'leg' | 'tip-head' | 'tip-tail';
type Handle = {
  kind: HandleKind;
  index: number;
  leg: boolean;
  side: number;
  x: number;
  y: number;
  point: T.Vector3;
  radius: number;
  locked?: boolean;
};

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const inp = (id: string) => el<HTMLInputElement>(id);
const sel = (id: string) => el<HTMLSelectElement>(id);
const axes = ['横移', '高低', '前后'];
const captions = { length: '躯干长度', depth: '躯干宽度', height: '站立高度', stance: '左右站距' };
const keys = Object.keys(limits) as Global[];
const slider = (id: string, name: string, min: number, max: number, step: number) =>
  `<label for="${id}"><span>${name}</span><output></output></label><input type="range" id="${id}" min="${min}" max="${max}" step="${step}">`;

export const bonePanel = `
<section class="shape" hidden>
 <div class="shapeBar"><button id="stepBack">撤销</button><button id="stepForward">重做</button><button id="resetShape">还原骨架</button></div>
 <div class="switch" id="legLayout" aria-label="成对支撑足数量">${[2, 4, 6, 8].map((n) => '<button data-support="' + n + '">' + n + ' 足</button>').join('')}</div>
 <div class="label">自由脊柱 <small id="spineCount">10 节</small></div>
 <div class="spineTools">
  <button id="spineAdd" title="在当前节后插入一节脊柱">插节</button>
  <button id="spineRemove" title="删除当前脊柱节（足根锁定保护）">删节</button>
  <button id="extendHead" title="沿头端延伸一节脊柱">延头端</button>
  <button id="extendTail" title="沿尾端延伸一节脊柱">延尾端</button>
 </div>
 <div class="row spineModeRow">
  <select id="spineMode" aria-label="脊柱拖动模式">
   <option value="edit">单点微调</option>
   <option value="hinge">铰链弯曲</option>
   <option value="spring">弹簧联动</option>
  </select>
  <button id="toggleImplicit" aria-pressed="false" title="启用 WASM 隐式场实时连续重建">隐式场体表</button>
 </div>
 <div class="label">整体比例 <small id="support"></small></div>
 <div class="proportions">${keys.map((k) => '<div id="wrap-' + k + '">' + slider('frame-' + k, captions[k], limits[k][0], limits[k][1], 0.01) + '</div>').join('')}</div>
 <div id="wrap-bodyOffset" class="bodyOffsetRow"><small id="bodyOffsetReadout">躯干偏移 0.00 / 0.00</small><button id="resetBodyMove">归位躯干</button></div>
 <div class="label">局部调整 <button id="resetPin">复位选中点</button></div>
 <select id="pin" aria-label="选择骨骼"></select>
 <div id="wrap-radius">${slider('spineRadius', '当前节粗细', MIN_SPINE_RADIUS, MAX_SPINE_RADIUS, 0.02)}</div>
 <div id="pinSliders">${axes.map((name, i) => slider('axis-' + i, name, -SPINE_OFFSET_LIMIT, SPINE_OFFSET_LIMIT, 0.005)).join('')}</div>
 <div id="shapeNotice" role="status"></div>
 ${limbSectionHtml}
 <p>拖金色椎骨或首尾端锥延伸脊柱，双击脊柱插节，Alt+点删节，悬停滚轮调粗细；直接拖躯干表面调站高与前后位，按住 Shift 旋转。</p>
</section>`;

export interface HistoryBridge {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  undo(): void;
  redo(): void;
}

export function boneEditor(
  canvas: HTMLCanvasElement,
  camera: T.PerspectiveCamera,
  commit: (s: Structure, label?: string) => void,
  setAngle: (key: string) => void,
  play: (yes: boolean) => void,
  historyBridge?: HistoryBridge,
) {
  const layer = document.createElement('canvas');
  layer.id = 'pinLayer';
  canvas.after(layer);
  const ctx = layer.getContext('2d')!;
  const pin = el<HTMLSelectElement>('pin');
  const controls = el('shapeControls');

  // 3D vertebra & tip handle overlay attached directly to actor.group
  const gizmoGroup = new T.Group();
  gizmoGroup.name = 'mw-spine-gizmos';
  const ringGeo = new T.TorusGeometry(0.055, 0.013, 10, 20);
  const coreGeo = new T.OctahedronGeometry(0.03, 0);
  const tipGeo = new T.ConeGeometry(0.04, 0.11, 12);
  const legGeo = new T.SphereGeometry(0.036, 12, 10);
  const matNormal = new T.MeshStandardMaterial({
    color: 0xffd564,
    roughness: 0.4,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    opacity: 0.92,
  });
  const matSelected = new T.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xffc640,
    emissiveIntensity: 0.45,
    roughness: 0.25,
    depthTest: false,
    depthWrite: false,
  });
  const matLocked = new T.MeshStandardMaterial({
    color: 0xff8b62,
    roughness: 0.45,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    opacity: 0.9,
  });
  const matTip = new T.MeshStandardMaterial({
    color: 0xffa63d,
    emissive: 0x5c2c00,
    roughness: 0.35,
    depthTest: false,
    depthWrite: false,
  });
  const matLeg = new T.MeshStandardMaterial({
    color: 0x69ffe3,
    roughness: 0.35,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    opacity: 0.92,
  });
  const lineMat = new T.LineBasicMaterial({ color: 0xffec9a, depthTest: false, depthWrite: false });
  const spineLineGeo = new T.BufferGeometry();
  const spineLine = new T.Line(spineLineGeo, lineMat);
  spineLine.renderOrder = 100;
  gizmoGroup.add(spineLine);
  const vertebraMeshes: T.Mesh[] = [];
  const legMeshes: T.Mesh[] = [];
  const headTipMesh = new T.Mesh(tipGeo, matTip);
  const tailTipMesh = new T.Mesh(tipGeo, matTip);
  headTipMesh.renderOrder = tailTipMesh.renderOrder = 104;
  gizmoGroup.add(headTipMesh, tailTipMesh);

  let actor: RosterModel,
    current = neutral(),
    localBefore: Structure[] = [],
    localAfter: Structure[] = [];
  let open = false,
    live = false,
    draft: Structure | undefined,
    index = 4,
    leg = false;
  let hoveredHandle: Handle | undefined;
  let noticeOverride = '';
  let handles: Handle[] = [];
  let wheelTimer = 0;

  type DragGesture =
    | {
        mode: 'handle';
        handle: Handle;
        id: number;
        x: number;
        y: number;
        scale: number;
        right: T.Vector3;
        up: T.Vector3;
      }
    | {
        mode: 'tip';
        end: 'head' | 'tail';
        id: number;
        x: number;
        y: number;
        scale: number;
        right: T.Vector3;
        up: T.Vector3;
        axis: T.Vector3;
        accum: number;
      }
    | {
        mode: 'body';
        id: number;
        x: number;
        y: number;
        scale: number;
        right: T.Vector3;
        up: T.Vector3;
        moved: boolean;
      };
  let gesture: DragGesture | undefined;
  const raycaster = new T.Raycaster();

  const value = () => draft ?? current;
  const out = (i: HTMLInputElement) => i.previousElementSibling!.querySelector('output')!;

  function ensureGraph(d: Structure): SpineNodeSpec[] {
    if (d.spineGraph && d.spineGraph.length >= MIN_SPINE_NODES) return d.spineGraph;
    const base = defaultSpineGraph(actor ? actor.frame.spine.length : 10);
    for (let i = 0; i < Math.min(base.length, d.spine.length); i++) {
      base[i]!.offset = [d.spine[i]![0], d.spine[i]![1], d.spine[i]![2]];
    }
    d.spineGraph = base;
    return base;
  }

  function syncLegacySpine(d: Structure) {
    if (!d.spineGraph || d.spineGraph.length !== d.spine.length) return;
    for (let i = 0; i < d.spine.length; i++) {
      const o = d.spineGraph[i]!.offset;
      d.spine[i] = [clamp(o[0], -0.22, 0.22), clamp(o[1], -0.22, 0.22), clamp(o[2], -0.22, 0.22)];
    }
  }

  function syncGizmoGroup() {
    if (!actor) return;
    const visible = open && !live;
    gizmoGroup.visible = visible;
    if (!visible) return;
    if (gizmoGroup.parent !== actor.group) actor.group.add(gizmoGroup);

    const pts = actor.handles;
    const radii = actor.spineRadii;
    const locks = actor.spineLocks;
    const n = pts.length;
    const axial = actor.frame.axial;
    const baseSize = Math.max(0.45, Math.min(2.2, axial * 0.72));

    // Update spine polyline
    const lineCoords = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) pts[i]!.toArray(lineCoords, i * 3);
    spineLineGeo.setAttribute('position', new T.BufferAttribute(lineCoords, 3));
    spineLineGeo.computeBoundingSphere();

    // Update vertebra 3D rings
    while (vertebraMeshes.length < n) {
      const m = new T.Mesh(ringGeo, matNormal);
      m.renderOrder = 102;
      const core = new T.Mesh(coreGeo, matNormal);
      core.renderOrder = 103;
      m.add(core);
      gizmoGroup.add(m);
      vertebraMeshes.push(m);
    }
    const upY = new T.Vector3(0, 1, 0);
    const tangent = new T.Vector3();
    for (let i = 0; i < vertebraMeshes.length; i++) {
      const m = vertebraMeshes[i]!;
      m.visible = i < n;
      if (i >= n) continue;
      m.position.copy(pts[i]!);
      const prev = pts[Math.max(0, i - 1)]!;
      const next = pts[Math.min(n - 1, i + 1)]!;
      tangent.subVectors(next, prev);
      if (tangent.lengthSq() > 1e-8) {
        tangent.normalize();
        // Torus lies in XY plane; align its Z normal with tangent
        m.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), tangent);
      } else {
        m.quaternion.identity();
      }
      const rScale = baseSize * (radii[i] ?? 1);
      m.scale.set(rScale, rScale, baseSize);
      const isSel = !leg && i === index;
      const mat = isSel ? matSelected : locks[i] ? matLocked : matNormal;
      m.material = mat;
      (m.children[0] as T.Mesh).material = mat;
    }

    // Update head & tail extension tip cones
    if (n >= 2) {
      const { ascending } = spineHeadSide(actor.frame);
      const headIdx = ascending ? n - 1 : 0;
      const headNear = ascending ? n - 2 : 1;
      const tailIdx = ascending ? 0 : n - 1;
      const tailNear = ascending ? 1 : n - 2;
      const tipDist = Math.max(0.08, axial * 0.14);

      const hDir = pts[headIdx]!.clone().sub(pts[headNear]!);
      if (hDir.lengthSq() < 1e-8) hDir.set(0, 0, 1);
      else hDir.normalize();
      headTipMesh.visible = true;
      headTipMesh.position.copy(pts[headIdx]!).addScaledVector(hDir, tipDist);
      headTipMesh.quaternion.setFromUnitVectors(upY, hDir);
      headTipMesh.scale.setScalar(baseSize * 0.85);

      const tDir = pts[tailIdx]!.clone().sub(pts[tailNear]!);
      if (tDir.lengthSq() < 1e-8) tDir.set(0, 0, -1);
      else tDir.normalize();
      tailTipMesh.visible = true;
      tailTipMesh.position.copy(pts[tailIdx]!).addScaledVector(tDir, tipDist);
      tailTipMesh.quaternion.setFromUnitVectors(upY, tDir);
      tailTipMesh.scale.setScalar(baseSize * 0.85);
    } else {
      headTipMesh.visible = tailTipMesh.visible = false;
    }

    // Update cyan leg handle spheres
    const legs = actor.legHandles;
    while (legMeshes.length < legs.length) {
      const m = new T.Mesh(legGeo, matLeg);
      m.renderOrder = 103;
      gizmoGroup.add(m);
      legMeshes.push(m);
    }
    for (let i = 0; i < legMeshes.length; i++) {
      const m = legMeshes[i]!;
      m.visible = i < legs.length;
      if (i >= legs.length) continue;
      m.position.copy(legs[i]!.point);
      m.scale.setScalar(baseSize * (leg && legs[i]!.pair === index ? 1.25 : 0.9));
      m.material = leg && legs[i]!.pair === index ? matSelected : matLeg;
    }
  }

  function render() {
    if (!actor) return;
    const d = value();
    const graph = d.spineGraph;
    const spineLen = graph ? graph.length : d.spine.length;
    const usable = Math.max(actor.legs.length, actor.frame.legs.length) / 2;

    if (pin.options.length !== spineLen + usable) {
      pin.replaceChildren(
        ...Array.from(
          { length: spineLen },
          (_, i) => new Option('脊柱  ·  ' + String(i + 1).padStart(2, '0'), 's' + i),
        ),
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
      index = Math.min(4, spineLen - 1);
    }
    if (!leg && index >= spineLen) index = spineLen - 1;

    const target = leg ? d.limbs[index]! : graph ? graph[index]!.offset : d.spine[index]!;
    pin.value = (leg ? 'l' : 's') + index;

    el('spineCount').textContent =
      spineLen + ' 节' + (actor.isImplicitCore || d.implicitBody ? ' · 隐式场' : '');
    sel('spineMode').value = d.dragMode ?? 'edit';
    el('toggleImplicit').setAttribute('aria-pressed', String(Boolean(d.implicitBody || actor.isImplicitCore)));
    el<HTMLButtonElement>('spineAdd').disabled = spineLen >= MAX_SPINE_NODES;
    el<HTMLButtonElement>('extendHead').disabled = spineLen >= MAX_SPINE_NODES;
    el<HTMLButtonElement>('extendTail').disabled = spineLen >= MAX_SPINE_NODES;
    el<HTMLButtonElement>('spineRemove').disabled = leg || spineLen <= MIN_SPINE_NODES;

    const bo = d.bodyOffset ?? [0, 0, 0];
    el('bodyOffsetReadout').textContent =
      `躯干高度 ${(bo[1] >= 0 ? '+' : '') + (bo[1] * actor.frame.axial).toFixed(2)} · 前后 ${(bo[2] >= 0 ? '+' : '') + (bo[2] * actor.frame.axial).toFixed(2)}`;
    el<HTMLButtonElement>('resetBodyMove').disabled = bo[0] === 0 && bo[1] === 0 && bo[2] === 0;

    el('wrap-radius').hidden = leg;
    if (!leg) {
      const rInput = inp('spineRadius');
      const rVal = graph ? graph[index]!.radius : 1;
      rInput.value = String(rVal);
      out(rInput).textContent = rVal.toFixed(2) + '×';
    }

    for (const key of keys) {
      const i = inp('frame-' + key);
      i.value = String(d[key]);
      out(i).textContent = Math.round(d[key] * 100) + '%';
    }
    for (let n = 0; n < 3; n++) {
      const i = inp('axis-' + n),
        range = leg ? 0.15 : graph ? SPINE_OFFSET_LIMIT : 0.22;
      i.previousElementSibling!.querySelector('span')!.textContent = leg
        ? ['足部外展', '膝节前后', '落足前后'][n]!
        : axes[n]!;
      i.min = String(-range);
      i.max = String(range);
      i.value = String(target[n]);
      const length = target[n]! * actor.frame.axial;
      out(i).textContent = (length > 0 ? '+' : '') + length.toFixed(2);
    }

    el<HTMLButtonElement>('stepBack').disabled = historyBridge ? !historyBridge.canUndo : !localBefore.length;
    el<HTMLButtonElement>('stepForward').disabled = historyBridge ? !historyBridge.canRedo : !localAfter.length;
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

    const messages = [
      ...(noticeOverride ? [noticeOverride] : []),
      ...new Set(actor.draft?.cuts ?? actor.warnings),
    ];
    el('shapeNotice').textContent = messages.join(' · ');
    el('poseTest').textContent = live ? '继续调整' : '试走';
    layer.hidden = !open || live;
    controls.hidden = !open;
    syncGizmoGroup();
  }

  function toggle(yes: boolean) {
    live = yes;
    actor.editing = open && !live;
    const btn = el('poseTest');
    if (btn) {
      btn.setAttribute('aria-pressed', String(live));
      btn.textContent = live ? '停走' : '试走';
    }
    play(yes);
    render();
  }

  function cancel() {
    gesture = undefined;
    draft = undefined;
    actor?.clearPreview();
    render();
  }

  function apply(d: Structure, label = '骨架调整', history?: { from: Structure[]; to: Structure[] }) {
    if (!actor) return;
    noticeOverride = '';
    if (JSON.stringify(d) === JSON.stringify(current)) {
      cancel();
      return;
    }
    try {
      commit(d, label);
    } catch (e) {
      cancel();
      noticeOverride = e instanceof Error ? e.message : '无法建立连续表面';
      el('shapeNotice').textContent = noticeOverride;
      return;
    }
    if (!historyBridge) {
      if (history) {
        history.from.pop();
        history.to.push(current);
      } else {
        localBefore.push(current);
        if (localBefore.length > 36) localBefore.shift();
        localAfter = [];
      }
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

  function beginSlider(id: string, set: (s: Structure, n: number) => void, label: string) {
    const input = inp(id);
    input.oninput = () => {
      if (!actor) return;
      const d = structuredClone(current);
      set(d, input.valueAsNumber);
      preview(d);
    };
    input.onchange = () => {
      if (draft) apply(draft, label);
    };
  }

  for (const k of keys) beginSlider('frame-' + k, (s, n) => (s[k] = n), '整体比例');
  for (let j = 0; j < 3; j++) {
    beginSlider(
      'axis-' + j,
      (s, n) => {
        if (leg) s.limbs[index]![j] = n;
        else if (s.spineGraph) {
          s.spineGraph[index]!.offset[j] = n;
          syncLegacySpine(s);
        } else {
          s.spine[index]![j] = n;
        }
      },
      '微调控制点',
    );
  }
  beginSlider(
    'spineRadius',
    (s, n) => {
      const g = ensureGraph(s);
      g[index]!.radius = clamp(Math.round(n * 1000) / 1000, MIN_SPINE_RADIUS, MAX_SPINE_RADIUS);
    },
    '调整椎骨粗细',
  );

  sel('spineMode').onchange = () => {
    if (!actor) return;
    const d = structuredClone(current);
    d.dragMode = sel('spineMode').value as SpineDragMode;
    current = d;
    actor.structure = d;
    render();
  };

  el('toggleImplicit').onclick = () => {
    if (!actor) return;
    const d = structuredClone(current);
    ensureGraph(d);
    d.implicitBody = !d.implicitBody;
    apply(d, d.implicitBody ? '开启隐式场体表' : '关闭隐式场体表');
  };

  el('spineAdd').onclick = () => {
    if (!actor) return;
    const d = structuredClone(current);
    const g = ensureGraph(d);
    try {
      const after = leg ? Math.floor(g.length / 2) - 1 : Math.min(index, g.length - 2);
      const res = insertSpineNode(g, after, actor.frame);
      d.spineGraph = res.nodes;
      leg = false;
      index = res.index;
      apply(d, '插入脊柱节');
    } catch (e) {
      noticeOverride = e instanceof Error ? e.message : '无法插入脊柱节';
      render();
    }
  };

  el('spineRemove').onclick = () => {
    if (!actor || leg) return;
    const d = structuredClone(current);
    const g = ensureGraph(d);
    const res = removeSpineNodeSpec(g, index, actor.frame);
    if (res.warning) {
      noticeOverride = res.warning;
      render();
      return;
    }
    d.spineGraph = res.nodes;
    index = res.index;
    apply(d, '删除脊柱节');
  };

  el('extendHead').onclick = () => {
    if (!actor) return;
    const d = structuredClone(current);
    const g = ensureGraph(d);
    const res = extendSpineTip(g, 'head', actor.frame);
    if (res.warning) {
      noticeOverride = res.warning;
      render();
      return;
    }
    d.spineGraph = res.nodes;
    leg = false;
    index = res.index;
    apply(d, '延伸头端脊柱');
  };

  el('extendTail').onclick = () => {
    if (!actor) return;
    const d = structuredClone(current);
    const g = ensureGraph(d);
    const res = extendSpineTip(g, 'tail', actor.frame);
    if (res.warning) {
      noticeOverride = res.warning;
      render();
      return;
    }
    d.spineGraph = res.nodes;
    leg = false;
    index = res.index;
    apply(d, '延伸尾端脊柱');
  };

  el('resetBodyMove').onclick = () => {
    if (!actor) return;
    const d = structuredClone(current);
    delete d.bodyOffset;
    apply(d, '归位躯干');
  };

  pin.onchange = () => {
    leg = pin.value[0] === 'l';
    index = Number(pin.value.slice(1));
    if (live) toggle(false);
    render();
  };

  el('stepBack').onclick = () => {
    if (historyBridge) {
      historyBridge.undo();
      return;
    }
    if (localBefore.length) apply(localBefore.at(-1)!, '撤销', { from: localBefore, to: localAfter });
  };
  el('stepForward').onclick = () => {
    if (historyBridge) {
      historyBridge.redo();
      return;
    }
    if (localAfter.length) apply(localAfter.at(-1)!, '重做', { from: localAfter, to: localBefore });
  };

  el('resetPin').onclick = () => {
    const d = structuredClone(current);
    if (leg) {
      d.limbs[index] = blank();
    } else if (d.spineGraph && d.spineGraph[index]) {
      d.spineGraph[index]!.offset = blank();
      d.spineGraph[index]!.radius = 1;
      syncLegacySpine(d);
    } else {
      d.spine[index] = blank();
    }
    apply(d, '复位选中点');
  };

  el('resetShape').onclick = () => {
    index = 4;
    leg = false;
    apply(neutral(), '还原骨架');
  };

  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-support]')) {
    b.onclick = () => {
      if (!actor || Number(b.dataset.support) === actor.legs.length) return;
      const d = structuredClone(current);
      if (Number(b.dataset.support) === actor.frame.legs.length) delete d.support;
      else d.support = +b.dataset.support!;
      index = Math.min(4, (d.spineGraph?.length ?? d.spine.length) - 1);
      leg = false;
      apply(d, `切换 ${b.dataset.support} 足`);
    };
  }
  el('poseTest').onclick = () => toggle(!live);
  for (const key of ['side', 'front', 'top']) el(key).onclick = () => setAngle(key);

  function project(
    v: T.Vector3,
    kind: HandleKind,
    i: number,
    side: number,
    w: number,
    h: number,
    radius = 1,
    locked = false,
  ): Handle {
    const p = v.clone().applyMatrix4(actor.group.matrixWorld).project(camera);
    return {
      kind,
      x: (p.x + 1) * 0.5 * w,
      y: (1 - p.y) * 0.5 * h,
      index: i,
      side,
      leg: kind === 'leg',
      point: v,
      radius,
      locked,
    };
  }

  function findHandleAt(clientX: number, clientY: number, maxDist: number): Handle | undefined {
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    let best: Handle | undefined;
    let bestD = maxDist;
    for (const h of handles) {
      const d = Math.hypot(h.x - x, h.y - y);
      if (d <= bestD) {
        bestD = d;
        best = h;
      }
    }
    return best;
  }

  function hitCreatureTorso(clientX: number, clientY: number): T.Vector3 | undefined {
    if (!actor) return undefined;
    const rect = canvas.getBoundingClientRect();
    raycaster.setFromCamera(
      new T.Vector2(
        (2 * (clientX - rect.left)) / rect.width - 1,
        1 - (2 * (clientY - rect.top)) / rect.height,
      ),
      camera,
    );
    const g = actor.mesh.geometry;
    const actual = posed(g, actor.skin.data, new Float32Array(g.attributes.position.count * 3));
    const localRay = raycaster.ray.clone().applyMatrix4(actor.mesh.matrixWorld.clone().invert());
    const hit = FlatBVH.build(actual, new Uint32Array(g.index!.array)).intersectRay(localRay);
    return hit ? hit.point : undefined;
  }

  return {
    get opened() {
      return open;
    },
    get posing() {
      return live;
    },
    get currentStructure() {
      return draft ?? current;
    },
    previewExternal(d: Structure) {
      preview(d);
    },
    applyExternal(d: Structure, label: string) {
      apply(d, label);
    },
    syncFromActor() {
      if (!actor) return;
      current = structuredClone(actor.structure);
      draft = undefined;
      noticeOverride = '';
      render();
    },
    reset(next: RosterModel) {
      if (gizmoGroup.parent) gizmoGroup.removeFromParent();
      actor = next;
      localBefore = [];
      localAfter = [];
      current = next.structure;
      index = Math.min(4, (current.spineGraph?.length ?? current.spine.length) - 1);
      leg = false;
      live = false;
      noticeOverride = '';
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
      if (!open || live || !actor) {
        gizmoGroup.visible = false;
        return;
      }
      syncGizmoGroup();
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

      const pts = actor.handles;
      const radii = actor.spineRadii;
      const locks = actor.spineLocks;
      handles = pts.map((p, i) => project(p, 'spine', i, 0, w, h, radii[i] ?? 1, locks[i]));

      if (pts.length >= 2) {
        const { ascending } = spineHeadSide(actor.frame);
        const hIdx = ascending ? pts.length - 1 : 0;
        const hNear = ascending ? pts.length - 2 : 1;
        const tIdx = ascending ? 0 : pts.length - 1;
        const tNear = ascending ? 1 : pts.length - 2;
        const tipDist = Math.max(0.08, actor.frame.axial * 0.14);
        const hDir = pts[hIdx]!.clone().sub(pts[hNear]!).normalize();
        const tDir = pts[tIdx]!.clone().sub(pts[tNear]!).normalize();
        handles.push(
          project(pts[hIdx]!.clone().addScaledVector(hDir, tipDist), 'tip-head', hIdx, 0, w, h),
          project(pts[tIdx]!.clone().addScaledVector(tDir, tipDist), 'tip-tail', tIdx, 0, w, h),
        );
      }

      ctx.lineWidth = 2;
      ctx.strokeStyle = '#ffec9ae8';
      ctx.shadowBlur = 2;
      ctx.shadowColor = '#241709';
      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) ctx.lineTo(handles[i]!.x, handles[i]!.y);
      ctx.stroke();
      ctx.shadowBlur = 0;

      for (const { pair, side, point } of actor.legHandles)
        handles.push(project(point, 'leg', pair, side, w, h));

      for (const v of handles) {
        const isTip = v.kind === 'tip-head' || v.kind === 'tip-tail';
        const chosen = !isTip && v.index === index && leg === v.leg;
        const hovered =
          hoveredHandle && hoveredHandle.kind === v.kind && hoveredHandle.index === v.index;
        const r = isTip ? 6.2 : chosen ? 7.4 : 4.8 * clamp(0.75 + v.radius * 0.25, 0.75, 1.45);
        ctx.beginPath();
        if (isTip) {
          ctx.moveTo(v.x, v.y - r);
          ctx.lineTo(v.x + r, v.y);
          ctx.lineTo(v.x, v.y + r);
          ctx.lineTo(v.x - r, v.y);
          ctx.closePath();
          ctx.fillStyle = hovered ? '#fff0ad' : '#ffa73d';
        } else {
          ctx.arc(v.x, v.y, r, 0, Math.PI * 2);
          ctx.fillStyle = v.leg ? '#73ffe3' : v.locked ? '#ff9366' : '#ffda67';
        }
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = '#183e37';
        ctx.stroke();
        if (chosen || hovered) {
          ctx.lineWidth = chosen ? 2 : 1.5;
          ctx.strokeStyle = chosen ? 'white' : '#fff7cc';
          ctx.beginPath();
          ctx.arc(v.x, v.y, r + 3.5, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    },
    wheel(e: WheelEvent) {
      if (!open || live || !actor || e.shiftKey) return false;
      const item = findHandleAt(e.clientX, e.clientY, 18);
      if (!item || item.kind !== 'spine') return false;
      e.preventDefault();
      index = item.index;
      leg = false;
      const wheelSteps = e.deltaY < 0 ? 1 : -1;
      const base = structuredClone(draft ?? current);
      const g = ensureGraph(base);
      const res = resizeSpineVertebra(g, index, wheelSteps, actor.frame);
      if (!res.changed) return true;
      base.spineGraph = res.nodes;
      preview(base);
      clearTimeout(wheelTimer);
      wheelTimer = window.setTimeout(() => {
        if (draft) apply(draft, '滚轮调整脊柱粗细');
      }, 240);
      return true;
    },
    dblclick(e: MouseEvent) {
      if (!open || live || !actor || e.shiftKey) return false;
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const spineHandles = handles.filter((h) => h.kind === 'spine');
      if (spineHandles.length < 2) return false;
      let bestSeg = -1;
      let bestDist = 18;
      for (let i = 0; i < spineHandles.length - 1; i++) {
        const a = spineHandles[i]!;
        const b = spineHandles[i + 1]!;
        const dx = b.x - a.x,
          dy = b.y - a.y;
        const lenSq = Math.max(1, dx * dx + dy * dy);
        const t = clamp(((x - a.x) * dx + (y - a.y) * dy) / lenSq, 0.1, 0.9);
        const dist = Math.hypot(x - (a.x + dx * t), y - (a.y + dy * t));
        if (dist < bestDist) {
          bestDist = dist;
          bestSeg = i;
        }
      }
      if (bestSeg < 0) return false;
      const d = structuredClone(current);
      const g = ensureGraph(d);
      try {
        const res = insertSpineNode(g, bestSeg, actor.frame);
        d.spineGraph = res.nodes;
        leg = false;
        index = res.index;
        apply(d, '双击插入脊柱节');
      } catch (err) {
        noticeOverride = err instanceof Error ? err.message : '无法插入脊柱节';
        render();
      }
      return true;
    },
    down(e: PointerEvent) {
      if (!open || live || !actor || e.shiftKey) return false;
      if (gesture) return true;
      const rect = canvas.getBoundingClientRect();
      const item = findHandleAt(e.clientX, e.clientY, e.pointerType === 'touch' ? 22 : 14);

      if (item) {
        // Alt+Click on spine vertebra removes it (with foot-lock protection)
        if (e.altKey && item.kind === 'spine') {
          const d = structuredClone(current);
          const g = ensureGraph(d);
          const res = removeSpineNodeSpec(g, item.index, actor.frame);
          if (res.warning) {
            noticeOverride = res.warning;
            render();
          } else {
            d.spineGraph = res.nodes;
            leg = false;
            index = res.index;
            apply(d, '删除脊柱节');
          }
          return true;
        }

        const local = item.point
          .clone()
          .applyMatrix4(actor.group.matrixWorld)
          .applyMatrix4(camera.matrixWorldInverse);
        const scale =
          (2 * -local.z * Math.tan((camera.fov * Math.PI) / 360)) /
          (rect.height * actor.scale * actor.frame.axial);
        const right = new T.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
        const up = new T.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);

        if (item.kind === 'tip-head' || item.kind === 'tip-tail') {
          const pts = actor.handles;
          const { ascending } = spineHeadSide(actor.frame);
          const isHead = item.kind === 'tip-head';
          const tipIdx = isHead === ascending ? pts.length - 1 : 0;
          const nearIdx = isHead === ascending ? pts.length - 2 : 1;
          const axis = pts[tipIdx]!.clone().sub(pts[nearIdx]!).normalize();
          gesture = {
            mode: 'tip',
            end: isHead ? 'head' : 'tail',
            id: e.pointerId,
            x: e.clientX,
            y: e.clientY,
            scale,
            right,
            up,
            axis,
            accum: 0,
          };
          leg = false;
          index = tipIdx;
          render();
          return true;
        }

        gesture = {
          mode: 'handle',
          handle: item,
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          scale,
          right,
          up,
        };
        index = item.index;
        leg = item.leg;
        render();
        return true;
      }

      // Direct torso drag (whole-body standing height + fore-aft positioning)
      const hitPoint = hitCreatureTorso(e.clientX, e.clientY);
      if (hitPoint) {
        const local = hitPoint
          .clone()
          .applyMatrix4(actor.group.matrixWorld)
          .applyMatrix4(camera.matrixWorldInverse);
        const scale =
          (2 * -local.z * Math.tan((camera.fov * Math.PI) / 360)) /
          (rect.height * actor.scale * actor.frame.axial);
        gesture = {
          mode: 'body',
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          scale,
          right: new T.Vector3().setFromMatrixColumn(camera.matrixWorld, 0),
          up: new T.Vector3().setFromMatrixColumn(camera.matrixWorld, 1),
          moved: false,
        };
        return true;
      }
      return false;
    },
    move(e: PointerEvent) {
      if (!gesture) {
        if (open && !live && actor) {
          const prev = hoveredHandle;
          hoveredHandle = findHandleAt(e.clientX, e.clientY, 15);
          if (hoveredHandle !== prev) {
            canvas.style.cursor = hoveredHandle
              ? hoveredHandle.kind === 'spine' && e.altKey
                ? 'not-allowed'
                : 'grab'
              : '';
          }
        }
        return false;
      }
      if (gesture.id !== e.pointerId) return false;

      if (gesture.mode === 'body') {
        const distPx = Math.hypot(e.clientX - gesture.x, e.clientY - gesture.y);
        if (!gesture.moved && distPx < 4) return true;
        gesture.moved = true;
        canvas.style.cursor = 'grabbing';
        const delta = gesture.right
          .clone()
          .multiplyScalar(e.clientX - gesture.x)
          .addScaledVector(gesture.up, gesture.y - e.clientY)
          .multiplyScalar(gesture.scale);
        const d = structuredClone(current);
        d.bodyOffset = clampBodyMove(current.bodyOffset, delta.y, delta.z, actor.legs.length > 0);
        preview(d);
        return true;
      }

      if (gesture.mode === 'tip') {
        const delta = gesture.right
          .clone()
          .multiplyScalar(e.clientX - gesture.x)
          .addScaledVector(gesture.up, gesture.y - e.clientY)
          .multiplyScalar(gesture.scale);
        const proj = delta.dot(gesture.axis);
        const stepThresh = 0.14;
        if (proj - gesture.accum >= stepThresh) {
          gesture.accum += stepThresh;
          const d = structuredClone(current);
          const g = ensureGraph(d);
          const res = extendSpineTip(g, gesture.end, actor.frame, delta.lengthSq() > 1e-4 ? delta : undefined);
          if (!res.warning) {
            d.spineGraph = res.nodes;
            index = res.index;
            apply(d, gesture.end === 'head' ? '拖延头端脊柱' : '拖延尾端脊柱');
          } else {
            noticeOverride = res.warning;
            render();
          }
        } else if (proj - gesture.accum <= -stepThresh) {
          gesture.accum -= stepThresh;
          const d = structuredClone(current);
          const g = ensureGraph(d);
          const res = retractSpineTip(g, gesture.end, actor.frame);
          if (!res.warning) {
            d.spineGraph = res.nodes;
            index = res.index;
            apply(d, gesture.end === 'head' ? '回缩头端脊柱' : '回缩尾端脊柱');
          } else {
            noticeOverride = res.warning;
            render();
          }
        }
        return true;
      }

      const { x, y, right, up, scale, handle } = gesture;
      const delta = right
        .clone()
        .multiplyScalar(e.clientX - x)
        .addScaledVector(up, y - e.clientY)
        .multiplyScalar(scale);
      const d = structuredClone(current);
      if (leg) {
        const o = d.limbs[index]!;
        o[0] = round(o[0] + delta.x * handle.side, 0.15);
        o[2] = round(o[2] + delta.z, 0.15);
      } else {
        const mode = d.dragMode ?? 'edit';
        if (d.spineGraph || mode !== 'edit') {
          const g = ensureGraph(d);
          d.spineGraph = dragSpineNode(g, index, [delta.x, delta.y, delta.z], mode);
          syncLegacySpine(d);
        } else {
          for (let i = 0; i < 3; i++)
            d.spine[index]![i] = round(d.spine[index]![i]! + delta.getComponent(i), 0.22);
        }
      }
      preview(d);
      return true;
    },
    up(e: PointerEvent) {
      if (!gesture || gesture.id !== e.pointerId) return;
      canvas.style.cursor = '';
      const kind = gesture.mode;
      if (e.type === 'pointerup' && draft) {
        apply(draft, kind === 'body' ? '拖动整体躯干' : leg ? '调整足点' : '拖动脊柱');
      } else {
        cancel();
      }
    },
    dispose() {
      clearTimeout(wheelTimer);
      gizmoGroup.removeFromParent();
      ringGeo.dispose();
      coreGeo.dispose();
      tipGeo.dispose();
      legGeo.dispose();
      spineLineGeo.dispose();
      matNormal.dispose();
      matSelected.dispose();
      matLocked.dispose();
      matTip.dispose();
      matLeg.dispose();
      lineMat.dispose();
    },
    /** Expose lock check helper for diagnostics and automated tests. */
    lockReason(idx: number) {
      if (!actor) return undefined;
      const g = current.spineGraph ?? defaultSpineGraph(actor.frame.spine.length);
      return spineLockReason(g, idx, actor.frame);
    },
  };
}
