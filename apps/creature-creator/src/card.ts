import {
  extractPngAncillaryChunk,
  injectPngAncillaryChunk,
  injectPngLifeChunk,
} from '../../../packages/life-protocol/src/LifeCardCodec';
import type { LifeGenomeV1 } from '../../../packages/life-protocol/src/LifeGenome';

// Photos keep editable design metadata locally. Never send the genome to an
// online service. An image recompressed by a chat service can lose its chunks.
export async function card(canvas: HTMLCanvasElement, doc: unknown, genome?: LifeGenomeV1) {
  const png = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(Error('无法读取画面'))), 'image/png'),
  );
  const bytes = new Uint8Array(await png.arrayBuffer());
  const preview = genome ? injectPngLifeChunk(bytes, genome) : bytes;
  const data = injectPngAncillaryChunk(preview, 'mwED', new TextEncoder().encode(JSON.stringify(doc)));
  return new Blob([data.slice()], { type: 'image/png' });
}
export async function recipe(file: File) {
  if (file.size > 24000000) throw Error('文件太大');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const data = bytes[0] === 137 ? extractPngAncillaryChunk(bytes, 'mwED') : bytes;
  if (!data || data.length > 256000) throw Error('没有可读取的设计');
  return new TextDecoder().decode(data);
}
