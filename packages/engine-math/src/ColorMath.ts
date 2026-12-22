// UTF-8. Zero-dependency Color Space & Hex Conversion Math.
// Explicitly distinguishes raw sRGB [0, 1] ratios (required for genome serialization & Canvas 2D UI)
// from linear light values (unlike `new THREE.Color('#rrggbb')`, which auto-converts sRGB -> Linear).

import { clamp01 } from './Scalar.ts';

export type Rgb01 = [number, number, number];
export type Hsv01 = [number, number, number];

export function srgbHexToBytes(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  if (clean.length === 3) {
    const r = parseInt(clean[0]! + clean[0]!, 16);
    const g = parseInt(clean[1]! + clean[1]!, 16);
    const b = parseInt(clean[2]! + clean[2]!, 16);
    return [
      Number.isFinite(r) ? r : 128,
      Number.isFinite(g) ? g : 128,
      Number.isFinite(b) ? b : 128,
    ];
  }
  const n = parseInt(clean.slice(0, 6), 16);
  if (!Number.isFinite(n)) return [128, 128, 128];
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

/** Parses `#rgb` or `#rrggbb` into raw sRGB ratios in [0, 1] without sRGB->Linear gamma decode. */
export function srgbHexToRgb01(
  hex: string,
  fallback?: readonly [number, number, number],
): Rgb01 {
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(clean) && fallback) {
    return [fallback[0], fallback[1], fallback[2]];
  }
  const [r, g, b] = srgbHexToBytes(hex);
  return [r / 255, g / 255, b / 255];
}

export function srgbBytesToHex(r: number, g: number, b: number): string {
  const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const n = (clampByte(r) << 16) | (clampByte(g) << 8) | clampByte(b);
  return '#' + n.toString(16).padStart(6, '0');
}

export function srgb01ToHex(r: number, g: number, b: number): string {
  return srgbBytesToHex(clamp01(r) * 255, clamp01(g) * 255, clamp01(b) * 255);
}

export function rgbToHsv(r: number, g: number, b: number): Hsv01 {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  const s = max <= 1e-8 ? 0 : d / max;
  const v = max;
  if (d > 1e-8) {
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
  }
  return [h, s, v];
}

export function hsvToRgb(h: number, s: number, v: number): Rgb01 {
  const hh = ((h % 1) + 1) % 1;
  const ss = clamp01(s);
  const vv = clamp01(v);
  const i = Math.floor(hh * 6);
  const f = hh * 6 - i;
  const p = vv * (1 - ss);
  const q = vv * (1 - f * ss);
  const t = vv * (1 - (1 - f) * ss);
  switch (i % 6) {
    case 0: return [vv, t, p];
    case 1: return [q, vv, p];
    case 2: return [p, vv, t];
    case 3: return [p, q, vv];
    case 4: return [t, p, vv];
    default: return [vv, p, q];
  }
}

export function hsvToHex(h: number, s: number, v: number): string {
  const [r, g, b] = hsvToRgb(h, s, v);
  return srgb01ToHex(r, g, b);
}

/** Converts HSL (`h` in degrees or [0, 360) when `hDegrees=true`, `s,l` in [0, 1]) to raw sRGB [0, 1]. */
export function hslToRgb01(hDeg: number, s: number, l: number): Rgb01 {
  const hh = (((hDeg / 360) % 1) + 1) % 1;
  const ss = clamp01(s);
  const ll = clamp01(l);
  if (ss <= 1e-8) return [ll, ll, ll];
  const q = ll < 0.5 ? ll * (1 + ss) : ll + ss - ll * ss;
  const p = 2 * ll - q;
  const hue2rgb = (tIn: number): number => {
    let t = tIn;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [hue2rgb(hh + 1 / 3), hue2rgb(hh), hue2rgb(hh - 1 / 3)];
}

export function hslToHex(hDeg: number, s: number, l: number): string {
  const [r, g, b] = hslToRgb01(hDeg, s, l);
  return srgb01ToHex(r, g, b);
}

/** Shortest-arc HSV interpolation between two `#rrggbb` colors with optional hue/sat/val perturbation. */
export function blendHexHsv(
  hexA: string,
  hexB: string,
  t: number,
  hueShift = 0,
  satScale = 1,
  valScale = 1,
): string {
  const [r1, g1, b1] = srgbHexToRgb01(hexA);
  const [r2, g2, b2] = srgbHexToRgb01(hexB);
  const [h1, s1, v1] = rgbToHsv(r1, g1, b1);
  const [h2, s2, v2] = rgbToHsv(r2, g2, b2);
  let dh = h2 - h1;
  if (dh > 0.5) dh -= 1;
  if (dh < -0.5) dh += 1;
  const u = clamp01(t);
  const h = (((h1 + dh * u + hueShift) % 1) + 1) % 1;
  const s = clamp01((s1 + (s2 - s1) * u) * satScale);
  const v = clamp01((v1 + (v2 - v1) * u) * valScale);
  return hsvToHex(h, s, v);
}

export function srgbChannelToLinear(c: number): number {
  const x = clamp01(c);
  return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
}

export function linearChannelToSrgb(c: number): number {
  const x = clamp01(c);
  return x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
}

export function srgbHexToLinearRgb(hex: string): Rgb01 {
  const [r, g, b] = srgbHexToRgb01(hex);
  return [srgbChannelToLinear(r), srgbChannelToLinear(g), srgbChannelToLinear(b)];
}
