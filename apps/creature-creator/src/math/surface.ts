import * as T from 'three';
import { FlatBVH } from '../../../../packages/engine-math/src/FlatBVH';
import { posed } from '../../../../packages/creature-runtime/src/skin';
import type { Specimen } from './specimens';
import type { Layer } from './analysis';

// Three adjacent rings around the sampled triangle. The inset reads the
// live DQS vertices and the model's own topology, including irregular edges.
function neighborhood(g: T.BufferGeometry, hit: number[]) {
  const ids = new Map(hit.map((n, i) => [n, i])),
    ix = g.index!.array;
  const triangles: number[] = [];
  const seen = new Set<number>();
  for (let n = 0; n < 3; n++) {
    const size = ids.size;
    for (let i = 0; i < ix.length; i += 3) {
      if (seen.has(i)) continue;
      const a = ix[i],
        b = ix[i + 1],
        d = ix[i + 2];
      if (
        (ids.get(a) ?? Infinity) >= size &&
        (ids.get(b) ?? Infinity) >= size &&
        (ids.get(d) ?? Infinity) >= size
      )
        continue;
      seen.add(i);
      for (const v of [a, b, d]) {
        if (!ids.has(v)) ids.set(v, ids.size);
        triangles.push(ids.get(v)!);
      }
    }
  }
  const sub = new T.BufferGeometry();
  for (const k of ['position', 'normal', 'mwJoint', 'mwWeight']) {
    const src = g.attributes[k];
    const values = Array.from(ids.keys()).flatMap((i) =>
      Array.from(src.array.slice(i * src.itemSize, (i + 1) * src.itemSize)),
    );
    sub.setAttribute(k, new T.Float32BufferAttribute(values, src.itemSize));
  }
  const pts = new Float32Array(ids.size * 3);
  const vectors = Array.from(ids, () => new T.Vector3());
  return {
    triangles,
    sample(s: Specimen) {
      posed(sub, s.skin.data, pts);
      vectors.forEach((p, i) => p.fromArray(pts, i * 3));
      const u = vectors[1].clone().sub(vectors[0]).normalize();
      const v = T.Triangle.getNormal(vectors[0], vectors[1], vectors[2], new T.Vector3())
        .cross(u)
        .normalize();
      const out = vectors.map((p) => ({ x: p.dot(u), y: p.dot(v) }));
      const xs = out.map((p) => p.x),
        ys = out.map((p) => p.y);
      const dx = Math.max(...xs) - Math.min(...xs),
        dy = Math.max(...ys) - Math.min(...ys);
      const scale = Math.min(218 / Math.max(0.0001, dx), 183 / Math.max(0.0001, dy));
      for (const p of out) {
        p.x = (p.x - Math.min(...xs) - dx * 0.5) * scale;
        p.y = (p.y - Math.min(...ys) - dy * 0.5) * scale;
      }
      return out;
    },
  };
}
export class Probe {
  patch?: ReturnType<typeof neighborhood>;
  face = -1;
  corners = [new T.Vector3(), new T.Vector3(), new T.Vector3()];
  position = new T.Vector3();
  bary = [0, 0, 0];
  weights: { id: number; w: number }[] = [];
  active = 0;
  private small = new T.BufferGeometry();
  private out = new Float32Array(9);
  constructor(readonly s: Specimen) {}
  pick(ray: T.Ray) {
    const { mesh, skin } = this.s,
      g = mesh.geometry;
    const xyz = posed(g, skin.data, new Float32Array(3 * g.attributes.position.count));
    const tree = FlatBVH.build(xyz, new Uint32Array(g.index!.array));
    const hit = tree.intersectRay(ray.clone().applyMatrix4(mesh.matrixWorld.clone().invert()));
    if (!hit) return false;
    this.face = hit.triangleIndex;
    this.bary = [1 - hit.u - hit.v, hit.u, hit.v];
    const index = Array.from(tree.indices.slice(this.face * 3, this.face * 3 + 3));
    this.patch = neighborhood(g, index);
    for (const attr of ['position', 'normal', 'mwJoint', 'mwWeight']) {
      const src = g.attributes[attr];
      const values = index.flatMap((i) =>
        Array.from(src.array.slice(i * src.itemSize, (i + 1) * src.itemSize)),
      );
      this.small.setAttribute(attr, new T.Float32BufferAttribute(values, src.itemSize));
    }
    const map = new Map<number, number>();
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 4; j++) {
        const k = 4 * index[i] + j,
          b = g.attributes.mwJoint.array[k];
        const w = g.attributes.mwWeight.array[k] * this.bary[i];
        if (w > 1e-7) map.set(b, w + (map.get(b) ?? 0));
      }
    this.weights = [...map].map(([id, w]) => ({ id, w })).sort((a, b) => b.w - a.w);
    this.active = this.weights[0]?.id ?? 0;
    this.update();
    return true;
  }
  update() {
    if (this.face < 0) return;
    posed(this.small, this.s.skin.data, this.out);
    this.position.setScalar(0);
    this.corners.forEach((p, i) =>
      this.position.addScaledVector(
        p.fromArray(this.out, 3 * i).applyMatrix4(this.s.mesh.matrixWorld),
        this.bary[i],
      ),
    );
  }
  dispose() {
    this.small.dispose();
  }
}

