import * as T from 'three';
import { gunzipSync } from 'three/addons/libs/fflate.module.js';
import { motionTrack, actorReader, chains, type Packet, type Mode, type Catalog } from './actors';
import { paintLight, cavity, finishes } from './valley';
import { hasCreatureFurCoat } from './DocumentCoat';
import { skeleton } from './skeleton';
import { Wardrobe, type Edits } from './sockets';
import { fleece } from './fur';
import { Brush, type Mark } from './brush';
import {
  attenuate,
  anatomy,
  plan,
  newBind,
  neutral,
  rebindNative,
  isRest,
  validateShape,
  type Structure,
  preview,
  type Anatomy,
  type Plan,
} from './structure';
import { detailColour, detailSource, bindSurface } from './detail';
import { transformPointByDqsBone } from './TrueDqsPacker';
import { ContactError, checkDynamicGaitClearance, type DynamicClearanceReport } from './clearance';
import { applyDisplayMeshMode, type DisplayMeshMode } from './engine-runtime';
import {
  applySkinPaintLayers,
  defaultFurStyle,
  defaultSkinLayers,
  isDefaultFurStyle,
  isDefaultSkinLayers,
  type FurStyleSpec,
  type SkinPaintLayersSpec,
} from './skinpaint-layers';
import { changeSupport } from './limbs';
import { BoneTexture, snapshot } from './skin';
import { computeSpineLocks, defaultSpineGraph } from './spine-graph';
import type { HybridPacket } from './hybrid-body';
import type { FreeMountSpec } from './free-mount';
import { discoverLimbMembers, type DetectedLimbMember } from './limb-sculpt';
import { FlatBVH } from '../../engine-math/src/FlatBVH';

