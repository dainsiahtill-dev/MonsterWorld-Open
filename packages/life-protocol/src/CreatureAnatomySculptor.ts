// UTF-8. 100% Clean-Room Procedural Creature Anatomy Sculptor:
// - Exact Tapered Cone-Capsule SDF (`sdfTaperedCapsule`) & Smooth Subtraction (`smaxPoly`)
// - Sculpted Procedural Organ Rig Attachments (Layered Iris Eyes, Swept Ribbed Horns/Ears,
//   Curved Dorsal Osteoderm Plates, 3-Toe Claws, Fangs/Beak, Translucent Veined Wing Membranes,
//   Tail Blade/Caudal Fin, and Layered Mane Fur Tufts)
// - Voronoi Dermal Scale Micro-Relief & Rich Multi-Species Turing PBR Texture Baker.

import {
  Bone,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  Color,
  ConeGeometry,
  DoubleSide,
  Group,
  LinearFilter,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Quaternion,
  SphereGeometry,
  SRGBColorSpace,
  Vector3,
} from 'three';
import { bakePeriodicSobelNormalRgba } from '@monster-world/engine-math/MeshProcessing';
import { srgbHexToRgb01 } from '@monster-world/engine-math/ColorMath';
import { mulberry32 } from '@monster-world/engine-math/Noise';
import { smaxPoly } from '@monster-world/engine-math/SDF';
import type { RiggedGlbBoneSpec, RiggedGlbRgbaImage } from '@monster-world/engine-formats/export/RiggedGlbExporter';
import { solveGrayScottField } from '@monster-world/engine-skinpaint/palette/turing-pattern';
import { evaluateLifeAllometry, type LifeGenomeV1 } from './LifeGenome';

export { smaxPoly };

/** Exact signed distance to a linearly tapered capsule (cone-sphere) from A(rA) to B(rB). */
export function sdfTaperedCapsule(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  rA: number, rB: number,
): number {
  const bax = bx - ax, bay = by - ay, baz = bz - az;
  const pax = px - ax, pay = py - ay, paz = pz - az;
  const l2 = bax * bax + bay * bay + baz * baz;
  if (l2 < 1e-9) return Math.hypot(pax, pay, paz) - Math.max(rA, rB);
  const t = Math.max(0, Math.min(1, (pax * bax + pay * bay + paz * baz) / l2));
  const dx = pax - bax * t;
  const dy = pay - bay * t;
  const dz = paz - baz * t;
  const r = rA + (rB - rA) * t;
  return Math.hypot(dx, dy, dz) - r;
}

const hexToRgb01 = (hex: string): [number, number, number] => srgbHexToRgb01(hex, [0.38, 0.68, 0.66]);

// 6 Natural Gray-Scott Reaction-Diffusion Morphogen Presets (spots, stripes, rosettes, labyrinth, bands, coral)
const TURING_PRESETS: readonly { feed: number; kill: number }[] = [
  { feed: 0.036, kill: 0.062 }, // leopard rosettes
  { feed: 0.042, kill: 0.060 }, // zebra/tiger stripes
  { feed: 0.029, kill: 0.057 }, // labyrinthine coral scales
  { feed: 0.054, kill: 0.063 }, // frog bio-blotches
  { feed: 0.026, kill: 0.055 }, // speckled reef spots
  { feed: 0.038, kill: 0.061 }, // reticulated giraffe plates
];

/** Fast tiled 2D Voronoi cellular scale height [0..1] for reptilian/dermal micro-relief. */
function sampleVoronoiScales(u: number, v: number, cellsU: number, cellsV: number): number {
  const gx = u * cellsU;
  const gy = v * cellsV;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  let d1 = 9;
  let d2 = 9;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = ((ix + dx) % cellsU + cellsU) % cellsU;
      const cy = ((iy + dy) % cellsV + cellsV) % cellsV;
      // Deterministic tileable jitter hash
      const h1 = Math.sin(cx * 127.1 + cy * 311.7) * 43758.5453;
      const h2 = Math.sin(cx * 269.5 + cy * 183.3) * 43758.5453;
      const fx = ix + dx + 0.18 + 0.64 * (h1 - Math.floor(h1));
      const fy = iy + dy + 0.18 + 0.64 * (h2 - Math.floor(h2));
      const dist = Math.hypot(gx - fx, gy - fy);
      if (dist < d1) { d2 = d1; d1 = dist; }
      else if (dist < d2) { d2 = dist; }
    }
  }
  // Smooth beveled hexagonal scale dome: crisp dark groove at boundary, raised dome at center
  const edge = Math.min(1, Math.max(0, (d2 - d1) * 2.4));
  return Math.pow(edge, 0.55) * (1 - Math.min(0.65, d1 * 0.55));
}