// A section of the exact same scalar field passed to the WASM mesher.
// Draw contours in bind space, then rotate the slice and the mesh together.
export function section(s: Specimen) {
  if (!s.field) return;
  const { boundsMin: lo, boundsMax: hi, surface } = s.field;
  const width = hi[2] - lo[2],
    height = hi[1] - lo[1];
  const canvas = document.createElement('canvas');
  const w = (canvas.width = 344),
    h = (canvas.height = Math.round((w * height) / width));
  const ctx = canvas.getContext('2d')!;
  const pixels = ctx.createImageData(w, h);
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  const mat = new T.MeshBasicMaterial({
    map: tex,
    side: T.DoubleSide,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });
  const plane = new T.Mesh(new T.PlaneGeometry(width, height), mat);
  plane.rotation.y = Math.PI / 2;
  plane.position.set(0, (hi[1] + lo[1]) / 2, (hi[2] + lo[2]) / 2);
  const body = new T.MeshStandardMaterial({ color: 0x609c98, roughness: 0.6, side: T.DoubleSide });
  const x = { value: 0 };
  body.onBeforeCompile = (sh) => {
    sh.uniforms.mwCut = x;
    sh.vertexShader =
      'varying float mwX;\n' +
      sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nmwX=position.x;');
    sh.fragmentShader =
      'uniform float mwCut;varying float mwX;\n' +
      sh.fragmentShader.replace(
        '#include <color_fragment>',
        '#include <color_fragment>\n if(mwX>mwCut) discard; if(mwX>mwCut-.012) diffuseColor.rgb=vec3(.9,1.,.6);',
      );
  };
  const iso = new T.Mesh(s.mesh.geometry, body);
  const root = new T.Group();
  // The sample has no body orientation applied when sectioning.
  root.add(iso, plane);
  root.position.y = s.mesh.parent!.position.y;
  let slice = NaN,
    area = 0;
  function update(v: number) {
    if (v === slice) return;
    x.value = slice = plane.position.x = v;
    let inside = 0;
    const px = width / w;
    for (let j = 0, p = 0; j < h; j++) {
      const y = hi[1] - ((j + 0.5) * height) / h;
      for (let i = 0; i < w; i++) {
        const d = surface(v, y, hi[2] - (i + 0.5) * px);
        const a = Math.abs(d),
          line = 1 - T.MathUtils.smoothstep(a, px * 0.36, px * 1.6);
        const edge =
          (1 - T.MathUtils.smoothstep(Math.abs(a / 0.095 - Math.round(a / 0.095)), 0.01, 0.12)) *
          Math.max(0, 1 - a / 0.58);
        const u = d <= 0;
        if (u) inside++;
        const t = 0.5 + 0.5 * Math.cos(a * 15);
        const val = pixels.data;
        val[p++] = u ? 15 + 20 * t + 115 * edge + 228 * line : 45 + 178 * line;
        val[p++] = u ? 104 + 50 * t + 95 * edge + 120 * line : 210 + 40 * line;
        val[p++] = u ? 115 + 38 * t + 50 * edge + 35 * line : 192;
        val[p++] = u ? 253 : Math.max(edge * 172, line * 255);
      }
    }
    area = (inside * px * height) / h;
    ctx.putImageData(pixels, 0, 0);
    tex.needsUpdate = true;
  }
  return {
    root,
    canvas,
    update,
    get area() {
      return area;
    },
    get x() {
      return slice;
    },
    dispose() {
      root.removeFromParent();
      tex.dispose();
      plane.geometry.dispose();
      body.dispose();
      mat.dispose();
    },
  };
}

