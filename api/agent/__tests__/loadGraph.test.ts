import { readFileSync, statSync } from 'node:fs';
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

describe('the agent route at module scope', () => {
  it.each(['exceljs', 'fast-formula-parser'])('does not load %s to answer a request', (pkg) => {
    const found = pathTo(ROUTE, pkg);
    expect(
      found,
      found ? `reached through:\n  ${found.map((f) => f.replace(ROOT, '')).join('\n  -> ')}` : '',
    ).toBeNull();
  });

  /*
   * The control, and the reason this is not vacuous: the packages ARE still reachable from
   * the stepper, which is what a stepped run loads on demand. A test that passed because
   * nothing anywhere imported them would be measuring a deleted feature.
   */
  it('still reaches them from the stepper, which is loaded when a run is stepped', () => {
    const stepper = path.join(ROOT, 'api/_lib/agent/stepper.ts');
    expect(pathTo(stepper, 'exceljs')).not.toBeNull();
    expect(pathTo(stepper, 'fast-formula-parser')).not.toBeNull();
  });

  // And the route does still load it — lazily, in the branch that needs it.
  it('loads the stepper and the session on demand rather than never', () => {
    const src = readFileSync(ROUTE, 'utf8');
    expect(src).toMatch(/import\('\.\.\/_lib\/agent\/session\.js'\)/);
    expect(src).toMatch(/import\('\.\.\/_lib\/agent\/stepper\.js'\)/);
  });
});
