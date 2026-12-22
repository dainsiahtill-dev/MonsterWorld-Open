import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { kernel } from '../packages/wasm-implicit-mesh/src/kernel-bytes.js';
const bytes = readFileSync(new URL('../packages/wasm-implicit-mesh/native/implicit.wasm', import.meta.url));
assert.ok(WebAssembly.validate(kernel));
assert.deepEqual(
  Buffer.from(kernel),
  bytes,
  'Regenerate the byte module with node packages/wasm-implicit-mesh/scripts/kernel.mjs',
);
console.log('WebAssembly module matches native/implicit.wasm');
