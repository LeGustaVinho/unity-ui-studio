import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@unity-ui-studio/schema': path.resolve(__dirname, 'packages/schema/src/index.ts'),
      '@unity-ui-studio/layout-engine': path.resolve(__dirname, 'packages/layout-engine/src/index.ts'),
    },
  },
  test: {
    include: ['packages/*/tests/**/*.test.ts'],
    environment: 'node',
  },
});
