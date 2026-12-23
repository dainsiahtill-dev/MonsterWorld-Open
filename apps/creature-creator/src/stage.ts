import * as T from 'three';
import { FlatBVH } from '../../../packages/engine-math/src/FlatBVH';
import { loadSculpts, group, V } from './shape';
import { type Design, basic, strideLength, duty, hipHeight } from './design';
import type { Action } from './motion';
import { createAnimal } from './creature';
import { portraitPass } from './portrait-pass';
import { meadow } from './meadow';
import { posed, snapshot } from '../../../packages/creature-runtime/src/skin';
export type Shot = {
  time: number;
  cycles: number;
  yaw: number;
  pitch: number;
  distance: number;
  target: number;
  motion: number;
  travel: number;
  rig: boolean;
  look?: number;
  pan?: number;
  focusX?: number;
  focusZ?: number;
  aim?: T.Vector3;
  action?: Action;
  actionTime?: number;
};
export async function gallery(canvas: HTMLCanvasElement) {
  const renderer = new T.WebGLRenderer({
    antialias: true,
    canvas,
    alpha: false,
    preserveDrawingBuffer: true,
    powerPreference: 'high-performance',
  });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.98;
  renderer.outputColorSpace = T.SRGBColorSpace;
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(34, 1, 0.06, 138);
  const model = group(scene),
    terrain = await meadow(scene);

  let portrait: ReturnType<typeof portraitPass> | undefined;
  const ray = new T.Raycaster();
  const resize = (w: number, h: number, r = 1) => {
    renderer.setPixelRatio(r);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  function draw(q: Shot, feet: T.Vector3[]) {
    const { time: t, yaw, pitch, distance: D } = q;
    const center = q.aim ?? V((q.focusX ?? 0) + (q.pan || 0), q.target, q.focusZ ?? 0);
    camera.position
      .copy(center)
      .add(
        V(Math.sin(yaw) * Math.cos(pitch) * D, Math.sin(pitch) * D, Math.cos(yaw) * Math.cos(pitch) * D),
      );
    camera.lookAt(center);
    terrain(t, q.travel, feet);
    if (q.aim) (portrait ??= portraitPass(renderer, scene, model))(camera);
    else renderer.render(scene, camera);
  }
  return { model, renderer, camera, canvas, resize, draw, ray, scene };
}
export async function buildStage(canvas: HTMLCanvasElement) {
  await loadSculpts();
  const world = await gallery(canvas);
  const { model, renderer, camera, resize, ray, scene } = world;
  let current = basic,
    animal = createAnimal(model, current);
  function draw(q: Shot) {
    const planted = animal.pose(q.time, q.cycles, q.motion, q.rig, q.look ?? 0, q.action, q.actionTime);
    world.draw(q, animal.feet);
    return planted;
  }
  function build(design: Design, draft = false) {
    animal.dispose();
    current = design;
    animal = createAnimal(model, design, draft);
  }
  function pick(clientX: number, clientY: number) {
    const rect = canvas.getBoundingClientRect();
    ray.setFromCamera(
      new T.Vector2(
        (2 * (clientX - rect.left)) / rect.width - 1,
        1 - (2 * (clientY - rect.top)) / rect.height,
      ),
      camera,
    );
    const mesh = animal.coat.mesh;
    const g = mesh.geometry;
    const actual = posed(g, animal.coat.skin.data, new Float32Array(g.attributes.position.count * 3));
    const skinHit = FlatBVH.build(actual, new Uint32Array(g.index!.array)).intersectRay(
      ray.ray.clone().applyMatrix4(mesh.matrixWorld.clone().invert()),
    );
    const hit = ray
      .intersectObjects(
        animal.body.children.filter((n) => n !== mesh),
        true,
      )
      .find((h) => {
        if (h.object.userData.skinned) return false;
        for (let p: T.Object3D | null = h.object; p; p = p.parent)
          if (!p.visible || p.userData.helper) return false;
        return true;
      });
    if (skinHit && (!hit || skinHit.distance * model.scale.x < hit.distance)) return 'torso';
    if (!hit) return '';
    for (let p: T.Object3D | null = hit.object; p; p = p.parent)
      if (p.userData.organ) return String(p.userData.organ);
    return 'torso';
  }
  function surfaceHit(clientX: number, clientY: number) {
    const rect = canvas.getBoundingClientRect();
    ray.setFromCamera(
      new T.Vector2(
        (2 * (clientX - rect.left)) / rect.width - 1,
        1 - (2 * (clientY - rect.top)) / rect.height,
      ),
      camera,
    );
    const mesh = animal.coat.mesh;
    const g = mesh.geometry;
    const actual = posed(g, animal.coat.skin.data, new Float32Array(g.attributes.position.count * 3));
    const bvh = FlatBVH.build(actual, new Uint32Array(g.index!.array));
    const localRay = ray.ray.clone().applyMatrix4(mesh.matrixWorld.clone().invert());
    const hit = bvh.intersectRay(localRay);
    if (!hit) return undefined;
    const i0 = bvh.indices[hit.triangleIndex * 3]!,
      i1 = bvh.indices[hit.triangleIndex * 3 + 1]!,
      i2 = bvh.indices[hit.triangleIndex * 3 + 2]!;
    const normal = T.Triangle.getNormal(
      V(actual[3 * i0]!, actual[3 * i0 + 1]!, actual[3 * i0 + 2]!),
      V(actual[3 * i1]!, actual[3 * i1 + 1]!, actual[3 * i1 + 2]!),
      V(actual[3 * i2]!, actual[3 * i2 + 1]!, actual[3 * i2 + 2]!),
      V(0, 1, 0),
    ).normalize();
    if (normal.dot(localRay.direction) > 0) normal.negate();
    return { point: hit.point.clone(), normal };
  }
  function brushPick(clientX: number, clientY: number) {
    const rect = canvas.getBoundingClientRect();
    ray.setFromCamera(
      new T.Vector2(
        (2 * (clientX - rect.left)) / rect.width - 1,
        1 - (2 * (clientY - rect.top)) / rect.height,
      ),
      camera,
    );
    const coat = animal.coat;
    const brush = coat.getBrush();
    return brush.pick(ray.ray.clone().applyMatrix4(coat.mesh.matrixWorld.clone().invert()));
  }
  function framing() {
    const wide = current.parts.includes('wings') || current.fitted?.some((k) => k[5] === 'W');
    const fin = current.parts.includes('pleated_sail');
    const tall =
      current.parts.includes('ears') ||
      current.parts.includes('horns') ||
      current.fitted?.some((k) => k[5] === 'K' || k[5] === 'S');
    const compact = canvas.clientWidth <= 760;
    const width =
      2.11 * current.length + 1.65 + (wide ? 1.12 : 0.58) * current.size + (current.legs > 4 ? 0.34 : 0);
    const height =
      hipHeight(current) +
      1.35 +
      (current.legs === 1 ? 0.42 : 0) +
      (tall || wide || fin ? 0.66 * current.size : 0.15) +
      Math.max(0, current.lift);
    return Math.max(8.18, (2.08 * width) / camera.aspect, (compact ? 2.61 : 2.18) * height + 0.88);
  }
  async function glb() {
    const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
    const version = model.clone();
    version.traverse((child) => {
      if (child instanceof T.Mesh && child.userData.skinned) {
        child.geometry = snapshot(child, animal.coat.skin.data);
        child.geometry.deleteAttribute('rank');
        child.material = new T.MeshStandardMaterial({ vertexColors: true, side: T.DoubleSide });
      }
    });
    for (const obj of [...version.children]) if (obj.userData.helper) version.remove(obj);
    const bytes = await new GLTFExporter().parseAsync(version, {
      binary: true,
      onlyVisible: true,
      trs: true,
    });
    if (!(bytes instanceof ArrayBuffer)) throw Error('GLB export failed');
    return new Blob([bytes], { type: 'model/gltf-binary' });
  }
  function markers() {
    return animal.feet.map((pos, i) => {
      const v = pos.clone().project(camera);
      return [v.x * 0.5 + 0.5, 0.5 - v.y * 0.5, pos.y, i];
    });
  }
  return {
    resize,
    draw,
    build,
    pick,
    surfaceHit,
    brushPick,
    framing,
    glb,
    canvas,
    renderer,
    camera,
    scene,
    markers,
    get animal() {
      return animal;
    },
    get design() {
      return current;
    },
    get feet() {
      return animal.feet;
    },
    get model() {
      return model;
    },
  };
}