/**
 * Bakes rich 256x256 biological PBR maps combining:
 *  - Gray-Scott Turing Reaction-Diffusion organic pigment patterns (always active, seeded)
 *  - Tiled Voronoi dermal scales & micro-pore height/normal relief
 *  - Dorsal-to-ventral countershading & iridescent ridge sheen
 */
export function bakeRichBiologicalPbrTextures(
  genome: LifeGenomeV1,
  texSize = 256,
): { baseColor: RiggedGlbRgbaImage; normal: RiggedGlbRgbaImage; orm: RiggedGlbRgbaImage } {
  const size = Math.max(128, Math.min(512, texSize));
  const preset = TURING_PRESETS[Math.abs(genome.seed) % TURING_PRESETS.length]!;
  const feed = genome.integument.turing?.feed ?? preset.feed;
  const kill = genome.integument.turing?.kill ?? preset.kill;

  const field = solveGrayScottField({
    feed,
    kill,
    seed: genome.seed,
    gridSize: 64,
    iterations: 260,
  });

  const baseRgb = hexToRgb01(genome.integument.baseHex);
  const accentRgb = hexToRgb01(genome.integument.accentHex);
  const bellyRgb = hexToRgb01(genome.integument.bellyHex);
  // Dark ridge/groove tint for anatomical depth
  const darkRgb: [number, number, number] = [baseRgb[0] * 0.34, baseRgb[1] * 0.32, baseRgb[2] * 0.36];

  const baseRgba = new Uint8Array(size * size * 4);
  const normRgba = new Uint8Array(size * size * 4);
  const ormRgba = new Uint8Array(size * size * 4);
  const relief = new Float32Array(size * size);

  const sampleTuring = (u: number, v: number): number => {
    const n = field.size;
    const fx = (((u % 1) + 1) % 1) * n;
    const fy = (((v % 1) + 1) % 1) * n;
    const x0 = Math.floor(fx) % n;
    const y0 = Math.floor(fy) % n;
    const x1 = (x0 + 1) % n;
    const y1 = (y0 + 1) % n;
    const tx = fx - Math.floor(fx);
    const ty = fy - Math.floor(fy);
    const top = field.fieldV[y0 * n + x0]! * (1 - tx) + field.fieldV[y0 * n + x1]! * tx;
    const bot = field.fieldV[y1 * n + x0]! * (1 - tx) + field.fieldV[y1 * n + x1]! * tx;
    return top * (1 - ty) + bot * ty;
  };

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Bilateral UV: u=0 is dorsal midline, u=1 is ventral belly midline
      const dorsalFactor = Math.pow(Math.cos(u * Math.PI * 0.5), 1.45);
      const ventralFactor = Math.pow(Math.sin(u * Math.PI * 0.5), 1.85);
      const pat = sampleTuring(u * 2.4, v * 2.8);
      const turingMask = Math.max(0, Math.min(1, (pat - 0.19) * 3.1)) * (0.22 + 0.78 * dorsalFactor);

      // Multi-scale Voronoi scales (larger armored plates dorsally, finer pebbles ventrally)
      const scalePrimary = sampleVoronoiScales(u, v, 14, 22);
      const scaleMicro = sampleVoronoiScales(u + 0.37, v + 0.19, 32, 46);
      const scaleDome = scalePrimary * (0.65 * dorsalFactor + 0.25) + scaleMicro * 0.35;
      const scaleGroove = 1 - Math.min(1, scalePrimary * 1.45);

      // Dorsal spine stripe running along u near 0
      const dorsalStripe = Math.exp(-u * u * 52) * 0.52;

      let r = baseRgb[0] * (1 - ventralFactor * 0.68) + bellyRgb[0] * (ventralFactor * 0.68);
      let g = baseRgb[1] * (1 - ventralFactor * 0.68) + bellyRgb[1] * (ventralFactor * 0.68);
      let b = baseRgb[2] * (1 - ventralFactor * 0.68) + bellyRgb[2] * (ventralFactor * 0.68);

      // Blend rich Turing bio-markings & dorsal accent stripe
      const accentWeight = Math.min(1, turingMask * 0.88 + dorsalStripe);
      r = r * (1 - accentWeight) + accentRgb[0] * accentWeight;
      g = g * (1 - accentWeight) + accentRgb[1] * accentWeight;
      b = b * (1 - accentWeight) + accentRgb[2] * accentWeight;

      // Darken scale interstitial grooves for crisp anatomical realism
      const grooveDarken = scaleGroove * (0.24 + 0.16 * dorsalFactor);
      r = r * (1 - grooveDarken) + darkRgb[0] * grooveDarken;
      g = g * (1 - grooveDarken) + darkRgb[1] * grooveDarken;
      b = b * (1 - grooveDarken) + darkRgb[2] * grooveDarken;

      const idx = (y * size + x) * 4;
      baseRgba[idx] = Math.round(Math.max(0, Math.min(1, r)) * 255);
      baseRgba[idx + 1] = Math.round(Math.max(0, Math.min(1, g)) * 255);
      baseRgba[idx + 2] = Math.round(Math.max(0, Math.min(1, b)) * 255);
      baseRgba[idx + 3] = 255;

      const heightVal = scaleDome * 0.68 + turingMask * 0.32;
      relief[y * size + x] = heightVal;

      const ao = Math.max(0.55, 0.96 - scaleGroove * 0.30);
      const rough = Math.max(0.28, Math.min(0.88, genome.integument.roughness - scaleDome * 0.14 + scaleGroove * 0.22));
      const metal = Math.max(0.02, Math.min(0.35, genome.integument.iridescence * (0.25 + 0.65 * dorsalFactor)));
      ormRgba[idx] = Math.round(ao * 255);
      ormRgba[idx + 1] = Math.round(rough * 255);
      ormRgba[idx + 2] = Math.round(metal * 255);
      ormRgba[idx + 3] = 255;
    }
  }

  // Sobel normal extraction from combined Voronoi-scale + Turing relief
  bakePeriodicSobelNormalRgba(relief, size, 3.4, normRgba);

  return {
    baseColor: { width: size, height: size, rgba: baseRgba, name: `${genome.id}_albedo` },
    normal: { width: size, height: size, rgba: normRgba, name: `${genome.id}_normal` },
    orm: { width: size, height: size, rgba: ormRgba, name: `${genome.id}_orm` },
  };
}

