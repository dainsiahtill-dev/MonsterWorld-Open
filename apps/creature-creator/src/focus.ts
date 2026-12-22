import * as T from 'three';
import { FlatBVH } from '../../../packages/engine-math/src/FlatBVH';
import { posed } from '../../../packages/creature-runtime/src/skin';
import type { RosterModel } from '../../../packages/creature-runtime/src/model';

export function framing(canvas: HTMLCanvasElement, camera: T.PerspectiveCamera) {
  const button = document.getElementById('portrait')!;
  const aim = new T.Vector3();
  let close = false,
    host: RosterModel | undefined;
  let headSize = 0,
    landmark = 0;
  const jaw = new T.Vector3();
  let shift = 0;
  let focus: { mesh: T.BufferGeometry; g: T.BufferGeometry; uv: number[]; pts: Float32Array } | undefined;
  function set(active: boolean) {
    close = active;
    host = undefined;
    focus?.g.dispose();
    focus = undefined;
    button.setAttribute('aria-pressed', String(close));
    button.textContent = close ? '返回全身' : '头部特写';
  }
  function pick(actor: RosterModel, x: number, y: number) {
    const box = canvas.getBoundingClientRect(),
      r = new T.Raycaster(),
      mesh = actor.mesh.geometry;
    r.setFromCamera(
      new T.Vector2((2 * (x - box.left)) / box.width - 1, 1 - (2 * (y - box.top)) / box.height),
      camera,
    );
    const p = posed(mesh, actor.skin.data, new Float32Array(mesh.attributes.position.count * 3));
    const hit = FlatBVH.build(p, new Uint32Array(mesh.index!.array)).intersectRay(
      r.ray.applyMatrix4(actor.mesh.matrixWorld.clone().invert()),
    );
    if (!hit) return false;
    set(true);
    // Keep the exact hit triangle so the orbit centre follows a flapping
    // wing or a planted paw without doing a full mesh readback every frame.
    const g = new T.BufferGeometry();
    for (const k of ['position', 'normal', 'mwJoint', 'mwWeight']) {
      const src = mesh.attributes[k],
        v: number[] = [];
      for (let j = 0; j < 3; j++) {
        const i = mesh.index!.getX(hit.triangleIndex * 3 + j);
        for (let m = 0; m < src.itemSize; m++) v.push(src.array[i * src.itemSize + m]);
      }
      g.setAttribute(k, new T.Float32BufferAttribute(v, src.itemSize));
    }
    focus = { g, mesh, pts: new Float32Array(9), uv: [1 - hit.u - hit.v, hit.u, hit.v] };
    return true;
  }
  function target(a: RosterModel, aspect: number) {
    if (!close || a.editing) return;
    if (host !== a) {
      host = a;
      const h = a.data.header,
        head = h.nodes.findIndex((n) => n.part[0] === 'H') + 1;
      const box = new T.Box3(),
        v = new T.Vector3();
      for (let i = 0; i < a.data.slot.length; i++)
        if (a.data.slot[i] === head) box.expandByPoint(v.fromArray(a.data.positions, 3 * i));
      landmark = h.rigTags?.headBones[0] ?? h.mouthBone;
      const extent = box.getSize(v);
      headSize = T.MathUtils.clamp(Math.max(extent.x, extent.y, extent.z * 0.82) * a.scale, 0.4, 1.82);
      const front = box.max.z;
      for (let i = 0; i < a.data.slot.length; i++) {
        const k = a.data.slot[i];
        if (k && h.nodes[k - 1].part[0] === 'M') box.expandByPoint(v.fromArray(a.data.positions, 3 * i));
      }
      const projection = Math.max(0, box.max.z - front) * a.scale;
      shift = Math.min(0.47, (0.85 * projection) / headSize);
      headSize = Math.max(headSize, box.getSize(v).z * a.scale * 0.66);
    }
    if (focus && focus.mesh !== a.mesh.geometry) {
      focus.g.dispose();
      focus = undefined;
    }
    if (focus) {
      posed(focus.g, a.skin.data, focus.pts);
      aim.setScalar(0);
      const p = new T.Vector3();
      for (let i = 0; i < 3; i++) aim.addScaledVector(p.fromArray(focus.pts, 3 * i), focus.uv[i]);
    } else {
      a.motion.point(landmark, aim);
      if (shift > 0) {
        a.motion.point(a.data.header.mouthBone, jaw);
        if (jaw.lengthSq() > 0.00001) aim.lerp(jaw, shift);
      }
    }
    aim.multiplyScalar(a.scale).add(a.group.position);
    const size = focus ? 1.97 : Math.max(1.85, headSize * 3.32);
    return { aim, distance: size * Math.max(1, 0.88 / aspect) };
  }
  return {
    set,
    pick,
    target,
    get enabled() {
      return close;
    },
  };
}
