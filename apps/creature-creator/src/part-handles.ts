import * as T from 'three';
import {
  freeMountMatrix,
  MAX_FREE_MOUNT_SCALE,
  MAX_MORPH_GAIN,
  MIN_FREE_MOUNT_SCALE,
  MIN_MORPH_GAIN,
  propagateFreeMountDelta,
  syncMirrorPartner,
  type FreeMountSpec,
} from '../../../packages/creature-runtime/src/free-mount';
import { buildUniversalPartTemplate } from '../../../packages/creature-runtime/src/part-catalog';
import type { Packet } from '../../../packages/creature-runtime/src/actors';
import type { RosterModel } from '../../../packages/creature-runtime/src/model';

type HandleKind = 'rotate' | 'morph' | 'scale';

interface ActiveHandleDrag {
  kind: HandleKind;
  pointerId: number;
  startX: number;
  startY: number;
  uid: string;
  initialMounts: FreeMountSpec[];
  initialQuat: T.Quaternion;
  initialPos: T.Vector3;
  initialNormal: T.Vector3;
  initialScale: number;
  initialMorph: number;
  axisScreen: T.Vector2;
}

const clamp = T.MathUtils.clamp;

/**
 * 3D interactive handles for a selected free-mounted part:
 * - Selection outline halo (+ mirrored partner outline)
 * - 3D Rotation Ball (rotates part, syncs mirror partner, propagates rigidly to child subtree)
 * - 3D Morph Arrow (drives built-in MDP1 `gain` shape deformation channel)
 * - 3D Scale Cube (uniform scale with partner sync)
 */
export class PartHandlesOverlay {
  readonly group = new T.Group();
  private readonly outlineGroup = new T.Group();
  private readonly rotGeo = new T.SphereGeometry(0.042, 14, 12);
  private readonly morphGeo = new T.ConeGeometry(0.036, 0.11, 12);
  private readonly scaleGeo = new T.BoxGeometry(0.06, 0.06, 0.06);

