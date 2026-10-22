import { execFileSync } from 'node:child_process';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/**
 * A static file saying which commit this build is.
 *
 * Written because there was no way to tell, from outside, whether a deployment had
 * happened. The only signal available was the hashed name of the client bundle — and a
 * change to `api/` alone leaves that bundle byte-identical, so the hash cannot move
 * whether the deploy landed or not. A change was merged, the production symptom did not
 * move, and the two readings — "the change is wrong" and "the change is not deployed" —
 * could not be told apart. That is not a measurement.
 *
 * It is a static asset, not a route: the project sits exactly on its plan's twelve-function
 * ceiling, and a file in the bundle costs none. It also answers while every function on the
 * deployment is failing, which is precisely when the question gets asked.
 *
 * The sha is the deployment's own, from Vercel at build time, with the local checkout as a
 * fallback so a local build says something true rather than nothing.
 */
function buildStamp(): Plugin {
  return {
    name: 'build-stamp',
    apply: 'build',
    generateBundle() {
      const sha =
        process.env.VERCEL_GIT_COMMIT_SHA ??
        (() => {
          try {
            return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
          } catch {
            // A build from a tarball with no git and no Vercel. Honest about not knowing.
            return null;
          }
        })();
      this.emitFile({
        type: 'asset',
        fileName: 'build.json',
        source: JSON.stringify(
          {
            commit: sha,
            builtAt: new Date().toISOString(),
            // Where it was built, so a local build is never mistaken for a deployment.
            on: process.env.VERCEL ? 'vercel' : 'local',
          },
          null,
          2,
        ),
      });
    },
  };
}

export default defineConfig({
  // Relative base so the same build serves from a domain root, a GitHub Pages
  // project path, or the local file system without rebuilding.
  base: './',
  plugins: [react(), buildStamp()],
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
