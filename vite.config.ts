import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
// From `vitest/config` rather than `vite`, which is the same `defineConfig` with the test
// block typed. One config file either way.
import { defineConfig } from 'vitest/config';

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

/**
 * The WebAssembly runtime the natural voice runs on, served from this origin.
 *
 * Transformers.js would otherwise load it from a CDN, which the content-security policy
 * refuses on purpose: a script source outside this deployment is a hole the policy exists
 * to close. The three files are copied from the installed package into `ort/` at build
 * time, and served from the package in development, so the policy stays at 'self'.
 */
function ortRuntime(): Plugin {
  const sources: Record<string, string> = {
    'ort-wasm-simd-threaded.jsep.mjs': 'node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.mjs',
    'ort-wasm-simd-threaded.jsep.wasm': 'node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.wasm',
    'ort-wasm-simd-threaded.wasm': 'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm',
  };
  const typeOf = (name: string) => (name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript');
  return {
    name: 'ort-runtime',
    generateBundle() {
      for (const [name, from] of Object.entries(sources)) {
        this.emitFile({ type: 'asset', fileName: `ort/${name}`, source: readFileSync(from) });
      }
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const match = /^\/ort\/([^/?]+)/.exec(req.url ?? '');
        const from = match ? sources[match[1]] : undefined;
        if (!from) return next();
        res.setHeader('Content-Type', typeOf(match![1]));
        res.end(readFileSync(from));
      });
    },
  };
}

export default defineConfig({
  // Relative base so the same build serves from a domain root, a GitHub Pages
  // project path, or the local file system without rebuilding.
  base: './',
  plugins: [react(), buildStamp(), ortRuntime()],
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
  test: {
    /*
     * Vitest's default is five seconds, and this suite has tests that build a whole
     * workbook, sweep a sensitivity pack or walk a hundred thousand generated cases. They
     * come in under five seconds on an idle CI runner and over it on a contended laptop —
     * eight of them failed here while passing in CI, and every one passed when run on its
     * own. That is a measurement of the machine, not of the code.
     *
     * A timeout is a liveness guard, not a correctness one: nothing is being asserted less
     * strictly by allowing twenty seconds, and a genuine hang is still caught well inside
     * the nine minutes this job already takes.
     */
    testTimeout: 20_000,
    // The workbook suites build their fixture once in `beforeAll`, which is the slowest
    // single step in the run and had the tighter ten-second default.
    hookTimeout: 30_000,
    /* One event-loop yield after every test, so the reporter's RPC is never starved by a
     * file's accumulated synchronous time. The whole argument is in the file itself. */
    setupFiles: ['./vitest.setup.ts'],
  },
});
