import * as T from 'three';
import {
  applyEnvironmentPreset,
  applyGraphicsQuality,
  computeComplexityBudget,
  ENVIRONMENT_PRESETS,
  type DisplayMeshMode,
  type EnvironmentPresetId,
  type GraphicsQualityTier,
} from '../../../packages/creature-runtime/src/engine-runtime';

export interface EngineSettingsHost {
  scene: T.Scene;
  renderer: T.WebGLRenderer;
  canvas: HTMLCanvasElement;
  onMeshMode?: (mode: DisplayMeshMode) => void;
  getTelemetry: () => {
    boneCount: number;
    vertexCount: number;
    triangleCount: number;
    freeMountCount: number;
    editCount: number;
    rebuildMs: number;
  };
  note: (msg: string) => void;
}

export const engineOverlayHtml = `
<div id="enginePopover" hidden>
 <div class="engHead"><strong>引擎设置</strong><button id="engClose" aria-label="关闭引擎设置">×</button></div>
 <label for="engEnv">环境光照</label>
 <select id="engEnv">${Object.values(ENVIRONMENT_PRESETS)
   .map((p) => `<option value="${p.id}">${p.label}</option>`)
   .join('')}</select>
 <label for="engQuality">画质档位</label>
 <select id="engQuality"><option value="high">高画质 (2× DPR + 阴影)</option><option value="medium">均衡 (1.25× DPR)</option><option value="low">流畅省电 (关闭阴影)</option></select>
 <label for="engMeshMode">网格平滑 / QEM LOD</label>
 <select id="engMeshMode"><option value="native">原网格 (Native)</option><option value="taubin">Taubin 体积保真平滑</option><option value="lod1">QEM 简化 LOD1 (55%)</option><option value="lod2">QEM 简化 LOD2 (32%)</option></select>
 <div class="engRow">
  <button id="engTurntable" aria-pressed="false">自动转盘</button>
  <button id="engZen" aria-pressed="false" title="快捷键 H">纯净视角 (H)</button>
  <button id="engProfiler" aria-pressed="false" title="快捷键 F3">性能监控 (F3)</button>
 </div>
</div>
<div id="profilerHud" hidden>
 <div class="profTitle">ENGINE PROFILER · F3</div>
 <pre id="profilerText">FPS: --</pre>
</div>`;

/**
 * Shared Engine Settings popover, Complexity HUD badge, Zen HUD (H),
 * Turntable rotation, and F3 live Performance Profiler for Atlas and DIY modes.
 */
export class EngineSettingsController {
  turntable = false;
  zenHud = false;
  profilerVisible = false;
  meshMode: DisplayMeshMode = 'native';
  quality: GraphicsQualityTier = 'high';
  envPreset: EnvironmentPresetId = 'valley_day';

  private fpsSmoothed = 60;
  private frameMsSmoothed = 16.6;
  private lastHudUpdate = 0;

  constructor(private readonly host: EngineSettingsHost) {
    const app = document.getElementById('app');
    if (app && !document.getElementById('enginePopover')) {
      app.insertAdjacentHTML('beforeend', engineOverlayHtml);
    }

    const actions = document.querySelector('header .actions');
    if (actions && !document.getElementById('engineSettingsBtn')) {
      const btn = document.createElement('button');
      btn.id = 'engineSettingsBtn';
      btn.textContent = '引擎';
      btn.title = '引擎设置 (画质 · 光照 · LOD · F3 监控 · H 纯净视角)';
      btn.setAttribute('aria-pressed', 'false');
      actions.prepend(btn);
    }

    const worldInfo = document.getElementById('world-info');
    if (worldInfo && !document.getElementById('complexityHud')) {
      const badge = document.createElement('span');
      badge.id = 'complexityHud';
      badge.title = '骨骼与拓扑复杂度预算';
      worldInfo.append(badge);
    }

    this.bind();
  }

  private by<E extends HTMLElement = HTMLElement>(id: string): E | null {
    return document.getElementById(id) as E | null;
  }