  private readonly matRot = new T.MeshStandardMaterial({
    color: 0x72dace,
    emissive: 0x164a45,
    roughness: 0.35,
    depthTest: false,
    depthWrite: false,
  });
  private readonly matMorph = new T.MeshStandardMaterial({
    color: 0xffbd61,
    emissive: 0x5c3300,
    roughness: 0.35,
    depthTest: false,
    depthWrite: false,
  });
  private readonly matScale = new T.MeshStandardMaterial({
    color: 0xc8f979,
    emissive: 0x264d10,
    roughness: 0.35,
    depthTest: false,
    depthWrite: false,
  });
  private readonly matActive = new T.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xffd866,
    emissiveIntensity: 0.6,
    roughness: 0.2,
    depthTest: false,
    depthWrite: false,
  });
  private readonly outlineMat = new T.MeshBasicMaterial({
    color: 0xffe484,
    wireframe: true,
    transparent: true,
    opacity: 0.22,
    depthTest: true,
    depthWrite: false,
  });

  private readonly rotMesh: T.Mesh;
  private readonly morphMesh: T.Mesh;
  private readonly scaleMesh: T.Mesh;
  private readonly raycaster = new T.Raycaster();

  private actor?: RosterModel;
  private selectedUid?: string;
  private hoveredKind?: HandleKind;
  private drag?: ActiveHandleDrag;
  private partCenter = new T.Vector3();
  private partRadius = 0.25;
  private outlineSignature = '';

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly camera: T.PerspectiveCamera,
    private readonly getMounts: () => FreeMountSpec[],
    private readonly getDonors: () => Map<string, Packet>,
    private readonly onLiveChange: (mounts: FreeMountSpec[]) => void,
    private readonly onCommit: (mounts: FreeMountSpec[], label: string) => void,
  ) {
    this.group.name = 'mw-part-handles';
    this.outlineGroup.name = 'mw-part-outlines';
    this.rotMesh = new T.Mesh(this.rotGeo, this.matRot);
    this.morphMesh = new T.Mesh(this.morphGeo, this.matMorph);
    this.scaleMesh = new T.Mesh(this.scaleGeo, this.matScale);
    this.rotMesh.userData.handleKind = 'rotate';
    this.morphMesh.userData.handleKind = 'morph';
    this.scaleMesh.userData.handleKind = 'scale';
    this.rotMesh.renderOrder = 140;
    this.morphMesh.renderOrder = 141;
    this.scaleMesh.renderOrder = 142;
    this.group.add(this.outlineGroup, this.rotMesh, this.morphMesh, this.scaleMesh);
    this.group.visible = false;
  }

  get selected(): string | undefined {
    return this.selectedUid;
  }

  get isDragging(): boolean {
    return Boolean(this.drag);
  }

  attach(actor: RosterModel | undefined): void {
    if (this.group.parent) this.group.removeFromParent();
    this.actor = actor;
    this.clear();
    if (actor) actor.group.add(this.group);
  }

  select(uid: string | undefined): void {
    this.selectedUid = uid;
    this.drag = undefined;
    this.outlineSignature = '';
    if (!uid || !this.actor) {
      this.group.visible = false;
      this.clearOutlines();
      return;
    }
    this.group.visible = true;
    this.update();
  }

  clear(): void {
    this.selectedUid = undefined;
    this.drag = undefined;
    this.hoveredKind = undefined;
    this.group.visible = false;
    this.clearOutlines();
  }

  private clearOutlines(): void {
    while (this.outlineGroup.children.length) {
      const child = this.outlineGroup.children.pop() as T.Mesh;
      child.geometry.dispose();
    }
    this.outlineSignature = '';
  }

  private rebuildOutlines(spec: FreeMountSpec, partner?: FreeMountSpec): void {
    const sig = [
      spec.uid,
      spec.position.join(','),
      spec.rotation.join(','),
      spec.scale,
      spec.morphGain,
      partner?.uid ?? '',
      partner?.position.join(',') ?? '',
      partner?.rotation.join(',') ?? '',
    ].join('|');
    if (sig === this.outlineSignature) return;
    this.outlineSignature = sig;
    this.clearOutlines();

    const donors = this.getDonors();
    const donor = donors.get(spec.sourceId) ?? (this.actor?.source.header.id === spec.sourceId ? this.actor.source : undefined);
    if (!donor) return;

    const addHalo = (m: FreeMountSpec, computeBounds: boolean) => {
      try {
        const tmpl = buildUniversalPartTemplate(donor, m.partCode, m.morphGain, m.donorSlot);
        const mesh = new T.Mesh(tmpl.geometry, this.outlineMat);
        mesh.matrixAutoUpdate = false;
        freeMountMatrix(m, mesh.matrix);
        mesh.matrixWorldNeedsUpdate = true;
        mesh.renderOrder = 135;
        this.outlineGroup.add(mesh);
        if (computeBounds) {
          tmpl.geometry.computeBoundingBox();
          const box = tmpl.geometry.boundingBox!.clone().applyMatrix4(mesh.matrix);
          box.getCenter(this.partCenter);
          this.partRadius = Math.max(0.08, box.getSize(new T.Vector3()).length() * 0.5);
        }
      } catch {
        // Ignore transient donor mismatch
      }
    };
    addHalo(spec, true);
    if (partner) addHalo(partner, false);
  }

  update(): void {
    if (!this.actor || !this.selectedUid) {
      this.group.visible = false;
      return;
    }
    const mounts = this.getMounts();
    const spec = mounts.find((m) => m.uid === this.selectedUid);
    if (!spec) {
      this.clear();
      return;
    }
    if (this.group.parent !== this.actor.group) this.actor.group.add(this.group);
    this.group.visible = true;
    const partner = spec.mirrorUid ? mounts.find((m) => m.uid === spec.mirrorUid) : undefined;
    this.rebuildOutlines(spec, partner);

    const anchor = new T.Vector3(...spec.position);
    const normal = new T.Vector3(...spec.normal).normalize();
    if (this.partCenter.lengthSq() < 1e-8) this.partCenter.copy(anchor);

    // Compute screen-consistent handle scale relative to camera distance
    const worldCenter = this.partCenter.clone().applyMatrix4(this.actor.group.matrixWorld);
    const camDist = Math.max(0.4, this.camera.position.distanceTo(worldCenter));
    const unit = (camDist * 0.028) / Math.max(0.1, this.actor.scale);
    const offsetR = Math.max(this.partRadius * 0.85, unit * 5.2);

    // Rotation ball: upper-left in camera view
    const invParentQuat = this.actor.group.getWorldQuaternion(new T.Quaternion()).invert();
    const camDir = new T.Vector3(-0.78, 0.62, 0.2)
      .normalize()
      .applyQuaternion(this.camera.quaternion)
      .applyQuaternion(invParentQuat);
    this.rotMesh.position.copy(this.partCenter).addScaledVector(camDir, offsetR);
    this.rotMesh.scale.setScalar(unit * 14);
    this.rotMesh.material =
      this.drag?.kind === 'rotate' || this.hoveredKind === 'rotate' ? this.matActive : this.matRot;

    // Morph arrow: along outward part normal
    this.morphMesh.position.copy(this.partCenter).addScaledVector(normal, offsetR * 1.05);
    this.morphMesh.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), normal);
    this.morphMesh.scale.setScalar(unit * 14);
    this.morphMesh.material =
      this.drag?.kind === 'morph' || this.hoveredKind === 'morph' ? this.matActive : this.matMorph;

    // Scale cube: orthogonal side vector
    const sideDir = new T.Vector3(0.82, 0.42, 0.15)
      .normalize()
      .applyQuaternion(this.camera.quaternion)
      .applyQuaternion(invParentQuat);
    this.scaleMesh.position.copy(this.partCenter).addScaledVector(sideDir, offsetR);
    this.scaleMesh.scale.setScalar(unit * 13);
    this.scaleMesh.material =
      this.drag?.kind === 'scale' || this.hoveredKind === 'scale' ? this.matActive : this.matScale;
  }

  private pickHandle(clientX: number, clientY: number): HandleKind | undefined {
    if (!this.group.visible || !this.selectedUid) return undefined;
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new T.Vector2(
      (2 * (clientX - rect.left)) / rect.width - 1,
      1 - (2 * (clientY - rect.top)) / rect.height,
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects([this.rotMesh, this.morphMesh, this.scaleMesh], false);
    return hits[0]?.object.userData.handleKind as HandleKind | undefined;
  }

  private projectScreen(localPt: T.Vector3): T.Vector2 {
    const p = localPt.clone().applyMatrix4(this.actor!.group.matrixWorld).project(this.camera);
    const rect = this.canvas.getBoundingClientRect();
    return new T.Vector2(rect.left + (p.x + 1) * 0.5 * rect.width, rect.top + (1 - p.y) * 0.5 * rect.height);
  }

  down(e: PointerEvent): boolean {
    if (!this.actor || !this.selectedUid || e.shiftKey) return false;
    const kind = this.pickHandle(e.clientX, e.clientY);
    if (!kind) return false;
    const mounts = this.getMounts();
    const spec = mounts.find((m) => m.uid === this.selectedUid);
    if (!spec) return false;

    const p0 = this.projectScreen(this.partCenter);
    const tipPt =
      kind === 'morph'
        ? this.morphMesh.position
        : kind === 'scale'
          ? this.scaleMesh.position
          : this.rotMesh.position;
    const p1 = this.projectScreen(tipPt);
    const axisScreen = p1.sub(p0);
    if (axisScreen.length() < 4) axisScreen.set(0, -1);
    else axisScreen.normalize();

    this.drag = {
      kind,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      uid: spec.uid,
      initialMounts: mounts.map((m) => structuredClone(m)),
      initialQuat: new T.Quaternion(...spec.rotation).normalize(),
      initialPos: new T.Vector3(...spec.position),
      initialNormal: new T.Vector3(...spec.normal).normalize(),
      initialScale: spec.scale,
      initialMorph: spec.morphGain,
      axisScreen,
    };
    this.update();
    return true;
  }

  move(e: PointerEvent): boolean {
    if (!this.drag) {
      if (this.group.visible && this.selectedUid) {
        const nextHover = this.pickHandle(e.clientX, e.clientY);
        if (nextHover !== this.hoveredKind) {
          this.hoveredKind = nextHover;
          this.canvas.style.cursor = nextHover ? 'grab' : '';
          this.update();
        }
      }
      return false;
    }
    if (this.drag.pointerId !== e.pointerId || !this.actor) return false;

    const d = this.drag;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    const mounts = d.initialMounts.map((m) => structuredClone(m));
    const spec = mounts.find((m) => m.uid === d.uid);
    if (!spec) return true;
    const partner = spec.mirrorUid ? mounts.find((m) => m.uid === spec.mirrorUid) : undefined;

    if (d.kind === 'rotate') {
      const screenAxis = new T.Vector3(dy, dx, 0);
      if (screenAxis.lengthSq() > 1e-6) {
        const angle = Math.hypot(dx, dy) * 0.014;
        const worldAxis = screenAxis.normalize().applyQuaternion(this.camera.quaternion);
        const invGroup = this.actor.group.getWorldQuaternion(new T.Quaternion()).invert();
        worldAxis.applyQuaternion(invGroup).normalize();
        const nextQuat = d.initialQuat
          .clone()
          .premultiply(new T.Quaternion().setFromAxisAngle(worldAxis, angle))
          .normalize();
        spec.rotation = [nextQuat.x, nextQuat.y, nextQuat.z, nextQuat.w];

        // Propagate parent rotation rigidly to all attached child parts
        propagateFreeMountDelta(mounts, spec.uid, d.initialPos, d.initialQuat, d.initialPos, nextQuat);

        if (partner) {
          const pBeforePos = new T.Vector3(...partner.position);
          const pBeforeQuat = new T.Quaternion(...partner.rotation).normalize();
          syncMirrorPartner(spec, partner);
          const pAfterQuat = new T.Quaternion(...partner.rotation).normalize();
          propagateFreeMountDelta(mounts, partner.uid, pBeforePos, pBeforeQuat, pBeforePos, pAfterQuat);
        }
      }
    } else if (d.kind === 'morph') {
      const proj = dx * d.axisScreen.x + dy * d.axisScreen.y;
      spec.morphGain = clamp(Math.round((d.initialMorph + proj / 110) * 100) / 100, MIN_MORPH_GAIN, MAX_MORPH_GAIN);
      if (partner) partner.morphGain = spec.morphGain;
    } else if (d.kind === 'scale') {
      const proj = dx * d.axisScreen.x + dy * d.axisScreen.y;
      spec.scale = clamp(
        Math.round(d.initialScale * Math.exp(proj / 140) * 100) / 100,
        MIN_FREE_MOUNT_SCALE,
        MAX_FREE_MOUNT_SCALE,
      );
      if (partner) partner.scale = spec.scale;
    }

    this.onLiveChange(mounts);
    this.update();
    return true;
  }

  up(e: PointerEvent): boolean {
    if (!this.drag || this.drag.pointerId !== e.pointerId) return false;
    const d = this.drag;
    this.drag = undefined;
    this.canvas.style.cursor = '';
    const labels: Record<HandleKind, string> = {
      rotate: '旋转零件',
      morph: '形变零件',
      scale: '缩放零件',
    };
    const current = this.getMounts();
    if (e.type === 'pointerup') {
      this.onCommit(current, labels[d.kind]);
    } else {
      this.onLiveChange(d.initialMounts);
    }
    this.update();
    return true;
  }

  dispose(): void {
    this.clear();
    this.group.removeFromParent();
    this.rotGeo.dispose();
    this.morphGeo.dispose();
    this.scaleGeo.dispose();
    this.matRot.dispose();
    this.matMorph.dispose();
    this.matScale.dispose();
    this.matActive.dispose();
    this.outlineMat.dispose();
  }
}
