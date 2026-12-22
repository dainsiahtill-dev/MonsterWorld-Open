import * as T from 'three';
import { V, ball, group, between, mat, sweep, clear, TAU } from './shape';
import { type Design, groundLift, legPose, legSlot, hipHeight, palettes } from './design';
import { features } from './anatomy';
import { makeCoat } from './skin';

function limb(parent: T.Group, d: Design, i: number) {
  const slot = legSlot(d, i);
  const [, base, hi, cream, ink, accent] = palettes[d.colour],
    p = group(parent);
  p.userData.organ = 'legs';
  const r = d.legs === 1 ? 1.37 : d.legs <= 4 ? 1.08 : 0.82;
  const upper = group(p),
    lower = group(p);
  sweep(
    upper,
    [
      [0, -0.1, 0, 0.146 * r, base],
      [0, 0.12, 0, 0.196 * r, base],
      [0, 0.37, 0, 0.178 * r, hi],
      [0, 0.77, 0, 0.111 * r, base],
      [0, 1.03, 0, 0.117 * r, ink],
    ],
    16,
  );
  ball(upper, base, 0, 0.01, 0, 0.184 * r, 0.278, 0.18 * r);
  const knee = ball(p, ink, 0, 0, 0, 0.128 * r);
  ball(knee, accent, slot.side * 0.73, 0.05, 0.12, 0.37, 0.75, 0.71);
  sweep(
    lower,
    [
      [0, -0.04, 0, 0.105 * r, ink],
      [0, 0.21, 0, 0.121 * r, ink],
      [0, 0.28, 0, 0.126 * r, hi],
      [0, 0.34, 0, 0.119 * r, ink],
      [0, 0.79, 0, 0.083 * r, base],
      [0, 1.06, 0, 0.106 * r, cream],
    ],
    16,
  );
  const paw = group(p);
  paw.scale.setScalar(r);
  paw.rotation.y = slot.side * 0.21;
  ball(paw, cream, 0, -0.019, 0.023, 0.153, 0.116, 0.194);
  for (const x of [-1, 0, 1]) {
    ball(paw, hi, x * 0.094, -0.071, 0.159 - 0.027 * Math.abs(x), 0.071, 0.064, 0.098);
    ball(paw, mat(ink, 0.38), x * 0.092, -0.069, 0.216 - 0.028 * Math.abs(x), 0.037, 0.037, 0.065);
  }
  return { slot, upper, lower, knee, paw };
}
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
export function createAnimal(model: T.Group, d: Design, draft = false) {
  clear(model);
  const body = group(model),
    head = group(body);
  const coat = makeCoat(d, body, head, draft),
    animate = features(d, body, head);
  const legs = Array.from({ length: d.legs }, (_, i) => limb(model, d, i));
  const rig = skeleton(model, legs.length * 3 + 3);
  const feet = legs.map(() => V());
  const track = (p: T.Vector3) => p.applyQuaternion(body.quaternion).add(body.position);
  const length = d.length;
  function pose(t: number, cycles: number, speed: number, bones = false, look = 0) {
    const theta = TAU * cycles;
    const bounce = speed * groundLift(d, cycles);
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
    coat();
    animate(t, cycles + 0.05 * Math.sin(t * 2.3), bounce);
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
        ik = legPose(d, l.slot, anchor, cycles, speed);
      if (ik.contact && ik.end.y <= 0.18) contacts++;
      between(l.upper, ik.root, ik.mid);
      between(l.lower, ik.mid, ik.end);
      l.knee.position.copy(ik.mid);
      l.paw.position.copy(ik.end);
      l.paw.position.y = Math.max(0.14 * l.paw.scale.y, ik.end.y);
      l.paw.rotation.x = ik.contact ? 0 : -0.22;
      feet[i].copy(l.paw.position);
      rig.line(c, ik.root);
      rig.line(ik.root, ik.mid);
      rig.line(ik.mid, ik.end);
    }
    return contacts;
  }
  return { pose, feet, head, body };
}
