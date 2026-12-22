import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

/*
 * Running a TypeScript entry point from a build script, on every platform the repo is used on.
 *
 * These scripts used to shell out to `npx tsx <entry>`, which works on the Linux runner and
 * fails on Windows twice over. `npx` there is `npx.cmd`, which `spawnSync` will not resolve
 * without an extension; naming it `npx.cmd` then fails with EINVAL, because since the
 * BatBadBut fix (CVE-2024-27980) Node refuses to spawn a .cmd at all unless `shell: true` —
 * and passing an argument array with `shell: true` is itself deprecated (DEP0190), since the
 * arguments are concatenated rather than escaped.
 *
 * None of that is necessary. tsx's command line is an ordinary ESM file, so it is resolved
 * and handed to the node already running this script: no shell, nothing to quote, and one
 * process fewer than npx. The audits this unblocks are the ones standing in for CI whenever
 * the hosted runners are unavailable, so they have to run where the developer is.
 */
const TSX_CLI = createRequire(import.meta.url).resolve('tsx/cli');

/** The entry's stdout, as `npx tsx <entry>` would have returned it. */
export function runTs(entry, options = {}) {
  return execFileSync(process.execPath, [TSX_CLI, entry], {
    encoding: 'utf8',
    cwd: process.cwd(),
    ...options,
  });
}

/** The argv a child process needs to run tsx itself, for callers that spawn their own. */
export function tsxArgv(...args) {
  return [TSX_CLI, ...args];
}

/*
 * The working directory, written the one way a module specifier can carry it.
 *
 * Several audits generate a TypeScript file in a temp directory and import the engine from it
 * by absolute path. On Windows `process.cwd()` is `C:\\Users\\...`, and dropped into generated
 * source inside quotes those backslashes are escape characters: the path arrives as
 * `C:UsersRoger...` and the import fails on a file nobody can find. Forward slashes resolve
 * on every platform and survive being written into source.
 */
export const CWD = process.cwd().replace(/\\/g, '/');

/*
 * A package's command line, found through its manifest.
 *
 * `require.resolve('vite/bin/vite.js')` does not work: vite's package.json declares an `exports`
 * map, and a path outside that map is refused however real the file is. The manifest itself is
 * exported, so the bin entry is read from there and joined to the package's own directory.
 */
export function binOf(pkgName) {
  const require_ = createRequire(import.meta.url);
  const manifest = require_.resolve(`${pkgName}/package.json`);
  const { bin } = require_(manifest);
  const entry = typeof bin === 'string' ? bin : bin?.[pkgName];
  if (!entry) throw new Error(`${pkgName} declares no bin entry to run`);
  return new URL(entry, pathToFileURL(manifest)).pathname.replace(/^\/(?=[A-Za-z]:)/, '');
}

/*
 * npm itself, for a script that needs to run another npm script.
 *
 * `npm` on Windows is `npm.cmd` and hits the same refusal as `npx`. npm sets `npm_execpath` to
 * its own CLI for exactly this purpose, so a child can re-invoke the same npm that started it
 * rather than whichever one is on PATH.
 */
export function npmArgv(...args) {
  const cli = process.env.npm_execpath;
  if (!cli) throw new Error('npm_execpath is unset: run this through an npm script, not directly');
  return [cli, ...args];
}
