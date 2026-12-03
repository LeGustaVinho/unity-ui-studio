import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@unity-ui-studio/schema': path.resolve(__dirname, '../schema/src/index.ts'),
      '@unity-ui-studio/layout-engine': path.resolve(
        __dirname,
        '../layout-engine/src/index.ts'
      ),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:4173',
        changeOrigin: true,
      },
      '/ws': {
        target: 'ws://localhost:4173',
        ws: true,
      },
    },
  },
});
