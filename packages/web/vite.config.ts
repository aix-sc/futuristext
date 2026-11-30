import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { resolve } from 'node:path';

// layer.html は「教科書の本体（app/mirai.html）に差し込む層」のビルド用。scripts/assemble.mjs が dist/index.html を組み立てる
export default defineConfig({
  plugins: [vue()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        layer: resolve(__dirname, 'layer.html'),
        contact: resolve(__dirname, 'contact.html'),
        legal: resolve(__dirname, 'legal.html'),
      },
    },
  },
});
