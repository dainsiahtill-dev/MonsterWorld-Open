// All phases are turns, not render frames. Share these conversions between
// playback, the annotated time ruler, export and fixed-time browser tests.
export const chapters = [
  ['gait', '步态', '节拍与相位', 'LOCOMOTION'],
  ['bones', '骨架', '骨骼与关节', 'ANATOMY'],
  ['ik', '关节', '两段逆向运动学', 'KINEMATICS'],
  ['field', '隐式场', '一张连续的皮肤', 'IMPLICIT SURFACE'],
  ['mesh', '网格', '三角网格', 'TOPOLOGY'],
  ['weights', '权重', '双四元数蒙皮', 'SKINNING'],
  ['focus', '追踪', '曲面追踪', 'SURFACE TRACKING'],
  ['fur', '毛流', '毛发与微表面', 'MICROSURFACE'],
  ['beauty', '成像', '最终成像', 'RENDER'],
] as const;
export type Layer = (typeof chapters)[number][0];
export const layerIndex = (id: Layer) => chapters.findIndex((c) => c[0] === id);
export function layerOf(s: string | null): Layer {
  return chapters.find((c) => c[0] === s)?.[0] ?? 'gait';
}
export const clamp = (x: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
export const fract = (x: number) => x - Math.floor(x);
export const ease = (x: number) => clamp(x) ** 2 * (3 - 2 * clamp(x));
export const tau = Math.PI * 2;
export const colors = ['#f8ce71', '#50ecd2', '#ff9076', '#b4adff'] as const;
export const boneColor = (id: number) => colors[((id % colors.length) + colors.length) % colors.length];
export function timing(
  walkFrames: number,
  runFrames: number,
  cycles: number,
  running: boolean,
  offsets: number[],
) {
  const samples = running && runFrames > 0 ? runFrames : walkFrames - runFrames;
  const turns = Math.max(1, cycles);
  const period = Math.max(1, samples / turns);
  return { period, turns, samples, steps: offsets.map((x) => Math.round(x * period)) };
}
export function angle(a: number, b: number, c: number) {
  if (a * b < 1e-10) return null;
  return Math.acos(clamp((a * a + b * b - c * c) / (2 * a * b), -1, 1));
}
export function frameBox(w: number, h: number, solo: boolean) {
  const tall = w < h * 1.15;
  const unit = Math.max(0.66, Math.min(tall ? w / 415 : w / 1260, tall ? h / 680 : h / 645, 3.75));
  const aside = solo ? 0 : tall ? Math.min(h * 0.36, 233 * unit) : Math.min(0.36 * w, 400 * unit);
  const w0 = w - (tall ? 0 : aside),
    h0 = h - (tall ? aside : 0);
  return {
    w,
    h,
    tall,
    u: unit,
    vw: w0,
    vh: h0,
    cx: w0 * 0.5,
    cy: h0 * 0.52,
    dx: tall ? w * 0.5 : w - aside * 0.5,
    dy: tall ? h - aside * 0.5 : h * 0.5,
    aside,
  };
}
export type Layout = ReturnType<typeof frameBox>;
export const movieLength = 50;
// Use exact timeline cuts, no body morphing between separately solved rigs.
export function cue(seconds: number) {
  const t = clamp(seconds, 0, movieLength);
  const specimen = t < 3 ? 'eight' : t < 12 ? 'four' : t < 14 ? 'six' : t < 46 ? 'eight' : 'spider';
  const layer: Layer =
    t < 9
      ? 'beauty'
      : t < 16
        ? 'bones'
        : t < 28
          ? 'gait'
          : t < 32.5
            ? 'ik'
            : t < 36
              ? 'weights'
              : t < 39
                ? 'mesh'
                : 'beauty';
  const yaw =
    t < 3
      ? 1.04 + ease(t / 3) * 0.42
      : t < 9
        ? 0.68 + 0.59 * ease((t - 3) / 6)
        : t < 16
          ? 1.27 - 0.16 * ease((t - 9) / 7)
          : t < 28
            ? 1.11 + 0.22 * ease((t - 16) / 10)
            : t < 39
              ? 1.33 - 0.24 * ease((t - 28) / 11)
              : t < 46
                ? 1.09 + 0.36 * ease((t - 39) / 7)
                : 0.72 + 0.39 * ease((t - 46) / 4);
  const tempoTime =
    t < 16 ? t : t < 28 ? 16 + (t - 16) * 0.36 : t < 39 ? 20.32 + (t - 28) * 0.54 : 26.26 + (t - 39);
  const zoom =
    t < 3
      ? 0.99 + 0.035 * ease(t / 3)
      : t < 9
        ? 1.09 - 0.1 * ease((t - 3) / 6)
        : t < 39
          ? 1.095
          : t < 46
            ? 1.06 - 0.06 * ease((t - 39) / 7)
            : 1.25;
  // A locked composition for the two macro shots. Every pose can still be
  // rendered independently, including when seeking through the film backwards.
  const detail = t >= 16 && t < 20.8 ? 1 - ease((t - 19.5) / 1.3) : t >= 28 && t < 32.5 ? 0.95 : 0;
  return { t, layer, yaw, tempoTime, zoom, specimen, detail } as const;
}
