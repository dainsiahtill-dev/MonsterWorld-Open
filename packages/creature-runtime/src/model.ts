import * as T from 'three';
import { gunzipSync } from 'three/addons/libs/fflate.module.js';
import { motionTrack, actorReader, chains, type Packet, type Mode, type Catalog } from './actors';
import { paintLight, cavity, finishes } from './valley';
import { hasCreatureFurCoat } from './DocumentCoat';
import { skeleton } from './skeleton';
import { Wardrobe, type Edits } from './sockets';
import { fleece } from './fur';
import { Brush, type Mark } from './brush';
import { BoneTexture, snapshot } from './skin';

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
      'attribute vec2 mwSurface;varying vec2 organ;varying vec3 restP,restN;\n' +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        `
   restP=position;restN=normal;organ=mwSurface;
   #include <project_vertex>
  `,
      );
    shader.fragmentShader =
      `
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
    diffuseColor.rgb=max(vec3(.001),fur*1.06);
   `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `
    #include <roughnessmap_fragment>
    roughnessFactor=mix(mix(.61,.31+.49*detail.b,mask),.17,eye);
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
    normal=normalize(normal+mask*slope*min(.85,.30/max(.0001,length(slope))));
   `,
        )
        .replace(
          '#include <opaque_fragment>',
          `
    float rim=pow(1.-abs(dot(normal,normalize(vViewPosition))),3.);
    outgoingLight+=vec3(.09,.122,.135)*rim*mask;
    outgoingLight+=eye*vec3(1.,.99,.83)*smoothstep(.983,.998,dot(normal,normalize(normalize(vViewPosition)+vec3(-.23,.29,0.))));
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
  data: Packet;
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
  brush?: Brush;
  time = 0;
  mode: Mode = 'rest';
  constructor(data: Packet) {
    this.data = data;
    this.motion = motionTrack(data);
    this.skin = new BoneTexture(this.motion.palette);
    this.coat = materialFor(data);
    this.mesh = new T.Mesh(rawGeometry(data), this.coat.m);
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.skin.attach(this.mesh, data.bones, data.colors);
    this.wardrobe = new Wardrobe(data, this.mesh.geometry.clone());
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
  setFur(enable: boolean) {
    if (enable && !this.fur) this.fur = fleece(this.mesh, this.data.header.span, undefined, this.data);
    if (this.fur) this.fur.mesh.visible = enable;
  }
  getBrush() {
    return (this.brush ??= new Brush(this.mesh.geometry, this.data.header.span));
  }
  replay(marks: Mark[]) {
    if (!marks.length && !this.brush) return;
    const brush = this.getBrush();
    brush.reset();
    for (const s of marks) brush.stamp(s);
    this.fur?.dye();
  }
  apply(edits: Edits, sources: Map<string, Packet>, marks: Mark[]) {
    const g = this.wardrobe.build(edits, sources);
    this.motion.rig.rebuildContacts(
      g.attributes.position.array as Float32Array,
      g.attributes.mwJoint.array as Uint8Array,
      g.attributes.mwWeight.array as Float32Array,
      g.index!.array,
    );
    const hairy = !!this.fur?.mesh.visible;
    this.fur?.dispose();
    this.fur = undefined;
    this.mesh.geometry.dispose();
    this.mesh.geometry = g;
    this.brush = undefined;
    this.replay(marks);
    this.setFur(hairy);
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
    track.pose(mode, (time / period) % 1);
    const low = track.rig.floorY(track.palette);
    this.group.position.y =
      0.006 + (mode === 'hover_flap' ? 0.38 : 0) - (Number.isFinite(low) ? low : 0) * this.scale;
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
    this.mesh.geometry.dispose();
  }
}
