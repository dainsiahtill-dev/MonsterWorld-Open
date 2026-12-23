import * as T from 'three';
import { frameBounds, type Specimen } from './specimens';
import { filters } from './surface';
import type { Layer, Layout } from './analysis';
import { clamp, tau } from './analysis';

export class Exhibit {
  readonly group = new T.Group();
  readonly view: ReturnType<typeof filters>;
  readonly bounds: ReturnType<typeof frameBounds>;
  readonly projection: T.Vector3[];
  constructor(
    readonly s: Specimen,
    readonly name: string,
  ) {
    this.group.add(s.group);
    this.bounds = frameBounds(s);
    this.view = filters(s);
    this.projection = s.joints.map(() => new T.Vector3());
  }
  dispose() {
    this.group.removeFromParent();
    this.view.dispose();
    this.s.dispose();
  }
}
export class Studio {
  readonly renderer: T.WebGLRenderer;
  readonly camera = new T.PerspectiveCamera(32, 1, 0.035, 150);
  readonly scene = new T.Scene();
  readonly ground = new T.Group();
  private readonly ray = new T.Raycaster();
  private active?: Exhibit;
  private ctx: CanvasRenderingContext2D;
  private readonly under: CanvasRenderingContext2D;
  private scale = 1;
  private box?: Layout;
  private shadow = new T.Group();
  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly back: HTMLCanvasElement,
    readonly top: HTMLCanvasElement,
  ) {
    this.ctx = top.getContext('2d')!;
    this.under = back.getContext('2d')!;
    this.renderer = new T.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    const r = this.renderer;
    r.setClearColor(0, 0);
    r.toneMapping = T.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.08;
    r.outputColorSpace = T.SRGBColorSpace;
    r.shadowMap.enabled = true;
    r.shadowMap.type = T.PCFShadowMap;
    this.scene.add(this.ground, this.shadow, new T.HemisphereLight('#e3f7ff', '#9b766c', 1.66));
    const sun = new T.DirectionalLight('#ffebc5', 2.12);
    sun.position.set(4, 6.5, 3);
    sun.castShadow = true;
    Object.assign(sun.shadow.camera, {
      left: -4.9,
      right: 4.9,
      top: 4.9,
      bottom: -4.9,
      near: 0.2,
      far: 19,
    });
    sun.shadow.mapSize.set(1536, 1536);
    sun.shadow.bias = -0.00018;
    sun.shadow.normalBias = 0.018;
    const rim = new T.DirectionalLight('#78eaff', 2.32);
    rim.position.set(-4, 3, -2);
    const kick = new T.DirectionalLight('#ffcf9a', 1.06);
    kick.position.set(-2, 1, 4);
    this.scene.add(sun, rim, kick);
    const floor = new T.Mesh(
      new T.PlaneGeometry(26, 26),
      new T.ShadowMaterial({ transparent: true, opacity: 0.46, depthWrite: false }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    floor.position.y = -0.006;
    this.ground.add(floor);
    const grid = new T.Mesh(
      new T.PlaneGeometry(19, 19),
      new T.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        vertexShader: `varying vec2 p;
 void main(){p=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
        fragmentShader: `varying vec2 p;
 void main(){
 vec2 uv=p*2.5;
 vec2 a=abs(fract(uv-.5)-.5)/max(fwidth(uv),vec2(.0001));
 float grid=1.-min(1.,min(a.x,a.y));
 float r=length(p),f=max(.0001,fwidth(r));
 float rim=1.-smoothstep(.2,1.22,abs(r-2.49)/f);
 float arc=1.-smoothstep(.1,1.,abs(r-2.56)/f);
 float ticks=smoothstep(.94,.999,cos(120.*atan(p.y,p.x)));
 float mask=1.-smoothstep(1.,4.4,r);
 gl_FragColor=vec4(.34,.85,.76,(grid*.155*mask+rim*.33+arc*ticks*.5)*smoothstep(0.,.55,r));
 }`,
      }),
    );
    grid.rotation.x = -Math.PI / 2;
    this.ground.add(grid);
  }
  mount(a: Exhibit) {
    if (a === this.active) return;
    this.active?.group.removeFromParent();
    this.active = a;
    this.scene.add(a.group);
    while (this.shadow.children.length < a.s.feet.length + 1) {
      const obj = new T.Mesh(
        new T.PlaneGeometry(2, 2),
        new T.ShaderMaterial({
          transparent: true,
          depthWrite: false,
          vertexShader: `varying vec2 v;void main(){v=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
          fragmentShader: `varying vec2 v;uniform float strength;void main(){gl_FragColor=vec4(.002,.014,.014,strength*max(0.,exp(-4.*dot(v,v))-.02));}`,
          uniforms: { strength: { value: 0.5 } },
        }),
      );
      obj.rotation.x = -Math.PI / 2;
      obj.renderOrder = -1;
      this.shadow.add(obj);
    }
    const s = a.s;
    this.shadow.children.forEach((obj, i) => {
      obj.visible = i <= s.feet.length;
    });
  }
  size(b: Layout, scale: number) {
    const redraw =
      !this.box ||
      this.box.cx !== b.cx ||
      this.box.w !== b.w ||
      this.box.h !== b.h ||
      this.box.vh !== b.vh ||
      scale !== this.scale;
    this.box = b;
    if (!redraw) return;
    this.scale = scale;
    this.renderer.setPixelRatio(scale);
    this.renderer.setSize(b.w, b.h, false);
    for (const c of [this.ctx, this.under]) {
      c.canvas.width = Math.round(b.w * scale);
      c.canvas.height = Math.round(b.h * scale);
      c.setTransform(scale, 0, 0, scale, 0, 0);
    }
    this.paintBackdrop(b);
  }
  private paintBackdrop(b: Layout) {
    const { w, h, vh, vw, cx, cy, tall, u } = b,
      c = this.under;
    c.fillStyle = '#07181e';
    c.fillRect(0, 0, w, h);
    const glow = c.createRadialGradient(cx, cy, 0, cx, cy, Math.max(vw * 0.71, vh * 0.66));
    glow.addColorStop(0, '#205451');
    glow.addColorStop(0.48, '#123438');
    glow.addColorStop(1, '#07181e');
    c.fillStyle = glow;
    c.fillRect(0, 0, w, h);
    const step = 26 * u;
    c.fillStyle = '#c9ffed12';
    for (let i = step * 0.5; i < w; i += step)
      for (let j = step * 0.5; j < h; j += step) c.fillRect(i, j, 1.15 * u, 1.15 * u);
    // The grid is quiet under the moving subject, darker behind the readout.
    let seed = 1331;
    for (let i = 0; i < 950; i++) {
      const r = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
      const x = r() * vw,
        y = r() * vh,
        z = 0.15 + Math.pow(r(), 6);
      c.fillStyle = 'rgba(238,252,206,' + (0.02 + 0.17 * z) + ')';
      c.beginPath();
      c.arc(x, y, z * u, 0, tau);
      c.fill();
    }
    if (b.aside) {
      const fog = tall
        ? c.createLinearGradient(0, vh - 28 * u, 0, vh + 20 * u)
        : c.createLinearGradient(vw - 52 * u, 0, vw + 80 * u, 0);
      fog.addColorStop(0, '#07191f00');
      fog.addColorStop(1, '#07191feb');
      c.fillStyle = fog;
      c.fillRect(0, 0, w, h);
    }
  }
  pick(x: number, y: number) {
    const b = this.box,
      a = this.active;
    if (!b || !a) return false;
    this.ray.setFromCamera(new T.Vector2((x * 2) / b.w - 1, 1 - (2 * y) / b.h), this.camera);
    return a.view.probe.pick(this.ray.ray);
  }
  project(p: T.Vector3) {
    const b = this.box!;
    p.project(this.camera);
    p.x = (p.x + 1) * 0.5 * b.w;
    p.y = (1 - p.y) * 0.5 * b.h;
    return p;
  }
  draw(
    layer: Layer,
    yaw: number,
    pitch: number,
    zoom: number,
    cut: number,
    hair: boolean,
    detail = 0,
  ): CanvasRenderingContext2D {
    const a = this.active!,
      b = this.box!,
      s = a.s;
    const { w, h, cx, cy, vw, vh } = b;
    const { probe } = a.view;
    a.view.show(layer, cut, hair);
    if (layer === 'focus' || layer === 'weights') probe.update();
    const { size, span } = a.bounds;
    const target = a.bounds.center.clone();
    if (detail) {
      target.y -= size.y * 0.32 * detail;
      target.z += size.z * (layer === 'ik' ? 0.15 : 0.035) * detail;
    }
    const f = (0.5 * h) / Math.tan((this.camera.fov * Math.PI) / 360);
    const sin = Math.sin(yaw),
      cos = Math.cos(yaw);
    const breadth = Math.hypot(size.z * sin, size.x * cos);
    const depth = Math.hypot(size.x * sin, size.z * cos);
    const height = size.y * Math.cos(pitch) + depth * Math.sin(pitch) * 0.65;
    const distance =
      zoom *
      (1 - detail * (b.tall ? 0.44 : 0.5)) *
      (Math.max(
        (f * Math.max(breadth, 0.62 * span)) / (0.84 * vw),
        (f * Math.max(0.61 * span, height)) / (0.78 * vh),
      ) +
        0.29 * depth);
    if (layer === 'focus' && probe.face >= 0) target.copy(probe.position);
    this.camera.setViewOffset(w, h, w * 0.5 - cx, h * 0.5 - cy, w, h);
    this.camera.position
      .copy(target)
      .addScaledVector(
        new T.Vector3(sin * Math.cos(pitch), Math.sin(pitch), cos * Math.cos(pitch)),
        Math.max(0.62, distance * (layer === 'focus' ? 0.58 : 1)),
      );
    this.camera.lookAt(target);
    this.camera.updateMatrixWorld(true);
    this.shadow.children.forEach((o, i) => {
      if (!o.visible) return;
      const leg = s.feet[i - 1],
        point = leg ? s.joints[leg.end] : target;
      o.position.set(point.x, 0.002, point.z);
      o.scale.set(i ? 0.28 : Math.max(0.68, size.x * 0.7), i ? 0.4 : Math.max(0.93, size.z * 0.7), 1);
      (o as T.Mesh<T.PlaneGeometry, T.ShaderMaterial>).material.uniforms.strength.value = i
        ? 0.73 * clamp(1.4 - point.y * 2.8)
        : 0.81;
    });
    this.shadow.visible = layer !== 'field';
    s.joints.forEach((v, i) => this.project(a.projection[i].copy(v)));
    if (probe.face < 0 && ['weights', 'focus', 'mesh'].includes(layer)) {
      // Try the centre and then real projected bone locations for concave and leggy silhouettes.
      const candidates = [{ x: cx, y: cy }, ...a.projection.slice(0, 9)];
      for (const p of candidates) if (this.pick(p.x, p.y)) break;
      if (probe.face >= 0) {
        probe.update();
        a.view.show(layer, cut, hair);
        if (layer === 'focus') return this.draw(layer, yaw, pitch, zoom, cut, hair);
      }
    }
    this.renderer.render(this.scene, this.camera);
    this.ctx.clearRect(0, 0, w, h);
    return this.ctx;
  }
  capture() {
    const c = document.createElement('canvas');
    c.width = this.canvas.width;
    c.height = this.canvas.height;
    const ctx = c.getContext('2d')!;
    for (const layer of [this.back, this.canvas, this.top]) ctx.drawImage(layer, 0, 0, c.width, c.height);
    return c;
  }
}
