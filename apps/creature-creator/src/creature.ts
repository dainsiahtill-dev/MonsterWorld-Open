import * as T from 'three';
import { V, ball, group, between, clear, TAU } from './shape';
import { evaluateLifeAllometry } from '../../../packages/life-protocol/src/LifeGenome';
import { type Design, mature, groundLift, legPose, legSlot, hipHeight } from './design';
import { features } from './anatomy';
import { buildMotion, type Action } from './motion';
import { posed } from '../../../packages/creature-runtime/src/skin';
import { grafts } from './graft';
import { makeCoat } from './skin';

function skeleton(p: T.Group, n: number) {
  const g = group(p),
    links: T.Group[] = [],
    joints: T.Mesh[] = [];
  g.userData.helper = true;
  const colours = ['#4cfff5', '#ffe471'].map(
    (color) =>
      new T.MeshBasicMaterial({
        color,
        depthTest: false,
        depthWrite: false,
        transparent: true,
        opacity: 0.96,
      }),
  );
  for (let k = 0; k < n; k++) {
    const link = group(g);
    const rod = ball(link, colours[k % 2], 0, 0.5, 0, 0.016, 0.55, 0.016);
    rod.renderOrder = 5;
    const dot = ball(g, colours[1], 0, 0, 0, 0.045);
    dot.renderOrder = 6;
    links.push(link);
    joints.push(dot);
  }
  let index = 0;
  return {
    dispose() {
      for (const m of colours) m.dispose();
    },
    offset(y: number) {
      g.position.y = y;
    },
    begin(yes: boolean) {
      g.visible = yes;
      index = 0;
    },
    line(a: T.Vector3, b: T.Vector3) {
      if (!g.visible) return;
      between(links[index], a, b);
      joints[index++].position.copy(b);
    },
  };
}
export function createAnimal(model: T.Group, input: Design, draft = false) {
  clear(model);
  const d = mature(input);
  const size = d.age === undefined ? 1 : evaluateLifeAllometry(d.age).bodyScale;
  model.scale.setScalar(size);
  const body = group(model),
    head = group(body);
  const coat = makeCoat(d, body, head, draft),
    animate = features(d, body, head);
  const stir = grafts(d, coat.field, body, head);
  const legs = coat.field.limbs.map((l, i) => ({ ...l, slot: legSlot(d, i) }));
  const rig = skeleton(model, legs.length * 3 + 3);
  const feet = legs.map(() => V());
  const track = (p: T.Vector3) => p.applyQuaternion(body.quaternion).add(body.position);
  const length = d.length;
  const solve = buildMotion(d, coat.field);
  let hull: Float32Array | undefined;
  function pose(
    t: number,
    cycles: number,
    speed: number,
    bones = false,
    look = 0,
    action: Action = 'walk',
    time = t,
  ) {
    const theta = TAU * cycles;
    const bounce = action === 'walk' ? speed * groundLift(d, cycles) : 0;
    const gait = d.legs === 1 ? 0 : d.legs <= 2 ? 1 : 0.52;
    const roll = -0.064 * speed * gait * Math.cos(theta) + 0.63 * d.balance;
    body.position.set(
      0.073 * speed * gait * Math.cos(theta),
      hipHeight(d) + bounce + 0.022 * Math.sin(3.4 * t) - 0.68 * Math.abs(d.balance),
      0,
    );
    body.rotation.set(
      0.055 * Math.cos(theta * 2) * speed + 0.135 * bounce,
      0.078 * speed * Math.sin(theta) * gait,
      roll,
    );
    head.rotation.set(
      -0.063 + 0.064 * Math.sin(t * 2.88) + 0.083 * speed * Math.sin(theta * 2 + 0.7),
      0.112 * Math.sin(t * 1.89) + look,
      -0.4 * roll + 0.071 * Math.sin(2.9 * t),
    );
    const target = action === 'walk' ? undefined : solve(action, time, body, head);
    coat.begin(target?.location);
    stir(t, cycles, bounce, target?.wingVal);
    animate(t, cycles + 0.05 * Math.sin(t * 2.3), bounce, target?.mouthOpen, target?.wingVal, target?.ear);
    rig.begin(bones);
    const hip = track(V(0, 0.01, -0.83 * length)),
      c = body.position,
      neck = track(V(0, 0.22, 0.58 * length));
    rig.line(hip, c);
    rig.line(c, neck);
    rig.line(neck, track(head.position.clone()));
    let contacts = 0;
    for (const [i, l] of legs.entries()) {
      const anchor = track(l.slot.hip.clone()),
        ik = target ? target.leg(i, l.slot, anchor) : legPose(d, l.slot, anchor, cycles, speed);
      if (ik.contact) contacts++;
      const end = ik.end;
      if (!target?.free) end.y = ik.contact ? 0.14 * l.r : Math.max(end.y, 0.14 * l.r);
      coat.limb(i, ik.mid, end, ik.contact ? 0 : -0.18, target?.free);
      feet[i].copy(end);
      rig.line(c, ik.root);
      rig.line(ik.root, ik.mid);
      rig.line(ik.mid, ik.end);
    }
    // For poses with a rolling or lowered torso a foot may cease to be
    // the lowest point. Settle against the same skinned surface as picking.
    rig.offset(0);
    if (target) {
      const g = coat.mesh.geometry;
      hull ??= new Float32Array(g.attributes.position.count * 3);
      posed(g, coat.skin.data, hull);
      const m = new T.Matrix4().makeRotationFromQuaternion(body.quaternion).elements;
      let min = Infinity;
      for (let j = 0; j < hull.length; j += 3)
        min = Math.min(min, hull[j] * m[1] + hull[j + 1] * m[5] + hull[j + 2] * m[9] + body.position.y);
      const lift = action === 'hover_flap' ? 0.27 : action === 'swim' ? 0.15 : 0;
      const delta = 0.003 - min + lift;
      body.position.y += delta;
      rig.offset(delta);
      contacts = 0;
      for (const f of feet) {
        f.y += delta;
        if (f.y <= 0.18) contacts++;
      }
    }
    if (size !== 1) for (const f of feet) f.multiplyScalar(size);
    coat.skin.update();
    return contacts;
  }
  return {
    pose,
    feet,
    head,
    body,
    coat,
    dispose() {
      coat.dispose();
      rig.dispose();
    },
  };
}
