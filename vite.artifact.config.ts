import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * Single-file build for publishing as a Claude Artifact.
 *
 * Artifacts run under a strict CSP that blocks every external host, so the page
 * has to be one self-contained document: no separate chunks to fetch, no CSS
 * link. That means giving up the lazy ExcelJS chunk the normal build relies on —
 * `inlineDynamicImports` folds it into the single bundle, so the artifact pays
 * ~940 KB up front that the real deployment defers until the first export.
 *
 * The normal build in vite.config.ts is unchanged and remains authoritative.
 */
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    outDir: 'dist-artifact',
    sourcemap: false,
    cssCodeSplit: false,
    assetsInlineLimit: 100 * 1024,
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
      },
    },
  },
});
