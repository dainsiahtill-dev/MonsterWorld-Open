import * as T from 'three';
import { computeTsVertexCavityAo } from './cavity';
const valley = `
float pvValleyRamp(float facing, float openness) {
  float width = 0.032;
  #if __VERSION__ >= 300
    width = clamp(0.55 * fwidth(facing), 0.032, 0.105);
  #endif
  float core = smoothstep(0.020-width, 0.020+width, facing) * openness;
  float halfTone = smoothstep(-0.18, -0.02, facing) * (0.35 + 0.65 * openness);
  return mix(halfTone * 0.20, 1.0, core);
}

vec3 pvValleySun(vec3 sun, vec3 sky) {
  return sun * 0.45 + sky * 0.31;
}

// Provide a two-colour ramp for painted foliage as well as the full
// reflected light model for solid surfaces.
vec3 pvValleyDiffuse(vec3 base, vec3 sun, vec3 sky, vec3 bounce, float up, float light) {
  float warm = clamp((base.r - base.b) * 1.45, 0.0, 1.0);
  vec3 shadow = mix(vec3(0.47,0.55,0.79), vec3(0.61,0.40,0.52), warm);
  vec3 fill = mix(sky,vec3(dot(sky,vec3(0.333333))),0.74)*1.15+0.20;
  vec3 shade = pow(max(base,vec3(0.0001)),vec3(1.14))*shadow*fill;
  vec3 lit = base*pvValleySun(sun,sky)*mix(vec3(0.95,0.96,1.0),vec3(1.05,1.03,0.97),up);
  return mix(shade,lit,light)+base*bounce*(0.50*(1.0-up)*(1.0-0.48*light));
}

vec3 pvValleyInk(vec3 colour, vec3 pigment, float ndv, float weight) {
  float mask = (1.0-smoothstep(0.065,0.205,ndv))*clamp(weight,0.0,0.8);
  return mix(colour,mix(vec3(0.024,0.018,0.030),pigment*0.16,0.55),mask);
}

vec3 pvValleyAirColour(vec3 colour, vec3 delta, vec3 sunDir, vec3 fog, vec3 haze, float density, float fade) {
  float dist=length(delta);
  // Treat the air trapped in low terrain as an extra column along the
  // view ray. The ground, crowns, actors and reflected water share it.
  vec3 ray=delta/max(dist,.001);
  float pool=1.-smoothstep(-5.,4.8,delta.y);
  float horizon=1.-smoothstep(.06,.46,abs(ray.y));
  float middle=smoothstep(14.,63.,dist);
  float opticalDepth=dist*density*(1.+middle*(.12+.41*pool+.19*horizon));
  float forward=max(dot(ray,sunDir),0.);
  float f2=forward*forward;
  float glow=f2*f2*(.39+.61*f2);
  vec3 cool=fog*mix(vec3(1.),vec3(.82,.965,1.04),middle);
  vec3 air=mix(cool,haze,clamp(glow+.21*horizon*middle*forward,0.,1.));
  float amount=1.-exp(-max(0.,opticalDepth));
  return mix(colour,air,clamp(max(fade,amount),0.,1.));
}

vec3 pvValleyFinish(vec3 linearColour) {
  vec3 c=max(vec3(0.0),linearColour);
  vec3 excess=max(vec3(0.0),c-0.82);
  return min(c,vec3(0.82))+excess/(1.0+excess*4.4);
}

// Tissue channels: eye, keratin, membrane, fur. The macro normal defines
// the painted shapes. Relief has a smaller influence on the terminator.
vec3 pvValleyCreature(vec3 raw, vec3 face, vec3 normal, vec3 V, vec3 L,
    vec3 sun, vec3 sky, vec3 bounce, vec4 tissue, float ao, float rough,
    float openness, float direct, float brush, out float core, out float up,
    out float ndv, out vec3 H) {
  float eye=tissue.x, horn=tissue.y, wing=tissue.z, fur=tissue.w;
  float cavity=smoothstep(0.12,1.0,ao);
  vec3 pigment=pow(max(raw,vec3(0.0004)),vec3(0.89+0.11*eye));
  pigment=mix(pigment,vec3(dot(pigment,vec3(0.23,0.67,0.10))),0.047);
  vec3 base=mix(vec3(dot(pigment,vec3(0.2126,0.7152,0.0722))),pigment,1.18-0.04*fur);
  base=max(base*0.95+vec3(0.012,0.011,0.015),vec3(0.004))*(0.86+0.17*cavity);
  vec3 n=normalize(mix(face,normal,0.14-0.08*fur));
  H=normalize(L+V+vec3(0.00001));
  ndv=clamp(dot(face,V),0.0,1.0);
  up=clamp(face.y*0.5+0.5,0.0,1.0);
  float side=dot(face,L);
  core=pvValleyRamp(dot(n,L)+0.075+brush,openness);
  vec3 c=pvValleyDiffuse(base,sun,sky,bounce,up,core);
  // Sky reflected onto the turned cheek and the cool side of the neck.
  // The broad plane stays painted, with a softer band under the terminator.
  float soft=(1.0-core)*cavity*smoothstep(-.78,.18,side);
  c+=base*(.15+.37*sky)*soft*(.48+.52*up);
  c*=1.0-.075*core*(1.0-up);
  float ndh=max(0.0,dot(n,H));
  float gloss=clamp(0.95-rough,0.22,0.63);
  float cut=0.935-(gloss-0.36)*0.16;
  float spec=smoothstep(cut-.014,cut+.032,ndh)*max(gloss-0.36,0.0);
  spec*=cavity*(1.0-.66*wing)*(1.0-.68*eye);
  c+=sun*core*mix(vec3(spec*0.26),mix(base,vec3(1.0,0.97,0.90),0.65)*smoothstep(0.76,0.88,ndh)*0.12,fur);
  float rim=1.0-ndv;
  float halo=smoothstep(0.64,0.89,rim)*smoothstep(-0.15,0.40,side)*openness;
  c+=mix(base,vec3(1.0,0.96,0.88),0.55)*sun*halo*(0.135+0.075*fur)*cavity;
  c+=sky*(.016+.047*fur)*up*rim*rim*cavity*(1.0-core);
  vec3 wash=pigment*mix(vec3(0.51,0.60,0.76),sun*0.52,max(0.0,side*0.68+0.32));
  c=mix(wash,c,0.91)*mix(vec3(0.65,0.71,0.87),vec3(1.0),direct)*mix(0.73,1.0,cavity);
  // Thin membranes scatter warm light through their painted pigment. Folded
  // areas and opaque bones retain their local value and have no transmission.
  float backlit=wing*cavity*smoothstep(-.18,.76,-side);
  c+=pigment*sun*vec3(.22,.144,.087)*backlit*(.48+.52*ndv);
  if(eye>0.001){
    // Corneal sky window remains legible when the sun is behind the subject.
    // Place one tiny catchlight away from the pupil; preserve the dark limbus.
    vec3 glintDir=normalize(V+vec3(.18,.39,0.0)+.23*L);
    float glint=smoothstep(.983,.997,dot(glintDir,face));
    float sheen=smoothstep(.24,.80,reflect(-V,face).y);
    vec3 glass=mix(c,c*.84+.075*sky,sheen);
    glass+=vec3(.96,.99,1.0)*glint*(.60+.18*core)+sky*.14*rim*rim*rim;
    c=mix(c,glass,eye);
  }
  float ridge=smoothstep(.82,.965,dot(normal,H));
  c+=horn*cavity*sun*vec3(.102,.089,.063)*ridge*(.36+.64*gloss)*direct;
  return max(c,vec3(0.0));
}
vec3 pvAnimalPaint(vec3 colour, vec3 rest, float technique) {
    if (technique < 0.5) return colour;
    vec3 q = rest * vec3(26.0, 32.0, 10.0);
    float brush = dot(sin(q), cos(q.yzx)) * 0.32;
    float lightness = sqrt(max(0.0001, dot(colour,vec3(0.23,0.65,0.12))));
    if (technique < 1.5) {
      float x = 6.0*lightness + 0.06*brush;
      float l = (floor(x)+smoothstep(0.26,0.74,fract(x)))/6.0;
      colour *= clamp(mix(1.0,l/lightness,0.60),0.78,1.23);
    } else if (technique < 2.5) {
      colour = mix(colour*vec3(0.94,1.0,1.08),vec3(0.72,0.82,0.90),0.045+0.022*brush);
    } else {
      float bristle = sin(q.x*3.5+q.y*4.0+brush*3.0);
      colour *= vec3(1.04,0.982,0.92)*(1.0+0.044*brush+0.035*bristle);
    }
    return colour;
  }
  `;

