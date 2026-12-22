import {
  Matrix4,
  MeshDepthMaterial,
  MeshDistanceMaterial,
  RGBADepthPacking,
  SkinnedMesh,
  Vector3,
  Vector4,
  type BufferGeometry,
  type Intersection,
  type Material,
  type Raycaster,
} from 'three';
import { DualQuaternion } from './DualQuaternion.ts';
import { enableDualQuaternionSkinning } from './DqsMaterial.ts';

/**
 * Rigid-bone WebGL DQS including Three's CPU vertex queries, picking and shadow passes.
 * Materials passed to the constructor are dedicated to DQS and are patched in place.
 */
export class DualQuaternionSkinnedMesh extends SkinnedMesh {
  private readonly matrices: Matrix4[] = [];
  private readonly palette: DualQuaternion[] = [];
  private readonly boneMatrix = new Matrix4();
  private readonly indices = new Vector4();
  private readonly weights = new Vector4();
  private readonly blend = new DualQuaternion();
  private readonly point = new Vector3();
  private readonly offset = new Vector3();
  private readonly homogeneous = new Vector4();

  constructor(geometry?: BufferGeometry, material?: Material | Material[]) {
    super(geometry, material);
    for (const m of Array.isArray(this.material) ? this.material : [this.material]) {
      enableDualQuaternionSkinning(m);
    }
    this.customDepthMaterial = enableDualQuaternionSkinning(
      new MeshDepthMaterial({ depthPacking: RGBADepthPacking }),
    );
    this.customDistanceMaterial = enableDualQuaternionSkinning(new MeshDistanceMaterial());
    this.frustumCulled = false;
  }

  override applyBoneTransform(index: number, target: Vector3): Vector3;
  override applyBoneTransform(index: number, target: Vector4): Vector4;
  override applyBoneTransform(index: number, target: Vector3 | Vector4): Vector3 | Vector4;
  override applyBoneTransform(index: number, target: Vector3 | Vector4) {
    const si = this.geometry.getAttribute('skinIndex');
    const sw = this.geometry.getAttribute('skinWeight');
    this.indices.set(si.getX(index), si.getY(index), si.getZ(index), si.getW(index));
    this.weights.set(sw.getX(index), sw.getY(index), sw.getZ(index), sw.getW(index));
    const sum = this.blend.setZero();
    let ref: DualQuaternion | undefined;
    for (let k = 0; k < 4; k++) {
      const w = this.weights.getComponent(k);
      if (w <= 0) continue;
      const id = this.indices.getComponent(k);
      const bone = this.skeleton.bones[id];
      const inverse = this.skeleton.boneInverses[id];
      if (!bone || !inverse) throw new RangeError('Skin index outside bone palette');
      this.boneMatrix.multiplyMatrices(bone.matrixWorld, inverse);
      let dq = this.palette[id];
      if (!dq || !this.matrices[id]!.equals(this.boneMatrix)) {
        dq ??= this.palette[id] = new DualQuaternion();
        (this.matrices[id] ??= new Matrix4()).copy(this.boneMatrix);
        dq.real.setFromRotationMatrix(this.boneMatrix);
        DualQuaternion.fromRotationTranslation(
          dq.real,
          this.offset.setFromMatrixPosition(this.boneMatrix),
          dq,
        );
      }
      ref ??= dq;
      const s = ref.real.dot(dq.real) < 0 ? -w : w;
      sum.real.set(
        sum.real.x + s * dq.real.x,
        sum.real.y + s * dq.real.y,
        sum.real.z + s * dq.real.z,
        sum.real.w + s * dq.real.w,
      );
      sum.dual.set(
        sum.dual.x + s * dq.dual.x,
        sum.dual.y + s * dq.dual.y,
        sum.dual.z + s * dq.dual.z,
        sum.dual.w + s * dq.dual.w,
      );
    }
    sum.normalize();
    const w = 'w' in target ? target.w : 1;
    const v = this.homogeneous.set(target.x, target.y, target.z, w).applyMatrix4(this.bindMatrix);
    this.point.set(v.x, v.y, v.z);
    sum.transformVector(this.point, this.point).addScaledVector(sum.getTranslation(this.offset), v.w);
    v.set(this.point.x, this.point.y, this.point.z, v.w).applyMatrix4(this.bindMatrixInverse);
    if ('w' in target) return target.set(v.x, v.y, v.z, v.w);
    return target.set(v.x, v.y, v.z);
  }

  override raycast(raycaster: Raycaster, intersections: Intersection[]) {
    this.computeBoundingSphere();
    if (this.boundingBox) this.computeBoundingBox();
    super.raycast(raycaster, intersections);
  }
}
