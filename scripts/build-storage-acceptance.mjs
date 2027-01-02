import { build } from 'vite';
import { resolve } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';

const source = resolve(process.argv[2] || '.');
const output = resolve(process.argv[3] || 'dist/storage-acceptance/current');
const entry = resolve('apps/web-e2e/acceptance/storage-entry.js');
await build({
  configFile: false,
  root: source,
  publicDir: false,
  base: './',
  resolve: {
    alias: [
      {
        find: '@acceptance',
        replacement: resolve(source, 'packages/drawnix/src'),
      },
      {
        find: /^@aitu\/utils$/,
        replacement: resolve(source, 'packages/utils/src/index.ts'),
      },
      {
        find: '@aitu/utils/security',
        replacement: resolve(source, 'packages/utils/src/security/index.ts'),
      },
    ],
  },
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    target: 'esnext',
    outDir: output,
    emptyOutDir: true,
    rollupOptions: { input: entry, output: { entryFileNames: 'harness.js' } },
  },
});
await mkdir(output, { recursive: true });
await writeFile(
  resolve(output, 'index.html'),
  '<!doctype html><html><head><meta charset="utf-8"><title>Storage acceptance</title></head><body><script type="module" src="./harness.js"></script></body></html>'
);
