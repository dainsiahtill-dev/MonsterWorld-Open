import * as T from 'three';
import type { Catalog, Packet } from '../../../packages/creature-runtime/src/actors';
import type { RosterModel } from '../../../packages/creature-runtime/src/model';
import type { Structure } from '../../../packages/creature-runtime/src/structure';
import {
  classifyAllLimbParts,
  LimbCategoryError,
  type LimbRole,
} from '../../../packages/creature-runtime/src/limb-taxonomy';
import {
  defaultLimbSculpt,
  LIMB_JOINT_LIMITS,
  LIMB_LENGTH_LIMITS,
  LIMB_MUSCLE_LIMITS,
  LIMB_OFFSET_LIMIT,
  limbEditKey,
  type CustomLimbPairSpec,
  type LimbPairSculpt,
} from '../../../packages/creature-runtime/src/limb-sculpt';

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const inp = (id: string) => el<HTMLInputElement>(id);
const sel = (id: string) => el<HTMLSelectElement>(id);
const clamp = T.MathUtils.clamp;

export const limbSectionHtml = `
<div id="limbSection">
 <div class="label">肢干与掌/足分离 <small id="limbRoleTag"></small></div>
 <div class="row">
  <select id="limbPairSelect" aria-label="选择肢体对"></select>
  <button id="addUpperArm" title="为生物增加一对独立可装配手掌的上肢">加一对上肢</button>
 </div>
 <div id="limbSliders">
  <label for="limbUpperLen"><span>大腿/上臂骨长</span><output></output></label>
  <input type="range" id="limbUpperLen" min="${LIMB_LENGTH_LIMITS[0]}" max="${LIMB_LENGTH_LIMITS[1]}" step="0.02" value="1">
  <label for="limbLowerLen"><span>小腿/前臂骨长</span><output></output></label>
  <input type="range" id="limbLowerLen" min="${LIMB_LENGTH_LIMITS[0]}" max="${LIMB_LENGTH_LIMITS[1]}" step="0.02" value="1">
  <label for="limbUpperMuscle"><span>近段肌肉粗细</span><output></output></label>
  <input type="range" id="limbUpperMuscle" min="${LIMB_MUSCLE_LIMITS[0]}" max="${LIMB_MUSCLE_LIMITS[1]}" step="0.02" value="1">
  <label for="limbLowerMuscle"><span>远段肌肉粗细</span><output></output></label>
  <input type="range" id="limbLowerMuscle" min="${LIMB_MUSCLE_LIMITS[0]}" max="${LIMB_MUSCLE_LIMITS[1]}" step="0.02" value="1">
  <label for="limbJointGirth"><span>膝/肘关节粗细</span><output></output></label>
  <input type="range" id="limbJointGirth" min="${LIMB_JOINT_LIMITS[0]}" max="${LIMB_JOINT_LIMITS[1]}" step="0.02" value="1">
 </div>
 <label for="limbTerminal">独立手掌/脚掌替换（36 种 L 末端）</label>
 <select id="limbTerminal" aria-label="替换手掌或脚掌"></select>
 <div id="limbTermControls" hidden>
  <label for="limbTermScale"><span>掌/足大小</span><output></output></label>
  <input type="range" id="limbTermScale" min="0.55" max="1.9" step="0.02" value="1">
  <label for="limbTermMorph"><span>掌/足形变 (gain)</span><output></output></label>
  <input type="range" id="limbTermMorph" min="-0.3" max="1.6" step="0.02" value="0.2">
 </div>
 <div class="row">
  <button id="resetLimbPair">复位此肢对</button>
  <button id="removeCustomArm" hidden>移除新增上肢</button>
 </div>
 <div id="limbNotice" role="status"></div>
</div>`;

interface LimbJointHandle {
  role: LimbRole;
  pair: number;
  side: -1 | 1;
  jointKind: 'knee' | 'ankle';
  point: T.Vector3;
  x: number;
  y: number;
}