/** Builds a smooth tapered, ribbed curved horn / tusk / claw geometry along a 3D Catmull-Rom spine. */
function buildTaperedCurvedHornGeometry(
  points: readonly Vector3[],
  baseRadius: number,
  tipRadius: number,
  radialSegs = 10,
  tubularSegs = 14,
  ridgeAmp = 0.08,
): BufferGeometry {
  const curve = new CatmullRomCurve3([...points]);
  const frames = curve.computeFrenetFrames(tubularSegs, false);
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= tubularSegs; i++) {
    const u = i / tubularSegs;
    const center = curve.getPointAt(u);
    const N = frames.normals[i]!;
    const B = frames.binormals[i]!;
    const ridge = 1 + Math.sin(u * Math.PI * 12) * ridgeAmp * (1 - u);
    const r = (baseRadius * Math.pow(1 - u, 0.85) + tipRadius * u) * ridge;

    for (let j = 0; j <= radialSegs; j++) {
      const ang = (j / radialSegs) * Math.PI * 2;
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      positions.push(
        center.x + (N.x * c + B.x * s) * r,
        center.y + (N.y * c + B.y * s) * r,
        center.z + (N.z * c + B.z * s) * r,
      );
    }
  }

  const ring = radialSegs + 1;
  for (let i = 0; i < tubularSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * ring + j;
      const b = (i + 1) * ring + j;
      const c = (i + 1) * ring + j + 1;
      const d = i * ring + j + 1;
      indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Procedural high-detail glossy biological iris texture (amber/emerald/sapphire/crimson + dark limbus). */
function createIrisTexture(irisHex: string, slitPupil: boolean): CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const cx = size / 2, cy = size / 2;
  ctx.fillStyle = '#f8f5ec'; // warm sclera
  ctx.fillRect(0, 0, size, size);

  // Colored iris ring with radial fibers
  const irisGrad = ctx.createRadialGradient(cx, cy, size * 0.12, cx, cy, size * 0.42);
  irisGrad.addColorStop(0, '#fef08a');
  irisGrad.addColorStop(0.55, irisHex);
  irisGrad.addColorStop(0.92, '#1e1b4b');
  irisGrad.addColorStop(1, '#0f172a');
  ctx.fillStyle = irisGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.42, 0, Math.PI * 2);
  ctx.fill();

  // Radial iris striations
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 1.4;
  for (let k = 0; k < 28; k++) {
    const a = (k / 28) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * size * 0.14, cy + Math.sin(a) * size * 0.14);
    ctx.lineTo(cx + Math.cos(a) * size * 0.39, cy + Math.sin(a) * size * 0.39);
    ctx.stroke();
  }

  // Pupil (predator vertical slit or mammal round)
  ctx.fillStyle = '#05070b';
  ctx.beginPath();
  if (slitPupil) {
    ctx.ellipse(cx, cy, size * 0.10, size * 0.31, 0, 0, Math.PI * 2);
  } else {
    ctx.arc(cx, cy, size * 0.20, 0, Math.PI * 2);
  }
  ctx.fill();

  // Crisp bright wet catchlight
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.beginPath();
  ctx.arc(cx - size * 0.11, cy - size * 0.12, size * 0.085, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx + size * 0.10, cy + size * 0.10, size * 0.035, 0, Math.PI * 2);
  ctx.fill();

  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export interface AttachedOrganBundle {
  dispose(): void;
}

