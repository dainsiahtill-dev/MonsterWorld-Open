import * as T from 'three';
import type { Mode } from '../../../packages/creature-runtime/src/actors';
import { TestDriveArenaRuntime } from '../../../packages/creature-runtime/src/arena-runtime';

export const arenaBarHtml = `
<div id="arenaBar" hidden>
 <span class="arenaBadge">试演场 · 点击地面行走 / WASD 漫游</span>
 <button id="arenaWander" aria-pressed="false">自由巡游</button>
 <button id="arenaWhistle">口哨互动</button>
 <button id="arenaRoar">战吼</button>
 <button id="arenaDance">起舞</button>
 <button id="arenaExit">返回编辑</button>
</div>`;

/**
 * 3D Test-Drive Arena controller shared by Atlas and DIY modes:
 * - Click ground to place a pulsing 3D beacon and walk/run there
 * - WASD / Arrow keys + Shift sprint
 * - AI autonomous wander + Whistle expanding sonic ring
 */
export class TestDriveController {
  readonly runtime = new TestDriveArenaRuntime();
  readonly group = new T.Group();

  private readonly beaconGroup = new T.Group();
  private readonly innerRing: T.Mesh;
  private readonly outerRing: T.Mesh;
  private readonly whistleRing: T.Mesh;
  private readonly groundPlane = new T.Plane(new T.Vector3(0, 1, 0), 0);
  private readonly raycaster = new T.Raycaster();
  private readonly pressed = new Set<string>();

