// Does the CI gate that decides whether to run flex-parity decide correctly?
//
// The `changes` job in .github/workflows/ci.yml skips flex-parity when nothing it depends
// on changed. The saving is modest — see the measurement in that file, which corrects the
// single-run figure this gate was originally built on — but the failure mode is not: a
// gate that stops matching runs nothing and reports success, which looks exactly like a
// repository where parity never breaks. The weekly unconditional run bounds that at one
// week; this bounds it at one test run.
//
// The dependency list is read out of the workflow rather than restated here. A second copy
// would diverge from the first, and the point of this test is to catch divergence.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const WORKFLOW = '.github/workflows/ci.yml';

/*
 * Line endings normalised, because every assertion below is a regex with `\n` in it and
 * git hands this file out as CRLF on Windows. What is being tested is what the workflow
 * says, never how its lines happen to end — and the difference failed the whole file on a
 * Windows checkout while passing on Linux CI, which is the least useful place for a test
 * to disagree with itself.
 */
const workflow = readFileSync(WORKFLOW, 'utf8').replace(/\r\n/g, '\n');

// The pattern the gate greps the changed-file list against. Pulled from the workflow text,
// and this throws rather than skipping if the step has moved: a test that quietly stops
// looking is the thing being guarded against. The step is the `flag parity '<pattern>'`
// call since the three-flag rewrite; before that it was an inline `grep -qE`.
function dependencyPattern(): RegExp {
  const line = workflow.match(/flag parity '(\^\([^']+\))'/);
  if (!line) {
    throw new Error(
      `could not find the dependency pattern in ${WORKFLOW}. If the filter step was ` +
        `rewritten, update this test to match — do not delete it, because the gate it ` +
        `guards fails silently.`,
    );
  }
  return new RegExp(line[1]);
}

// Each case is one path, because a case touching two listed paths cannot show which one
// matched. An earlier version of this suite used real commits from the history; six of the
// patterns could be deleted one at a time and it still passed, because every commit it
// tested touched several of them at once.
const RUNS: readonly string[] = [
  'src/engine/model.ts',
  'src/engine/fuzz/invariants.ts',
  'src/excel/workbook.ts',
  'src/excel/cells.ts',
  'src/state.ts',
  'scripts/flex-parity/build.ts',
  'scripts/flex-parity/recalc-lo.ts',
  'package-lock.json',
  '.github/workflows/ci.yml',
];

const SKIPS: readonly string[] = [
  'README.md',
  'CLAUDE.md',
  'docs/sdlc/05-deploy.md',
  'src/styles.css',
  'src/App.tsx',
  'src/components/outputGrid.tsx',
  'src/stages/sensitivityNotes.ts',
  'src/boq/taxonomy.ts',
  'api/_lib/sources/ember.ts',
  'scripts/audit-layout.mjs',
  'package.json',
  // Near misses. These exist to pin the anchors: without the trailing slash on
  // `src/engine/` the first matches, and without the `$` on `src/state\.ts` the second
  // does. Both mutations survived a suite that lacked these two lines.
  'src/engine-notes.md',
  'src/state.tsx',
  'src/stateful.ts',
  // Without the leading `^` the pattern matches a listed path anywhere in the string.
  'vendor/src/engine/model.ts',
  'third_party/src/excel/workbook.ts',
];

describe('the CI gate on flex-parity', () => {
  const pattern = dependencyPattern();

  it.each(RUNS)('runs parity when %s changes', (path) => {
    expect(pattern.test(path)).toBe(true);
  });

  it.each(SKIPS)('skips parity when only %s changes', (path) => {
    expect(pattern.test(path)).toBe(false);
  });

  // The job's dependencies are its imports. If build.ts starts importing from somewhere
  // outside the list, the gate stops covering it, so assert the two agree.
  it('covers every source tree the parity scripts import from', () => {
    const scripts = ['scripts/flex-parity/build.ts', 'scripts/flex-parity/recalc-lo.ts']
      .map((f) => readFileSync(f, 'utf8'))
      .join('\n');
    const imports = [...scripts.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    const local = imports.filter((s) => s.startsWith('.'));
    expect(local.length).toBeGreaterThan(0);

    for (const spec of local) {
      /*
       * '../../src/engine/model.js' -> 'src/engine/model.ts'. The specifier carries the
       * extension Node resolves at runtime; the repository carries the TypeScript it was
       * written in, which is what the workflow's path filter matches against.
       */
      const resolved = `${spec.replace(/^(\.\.\/)+/, '').replace(/\.js$/, '')}.ts`;
      expect(
        pattern.test(resolved),
        `${spec} is imported by the parity scripts but the CI gate would not run them when ` +
          `it changes. Add its path to the dependency list in ${WORKFLOW}.`,
      ).toBe(true);
    }
  });

  // Every branch that cannot establish what changed must run the check, not skip it.
  it.each([
    ['an event that carries no diff', 'carries no diff to inspect'],
    ['a first push or an empty base', 'no base commit to compare against'],
    ['a base commit absent from the clone', 'is not in this clone'],
    ['a diff that could not be taken', 'could not diff against'],
  ])('fails safe on %s', (_label, reason) => {
    const call = new RegExp(`all_on "[^"]*${reason}`);
    expect(call.test(workflow)).toBe(true);
  });

  // The fail-safe sets every flag, not only parity: a doubt about the diff must run the
  // fuzz and browser jobs too, or they would skip on the same unknown diff.
  it('turns every flag on when it cannot tell what changed', () => {
    expect(workflow).toMatch(/all_on\(\) \{\s*\n\s*printf 'parity=true\\nui=true\\nengine=true\\nagent=true\\n'/);
  });

  it('needs the full history, or the base commit may be absent from the clone', () => {
    expect(workflow).toContain('fetch-depth: 0');
  });

  it('wires flex-parity to the gate', () => {
    expect(workflow).toMatch(/flex-parity:\s*\n\s*needs: changes\s*\n\s*if: needs\.changes\.outputs\.parity == 'true'/);
  });

  // The skip is a guarantee traded for twelve minutes a push. This is the thing that
  // bounds the trade: without an unconditional run on a schedule, a parity break caused
  // by a file outside the list would never be found.
  it('keeps an unconditional scheduled run as the backstop', () => {
    expect(workflow).toMatch(/schedule:\s*\n(\s*#.*\n)*\s*- cron:/);
  });
});
