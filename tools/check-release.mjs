// A release must stand alone, including its textures and binary buffers.
import { readFileSync as read, readdirSync as list, lstatSync as stat, existsSync } from 'node:fs';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
const allowed = new Set([
  '.gitattributes',
  '.gitignore',
  '.github',
  'apps',
  'packages',
  'tools',
  'tests',
  'public',
  'docs',
  'examples',
  'README.md',
  'LICENSE',
  'NOTICE.md',
  'CONTRIBUTING.md',
  'package.json',
  'pnpm-lock.yaml',
  'tsconfig.json',
  'vite.config.mjs',
  'index.html',
]);
const blocked =
  /^[a-z]:[\\/]|(?:^|["' (])(?:file:\/\/|[a-z]:[\\/])|\b(?:github_pat_[\w]+|ghp_[\w]{20,})|BEGIN (?:RSA )?PRIVATE KEY|\.\.[\\/]\.\.[\\/]\.\.[\\/]\.\.[\\/]\.\.[\\/]/im;
const files = [];
function walk(dir) {
  for (const name of list(dir)) {
    if (dir === '.' && ['node_modules', '.git', '.cache', 'dist'].includes(name)) continue;
    const file = dir + '/' + name;
    assert.ok(dir !== '.' || allowed.has(name), 'Review root path ' + file);
    assert.ok(
      !stat(file).isSymbolicLink() && !/^(?:\.env|node_modules|\.git$)/.test(name),
      'Nonportable path ' + file,
    );
    if (stat(file).isDirectory()) {
      walk(file);
      continue;
    }
    assert.ok(
      !/\.(?:blend\d*|zip|tar|pem|key|pfx|bak|log|exe|cmd)$/i.test(name),
      'Unexpected file ' + file,
    );
    if (/\.(ts|js|mjs|md|json|yaml|svg|html|css|c)$/.test(file) && !file.endsWith('/check-release.mjs')) {
      const text = read(file, 'utf8');
      assert.ok(!blocked.test(text), 'Local path or token in ' + file);
      if (/\.(ts|js|mjs|html)$/.test(name))
        assert.ok(
          !/creator-assets|rigblocks|spore-compat|original-action-transforms|wild-world-cocos|original-npc-ranges/i.test(
            text,
          ),
          'Private source dependency ' + file,
        );
    }
    if (file.endsWith('.bin')) {
      const part = file.startsWith('./public/species/parts/');
      const allow = part
        ? /^\.\/public\/species\/parts\/[0-9a-f]{32}\.bin$/
        : /^\.\/public\/species\/[CFN]\d{3}\.bin$/;
      assert.ok(allow.test(file), 'Unexpected binary ' + file);
      const bytes = gunzipSync(read(file), { maxOutputLength: 33554432 });
      assert.equal(bytes.toString('ascii', 0, 4), part ? 'MDP1' : 'MWD1');
      const header = bytes.toString('utf8', 8, 8 + bytes.readUInt32LE(4));
      assert.ok(
        !blocked.test(header) && !/https?:|\.blend|spore|original-action/i.test(header),
        'Review document metadata ' + file,
      );
      const info = JSON.parse(header);
      if (!part) assert.equal(file, './public/species/' + info.id + '.bin');
    }
    if (file.endsWith('.glb')) {
      const b = read(file);
      assert.equal(b.toString('ascii', 0, 4), 'glTF');
      assert.equal(b.readUInt32LE(8), b.length);
      const json = JSON.parse(b.toString('utf8', 20, 20 + b.readUInt32LE(12)));
      assert.ok(
        [...(json.images || []), ...json.buffers].every((v) => !v.uri),
        'External GLB resources',
      );
    }
    if (file.endsWith('.wasm')) assert.ok(WebAssembly.validate(read(file)));
    files.push(file);
  }
}
walk('.');
assert.equal(files.filter((p) => p.endsWith('.bin')).length, 589);
assert.equal(files.filter((p) => p.startsWith('./public/species/parts/')).length, 388);
assert.equal(files.filter((p) => p.endsWith('.glb')).length, 6);
assert.ok(existsSync('LICENSE') && existsSync('NOTICE.md'));
console.log('Release checks passed for', files.length, 'files');