  private active = false;
  private downX = 0;
  private downY = 0;
  private pulseTime = 0;
  private pointerId = -1;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly camera: T.PerspectiveCamera,
    scene: T.Scene,
    private readonly onExit: () => void,
    private readonly note: (msg: string) => void,
  ) {
    this.group.name = 'mw-test-drive-arena';
    const innerGeo = new T.RingGeometry(0.16, 0.28, 32);
    const outerGeo = new T.RingGeometry(0.42, 0.52, 32);
    const innerMat = new T.MeshBasicMaterial({
      color: 0x69ffe3,
      side: T.DoubleSide,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    const outerMat = new T.MeshBasicMaterial({
      color: 0xffd866,
      side: T.DoubleSide,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    this.innerRing = new T.Mesh(innerGeo, innerMat);
    this.outerRing = new T.Mesh(outerGeo, outerMat);
    this.innerRing.rotation.x = this.outerRing.rotation.x = -Math.PI / 2;
    this.beaconGroup.add(this.innerRing, this.outerRing);
    this.beaconGroup.position.y = 0.03;
    this.beaconGroup.visible = false;

    const whistleGeo = new T.RingGeometry(0.25, 0.36, 36);
    const whistleMat = new T.MeshBasicMaterial({
      color: 0xfff099,
      side: T.DoubleSide,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.whistleRing = new T.Mesh(whistleGeo, whistleMat);
    this.whistleRing.rotation.x = -Math.PI / 2;
    this.whistleRing.position.y = 0.08;
    this.whistleRing.visible = false;

    this.group.add(this.beaconGroup, this.whistleRing);
    this.group.visible = false;
    scene.add(this.group);

    this.bindControls();
  }

  get isActive(): boolean {
    return this.active;
  }

  private bindControls(): void {
    const by = (id: string) => document.getElementById(id);
    by('arenaWander')?.addEventListener('click', () => {
      const next = !this.runtime.state.aiWander;
      this.runtime.setWander(next);
      by('arenaWander')?.setAttribute('aria-pressed', String(next));
      this.note(next ? '已开启自由巡游' : '已关闭自由巡游');
    });
    by('arenaWhistle')?.addEventListener('click', () => {
      this.runtime.triggerWhistle();
      this.note('吹响口哨，小兽回应了你');
    });
    by('arenaRoar')?.addEventListener('click', () => this.runtime.triggerAction('roar', 1.8));
    by('arenaDance')?.addEventListener('click', () => this.runtime.triggerAction('dance', 3.0));
    by('arenaExit')?.addEventListener('click', () => {
      this.leave();
      this.onExit();
    });

    window.addEventListener('keydown', (e) => {
      if (!this.active) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      const k = e.key.toLowerCase();
      if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift'].includes(k)) {
        this.pressed.add(k);
        this.syncKeys();
      }
    });
    window.addEventListener('keyup', (e) => {
      if (!this.active) return;
      const k = e.key.toLowerCase();
      if (this.pressed.delete(k)) this.syncKeys();
    });
  }

  private syncKeys(): void {
    const fwd =
      (this.pressed.has('w') || this.pressed.has('arrowup') ? 1 : 0) -
      (this.pressed.has('s') || this.pressed.has('arrowdown') ? 1 : 0);
    const right =
      (this.pressed.has('d') || this.pressed.has('arrowright') ? 1 : 0) -
      (this.pressed.has('a') || this.pressed.has('arrowleft') ? 1 : 0);
    this.runtime.setManualInput(fwd, right, this.pressed.has('shift'));
  }

  enter(): void {
    this.active = true;
    this.runtime.reset();
    this.pressed.clear();
    this.group.visible = true;
    const bar = document.getElementById('arenaBar');
    if (bar) bar.hidden = false;
    const wb = document.getElementById('arenaWander');
    if (wb) wb.setAttribute('aria-pressed', 'false');
    this.note('进入试演场：点击地面行走，WASD + Shift 冲刺漫游');
  }

  leave(): void {
    if (!this.active) return;
    this.active = false;
    this.runtime.reset();
    this.pressed.clear();
    this.group.visible = false;
    this.beaconGroup.visible = false;
    this.whistleRing.visible = false;
    const bar = document.getElementById('arenaBar');
    if (bar) bar.hidden = true;
  }

  onPointerDown(e: PointerEvent): void {
    if (!this.active || e.button !== 0) return;
    this.pointerId = e.pointerId;
    this.downX = e.clientX;
    this.downY = e.clientY;
  }

  /** Detect short ground clicks (< 6px drag) and issue click-to-walk targets. */
  onPointerUp(e: PointerEvent): boolean {
    if (!this.active || e.pointerId !== this.pointerId) return false;
    this.pointerId = -1;
    if (Math.hypot(e.clientX - this.downX, e.clientY - this.downY) > 6) return false;

    const rect = this.canvas.getBoundingClientRect();
    const ndc = new T.Vector2(
      (2 * (e.clientX - rect.left)) / rect.width - 1,
      1 - (2 * (e.clientY - rect.top)) / rect.height,
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = new T.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.groundPlane, hit)) return false;
    this.runtime.setWalkTarget(hit.x, hit.z);
    return true;
  }

  step(
    dt: number,
    cameraYaw: number,
  ): { x: number; z: number; heading: number; speed: number; mode: Mode } {
    this.pulseTime += dt;
    const res = this.runtime.step(dt, cameraYaw);

    this.beaconGroup.visible = res.hasTarget;
    if (res.hasTarget) {
      this.beaconGroup.position.set(res.targetX, 0.035, res.targetZ);
      const s = 1 + 0.24 * Math.sin(this.pulseTime * 6.5);
      this.outerRing.scale.setScalar(s);
      (this.outerRing.material as T.MeshBasicMaterial).opacity = 0.45 + 0.35 * Math.cos(this.pulseTime * 6.5);
    }

    this.whistleRing.visible = res.whistlePulse > 0.01;
    if (res.whistlePulse > 0.01) {
      const expand = 1 + (1 - res.whistlePulse) * 8.5;
      this.whistleRing.position.set(this.runtime.state.whistleX, 0.14, this.runtime.state.whistleZ);
      this.whistleRing.scale.setScalar(expand);
      (this.whistleRing.material as T.MeshBasicMaterial).opacity = res.whistlePulse * 0.85;
    }

    return res;
  }

  dispose(): void {
    this.leave();
    this.runtime.dispose();
    this.group.removeFromParent();
    this.innerRing.geometry.dispose();
    (this.innerRing.material as T.Material).dispose();
    this.outerRing.geometry.dispose();
    (this.outerRing.material as T.Material).dispose();
    this.whistleRing.geometry.dispose();
    (this.whistleRing.material as T.Material).dispose();
  }
}
