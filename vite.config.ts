import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base so the same build serves from a domain root, a GitHub Pages
  // project path, or the local file system without rebuilding.
  base: './',
  plugins: [react()],
  build: {
    outDir: 'dist',
    sourcemap: true,
    // ExcelJS is a deliberate ~940 KB lazy chunk, fetched on first export only.
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      output: {
        manualChunks: {
          // ExcelJS is ~900 KB and is only needed on the export stage.
          exceljs: ['exceljs'],
        },
      },
    },
  },
  server: {
    port: 5173,
  },
});
