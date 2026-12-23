import * as T from 'three';
import { createIdentityDqsPaletteBuffer } from './TrueDqsPacker';

// Two floating point texels per bone. Scale belongs to the length of the
// real quaternion. Always align the hemisphere to the first active bone.
const deformation = `
attribute vec4 mwJoint;
attribute vec4 mwWeight;
uniform sampler2D mwPalette;
void mwPose(inout vec3 pt, inout vec3 n){
 vec4 qr=vec4(0.),qd=vec4(0.),ref=vec4(0.);
 float size=0.,total=0.;
 for(int k=0;k<4;k++){
  float w=mwWeight[k];
  if(w<.00001)continue;
  int j=int(mwJoint[k]+.5)*2;
  vec4 r=texelFetch(mwPalette,ivec2(j,0),0);
  vec4 d=texelFetch(mwPalette,ivec2(j+1,0),0);
  float scale=max(.000001,length(r));
  if(total==0.)ref=r;
  float signWeight=(dot(r,ref)<0.?-w:w)/scale;
  qr+=signWeight*r;qd+=signWeight*d;size+=w*scale;total+=w;
 }
 float inv=inversesqrt(max(.00000001,dot(qr,qr)));
 qr*=inv;qd*=inv;
 pt*=size/max(.00001,total);
 pt+=2.*(cross(qr.xyz,cross(qr.xyz,pt)+qr.w*pt)+qr.w*qd.xyz-qd.w*qr.xyz+cross(qr.xyz,qd.xyz));
 n+=2.*cross(qr.xyz,cross(qr.xyz,n)+qr.w*n);
}`;

export class BoneTexture {
  readonly data: Float32Array;
  readonly texture: T.DataTexture;
  constructor(data = createIdentityDqsPaletteBuffer()) {
    this.data = data;
    this.texture = new T.DataTexture(data, 256, 1, T.RGBAFormat, T.FloatType);
    this.texture.magFilter = this.texture.minFilter = T.NearestFilter;
    this.texture.generateMipmaps = false;
    this.update();
  }
  update() {
    this.texture.needsUpdate = true;
  }
  dispose() {
    this.texture.dispose();
  }
  bind(m: T.Material) {
    const previous = m.onBeforeCompile;
    const defines = m.customProgramCacheKey();
    m.customProgramCacheKey = () => defines + '-mwd1-dqs';
    m.onBeforeCompile = (shader, renderer) => {
      previous.call(m, shader, renderer);
      shader.uniforms.mwPalette = { value: this.texture };
      shader.vertexShader =
        deformation +
        '\n' +
        shader.vertexShader
          .replace(
            'void main() {',
            'void main() { vec3 mwPoint=position,mwNormal=normal; mwPose(mwPoint,mwNormal);',
          )
          .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nobjectNormal=mwNormal;')
          .replace('#include <begin_vertex>', 'vec3 transformed=mwPoint;');
      if (!shader.vertexShader.includes('mwPose(mwPoint')) throw Error('Incompatible shader entry');
    };
  }
  attach(mesh: T.Mesh, joint: ArrayLike<number>, weight: Float32Array) {
    const g = mesh.geometry;
    if (joint.length !== g.attributes.position.count * 4 || weight.length !== joint.length)
      throw Error('Skin vertex count mismatch');
    g.setAttribute('mwJoint', new T.Uint8BufferAttribute(joint, 4));
    g.setAttribute('mwWeight', new T.BufferAttribute(weight, 4));
    if (Array.isArray(mesh.material)) throw Error('Expected one material');
    this.bind(mesh.material);
    const depth = (mesh.customDepthMaterial = new T.MeshDepthMaterial({
      depthPacking: T.RGBADepthPacking,
    }));
    this.bind(depth);
    mesh.frustumCulled = false;
    mesh.userData.skinned = true;
  }
}
// Matching CPU evaluator for geometric queries and static exports.
// Keeping the rest buffer immutable avoids any cumulative deformation.
export function posed(g: T.BufferGeometry, q: Float32Array, out: Float32Array, normal?: Float32Array) {
  const p = g.attributes.position.array,
    n = g.attributes.normal.array,
    idx = g.attributes.mwJoint.array,
    w = g.attributes.mwWeight.array;
  for (let v = 0; v < p.length / 3; v++) {
    let x = 0,
      y = 0,
      z = 0,
      r = 0,
      X = 0,
      Y = 0,
      Z = 0,
      R = 0,
      s = 0,
      sum = 0,
      a = 0;
    for (let k = 4 * v; k < 4 * v + 4; k++) {
      const weight = w[k];
      if (weight < 0.00001) continue;
      const b = idx[k] * 8;
      if (!sum) a = b;
      const scale = Math.max(
        0.000001,
        Math.sqrt(q[b] ** 2 + q[b + 1] ** 2 + q[b + 2] ** 2 + q[b + 3] ** 2),
      );
      const t =
        (weight / scale) *
        (q[a] * q[b] + q[a + 1] * q[b + 1] + q[a + 2] * q[b + 2] + q[a + 3] * q[b + 3] < 0 ? -1 : 1);
      x += t * q[b];
      y += t * q[b + 1];
      z += t * q[b + 2];
      r += t * q[b + 3];
      X += t * q[b + 4];
      Y += t * q[b + 5];
      Z += t * q[b + 6];
      R += t * q[b + 7];
      s += weight * scale;
      sum += weight;
    }
    const inv = 1 / Math.sqrt(Math.max(1e-8, x * x + y * y + z * z + r * r));
    x *= inv;
    y *= inv;
    z *= inv;
    r *= inv;
    X *= inv;
    Y *= inv;
    Z *= inv;
    R *= inv;
    s /= Math.max(0.00001, sum);
    const i = v * 3,
      u = s * p[i],
      b = s * p[i + 1],
      c = s * p[i + 2];
    const h = y * c - z * b + r * u,
      k = z * u - x * c + r * b,
      l = x * b - y * u + r * c;
    out[i] = u + 2 * (y * l - z * k + r * X - R * x + y * Z - z * Y);
    out[i + 1] = b + 2 * (z * h - x * l + r * Y - R * y + z * X - x * Z);
    out[i + 2] = c + 2 * (x * k - y * h + r * Z - R * z + x * Y - y * X);
    if (normal) {
      const nx = n[i],
        ny = n[i + 1],
        nz = n[i + 2];
      const ax = y * nz - z * ny + r * nx,
        ay = z * nx - x * nz + r * ny,
        az = x * ny - y * nx + r * nz;
      normal[i] = nx + 2 * (y * az - z * ay);
      normal[i + 1] = ny + 2 * (z * ax - x * az);
      normal[i + 2] = nz + 2 * (x * ay - y * ax);
    }
  }
  return out;
}
export function snapshot(mesh: T.Mesh, q: Float32Array) {
  const g = mesh.geometry.clone(),
    p = new Float32Array(g.attributes.position.count * 3),
    n = new Float32Array(p.length);
  posed(g, q, p, n);
  g.setAttribute('position', new T.BufferAttribute(p, 3));
  g.setAttribute('normal', new T.BufferAttribute(n, 3));
  for (const k of ['mwCavity', 'mwRest', 'mwAxis', 'mwLens', 'mwFiber', 'mwStrand', 'mwBase'])
    g.deleteAttribute(k);
  g.deleteAttribute('mwJoint');
  g.deleteAttribute('mwWeight');
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}
