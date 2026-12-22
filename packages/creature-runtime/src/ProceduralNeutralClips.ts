// Project-authored neutral curves, Y up and +Z forward. No external motion archive is needed.
import type { NeutralClip } from './NeutralMotion';
import type { NeutralId } from './NeutralTypes';

function eulerToQuat(pitchX: number, yawY: number, rollZ: number): [number, number, number, number] {
  const hx = pitchX * 0.5;
  const hy = yawY * 0.5;
  const hz = rollZ * 0.5;
  const sx = Math.sin(hx),
    cx = Math.cos(hx);
  const sy = Math.sin(hy),
    cy = Math.cos(hy);
  const sz = Math.sin(hz),
    cz = Math.cos(hz);
  const qx = cy * sx * cz + sy * cx * sz;
  const qy = sy * cx * cz - cy * sx * sz;
  const qz = cy * cx * sz - sy * sx * cz;
  const qw = cy * cx * cz + sy * sx * sz;
  const len = Math.hypot(qx, qy, qz, qw) || 1;
  return [qx / len, qy / len, qz / len, qw / len];
}

function writePose7(
  row: number[],
  offset: number,
  px: number,
  py: number,
  pz: number,
  pitchX = 0,
  yawY = 0,
  rollZ = 0,
): void {
  const q = eulerToQuat(pitchX, yawY, rollZ);
  row[offset] = px;
  row[offset + 1] = py;
  row[offset + 2] = pz;
  row[offset + 3] = q[0];
  row[offset + 4] = q[1];
  row[offset + 5] = q[2];
  row[offset + 6] = q[3];
}

function bell(u: number, peak = 0.42): number {
  if (u <= 0 || u >= 1) return 0;
  if (u < peak) {
    const t = u / peak;
    return t * t * (3 - 2 * t);
  }
  const t = (1 - u) / Math.max(1e-4, 1 - peak);
  return t * t * (3 - 2 * t);
}

function buildClip(
  id: NeutralId,
  durationSec: number,
  frameCount: number,
  loop: boolean,
  rootMode: 'grounded' | 'freebody',
  handDrive: boolean,
  peakTime01: number,
  evalFrame: (u: number, row: number[]) => void,
): NeutralClip {
  const frames: number[][] = [];
  for (let i = 0; i < frameCount; i++) {
    const u = loop ? i / frameCount : i / Math.max(1, frameCount - 1);
    const row = new Array<number>(46).fill(0);
    for (let blk = 0; blk < 6; blk++) row[blk * 7 + 6] = 1;
    evalFrame(u, row);
    frames.push(row);
  }
  return {
    id,
    durationSec,
    frameCount,
    loop,
    rootMode,
    handDrive,
    peakTime01,
    frames,
  };
}

let _fallbackMap: Map<NeutralId, NeutralClip> | null = null;

