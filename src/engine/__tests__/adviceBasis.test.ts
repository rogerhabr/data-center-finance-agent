import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { adviseInputs } from '../advice.js';
import { blankInputs, defaultInputs } from '../defaults.js';

/**
 * What the advice says a recommended figure stands on.
 *
 * `basis` is documented as "where the recommendation comes from" and is rendered directly
 * under a button that writes the figure into the case with one click. That makes it a
 * provenance claim on screen, held to CLAUDE.md §1 like any other: *"Typical", "industry
 * standard", "roughly", "about", "commonly used" and "reasonable" are not bases.*
 *
 * Seventeen of them were exactly those words. "Use 20" sat above "standard hold period",
 * "Use 65" above "typical project finance gearing" — market facts the repository cannot
 * defend, in the one place a reader looks to decide whether to accept a number. They now
 * say what the figure is: a starting value, and who actually decides it.
 *
 * This is the enforcement rather than the intention. The words are cheap to reach for and
 * nothing else in the suite reads this field.
 */

const BANNED = /\b(typical|typically|industry standard|standard|commonly|usually|roughly|about a|reasonable|normal(?:ly)?|conventional|market rate|rule of thumb)\b/i;

/** Every piece of advice the engine can produce on the cases the suite can build. */
const allAdvice = () => [
  ...adviseInputs(blankInputs('dubai')),
  ...adviseInputs(defaultInputs('dubai')),
  ...adviseInputs(defaultInputs('dublin')),
  ...adviseInputs(defaultInputs('singapore')),
];

describe('a recommendation says what it stands on', () => {
  it('offers advice at all on these cases, so the rest is not vacuous', () => {
    const withFigure = allAdvice().filter((a) => a.recommended !== undefined);
    expect(withFigure.length).toBeGreaterThan(5);
  });

  it('never claims a figure is typical, standard or usual', () => {
    for (const a of allAdvice()) {
      expect(a.basis, `${a.section}.${a.key}: ${a.basis}`).not.toMatch(BANNED);
    }
  });

  /*
   * Read from the source as well, because the cases above cannot reach every branch —
   * several bases only appear on inputs the suite does not build. A string that is
   * unreachable today is one edit from being on screen.
   */
  it('carries none of those words anywhere in the advice source', () => {
    const src = readFileSync(new URL('../advice.ts', import.meta.url), 'utf8');
    const bases = [...src.matchAll(/basis:\s*(?:\n\s*)?'((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]);
    expect(bases.length).toBeGreaterThan(20);
    for (const b of bases) expect(b, b).not.toMatch(BANNED);
  });

  // The control: the matcher is not vacuous and would catch the wording that was there.
  it('would catch the wording this replaced', () => {
    for (const was of [
      'standard hold period for a stabilised colocation asset',
      'typical project finance gearing',
      'typical turnkey allowance',
    ]) {
      expect(was).toMatch(BANNED);
    }
  });
});
