import * as T from 'three';
import type { Catalog, Packet } from '../../../packages/creature-runtime/src/actors';
import {
  calibratedFreeEmbed,
  collectSubtreeUids,
  duplicateFreeMountSubtree,
  freeMountMatrix,
  nextFreeMountUid,
  propagateFreeMountDelta,
  removeFreeMountSubtree,
  type FreeMountSpec,
  type PartTemplate,
} from '../../../packages/creature-runtime/src/free-mount';
import { buildUniversalPartTemplate } from '../../../packages/creature-runtime/src/part-catalog';
import {
  bboxCenterSnapWidth,
  prefersMidline,
  resolveSurfaceSnap,
} from '../../../packages/creature-runtime/src/surface-snap';
import type { RosterModel } from '../../../packages/creature-runtime/src/model';
import { PartHandlesOverlay } from './part-handles';

interface ActivePlacementDrag {
  kind: 'new' | 'move' | 'duplicate';
  pointerId: number;
  sourceId: string;
  partCode: string;
  template: PartTemplate;
  /** Moving/duplicating existing mount UID. */
  existingUid?: string;
  initialMounts: FreeMountSpec[];
  startX: number;
  startY: number;
  moved: boolean;
  asymmetric: boolean;
  /** Latest valid snapped pose ready for zero-drift commit on release. */
  latest?: {
    parentUid: string;
    centered: boolean;
    point: T.Vector3;
    normal: T.Vector3;
    rotation: T.Quaternion;
    mirrorPoint?: T.Vector3;
    mirrorNormal?: T.Vector3;
    mirrorRotation?: T.Quaternion;
    embedDepth: number;
    scale: number;
    morphGain: number;
  };
}

/**
 * Coordinates drag-from-palette surface placement, midline strong snap, bilateral mirroring,
 * existing part re-dragging onto any host/parent surface, rigid child subtree propagation,
 * Alt-drag deep subtree duplication, and 3D rotation/morph/scale handles.
 */
export class PartPlacementController {
  readonly handles: PartHandlesOverlay;
  private readonly ghostGroup = new T.Group();
  private readonly ghostMat = new T.MeshStandardMaterial({
    color: 0x8ef7e2,
    roughness: 0.45,
    transparent: true,
    opacity: 0.72,
    side: T.DoubleSide,
  });
  private readonly snapRingGeo = new T.RingGeometry(0.03, 0.055, 24);
  private readonly snapRingMat = new T.MeshBasicMaterial({
    color: 0xffd866,
    side: T.DoubleSide,
    depthTest: false,
    depthWrite: false,
  });
  private readonly snapRing: T.Mesh;
  private ghostPrimary?: T.Mesh;
  private ghostMirror?: T.Mesh;
  private readonly raycaster = new T.Raycaster();