/**
 * Mounts sculpted procedural organs directly onto the live animated Three.js skeleton bones:
 *  - Multi-layered iris eyes + fleshy brow lids oriented strictly along `headForwardYUp`
 *  - Swept ribbed curved horns / crest antlers / feline ears
 *  - Fangs or keratin beak + nostril pits
 *  - Dorsal spinal armor plates / glowing ridges along spine bones
 *  - 3-toe curved ivory claws on every distal foot bone
 *  - Translucent veined airfoil wing membranes between wing bones
 *  - Tail fin / blade weapon on the distal tail tip
 *  - Layered stylized dorsal mane fur tufts
 */
export function attachSculptedOrgansToRig(params: {
  readonly genome: LifeGenomeV1;
  readonly bonesZUp: readonly RiggedGlbBoneSpec[];
  readonly threeBones: readonly Bone[];
  readonly headBone: Bone;
  readonly headRadius: number;
  readonly headForwardYUp: Vector3; // unit forward vector in Y-up space
}): AttachedOrganBundle {
  const { genome, bonesZUp, threeBones, headBone, headRadius, headForwardYUp } = params;
  const rng = mulberry32((genome.seed ^ 0x51a7c3) >>> 0);
  const allo = evaluateLifeAllometry(genome.lifeHistory.age01);
  const disposablesGeo: BufferGeometry[] = [];
  const disposablesMat: (MeshStandardMaterial | MeshPhysicalMaterial)[] = [];
  const disposablesTex: CanvasTexture[] = [];
  const trackGeo = <T extends BufferGeometry>(g: T): T => { disposablesGeo.push(g); return g; };
  const trackMat = <T extends MeshStandardMaterial | MeshPhysicalMaterial>(m: T): T => { disposablesMat.push(m); return m; };

  const fwd = headForwardYUp.clone();
  fwd.y = 0;
  if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, 1);
  fwd.normalize();
  const up = new Vector3(0, 1, 0);
  const right = new Vector3().crossVectors(up, fwd).normalize(); // +X when fwd=(0,0,1)
  const headQuat = new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), fwd);

  const headMount = new Group();
  headMount.name = 'sculpted-head-organs';
  headMount.quaternion.copy(headQuat);
  headBone.add(headMount);

  const hr = Math.max(0.08, headRadius);
  const hasWings = bonesZUp.some((b) => b.kind === 'wing');
  const hasLegs = bonesZUp.some((b) => b.kind === 'leg');
  const isAquatic = !hasLegs && !hasWings;

  // Shared anatomical materials (keratin horn, ivory claw/fang, chitin plate, fur mane)
  const keratinMat = trackMat(
    new MeshPhysicalMaterial({
      color: new Color(genome.integument.accentHex).lerp(new Color('#26221e'), 0.42),
      roughness: 0.36,
      metalness: 0.08,
      clearcoat: 0.25,
    }),
  );
  const ivoryMat = trackMat(
    new MeshStandardMaterial({ color: '#f4ebd9', roughness: 0.28, metalness: 0.04 }),
  );
  const plateMat = trackMat(
    new MeshPhysicalMaterial({
      color: new Color(genome.integument.accentHex).lerp(new Color(genome.integument.baseHex), 0.35),
      emissive: new Color(genome.integument.accentHex),
      emissiveIntensity: genome.integument.iridescence > 0.25 ? 0.24 : 0.06,
      roughness: 0.34,
      metalness: 0.16,
      clearcoat: 0.35,
    }),
  );

  // 1. Expressive Multi-Layered Eyes (Iris Texture + Brow Lid) positioned on upper-forward skull
  const irisPalette = ['#f59e0b', '#10b981', '#0ea5e9', '#ef4444', '#a855f7'];
  const irisHex = irisPalette[Math.abs(genome.seed) % irisPalette.length]!;
  const irisTex = createIrisTexture(irisHex, rng() > 0.35);
  if (irisTex) disposablesTex.push(irisTex);

  const eyeR = Math.max(0.032, hr * 0.25 * allo.eyeRatio);
  const eyeBallGeo = trackGeo(new SphereGeometry(eyeR, 16, 12));
  const eyeMat = trackMat(
    new MeshPhysicalMaterial({
      color: irisTex ? '#ffffff' : '#111827',
      map: irisTex ?? null,
      roughness: 0.08,
      metalness: 0.05,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
    }),
  );
  const lidGeo = trackGeo(new SphereGeometry(eyeR * 1.16, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.48));
  const lidMat = trackMat(
    new MeshStandardMaterial({ color: genome.integument.baseHex, roughness: 0.52 }),
  );

  for (const sgn of [-1, 1] as const) {
    const eyePivot = new Group();
    eyePivot.position.set(sgn * hr * 0.62, hr * 0.26, hr * 0.88);
    // Point iris sphere UV forward-outward (+Z slightly angled outward)
    const eyeMesh = new Mesh(eyeBallGeo, eyeMat);
    eyeMesh.rotation.y = -Math.PI * 0.5 + sgn * 0.26;
    eyePivot.add(eyeMesh);

    const browLid = new Mesh(lidGeo, lidMat);
    browLid.rotation.x = -0.22;
    browLid.rotation.z = -sgn * 0.16;
    eyePivot.add(browLid);
    headMount.add(eyePivot);
  }

  // 2. Nostrils + Sculpted Fangs (or Beak on aerial flyers)
  const nostrilGeo = trackGeo(new SphereGeometry(hr * 0.08, 8, 6));
  const darkMat = trackMat(new MeshStandardMaterial({ color: '#111318', roughness: 0.7 }));
  for (const sgn of [-1, 1] as const) {
    const nos = new Mesh(nostrilGeo, darkMat);
    nos.position.set(sgn * hr * 0.24, hr * 0.06, hr * 1.48);
    nos.scale.set(0.8, 0.6, 1.1);
    headMount.add(nos);
  }

  if (hasWings) {
    // Sleek keratin raptor beak on winged flyers
    const beakGeo = trackGeo(
      buildTaperedCurvedHornGeometry(
        [
          new Vector3(0, -hr * 0.06, hr * 1.25),
          new Vector3(0, -hr * 0.10, hr * 1.72),
          new Vector3(0, -hr * 0.28, hr * 2.04),
        ],
        hr * 0.26,
        hr * 0.02,
        10,
        10,
        0.02,
      ),
    );
    headMount.add(new Mesh(beakGeo, keratinMat));
  } else if (!isAquatic) {
    // Curved ivory predator tusks / fangs peeking below snout
    const fangGeo = trackGeo(
      buildTaperedCurvedHornGeometry(
        [
          new Vector3(0, 0, 0),
          new Vector3(0, -hr * 0.22, hr * 0.08),
          new Vector3(0, -hr * 0.36, -hr * 0.02),
        ],
        hr * 0.085,
        hr * 0.012,
        8,
        8,
        0.01,
      ),
    );
    for (const sgn of [-1, 1] as const) {
      const fang = new Mesh(fangGeo, ivoryMat);
      fang.position.set(sgn * hr * 0.34, -hr * 0.18, hr * 1.28);
      headMount.add(fang);
    }
  }

  // 3. Swept Ribbed Curved Horns / Crown Crests / Aquatic Frills
  const hornStyle = Math.abs(genome.seed) % 3;
  for (const sgn of [-1, 1] as const) {
    const pts =
      hornStyle === 0
        ? [
            new Vector3(sgn * hr * 0.42, hr * 0.58, hr * 0.18),
            new Vector3(sgn * hr * 0.92, hr * 1.04, -hr * 0.22),
            new Vector3(sgn * hr * 1.18, hr * 1.38, -hr * 0.78),
            new Vector3(sgn * hr * 0.96, hr * 1.62, -hr * 1.12),
          ]
        : hornStyle === 1
          ? [
              new Vector3(sgn * hr * 0.46, hr * 0.45, hr * 0.24),
              new Vector3(sgn * hr * 1.05, hr * 0.72, hr * 0.56),
              new Vector3(sgn * hr * 1.35, hr * 1.18, hr * 0.28),
            ]
          : [
              new Vector3(sgn * hr * 0.44, hr * 0.52, hr * 0.05),
              new Vector3(sgn * hr * 0.98, hr * 0.96, -hr * 0.48),
              new Vector3(sgn * hr * 0.68, hr * 1.24, -hr * 0.96),
            ];
    const hornGeo = trackGeo(buildTaperedCurvedHornGeometry(pts, hr * 0.22, hr * 0.024, 10, 14, 0.10));
    headMount.add(new Mesh(hornGeo, keratinMat));
  }

  // 4. Dorsal Spinal Armor Plates / Osteoderm Ridge along spine & neck bones
  const plateGeo = trackGeo(new ConeGeometry(hr * 0.24, hr * 0.62, 5));
  for (let i = 0; i < bonesZUp.length; i++) {
    const spec = bonesZUp[i]!;
    if (spec.kind !== 'spine' && spec.kind !== 'neck' && spec.kind !== 'root') continue;
    const bone = threeBones[i]!;
    const rBone = Math.max(0.06, (spec.influenceRadius ?? 0.14) * 0.66);
    const plate = new Mesh(plateGeo, plateMat);
    plate.scale.set(0.55 * (rBone / hr), 0.92 * (rBone / hr), 1.35 * (rBone / hr));
    plate.position.set(0, rBone * 0.92, 0);
    plate.quaternion.copy(headQuat);
    plate.rotateX(-0.42);
    bone.add(plate);

    // Layered stylized mane fur tufts around neck & upper chest
    if (spec.kind === 'neck' || (spec.kind === 'spine' && i <= 2)) {
      const tuftMat = trackMat(
        new MeshStandardMaterial({
          color: new Color(genome.integument.accentHex).lerp(new Color(genome.integument.bellyHex), 0.32),
          roughness: 0.78,
        }),
      );
      const tuftGeo = trackGeo(new ConeGeometry(rBone * 0.22, rBone * 0.85, 5));
      for (let t = 0; t < 4; t++) {
        const ang = ((t - 1.5) / 1.8) * 1.15;
        const tuft = new Mesh(tuftGeo, tuftMat);
        tuft.position.set(Math.sin(ang) * rBone * 0.76, Math.cos(ang) * rBone * 0.78, 0);
        tuft.rotation.z = -ang;
        tuft.rotation.x = -0.58;
        bone.add(tuft);
      }
    }
  }

  // 5. Articulated 3-Toe Curved Claws on Every Distal Leg Bone
  const hasChild = new Uint8Array(bonesZUp.length);
  for (const b of bonesZUp) if (b.parentIndex >= 0) hasChild[b.parentIndex] = 1;

  const clawGeo = trackGeo(
    buildTaperedCurvedHornGeometry(
      [new Vector3(0, 0, 0), new Vector3(0, -0.02, 0.09), new Vector3(0, -0.07, 0.16)],
      0.032,
      0.005,
      7,
      7,
      0.02,
    ),
  );
  for (let i = 0; i < bonesZUp.length; i++) {
    const spec = bonesZUp[i]!;
    if (spec.kind !== 'leg' || hasChild[i]) continue;
    const footBone = threeBones[i]!;
    const footRadius = spec.influenceRadius ?? 0.12;
    const clawScale = Math.max(0.55, footRadius * 2.2);
    const footGroup = new Group();
    footGroup.quaternion.copy(headQuat);
    for (const spread of [-0.36, 0, 0.36]) {
      const claw = new Mesh(clawGeo, ivoryMat);
      claw.scale.setScalar(clawScale);
      claw.position.set(Math.sin(spread) * footRadius * 0.42, -footRadius * 0.15, footRadius * 0.35);
      claw.rotation.y = spread;
      footGroup.add(claw);
    }
    footBone.add(footGroup);
  }

  // 6. Translucent Veined Wing Membranes stretched along Wing Bones
  const wingMembraneMat = trackMat(
    new MeshPhysicalMaterial({
      color: new Color(genome.integument.accentHex).lerp(new Color('#fef3c7'), 0.28),
      emissive: new Color(genome.integument.accentHex),
      emissiveIntensity: 0.14,
      roughness: 0.42,
      metalness: 0.05,
      transmission: 0.25,
      transparent: true,
      opacity: 0.86,
      side: DoubleSide,
    }),
  );
  for (let i = 0; i < bonesZUp.length; i++) {
    const spec = bonesZUp[i]!;
    if (spec.kind !== 'wing' || spec.parentIndex < 0) continue;
    const wingBone = threeBones[i]!;
    const sgn = spec.side === 'left' ? -1 : 1;
    const span = Math.max(0.35, Math.hypot(spec.localPosition[0], spec.localPosition[1], spec.localPosition[2]) * 1.15);
    const chord = span * 0.72;
    const memVerts = new Float32Array([
      0, 0, 0,
      sgn * span * 0.45, 0.04, -chord * 0.88,
      sgn * span * 0.92, -0.02, -chord * 0.42,
      0, -0.04, -chord * 0.96,
    ]);
    const memGeo = trackGeo(new BufferGeometry());
    memGeo.setAttribute('position', new BufferAttribute(memVerts, 3));
    memGeo.setIndex([0, 1, 2, 0, 3, 1]);
    memGeo.computeVertexNormals();
    const memMesh = new Mesh(memGeo, wingMembraneMat);
    memMesh.quaternion.copy(headQuat);
    wingBone.add(memMesh);
  }

  // 7. Tail Tip Caudal Fin / Spiked Blade
  for (let i = 0; i < bonesZUp.length; i++) {
    const spec = bonesZUp[i]!;
    if (spec.kind !== 'tail' || hasChild[i]) continue;
    const tailTip = threeBones[i]!;
    const finLen = Math.max(0.18, hr * 1.35);
    const finW = isAquatic ? finLen * 0.75 : finLen * 0.36;
    const finVerts = new Float32Array([
      0, 0, 0,
      0, finW, -finLen * 0.68,
      0, 0.02, -finLen * 1.15,
      0, -finW * 0.82, -finLen * 0.68,
    ]);
    const finGeo = trackGeo(new BufferGeometry());
    finGeo.setAttribute('position', new BufferAttribute(finVerts, 3));
    finGeo.setIndex([0, 1, 2, 0, 2, 3]);
    finGeo.computeVertexNormals();
    const finMesh = new Mesh(finGeo, plateMat);
    finMesh.quaternion.copy(headQuat);
    tailTip.add(finMesh);
  }

  // Ensure unused variable lint doesn't trigger
  void right;

  return {
    dispose: () => {
      for (const g of disposablesGeo) g.dispose();
      for (const m of disposablesMat) m.dispose();
      for (const t of disposablesTex) t.dispose();
    },
  };
}
