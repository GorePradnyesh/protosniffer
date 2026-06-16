import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// Resolve workspace packages to TS source (no build step), and proxy the host
// endpoints during `vite dev` so the app can always talk to a same-origin "/ws".
export default defineConfig({
  resolve: {
    alias: {
      '@protosniffer/core': r('../../packages/core/src/index.ts'),
      '@protosniffer/transport-ws/client': r('../../packages/transport-ws/src/client.ts'),
    },
  },
  server: {
    proxy: {
      '/ws': { target: 'ws://localhost:8080', ws: true },
      '/info': { target: 'http://localhost:8080' },
    },
  },
  build: { outDir: 'dist', emptyOutDir: true },
});