export function filters(s: Specimen) {
  const base = s.mesh,
    geom = base.geometry,
    material = base.material;
  const fur = s.fur?.mesh;
  const heat = new T.MeshStandardMaterial({ side: T.DoubleSide, roughness: 0.74 });
  const joint = { value: 0 };
  heat.onBeforeCompile = (sh) => {
    sh.uniforms.mwSelected = joint;
    sh.vertexShader =
      'varying float mwInfluence;uniform float mwSelected;\n' +
      sh.vertexShader.replace(
        '#include <project_vertex>',
        `
 vec4 member=1.-step(vec4(.45),abs(mwJoint-vec4(mwSelected)));
 mwInfluence=dot(member,mwWeight);
 #include <project_vertex>`,
      );
    sh.fragmentShader =
      'varying float mwInfluence;\n' +
      sh.fragmentShader.replace(
        '#include <color_fragment>',
        `
 #include <color_fragment>
 float w=mwInfluence;
 vec3 ink=mix(vec3(.017,.055,.083),vec3(.03,.82,.71),smoothstep(0.,.42,w));
 ink=mix(ink,vec3(1.,.94,.37),smoothstep(.38,.78,w));
 ink=mix(ink,vec3(1.,.20,.048),smoothstep(.74,1.,w));
 diffuseColor.rgb=ink;
 totalEmissiveRadiance+=ink*.24;`,
      );
  };
  const clay = new T.MeshStandardMaterial({ color: 0x246265, roughness: 0.77, side: T.DoubleSide });
  const wireMat = new T.MeshBasicMaterial({
    color: 0x90ffe0,
    wireframe: true,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
    toneMapped: false,
  });
  for (const m of [heat, clay, wireMat]) s.skin.bind(m);
  const wire = new T.Mesh(geom, wireMat);
  clay.polygonOffset = true;
  clay.polygonOffsetFactor = 1;
  clay.polygonOffsetUnits = 1;
  wire.frustumCulled = false;
  wire.visible = false;
  base.add(wire);
  const probe = new Probe(s);
  const slice = section(s);
  if (slice) {
    slice.root.visible = false;
    s.group.add(slice.root);
  }
  // The parametric sample has additional face and ear meshes outside its core.
  const trimmings = s.field
    ? s.group.children.filter((m) => m !== slice?.root).map((m) => [m, m.visible] as const)
    : [];
  const originalFur = fur?.visible;
  function show(mode: Layer, offset: number, groom: boolean) {
    const cut = !!slice && mode === 'field';
    for (const [o, flag] of trimmings) o.visible = flag && !cut;
    if (slice) {
      slice.root.visible = cut;
      if (cut) slice.update(offset);
    }
    base.material = mode === 'weights' ? heat : mode === 'mesh' ? clay : material;
    joint.value = probe.active;
    wire.visible = mode === 'mesh';
    if (fur) fur.visible = !!originalFur && groom && !['weights', 'field', 'mesh'].includes(mode);
  }
  return {
    probe,
    show,
    slice,
    dispose() {
      base.material = material;
      probe.dispose();
      slice?.dispose();
      wire.removeFromParent();
      for (const m of [heat, clay, wireMat]) m.dispose();
    },
  };
}
