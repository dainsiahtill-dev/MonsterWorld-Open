// Run from a dedicated development tab so this test never replaces a user's
// unsaved selection. No browser automation library is bundled into the editor.
export async function compareSkin() {
  const api = window.inspectMW;
  const { posed } = await import('../packages/creature-runtime/src/skin.ts');
  if (!api) throw Error('Open the atlas with ?inspect=1 first');
  const canvas = document.createElement('canvas'),
    gl = canvas.getContext('webgl2');
  const shader = { uniforms: {}, vertexShader: 'void main() {', fragmentShader: '' };
  api.actor.mesh.customDepthMaterial.onBeforeCompile(shader, api.view.renderer);
  const glsl = shader.vertexShader.split('void main()')[0];
  const vs =
    '#version 300 es\nprecision highp float; precision highp sampler2D;in vec3 pv;in vec3 nv;out vec3 op;out vec3 onorm;\n' +
    glsl.replaceAll('attribute ', 'in ') +
    '\nvoid main(){op=pv;onorm=nv;mwPose(op,onorm);gl_Position=vec4(op,1.);}';
  const fs = '#version 300 es\nprecision highp float;out vec4 col;void main(){col=vec4(1.);}';
  const prog = gl.createProgram();
  for (const [type, text] of [
    [gl.VERTEX_SHADER, vs],
    [gl.FRAGMENT_SHADER, fs],
  ]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, text);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
    gl.attachShader(prog, s);
  }
  gl.transformFeedbackVaryings(prog, ['op', 'onorm'], gl.INTERLEAVED_ATTRIBS);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(prog));
  gl.useProgram(prog);
  gl.enable(gl.RASTERIZER_DISCARD);
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.uniform1i(gl.getUniformLocation(prog, 'mwPalette'), 0);
  const out = gl.createBuffer();
  let maxPos = 0,
    maxN = 0,
    total = 0;
  for (const id of ['C001', 'F003', 'F022', 'C033', 'N061', 'N093', 'C019', 'N144']) {
    await api.load(id);
    if (api.id !== id) throw Error('Model did not load ' + id);
    const { actor } = api,
      g = actor.mesh.geometry,
      n = g.attributes.position.count;
    const arr = new Float32Array(n * 6),
      np = new Float32Array(3 * n),
      pp = np.slice();
    for (const [name, key] of [
      ['pv', 'position'],
      ['nv', 'normal'],
      ['mwJoint', 'mwJoint'],
      ['mwWeight', 'mwWeight'],
    ]) {
      const loc = gl.getAttribLocation(prog, name),
        attr = g.attributes[key];
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, attr.array, gl.STATIC_DRAW);
      gl.vertexAttribPointer(
        loc,
        attr.itemSize,
        name === 'mwJoint' ? gl.UNSIGNED_BYTE : gl.FLOAT,
        false,
        0,
        0,
      );
      gl.enableVertexAttribArray(loc);
    }
    gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, out);
    gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, arr.byteLength, gl.DYNAMIC_COPY);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, out);
    for (const mode of ['rest', 'run', 'hover_flap', 'dust_roll', 'death', 'strike']) {
      const q = actor.motion.pose(mode, 0.563);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 256, 1, 0, gl.RGBA, gl.FLOAT, q);
      gl.beginTransformFeedback(gl.POINTS);
      gl.drawArrays(gl.POINTS, 0, n);
      gl.endTransformFeedback();
      gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER, 0, arr);
      if (gl.getError() !== 0) throw Error('WebGL error');
      posed(g, q, pp, np);
      for (let i = 0; i < n; i++)
        for (let j = 0; j < 3; j++) {
          maxPos = Math.max(maxPos, Math.abs(pp[3 * i + j] - arr[6 * i + j]));
          maxN = Math.max(maxN, Math.abs(np[3 * i + j] - arr[6 * i + 3 + j]));
        }
      total += n;
    }
  }
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  if (!(maxPos < 1e-4 && maxN < 1e-4)) throw Error('DQS mismatch');
  return { maxPos, maxN, total };
}

export async function inspectRoster() {
  const api = window.inspectMW;
  if (!api) throw Error('Open the atlas with ?inspect=1 first');
  const ids = Array.from(document.querySelectorAll('[data-id]'), (el) => el.dataset.id);
  const modes = Array.from(document.querySelectorAll('[data-mode]'), (el) => el.dataset.mode);
  if (ids.length !== 201 || modes.length !== 28) throw Error('Clear the search field and all filters');
  const { view } = api,
    gl = view.renderer.getContext();
  const sample = document.createElement('canvas');
  sample.width = 410;
  sample.height = 308;
  const ctx = sample.getContext('2d', { willReadFrequently: true });
  function pixels() {
    ctx.drawImage(view.canvas, 0, 0, sample.width, sample.height);
    return ctx.getImageData(0, 0, sample.width, sample.height).data;
  }
  const report = [];
  const previous = api.id,
    ratio = view.renderer.getPixelRatio();
  view.resize(410, 308, 1);
  try {
    for (const id of ids) {
      await api.load(id);
      if (id !== api.id) throw Error('Failed to load ' + id);
      const actor = api.actor;
      const draw = (m) => api.pose(m, actor.motion.duration(m) * 0.36, 0.82, 0.2, 0.91);
      const unique = new Set();
      let coverage = 0;
      for (const m of modes) {
        draw(m);
        if (
          gl.getError() ||
          !actor.skin.data.every(Number.isFinite) ||
          !Number.isFinite(actor.group.position.y)
        )
          throw Error('Invalid frame ' + id + ' ' + m);
        const first = pixels();
        let value = 0;
        for (let j = 0; j < first.length; j += 32)
          value = (value * 31 + first[j] + first[j + 1] + first[j + 2]) | 0;
        unique.add(value);
        if (m !== 'walk') continue;
        actor.rig.helper.visible = true;
        draw(m);
        const second = pixels();
        actor.rig.helper.visible = false;
        let change = 0;
        for (let i = 0; i < first.length; i += 4)
          if (
            Math.abs(first[i] - second[i]) +
              Math.abs(first[i + 1] - second[i + 1]) +
              Math.abs(first[i + 2] - second[i + 2]) >
            80
          )
            change++;
        coverage = (4 * change) / first.length;
        if (coverage > 0.09 || coverage < 0.0002)
          throw Error('Unexpected overlay coverage ' + id + ' ' + coverage);
      }
      report.push({ id, coverage, distinct: unique.size, fur: actor.fur?.count ?? 0 });
    }
  } finally {
    view.resize(view.canvas.clientWidth, view.canvas.clientHeight, ratio);
    await api.load(previous);
  }
  return report;
}