const base = import.meta.env?.BASE_URL ?? './';
async function request(path: string) {
  const r = await fetch(base + 'species/' + path);
  if (!r.ok) throw Error('无法读取生物资源 ' + path);
  return r;
}
export async function library(): Promise<Catalog> {
  return (await request('index.json')).json();
}
export const packet = actorReader(async (path) => {
  const bits = new Uint8Array(await (await request(path)).arrayBuffer());
  return (bits[0] === 31 && bits[1] === 139 ? gunzipSync(bits) : bits).slice().buffer;
});
function map(bytes: Uint8Array, n: number) {
  const m = new T.DataTexture(bytes, n, n, T.RGBAFormat, T.UnsignedByteType);
  m.minFilter = T.LinearMipMapLinearFilter;
  m.magFilter = T.LinearFilter;
  m.generateMipmaps = true;
  m.needsUpdate = true;
  return m;
}
export function rawGeometry(a: Packet) {
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.BufferAttribute(a.positions.slice(), 3));
  geo.setAttribute('normal', new T.BufferAttribute(a.normals.slice(), 3));
  const rgb = new Float32Array(a.positions.length),
    surface = new Float32Array(a.header.vertCount * 2);
  for (let i = 0; i < a.header.vertCount; i++) {
    for (let j = 0; j < 3; j++) rgb[i * 3 + j] = (a.pigment[i * 4 + j] / 255) ** 2.2;
    surface[i * 2] = a.regions[i];
    surface[i * 2 + 1] = a.pigment[i * 4 + 3] / 255;
  }
  geo.setAttribute('color', new T.BufferAttribute(rgb, 3));
  geo.setAttribute('mwSurface', new T.BufferAttribute(surface, 2));
  geo.setIndex(new T.BufferAttribute(a.index.slice(0, a.header.lod0Count), 1));
  cavity(geo);
  return geo;
}
export function materialFor(a: Packet) {
  const h = a.header,
    dye = map(a.diffuse, 256),
    relief = map(a.relief, 128);
  const st = new T.Vector4().set(
    (h.minPos[0] + h.maxPos[0]) / 2,
    (h.minPos[1] + h.maxPos[1]) / 2 - 0.15,
    (h.minPos[2] + h.maxPos[2]) / 2,
    1 / h.span,
  );
  const m = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, side: T.DoubleSide });
  const pigment = new T.Color(h.pigment);
  const tint = new T.Vector4(1, 1, 1, 0);
  const intensity = { value: 1 };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      coatScale: { value: st },
      pigment: { value: pigment },
      coatMap: { value: dye },
      grainMap: { value: relief },
      mixTint: { value: tint },
      paintGain: intensity,
    });
    shader.vertexShader =
      'attribute vec3 mwRest,mwAxis,mwLens;varying vec3 lens;attribute vec2 mwSurface;varying vec2 organ;varying vec3 restP,restN;\n' +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        `
   restP=mwRest;restN=mwAxis;organ=mwSurface;lens=mwLens;
   #include <project_vertex>
  `,
      );
    shader.fragmentShader =
      `
    ${detailSource}
    uniform vec4 coatScale,mixTint;
    uniform float paintGain;
    uniform vec3 pigment;
    uniform sampler2D coatMap,grainMap;
    varying vec2 organ;
    varying vec3 restP,restN;
    vec4 sampleCoat(sampler2D tex,vec3 p,vec3 w){
     return texture2D(tex,p.zy)*w.x+texture2D(tex,p.zx)*w.y+texture2D(tex,p.xy)*w.z;
    }
   ` +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `
    #include <color_fragment>
    vec3 st=(restP-coatScale.xyz)*coatScale.w+.5;
    vec3 w=restN*restN;w*=w;w/=max(.001,dot(w,vec3(1.)));
    vec4 layer=sampleCoat(coatMap,st,w);
    vec4 detail=sampleCoat(grainMap,st,w);
    float mask=clamp(organ.y*paintGain,0.,1.);
    float eye=1.-step(.45,abs(organ.x-1.));
    vec3 fur=diffuseColor.rgb;
    float light=dot(fur,vec3(.2126,.7152,.0722));
    fur*=mix(vec3(1.),layer.rgb*1.992,mask);
    fur=mix(fur,pigment*(.14+.93*sqrt(light)),mask*layer.a);
    fur=mix(fur,mixTint.rgb*(.07+.96*sqrt(light)),mask*mixTint.a*(1.-eye));
    ${detailColour}
    diffuseColor.rgb=max(vec3(.001),fur*1.06);
   `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `
    #include <roughnessmap_fragment>
    roughnessFactor=mix(.59,.32+.45*detail.b,mask);
    roughnessFactor=mix(roughnessFactor,.43,keratin);
    roughnessFactor=mix(roughnessFactor,.51,membrane);
    roughnessFactor=mix(roughnessFactor,.81,fibers);
    roughnessFactor=mix(roughnessFactor,.18,eye);
    roughnessFactor=clamp(roughnessFactor+micro*.33,.15,.92);
   `,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
    #include <normal_fragment_maps>
    vec3 ax=dFdx(-vViewPosition),ay=dFdy(-vViewPosition);
    vec3 aX=cross(ay,normal),aY=cross(normal,ax);
    vec3 g=2.*vec3(detail.rg-.5,0.);
    vec3 grad=w.x*g.zyx+w.y*g.xzy+w.z*g;
    float det=dot(ax,aX);
    vec3 slope=(aX*dot(grad,dFdx(st))+aY*dot(grad,dFdy(st)))*sign(det)/max(1.e-10,abs(det)*coatScale.w);
    vec3 reliefDetail=(aX*dFdx(micro)+aY*dFdy(micro))*sign(det)/max(1.e-10,abs(det));
    normal=normalize(normal+(1.-fibers)*(mask*slope*min(.85,.30/max(.0001,length(slope)))-reliefDetail*min(.004,.072/max(.001,length(reliefDetail)))));
   `,
        )
        .replace(
          '#include <opaque_fragment>',
          `
    float rim=pow(1.-abs(dot(normal,normalize(vViewPosition))),3.);
    outgoingLight+=vec3(.09,.122,.135)*rim*mask;
    vec3 gaze=normalize(vViewPosition);
    float broad=smoothstep(.969,.998,dot(normal,normalize(gaze+vec3(-.23,.29,0.))));
    float spark=smoothstep(.994,.9996,dot(normal,normalize(gaze+vec3(-.22,.32,0.))));
    vec3 reflected=inverseTransformDirection(reflect(-gaze,normal),viewMatrix);
    float skyWindow=smoothstep(.10,.42,reflected.y);
    outgoingLight+=eye*(vec3(.55,.86,1.)*skyWindow*(.034+.16*rim)+vec3(1.,.99,.89)*(.36*broad+1.08*spark));
    #include <opaque_fragment>
   `,
        );
  };
  const lighting = paintLight(m, finishes.indexOf(a.header.finish), true);
  return {
    m,
    pigment,
    tint,
    intensity,
    ...lighting,
    dispose() {
      m.dispose();
      dye.dispose();
      relief.dispose();
    },
  };
}
export class RosterModel {
  group = new T.Group();
  data: HybridPacket;
  readonly source: Packet;
  readonly frame: Anatomy;
  readonly limbMembers: DetectedLimbMember[];
  structure = neutral();
  shapePlan: Plan;
  draft?: Plan;
  draftStructure?: Structure;
  editing = false;
  warnings: string[] = [];
  get editingFrame() {
    return this.draft ?? this.shapePlan;
  }
  get handles() {
    const q = this.editingFrame;
    if (q.curve) return q.curve.points.map((p) => p.clone());
    return this.source.header.rigTags!.spineBones.map((i) => this.frame.bones[i]!.clone().add(q.shifts[i]!));
  }
  get spineRadii() {
    const q = this.editingFrame;
    if (q.curve) return q.curve.radii.slice();
    return Array.from({ length: this.frame.spine.length }, () => 1);
  }
  get spineLocks() {
    const active = this.draftStructure?.spineGraph ?? this.structure.spineGraph ?? defaultSpineGraph(this.frame.spine.length);
    return computeSpineLocks(active, this.frame);
  }
  get isImplicitCore() {
    return Boolean(this.data.implicitCore);
  }
  get limbJointHandles() {
    const q = this.editingFrame;
    return this.limbMembers.map((m) => ({
      role: m.role,
      pair: m.pair,
      side: m.side,
      terminalCode: m.terminalCode,
      joints: [
        ...m.shaftBones.map((b) => this.frame.bones[b]!.clone().add(q.shifts[b]!)),
        ...(m.terminalBones.length
          ? [this.frame.bones[m.terminalBones[0]!]!.clone().add(q.shifts[m.terminalBones[0]!]!)]
          : []),
      ],
    }));
  }
  get legHandles() {
    const pins = this.frame.legs
      .filter((l) => this.legs.some((k) => k.bone === l.feet[0]))
      .map((l) => ({
        pair: l.pair,
        side: l.side,
        point: l.point.clone().add(this.editingFrame.shifts[l.feet[0]]),
      }));
    const seen = [this.frame.legs.length / 2, this.frame.legs.length / 2];
    for (const l of this.legs)
      if (l.bone >= this.source.header.boneCount) {
        const i = l.side < 0 ? 0 : 1;
        const p = new T.Vector3().fromArray(this.motion.pivots, 3 * l.bone);
        const shift = new T.Vector3();
        transformPointByDqsBone(this.skin.data, l.bone, p.x, p.y, p.z, shift);
        pins.push({ pair: seen[i]++, side: l.side, point: shift });
      }
    return pins;
  }
  preview(s: Structure) {
    this.draft = plan(this.frame, s);
    this.draftStructure = s;
  }
  clearPreview() {
    this.draft = undefined;
    this.draftStructure = undefined;
  }
  reshape(
    s: Structure,
    edits: Edits,
    sources: Map<string, Packet>,
    marks: Mark[],
    freeMounts: readonly FreeMountSpec[] = this.freeMounts,
  ) {
    validateShape(s);
    if (s.support !== undefined && !this.frame.legs.length) throw Error('此体型没有可复制的支撑链');
    for (const gain of [1, 0.84, 0.54, 0.28, 0.11]) {
      const attempt = gain === 1 ? s : attenuate(s, gain);
      const frame = plan(this.frame, attempt);
      if (gain < 1) frame.cuts.push('为保持器官间距，已应用 ' + Math.round(gain * 100) + '% 的形变');
      const model = newBind(this.frame, attempt, frame, sources);
      const base = rawGeometry(model);
      base.setAttribute('mwJoint', new T.Uint8BufferAttribute(model.bones, 4));
      base.setAttribute('mwWeight', new T.BufferAttribute(model.colors, 4));
      const wardrobe = new Wardrobe(model, base, this.source);
      try {
        if (this.install(wardrobe, model, attempt, frame, edits, sources, marks, freeMounts)) return;
        wardrobe.dispose();
      } catch (e) {
        wardrobe.dispose();
        throw e;
      }
    }
    throw Error('调整会压入相邻器官，已保留上一版骨架');
  }
  motion: ReturnType<typeof motionTrack>;
  skin: BoneTexture;
  coat: ReturnType<typeof materialFor>;
  mesh: T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
  scale: number;
  feet: T.Vector3[] = [];
  legs: ReturnType<typeof chains>;
  wardrobe: Wardrobe;
  rig: ReturnType<typeof skeleton>;
  fur?: ReturnType<typeof fleece>;
  furStyle: FurStyleSpec = defaultFurStyle();
  skinLayers: SkinPaintLayersSpec = defaultSkinLayers();
  displayMeshMode: DisplayMeshMode = 'native';
  private sourceGeometry?: T.BufferGeometry;
  private baseColors?: Float32Array;
  brush?: Brush;
  freeMounts: FreeMountSpec[] = [];
  private bindBvh?: FlatBVH;
  lastRebuildMs = 0;
  time = 0;
  mode: Mode = 'rest';
  constructor(data: Packet) {
    this.data = this.source = data;
    this.frame = anatomy(data);
    this.limbMembers = discoverLimbMembers(this.frame);
    this.shapePlan = plan(this.frame, this.structure);
    this.motion = motionTrack(data);
    this.skin = new BoneTexture(this.motion.palette);
    this.coat = materialFor(data);
    this.mesh = new T.Mesh(rawGeometry(data), this.coat.m);
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.skin.attach(this.mesh, data.bones, data.colors);
    this.wardrobe = new Wardrobe(data, this.mesh.geometry.clone());
    bindSurface(this.mesh.geometry, this.source);
    this.sourceGeometry = this.mesh.geometry;
    this.baseColors = (this.mesh.geometry.attributes.color.array as Float32Array).slice();
    this.rig = skeleton(data.header, this.motion);
    this.group.add(this.mesh, this.rig.helper);
    this.setFur(
      hasCreatureFurCoat(data.header.id, data.header.body, data.header.furCoat, data.header.furOrgans),
    );
    this.legs = chains(data.header);
    this.feet = this.legs.map(() => new T.Vector3());
    const { minPos: l, maxPos: r } = data.header;
    const center = (i: number) => (l[i] + r[i]) * 0.5;
    this.scale = Math.min(4.58 / Math.max(r[0] - l[0], r[2] - l[2]), 3.27 / (r[1] - l[1]));
    this.group.scale.setScalar(this.scale);
    this.group.position.set(-center(0) * this.scale, 0, -center(2) * this.scale);
    this.play('rest', 0);
  }
  setFur(enable: boolean, style?: FurStyleSpec) {
    if (style) {
      const changed = JSON.stringify(style) !== JSON.stringify(this.furStyle);
      this.furStyle = structuredClone(style);
      if (changed && this.fur) {
        this.fur.dispose();
        this.fur = undefined;
      }
    }
    const activeStyle = isDefaultFurStyle(this.furStyle) ? undefined : this.furStyle;
    if (enable && !this.fur) this.fur = fleece(this.mesh, this.data.header.span, undefined, this.data, undefined, activeStyle);
    if (this.fur) this.fur.mesh.visible = enable;
  }
  setDisplayMeshMode(mode: DisplayMeshMode) {
    if (mode === this.displayMeshMode) return;
    this.displayMeshMode = mode;
    const src = this.sourceGeometry;
    if (!src) return;
    if (this.mesh.geometry !== src) {
      this.mesh.geometry.dispose();
    }
    this.mesh.geometry = mode === 'native' ? src : applyDisplayMeshMode(src, mode);
    this.bindBvh = undefined;
  }
  setSkinLayers(layers: SkinPaintLayersSpec, marks: Mark[] = []) {
    this.skinLayers = structuredClone(layers);
    const targetGeo = this.sourceGeometry ?? this.mesh.geometry;
    const colAttr = targetGeo.attributes.color as T.BufferAttribute | undefined;
    if (colAttr && this.baseColors && colAttr.array.length === this.baseColors.length) {
      (colAttr.array as Float32Array).set(this.baseColors);
      colAttr.needsUpdate = true;
    }
    applySkinPaintLayers(targetGeo, this.coat.m, this.skinLayers, this.data.header);
    if (this.displayMeshMode !== 'native' && this.sourceGeometry) {
      if (this.mesh.geometry !== this.sourceGeometry) this.mesh.geometry.dispose();
      this.mesh.geometry = applyDisplayMeshMode(this.sourceGeometry, this.displayMeshMode);
    }
    this.brush = undefined;
    this.replay(marks);
    this.fur?.dye();
  }
  checkDynamicClearance(modesToCheck: readonly ('walk' | 'run')[] = ['walk', 'run']): DynamicClearanceReport {
    const saved = this.motion.palette.slice();
    try {
      return checkDynamicGaitClearance(
        this.data,
        this.mesh.geometry,
        (m, ph) => {
          this.motion.pose(m, ph);
          return this.motion.palette;
        },
        modesToCheck,
      );
    } finally {
      this.motion.palette.set(saved);
    }
  }
  getBrush() {
    return (this.brush ??= new Brush(this.mesh.geometry, this.data.header.span));
  }
  replay(marks: Mark[]) {
    if (!marks.length && !this.brush) return;
    const brush = this.getBrush();
    brush.reset();
    const reprojected = Boolean(this.data.implicitCore);
    for (const s of marks) {
      if (reprojected && !s.slot && s.pos) {
        const mapped = brush.project(s, new T.Vector3(s.pos[0], s.pos[1], s.pos[2]));
        if (mapped) {
          brush.stamp(mapped);
          continue;
        }
      }
      brush.stamp(s);
    }
    this.fur?.dye();
  }
  apply(
    edits: Edits,
    sources: Map<string, Packet>,
    marks: Mark[],
    freeMounts: readonly FreeMountSpec[] = this.freeMounts,
  ) {
    this.install(this.wardrobe, this.data, this.structure, this.shapePlan, edits, sources, marks, freeMounts);
  }
  /** Raycast bind-space surface (excluding optional mount UIDs) for zero-drift drag-drop placement. */
  pickBindSurface(
    localRay: T.Ray,
    excludeUids?: ReadonlySet<string>,
  ): { point: T.Vector3; normal: T.Vector3; parentUid: string; triangleIndex: number } | undefined {
    const g = this.mesh.geometry;
    const pos = g.attributes.position.array as Float32Array;
    const idx = g.index!.array;
    const ranges = (g.userData.freeMountRanges ?? []) as {
      uid: string;
      vertStart: number;
      vertEnd: number;
      triStart: number;
      triEnd: number;
    }[];
    let bvh = this.bindBvh;
    if (excludeUids?.size) {
      const kept: number[] = [];
      for (let t = 0; t < idx.length / 3; t++) {
        const owner = ranges.find((r) => t >= r.triStart && t < r.triEnd);
        if (owner && excludeUids.has(owner.uid)) continue;
        kept.push(idx[3 * t]!, idx[3 * t + 1]!, idx[3 * t + 2]!);
      }
      if (!kept.length) return undefined;
      bvh = FlatBVH.build(pos, new Uint32Array(kept));
      const hit = bvh.intersectRay(localRay);
      if (!hit) return undefined;
      const i0 = bvh.indices[hit.triangleIndex * 3]!,
        i1 = bvh.indices[hit.triangleIndex * 3 + 1]!,
        i2 = bvh.indices[hit.triangleIndex * 3 + 2]!;
      const normal = T.Triangle.getNormal(
        new T.Vector3().fromArray(pos, 3 * i0),
        new T.Vector3().fromArray(pos, 3 * i1),
        new T.Vector3().fromArray(pos, 3 * i2),
        new T.Vector3(),
      ).normalize();
      if (normal.dot(localRay.direction) > 0) normal.negate();
      const owner = ranges.find((r) => i0 >= r.vertStart && i0 < r.vertEnd);
      return {
        point: hit.point.clone(),
        normal,
        parentUid: owner?.uid ?? 'body',
        triangleIndex: hit.triangleIndex,
      };
    }
    if (!bvh) {
      bvh = FlatBVH.build(pos, new Uint32Array(idx));
      this.bindBvh = bvh;
    }
    const hit = bvh.intersectRay(localRay);
    if (!hit) return undefined;
    const i0 = bvh.indices[hit.triangleIndex * 3]!,
      i1 = bvh.indices[hit.triangleIndex * 3 + 1]!,
      i2 = bvh.indices[hit.triangleIndex * 3 + 2]!;
    const normal = T.Triangle.getNormal(
      new T.Vector3().fromArray(pos, 3 * i0),
      new T.Vector3().fromArray(pos, 3 * i1),
      new T.Vector3().fromArray(pos, 3 * i2),
      new T.Vector3(),
    ).normalize();
    if (normal.dot(localRay.direction) > 0) normal.negate();
    const owner = ranges.find((r) => hit.triangleIndex >= r.triStart && hit.triangleIndex < r.triEnd);
    return {
      point: hit.point.clone(),
      normal,
      parentUid: owner?.uid ?? 'body',
      triangleIndex: hit.triangleIndex,
    };
  }
  private install(
    wardrobe: Wardrobe,
    model: HybridPacket,
    s: Structure,
    frame: Plan,
    edits: Edits,
    sources: Map<string, Packet>,
    marks: Mark[],
    freeMounts: readonly FreeMountSpec[] = [],
  ) {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const changed = wardrobe !== this.wardrobe;
    const g = wardrobe.build(edits, sources, !isRest(s), freeMounts, s, this.frame);
    if (
      changed &&
      !isRest(s) &&
      g.userData.clearance.some(
        (hit: { part: string; after: number }) => !edits[hit.part]?.source && hit.after > 0.13,
      )
    ) {
      g.dispose();
      return false;
    }
    const conflict = g.userData.clearance.find((hit: { part: string; after: number }) => hit.after > 0.13);
    if (conflict) {
      g.dispose();
      throw new ContactError(conflict.part);
    }
    bindSurface(g, this.source, model);
    let extended: HybridPacket | undefined;
    try {
      if (s.support) extended = changeSupport(model, g, s.support / 2, s);
    } catch (e) {
      g.dispose();
      throw e;
    }
    if (changed || extended) {
      const data = extended ?? model;
      const track = motionTrack(data, {
        palette: this.skin.data,
        native: isRest(s) && !extended ? undefined : rebindNative(this.frame, frame),
      });
      const old = this.rig;
      this.rig = skeleton(data.header, track);
      this.rig.helper.visible = old.helper.visible;
      old.helper.removeFromParent();
      old.dispose();
      this.group.add(this.rig.helper);
      this.data = model;
      this.motion = track;
      this.shapePlan = frame;
      this.structure = structuredClone(s);
      this.clearPreview();
      if (changed) this.wardrobe.dispose();
      this.wardrobe = wardrobe;
      this.legs = chains(data.header);
      this.feet = this.legs.map(() => new T.Vector3());
    }
    this.motion.rig.rebuildContacts(
      g.attributes.position.array as Float32Array,
      g.attributes.mwJoint.array as Uint8Array,
      g.attributes.mwWeight.array as Float32Array,
      g.index!.array,
    );
    this.warnings = [...this.shapePlan.cuts, ...(g.userData.adjustments ?? [])];
    // Capture 3D bind points for existing marks before swapping core topology so brush ink survives WASM rebuilds.
    const enrichedMarks = marks.length
      ? marks.map((m) => {
          if (m.pos || m.slot) return m;
          try {
            const pt = this.getBrush().point(m);
            return { ...m, pos: [pt.x, pt.y, pt.z] as [number, number, number] };
          } catch {
            return m;
          }
        })
      : marks;
    const hairy = !!this.fur?.mesh.visible;
    this.fur?.dispose();
    this.fur = undefined;
    this.freeMounts = freeMounts.map((m) => structuredClone(m));
    this.bindBvh = undefined;
    if (this.sourceGeometry && this.sourceGeometry !== this.mesh.geometry) {
      this.sourceGeometry.dispose();
    }
    this.mesh.geometry.dispose();
    this.sourceGeometry = g;
    this.mesh.geometry = g;
    this.baseColors = (g.attributes.color.array as Float32Array).slice();
    if (!isDefaultSkinLayers(this.skinLayers)) {
      applySkinPaintLayers(g, this.coat.m, this.skinLayers, this.data.header);
    }
    this.brush = undefined;
    this.replay(enrichedMarks);
    if (this.displayMeshMode !== 'native') {
      this.mesh.geometry = applyDisplayMeshMode(g, this.displayMeshMode);
    }
    this.setFur(hairy);
    this.lastRebuildMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
    return true;
  }
  get height() {
    return this.data.header.height * this.scale;
  }
  get target() {
    return this.height * 0.47;
  }
  play(mode: Mode, time: number) {
    this.mode = mode;
    this.time = time;
    const track = this.motion,
      period = track.duration(mode);
    if (this.editing) {
      preview(this.frame, this.shapePlan, this.editingFrame, track.palette);
      const copies = this.mesh.geometry.userData.support?.clones ?? [];
      for (const [index, clone] of copies.entries()) {
        const pair = this.frame.legs.length / 2 + (index % (copies.length / 2));
        const lim = this.structure.limbs[pair],
          next = this.draftStructure?.limbs[pair] ?? lim;
        const side = index < copies.length / 2 ? -1 : 1;
        for (const [j, [from, to]] of clone.entries()) {
          track.palette.copyWithin(to * 8, from * 8, from * 8 + 8);
          const w = Math.min(1, (j + 0.2) / 2.2) * this.frame.axial * 0.5;
          track.palette[to * 8 + 4] += side * (next[0] - lim[0]) * w;
          track.palette[to * 8 + 6] +=
            (next[2] - lim[2]) * w + (j === 1 ? (next[1] - lim[1]) * 0.5 * this.frame.axial : 0);
        }
      }
      if (this.structure.support) track.settleFeet();
    } else track.pose(mode, (time / period) % 1);
    const low = track.rig.floorY(track.palette);
    this.group.position.y =
      0.006 +
      (!this.editing && mode === 'hover_flap' ? 0.38 : 0) -
      (Number.isFinite(low) ? low : 0) * this.scale;
    this.skin.update();
    this.rig.update();
    for (let i = 0; i < this.feet.length; i++) {
      const p = this.feet[i];
      track.point(this.legs[i].bone, p);
      p.multiplyScalar(this.scale).add(this.group.position);
    }
  }
  baked() {
    const g = snapshot(this.mesh, this.skin.data);
    return new T.Mesh(g, new T.MeshStandardMaterial({ vertexColors: true, side: T.DoubleSide }));
  }
  dispose() {
    this.group.removeFromParent();
    this.wardrobe.dispose();
    this.rig.dispose();
    this.fur?.dispose();
    this.skin.dispose();
    this.coat.dispose();
    this.mesh.customDepthMaterial?.dispose();
    if (this.sourceGeometry && this.sourceGeometry !== this.mesh.geometry) {
      this.sourceGeometry.dispose();
    }
    this.mesh.geometry.dispose();
  }
}
