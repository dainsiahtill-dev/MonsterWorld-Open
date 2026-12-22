import { evaluateLifeAllometry } from '../../../packages/life-protocol/src/LifeGenome';
import * as T from 'three';
import { ball, group, mat, sculpt, sweep, TAU, V } from './shape';
import { palettes, type Design, type Organ } from './design';
const gleam = new T.MeshBasicMaterial({ color: '#fffde9' });
export function features(d: Design, body: T.Group, head: T.Group) {
  const [, base, hi, cream, ink, accent] = palettes[d.colour];
  const age = d.age === undefined ? undefined : evaluateLifeAllometry(d.age);
  const has = (id: Organ) => d.parts.includes(id);
  const eyes: T.Group[] = [],
    ears: T.Group[] = [],
    wings: T.Group[] = [];
  function organ(id: Organ, g: T.Group, s = 1) {
    g.userData.organ = id;
    g.scale.setScalar(
      d.size *
        s *
        (id === 'wings'
          ? (age?.wingSpanRatio ?? 1)
          : id === 'horns' || id === 'tuft'
            ? (age?.hornCrestRatio ?? 1)
            : 1),
    );
    return g;
  }
  for (const side of [-1, 1]) {
    const socket = group(head, 0.421 * side, 0.048, 0.568);
    socket.rotation.y = side * 0.51;
    const eye = group(socket);
    eye.scale.setScalar(age?.eyeRatio ?? 1);
    eye.scale.z *= 0.825;
    eyes.push(eye);
    ball(eye, ink, 0, 0, 0, 0.246, 0.272, 0.11);
    ball(eye, mat('#fff5d0', 0.39), 0, -0.011, 0.02, 0.226, 0.247, 0.1);
    ball(eye, mat('#482e34', 0.29), -0.013 * side, 0, 0.056, 0.218, 0.24, 0.113);
    ball(eye, mat(accent, 0.29), -0.014 * side, -0.02, 0.089, 0.19, 0.204, 0.095);
    ball(eye, mat('#111633', 0.18), -0.015 * side, 0.018, 0.112, 0.172, 0.196, 0.096);
    ball(eye, gleam, -0.06, 0.1, 0.194, 0.052, 0.06, 0.028);
    ball(eye, gleam, 0.066, -0.052, 0.199, 0.023, 0.025, 0.013);
    ball(socket, cream, 0.005, 0.315, -0.038, 0.102, 0.038, 0.046).rotation.z = -0.16 * side;
    for (let j = 0; j < 3; j++)
      ball(
        socket,
        hi,
        0.082 * j * side,
        -0.274 - 0.024 * (j % 2),
        0.03 - j * 0.018,
        0.026 - j * 0.004,
        0.016,
        0.018,
      );
    if (has('ears')) {
      const ear = organ('ears', group(head, 0.445 * side, 0.376, -0.07));
      ears.push(ear);
      sweep(
        ear,
        [
          [0, 0, 0, 0.126, base],
          [0.1 * side, 0.245, -0.02, 0.256, hi, 0.68],
          [0.248 * side, 0.52, -0.1, 0.193, base, 0.57],
          [0.298 * side, 0.709, -0.136, 0.1, ink, 0.6],
          [0.325 * side, 0.808, -0.148, 0.009, ink],
        ],
        20,
      );
      sweep(
        ear,
        [
          [side * 0.085, 0.17, 0.134, 0.023, cream],
          [side * 0.136, 0.322, 0.12, 0.149, cream, 0.45],
          [side * 0.218, 0.519, 0.02, 0.119, '#ef8762', 0.45],
          [side * 0.302, 0.71, -0.079, 0.008, '#feae76'],
        ],
        16,
      );
    }
    if (has('horns')) {
      const antler = organ('horns', group(head, 0.341 * side, 0.516, 0.217));
      const tip = '#fff2aa',
        bone = '#d98432';
      sweep(
        antler,
        [
          [0, -0.07, 0, 0.108, ink],
          [0.01 * side, 0.103, -0.03, 0.123, bone],
          [0.17 * side, 0.366, -0.127, 0.087, '#ffc760'],
          [0.221 * side, 0.596, -0.228, 0.053, '#fec058'],
          [0.176 * side, 0.766, -0.251, 0.004, tip],
        ],
        16,
      );
      sweep(antler, [
        [0.13 * side, 0.32, -0.107, 0.075, bone],
        [0.32 * side, 0.426, -0.039, 0.052, '#ffbf57'],
        [0.418 * side, 0.607, -0.087, 0.004, tip],
      ]);
      sweep(antler, [
        [0.2 * side, 0.49, -0.178, 0.054, bone],
        [0.08 * side, 0.626, -0.118, 0.031, '#ffbb58'],
        [0.084 * side, 0.76, -0.09, 0.004, tip],
      ]);
      for (let k = 0; k < 3; k++)
        ball(
          antler,
          mat(k === 1 ? tip : bone, 0.36, 0.32),
          0.012 * k * side,
          0.081 + 0.049 * k,
          -0.024 * k,
          0.137 - k * 0.008,
          0.037,
          0.137 - k * 0.008,
        );
    }
    for (const id of ['echo_pinna', 'branchial_plume', 'lamellar_club'] as const)
      if (has(id)) {
        const tip = id === 'lamellar_club',
          plume = id === 'branchial_plume';
        const pivot = organ(
          id,
          group(
            head,
            side * (tip ? 0.25 : 0.623),
            tip ? 0.61 : plume ? -0.017 : 0.285,
            tip ? 0.06 : -0.172,
          ),
          tip ? 1.48 : 1.66,
        );
        pivot.rotation.set(-0.22, side * -0.45, -side * (plume ? 1.88 : tip ? 0.19 : 0.81));
        sculpt(id, pivot, palettes[d.colour]).scale.x = side;
      }
    if (has('wings')) {
      const wing = organ('wings', group(body, 0.39 * side, 0.345, -0.106));
      wings.push(wing);
      for (let j = 0; j < 10; j++) {
        const t = j / 9;
        const root = group(wing, 0.075 * side * j * 0.37, 0.036, 0.245 - t * 0.65);
        const L = 0.91 + Math.sin(t * 2.43 + 0.33) * 0.68;
        sweep(
          root,
          [
            [0, 0, 0, 0.116, ink],
            [side * 0.39, 0.285, -0.175, 0.215, base, 0.48],
            [
              side * L * 0.735,
              0.36 + 0.45 * (1 - t),
              -0.32 - 0.45 * t,
              0.23 - t * 0.085,
              t < 0.34 ? hi : accent,
              0.38,
            ],
            [side * L, 0.5 + 0.62 * (1 - t), -0.47 - 0.91 * t, 0.008, cream],
          ],
          12,
          3,
          V(0, 0, 1),
        );
      }
      for (let j = 0; j < 5; j++) {
        const leaf = ball(
          wing,
          j < 3 ? cream : hi,
          side * (0.199 + j * 0.134),
          0.18 + 0.13 * j,
          0.111 - 0.1 * j,
          0.184,
          0.375,
          0.232,
        );
        leaf.rotation.z = -side * 0.72;
      }
    }
  }
  const openMouth = group(head, 0, -0.235, 0.869);
  ball(openMouth, '#501d30', 0, 0, 0, 0.132, 0.091, 0.024);
  ball(openMouth, '#f38787', 0, -0.041, 0.014, 0.085, 0.036, 0.017);
  const muzzle = group(head, 0, -0.124, 0.867);
  ball(muzzle, mat(ink, 0.36), 0, 0.034, 0.043, 0.129, 0.079, 0.068);
  ball(muzzle, gleam, -0.025, 0.071, 0.1, 0.023, 0.012, 0.008);
  for (const side of [-1, 1]) {
    sweep(
      muzzle,
      [
        [0, -0.026, 0.048, 0.016, ink],
        [0.053 * side, -0.076, 0.032, 0.016, ink],
        [0.121 * side, -0.082, 0.019, 0.013, ink],
        [0.195 * side, -0.042, 0.005, 0.003, ink],
      ],
      8,
    );
  }
  if (has('tuft')) {
    const crest = organ('tuft', group(head, 0, 0.662, 0.021));
    sweep(crest, [
      [0, -0.04, 0, 0.069, ink],
      [0, 0.14, -0.035, 0.046, accent],
      [0, 0.273, -0.12, 0.025, accent],
    ]);
    for (const side of [-1, 1])
      sweep(
        crest,
        [
          [0, 0.172, -0.062, 0.018, ink],
          [side * 0.127, 0.269, -0.068, 0.108, accent, 0.43],
          [side * 0.26, 0.352, -0.085, 0.085, accent, 0.47],
          [side * 0.397, 0.375, -0.112, 0.004, hi],
        ],
        12,
        3,
        V(0, 0, 1),
      );
    ball(crest, mat('#ffe67e', 0.23, 0.12), 0, 0.254, -0.08, 0.073);
  }
  if (has('pleated_sail')) {
    const sail = organ('pleated_sail', group(body, 0, 0.536, -0.312 * d.length), 1.81);
    sail.rotation.y = 1.57;
    sculpt('pleated_sail', sail, palettes[d.colour]);
  }
  if (has('imbricate_scutes')) {
    const plate = organ('imbricate_scutes', group(body, 0, 0.535, 0));
    for (let j = 0; j < 4; j++) {
      const shield = sculpt('imbricate_scutes', plate, palettes[d.colour]);
      shield.scale.set(1.48, 0.86, 1.19);
      shield.position.set(0, -0.018 * j * j, (0.23 - j * 0.298) * d.length);
    }
  }
  const tail = group(body, 0, 0.012, -1.032 * d.length);
  if (has('tail') || has('forked_fluke')) {
    const fin = has('forked_fluke');
    organ(fin ? 'forked_fluke' : 'tail', tail, 0.92);
    sweep(
      tail,
      [
        [0, 0, 0.1, 0.127, base],
        [0, 0.068, -0.244, 0.212, base],
        [0, 0.22, -0.49, 0.238, hi],
        [0, 0.441, -0.745, 0.205, cream],
        [0, 0.63, -0.824, fin ? 0.066 : 0.012, fin ? accent : cream],
      ],
      19,
    );
    if (fin) {
      const fork = sculpt('forked_fluke', tail, palettes[d.colour]);
      fork.position.set(0, 0.57, -0.8);
      fork.rotation.x = -0.91;
      fork.scale.setScalar(1.22);
    }
  }
  const curled = d.fitted?.some((k) => k[5] === 'K');
  if (curled)
    for (const [i, ear] of ears.entries()) {
      ear.scale.multiplyScalar(0.68);
      ear.position.set((i ? 1 : -1) * 0.56, 0.24, -0.18);
    }
  return (t: number, pace: number, bounce: number, open = 0, beat?: number, earVal = 0) => {
    openMouth.visible = open > 0.04;
    openMouth.scale.y = Math.max(0.03, open);
    const blink = Math.pow(Math.max(0, Math.cos(2.61 * t + 2.1)), 128);
    for (const e of eyes) e.scale.y = (age?.eyeRatio ?? 1) * (1 - 0.95 * blink);
    ears.forEach((e, i) => {
      e.rotation.x = -0.14 + 0.12 * earVal + Math.sin(t * 3 + i) * 0.092 + bounce * 0.86;
      e.rotation.z = (i ? -1 : 1) * (0.08 + 0.08 * Math.cos(2.3 * t + i));
    });
    wings.forEach((wing, i) => {
      wing.rotation.z = (i ? 1 : -1) * (0.04 + 0.49 * (beat ?? Math.sin(pace * TAU + 0.7)));
      wing.rotation.y = (i ? 1 : -1) * 0.12;
    });
    tail.rotation.y = 0.47 * Math.sin(3.23 * t + 0.71) + 0.19 * Math.cos(TAU * pace);
    tail.rotation.x = 0.11 * Math.sin(pace * TAU + 0.36) - bounce * 0.67;
  };
}
