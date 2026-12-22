import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
const packages = fileURLToPath(new URL('./packages/', import.meta.url)).replaceAll('\\', '/');
export default defineConfig({
  base: './',
  server: { port: 3018, strictPort: true },
  preview: { port: 4018 },
  resolve: { alias: [{ find: /^@monster-world\/([^/]+)\//, replacement: packages + '$1/src/' }] },
  build: { target: 'es2022', chunkSizeWarningLimit: 850 },
});
