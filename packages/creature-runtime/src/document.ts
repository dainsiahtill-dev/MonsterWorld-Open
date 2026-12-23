import { modes, type Mode, type Catalog } from './actors';
import { type Edits, validateEdit } from './sockets';
import { type Mark, validMark } from './brush';
import { validateShape, type Structure } from './structure';
import { validateFreeMounts, type FreeMountSpec } from './free-mount';
import {
  validateFurStyle,
  validateSkinLayers,
  type FurStyleSpec,
  type SkinPaintLayersSpec,
} from './skinpaint-layers';

export interface Creation {
  structure?: Structure;
  schema: 'monsterworld.atlas/v1' | 'monsterworld.atlas/v2';
  id: string;
  mode: Mode;
  finish: number;
  studioLight: boolean;
  edits: Edits;
  freeMounts?: FreeMountSpec[];
  fur: boolean;
  furStyle?: FurStyleSpec;
  skinLayers?: SkinPaintLayersSpec;
  color: string;
  mix: number;
  gain: number;
  strokes: Mark[][];
}
export function readCreation(catalog: Catalog, value: unknown) {
  const d = value as Creation;
  const base = catalog.actors.find((o) => o.id === d?.id);
  if (
    !base ||
    !Number.isInteger(d.finish) ||
    d.finish < 0 ||
    d.finish > 3 ||
    typeof d.studioLight !== 'boolean' ||
    (d.schema !== 'monsterworld.atlas/v1' && d.schema !== 'monsterworld.atlas/v2') ||
    !modes.some(([m]) => m === d.mode) ||
    typeof d.fur !== 'boolean' ||
    !/^#[0-9a-f]{6}$/i.test(d.color) ||
    typeof d.color !== 'string' ||
    !Number.isFinite(d.mix) ||
    !Number.isFinite(d.gain) ||
    d.mix < 0 ||
    d.mix > 0.9 ||
    d.gain < 0 ||
    d.gain > 1 ||
    !d.edits ||
    Array.isArray(d.edits) ||
    typeof d.edits !== 'object'
  )
    throw Error('造物格式不正确');
  if (d.structure !== undefined) {
    validateShape(d.structure);
    if (d.structure.support && !base.legs) throw Error('此体型无成对足链');
  }
  for (const [code, e] of Object.entries(d.edits)) {
    if (!Object.hasOwn(base.sockets, code)) throw Error('不兼容的安装位');
    validateEdit(code, e);
    if (e.source && catalog.actors.find((o) => o.id === e.source)?.sockets[e.part!] !== base.sockets[code])
      throw Error('无法配对该器官');
  }
  if (d.freeMounts !== undefined) {
    validateFreeMounts(d.freeMounts);
  }
  validateSkinLayers(d.skinLayers);
  validateFurStyle(d.furStyle);
  if (
    !Array.isArray(d.strokes) ||
    d.strokes.length > 150 ||
    d.strokes.some((s) => !Array.isArray(s) || !s.length || s.length > 90 || !s.every(validMark)) ||
    d.strokes.flat().length > 700
  )
    throw Error('无效的绘画数据');
  return d;
}
