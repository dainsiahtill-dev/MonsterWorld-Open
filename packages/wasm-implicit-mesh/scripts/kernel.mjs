import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const wasm = new URL('native/implicit.wasm', root);
if (process.argv.includes('--compile')) {
  const cc = process.env.WASM_CC || 'clang';
  const args = /zig(?:\.exe)?$/i.test(cc) ? ['cc'] : [];
  const exports = ['sample_balls', 'count_triangles', 'polygonize', '__heap_base'];
  args.push(
    '--target=wasm32-freestanding',
    '-O3',
    '-nostdlib',
    '-ffreestanding',
    '-fno-builtin',
    '-ffp-contract=off',
    '-Wl,--no-entry',
    ...exports.map((name) => '-Wl,--export=' + name),
    '-Wl,--export-memory',
    '-Wl,--strip-all',
    '-o',
    fileURLToPath(wasm),
    fileURLToPath(new URL('native/implicit.c', root)),
  );
  const result = spawnSync(cc, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
} else {
  const binary = readFileSync(wasm);
  if (!WebAssembly.validate(binary)) throw new Error('Invalid implicit.wasm');
  writeFileSync(
    new URL('src/kernel-bytes.js', root),
    'export const kernel = Uint8Array.from(atob(' +
      JSON.stringify(binary.toString('base64')) +
      '), c => c.charCodeAt(0));\n',
  );
}
