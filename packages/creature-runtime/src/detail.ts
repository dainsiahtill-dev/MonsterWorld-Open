import * as T from 'three';
import type { Packet } from './actors';
import type { HybridPacket } from './hybrid-body';

// The pigment chart is the original document's bind space. Tapering the
// torso, posing it or cloning a leg must not resample a different coat.
export function bindSurface(g: T.BufferGeometry, raw: Packet, current?: HybridPacket) {
  const p = g.attributes.position,
    n = g.attributes.normal;
  const rest = new Float32Array(p.array),
    axis = new Float32Array(n.array);
  const hasReprojected = Boolean(
    current?.reprojectedRest &&
      current?.reprojectedAxis &&
      current.reprojectedRest.length <= rest.length,
  );
  if (hasReprojected) {
    rest.set(current!.reprojectedRest!);
    axis.set(current!.reprojectedAxis!);
  } else {
    rest.set(raw.positions);
    axis.set(raw.normals);
  }
  const lens = new Float32Array(3 * p.count);
  const maps = new Map<number, { inverse: T.Matrix4; part: string }>();
  for (const [i, node] of raw.header.nodes.entries())
    if (node.part[0] === 'V') {
      const mat = new T.Matrix4().fromArray([...node.matrix, 0, 0, 0, 1]).transpose();
      maps.set(i + 1, {
        inverse: mat.invert(),
        part: node.master === 'V01@heron' ? node.master : node.part,
      });
    }
  const slotRef = hasReprojected ? current!.slot : raw.slot;
  const local = new T.Vector3();
  for (let i = 0; i < slotRef.length; i++) {
    const map = maps.get(slotRef[i]!);
    if (!map) continue;
    local.fromArray(rest, i * 3).applyMatrix4(map.inverse);
    const stalk = map.part === 'V05';
    const r = map.part === 'V09' ? 0.043 : map.part === 'V03' ? 0.107 : 0.118;
    lens[3 * i] = (local.x - (stalk ? 0.025 : 0)) / r;
    lens[3 * i + 1] = (local.y - (stalk ? 0.09 : 0)) / r;
    lens[3 * i + 2] =
      map.part === 'V01@heron' && local.z > 0.04
        ? 5
        : map.part === 'V04'
          ? 2
          : map.part === 'V03' && local.z > 0.055
            ? 3
            : map.part === 'V01' && local.z > 0.04
              ? 4
              : 1;
  }
  g.setAttribute('mwRest', new T.BufferAttribute(rest, 3));
  g.setAttribute('mwAxis', new T.BufferAttribute(axis, 3));
  g.setAttribute('mwLens', new T.BufferAttribute(lens, 3));
}
// Filter microstructure by footprint in material space. Avoid screen-space
// noise, sawtooth bands or high-frequency glints on distant silhouettes.
export const detailSource = `
varying vec3 lens;
float paperHash(vec3 a){
 a=fract(a*.1031);
 a+=dot(a,a.yzx+33.33);
 return fract((a.x+a.y)*a.z);
}
float paperNoise(vec3 p) {
 vec3 i=floor(p),t=fract(p);
 t=t*t*(3.-2.*t);
 return mix(mix(mix(paperHash(i),paperHash(i+vec3(1,0,0)),t.x),mix(paperHash(i+vec3(0,1,0)),paperHash(i+vec3(1,1,0)),t.x),t.y),
            mix(mix(paperHash(i+vec3(0,0,1)),paperHash(i+vec3(1,0,1)),t.x),mix(paperHash(i+vec3(0,1,1)),paperHash(i+1.),t.x),t.y),t.z);
}
vec3 finishEye(vec3 c,vec3 iris,float nearD){
 vec2 pos=iris.xy;
 float r=length(pos),angle=atan(pos.y,pos.x+.00001);
 float edge=1.-smoothstep(.78,.96,r);
 float opening=smoothstep(.18,.38,r)*edge;
 float spokes=sin(50.*angle+3.*sin(17.*angle)+10.*r)*.5+.5*sin(91.*angle-5.*r);
 float limbus=smoothstep(.60,.80,r)*edge;
 float tint=clamp((max(c.r,max(c.g,c.b))-min(c.r,min(c.g,c.b)))*4.0,0.,1.);
 if(iris.z>4.5){
   float edgeWidth=max(.009,fwidth(r));
   float pupil=smoothstep(.292-edgeWidth,.302+edgeWidth,r);
   vec3 gold=mix(vec3(.90,.60,.13),vec3(.60,.31,.045),smoothstep(-.3,.4,pos.y));
   vec3 eyeColor=mix(vec3(.006,.012,.020),gold*(.96+.14*spokes),pupil);
   float replace=(1.-smoothstep(.365,.48,r))*(1.-smoothstep(.58,.8,min(c.r,c.b)));
   return mix(c,eyeColor,replace*nearD);
 }
 if(iris.z>3.5){
  // Preserve different pupil diameters while softening the coarse
  // triangulated edge of the small round, bird-type iris.
  float gold=smoothstep(.054,.14,c.r-c.b)*smoothstep(.045,.16,c.g);
  float lim=1.-smoothstep(.31,.43,r);
  float ring=.33+.12*spokes;
  vec3 eyeRing=mix(c,vec3(.85,.52,.08)*(1.+ring),.53*gold*lim);
  return mix(eyeRing,c,1.-nearD);
 }
 if(iris.z>2.5){
   float field=(1.-smoothstep(.43,.54,r))*(1.-smoothstep(.20,.32,pos.y));
   float pupil=1.-smoothstep(.9,1.07,length(vec2(pos.x/.326,pos.y/.108)));
   float sun=smoothstep(-.24,.30,-pos.y);
   vec3 pigment=mix(vec3(.045,.16,.11),vec3(.84,.58,.145),sun);
   pigment*=.81+.14*spokes+.065*sin(angle*61.);
   pigment=mix(pigment,vec3(.005,.009,.018),pupil);
   return mix(c,pigment,nearD*field*.94);
 }
 if(iris.z>1.5){
  vec2 h=pos*15.5;
  vec2 cell=vec2(1.,1.73205),halfCell=cell*.5;
  vec2 a=mod(h,cell)-halfCell,b=mod(h+halfCell,cell)-halfCell;
  vec2 f=dot(a,a)<dot(b,b)?a:b;
  float wall=max(abs(f.x),dot(abs(f),vec2(.5,.866025)));
  float facet=1.-smoothstep(.34,.5,wall);
  float spark=1.-smoothstep(.04,.26,length(f+vec2(.12,-.12)));
  return c*(1.+nearD*tint*(.21*facet-.12))+vec3(.053,.038,.013)*spark*tint*nearD;
 }
 vec3 ray=c*(1.+(.22*spokes+.18*pos.y)*opening-.26*limbus);
 ray+=vec3(.09,.07,.025)*opening*(1.-smoothstep(.37,.52,r));
 return mix(c,ray,tint*nearD);
}
`;
export const detailColour = `
    float texel=max(length(dFdx(st)),length(dFdy(st)));
    float nearD=1.-smoothstep(.0016,.0062,texel);
    float keratin=1.-step(.4,abs(organ.x-2.));
    float membrane=1.-step(.4,abs(organ.x-4.));
    float fibers=step(7.5,organ.x);
    float micro=0.;
    if(nearD>.001){
      vec3 point=st*vec3(180.,215.,152.);
      float grain=paperNoise(point);
      float curl=paperNoise(point*.21);
      float cuticle=sin(point.y*2.94+point.x*.55+point.z*1.02+3.*curl+grain);
      float barb=paperNoise(point*vec3(1.81,1.75,.32)+vec3(curl,0.,curl));
      micro=nearD*((grain-.5)*.12+(curl-.5)*.09);
      micro+=nearD*(keratin*.049*cuticle+membrane*.18*(barb-.5));
      micro*=(1.-eye)*(1.-fibers);
      fur*=1.+micro;
      if(eye>.5&&lens.z>.5)fur=finishEye(fur,lens,nearD);
    }
`;