function buildAllFallbackClips(): Map<NeutralId, NeutralClip> {
  const map = new Map<NeutralId, NeutralClip>();
  const add = (clip: NeutralClip) => map.set(clip.id, clip);
  const TAU = Math.PI * 2;

  add(
    buildClip('hover_flap', 1.52, 32, true, 'freebody', false, 0.25, (u, r) => {
      const ph = u * TAU * 2;
      const beat = Math.sin(ph);
      const lift = 0.08 * Math.sin(ph - 0.55);
      writePose7(r, 0, 0, 0.14 + lift, 0.03 * Math.cos(ph), -0.1 + 0.05 * beat, 0, 0);
      writePose7(r, 7, 0, 0.12 + lift * 0.85, 0.06, -0.08 + 0.04 * beat, 0, 0);
      writePose7(r, 14, 0.05, 0.08 + 0.08 * beat, 0.04, -0.14, 0, 0.12 * beat);
      writePose7(r, 21, -0.05, 0.08 + 0.08 * beat, 0.04, -0.14, 0, -0.12 * beat);
      writePose7(r, 28, 0.02, 0.16 + 0.04 * beat, -0.08, 0.24, 0, 0);
      writePose7(r, 35, -0.02, 0.16 + 0.04 * beat, -0.08, 0.24, 0, 0);
      r[42] = 0.12 + 0.08 * Math.max(0, beat);
      r[43] = 0.28;
      r[44] = beat;
    }),
  );

  add(
    buildClip('bite', 0.68, 24, false, 'grounded', false, 0.42, (u, r) => {
      const wind = u < 0.28 ? Math.sin((u / 0.28) * Math.PI * 0.5) : 0;
      const snap = u >= 0.24 ? bell((u - 0.24) / 0.76, 0.24) : 0;
      writePose7(
        r,
        0,
        0,
        -0.04 * wind + 0.03 * snap,
        -0.08 * wind + 0.24 * snap,
        -0.12 * wind + 0.18 * snap,
        0,
        0,
      );
      writePose7(
        r,
        7,
        0,
        0.06 * wind - 0.05 * snap,
        -0.1 * wind + 0.36 * snap,
        -0.26 * wind + 0.34 * snap,
        0,
        0,
      );
      r[42] = u < 0.36 ? Math.min(1, (u / 0.36) * 0.92) : Math.max(0, 0.92 * (1 - (u - 0.36) / 0.24));
      r[43] = -0.35 * snap;
      r[44] = 0.24 * snap;
    }),
  );

  add(
    buildClip('strike', 0.66, 24, false, 'grounded', true, 0.4, (u, r) => {
      const wind = u < 0.28 ? Math.sin((u / 0.28) * Math.PI * 0.5) : 0;
      const slash = u >= 0.22 ? bell((u - 0.22) / 0.78, 0.24) : 0;
      writePose7(
        r,
        0,
        0,
        -0.03 * wind + 0.04 * slash,
        0.16 * slash,
        0.1 * slash,
        0.18 * slash - 0.1 * wind,
        0,
      );
      writePose7(r, 7, 0, 0.02 * slash, 0.18 * slash, 0.08 * slash, 0.12 * slash, 0);
      writePose7(r, 14, 0.06 * wind, 0.05 * slash, -0.06 * slash, -0.16 * slash, 0, 0);
      writePose7(
        r,
        21,
        -0.24 * wind + 0.42 * slash,
        0.24 * wind + 0.28 * slash,
        -0.12 * wind + 0.38 * slash,
        -0.35 * wind + 0.32 * slash,
        0.45 * slash,
        0,
      );
      r[42] = 0.38 * slash;
      r[44] = 0.32 * slash;
    }),
  );

  add(
    buildClip('charge', 0.76, 24, false, 'grounded', false, 0.45, (u, r) => {
      const coil = u < 0.3 ? Math.sin((u / 0.3) * Math.PI * 0.5) : 0;
      const ram = u >= 0.24 ? bell((u - 0.24) / 0.76, 0.28) : 0;
      writePose7(
        r,
        0,
        0,
        -0.07 * coil + 0.05 * ram,
        -0.12 * coil + 0.32 * ram,
        0.1 * coil + 0.24 * ram,
        0,
        0,
      );
      writePose7(
        r,
        7,
        0,
        -0.08 * coil - 0.06 * ram,
        -0.1 * coil + 0.38 * ram,
        0.22 * coil + 0.36 * ram,
        0,
        0,
      );
      r[42] = 0.22 * ram;
      r[43] = -0.45 * ram;
      r[44] = -0.32 * ram;
    }),
  );

  add(
    buildClip('headbutt', 0.72, 24, false, 'grounded', false, 0.42, (u, r) => {
      const lift = u < 0.34 ? Math.sin((u / 0.34) * Math.PI * 0.5) : 0;
      const slam = u >= 0.28 ? bell((u - 0.28) / 0.72, 0.24) : 0;
      writePose7(
        r,
        0,
        0,
        0.08 * lift - 0.05 * slam,
        -0.08 * lift + 0.26 * slam,
        -0.18 * lift + 0.28 * slam,
        0,
        0,
      );
      writePose7(
        r,
        7,
        0,
        0.16 * lift - 0.14 * slam,
        -0.08 * lift + 0.34 * slam,
        -0.32 * lift + 0.46 * slam,
        0,
        0,
      );
      r[42] = 0.25 * slam;
      r[44] = 0.3 * lift - 0.2 * slam;
    }),
  );

  add(
    buildClip('spit', 0.78, 24, false, 'grounded', false, 0.44, (u, r) => {
      const inhale = u < 0.36 ? Math.sin((u / 0.36) * Math.PI * 0.5) : 0;
      const blast = u >= 0.32 ? bell((u - 0.32) / 0.68, 0.22) : 0;
      writePose7(
        r,
        0,
        0,
        0.05 * inhale - 0.02 * blast,
        -0.1 * inhale + 0.18 * blast,
        -0.16 * inhale + 0.14 * blast,
        0,
        0,
      );
      writePose7(
        r,
        7,
        0,
        0.1 * inhale - 0.04 * blast,
        -0.12 * inhale + 0.28 * blast,
        -0.28 * inhale + 0.22 * blast,
        0,
        0,
      );
      r[42] = Math.min(1, 0.25 * inhale + 0.92 * blast);
      r[44] = 0.26 * blast;
    }),
  );

  add(
    buildClip('roar', 1.15, 28, false, 'grounded', false, 0.46, (u, r) => {
      const swell = bell(u, 0.38);
      const vib = Math.sin(u * TAU * 4) * 0.04 * swell;
      writePose7(r, 0, 0, 0.08 * swell, 0.06 * swell, -0.2 * swell, vib, 0);
      writePose7(r, 7, 0, 0.18 * swell, 0.1 * swell, -0.42 * swell, vib * 1.6, 0);
      r[42] = Math.min(1, swell * 0.96);
      r[43] = 0.45 * swell;
      r[44] = 0.55 * swell;
    }),
  );

  add(
    buildClip('roar_epic', 1.45, 32, false, 'grounded', true, 0.48, (u, r) => {
      const swell = bell(u, 0.4);
      const vib = Math.sin(u * TAU * 5) * 0.05 * swell;
      writePose7(r, 0, 0, 0.12 * swell, 0.08 * swell, -0.26 * swell, vib, 0);
      writePose7(r, 7, 0, 0.24 * swell, 0.12 * swell, -0.52 * swell, vib * 1.8, 0);
      writePose7(r, 14, 0.18 * swell, 0.26 * swell, 0.08 * swell, -0.42 * swell, 0, 0.25 * swell);
      writePose7(r, 21, -0.18 * swell, 0.26 * swell, 0.08 * swell, -0.42 * swell, 0, -0.25 * swell);
      r[42] = Math.min(1, swell);
      r[43] = 0.62 * swell;
      r[44] = 0.78 * swell;
    }),
  );

  add(
    buildClip('flinch', 0.48, 18, false, 'grounded', false, 0.28, (u, r) => {
      const jolt = bell(u, 0.24);
      writePose7(r, 0, 0, -0.04 * jolt, -0.16 * jolt, -0.18 * jolt, 0.1 * jolt, -0.08 * jolt);
      writePose7(r, 7, 0, 0.06 * jolt, -0.2 * jolt, -0.28 * jolt, 0.16 * jolt, 0);
      r[42] = 0.42 * jolt;
      r[43] = -0.5 * jolt;
      r[44] = -0.28 * jolt;
    }),
  );

  add(
    buildClip('block', 0.85, 24, false, 'grounded', true, 0.35, (u, r) => {
      const guard = bell(u, 0.3);
      writePose7(r, 0, 0, -0.08 * guard, -0.06 * guard, 0.14 * guard, 0, 0);
      writePose7(r, 7, 0, -0.06 * guard, -0.04 * guard, 0.24 * guard, 0, 0);
      writePose7(r, 14, -0.1 * guard, 0.16 * guard, 0.18 * guard, -0.36 * guard, -0.28 * guard, 0);
      writePose7(r, 21, 0.1 * guard, 0.16 * guard, 0.18 * guard, -0.36 * guard, 0.28 * guard, 0);
      r[43] = -0.3 * guard;
      r[44] = -0.45 * guard;
    }),
  );

  add(
    buildClip('stun', 1.6, 28, true, 'grounded', false, 0.5, (u, r) => {
      const ph = u * TAU;
      writePose7(
        r,
        0,
        0.06 * Math.sin(ph),
        -0.07,
        0.04 * Math.cos(ph),
        0.12,
        0.1 * Math.sin(ph),
        0.12 * Math.sin(ph),
      );
      writePose7(
        r,
        7,
        0.1 * Math.sin(ph + 0.5),
        -0.09,
        0.05 * Math.cos(ph),
        0.22,
        0.18 * Math.cos(ph),
        0.16 * Math.sin(ph),
      );
      r[42] = 0.22;
      r[43] = -0.4;
      r[45] = -0.55;
    }),
  );

  add(
    buildClip('scared', 0.95, 24, false, 'grounded', false, 0.42, (u, r) => {
      const cower = bell(u, 0.36);
      const shiver = Math.sin(u * TAU * 6) * 0.025 * cower;
      writePose7(r, 0, shiver, -0.11 * cower, -0.12 * cower, 0.14 * cower, 0, shiver);
      writePose7(r, 7, shiver * 1.4, -0.12 * cower, -0.14 * cower, 0.24 * cower, 0, 0);
      r[42] = 0.3 * cower;
      r[43] = -0.65 * cower;
      r[44] = -0.55 * cower;
    }),
  );

  add(
    buildClip('death', 1.35, 28, false, 'freebody', false, 0.85, (u, r) => {
      const fall = u < 0.78 ? (u / 0.78) * (u / 0.78) * (3 - 2 * (u / 0.78)) : 1;
      writePose7(r, 0, 0.06 * fall, -0.18 * fall, 0, 0.12 * fall, 0, 0.62 * fall);
      writePose7(r, 7, 0.08 * fall, -0.22 * fall, 0.04 * fall, 0.26 * fall, 0, 0.68 * fall);
      r[42] = 0.18 * (1 - fall * 0.5);
      r[43] = -0.6 * fall;
      r[44] = -0.4 * fall;
      r[45] = -0.85 * fall;
    }),
  );

  add(
    buildClip('alert', 0.92, 24, false, 'grounded', false, 0.4, (u, r) => {
      const perk = bell(u, 0.32);
      const look = Math.sin(u * TAU * 1.2) * 0.22 * perk;
      writePose7(r, 0, 0, 0.05 * perk, 0.03 * perk, -0.1 * perk, look * 0.45, 0);
      writePose7(r, 7, 0.06 * Math.sin(u * TAU), 0.12 * perk, 0.06 * perk, -0.2 * perk, look, 0);
      r[43] = 0.65 * perk;
      r[44] = 0.22 * perk;
      r[45] = 0.35 * perk;
    }),
  );

  add(
    buildClip('eat', 1.65, 28, true, 'grounded', false, 0.45, (u, r) => {
      const dip = 0.55 + 0.45 * Math.sin(u * TAU);
      const chew = Math.max(0, Math.sin(u * TAU * 3));
      writePose7(r, 0, 0, -0.06 * dip, 0.05 * dip, 0.16 * dip, 0, 0);
      writePose7(r, 7, 0, -0.18 * dip, 0.14 * dip, 0.46 * dip, 0.04 * Math.sin(u * TAU * 2), 0);
      r[42] = 0.42 * chew;
    }),
  );

  add(
    buildClip('drink', 1.65, 28, true, 'grounded', false, 0.5, (u, r) => {
      const dip = 0.65 + 0.35 * Math.sin(u * TAU);
      const sip = Math.max(0, Math.sin(u * TAU * 2));
      writePose7(r, 0, 0, -0.07 * dip, 0.06 * dip, 0.18 * dip, 0, 0);
      writePose7(r, 7, 0, -0.22 * dip, 0.16 * dip, 0.52 * dip, 0, 0);
      r[42] = 0.24 * sip;
    }),
  );

  add(
    buildClip('sleep', 2.4, 28, true, 'freebody', false, 0.5, (u, r) => {
      const breath = Math.sin(u * TAU);
      writePose7(r, 0, 0, -0.14 + 0.02 * breath, 0, 0.1 + 0.02 * breath, 0, 0.06);
      writePose7(r, 7, 0, -0.18 + 0.02 * breath, 0.06, 0.32 + 0.03 * breath, 0.1, 0.08);
      r[43] = -0.35;
      r[44] = -0.45;
      r[45] = -0.9;
    }),
  );

  add(
    buildClip('dust_roll', 1.25, 28, false, 'freebody', false, 0.5, (u, r) => {
      const env = bell(u, 0.5);
      const shake = Math.sin(u * TAU * 4) * env;
      writePose7(r, 0, 0, -0.08 * env, 0, 0.08 * env, 0, 0.24 * shake);
      writePose7(r, 7, 0, -0.06 * env, 0.04 * env, 0.16 * env, 0, -0.26 * shake);
      r[43] = 0.35 * shake;
      r[44] = 0.38 * Math.abs(shake);
    }),
  );

  add(
    buildClip('sneeze', 0.86, 24, false, 'grounded', false, 0.52, (u, r) => {
      const drawUp = u < 0.48 ? Math.sin((u / 0.48) * Math.PI * 0.5) : 0;
      const achoo = u >= 0.45 ? bell((u - 0.45) / 0.55, 0.2) : 0;
      writePose7(
        r,
        0,
        0,
        0.06 * drawUp - 0.04 * achoo,
        -0.06 * drawUp + 0.14 * achoo,
        -0.16 * drawUp + 0.22 * achoo,
        0,
        0,
      );
      writePose7(
        r,
        7,
        0,
        0.14 * drawUp - 0.12 * achoo,
        -0.08 * drawUp + 0.22 * achoo,
        -0.3 * drawUp + 0.38 * achoo,
        0,
        0,
      );
      r[42] = 0.2 * drawUp + 0.72 * achoo;
      r[45] = -0.8 * (drawUp * 0.6 + achoo);
    }),
  );

  add(
    buildClip('swim', 1.5, 28, true, 'freebody', true, 0.5, (u, r) => {
      const ph = u * TAU;
      const wave = Math.sin(ph);
      writePose7(r, 0, 0.05 * wave, 0.03 * Math.cos(ph * 2), 0.04, -0.06, 0.14 * wave, 0.06 * wave);
      writePose7(r, 7, 0.03 * Math.sin(ph + 0.8), 0.04, 0.06, -0.08, 0.1 * Math.sin(ph + 0.8), 0);
      writePose7(r, 14, 0.08, 0.04 * Math.cos(ph), -0.1 * wave, 0.18 * wave, 0, 0);
      writePose7(r, 21, -0.08, 0.04 * Math.cos(ph), 0.1 * wave, -0.18 * wave, 0, 0);
      writePose7(r, 28, 0.03, 0.08 * wave, -0.08, 0.22 * wave, 0, 0);
      writePose7(r, 35, -0.03, -0.08 * wave, -0.08, -0.22 * wave, 0, 0);
      r[44] = 0.45 * wave;
    }),
  );

  add(
    buildClip('happy', 1.05, 28, false, 'grounded', true, 0.46, (u, r) => {
      const env = bell(u, 0.46);
      const hop = Math.abs(Math.sin(u * Math.PI * 2)) * env;
      const wag = Math.sin(u * TAU * 2) * 0.12 * env;
      writePose7(r, 0, 0, 0.22 * hop, 0.05 * hop, -0.16 * hop, wag * 0.6, 0);
      writePose7(r, 7, 0, 0.26 * hop, 0.08 * hop, -0.26 * hop, wag, 0);
      writePose7(r, 14, 0.12 * hop, 0.22 * hop, 0.08 * hop, -0.35 * hop, 0, 0.2 * hop);
      writePose7(r, 21, -0.12 * hop, 0.22 * hop, 0.08 * hop, -0.35 * hop, 0, -0.2 * hop);
      writePose7(r, 28, 0, 0.12 * hop, 0, 0.1 * hop, 0, 0);
      writePose7(r, 35, 0, 0.12 * hop, 0, 0.1 * hop, 0, 0);
      r[42] = 0.48 * env;
      r[43] = 0.55 * env;
      r[44] = 0.72 * hop;
    }),
  );

  add(
    buildClip('angry', 0.96, 24, false, 'grounded', true, 0.42, (u, r) => {
      const flex = bell(u, 0.38);
      writePose7(r, 0, 0, 0.05 * flex, 0.08 * flex, -0.12 * flex, 0, 0);
      writePose7(r, 7, 0, 0.08 * flex, 0.12 * flex, -0.18 * flex, 0, 0);
      writePose7(r, 14, 0.16 * flex, 0.18 * flex, 0.06 * flex, -0.28 * flex, 0, 0.22 * flex);
      writePose7(r, 21, -0.16 * flex, 0.18 * flex, 0.06 * flex, -0.28 * flex, 0, -0.22 * flex);
      r[42] = 0.44 * flex;
      r[43] = 0.35 * flex;
      r[44] = 0.48 * flex;
    }),
  );

  add(
    buildClip('dance', 1.6, 32, true, 'grounded', true, 0.5, (u, r) => {
      const ph = u * TAU;
      const groove = Math.sin(ph);
      const bounce = Math.abs(Math.sin(ph * 2));
      writePose7(
        r,
        0,
        0.08 * groove,
        0.09 * bounce - 0.03,
        0,
        -0.06 * bounce,
        0.14 * groove,
        0.08 * groove,
      );
      writePose7(r, 7, 0.1 * groove, 0.11 * bounce, 0.04, -0.12 * bounce, 0.2 * groove, 0.06 * groove);
      writePose7(
        r,
        14,
        0.1,
        0.16 * Math.max(0, groove),
        0.08,
        -0.26 * Math.max(0, groove),
        0,
        0.18 * groove,
      );
      writePose7(
        r,
        21,
        -0.1,
        0.16 * Math.max(0, -groove),
        0.08,
        -0.26 * Math.max(0, -groove),
        0,
        0.18 * groove,
      );
      r[42] = 0.28 * bounce;
      r[43] = 0.4 * bounce;
      r[44] = 0.46 * bounce;
    }),
  );

  add(
    buildClip('look_around', 1.35, 28, false, 'grounded', false, 0.5, (u, r) => {
      const env = bell(u, 0.5);
      const scan = Math.sin(u * TAU) * 0.34 * env;
      writePose7(r, 0, 0, 0.03 * env, 0, -0.06 * env, scan * 0.38, 0);
      writePose7(r, 7, 0.08 * Math.sin(u * TAU), 0.08 * env, 0.04 * env, -0.14 * env, scan, 0);
      r[43] = 0.45 * env;
      r[44] = 0.18 * env;
    }),
  );

  return map;
}

export function getFallbackNeutralClip(id: NeutralId): NeutralClip | undefined {
  if (!_fallbackMap) {
    _fallbackMap = buildAllFallbackClips();
  }
  return _fallbackMap.get(id);
}
