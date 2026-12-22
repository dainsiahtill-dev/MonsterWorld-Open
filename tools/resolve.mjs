import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
const base = new URL('../packages/', import.meta.url);
registerHooks({
  resolve(id, ctx, next) {
    if (!ctx.parentURL || !(id.startsWith('@monster-world/') || id.startsWith('.'))) return next(id, ctx);
    const url = id.startsWith('@monster-world/')
      ? new URL(id.replace(/^@monster-world\/([^/]+)\//, '$1/src/'), base)
      : new URL(id, ctx.parentURL);
    if (existsSync(url)) return next(url.href, ctx);
    const file = new URL(url.href.replace(/(\.js)?$/, '.ts'));
    return next(existsSync(file) ? file.href : id, ctx);
  },
});
