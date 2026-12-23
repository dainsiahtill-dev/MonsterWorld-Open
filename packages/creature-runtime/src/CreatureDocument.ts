// MWD1 contains the evaluated field, corrected socket vertices and the
// original gameplay topology. MDP1 records are immutable local-space organs.
// The loader supplies decompressed buffers. No editor types or engine objects.
const decodeUtf8Bytes = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
import { validateMountGraph } from './CreatureMountContract';
type CreatureDocumentLineageRecord = Record<string, number | string>;

export interface DocumentMount {
  id: string;
  part: string;
  master: string;
  parent: string | null;
  peer?: string;
  requires?: string[];
  key?: string;
  gain: number;
  matrix: number[];
}
export interface CreatureDocument {
  id: string;
  version: number;
  body: string;
  nodes: DocumentMount[];
  patchCount: number;
  vertCount: number;
  boneCount: number;
  restFrames: number;
  walkFrames: number;
  runFrames?: number;
  poseFrames: number;
  lod0Count: number;
  lod1Count: number;
  lod2Count: number;
  pigment: string;
  finish: 'classic' | 'wash' | 'dry' | 'gouache';
  style: string;
  span: number;
  height: number;
  minPos: readonly number[];
  maxPos: readonly number[];
  furCoat?: boolean;
  furOrgans?: readonly string[];
  lineage?: CreatureDocumentLineageRecord;
}
export type DocumentPart = { size: number; s: number; z: number; data: Int16Array };

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error('Invalid creature document: ' + message);
}
function header<T>(buf: ArrayBuffer, magic: number) {
  const view = new DataView(buf);
  check(view.getUint32(0, true) === magic, 'signature');
  const len = view.getUint32(4, true);
  check(len > 0 && len < 262144 && len + 8 < buf.byteLength, 'metadata');
  const meta = JSON.parse(decodeUtf8Bytes(new Uint8Array(buf, 8, len))) as T;
  return { meta, at: 8 + ((len + 3) & ~3) };
}
export function readDocumentPart(buf: ArrayBuffer): DocumentPart {
  const { meta, at } = header<Omit<DocumentPart, 'data'>>(buf, 0x3150444d);
  const { size, s, z } = meta;
  check(
    Number.isInteger(size) &&
      size > 0 &&
      size % 3 === 0 &&
      size <= 3000000 &&
      Number.isFinite(s) &&
      s > 0 &&
      Number.isFinite(z) &&
      z > 0 &&
      at + size * 4 === buf.byteLength,
    'part',
  );
  return { size, s, z, data: new Int16Array(buf, at) };
}
function validate(h: CreatureDocument, id: string) {
  check(
    h.id === id &&
      h.version === 1 &&
      h.nodes?.length > 0 &&
      h.nodes.length < 255 &&
      h.nodes[0].id === h.body,
    'identity',
  );
  check(
    Number.isFinite(h.span) &&
      h.span > 0 &&
      Number.isFinite(h.height) &&
      h.height > 0 &&
      h.minPos?.length === 3 &&
      h.maxPos?.length === 3 &&
      h.minPos.every(Number.isFinite) &&
      h.maxPos.every(Number.isFinite),
    'bounds',
  );
  check(/^#[0-9a-f]{6}$/i.test(h.pigment), 'pigment');
  validateMountGraph(h.body, h.nodes, { errorPrefix: 'Invalid creature document: ' });
  for (const m of h.nodes) {
    check(
      m.matrix.length === 12 && m.matrix.every(Number.isFinite) && Number.isFinite(m.gain),
      'transform',
    );
    check(!m.key || /^[a-f0-9]{32}$/.test(m.key), 'reference');
  }
  const positive = (a: number, max: number) => Number.isInteger(a) && a > 0 && a <= max;
  check(
    positive(h.vertCount, 65535) && positive(h.patchCount, h.vertCount) && positive(h.boneCount, 128),
    'vertex/bone count',
  );
  check(
    [h.lod0Count, h.lod1Count, h.lod2Count].every((a) => positive(a, 1500000) && a % 3 === 0),
    'LOD',
  );
  check(
    [h.restFrames, h.walkFrames, h.poseFrames].every((a) => positive(a, 4096)) &&
      Number.isInteger(h.runFrames ?? 0) &&
      (h.runFrames ?? 0) >= 0 &&
      (h.runFrames ?? 0) < h.walkFrames,
    'frame count',
  );
}

function allFinite(data: Float32Array): boolean {
  for (let i = 0; i < data.length; i++) if (!Number.isFinite(data[i])) return false;
  return true;
}

export async function readCreatureDocument<H extends CreatureDocument>(
  id: string,
  buf: ArrayBuffer,
  loadPart: (key: string) => Promise<DocumentPart>,
  schedule?: (work: Generator<void, void>) => Promise<void>,
) {
  const { meta: h, at } = header<H>(buf, 0x3144574d);
  validate(h, id);
  const n = h.vertCount,
    frames = h.restFrames + h.walkFrames + h.poseFrames;
  const count = h.lod0Count + h.lod1Count + h.lod2Count;
  let offset = at;
  function next(bytes: number) {
    const start = offset;
    offset += bytes;
    return start;
  }
  const patch = new Float32Array(buf, next(12 * h.patchCount), 3 * h.patchCount);
  const local = new Uint32Array(buf, next(4 * n), n);
  const tracks = new Float32Array(buf, next(frames * h.boneCount * 32), frames * h.boneCount * 8);
  const encoded = new Int16Array(buf, next(6 * n), 3 * n);
  const index = new Uint16Array(buf, next(2 * count), count);
  const slot = new Uint8Array(buf, next(n), n),
    regions = new Uint8Array(buf, next(n), n);
  const pigment = new Uint8Array(buf, next(4 * n), 4 * n);
  const bones = new Uint8Array(buf, next(4 * n), 4 * n),
    weights = new Uint8Array(buf, next(4 * n), 4 * n);
  const diffuse = new Uint8Array(buf, next(256 * 256 * 4), 256 * 256 * 4);
  const relief = new Uint8Array(buf, next(128 * 128 * 4), 128 * 128 * 4);
  check(offset === buf.byteLength && allFinite(tracks) && allFinite(patch), 'payload');
  for (let i = 0; i < count; i++) if (index[i] >= n) throw Error('Invalid triangle');
  const items = await Promise.all(h.nodes.map((m) => (m.key ? loadPart(m.key) : undefined)));
  const partBuffers = new Map<string, DocumentPart>();
  for (let i = 0; i < h.nodes.length; i++) {
    const key = h.nodes[i]!.key;
    const item = items[i];
    if (key && item) partBuffers.set(key, item);
  }
  const positions = new Float32Array(3 * n),
    normals = new Float32Array(3 * n);
  const uv = new Float32Array(n * 2),
    tone = new Float32Array(n * 4),
    colors = new Float32Array(n * 4);
  let used = 0;
  function decodeRange(from: number, end: number): void {
    for (let i = from; i < end; i++) {
      const j = 3 * i,
        r = 4 * i,
        k = slot[i] - 1;
      if (k < 0) {
        positions[j] = patch[used++];
        positions[j + 1] = patch[used++];
        positions[j + 2] = patch[used++];
      } else {
        const part = items[k],
          v = local[i] * 3;
        check(part && v + 2 < part.size, 'local vertex');
        const { data, size, s, z } = part,
          { gain, matrix: m } = h.nodes[k];
        const x = data[v] * s + gain * data[v + size] * z;
        const y = data[v + 1] * s + gain * data[v + size + 1] * z;
        const f = data[v + 2] * s + gain * data[v + size + 2] * z;
        positions[j] = x * m[0] + y * m[1] + f * m[2] + m[3];
        positions[j + 1] = x * m[4] + y * m[5] + f * m[6] + m[7];
        positions[j + 2] = x * m[8] + y * m[9] + f * m[10] + m[11];
      }
      uv[2 * i] = regions[i];
      uv[2 * i + 1] = slot[i];
      for (let a = 0; a < 3; a++) {
        const v = (normals[j + a] = encoded[j + a] / 32767);
        tone[r + a] = 1 + Math.round(127.5 * (1 + v)) + pigment[r + a] / 256;
      }
      tone[r + 3] = 1 + pigment[r + 3];
      let sum = 0;
      for (let a = 0; a < 4; a++) {
        check(bones[r + a] < h.boneCount, 'bone index');
        colors[r + a] = weights[r + a] / 255;
        sum += weights[r + a];
      }
      check(sum === 255, 'weights');
    }
  }
  function* batches(): Generator<void, void> {
    for (let from = 0; from < n; from += 1024) {
      decodeRange(from, Math.min(n, from + 1024));
      if (from + 1024 < n) yield;
    }
  }
  if (schedule) await schedule(batches());
  else decodeRange(0, n);
  check(used === patch.length && allFinite(positions), 'surface');
  return {
    header: h,
    positions,
    normals,
    uv,
    tone,
    colors,
    bones,
    weights,
    pigment,
    slot,
    regions,
    local,
    index,
    tracks,
    diffuse,
    relief,
    partBuffers,
  };
}
