import { Vector3 } from 'three';
import type { SurfaceAtlas } from './Atlas.js';
export interface BakeOptions {
  directions?: number;
  shadowSize?: number;
  atlasSize?: number;
  bias?: number;
}
/** GPU depth and integer accumulation passes. Output rows start at the atlas's lower edge. */
export function bakeAmbientOcclusion(
  gl: WebGL2RenderingContext,
  atlas: Pick<SurfaceAtlas, 'geometry' | 'size'>,
  options: BakeOptions = {},
) {
  const directions = options.directions ?? 128,
    size = options.atlasSize ?? atlas.size,
    shadowSize = options.shadowSize ?? 256;
  const limit = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
  if (
    !Number.isInteger(directions) ||
    directions < 1 ||
    directions > 4096 ||
    ![size, shadowSize].every((n) => Number.isInteger(n) && n >= 2 && n <= limit)
  )
    throw new RangeError('Invalid bake dimensions');
  const attr = atlas.geometry.getAttribute('position'),
    n = attr.count;
  atlas.geometry.computeBoundingSphere();
  const sphere = atlas.geometry.boundingSphere!;
  const positions = new Float32Array(n * 3),
    tmp = new Vector3();
  for (let i = 0; i < n; i++) {
    tmp
      .fromBufferAttribute(attr, i)
      .sub(sphere.center)
      .divideScalar(sphere.radius * 1.015);
    tmp.toArray(positions, 3 * i);
  }
  const cleanup: (() => void)[] = [],
    get = (p: number) => gl.getParameter(p);
  const fboDraw = get(gl.DRAW_FRAMEBUFFER_BINDING),
    fboRead = get(gl.READ_FRAMEBUFFER_BINDING),
    vao = get(gl.VERTEX_ARRAY_BINDING),
    array = get(gl.ARRAY_BUFFER_BINDING);
  const program = get(gl.CURRENT_PROGRAM),
    vp = get(gl.VIEWPORT),
    mask = get(gl.COLOR_WRITEMASK),
    depthMask = get(gl.DEPTH_WRITEMASK),
    depthFunc = get(gl.DEPTH_FUNC);
  const depthClear = get(gl.DEPTH_CLEAR_VALUE),
    depthRange = get(gl.DEPTH_RANGE),
    active = get(gl.ACTIVE_TEXTURE);
  const pack = get(gl.PIXEL_PACK_BUFFER_BINDING),
    unpack = get(gl.PIXEL_UNPACK_BUFFER_BINDING);
  const pnames = [gl.PACK_ROW_LENGTH, gl.PACK_SKIP_ROWS, gl.PACK_SKIP_PIXELS, gl.PACK_ALIGNMENT],
    packing = pnames.map(get);
  const caps = [
      gl.CULL_FACE,
      gl.BLEND,
      gl.DEPTH_TEST,
      gl.STENCIL_TEST,
      gl.SCISSOR_TEST,
      gl.RASTERIZER_DISCARD,
      gl.POLYGON_OFFSET_FILL,
      gl.DITHER,
      gl.SAMPLE_COVERAGE,
      gl.SAMPLE_ALPHA_TO_COVERAGE,
    ],
    enabled = caps.map((c) => gl.isEnabled(c));
  const bindings = [0, 1].map((i) => {
    gl.activeTexture(gl.TEXTURE0 + i);
    return [get(gl.TEXTURE_BINDING_2D), get(gl.SAMPLER_BINDING)];
  });
  const shaderProgram = (vs: string, fs: string) => {
    const pr = gl.createProgram()!;
    cleanup.push(() => gl.deleteProgram(pr));
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vs],
      [gl.FRAGMENT_SHADER, fs],
    ] as const) {
      const s = gl.createShader(type)!;
      cleanup.push(() => gl.deleteShader(s));
      gl.shaderSource(s, '#version 300 es\n' + source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
        throw Error(gl.getShaderInfoLog(s) ?? 'Shader compilation failed');
      gl.attachShader(pr, s);
    }
    gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS))
      throw Error(gl.getProgramInfoLog(pr) ?? 'Shader link failed');
    return pr;
  };
  const texture = (format: number, w: number) => {
    const tex = gl.createTexture()!;
    cleanup.push(() => gl.deleteTexture(tex));
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, format, w, w);
    for (const [p, v] of [
      [gl.TEXTURE_MIN_FILTER, gl.NEAREST],
      [gl.TEXTURE_MAG_FILTER, gl.NEAREST],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    ] as const)
      gl.texParameteri(gl.TEXTURE_2D, p, v);
    return tex;
  };
  const frame = (tex: WebGLTexture, depth: boolean) => {
    const fb = gl.createFramebuffer()!;
    cleanup.push(() => gl.deleteFramebuffer(fb));
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      depth ? gl.DEPTH_ATTACHMENT : gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      tex,
      0,
    );
    if (depth) {
      gl.drawBuffers([gl.NONE]);
      gl.readBuffer(gl.NONE);
    }
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
      throw Error('Incomplete AO framebuffer');
    return fb;
  };
  try {
    for (const cap of caps) gl.disable(cap);
    [0, 1].forEach((i) => gl.bindSampler(i, null));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
    pnames.forEach((p, i) => gl.pixelStorei(p, i === 3 ? 4 : 0));
    gl.colorMask(true, true, true, true);
    gl.depthMask(true);
    gl.depthFunc(gl.LESS);
    gl.depthRange(0, 1);
    gl.clearDepth(1);
    const shadow = shaderProgram(
      'layout(location=0) in vec3 p; uniform mat3 light; void main(){gl_Position=vec4(light*p,1);}',
      'precision highp float; void main(){}',
    );
    const paint = shaderProgram(
      `layout(location=0) in vec3 p; layout(location=1) in vec3 normal; layout(location=2) in vec2 uv;
      uniform mat3 light; out vec3 q; out vec3 N; void main(){q=light*p*.5+.5;N=normal;gl_Position=vec4(uv*2.-1.,0,1);}`,
      `precision highp float; precision highp int; precision highp usampler2D;
      in vec3 q; in vec3 N; uniform sampler2D depthMap; uniform usampler2D sums; uniform vec3 dir; uniform float bias;
      layout(location=0) out uvec4 value; void main(){
        uint w=uint(round(65535.*max(0.,dot(normalize(N),dir))));
        bool seen=q.z<=texture(depthMap,q.xy).r+bias;
        value=texelFetch(sums,ivec2(gl_FragCoord.xy),0)+uvec4(seen?w:0u,w,1u,0u);
      }`,
    );
    const v = gl.createVertexArray()!;
    cleanup.push(() => gl.deleteVertexArray(v));
    gl.bindVertexArray(v);
    const buffers = [
      positions,
      atlas.geometry.getAttribute('normal').array,
      atlas.geometry.getAttribute('uv').array,
    ];
    buffers.forEach((data, i) => {
      const b = gl.createBuffer()!;
      cleanup.push(() => gl.deleteBuffer(b));
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, i === 2 ? 2 : 3, gl.FLOAT, false, 0, 0);
    });
    const index = atlas.geometry.index;
    if (index) {
      const elements = gl.createBuffer()!;
      cleanup.push(() => gl.deleteBuffer(elements));
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, elements);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, Uint32Array.from(index.array), gl.STATIC_DRAW);
    }
    const draw = () => {
      if (index) gl.drawElements(gl.TRIANGLES, index.count, gl.UNSIGNED_INT, 0);
      else gl.drawArrays(gl.TRIANGLES, 0, n);
    };
    const depth = texture(gl.DEPTH_COMPONENT24, shadowSize),
      df = frame(depth, true);
    const sums = [texture(gl.RGBA32UI, size), texture(gl.RGBA32UI, size)],
      targets = sums.map((tex) => frame(tex, false));
    for (const f of targets) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.clearBufferuiv(gl.COLOR, 0, new Uint32Array(4));
    }
    const sm = gl.getUniformLocation(shadow, 'light'),
      pm = gl.getUniformLocation(paint, 'light'),
      pd = gl.getUniformLocation(paint, 'dir');
    gl.useProgram(paint);
    gl.uniform1i(gl.getUniformLocation(paint, 'depthMap'), 0);
    gl.uniform1i(gl.getUniformLocation(paint, 'sums'), 1);
    gl.uniform1f(gl.getUniformLocation(paint, 'bias'), options.bias ?? 1.25 / shadowSize);
    for (let i = 0; i < directions; i++) {
      const z = 1 - (2 * (i + 0.5)) / directions,
        r = Math.sqrt(1 - z * z),
        a = i * Math.PI * (3 - Math.sqrt(5)),
        d = new Vector3(r * Math.cos(a), r * Math.sin(a), z);
      const u = new Vector3(0, Math.abs(d.y) < 0.95 ? 1 : 0, Math.abs(d.y) < 0.95 ? 0 : 1)
          .cross(d)
          .normalize(),
        v = new Vector3().crossVectors(d, u);
      const m = [u.x, v.x, -d.x, u.y, v.y, -d.y, u.z, v.z, -d.z];
      gl.bindFramebuffer(gl.FRAMEBUFFER, df);
      gl.viewport(0, 0, shadowSize, shadowSize);
      gl.enable(gl.DEPTH_TEST);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.useProgram(shadow);
      gl.uniformMatrix3fv(sm, false, m);
      draw();
      gl.bindFramebuffer(gl.FRAMEBUFFER, targets[(i + 1) % 2]!);
      gl.viewport(0, 0, size, size);
      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(paint);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, depth);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, sums[i % 2]!);
      gl.uniformMatrix3fv(pm, false, m);
      gl.uniform3f(pd, d.x, d.y, d.z);
      draw();
    }
    const raw = new Uint32Array(4 * size * size),
      pixels = new Uint8Array(raw.length);
    let covered = 0,
      min = 255,
      max = 0;
    gl.readPixels(0, 0, size, size, gl.RGBA_INTEGER, gl.UNSIGNED_INT, raw);
    for (let i = 0; i < raw.length; i += 4) {
      if (!raw[i + 2]) continue;
      const value = raw[i + 1] ? Math.round((255 * raw[i]!) / raw[i + 1]!) : 255;
      pixels[i] = pixels[i + 1] = pixels[i + 2] = value;
      pixels[i + 3] = 255;
      min = Math.min(min, value);
      max = Math.max(max, value);
      covered++;
    }
    return { pixels, size, directions, drawCalls: 2 * directions, covered, min, max };
  } finally {
    cleanup.reverse().forEach((f) => f());
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fboDraw);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fboRead);
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, array);
    gl.useProgram(program);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pack);
    gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, unpack);
    pnames.forEach((p, i) => gl.pixelStorei(p, packing[i]));
    gl.viewport(vp[0], vp[1], vp[2], vp[3]);
    gl.colorMask(mask[0], mask[1], mask[2], mask[3]);
    gl.depthMask(depthMask);
    gl.depthFunc(depthFunc);
    gl.clearDepth(depthClear);
    gl.depthRange(depthRange[0], depthRange[1]);
    caps.forEach((c, i) => (enabled[i] ? gl.enable(c) : gl.disable(c)));
    bindings.forEach(([tex, sampler], i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.bindSampler(i, sampler);
    });
    gl.activeTexture(active);
  }
}
