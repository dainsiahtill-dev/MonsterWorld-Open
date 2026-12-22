export const scarStyles = ['blade', 'claw', 'lightning', 'frost', 'scorch', 'stump'] as const;
export type ScarStyle = (typeof scarStyles)[number];
type Stroke = readonly [number, number, number, number, number];
type Ring = readonly [number, number, number, number];
interface Pattern {
  strokes: readonly Stroke[];
  rings: readonly Ring[];
}
const frost: Stroke[] = [];
for (let i = 0; i < 6; i++) {
  const x = Math.cos((i * Math.PI) / 3),
    y = Math.sin((i * Math.PI) / 3);
  frost.push([0, 0, 0.83 * x, 0.83 * y, 0.034]);
  for (const side of [-1, 1])
    frost.push([0.44 * x, 0.44 * y, 0.62 * x - 0.23 * y * side, 0.62 * y + 0.23 * x * side, 0.027]);
}
const patterns: Record<ScarStyle, Pattern> = {
  blade: {
    strokes: [
      [-0.9, -0.24, -0.12, -0.03, 0.058],
      [-0.12, -0.03, 0.88, 0.28, 0.045],
    ],
    rings: [],
  },
  claw: {
    strokes: [
      [-0.82, -0.55, 0.64, -0.18, 0.049],
      [-0.83, -0.16, 0.84, 0.19, 0.055],
      [-0.64, 0.22, 0.72, 0.51, 0.042],
    ],
    rings: [],
  },
  lightning: {
    strokes: [
      [-0.75, 0.67, -0.27, 0.12, 0.057],
      [-0.27, 0.12, 0.07, 0.22, 0.055],
      [0.07, 0.22, -0.04, -0.14, 0.057],
      [-0.04, -0.14, 0.74, -0.68, 0.047],
      [-0.03, -0.13, 0.55, -0.02, 0.032],
    ],
    rings: [],
  },
  frost: { strokes: frost, rings: [] },
  scorch: {
    strokes: [
      [-0.32, -0.02, 0.17, 0.07, 0.31],
      [0.05, -0.12, 0.34, 0.0, 0.18],
      [-0.3, 0.11, -0.48, 0.34, 0.075],
    ],
    rings: [
      [0.02, 0.02, 0.54, 0.045],
      [-0.57, -0.31, 0.1, 0.036],
    ],
  },
  stump: {
    strokes: [[-0.39, -0.16, 0.28, 0.22, 0.045]],
    rings: [
      [0, 0, 0.66, 0.102],
      [0.025, 0.0, 0.35, 0.046],
    ],
  },
};
function capsule(x: number, y: number, [ax, ay, bx, by, r]: Stroke) {
  const dx = bx - ax,
    dy = by - ay,
    t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy) - r;
}
/** Signed distance in the local tangent plane; negative points lie inside the scar. */
export function scarDistance(style: ScarStyle, x: number, y: number) {
  const p = patterns[style];
  let distance = Infinity;
  for (const s of p.strokes) distance = Math.min(distance, capsule(x, y, s));
  for (const [cx, cy, r, w] of p.rings)
    distance = Math.min(distance, Math.abs(Math.hypot(x - cx, y - cy) - r) - w);
  return distance;
}
export function scarHeight(style: ScarStyle, x: number, y: number) {
  const d = scarDistance(style, x, y);
  return (
    -0.075 * Math.exp(-(Math.max(0, d + 0.035) ** 2) / 0.0032) +
    0.032 * Math.exp(-((d - 0.065) ** 2) / 0.0019)
  );
}
export function scarNormal(style: ScarStyle, x: number, y: number, strength = 1, epsilon = 0.005) {
  const dx =
    (strength * (scarHeight(style, x + epsilon, y) - scarHeight(style, x - epsilon, y))) / (2 * epsilon);
  const dy =
    (strength * (scarHeight(style, x, y + epsilon) - scarHeight(style, x, y - epsilon))) / (2 * epsilon);
  const l = Math.hypot(dx, dy, 1);
  return [-dx / l, -dy / l, 1 / l] as const;
}
const f = (n: number) => n.toFixed(9);
/** Shader and CPU share all stroke endpoints, ring radii and profile parameters. */
export const scarGLSL =
  `float mwCapsule(vec2 p,vec2 a,vec2 b,float r){vec2 v=b-a;return length(p-a-v*clamp(dot(p-a,v)/dot(v,v),0.,1.))-r;}
float mwScarDistance(int style,vec2 p){float d=1e20;
` +
  scarStyles
    .map((name, i) => {
      const s = patterns[name];
      return (
        'if(style==' +
        i +
        '){\n' +
        s.strokes
          .map(
            ([a, b, c, d, r]) =>
              'd=min(d,mwCapsule(p,vec2(' +
              f(a) +
              ',' +
              f(b) +
              '),vec2(' +
              f(c) +
              ',' +
              f(d) +
              '),' +
              f(r) +
              '));',
          )
          .join('\n') +
        s.rings
          .map(
            ([a, b, r, w]) =>
              'd=min(d,abs(length(p-vec2(' + f(a) + ',' + f(b) + '))-' + f(r) + ')-' + f(w) + ');',
          )
          .join('\n') +
        '\n}'
      );
    })
    .join('\n') +
  `return d;}
float mwScarHeight(int style,vec2 p){float d=mwScarDistance(style,p);float a=max(0.,d+.035),b=d-.065;return -.075*exp(-a*a/.0032)+.032*exp(-b*b/.0019);}`;