export const finishes = ['classic', 'gouache', 'wash', 'dry'];
export function cavity(g: T.BufferGeometry, preview = false) {
  const pos = g.attributes.position,
    n = g.attributes.normal;
  let ao: Float32Array;
  if (preview) ao = new Float32Array(pos.count).fill(1);
  else ao = computeTsVertexCavityAo(pos.array, n.array, g.index!.array);
  g.setAttribute('mwCavity', new T.BufferAttribute(ao, 1));
}
export function paintLight(mat: T.MeshStandardMaterial, initial: number, isDocument: boolean) {
  const prev = mat.onBeforeCompile;
  const signature = mat.customProgramCacheKey();
  const finish = { value: initial },
    light = { value: 1 };
  mat.customProgramCacheKey = () => signature + '-valley-v1-' + isDocument;
  mat.onBeforeCompile = (shader, renderer) => {
    prev.call(mat, shader, renderer);
    Object.assign(shader.uniforms, { valleyWeight: light, brushMode: finish });
    shader.vertexShader =
      'attribute float mwCavity;varying float occlusion;varying vec3 pigmentPos;\n' +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        `
   occlusion=mwCavity; pigmentPos=${isDocument ? 'mwRest' : 'position'};
   #include <project_vertex>
  `,
      );
    shader.fragmentShader =
      valley +
      '\nuniform float valleyWeight, brushMode;varying float occlusion;varying vec3 pigmentPos;\n' +
      shader.fragmentShader
        .replace(
          '#include <normal_fragment_maps>',
          `
    vec3 faceBeforeBump=normal;
    #include <normal_fragment_maps>
   `,
        )
        .replace(
          '#include <opaque_fragment>',
          `
    float cav=clamp(occlusion,0.,1.);
    vec3 Vworld=inverseTransformDirection(normalize(vViewPosition),viewMatrix);
    vec3 Nworld=inverseTransformDirection(normal,viewMatrix);
    vec3 Fworld=inverseTransformDirection(faceBeforeBump,viewMatrix);
    vec3 Lworld=normalize(vec3(.59,.82,.48));
    #if NUM_DIR_LIGHTS > 0
     Lworld=inverseTransformDirection(directionalLights[0].direction,viewMatrix);
    #endif
    float core,up,ndv;
    vec3 H;
    vec4 tissue=${isDocument ? 'vec4(eye,1.-step(.45,abs(organ.x-2.)),1.-step(.45,abs(organ.x-4.)),step(7.5,organ.x))' : 'vec4(0.)'};
    vec3 dyePaint=mix(pvAnimalPaint(diffuseColor.rgb,pigmentPos*.4,brushMode),diffuseColor.rgb,tissue.w*.75);
    float dry=sin(dot(pigmentPos,vec3(11.3,17.7,6.7)))*.018;
    vec3 lit=pvValleyCreature(dyePaint,Fworld,Nworld,Vworld,Lworld,
      vec3(2.02,1.80,1.5),vec3(.65,.82,1.12),vec3(.36,.33,.25),tissue,cav,roughnessFactor,
      1.,1.,dry,core,up,ndv,H);
    outgoingLight=mix(outgoingLight*(.82+.18*cav),lit,(0.40+0.11*tissue.w)*valleyWeight);
    #include <opaque_fragment>
   `,
        );
  };
  return { finish, light };
}