  private bind(): void {
    const pop = this.by('enginePopover');
    const toggleBtn = this.by('engineSettingsBtn');
    const setPop = (open: boolean) => {
      if (pop) pop.hidden = !open;
      toggleBtn?.setAttribute('aria-pressed', String(open));
    };
    toggleBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      setPop(!!pop?.hidden);
    });
    this.by('engClose')?.addEventListener('click', (e) => {
      e.stopPropagation();
      setPop(false);
    });
    document.addEventListener('pointerdown', (e) => {
      if (!pop || pop.hidden) return;
      const target = e.target as Node | null;
      if (target && (pop.contains(target) || toggleBtn?.contains(target))) return;
      setPop(false);
    });

    this.by<HTMLSelectElement>('engEnv')?.addEventListener('change', (e) => {
      this.envPreset = (e.target as HTMLSelectElement).value as EnvironmentPresetId;
      applyEnvironmentPreset(this.host.scene, this.host.renderer, this.envPreset);
      this.host.note('已切换环境：' + ENVIRONMENT_PRESETS[this.envPreset].label);
    });

    this.by<HTMLSelectElement>('engQuality')?.addEventListener('change', (e) => {
      this.quality = (e.target as HTMLSelectElement).value as GraphicsQualityTier;
      applyGraphicsQuality(this.host.renderer, this.host.canvas, this.quality);
      this.host.note(
        this.quality === 'high' ? '已切换高画质' : this.quality === 'medium' ? '已切换均衡画质' : '已切换流畅省电画质',
      );
    });

    this.by<HTMLSelectElement>('engMeshMode')?.addEventListener('change', (e) => {
      this.meshMode = (e.target as HTMLSelectElement).value as DisplayMeshMode;
      this.host.onMeshMode?.(this.meshMode);
      const labels: Record<DisplayMeshMode, string> = {
        native: '原网格',
        taubin: 'Taubin 平滑',
        lod1: 'QEM LOD1',
        lod2: 'QEM LOD2',
      };
      this.host.note('网格模式：' + labels[this.meshMode]);
    });

    this.by('engTurntable')?.addEventListener('click', () => {
      this.turntable = !this.turntable;
      this.by('engTurntable')?.setAttribute('aria-pressed', String(this.turntable));
      this.host.note(this.turntable ? '已开启自动转盘展示' : '已停止自动转盘');
    });

    this.by('engZen')?.addEventListener('click', () => this.toggleZen());
    this.by('engProfiler')?.addEventListener('click', () => this.toggleProfiler());

    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === 'Escape' && pop && !pop.hidden) {
        setPop(false);
        return;
      }
      if (e.key === 'F3') {
        e.preventDefault();
        this.toggleProfiler();
      } else if ((e.key === 'h' || e.key === 'H') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        this.toggleZen();
      }
    });
  }

  toggleZen(): void {
    this.zenHud = !this.zenHud;
    if (this.zenHud) document.documentElement.dataset.zenHud = 'true';
    else delete document.documentElement.dataset.zenHud;
    this.by('engZen')?.setAttribute('aria-pressed', String(this.zenHud));
    const pop = this.by('enginePopover');
    if (this.zenHud && pop) pop.hidden = true;
    this.host.note(this.zenHud ? '纯净视角已开启（按 H 恢复界面）' : '已恢复编辑界面');
  }

  toggleProfiler(): void {
    this.profilerVisible = !this.profilerVisible;
    const hud = this.by('profilerHud');
    if (hud) hud.hidden = !this.profilerVisible;
    this.by('engProfiler')?.setAttribute('aria-pressed', String(this.profilerVisible));
  }

  /** Call once per rendered frame with frame delta in seconds. */
  tick(dtSec: number): void {
    const safeDt = Math.max(0.001, Math.min(0.25, dtSec));
    const instFps = 1 / safeDt;
    this.fpsSmoothed += (instFps - this.fpsSmoothed) * 0.12;
    this.frameMsSmoothed += (safeDt * 1000 - this.frameMsSmoothed) * 0.12;

    const now = performance.now();
    if (now - this.lastHudUpdate < 220) return;
    this.lastHudUpdate = now;

    const t = this.host.getTelemetry();
    const budget = computeComplexityBudget(t);
    const badge = this.by('complexityHud');
    if (badge) {
      badge.textContent = `· ${budget.summary}`;
      badge.dataset.tier = budget.tier;
    }

    if (this.profilerVisible) {
      const info = this.host.renderer.info;
      const text = this.by('profilerText');
      if (text) {
        text.textContent = [
          `FPS     : ${this.fpsSmoothed.toFixed(1)} (${this.frameMsSmoothed.toFixed(1)} ms)`,
          `DrawCall: ${info.render.calls}  |  Tris: ${info.render.triangles.toLocaleString()}`,
          `Actor   : ${t.vertexCount.toLocaleString()} verts / ${t.triangleCount.toLocaleString()} tris`,
          `Bones   : ${t.boneCount}/128  |  FreeParts: ${t.freeMountCount}`,
          `Rebuild : ${t.rebuildMs.toFixed(1)} ms  |  Mesh: ${this.meshMode}`,
          `GPU Mem : ${info.memory.geometries} geos / ${info.memory.textures} tex`,
        ].join('\n');
      }
    }
  }
}
