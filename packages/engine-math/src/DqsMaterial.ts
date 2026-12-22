// UTF-8. 100% Clean-Room GPU Dual Quaternion Skinning (Kavan et al., TOG 2008) for Three.js WebGL materials.
// Supports both unconditional `enableDualQuaternionSkinning(material)` and live 0ms toggleable
// `attachDualQuaternionSkinning(material, initialEnabled)` (`uMwDqsMix`: 1.0 = DQS, 0.0 = LBS),
// while handling zero-weight leading bone slots (`w0 == 0`) without antipodal hemisphere flips.

import { Material } from 'three';

export interface DqsShaderController {
  setEnabled(enabled: boolean): void;
  isEnabled(): boolean;
}

const functions = `
#ifdef USE_SKINNING
uniform float uMwDqsMix;
vec4 mwQuat(mat3 m) {
  float t=m[0][0]+m[1][1]+m[2][2]; vec4 q; float s;
  if(t>0.0){s=2.0*sqrt(t+1.0); q=vec4((m[1][2]-m[2][1])/s,(m[2][0]-m[0][2])/s,(m[0][1]-m[1][0])/s,0.25*s);}
  else if(m[0][0]>=m[1][1] && m[0][0]>=m[2][2]){s=2.0*sqrt(1.0+m[0][0]-m[1][1]-m[2][2]);q=vec4(.25*s,(m[1][0]+m[0][1])/s,(m[2][0]+m[0][2])/s,(m[1][2]-m[2][1])/s);}
  else if(m[1][1]>=m[2][2]){s=2.0*sqrt(1.0+m[1][1]-m[0][0]-m[2][2]);q=vec4((m[1][0]+m[0][1])/s,.25*s,(m[2][1]+m[1][2])/s,(m[2][0]-m[0][2])/s);}
  else{s=2.0*sqrt(1.0+m[2][2]-m[0][0]-m[1][1]);q=vec4((m[2][0]+m[0][2])/s,(m[2][1]+m[1][2])/s,.25*s,(m[0][1]-m[1][0])/s);}
  return normalize(q);
}
vec3 mwRotate(vec4 q, vec3 v){return v+2.0*cross(q.xyz,cross(q.xyz,v)+q.w*v);}
#endif`;

const blend = `
#include <skinbase_vertex>
#ifdef USE_SKINNING
vec4 mwReal=vec4(0.0,0.0,0.0,1.0), mwDual=vec4(0.0), mwRef=vec4(0.0);
vec3 mwTranslation=vec3(0.0);
if(uMwDqsMix>0.001){
  mwReal=vec4(0.0);
  for(int k=0;k<4;k++){
    float w=skinWeight[k]; if(w<=0.0)continue;
    mat4 m=getBoneMatrix(skinIndex[k]); vec4 q=mwQuat(mat3(m)); vec3 t=m[3].xyz;
    if(dot(mwRef,mwRef)==0.0)mwRef=q;
    if(dot(mwRef,q)<0.0)w=-w;
    mwReal+=w*q; mwDual+=.5*w*vec4(t*q.w+cross(t,q.xyz),-dot(t,q.xyz));
  }
  float mwLength=length(mwReal);
  if(mwLength>1e-8){mwReal/=mwLength;mwDual/=mwLength;mwDual-=dot(mwReal,mwDual)*mwReal;}
  else{mwReal=vec4(0,0,0,1);mwDual=vec4(0);}
  mwTranslation=2.0*(mwReal.w*mwDual.xyz-mwDual.w*mwReal.xyz+cross(mwReal.xyz,mwDual.xyz));
}
#endif`;

const normal = `
#ifdef USE_SKINNING
vec3 mwOrigNormal = objectNormal;
#ifdef USE_TANGENT
vec3 mwOrigTangent = objectTangent;
#endif
#include <skinnormal_vertex>
if(uMwDqsMix>0.001){
  vec3 mwDqsNormal = mat3(bindMatrixInverse)*mwRotate(mwReal,mat3(bindMatrix)*mwOrigNormal);
  objectNormal = normalize(mix(objectNormal, mwDqsNormal, uMwDqsMix));
  #ifdef USE_TANGENT
  vec3 mwDqsTangent = mat3(bindMatrixInverse)*mwRotate(mwReal,mat3(bindMatrix)*mwOrigTangent);
  objectTangent = normalize(mix(objectTangent, mwDqsTangent, uMwDqsMix));
  #endif
}
#endif`;

const vertex = `
#ifdef USE_SKINNING
vec3 mwOrigPos = transformed;
#include <skinning_vertex>
if(uMwDqsMix>0.001){
  vec3 mwDqsPos=(bindMatrixInverse*vec4(mwRotate(mwReal,(bindMatrix*vec4(mwOrigPos,1.)).xyz)+mwTranslation,1.)).xyz;
  transformed=mix(transformed,mwDqsPos,uMwDqsMix);
}
#endif`;

const controllers = new WeakMap<Material, DqsShaderController>();

/**
 * Attaches live GPU Dual Quaternion Skinning to a Three.js material (enabled by default).
 * Toggleable at 0ms cost via `controller.setEnabled(true | false)` for instant DQS vs LBS comparison.
 */
export function attachDualQuaternionSkinning(
  material: Material,
  initialEnabled = true,
): DqsShaderController {
  const existing = controllers.get(material);
  if (existing) {
    existing.setEnabled(initialEnabled);
    return existing;
  }
  const uniform = { value: initialEnabled ? 1.0 : 0.0 };
  const previous = material.onBeforeCompile;
  const key = material.customProgramCacheKey;
  const oldKey = () =>
    key === Material.prototype.customProgramCacheKey ? previous.toString() : key.call(material);

  material.onBeforeCompile = function (shader, renderer) {
    previous.call(this, shader, renderer);
    if (shader.uniforms) {
      shader.uniforms.uMwDqsMix = uniform;
    }
    shader.vertexShader = shader.vertexShader
      .replace('#include <skinning_pars_vertex>', '#include <skinning_pars_vertex>\n' + functions)
      .replace('#include <skinbase_vertex>', blend)
      .replace('#include <skinnormal_vertex>', normal)
      .replace('#include <skinning_vertex>', vertex);
  };
  material.customProgramCacheKey = () => oldKey() + '|rigid-dqs-v2';
  material.needsUpdate = true;

  const controller: DqsShaderController = {
    setEnabled(enabled: boolean) {
      uniform.value = enabled ? 1.0 : 0.0;
    },
    isEnabled() {
      return uniform.value > 0.5;
    },
  };
  controllers.set(material, controller);
  return controller;
}

/** Install rigid-bone DQS on a Three WebGL material. Supply separately patched depth/distance materials when casting shadows. */
export function enableDualQuaternionSkinning<T extends Material>(material: T): T {
  attachDualQuaternionSkinning(material, true);
  return material;
}
