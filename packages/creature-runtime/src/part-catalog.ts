import * as T from 'three';
import type { Catalog, Packet } from './actors';
import { buildPartTemplate, type PartTemplate } from './free-mount';
import { terminalRoleLabel } from './limb-taxonomy';

export type PartAssemblyRule = 'body-archetype' | 'head-socket' | 'limb-terminal' | 'surface-organ';

export interface CatalogPart286 {
  readonly code: string;
  readonly name: string;
  readonly category: string;
  readonly rule: PartAssemblyRule;
  readonly donorId: string;
  readonly donorName: string;
  readonly detailTag: string;
}

const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);

export function assemblyRuleFor(partCode: string): PartAssemblyRule {
  const c = partCode[0];
  if (c === 'B') return 'body-archetype';
  if (c === 'H') return 'head-socket';
  if (c === 'L') return 'limb-terminal';
  return 'surface-organ';
}

/**
 * Build the complete 286-part master catalog from `public/species/index.json`, ensuring
 * every single part code across all 12 categories has a deterministic canonical donor species
 * and a clear, anatomically sensible assembly rule.
 */
export function buildCatalog286(catalog: Catalog): CatalogPart286[] {
  const entries: CatalogPart286[] = [];
  for (const [code, info] of Object.entries(catalog.parts)) {
    // Prefer a donor that exposes this part in sockets, else first actor listing this part
    const donor =
      catalog.actors.find((a) => a.sockets[code]) ??
      catalog.actors.find((a) => a.parts.includes(code));
    if (!donor) continue;
    const rule = assemblyRuleFor(code);
    const detailTag =
      rule === 'body-archetype'
        ? '躯干原型'
        : rule === 'head-socket'
          ? '头部替换(子件随迁)'
          : rule === 'limb-terminal'
            ? `肢端·${terminalRoleLabel(code)}`
            : '体表自由装配';
    entries.push({
      code,
      name: info.name,
      category: info.category,
      rule,
      donorId: donor.id,
      donorName: donor.name,
      detailTag,
    });
  }
  return entries.sort((a, b) => a.code.localeCompare(b.code));
}

/**
 * Extract a standalone local-space PartTemplate for a baked `A*` / `D*` part that lacks an
 * `MDP1` key (stored inside `slot === 0 && i >= coreCount`, typically `region === 3`).
 * Groups connected non-core patch triangles closest to the node's anchor matrix so the part
 * becomes independently removable, scalable, rotatable, and mountable on any creature.
 */