  private actor?: RosterModel;
  private enabled = false;
  private activeDrag?: ActivePlacementDrag;
  private pendingCatalog?: {
    token: number;
    pointerId: number;
    sourceId: string;
    partCode: string;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    asymmetric: boolean;
    shiftKey: boolean;
    released: boolean;
    cancelled: boolean;
  };
  private dragToken = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly camera: T.PerspectiveCamera,
    private readonly catalog: Catalog,
    private readonly ensureDonor: (sourceId: string) => Promise<Packet>,
    private readonly getDonors: () => Map<string, Packet>,
    private readonly getMounts: () => FreeMountSpec[],
    private readonly applyMounts: (mounts: FreeMountSpec[], commitLabel?: string) => void,
    private readonly onSelectionChange: (uid: string | undefined) => void,
    private readonly note: (msg: string) => void,
  ) {
    this.ghostGroup.name = 'mw-placement-ghost';
    this.snapRing = new T.Mesh(this.snapRingGeo, this.snapRingMat);
    this.snapRing.renderOrder = 145;
    this.snapRing.visible = false;
    this.ghostGroup.add(this.snapRing);
    this.ghostGroup.visible = false;

    this.handles = new PartHandlesOverlay(
      canvas,
      camera,
      getMounts,
      getDonors,
      (mounts) => this.applyMounts(mounts, undefined),
      (mounts, label) => this.applyMounts(mounts, label),
    );
  }

  get active(): boolean {
    return Boolean(this.pendingCatalog || this.activeDrag || this.handles.isDragging);
  }

  get selectedUid(): string | undefined {
    return this.handles.selected;
  }

  setEnabled(yes: boolean): void {
    this.enabled = yes;
    if (!yes) {
      this.cancelDrag();
      this.select(undefined);
    }
  }

  attach(actor: RosterModel | undefined): void {
    this.cancelDrag();
    if (this.ghostGroup.parent) this.ghostGroup.removeFromParent();
    this.actor = actor;
    this.handles.attach(actor);
    if (actor) actor.group.add(this.ghostGroup);
  }

  select(uid: string | undefined): void {
    this.handles.select(uid);
    this.onSelectionChange(uid);
  }

  update(): void {
    this.handles.update();
  }

  private clearGhost(): void {
    if (this.ghostPrimary) {
      this.ghostPrimary.removeFromParent();
      this.ghostPrimary.geometry.dispose();
      this.ghostPrimary = undefined;
    }
    if (this.ghostMirror) {
      this.ghostMirror.removeFromParent();
      this.ghostMirror.geometry.dispose();
      this.ghostMirror = undefined;
    }
    this.snapRing.visible = false;
    this.ghostGroup.visible = false;
  }

  cancelDrag(): void {
    this.dragToken++;
    if (this.pendingCatalog) {
      this.pendingCatalog.cancelled = true;
      this.pendingCatalog = undefined;
    }
    if (this.activeDrag) {
      this.activeDrag = undefined;
      this.canvas.style.cursor = '';
    }
    this.clearGhost();
  }

  /** Smart anatomical default raycast so 1-click mounting from the shelf lands cleanly on outer skin. */
  private pickDefaultSurface(partCode: string): { point: T.Vector3; normal: T.Vector3; parentUid: string } | undefined {
    if (!this.actor) return undefined;
    const h = this.actor.data.header;
    const cx = (h.minPos[0] + h.maxPos[0]) * 0.5;
    const cy = (h.minPos[1] + h.maxPos[1]) * 0.5;
    const cz = (h.minPos[2] + h.maxPos[2]) * 0.5;
    const span = Math.max(0.5, h.span);
    const cat = partCode[0];
    const target = new T.Vector3(cx, cy + span * 0.08, cz);
    const dir = new T.Vector3();
    if (cat === 'W' || cat === 'S' || cat === 'G') {
      target.set(cx, cy + span * 0.1, cz + span * 0.06);
      dir.set(1, 0.32, 0.05).normalize();
    } else if (cat === 'K' || cat === 'D' || cat === 'A') {
      target.set(cx, cy + span * 0.12, cz + (cat === 'A' ? -span * 0.04 : span * 0.14));
      dir.set(0, 1, 0.18).normalize();
    } else if (cat === 'T') {
      target.set(cx, cy + span * 0.05, cz - span * 0.22);
      dir.set(0, 0.35, -1).normalize();
    } else if (cat === 'V') {
      target.set(cx, cy + span * 0.22, cz + span * 0.26);
      dir.set(0.62, 0.22, 0.75).normalize();
    } else {
      target.set(cx, cy + span * 0.18, cz + span * 0.22);
      dir.set(0, 0.15, 1).normalize();
    }
    const ray = new T.Ray(target.clone().addScaledVector(dir, span * 2.2), dir.clone().negate());
    const hit = this.actor.pickBindSurface(ray);
    if (hit) return hit;
    // Fallback top-down ray onto torso center
    const fallback = new T.Ray(new T.Vector3(cx, h.maxPos[1] + span, cz), new T.Vector3(0, -1, 0));
    return this.actor.pickBindSurface(fallback);
  }

  /** Begin dragging (or 1-click mounting) a catalog part from the sidebar palette onto the creature surface. */
  async beginCatalogDrag(
    sourceId: string,
    partCode: string,
    startEvent: PointerEvent,
    asymmetric = false,
  ): Promise<void> {
    if (!this.actor) return;
    const token = ++this.dragToken;
    this.select(undefined);
    const pending = {
      token,
      pointerId: startEvent.pointerId,
      sourceId,
      partCode,
      startX: startEvent.clientX,
      startY: startEvent.clientY,
      lastX: startEvent.clientX,
      lastY: startEvent.clientY,
      asymmetric: asymmetric || startEvent.shiftKey,
      shiftKey: startEvent.shiftKey,
      released: false,
      cancelled: false,
    };
    this.pendingCatalog = pending;
    this.canvas.style.cursor = 'copy';

    try {
      const donor = await this.ensureDonor(sourceId);
      if (token !== this.dragToken || pending.cancelled || !this.actor) return;
      this.pendingCatalog = undefined;
      const tmpl = buildUniversalPartTemplate(donor, partCode);
      this.setupGhostMeshes(tmpl);
      this.activeDrag = {
        kind: 'new',
        pointerId: pending.pointerId,
        sourceId,
        partCode,
        template: tmpl,
        initialMounts: this.getMounts().map((m) => structuredClone(m)),
        startX: pending.startX,
        startY: pending.startY,
        moved: true,
        asymmetric: pending.asymmetric,
      };
      this.updateDragAt(pending.lastX, pending.lastY, pending.shiftKey);
      if (pending.released) {
        const dragDist = Math.hypot(pending.lastX - pending.startX, pending.lastY - pending.startY);
        if (!this.activeDrag.latest && dragDist < 10) {
          this.snapDragToDefault(this.activeDrag, pending.shiftKey);
        }
        this.commitActiveDrag('pointerup');
      }
    } catch {
      if (this.pendingCatalog === pending) this.pendingCatalog = undefined;
      this.canvas.style.cursor = '';
      this.note(`无法载入零件 ${this.catalog.parts[partCode]?.name ?? partCode}`);
    }
  }

  private snapDragToDefault(drag: ActivePlacementDrag, shiftAsym: boolean): void {
    if (!this.actor) return;
    const hit = this.pickDefaultSurface(drag.partCode);
    if (!hit) return;
    const scale = 1;
    const morphGain = drag.template.defaultGain;
    const embedDepth = calibratedFreeEmbed(this.actor.data.header.span, drag.template.extent * scale, drag.partCode);
    const snapWidth = bboxCenterSnapWidth(-drag.template.widthX * 0.5, drag.template.widthX * 0.5);
    const snapped = resolveSurfaceSnap(
      hit.point,
      hit.normal,
      drag.template.axis,
      {
        width: snapWidth,
        scale,
        preferMidline: prefersMidline(drag.partCode),
        allowCenter: true,
      },
      {
        parentCentered: true,
        forceAsymmetric: drag.asymmetric || shiftAsym,
      },
    );
    drag.latest = {
      parentUid: hit.parentUid,
      centered: snapped.centered,
      point: snapped.point,
      normal: snapped.normal,
      rotation: snapped.rotation,
      mirrorPoint: snapped.mirrorPoint,
      mirrorNormal: snapped.mirrorNormal,
      mirrorRotation: snapped.mirrorRotation,
      embedDepth,
      scale,
      morphGain,
    };
  }

  private setupGhostMeshes(tmpl: PartTemplate): void {
    this.clearGhost();
    if (!this.actor) return;
    if (this.ghostGroup.parent !== this.actor.group) this.actor.group.add(this.ghostGroup);
    this.ghostPrimary = new T.Mesh(tmpl.geometry.clone(), this.ghostMat);
    this.ghostPrimary.matrixAutoUpdate = false;
    this.ghostPrimary.renderOrder = 130;
    this.ghostMirror = new T.Mesh(tmpl.geometry.clone(), this.ghostMat);
    this.ghostMirror.matrixAutoUpdate = false;
    this.ghostMirror.renderOrder = 130;
    this.ghostMirror.visible = false;
    this.ghostGroup.add(this.ghostPrimary, this.ghostMirror);
    this.ghostGroup.visible = true;
  }

  private localRayFromClient(clientX: number, clientY: number): T.Ray {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new T.Vector2(
      (2 * (clientX - rect.left)) / rect.width - 1,
      1 - (2 * (clientY - rect.top)) / rect.height,
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    return this.raycaster.ray.clone().applyMatrix4(this.actor!.mesh.matrixWorld.clone().invert());
  }

  private updateDragAt(clientX: number, clientY: number, shiftAsym: boolean): void {
    const drag = this.activeDrag;
    if (!drag || !this.actor) return;

    const mounts = this.getMounts();
    const exclude = new Set<string>();
    if (drag.existingUid && drag.kind === 'move') {
      exclude.add(drag.existingUid);
      for (const u of collectSubtreeUids(mounts, drag.existingUid)) exclude.add(u);
      const existing = mounts.find((m) => m.uid === drag.existingUid);
      if (existing?.mirrorUid) {
        exclude.add(existing.mirrorUid);
        for (const u of collectSubtreeUids(mounts, existing.mirrorUid)) exclude.add(u);
      }
    }

    const ray = this.localRayFromClient(clientX, clientY);
    const hit = this.actor.pickBindSurface(ray, exclude.size ? exclude : undefined);
    if (!hit) {
      if (this.ghostPrimary) this.ghostPrimary.visible = false;
      if (this.ghostMirror) this.ghostMirror.visible = false;
      this.snapRing.visible = false;
      drag.latest = undefined;
      return;
    }

    const existing = drag.existingUid ? mounts.find((m) => m.uid === drag.existingUid) : undefined;
    const scale = existing?.scale ?? 1;
    const morphGain = existing?.morphGain ?? drag.template.defaultGain;
    const embedDepth = calibratedFreeEmbed(this.actor.data.header.span, drag.template.extent * scale, drag.partCode);
    const parentMount = hit.parentUid !== 'body' ? mounts.find((m) => m.uid === hit.parentUid) : undefined;
    const parentCentered = parentMount ? parentMount.centered : true;
    const snapWidth = bboxCenterSnapWidth(-drag.template.widthX * 0.5, drag.template.widthX * 0.5);

    const snapped = resolveSurfaceSnap(
      hit.point,
      hit.normal,
      drag.template.axis,
      {
        width: snapWidth,
        scale,
        preferMidline: prefersMidline(drag.partCode),
        allowCenter: true,
      },
      {
        parentCentered,
        forceAsymmetric: drag.asymmetric || shiftAsym,
        crestQuery: (origin, dir) => {
          const r = new T.Ray(origin, dir);
          const h = this.actor!.pickBindSurface(r, exclude.size ? exclude : undefined);
          return h ? { point: h.point, normal: h.normal } : undefined;
        },
      },
    );

    drag.latest = {
      parentUid: hit.parentUid,
      centered: snapped.centered,
      point: snapped.point,
      normal: snapped.normal,
      rotation: snapped.rotation,
      mirrorPoint: snapped.mirrorPoint,
      mirrorNormal: snapped.mirrorNormal,
      mirrorRotation: snapped.mirrorRotation,
      embedDepth,
      scale,
      morphGain,
    };

    const previewSpec: FreeMountSpec = {
      uid: 'ghost',
      sourceId: drag.sourceId,
      partCode: drag.partCode,
      parentUid: hit.parentUid,
      centered: snapped.centered,
      position: [snapped.point.x, snapped.point.y, snapped.point.z],
      normal: [snapped.normal.x, snapped.normal.y, snapped.normal.z],
      rotation: [snapped.rotation.x, snapped.rotation.y, snapped.rotation.z, snapped.rotation.w],
      scale,
      morphGain,
      embedDepth,
    };
    if (this.ghostPrimary) {
      this.ghostPrimary.visible = true;
      freeMountMatrix(previewSpec, this.ghostPrimary.matrix);
      this.ghostPrimary.matrixWorldNeedsUpdate = true;
    }
    if (this.ghostMirror) {
      if (snapped.mirrorPoint && snapped.mirrorNormal && snapped.mirrorRotation) {
        this.ghostMirror.visible = true;
        const mirrorSpec: FreeMountSpec = {
          ...previewSpec,
          mirrored: true,
          position: [snapped.mirrorPoint.x, snapped.mirrorPoint.y, snapped.mirrorPoint.z],
          normal: [snapped.mirrorNormal.x, snapped.mirrorNormal.y, snapped.mirrorNormal.z],
          rotation: [
            snapped.mirrorRotation.x,
            snapped.mirrorRotation.y,
            snapped.mirrorRotation.z,
            snapped.mirrorRotation.w,
          ],
        };
        freeMountMatrix(mirrorSpec, this.ghostMirror.matrix);
        this.ghostMirror.matrixWorldNeedsUpdate = true;
      } else {
        this.ghostMirror.visible = false;
      }
    }

    // Visual midline / surface snap ring feedback
    this.snapRing.visible = true;
    this.snapRing.position.copy(snapped.point).addScaledVector(snapped.normal, 0.01);
    this.snapRing.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), snapped.normal);
    this.snapRingMat.color.setHex(snapped.centered ? 0xffd866 : 0x72f7dc);
  }

  /** Handle pointerdown on the 3D canvas: check handles first, then pick existing free mounts. */
  down(e: PointerEvent): boolean {
    if (!this.enabled || !this.actor) return false;
    if (this.handles.down(e)) return true;
    if (e.shiftKey) return false;

    const mounts = this.getMounts();
    if (!mounts.length) return false;

    const ray = this.localRayFromClient(e.clientX, e.clientY);
    const hit = this.actor.pickBindSurface(ray);
    if (!hit || hit.parentUid === 'body') {
      if (this.selectedUid) this.select(undefined);
      return false;
    }

    const clicked = mounts.find((m) => m.uid === hit.parentUid);
    if (!clicked) return false;

    this.select(clicked.uid);
    const donor =
      this.getDonors().get(clicked.sourceId) ??
      (this.actor.source.header.id === clicked.sourceId ? this.actor.source : undefined);
    if (!donor) return true;

    const tmpl = buildUniversalPartTemplate(donor, clicked.partCode, clicked.morphGain, clicked.donorSlot);
    this.activeDrag = {
      kind: e.altKey ? 'duplicate' : 'move',
      pointerId: e.pointerId,
      sourceId: clicked.sourceId,
      partCode: clicked.partCode,
      template: tmpl,
      existingUid: clicked.uid,
      initialMounts: mounts.map((m) => structuredClone(m)),
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      asymmetric: Boolean(clicked.asymmetric),
    };
    return true;
  }

  move(e: PointerEvent): boolean {
    if (this.handles.move(e)) return true;
    if (this.pendingCatalog) {
      this.pendingCatalog.lastX = e.clientX;
      this.pendingCatalog.lastY = e.clientY;
      this.pendingCatalog.shiftKey = e.shiftKey;
      return true;
    }
    const drag = this.activeDrag;
    if (!drag) return false;
    if (drag.pointerId !== e.pointerId && drag.kind !== 'new') return false;

    if (!drag.moved) {
      if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 5) return true;
      drag.moved = true;
      this.setupGhostMeshes(drag.template);
      this.canvas.style.cursor = drag.kind === 'duplicate' ? 'copy' : 'grabbing';
    }
    this.updateDragAt(e.clientX, e.clientY, e.shiftKey);
    return true;
  }

  up(e: PointerEvent): boolean {
    if (this.handles.up(e)) return true;
    if (this.pendingCatalog) {
      this.pendingCatalog.lastX = e.clientX;
      this.pendingCatalog.lastY = e.clientY;
      this.pendingCatalog.shiftKey = e.shiftKey;
      if (e.type === 'pointerup') this.pendingCatalog.released = true;
      else this.cancelDrag();
      return true;
    }
    const drag = this.activeDrag;
    if (!drag) return false;
    if (drag.pointerId !== e.pointerId && drag.kind !== 'new') return false;
    if (e.type === 'pointerup' && drag.kind === 'new') {
      this.updateDragAt(e.clientX, e.clientY, e.shiftKey);
      if (!drag.latest && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 10) {
        this.snapDragToDefault(drag, e.shiftKey);
      }
    }
    return this.commitActiveDrag(e.type);
  }

  private commitActiveDrag(eventType: string): boolean {
    const drag = this.activeDrag;
    if (!drag) return false;

    this.activeDrag = undefined;
    this.canvas.style.cursor = '';
    this.clearGhost();

    if (eventType !== 'pointerup' || !drag.moved) {
      return true;
    }

    const latest = drag.latest;
    if (!latest) {
      if (drag.kind === 'move' && drag.existingUid) {
        // Dragged off the creature onto empty background -> remove part (classic Spore gesture!)
        const remaining = removeFreeMountSubtree(drag.initialMounts, drag.existingUid);
        this.applyMounts(remaining, '拖离移除零件');
        this.select(undefined);
        this.note('已移出该零件');
      }
      return true;
    }

    const partName = this.catalog.parts[drag.partCode]?.name ?? drag.partCode;

    if (drag.kind === 'new') {
      const next = drag.initialMounts.map((m) => structuredClone(m));
      const primaryUid = nextFreeMountUid('fm');
      const mirrorUid =
        latest.mirrorPoint && latest.mirrorNormal && latest.mirrorRotation ? nextFreeMountUid('fm') : undefined;
      next.push({
        uid: primaryUid,
        sourceId: drag.sourceId,
        partCode: drag.partCode,
        donorSlot: drag.template.slotIndex,
        parentUid: latest.parentUid,
        mirrorUid,
        centered: latest.centered,
        asymmetric: drag.asymmetric && !latest.centered ? true : undefined,
        mirrored: false,
        position: [latest.point.x, latest.point.y, latest.point.z],
        normal: [latest.normal.x, latest.normal.y, latest.normal.z],
        rotation: [latest.rotation.x, latest.rotation.y, latest.rotation.z, latest.rotation.w],
        scale: latest.scale,
        morphGain: latest.morphGain,
        embedDepth: latest.embedDepth,
      });
      if (mirrorUid && latest.mirrorPoint && latest.mirrorNormal && latest.mirrorRotation) {
        const parentMount = next.find((m) => m.uid === latest.parentUid);
        const mirrorParentUid = parentMount?.mirrorUid ?? latest.parentUid;
        next.push({
          uid: mirrorUid,
          sourceId: drag.sourceId,
          partCode: drag.partCode,
          donorSlot: drag.template.slotIndex,
          parentUid: mirrorParentUid,
          mirrorUid: primaryUid,
          centered: false,
          mirrored: true,
          position: [latest.mirrorPoint.x, latest.mirrorPoint.y, latest.mirrorPoint.z],
          normal: [latest.mirrorNormal.x, latest.mirrorNormal.y, latest.mirrorNormal.z],
          rotation: [
            latest.mirrorRotation.x,
            latest.mirrorRotation.y,
            latest.mirrorRotation.z,
            latest.mirrorRotation.w,
          ],
          scale: latest.scale,
          morphGain: latest.morphGain,
          embedDepth: latest.embedDepth,
        });
      }
      this.applyMounts(next, `安装 ${partName}`);
      this.select(primaryUid);
      return true;
    }

    if (drag.kind === 'duplicate' && drag.existingUid) {
      const res = duplicateFreeMountSubtree(
        drag.initialMounts,
        drag.existingUid,
        latest.point,
        latest.normal,
        latest.rotation,
        latest.mirrorPoint && latest.mirrorNormal && latest.mirrorRotation
          ? { pos: latest.mirrorPoint, normal: latest.mirrorNormal, quat: latest.mirrorRotation }
          : undefined,
      );
      this.applyMounts(res.next, `复制子树 ${partName}`);
      this.select(res.createdPrimaryUid);
      this.note(`已复制 ${partName} 及 ${res.createdUids.length} 个关联节点`);
      return true;
    }

    if (drag.kind === 'move' && drag.existingUid) {
      let next = drag.initialMounts.map((m) => structuredClone(m));
      const item = next.find((m) => m.uid === drag.existingUid);
      if (!item) return true;

      const beforePos = new T.Vector3(...item.position);
      const beforeQuat = new T.Quaternion(...item.rotation).normalize();
      item.parentUid = latest.parentUid;
      item.centered = latest.centered;
      item.position = [latest.point.x, latest.point.y, latest.point.z];
      item.normal = [latest.normal.x, latest.normal.y, latest.normal.z];
      item.rotation = [latest.rotation.x, latest.rotation.y, latest.rotation.z, latest.rotation.w];
      item.embedDepth = latest.embedDepth;
      propagateFreeMountDelta(next, item.uid, beforePos, beforeQuat, latest.point, latest.rotation);

      const existingPartner = item.mirrorUid ? next.find((m) => m.uid === item.mirrorUid) : undefined;
      if (latest.centered) {
        // Snapped to midline: collapse bilateral mirror partner & its descendants cleanly
        if (existingPartner) {
          const drop = new Set<string>([existingPartner.uid, ...collectSubtreeUids(next, existingPartner.uid)]);
          next = next.filter((m) => !drop.has(m.uid));
          item.mirrorUid = undefined;
        }
      } else if (latest.mirrorPoint && latest.mirrorNormal && latest.mirrorRotation) {
        if (existingPartner) {
          const pBeforePos = new T.Vector3(...existingPartner.position);
          const pBeforeQuat = new T.Quaternion(...existingPartner.rotation).normalize();
          const parentMount = next.find((m) => m.uid === latest.parentUid);
          existingPartner.parentUid = parentMount?.mirrorUid ?? latest.parentUid;
          existingPartner.centered = false;
          existingPartner.position = [latest.mirrorPoint.x, latest.mirrorPoint.y, latest.mirrorPoint.z];
          existingPartner.normal = [latest.mirrorNormal.x, latest.mirrorNormal.y, latest.mirrorNormal.z];
          existingPartner.rotation = [
            latest.mirrorRotation.x,
            latest.mirrorRotation.y,
            latest.mirrorRotation.z,
            latest.mirrorRotation.w,
          ];
          existingPartner.embedDepth = latest.embedDepth;
          propagateFreeMountDelta(
            next,
            existingPartner.uid,
            pBeforePos,
            pBeforeQuat,
            latest.mirrorPoint,
            latest.mirrorRotation,
          );
        } else if (!item.asymmetric) {
          // Pulled off midline: spawn bilateral mirror partner automatically
          const partnerUid = nextFreeMountUid('fm');
          const parentMount = next.find((m) => m.uid === latest.parentUid);
          item.mirrorUid = partnerUid;
          next.push({
            ...structuredClone(item),
            uid: partnerUid,
            parentUid: parentMount?.mirrorUid ?? latest.parentUid,
            mirrorUid: item.uid,
            centered: false,
            mirrored: !item.mirrored,
            position: [latest.mirrorPoint.x, latest.mirrorPoint.y, latest.mirrorPoint.z],
            normal: [latest.mirrorNormal.x, latest.mirrorNormal.y, latest.mirrorNormal.z],
            rotation: [
              latest.mirrorRotation.x,
              latest.mirrorRotation.y,
              latest.mirrorRotation.z,
              latest.mirrorRotation.w,
            ],
          });
        }
      }

      this.applyMounts(next, `移动 ${partName}`);
      this.select(item.uid);
      return true;
    }

    return true;
  }

  deleteSelected(): boolean {
    if (!this.selectedUid) return false;
    const remaining = removeFreeMountSubtree(this.getMounts(), this.selectedUid);
    this.select(undefined);
    this.applyMounts(remaining, '删除自由零件');
    return true;
  }

  dispose(): void {
    this.cancelDrag();
    this.handles.dispose();
    this.ghostGroup.removeFromParent();
    this.ghostMat.dispose();
    this.snapRingGeo.dispose();
    this.snapRingMat.dispose();
  }
}