export function limbEditor(
  canvas: HTMLCanvasElement,
  camera: T.PerspectiveCamera,
  catalog: Catalog,
  ensureDonor: (sourceId: string) => Promise<Packet>,
  getStructure: () => Structure,
  previewStructure: (s: Structure) => void,
  commitStructure: (s: Structure, label: string) => void,
  note: (msg: string) => void,
) {
  let actor: RosterModel | undefined;
  let activeKey = 'leg:0';
  let jointHandles: LimbJointHandle[] = [];
  let drag:
    | {
        handle: LimbJointHandle;
        pointerId: number;
        startX: number;
        startY: number;
        scale: number;
        right: T.Vector3;
        up: T.Vector3;
        base: Structure;
      }
    | undefined;

  // 3D joint spheres on the active limb pair (purple for knees/elbows, mint for ankles/wrists)
  const jointGroup = new T.Group();
  jointGroup.name = 'mw-limb-joint-handles';
  const sphereGeo = new T.SphereGeometry(0.038, 12, 10);
  const kneeMat = new T.MeshStandardMaterial({
    color: 0xb78cff,
    emissive: 0x2c1452,
    roughness: 0.3,
    depthTest: false,
    depthWrite: false,
  });
  const ankleMat = new T.MeshStandardMaterial({
    color: 0x5fffe0,
    emissive: 0x0e473d,
    roughness: 0.3,
    depthTest: false,
    depthWrite: false,
  });
  const jointMeshes: T.Mesh[] = [];

  // Populate all 36 L-parts with their donor species & role badge
  const allTerminals = classifyAllLimbParts(catalog.parts).map((meta) => {
    const donor = catalog.actors.find((a) => a.parts.includes(meta.code));
    return { ...meta, sourceId: donor?.id ?? 'C001', donorName: donor?.name ?? '' };
  });
  const termSelect = sel('limbTerminal');
  termSelect.replaceChildren(
    new Option('保持原掌/足', ''),
    ...allTerminals.map((t) => new Option(`${t.code} ${t.label} (${t.donorName})`, `${t.sourceId}/${t.code}`)),
  );

  const setOut = (id: string, text: string) => {
    inp(id).previousElementSibling!.querySelector('output')!.textContent = text;
  };

  function availablePairs(): { key: string; label: string; role: LimbRole; pair: number; customUid?: string }[] {
    if (!actor) return [];
    const seen = new Map<string, { key: string; label: string; role: LimbRole; pair: number }>();
    for (const m of actor.limbMembers) {
      const k = limbEditKey(m.role, m.pair);
      if (seen.has(k)) continue;
      const partName = catalog.parts[m.terminalCode]?.name ?? m.terminalCode;
      seen.set(k, {
        key: k,
        role: m.role,
        pair: m.pair,
        label: `${m.role === 'leg' ? '下肢步足' : '上肢前肢'} #${m.pair + 1} · ${partName}`,
      });
    }
    const list: { key: string; label: string; role: LimbRole; pair: number; customUid?: string }[] = [
      ...seen.values(),
    ];
    for (const [idx, cl] of (getStructure().customLimbs ?? []).entries()) {
      const tName = cl.terminal ? catalog.parts[cl.terminal.partCode]?.name ?? cl.terminal.partCode : '无末端';
      list.push({
        key: 'custom:' + cl.uid,
        role: cl.role,
        pair: idx,
        customUid: cl.uid,
        label: `新增${cl.role === 'arm' ? '上肢' : '下肢'} #${idx + 1} · ${tName}`,
      });
    }
    return list;
  }

  function currentLimbEdit(s: Structure): LimbPairSculpt | undefined {
    if (activeKey.startsWith('custom:')) return undefined;
    const [role, pairStr] = activeKey.split(':') as [LimbRole, string];
    const pair = Number(pairStr);
    return s.limbEdits?.[activeKey] ?? defaultLimbSculpt(role, pair);
  }

  function currentCustom(s: Structure): CustomLimbPairSpec | undefined {
    if (!activeKey.startsWith('custom:')) return undefined;
    const uid = activeKey.slice(7);
    return s.customLimbs?.find((c) => c.uid === uid);
  }

  function render() {
    if (!actor) return;
    const s = getStructure();
    const pairs = availablePairs();
    const pairSelect = sel('limbPairSelect');
    pairSelect.replaceChildren(
      ...(pairs.length ? pairs.map((p) => new Option(p.label, p.key)) : [new Option('无原生肢链（可新增上肢）', '')]),
    );
    if (pairs.length && !pairs.some((p) => p.key === activeKey)) {
      activeKey = pairs[0]!.key;
    }
    pairSelect.value = pairs.length ? activeKey : '';

    const activePair = pairs.find((p) => p.key === activeKey);
    const hasPair = Boolean(activePair);
    el('limbSliders').hidden = !hasPair;
    termSelect.disabled = !hasPair;
    el('removeCustomArm').hidden = !activePair?.customUid;
    el('limbRoleTag').textContent = !activePair
      ? ''
      : activePair.role === 'leg'
        ? '下肢 · 仅接脚掌/通用'
        : '上肢 · 仅接手掌/通用';

    if (!activePair) {
      el('limbTermControls').hidden = true;
      return;
    }

    const custom = currentCustom(s);
    const edit = currentLimbEdit(s);
    const uLen = custom ? custom.upperLength : edit!.upperLength;
    const lLen = custom ? custom.lowerLength : edit!.lowerLength;
    const uMus = custom ? custom.upperMuscle : edit!.upperMuscle;
    const lMus = custom ? custom.lowerMuscle : edit!.lowerMuscle;
    const jGir = custom ? custom.jointGirth : edit!.jointGirth;
    const term = custom ? custom.terminal : edit!.terminal;

    inp('limbUpperLen').value = String(uLen);
    setOut('limbUpperLen', Math.round(uLen * 100) + '%');
    inp('limbLowerLen').value = String(lLen);
    setOut('limbLowerLen', Math.round(lLen * 100) + '%');
    inp('limbUpperMuscle').value = String(uMus);
    setOut('limbUpperMuscle', Math.round(uMus * 100) + '%');
    inp('limbLowerMuscle').value = String(lMus);
    setOut('limbLowerMuscle', Math.round(lMus * 100) + '%');
    inp('limbJointGirth').value = String(jGir);
    setOut('limbJointGirth', Math.round(jGir * 100) + '%');

    termSelect.value = term ? `${term.sourceId}/${term.partCode}` : '';
    el('limbTermControls').hidden = !term;
    if (term) {
      inp('limbTermScale').value = String(term.scale);
      setOut('limbTermScale', term.scale.toFixed(2) + '×');
      inp('limbTermMorph').value = String(term.morphGain);
      setOut('limbTermMorph', term.morphGain.toFixed(2));
    }
  }

  function mutatePair(
    fn: (edit: LimbPairSculpt, custom?: CustomLimbPairSpec) => void,
    commitLabel?: string,
  ) {
    if (!actor) return;
    el('limbNotice').textContent = '';
    const d = structuredClone(getStructure());
    if (activeKey.startsWith('custom:')) {
      const custom = (d.customLimbs ?? []).find((c) => c.uid === activeKey.slice(7));
      if (!custom) return;
      fn(defaultLimbSculpt(custom.role, 0), custom);
    } else {
      const [role, pairStr] = activeKey.split(':') as [LimbRole, string];
      const pair = Number(pairStr);
      d.limbEdits ??= {};
      const entry = d.limbEdits[activeKey] ?? defaultLimbSculpt(role, pair);
      fn(entry);
      d.limbEdits[activeKey] = entry;
    }
    try {
      if (commitLabel) commitStructure(d, commitLabel);
      else previewStructure(d);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '肢体调整失败';
      el('limbNotice').textContent = msg;
      if (err instanceof LimbCategoryError) note(msg);
    }
    render();
  }

  const bindLimbSlider = (
    id: string,
    setter: (v: number, edit: LimbPairSculpt, custom?: CustomLimbPairSpec) => void,
    label: string,
  ) => {
    const input = inp(id);
    input.oninput = () => mutatePair((e, c) => setter(input.valueAsNumber, e, c));
    input.onchange = () => mutatePair((e, c) => setter(input.valueAsNumber, e, c), label);
  };
  bindLimbSlider('limbUpperLen', (v, e, c) => (c ? (c.upperLength = v) : (e.upperLength = v)), '调整近段骨长');
  bindLimbSlider('limbLowerLen', (v, e, c) => (c ? (c.lowerLength = v) : (e.lowerLength = v)), '调整远段骨长');
  bindLimbSlider('limbUpperMuscle', (v, e, c) => (c ? (c.upperMuscle = v) : (e.upperMuscle = v)), '调整近段肌肉');
  bindLimbSlider('limbLowerMuscle', (v, e, c) => (c ? (c.lowerMuscle = v) : (e.lowerMuscle = v)), '调整远段肌肉');
  bindLimbSlider('limbJointGirth', (v, e, c) => (c ? (c.jointGirth = v) : (e.jointGirth = v)), '调整关节粗细');
  bindLimbSlider(
    'limbTermScale',
    (v, e, c) => {
      if (c?.terminal) c.terminal.scale = v;
      else if (e.terminal) e.terminal.scale = v;
    },
    '调整掌/足大小',
  );
  bindLimbSlider(
    'limbTermMorph',
    (v, e, c) => {
      if (c?.terminal) c.terminal.morphGain = v;
      else if (e.terminal) e.terminal.morphGain = v;
    },
    '调整掌/足形变',
  );

  sel('limbPairSelect').onchange = () => {
    activeKey = sel('limbPairSelect').value;
    el('limbNotice').textContent = '';
    render();
  };

  termSelect.onchange = async () => {
    if (!actor) return;
    el('limbNotice').textContent = '';
    const val = termSelect.value;
    if (!val) {
      mutatePair((e, c) => {
        if (c) delete c.terminal;
        else delete e.terminal;
      }, '恢复原掌/足');
      return;
    }
    const [sourceId, partCode] = val.split('/');
    if (!sourceId || !partCode) return;
    try {
      await ensureDonor(sourceId);
      mutatePair((e, c) => {
        const nextTerm = { sourceId, partCode, scale: 1, morphGain: 0.2 };
        if (c) c.terminal = nextTerm;
        else e.terminal = nextTerm;
      }, `更换末端 ${catalog.parts[partCode]?.name ?? partCode}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '更换末端失败';
      el('limbNotice').textContent = msg;
      note(msg);
      render();
    }
  };

  el('addUpperArm').onclick = async () => {
    if (!actor) return;
    el('limbNotice').textContent = '';
    const d = structuredClone(getStructure());
    d.customLimbs ??= [];
    if (d.customLimbs.length >= 4) {
      el('limbNotice').textContent = '最多新增 4 对独立肢体';
      return;
    }
    const defaultHand = allTerminals.find((t) => t.code === 'L07') ?? allTerminals.find((t) => t.role === 'hand');
    if (defaultHand) await ensureDonor(defaultHand.sourceId);
    const uid = 'arm-' + Date.now().toString(36);
    d.customLimbs.push({
      uid,
      role: 'arm',
      spineStation: 0.72,
      shoulderDrop: 0.22,
      upperLength: 1,
      lowerLength: 1,
      upperMuscle: 1,
      lowerMuscle: 1,
      jointGirth: 1,
      kneeBend: 0.25,
      reachForward: 0.3,
      terminal: defaultHand
        ? { sourceId: defaultHand.sourceId, partCode: defaultHand.code, scale: 1, morphGain: 0.2 }
        : undefined,
    });
    activeKey = 'custom:' + uid;
    try {
      commitStructure(d, '新增独立上肢对');
    } catch (err) {
      el('limbNotice').textContent = err instanceof Error ? err.message : '无法添加上肢';
    }
    render();
  };

  el('removeCustomArm').onclick = () => {
    if (!actor || !activeKey.startsWith('custom:')) return;
    const uid = activeKey.slice(7);
    const d = structuredClone(getStructure());
    d.customLimbs = (d.customLimbs ?? []).filter((c) => c.uid !== uid);
    activeKey = 'leg:0';
    commitStructure(d, '移除新增上肢');
    render();
  };

  el('resetLimbPair').onclick = () => {
    if (!actor) return;
    const d = structuredClone(getStructure());
    if (activeKey.startsWith('custom:')) {
      d.customLimbs = (d.customLimbs ?? []).filter((c) => c.uid !== activeKey.slice(7));
    } else if (d.limbEdits) {
      delete d.limbEdits[activeKey];
    }
    commitStructure(d, '复位肢体对');
    render();
  };

  function update3DJoints(visible: boolean) {
    if (!actor || !visible || activeKey.startsWith('custom:')) {
      jointGroup.visible = false;
      jointHandles = [];
      return;
    }
    if (jointGroup.parent !== actor.group) actor.group.add(jointGroup);
    jointGroup.visible = true;
    const [role, pairStr] = activeKey.split(':') as [LimbRole, string];
    const pair = Number(pairStr);
    const matching = actor.limbJointHandles.filter((h) => h.role === role && h.pair === pair);
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    const baseSize = Math.max(0.45, Math.min(2.0, actor.frame.axial * 0.65));

    jointHandles = [];
    const worldPts: { pt: T.Vector3; isKnee: boolean }[] = [];
    for (const m of matching) {
      if (m.joints.length >= 3) {
        const kneePt = m.joints[Math.floor((m.joints.length - 1) / 2)]!;
        const anklePt = m.joints[m.joints.length - 2]!;
        for (const [kind, pt] of [
          ['knee', kneePt],
          ['ankle', anklePt],
        ] as const) {
          const proj = pt.clone().applyMatrix4(actor.group.matrixWorld).project(camera);
          jointHandles.push({
            role: m.role,
            pair: m.pair,
            side: m.side,
            jointKind: kind,
            point: pt.clone(),
            x: (proj.x + 1) * 0.5 * w,
            y: (1 - proj.y) * 0.5 * h,
          });
          worldPts.push({ pt, isKnee: kind === 'knee' });
        }
      }
    }
    while (jointMeshes.length < worldPts.length) {
      const mesh = new T.Mesh(sphereGeo, kneeMat);
      mesh.renderOrder = 106;
      jointGroup.add(mesh);
      jointMeshes.push(mesh);
    }
    for (let i = 0; i < jointMeshes.length; i++) {
      const m = jointMeshes[i]!;
      m.visible = i < worldPts.length;
      if (i >= worldPts.length) continue;
      m.position.copy(worldPts[i]!.pt);
      m.scale.setScalar(baseSize);
      m.material = worldPts[i]!.isKnee ? kneeMat : ankleMat;
    }
  }

  return {
    reset(next: RosterModel) {
      if (jointGroup.parent) jointGroup.removeFromParent();
      actor = next;
      drag = undefined;
      activeKey = 'leg:0';
      el('limbNotice').textContent = '';
      render();
    },
    render,
    update(visible: boolean) {
      update3DJoints(visible);
    },
    down(e: PointerEvent): boolean {
      if (!actor || !jointGroup.visible || e.shiftKey) return false;
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const hit = jointHandles.find((h) => Math.hypot(h.x - x, h.y - y) <= (e.pointerType === 'touch' ? 20 : 13));
      if (!hit) return false;
      const local = hit.point
        .clone()
        .applyMatrix4(actor.group.matrixWorld)
        .applyMatrix4(camera.matrixWorldInverse);
      const scale =
        (2 * -local.z * Math.tan((camera.fov * Math.PI) / 360)) /
        (rect.height * actor.scale * actor.frame.axial);
      drag = {
        handle: hit,
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        scale,
        right: new T.Vector3().setFromMatrixColumn(camera.matrixWorld, 0),
        up: new T.Vector3().setFromMatrixColumn(camera.matrixWorld, 1),
        base: structuredClone(getStructure()),
      };
      return true;
    },
    move(e: PointerEvent): boolean {
      if (!drag || drag.pointerId !== e.pointerId || !actor) return false;
      const delta = drag.right
        .clone()
        .multiplyScalar(e.clientX - drag.startX)
        .addScaledVector(drag.up, drag.startY - e.clientY)
        .multiplyScalar(drag.scale);
      const d = structuredClone(drag.base);
      const key = limbEditKey(drag.handle.role, drag.handle.pair);
      d.limbEdits ??= {};
      const entry = d.limbEdits[key] ?? defaultLimbSculpt(drag.handle.role, drag.handle.pair);
      const target = drag.handle.jointKind === 'knee' ? entry.kneeOffset : entry.ankleOffset;
      target[0] = clamp(Math.round((target[0] + delta.x * drag.handle.side) * 1000) / 1000, -LIMB_OFFSET_LIMIT, LIMB_OFFSET_LIMIT);
      target[1] = clamp(Math.round((target[1] + delta.y) * 1000) / 1000, -LIMB_OFFSET_LIMIT, LIMB_OFFSET_LIMIT);
      target[2] = clamp(Math.round((target[2] + delta.z) * 1000) / 1000, -LIMB_OFFSET_LIMIT, LIMB_OFFSET_LIMIT);
      d.limbEdits[key] = entry;
      previewStructure(d);
      return true;
    },
    up(e: PointerEvent): boolean {
      if (!drag || drag.pointerId !== e.pointerId) return false;
      const kind = drag.handle.jointKind;
      drag = undefined;
      if (e.type === 'pointerup' && actor?.draftStructure) {
        commitStructure(actor.draftStructure, kind === 'knee' ? '拖动膝/肘关节' : '拖动踝/腕关节');
      }
      render();
      return true;
    },
    dispose() {
      jointGroup.removeFromParent();
      sphereGeo.dispose();
      kneeMat.dispose();
      ankleMat.dispose();
    },
  };
}