export function extractBakedPatchTemplate(
  donor: Packet,
  partCode: string,
  morphGain?: number,
): PartTemplate {
  const h = donor.header;
  const nodeIdx = h.nodes.findIndex((n) => n.part === partCode);
  if (nodeIdx < 0) throw Error(`供体 ${h.id} 中找不到节点 ${partCode}`);
  const node = h.nodes[nodeIdx]!;
  const pivot = V(node.matrix[3]!, node.matrix[7]!, node.matrix[11]!);
  const coreCount = h.surface.coreCount;

  // 1. Collect candidate triangles in patch:r3 (non-core slot 0, region 3 — baked armor/boss plates)
  const r3Tris: number[] = [];
  const anyPatchTris: number[] = [];
  for (let i = 0; i < h.lod0Count; i += 3) {
    const i0 = donor.index[i]!,
      i1 = donor.index[i + 1]!,
      i2 = donor.index[i + 2]!;
    if (i0 >= coreCount && donor.slot[i0] === 0 && donor.slot[i1] === 0 && donor.slot[i2] === 0) {
      anyPatchTris.push(i0, i1, i2);
      if (donor.regions[i0] === 3 || donor.regions[i1] === 3 || donor.regions[i2] === 3) {
        r3Tris.push(i0, i1, i2);
      }
    }
  }

  let sourceTris = r3Tris.length ? r3Tris : anyPatchTris;
  let chosenTris: number[] = [];

  if (sourceTris.length) {
    // Partition candidate triangles into connected components via shared vertices (Union-Find)
    const parent = new Map<number, number>();
    const find = (x: number): number => {
      let r = x;
      while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!;
      while (parent.has(x) && parent.get(x) !== r) {
        const next = parent.get(x)!;
        parent.set(x, r);
        x = next;
      }
      return r;
    };
    const unite = (a: number, b: number) => {
      const ra = find(a),
        rb = find(b);
      if (ra !== rb) parent.set(ra, rb);
    };
    for (let t = 0; t < sourceTris.length; t += 3) {
      const a = sourceTris[t]!,
        b = sourceTris[t + 1]!,
        c = sourceTris[t + 2]!;
      if (!parent.has(a)) parent.set(a, a);
      if (!parent.has(b)) parent.set(b, b);
      if (!parent.has(c)) parent.set(c, c);
      unite(a, b);
      unite(b, c);
    }

    const comps = new Map<number, { tris: number[]; center: T.Vector3; count: number }>();
    for (let t = 0; t < sourceTris.length; t += 3) {
      const a = sourceTris[t]!,
        b = sourceTris[t + 1]!,
        c = sourceTris[t + 2]!;
      const root = find(a);
      let comp = comps.get(root);
      if (!comp) {
        comp = { tris: [], center: V(), count: 0 };
        comps.set(root, comp);
      }
      comp.tris.push(a, b, c);
      comp.center.x += donor.positions[3 * a]! + donor.positions[3 * b]! + donor.positions[3 * c]!;
      comp.center.y += donor.positions[3 * a + 1]! + donor.positions[3 * b + 1]! + donor.positions[3 * c + 1]!;
      comp.center.z += donor.positions[3 * a + 2]! + donor.positions[3 * b + 2]! + donor.positions[3 * c + 2]!;
      comp.count += 3;
    }

    // Select the connected component whose centroid is nearest to the DocumentMount anchor
    let bestComp: { tris: number[]; center: T.Vector3 } | undefined;
    let bestDist = Infinity;
    for (const comp of comps.values()) {
      comp.center.divideScalar(Math.max(1, comp.count));
      const d = comp.center.distanceToSquared(pivot);
      if (d < bestDist) {
        bestDist = d;
        bestComp = comp;
      }
    }
    if (bestComp) chosenTris = bestComp.tris;
  }

  // Fallback: if a baked boss part has no separate patch:r3 vertices, sample local surface shell around pivot
  if (!chosenTris.length) {
    const rMax = Math.max(0.16, h.span * 0.22);
    const rMaxSq = rMax * rMax;
    const p = V();
    for (let i = 0; i < h.lod0Count; i += 3) {
      const i0 = donor.index[i]!,
        i1 = donor.index[i + 1]!,
        i2 = donor.index[i + 2]!;
      p.set(
        (donor.positions[3 * i0]! + donor.positions[3 * i1]! + donor.positions[3 * i2]!) / 3,
        (donor.positions[3 * i0 + 1]! + donor.positions[3 * i1 + 1]! + donor.positions[3 * i2 + 1]!) / 3,
        (donor.positions[3 * i0 + 2]! + donor.positions[3 * i1 + 2]! + donor.positions[3 * i2 + 2]!) / 3,
      );
      if (p.distanceToSquared(pivot) <= rMaxSq) {
        chosenTris.push(i0, i1, i2);
      }
    }
  }

  if (!chosenTris.length) throw Error(`无法从 ${h.id} 提取烘焙零件 ${partCode}`);

  // Remap extracted vertices into a compact local-space BufferGeometry centered on anchor/centroid
  const vertMap = new Map<number, number>();
  const vertList: number[] = [];
  for (const vi of chosenTris) {
    if (!vertMap.has(vi)) {
      vertMap.set(vi, vertList.length);
      vertList.push(vi);
    }
  }

  const nVerts = vertList.length;
  const pos = new Float32Array(nVerts * 3);
  const norm = new Float32Array(nVerts * 3);
  const col = new Float32Array(nVerts * 3);
  const surf = new Float32Array(nVerts * 2);
  const centroid = V();
  const avgNorm = V();

  for (let j = 0; j < nVerts; j++) {
    const i = vertList[j]!;
    centroid.x += donor.positions[3 * i]!;
    centroid.y += donor.positions[3 * i + 1]!;
    centroid.z += donor.positions[3 * i + 2]!;
    avgNorm.x += donor.normals[3 * i]!;
    avgNorm.y += donor.normals[3 * i + 1]!;
    avgNorm.z += donor.normals[3 * i + 2]!;
  }
  centroid.divideScalar(nVerts);
  const anchor = centroid.distanceTo(pivot) < h.span * 0.35 ? pivot : centroid;
  const ratio = morphGain !== undefined ? T.MathUtils.clamp(1 + (morphGain - node.gain) * 0.4, 0.6, 1.6) : 1;

  let extent = 0;
  const p = V();
  for (let j = 0; j < nVerts; j++) {
    const i = vertList[j]!;
    p.fromArray(donor.positions, 3 * i).sub(anchor).multiplyScalar(ratio);
    extent = Math.max(extent, p.length());
    p.toArray(pos, 3 * j);
    for (let k = 0; k < 3; k++) {
      norm[3 * j + k] = donor.normals[3 * i + k]!;
      col[3 * j + k] = (donor.pigment[4 * i + k]! / 255) ** 2.2;
    }
    surf[2 * j] = donor.regions[i]!;
    surf[2 * j + 1] = donor.pigment[4 * i + 3]! / 255;
  }

  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new T.BufferAttribute(norm, 3));
  geo.setAttribute('color', new T.BufferAttribute(col, 3));
  geo.setAttribute('mwSurface', new T.BufferAttribute(surf, 2));
  geo.setIndex(chosenTris.map((vi) => vertMap.get(vi)!));
  geo.computeBoundingBox();
  const box = geo.boundingBox!;
  const axis = avgNorm.lengthSq() > 1e-6 ? avgNorm.normalize() : V(0, 1, 0);

  return {
    geometry: geo,
    axis,
    extent: Math.max(0.04, extent),
    widthX: Math.max(0.04, box.max.x - box.min.x),
    defaultGain: node.gain,
    slotIndex: nodeIdx + 1,
    hasMorphChannel: false,
  };
}

