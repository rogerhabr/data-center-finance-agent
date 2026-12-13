import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * What this function loads before it answers anything.
 *
 * Every action under `/api/agent/*` answers FUNCTION_INVOCATION_FAILED in production —
 * the function dies before the handler runs, including on an action the handler does not
 * have — and nothing reachable from the build environment reproduces it. This route is
 * the only entry point in the project that reaches ExcelJS or fast-formula-parser, which
 * makes its module graph the one thing about it that is unusual.
 *
 * So the graph is pinned. Creating a run, reading one, steering it, deciding a gate,
 * cancelling, conversing, extracting and taking a brief must not pay to load a spreadsheet
 * writer and a formula evaluator, and a `import` added at the top of the route is how that
 * silently comes back: there is nothing in a review that makes a transitive edge visible.
 *
 * `import type` is erased and cannot drag a package in, so only value imports count — which
 * is the distinction that found the edge in the first place. Seven of the route's imports
 * appeared to reach ExcelJS and six of them were types.
 */

/*
 * `fileURLToPath`, not `.pathname`. On Windows a file URL's pathname is `/C:/Users/…`,
 * with a leading slash before the drive letter, and joining that onto anything produces a
 * path the filesystem resolves against the working directory — `C:\C:\Users\…`. Every one
 * of these fourteen checks died on that, which nobody saw because CI is Linux.
 */
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

function valueImports(file: string): string[] {
  const src = readFileSync(file, 'utf8');
  const out: string[] = [];
  for (const m of src.matchAll(/^import\s+(?!type\s)([\s\S]*?)from '([^']+)';/gm)) out.push(m[2]);
  for (const m of src.matchAll(/^import '([^']+)';/gm)) out.push(m[1]);
  return out;
}

function resolve(from: string, spec: string): string | null {
  if (!spec.startsWith('.')) return spec;
  const p = path.resolve(path.dirname(from), spec).replace(/\.js$/, '.ts');
  if (statSync(p, { throwIfNoEntry: false })) return p;
  if (statSync(`${p}.ts`, { throwIfNoEntry: false })) return `${p}.ts`;
  return null;
}

/**
 * Whether `resolve` handed back a file on disk or a bare package name.
 *
 * It was `startsWith('/')`, which is only true of an absolute path on a POSIX filesystem.
 * On Windows every resolved file is `C:\…`, so each one was read as a package name, the
 * walk never descended, and the control test — the one proving none of this is vacuous —
 * reported that the stepper cannot reach ExcelJS.
 */
const isFile = (r: string): boolean => path.isAbsolute(r);

/** The path from a file to a package through value imports only, or null. */
function pathTo(file: string, target: string, seen = new Set<string>(), trail: string[] = []): string[] | null {
  if (seen.has(file)) return null;
  seen.add(file);
  for (const spec of valueImports(file)) {
    const r = resolve(file, spec);
    if (!r) continue;
    if (!isFile(r)) {
      if (r === target) return [...trail, file, r];
      continue;
    }
    const deeper = pathTo(r, target, seen, [...trail, file]);
    if (deeper) return deeper;
  }
  return null;
}

const ROUTE = path.join(ROOT, 'api/agent/[action].ts');

/** Everything a file pulls in at module scope, transitively, value imports only. */
function graph(file: string, seen = new Set<string>()): Set<string> {
  if (seen.has(file)) return seen;
  seen.add(file);
  for (const spec of valueImports(file)) {
    const r = resolve(file, spec);
    if (r && isFile(r)) graph(r, seen);
    else if (r) seen.add(`pkg:${r}`);
  }
  return seen;
}

/** The deployed functions: every .ts under api/ that is not shared code or a test. */
function functionFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === '_lib' || e.name === '__tests__') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...functionFiles(p));
    else if (e.name.endsWith('.ts')) out.push(p);
  }
  return out;
}

describe('the agent route at module scope', () => {
  it.each(['exceljs', 'fast-formula-parser'])('does not load %s to answer a request', (pkg) => {
    const found = pathTo(ROUTE, pkg);
    expect(
      found,
      found ? `reached through:\n  ${found.map((f) => f.replace(ROOT, '')).join('\n  -> ')}` : '',
    ).toBeNull();
  });

  /*
   * The invariant, and the stronger form of the one above.
   *
   * It is kept for what it is worth rather than for what it was introduced to do. It was
   * added while /api/agent/* was answering FUNCTION_INVOCATION_FAILED in production, on the
   * theory that the size of this function's module graph was the cause — 63 files against
   * the next largest function's 23. It was not. The cause was `ERR_MODULE_NOT_FOUND` on
   * extensionless relative imports, which `src/__tests__/nodeEsm.test.ts` now rules out
   * repository-wide, and this property neither caused nor cured it.
   *
   * What it is still good for: an action that reads a run should not pay to load the agent,
   * the document reader and the knowledge base to do it, and that is the kind of regression
   * nothing in a review catches, because adding one import at the top brings a whole
   * subgraph back silently.
   *
   * What it is not good for: evidence that this function works. It says what loads, not
   * that anything resolves at runtime — and during the outage it passed throughout.
   */
  it('loads nothing at module scope that a working function does not', () => {
    const others = new Set<string>();
    for (const f of functionFiles(path.join(ROOT, 'api'))) {
      if (f === ROUTE) continue;
      for (const x of graph(f)) others.add(x);
    }
    const unique = [...graph(ROUTE)]
      .filter((x) => x !== ROUTE && !others.has(x))
      .map((x) => x.replace(ROOT, ''));
    expect(unique, `only this function loads:\n  ${unique.join('\n  ')}`).toEqual([]);
  });

  /*
   * The control, and the reason none of this is vacuous: the packages ARE still reachable
   * from the stepper, which a stepped run loads on demand. A test that passed because
   * nothing anywhere imported them would be measuring a deleted feature.
   */
  it('still reaches them from the stepper, which is loaded when a run is stepped', () => {
    const stepper = path.join(ROOT, 'api/_lib/agent/stepper.ts');
    expect(pathTo(stepper, 'exceljs')).not.toBeNull();
    expect(pathTo(stepper, 'fast-formula-parser')).not.toBeNull();
  });

  // And the route does still load them — lazily, in the branches that need them.
  it.each([
    'session.js',
    'stepper.js',
    'runStore.js',
    'anthropic.js',
    'converse.js',
    'extract.js',
    'converseIntake.js',
    'knowledge/route.js',
    'knowledge/run.js',
  ])('loads %s on demand rather than never', (mod) => {
    const src = readFileSync(ROUTE, 'utf8');
    expect(src).toContain(`import('../_lib/agent/${mod}')`.replace('agent/knowledge', 'knowledge'));
  });
});
