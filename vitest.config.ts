import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// Resolve workspace packages directly to their TS source so tests need no build step.
export const workspaceAlias = {
  '@protosniffer/core': r('./packages/core/src/index.ts'),
  '@protosniffer/transport-memory': r('./packages/transport-memory/src/index.ts'),
  '@protosniffer/transport-ws': r('./packages/transport-ws/src/index.ts'),
  '@protosniffer/sim': r('./packages/sim/src/index.ts'),
  '@protosniffer/host': r('./packages/host/src/index.ts'),
  '@protosniffer/discovery-mdns': r('./packages/discovery-mdns/src/index.ts'),
};

export default defineConfig({
  resolve: { alias: workspaceAlias },
  test: {
    include: ['packages/**/*.{test,spec}.ts'],
    environment: 'node',
    globals: false,
  },
});
