import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Every test that touches a database runs against a real one.
 *
 * `npm run test:pg` names its files explicitly, so a new test using `freshPool` runs only
 * against pg-mem until somebody remembers to add it — and pg-mem is an emulator, which is to
 * say a second implementation of Postgres. A behaviour it gets slightly wrong is exactly the
 * kind of defect a test is there to find, and `ON CONFLICT ... DO UPDATE` is precisely the
 * sort of statement the two can disagree about.
 *
 * This was added the day `lessonStore.test.ts` was written and silently left out of the
 * list. Enforcement rather than intention: the list is derived from the source and compared,
 * so the next one cannot be forgotten quietly.
 */

const ROOT = resolve(__dirname, '../../..');

function testFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...testFiles(path));
    else if (name.endsWith('.test.ts')) out.push(path);
  }
  return out;
}

const usesRealPool = testFiles(join(ROOT, 'api'))
  .filter((f) => /from '.*support\/testPool\.js'/.test(readFileSync(f, 'utf8')))
  // Forward slashes, because that is how package.json spells these and the two lists are
  // about to be compared. On Windows `relative` returns `api\agent\…`, so neither set
  // intersected the other and each reported the whole of the other as wrong.
  .map((f) => relative(ROOT, f).split(sep).join('/'))
  .sort();

const listed = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>;
}).scripts['test:pg']
  .split(/\s+/)
  .filter((a) => a.endsWith('.test.ts'))
  .sort();

describe('the real-Postgres run', () => {
  /*
   * The denominator. If the scan stops matching, both lists go empty and compare equal —
   * the shape of vacuous pass this repository keeps getting caught by.
   */
  it('found database tests to check', () => {
    expect(usesRealPool.length).toBeGreaterThan(5);
    expect(listed.length).toBeGreaterThan(5);
  });

  it('covers every test that opens a pool', () => {
    const missing = usesRealPool.filter((f) => !listed.includes(f));
    expect(
      missing,
      missing.length ? `these run only against pg-mem; add them to test:pg in package.json:\n  ${missing.join('\n  ')}` : '',
    ).toEqual([]);
  });

  it('names no test that has stopped opening one', () => {
    const stale = listed.filter((f) => !usesRealPool.includes(f));
    expect(stale, stale.length ? `test:pg names files that no longer use a pool:\n  ${stale.join('\n  ')}` : '').toEqual([]);
  });
});