/**
 * Universal part template builder supporting ALL 250 non-body parts:
 * - 227 standalone MDP1 parts (H, L, M, V, S, K, T, W, G, 21 D, 20 A) via buildPartTemplate
 * - 23 baked patch:r3 parts (11 A + 12 D) via connected-component extraction
 */
export function buildUniversalPartTemplate(
  donor: Packet,
  partCode: string,
  morphGain?: number,
  preferredSlot?: number,
): PartTemplate {
  const hasSlotVerts = donor.header.nodes.some(
    (n, idx) => n.part === partCode && donor.slot.includes(idx + 1),
  );
  if (hasSlotVerts) {
    return buildPartTemplate(donor, partCode, morphGain, preferredSlot);
  }
  return extractBakedPatchTemplate(donor, partCode, morphGain);
}

/**
 * Extended socket discovery unlocking multi-pair groups (`slots.length > 2` like V09 8-eyes,
 * multi-plate armor A*, segmented appendages S*) without breaking legacy `available(a)`.
 */
export function availableAllSocketGroups(a: Packet): { code: string; indices: number[]; multiPair: boolean }[] {
  const h = a.header;
  const present = new Set(a.slot);
  const groups = new Map<string, number[]>();
  for (const [j, m] of h.nodes.entries()) {
    if (m.part[0] === 'B') continue;
    const s = j + 1;
    if (!present.has(s)) continue;
    const arr = groups.get(m.part) ?? [];
    arr.push(s);
    groups.set(m.part, arr);
  }
  return [...groups.entries()].map(([code, indices]) => ({
    code,
    indices: indices.sort((x, y) => h.nodes[x - 1]!.matrix[3]! - h.nodes[y - 1]!.matrix[3]!),
    multiPair: indices.length > 2,
  }));
}

/** Derive procedural DIY proportion presets for all 36 body archetypes (`B01`–`B36`). */
export function bodyArchetypeDiyProportions(
  partCode: string,
  donor?: { legs: number; family: string },
): { length: number; height: number; lift: number; stance: number; legs?: number } {
  const n = Number(partCode.slice(1)) || 1;
  // Deterministic species-family-aligned body proportions across all 36 archetypes
  const elongated = new Set([6, 17, 23, 27, 28, 36]).has(n);
  const compact = new Set([3, 9, 13, 16, 18, 20, 25, 31, 33, 34]).has(n);
  const tall = new Set([1, 7, 8, 32]).has(n);
  const wide = new Set([2, 11, 12, 15, 18, 30, 33, 35]).has(n);
  return {
    length: elongated ? 1.46 : compact ? 0.82 : 1.08,
    height: tall ? 1.24 : compact ? 0.82 : 1.0,
    lift: tall ? 0.22 : elongated ? 0.08 : -0.05,
    stance: wide ? 1.28 : tall ? 0.85 : 1.0,
    ...(donor && [1, 2, 4, 6, 8].includes(donor.legs) ? { legs: donor.legs } : {}),
  };
}
