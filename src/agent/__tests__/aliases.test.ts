import { describe, expect, it } from 'vitest';
import { ALIASES, explainTerm, termIn } from '../explain.js';
import { LEXICON } from '../../help/lexicon.js';
import { PUE_ANNUAL_LABEL } from '../../engine/reference.js';

/**
 * Every spoken alias names a lexicon entry that exists.
 *
 * `termIn` resolves an alias with `ALL.find((e) => e.term === term)` and returns null when
 * that finds nothing. Nothing complains, so an alias pointing at a renamed entry is dead
 * weight that reads as "Rodge does not know this term". That is what happened to PUE: the
 * screen's "Design PUE" box became the derived "PUE, annual" on 2026-10-19, the alias kept
 * naming the old string, and the only reason anybody got an answer was a second, differently
 * worded PUE entry that the abbreviation happened to match.
 *
 * `help.test.ts` could not catch it — it checks an entry points at a stage that exists, and
 * stage 03 still existed. This checks the other direction.
 */

const TERMS = new Set(LEXICON.flatMap((g) => g.entries).map((e) => e.term));

describe('the spoken aliases', () => {
  it('has aliases to check, and a lexicon to check them against', () => {
    expect(ALIASES.length).toBeGreaterThan(8);
    expect(TERMS.size).toBeGreaterThan(100);
  });

  it.each(ALIASES.map(([pattern, term]) => [term, pattern] as const))(
    'points "%s" at an entry the lexicon defines',
    (term) => {
      expect(TERMS.has(term), `no lexicon entry is named "${term}"`).toBe(true);
    },
  );

  /*
   * And the resolution actually runs: a target that exists is no use if the pattern cannot
   * fire. Driven through `termIn` rather than asserted against the table, so a pattern that
   * matches nothing it is meant to is caught too.
   */
  it.each([
    ['power usage effectiveness', PUE_ANNUAL_LABEL],
    ['what is wue', 'WUE'],
    ['debt service cover', 'DSCR covenant'],
    ['direct to chip', 'DLC racks — total load'],
  ])('resolves %s', (said, expected) => {
    expect(termIn(said)?.term).toBe(expected);
  });

  /* The whole point: the same question asked two ways gets one answer. */
  it('gives the abbreviation and the words the same entry', () => {
    const byWords = explainTerm('what is power usage effectiveness');
    const byLetters = explainTerm('what is PUE');
    expect(byWords).not.toBeNull();
    expect(byLetters?.term).toBe(byWords?.term);
    expect(byLetters?.where).toBe(byWords?.where);
  });
});
