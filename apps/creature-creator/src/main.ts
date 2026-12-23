import './style.css';
import './math/entrance.css';
import { modes } from '../../../packages/creature-runtime/src/actors';
import type { Action } from './motion';
import { library } from '../../../packages/creature-runtime/src/model';
import type { Mark } from '../../../packages/creature-runtime/src/brush';
import { card, recipe } from './card';
import { cross, groups, fitPart, type Stroke } from './design';
import { preload, ensurePreloadedDonor } from './graft';
import {
  calibratedFreeEmbed,
  nextFreeMountUid,
  removeFreeMountSubtree,
  type FreeMountSpec,
} from '../../../packages/creature-runtime/src/free-mount';
import {
  bodyArchetypeDiyProportions,
  buildCatalog286,
  buildUniversalPartTemplate,
} from '../../../packages/creature-runtime/src/part-catalog';
import {
  bboxCenterSnapWidth,
  prefersMidline,
  resolveSurfaceSnap,
} from '../../../packages/creature-runtime/src/surface-snap';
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
import { arenaBarHtml, TestDriveController } from './test-drive';
import { EngineSettingsController } from './engine-settings';
import { FlatBVH } from '../../../packages/engine-math/src/FlatBVH';
import * as T from 'three';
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
  by('app').insertAdjacentHTML('beforeend', bars(basic) + arenaBarHtml);
  const galleryLink = document.createElement('a');
  galleryLink.className = 'switchApp';
  galleryLink.href = './';
  galleryLink.textContent = '图鉴 201';
  const arenaBtn = document.createElement('button');
  arenaBtn.id = 'arenaToggle';
  arenaBtn.setAttribute('aria-pressed', 'false');
  arenaBtn.textContent = '试演场';
  const mathLink = document.createElement('a');
  mathLink.className = 'switchApp toMath';
  mathLink.href = '?math=1&species=DIY&view=ik';
  mathLink.target = '_blank';
  mathLink.rel = 'noopener';
  mathLink.textContent = '演算室';
  document.querySelector('.actions')!.prepend(galleryLink, mathLink, arenaBtn);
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
  let arenaFocusX = 0,
    arenaFocusZ = 0;
  const exitArena = () => {
    by('app').classList.remove('arenaMode');
    arenaBtn.setAttribute('aria-pressed', 'false');
    stage.model.position.set(0, 0, 0);
    stage.model.rotation.y = 0;
    arenaFocusX = 0;
    arenaFocusZ = 0;
  };
  const testDrive = new TestDriveController(canvas, stage.camera, stage.scene, exitArena, note);
  let lastBuildMs = 0;
  const engineSettings = new EngineSettingsController({
    scene: stage.scene,
    renderer: stage.renderer,
    canvas,
    getTelemetry: () => ({
      boneCount: Math.max(12, 8 + d.legs * 3),
      vertexCount: stage.animal.coat.mesh.geometry.attributes.position.count,
      triangleCount: Math.floor((stage.animal.coat.mesh.geometry.index?.count ?? 0) / 3),
      freeMountCount: (d.surfaceMounts?.length ?? 0) + (d.fitted?.length ?? 0),
      editCount: d.parts.length,
      rebuildMs: lastBuildMs,
    }),
    note,
  });
  arenaBtn.onclick = () => {
    if (testDrive.isActive) {
      testDrive.leave();
      exitArena();
    } else {
      if (painting) finishPaint();
      playing = true;
      by('app').classList.add('arenaMode');
      arenaBtn.setAttribute('aria-pressed', 'true');
      testDrive.enter();
    }
  };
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
  const full286 = buildCatalog286(catalog);
  const rows = full286.map((p) => ({
    name: `[${p.category}] ${p.code} ${p.name} · ${p.donorName}`,
    key: p.donorId + '/' + p.code,
    rule: p.rule,
    partCode: p.code,
    sourceId: p.donorId,
  }));
  for (const r of rows) source.add(new Option(r.name, r.key));
  source.value = requested && rows.some((r) => r.key === requested) ? requested : 'C001/K02';
  const updateFitLabel = () => {
    const ref = source.value;
    const partCode = ref.slice(5);
    if (partCode[0] === 'B') {
      by('fit').textContent = '套用躯干';
      return;
    }
    const inFitted = d.fitted?.includes(ref);
    const inSurface = (d.surfaceMounts ?? []).some((m) => m.sourceId + '/' + m.partCode === ref);
    by('fit').textContent = inFitted || inSurface ? '卸下' : '装上';
  };
  source.onchange = updateFitLabel;
  by('fit').onclick = async () => {
    const ref = source.value;
    const [sourceId, partCode] = ref.split('/');
    const button = by<HTMLButtonElement>('fit');
    button.disabled = true;
    try {
      if (partCode[0] === 'B') {
        const donorActor = catalog.actors.find((a) => a.id === sourceId);
        const props = bodyArchetypeDiyProportions(partCode, donorActor);
        edit({
          length: props.length,
          height: props.height,
          lift: props.lift,
          stance: props.stance,
          ...(props.legs ? { legs: props.legs } : {}),
        });
        note(`已套用躯干原型 ${catalog.parts[partCode]?.name ?? partCode}`);
        audio.playAttach();
        return;
      }
      if (/^[KSTGW]/.test(partCode) && catalog.actors.find((a) => a.id === sourceId)?.sockets[partCode]) {
        await preload(fitPart(d, ref));
        replace(fitPart(d, ref));
        audio.playAttach();
        return;
      }
      // For all remaining 200 parts (H, M, V, L, A, D, multi-slot S/K/T/G/W): mount directly on surface!
      const existing = (d.surfaceMounts ?? []).find((m) => m.sourceId === sourceId && m.partCode === partCode);
      if (existing) {
        edit({ surfaceMounts: removeFreeMountSubtree(d.surfaceMounts ?? [], existing.uid) });
        audio.playDelete();
        return;
      }
      const donor = await ensurePreloadedDonor(sourceId);
      const tmpl = buildUniversalPartTemplate(donor, partCode);
      const c = partCode[0];
      // Raycast the live DIY implicit torso mesh from outside inward so every non-legacy part mounts flush on outer skin!
      const coatGeo = stage.animal.coat.mesh.geometry;
      coatGeo.computeBoundingBox();
      const bbox = coatGeo.boundingBox!;
      const bCenter = bbox.getCenter(new T.Vector3());
      const bSize = bbox.getSize(new T.Vector3());
      const maxDim = Math.max(1, bSize.x, bSize.y, bSize.z);
      const aimPt = bCenter.clone();
      const outDir = new T.Vector3(0, 1, 0);
      if (c === 'H' || c === 'M') {
        aimPt.set(0, bCenter.y + bSize.y * 0.16, bbox.max.z - bSize.z * 0.12);
        outDir.set(0, 0.14, 1).normalize();
      } else if (c === 'V') {
        aimPt.set(bSize.x * 0.12, bCenter.y + bSize.y * 0.24, bbox.max.z - bSize.z * 0.18);
        outDir.set(0.55, 0.28, 0.78).normalize();
      } else if (c === 'A' || c === 'D') {
        aimPt.set(0, bCenter.y + bSize.y * 0.12, bCenter.z + (c === 'D' ? bSize.z * 0.12 : -bSize.z * 0.05));
        outDir.set(0, 1, c === 'D' ? 0.22 : 0.05).normalize();
      } else if (c === 'T') {
        aimPt.set(0, bCenter.y + bSize.y * 0.05, bbox.min.z + bSize.z * 0.1);
        outDir.set(0, 0.25, -1).normalize();
      } else if (c === 'L') {
        aimPt.set(bSize.x * 0.22, bCenter.y - bSize.y * 0.12, bCenter.z + bSize.z * 0.14);
        outDir.set(0.85, -0.25, 0.35).normalize();
      } else {
        aimPt.set(bSize.x * 0.18, bCenter.y + bSize.y * 0.16, bCenter.z);
        outDir.set(0.82, 0.52, 0.12).normalize();
      }
      const bvh = FlatBVH.build(
        coatGeo.attributes.position.array as Float32Array,
        new Uint32Array(coatGeo.index!.array),
      );
      const ray = new T.Ray(aimPt.clone().addScaledVector(outDir, maxDim * 2.2), outDir.clone().negate());
      const hit = bvh.intersectRay(ray);
      let anchorPt = aimPt.clone().addScaledVector(outDir, maxDim * 0.35);
      let anchorNorm = outDir.clone();
      if (hit) {
        anchorPt = hit.point.clone();
        const posArr = coatGeo.attributes.position.array as Float32Array;
        const i0 = bvh.indices[hit.triangleIndex * 3]!,
          i1 = bvh.indices[hit.triangleIndex * 3 + 1]!,
          i2 = bvh.indices[hit.triangleIndex * 3 + 2]!;
        anchorNorm = T.Triangle.getNormal(
          new T.Vector3(posArr[3 * i0], posArr[3 * i0 + 1], posArr[3 * i0 + 2]),
          new T.Vector3(posArr[3 * i1], posArr[3 * i1 + 1], posArr[3 * i1 + 2]),
          new T.Vector3(posArr[3 * i2], posArr[3 * i2 + 1], posArr[3 * i2 + 2]),
          new T.Vector3(),
        ).normalize();
        if (anchorNorm.dot(outDir) < 0) anchorNorm.negate();
      }
      const snapped = resolveSurfaceSnap(
        anchorPt,
        anchorNorm,
        tmpl.axis,
        {
          width: bboxCenterSnapWidth(-tmpl.widthX * 0.5, tmpl.widthX * 0.5),
          scale: d.size,
          preferMidline: prefersMidline(partCode),
          allowCenter: c !== 'V' && c !== 'L',
        },
        { parentCentered: true },
      );
      const embed = calibratedFreeEmbed(d.length * 2.2, tmpl.extent * d.size, partCode);
      const primaryUid = nextFreeMountUid('diy');
      const mirrorUid =
        snapped.mirrorPoint && snapped.mirrorNormal && snapped.mirrorRotation
          ? nextFreeMountUid('diy')
          : undefined;
      const added: FreeMountSpec[] = [
        {
          uid: primaryUid,
          sourceId,
          partCode,
          donorSlot: tmpl.slotIndex,
          parentUid: 'body',
          mirrorUid,
          centered: snapped.centered,
          mirrored: false,
          position: [snapped.point.x, snapped.point.y, snapped.point.z],
          normal: [snapped.normal.x, snapped.normal.y, snapped.normal.z],
          rotation: [snapped.rotation.x, snapped.rotation.y, snapped.rotation.z, snapped.rotation.w],
          scale: d.size,
          morphGain: tmpl.defaultGain,
          embedDepth: embed,
        },
      ];
      if (mirrorUid && snapped.mirrorPoint && snapped.mirrorNormal && snapped.mirrorRotation) {
        added.push({
          uid: mirrorUid,
          sourceId,
          partCode,
          donorSlot: tmpl.slotIndex,
          parentUid: 'body',
          mirrorUid: primaryUid,
          centered: false,
          mirrored: true,
          position: [snapped.mirrorPoint.x, snapped.mirrorPoint.y, snapped.mirrorPoint.z],
          normal: [snapped.mirrorNormal.x, snapped.mirrorNormal.y, snapped.mirrorNormal.z],
          rotation: [
            snapped.mirrorRotation.x,
            snapped.mirrorRotation.y,
            snapped.mirrorRotation.z,
            snapped.mirrorRotation.w,
          ],
          scale: d.size,
          morphGain: tmpl.defaultGain,
          embedDepth: embed,
        });
      }
      tmpl.geometry.dispose();
      edit({ surfaceMounts: [...(d.surfaceMounts ?? []), ...added] });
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
    updateFitLabel();
    by('fitted').replaceChildren();
    for (const ref of d.fitted ?? []) {
      const b = document.createElement('button');
      b.textContent = catalog.parts[ref.slice(5)].name + ' ×';
      b.onclick = () => replace(fitPart(d, ref));
      by('fitted').append(b);
    }
    const seenSm = new Set<string>();
    for (const sm of d.surfaceMounts ?? []) {
      if (seenSm.has(sm.uid)) continue;
      if (sm.mirrorUid) seenSm.add(sm.mirrorUid);
      const b = document.createElement('button');
      b.textContent =
        (catalog.parts[sm.partCode]?.name ?? sm.partCode) +
        (sm.centered ? '·中' : sm.mirrorUid ? '×2' : '·单') +
        ' ×';
      b.onclick = () =>
        edit({ surfaceMounts: removeFreeMountSubtree(d.surfaceMounts ?? [], sm.uid) });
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
  by('fit').draggable = true;
  by('fit').title = '点击按预设装上，或直接拖到生物体表任意位置安装';
  by('fit').ondragstart = (e) => {
    e.dataTransfer?.setData('text/plain', 'organ:' + source.value);
  };
  canvas.ondragover = (e) => e.preventDefault();
  canvas.ondrop = async (e) => {
    e.preventDefault();
    const raw = e.dataTransfer?.getData('text/plain') ?? '';
    if (raw.startsWith('organ:')) {
      const [sourceId, partCode] = raw.slice(6).split('/');
      const hit = stage.surfaceHit(e.clientX, e.clientY);
      if (!sourceId || !partCode || !hit) {
        note('请将零件拖放到生物身体表面');
        return;
      }
      try {
        const donor = await ensurePreloadedDonor(sourceId);
        const tmpl = buildUniversalPartTemplate(donor, partCode);
        const snapped = resolveSurfaceSnap(
          hit.point,
          hit.normal,
          tmpl.axis,
          {
            width: bboxCenterSnapWidth(-tmpl.widthX * 0.5, tmpl.widthX * 0.5),
            scale: d.size,
            preferMidline: prefersMidline(partCode),
            allowCenter: true,
          },
          { parentCentered: true, forceAsymmetric: e.shiftKey },
        );
        const embed = calibratedFreeEmbed(d.length * 2.2, tmpl.extent * d.size, partCode);
        const primaryUid = nextFreeMountUid('diy');
        const mirrorUid =
          snapped.mirrorPoint && snapped.mirrorNormal && snapped.mirrorRotation
            ? nextFreeMountUid('diy')
            : undefined;
        const added: FreeMountSpec[] = [
          {
            uid: primaryUid,
            sourceId,
            partCode,
            donorSlot: tmpl.slotIndex,
            parentUid: 'body',
            mirrorUid,
            centered: snapped.centered,
            asymmetric: e.shiftKey && !snapped.centered ? true : undefined,
            mirrored: false,
            position: [snapped.point.x, snapped.point.y, snapped.point.z],
            normal: [snapped.normal.x, snapped.normal.y, snapped.normal.z],
            rotation: [snapped.rotation.x, snapped.rotation.y, snapped.rotation.z, snapped.rotation.w],
            scale: d.size,
            morphGain: tmpl.defaultGain,
            embedDepth: embed,
          },
        ];
        if (mirrorUid && snapped.mirrorPoint && snapped.mirrorNormal && snapped.mirrorRotation) {
          added.push({
            uid: mirrorUid,
            sourceId,
            partCode,
            donorSlot: tmpl.slotIndex,
            parentUid: 'body',
            mirrorUid: primaryUid,
            centered: false,
            mirrored: true,
            position: [snapped.mirrorPoint.x, snapped.mirrorPoint.y, snapped.mirrorPoint.z],
            normal: [snapped.mirrorNormal.x, snapped.mirrorNormal.y, snapped.mirrorNormal.z],
            rotation: [
              snapped.mirrorRotation.x,
              snapped.mirrorRotation.y,
              snapped.mirrorRotation.z,
              snapped.mirrorRotation.w,
            ],
            scale: d.size,
            morphGain: tmpl.defaultGain,
            embedDepth: embed,
          });
        }
        tmpl.geometry.dispose();
        edit({ surfaceMounts: [...(d.surfaceMounts ?? []), ...added] });
        audio.playAttach();
      } catch {
        note('该零件暂无法贴体安装');
      }
      return;
    }
    const k = raw as Organ;
    if (parts.includes(k)) organ(k, true);
  };
  const pointers = new Map<number, [number, number]>();
  let startY = 0,
    stand = 1,
    raise = false,
    pinch = 0;
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    if (testDrive.isActive) {
      testDrive.onPointerDown(e);
      pointers.set(e.pointerId, [e.clientX, e.clientY]);
      coasting = 0;
      raise = false;
      if (pointers.size > 1) pinch = gap();
      return;
    }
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
        if (testDrive.isActive && testDrive.onPointerUp(e)) return;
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
      yaw += coasting + (engineSettings.turntable && !testDrive.isActive ? dt * 0.42 : 0);
    }
    if (pending) {
      const draft = !!before;
      const signature = JSON.stringify(d) + (draft ? 'draft' : '');
      if (signature !== lastBuilt) {
        const t0 = performance.now();
        stage.build(d, draft);
        lastBuildMs = performance.now() - t0;
      }
      lastBuilt = signature;
      pending = false;
    }
    if (!painting) moving += ((playing ? 1 : 0) - moving) * (1 - Math.exp(-dt * 14));
    let activeAction: Action = action;
    let activeMotion = moving;
    if (testDrive.isActive) {
      const res = testDrive.step(dt, yaw);
      stage.model.position.set(res.x, 0, res.z);
      stage.model.rotation.y = res.heading;
      arenaFocusX += (res.x - arenaFocusX) * Math.min(1, dt * 7);
      arenaFocusZ += (res.z - arenaFocusZ) * Math.min(1, dt * 7);
      activeAction =
        res.mode === 'roar' || res.mode === 'dance' || res.mode === 'happy' || res.mode === 'run'
          ? (res.mode as Action)
          : 'walk';
      activeMotion = res.mode === 'rest' ? 0 : res.mode === 'run' ? 1.25 : 1;
    }
    const delta = painting ? 0 : dt * rate * 1.28 * activeMotion;
    if (playing && !painting) actionTime += dt * rate;
    phase += delta;
    if (!testDrive.isActive && activeAction === 'walk') travel += (delta * strideLength(d)) / duty(d);
    const q: Shot = {
      time: elapsed,
      cycles: phase,
      yaw,
      pitch,
      distance: stage.framing() * zoom,
      target: (hipHeight(d) + 0.125 + 0.41 * d.lift) * stage.model.scale.y,
      focusX: testDrive.isActive ? arenaFocusX : 0,
      focusZ: testDrive.isActive ? arenaFocusZ : 0,
      motion: activeMotion,
      action: activeAction,
      actionTime,
      travel: testDrive.isActive ? 0 : travel,
      rig,
      look: 0.19 * Math.sin(yaw),
    };
    stage.animal.coat.mesh.material.wireframe = wire;
    count = stage.draw(q);
    engineSettings.tick(dt);
    by('state').textContent = testDrive.isActive
      ? '试演场漫游'
      : painting
        ? '绘制中'
        : !playing
          ? '观察中'
          : count + ' 足着地';
    if (schedule) requestAnimationFrame(draw);
  }
  refresh();
  tab(requested ? 1 : 0);
  draw(last);
}
const diy =
  params.has('diy') || params.has('sample') || params.has('cinema') || location.hash.startsWith('#dna=');
const launch = params.has('math')
  ? import('./math/room').then((m) => m.openRoom(canvas))
  : diy ? main() : import('./roster').then((m) => m.run(canvas));
launch.catch((err) => {
  console.error(err);
  by('app').textContent = '启动失败，请检查是否安装依赖并启用 WebGL 2。';
});
