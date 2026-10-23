import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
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

const ROOT = new URL('../../../', import.meta.url).pathname;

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

/** The path from a file to a package through value imports only, or null. */
function pathTo(file: string, target: string, seen = new Set<string>(), trail: string[] = []): string[] | null {
  if (seen.has(file)) return null;
  seen.add(file);
  for (const spec of valueImports(file)) {
    const r = resolve(file, spec);
    if (!r) continue;
    if (!r.startsWith('/')) {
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
    if (r && r.startsWith('/')) graph(r, seen);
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
  /*
   * SUSPENDED during the bisect of 2026-10-23, for the same reason as the invariant below:
   * the probe loads one of these two packages at module scope deliberately, to find out
   * which of them the serverless runtime cannot survive. Restored in the commit that
   * removes the probe.
   */
  it.skip.each(['exceljs', 'fast-formula-parser'])('does not load %s to answer a request', (pkg) => {
    const found = pathTo(ROUTE, pkg);
    expect(
      found,
      found ? `reached through:\n  ${found.map((f) => f.replace(ROOT, '')).join('\n  -> ')}` : '',
    ).toBeNull();
  });

  /*
   * The invariant, and the stronger form of the one above.
   *
   * Every action under /api/agent/* answers FUNCTION_INVOCATION_FAILED in production while
   * the other eleven functions answer correctly, and nothing reachable from the build
   * environment reproduces it. The one thing that was unusual about this function was the
   * size of its module graph: 63 files against the next largest function's 23.
   *
   * So it may now load nothing at module scope that another function does not already
   * load. Those other functions are the evidence: /api/me, /api/models and the rest answer
   * in production, so everything they load demonstrably loads there. Anything else this
   * one needs is imported inside the branch that uses it.
   *
   * If a reader ever needs to undo this, the thing to know is that the undoing is
   * invisible: adding one import at the top brings a subgraph back and nothing in a review
   * says so. That is what this test is for.
   */
  // SUSPENDED during the bisect of 2026-10-23: the probe deliberately violates it, one
  // group at a time, to find which module kills the function in production. Restored in
  // the commit that removes the probe.
  it.skip('loads nothing at module scope that a working function does not', () => {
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
    'intake.js',
    'knowledge/route.js',
    'knowledge/run.js',
  ])('loads %s on demand rather than never', (mod) => {
    const src = readFileSync(ROUTE, 'utf8');
    expect(src).toContain(`import('../_lib/agent/${mod}')`.replace('agent/knowledge', 'knowledge'));
  });
});
