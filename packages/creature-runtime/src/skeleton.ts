import * as T from 'three';
import type { motionTrack, Header } from './actors';

export function skeleton(h: Header, track: ReturnType<typeof motionTrack>) {
  const links: number[] = [],
    tags = h.rigTags;
  function line(path: readonly number[]) {
    for (let k = 1; k < path.length; k++) if (path[k - 1] !== path[k]) links.push(path[k - 1], path[k]);
  }
  if (tags) {
    const rig = track.rig.rig;
    const spine = rig.spineBones;
    line(spine);
    const neck = spine[rig.headAnchorSpineIdx];
    line([neck, ...rig.headBones]);
    for (const f of rig.footClusters) {
      const chain = [spine[f.hipSpineIdx], ...(f.chain ?? f.shaftBones.map((v) => v.bone))];
      line(chain);
      for (const foot of f.bones) line([chain[chain.length - 1], foot]);
    }
    if (rig.tailChain.length) line([spine[0], ...rig.tailChain.map((v) => v.bone)]);
    for (const wing of rig.wingChain) line([spine[wing.spineIdx], wing.bone]);
    for (const ear of rig.earBones) line([rig.headBones[0] ?? neck, ear]);
    for (const m of tags.neutralMounts ?? [])
      if (m.bones.length && m.host.length) line([m.host[0], m.bones[0]]);
  }
  const helper = new T.Group(),
    data = new Float32Array(h.boneCount * 3);
  const coords = new T.BufferAttribute(data, 3);
  const g = new T.BufferGeometry().setAttribute('position', coords);
  const bones = new T.BufferGeometry().setAttribute('position', coords).setIndex(links);
  const dots = new T.Points(
    g,
    new T.PointsMaterial({
      color: '#ffe264',
      size: 6,
      sizeAttenuation: false,
      toneMapped: false,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    }),
  );
  dots.material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `
      float edge=length(gl_PointCoord-vec2(.5));
      diffuseColor.a*=1.-smoothstep(.34,.49,edge);
      outgoingLight=mix(outgoingLight,vec3(.025,.10,.085),smoothstep(.22,.43,edge));
      #include <opaque_fragment>
    `,
    );
  };
  const lines = new T.LineSegments(
    bones,
    new T.LineBasicMaterial({
      color: '#69ffe3',
      toneMapped: false,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    }),
  );
  lines.frustumCulled = dots.frustumCulled = false;
  dots.renderOrder = 7;
  lines.renderOrder = 6;
  helper.add(dots, lines);
  helper.visible = false;
  const v = new T.Vector3();
  return {
    helper,
    links,
    update() {
      if (!helper.visible) return;
      for (let i = 0; i < h.boneCount; i++) {
        track.point(i, v);
        v.toArray(data, i * 3);
      }
      coords.needsUpdate = true;
    },
    dispose() {
      g.dispose();
      bones.dispose();
      dots.material.dispose();
      lines.material.dispose();
    },
  };
}
