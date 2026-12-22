import * as T from 'three';
import { V, ball, mat, group, PI, TAU, sweep } from './shape';
import { mulberry32 } from '../../../packages/engine-math/src/Noise';

export async function meadow(scene: T.Scene) {
  const loader = new T.TextureLoader();
  const [skyInk, leafInk, grassInk, plants] = await Promise.all(
    ['horizons.jpg', 'trees.png', 'earth.jpg', 'plants.png'].map(async (file) => {
      const texture = await loader.loadAsync(import.meta.env.BASE_URL + 'valley/' + file);
      texture.colorSpace = T.SRGBColorSpace;
      texture.anisotropy = 4;
      return texture;
    }),
  );
  const rnd = mulberry32(16471);
  const sky = new T.Mesh(
    new T.SphereGeometry(100, 32, 22),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      uniforms: { skyInk: { value: skyInk } },
      toneMapped: false,
      vertexShader: `varying vec3 dir; void main(){dir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `uniform sampler2D skyInk;varying vec3 dir;void main(){
   vec3 d=normalize(dir);
   vec3 sky=mix(vec3(.99,.865,.587),vec3(.09,.58,.97),smoothstep(-.06,.42,d.y));
   float k=max(0.,dot(d,normalize(vec3(-.47,.31,-.95))));
   float u=1.-abs(2.*fract(.387+atan(d.x,-d.z)*.318309886)-1.);
   float v=.545-1.98*d.y;
   sky=mix(sky,texture2D(skyInk,vec2(.009+u*.982,1.-clamp(v,.01,.99)/3.)).rgb,smoothstep(-.07,.21,v));
   sky+=vec3(.33,.25,.13)*pow(k,27.);
   gl_FragColor=vec4(sky,1.);
   #include <colorspace_fragment>
  }`,
    }),
  );
  scene.add(sky);
  scene.fog = new T.FogExp2('#bee4eb', 0.032);
  scene.add(new T.HemisphereLight('#e4f2ff', '#dfb591', 1.45));
  const key = new T.DirectionalLight('#fff4d5', 1.62);
  key.position.set(4.3, 6.7, 3.1);
  key.castShadow = true;
  scene.add(key);
  Object.assign(key.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 0.3, far: 18 });
  key.shadow.mapSize.set(1536, 1536);
  key.shadow.normalBias = 0.022;
  key.shadow.bias = -0.00021;
  const sun = new T.DirectionalLight('#ffebc6', 1.86);
  sun.position.set(-4, 4, -5);
  scene.add(sun);
  const rim = new T.DirectionalLight('#b7efff', 0.62);
  rim.position.set(-2, 0.8, 2);
  scene.add(rim);
  // Draw the painted treeline in depth with the same camera as the animal.
  const ink = new T.MeshBasicMaterial({
    map: leafInk,
    alphaTest: 0.45,
    side: T.DoubleSide,
    toneMapped: false,
  });
  const blooms = new T.MeshBasicMaterial({
    map: plants,
    alphaTest: 0.46,
    side: T.DoubleSide,
    toneMapped: false,
  });
  // Keep tall foreground foliage away from the lens during a full orbit.
  // Both sides use the same world plane, independent of camera zoom.
  for (const material of [ink, blooms]) {
    material.onBeforeCompile = (shader) => {
      shader.vertexShader =
        'varying float nearness;\n' +
        shader.vertexShader.replace(
          '#include <project_vertex>',
          `
    // Cylindrical billboards preserve vertical trunks on a full orbit.
    // Use the lens right axis so nearby cards cannot collapse edge-on.
    vec3 right=normalize(vec3(viewMatrix[0][0],0.,viewMatrix[2][0]));
    vec3 center=modelMatrix[3].xyz;
    vec3 world=center+right*transformed.x*length(modelMatrix[0].xyz)
                +vec3(0.,transformed.y*length(modelMatrix[1].xyz),0.);
    nearness=dot(center.xz,normalize(cameraPosition.xz));
    vec4 mvPosition=viewMatrix*vec4(world,1.);
    gl_Position=projectionMatrix*mvPosition;
   `,
        );
      shader.fragmentShader =
        'varying float nearness;\n' +
        shader.fragmentShader.replace(
          '#include <alphatest_fragment>',
          `
    diffuseColor.a*=1.-smoothstep(1.55,3.95,nearness);
    #include <alphatest_fragment>
   `,
        );
    };
  }
  const cards = new Map<number, T.PlaneGeometry>();
  function plant(
    parent: T.Object3D,
    x: number,
    z: number,
    w: number,
    h: number,
    id: number,
    angle: number,
  ) {
    let g = cards.get(id);
    if (!g) {
      g = new T.PlaneGeometry(1, 1);
      const uv = g.getAttribute('uv');
      for (let j = 0; j < 4; j++) {
        const a = uv.getX(j),
          b = uv.getY(j);
        if (id >= 8) uv.setXY(j, 0.01 + 0.5 * (id - 8) + a * 0.48, 1 - ((0.93 - 0.37 * b) * 3) / 7);
        else
          uv.setXY(j, ((id % 4) + 0.009 + a * 0.982) / 4, 1 - (Math.floor(id / 4) + 0.01 + b * 0.98) * 0.5);
      }
      cards.set(id, g);
    }
    const m = new T.Mesh(g, id >= 8 ? blooms : ink);
    m.position.set(x, h * 0.465 + (parent === scene ? groundY(x, z) - 0.15 : 0), z);
    m.scale.set(w, h, 1);
    m.rotation.y = angle;
    parent.add(m);
  }
  function groundY(x: number, z: number) {
    const t = T.MathUtils.smoothstep(Math.hypot(x, z), 14.9, 31);
    return t * (1.05 + 1.25 * Math.cos(x * 0.417 + z * 0.33) + 0.55 * Math.sin(x * 0.28 - z * 0.4));
  }
  for (let i = 0; i < 33; i++) {
    const a = i * 2.399,
      r = 14 + 13 * rnd(),
      s = 0.38 + rnd() * 0.6;
    if (i % 5 !== 0)
      plant(scene, r * Math.sin(a), r * Math.cos(a), s * 8.3, s * 5.92, i % 3 === 0 ? 1 : 2, a);
    if (i % 3 !== 2) plant(scene, 10 * Math.sin(a + 0.35), 10 * Math.cos(a + 0.35), 3.2, 1.5, 3, a + 0.35);
  }
  const floor = new T.PlaneGeometry(120, 120, 112, 112);
  const pos = floor.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setZ(i, groundY(pos.getX(i), -pos.getY(i)));
  floor.computeVertexNormals();
  const ground = new T.Mesh(floor, new T.MeshStandardMaterial({ color: '#8cb450', roughness: 0.99 }));
  ground.rotation.x = -PI / 2;
  ground.position.y = -0.01;
  ground.receiveShadow = true;
  scene.add(ground);
  ground.material.defines = { ...ground.material.defines, USE_UV: '' };
  ground.material.onBeforeCompile = (shader) => {
    shader.uniforms.grassInk = { value: grassInk };
    shader.uniforms.footway = { value: 0 };
    ground.userData.flow = shader.uniforms.footway;
    shader.fragmentShader =
      'uniform sampler2D grassInk;uniform float footway;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `
   #include <color_fragment>
   vec2 q=(vUv-.5)*120.;q.y-=footway;
   float glaze=sin(.99*q.y+sin(.87*q.x))*.46+.32*sin(3.*q.x+1.8*q.y)+.14*cos(9.*q.x+3.*q.y);
   vec3 moss=mix(vec3(.086,.29,.103),vec3(.57,.73,.109),.47+.4*glaze);
   float ridge=smoothstep(1.0,1.89,abs(q.x)+glaze*.59);
   vec3 sand=mix(vec3(.61,.398,.134),vec3(.88,.698,.297),.52+.66*glaze);
   float fleck=smoothstep(.86,1.,sin(q.x*43.+q.y*8.)*cos(q.y*57.-q.x*25.));
   vec2 paper=.007+.486*abs(fract(q*.088)*2.-1.);
   vec3 paint=texture2D(grassInk,paper).rgb;
   vec3 trail=texture2D(grassInk,paper+vec2(.5,0.)).rgb;
   moss=mix(moss,paint*vec3(.85,.91,.92),.44);
   sand=mix(sand,trail,.6);
   float dappling=smoothstep(.05,.75,glaze+.023*abs(q.x)+.44*paint.b);
   diffuseColor.rgb=mix(sand,moss,ridge)*(.91-.08*fleck)*mix(vec3(1.),vec3(.4,.61,.77),dappling*(.23+.77*ridge));
  `,
      );
  };
  const field = group(scene);
  for (const sign of [-1, 1]) {
    for (let i = 0; i < 29; i++) {
      const x = sign * (2.24 + rnd() * 5.5),
        z = rnd() * 20 - 10;
      const size = 0.3 + rnd() * 0.91;
      plant(
        field,
        x,
        z,
        size * 1.66,
        size,
        i % 4 === 0 ? 4 : i % 5 === 0 ? 5 : 8 + (i % 2),
        -sign * rnd() * 1.4,
      );
    }
  }
  const vertices: number[] = [],
    indices: number[] = [],
    rgb: number[] = [];
  for (let i = 0; i < 1470; i++) {
    const x = (rnd() < 0.5 ? 1 : -1) * (1.47 + rnd() * 7.2),
      z = (rnd() - 0.5) * 20;
    const zone = Math.min(1, Math.abs(x) - 1.28),
      r = (0.03 + 0.31 * rnd()) * zone;
    const a = Math.sin(z * 1.91 + x);
    if (a > 0.53 && rnd() < 0.78) continue;
    for (let j = 0; j < 4; j++) {
      const dx = x + rnd() * 0.26,
        dz = z + rnd() * 0.33,
        L = r * (0.61 + rnd() * 0.59),
        b = vertices.length / 3;
      vertices.push(
        dx - 0.034,
        -0.02,
        dz,
        dx + 0.034,
        -0.02,
        dz + 0.029,
        dx + a * 0.14 + 0.08 * j - 0.116,
        L,
        dz - 0.1,
      );
      const shade = new T.Color('#387835'),
        tip = new T.Color(rnd() > 0.5 ? '#b3d43a' : '#7cbe36');
      rgb.push(...shade.toArray(), ...shade.toArray(), ...tip.toArray());
      indices.push(b, b + 1, b + 2);
    }
    if (i % 121 === 0 && Math.abs(x) > 1.9) {
      for (let j = 0; j < 6; j++) {
        const bloom = ball(
          field,
          i % 2 ? '#fffce0' : '#ffbc3a',
          x + Math.cos((j * TAU) / 6) * 0.071,
          r + 0.07,
          z + Math.sin((j * TAU) / 6) * 0.07,
          0.055,
          0.045,
          0.055,
        );
        bloom.castShadow = false;
      }
      ball(field, '#f79812', x, r + 0.106, z, 0.05);
    }
  }
  const grass = new T.BufferGeometry();
  grass.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
  grass.setAttribute('color', new T.Float32BufferAttribute(rgb, 3));
  grass.setIndex(indices);
  field.add(new T.Mesh(grass, new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide })));
  const forward = field.clone();
  scene.add(forward);
  // Occlusion tapers as each pad leaves the soil.
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  const ctx = canvas.getContext('2d')!,
    gradient = ctx.createRadialGradient(48, 48, 0, 48, 48, 48);
  gradient.addColorStop(0, '#241224d9');
  gradient.addColorStop(0.46, '#33203175');
  gradient.addColorStop(1, '#35163500');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 96, 96);
  const alpha = new T.CanvasTexture(canvas);
  const contacts = Array.from({ length: 9 }, (_, i) => {
    const m = new T.Mesh(
      new T.PlaneGeometry(1, 1),
      new T.MeshBasicMaterial({ map: alpha, transparent: true, depthWrite: false }),
    );
    m.rotation.x = -PI / 2;
    m.position.y = 0.004;
    m.renderOrder = 1;
    scene.add(m);
    if (i === 8) m.scale.set(2.1, 3.6, 1);
    else m.scale.set(0.66, 0.82, 1);
    return m;
  });
  const motes = new T.BufferGeometry(),
    dots = new Float32Array(186 * 3);
  for (let i = 0; i < dots.length; i++) dots[i] = i % 3 === 1 ? 0.4 + rnd() * 5.2 : 18 * rnd() - 9;
  motes.setAttribute('position', new T.BufferAttribute(dots, 3));
  const dust = new T.Points(
    motes,
    new T.PointsMaterial({
      map: star(),
      size: 0.048,
      color: '#ffef99',
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      blending: T.AdditiveBlending,
    }),
  );
  scene.add(dust);
  return (t: number, travel: number, feet: T.Vector3[]) => {
    if (ground.userData.flow) ground.userData.flow.value = travel;
    field.position.z = -(travel % 20);
    forward.position.z = field.position.z + 20;
    if (field.position.z < -10) {
      field.position.z += 20;
      forward.position.z = field.position.z - 20;
    }
    dust.rotation.y = t * 0.064;
    dust.position.y = 0.13 * Math.sin(1.6 * t);
    contacts.forEach((m, i) => {
      if (i === 8) {
        m.material.opacity = 0.52;
        return;
      }
      const foot = feet[i];
      m.visible = !!foot;
      if (foot) {
        m.position.set(foot.x, 0.007, foot.z + 0.049);
        m.material.opacity = Math.max(0, 0.82 - (foot.y - 0.12) * 1.26);
      }
    });
  };
}
function star() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 32;
  const c = cv.getContext('2d')!,
    g = c.createRadialGradient(16, 16, 0, 16, 16, 16);
  g.addColorStop(0, 'white');
  g.addColorStop(0.23, '#ffffc9');
  g.addColorStop(1, '#ffee0000');
  c.fillStyle = g;
  c.fillRect(0, 0, 32, 32);
  return new T.CanvasTexture(cv);
}
