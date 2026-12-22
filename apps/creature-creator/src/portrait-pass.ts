import * as T from 'three';

// Only render this pass for inspection shots. The valley is defocused in
// linear colour, then the live, full-resolution DQS subject is composited
// in front. The same WebGL depth buffer handles all its fur and organs.
export function portraitPass(renderer: T.WebGLRenderer, scene: T.Scene, subject: T.Group) {
  const bg = new T.Scene(),
    quadCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const target = new T.WebGLRenderTarget(1, 1, { depthBuffer: true, stencilBuffer: false });
  const size = new T.Vector2(),
    step = new T.Vector2();
  const plane = new T.Mesh(
    new T.PlaneGeometry(2, 2),
    new T.ShaderMaterial({
      uniforms: { back: { value: target.texture }, stride: { value: step } },
      depthWrite: false,
      depthTest: false,
      vertexShader: `varying vec2 coord;void main(){coord=uv;gl_Position=vec4(position.xy,0.,1.);}`,
      fragmentShader: `
      uniform sampler2D back;
      uniform vec2 stride;
      varying vec2 coord;
      void main(){
       vec3 c=texture2D(back,coord).rgb*4.;
       for(int i=0;i<12;i++){
         float phi=float(i)*2.399963;
         float r=sqrt((.5+float(i))/12.);
         c+=texture2D(back,coord+vec2(cos(phi),sin(phi))*stride*r).rgb;
       }
       c*=.0625;
       float grey=dot(c,vec3(.26,.62,.12));
       float vignette=smoothstep(.12,.76,length(coord-.5));
       c=mix(vec3(grey),c,.78)*mix(.93,.61,vignette);
       c+=vec3(.022,.031,.045);
       gl_FragColor=vec4(c,1.);
       #include <tonemapping_fragment>
       #include <colorspace_fragment>
      }`,
    }),
  );
  plane.frustumCulled = false;
  bg.add(plane);
  const hide: T.Object3D[] = [];
  return (camera: T.Camera) => {
    renderer.getDrawingBufferSize(size);
    target.setSize(Math.max(1, Math.ceil(size.x / 4)), Math.max(1, Math.ceil(size.y / 4)));
    step.set((0.012 * size.y) / size.x, 0.012);
    const initial = renderer.getRenderTarget(),
      auto = renderer.autoClear,
      shadows = renderer.shadowMap.autoUpdate;
    hide.length = 0;
    try {
      renderer.shadowMap.autoUpdate = false;
      subject.visible = false;
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      renderer.setRenderTarget(initial);
      renderer.render(bg, quadCam);
      subject.visible = true;
      for (const obj of scene.children)
        if (obj.visible && obj !== subject && !(obj instanceof T.Light)) {
          hide.push(obj);
          obj.visible = false;
        }
      renderer.autoClear = false;
      renderer.clearDepth();
      renderer.shadowMap.autoUpdate = shadows;
      renderer.render(scene, camera);
    } finally {
      renderer.setRenderTarget(initial);
      renderer.autoClear = auto;
      renderer.shadowMap.autoUpdate = shadows;
      subject.visible = true;
      for (const obj of hide) obj.visible = true;
    }
  };
}
