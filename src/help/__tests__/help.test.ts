import { describe, expect, it } from 'vitest';
import { GUIDE } from '../guide.js';
import { LEXICON, LEXICON_ENTRIES } from '../lexicon.js';
import { STAGES } from '../../state.js';

/**
 * Help that has gone stale is worse than no help, because it is followed.
 *
 * This suite exists because it did go stale, badly and silently: the guide described
 * "the six stages" and numbered Architecture 01 long after the flow grew to eleven and
 * Architecture became 02, and every one of the lexicon's 128 stage pointers was off by
 * one or more. A reader following either was looking for fields on the wrong page, and
 * nothing in the build or the test suite noticed, because prose compiles.
 *
 * So the stage numbering is now checked against `STAGES`, which is the only place it is
 * defined, rather than against a copy of it written out here.
 */
describe('the guide tracks the stages that exist', () => {
  it('walks every stage, in order, with the number and label the app uses', () => {
    const stageSection = GUIDE.find((s) => s.steps && s.steps.length >= STAGES.length);
    expect(stageSection, 'no guide section enumerates the stages').toBeDefined();
    const steps = stageSection!.steps!;
    expect(steps).toHaveLength(STAGES.length);
    STAGES.forEach((stage, i) => {
      expect(steps[i].title, `step ${i + 1} should be ${stage.index} ${stage.label}`).toContain(stage.index);
      expect(steps[i].title, `step ${i + 1} should name ${stage.label}`).toContain(stage.label);
    });
  });

  it('names the number of stages correctly in its heading', () => {
    const words: Record<number, string> = { 13: 'thirteen', 6: 'six', 7: 'seven', 8: 'eight', 9: 'nine', 10: 'ten', 11: 'eleven', 12: 'twelve' };
    const expected = words[STAGES.length];
    expect(expected, `no word for ${STAGES.length} stages`).toBeDefined();
    const headings = GUIDE.map((s) => s.heading.toLowerCase());
    expect(
      headings.some((h) => h.includes(`${expected} stages`)),
      `no heading says "${expected} stages"; headings are ${headings.join(' / ')}`,
    ).toBe(true);
  });

  it('points every cross-reference at a stage that exists', () => {
    // "on 03 Architecture" in prose has to name a real stage, or it sends the reader
    // somewhere there is nothing to find.
    const prose = [
      ...GUIDE.flatMap((s) => s.body ?? []),
      ...GUIDE.flatMap((s) => (s.points ?? [])),
      // The step titles carry the numbering itself, so leaving them out was scanning
      // everything except the thing most likely to be wrong.
      ...GUIDE.flatMap((s) => (s.steps ?? []).flatMap((x) => [x.title, x.detail])),
    ].join(' ');
    /*
     * Searched by label rather than by number, which is the only way round that tests
     * the real risk without inventing failures. Scanning for two-digit numbers first
     * flagged "a 10 MW hall is 8000 + 2000" as mis-naming stage 10, and a greedy label
     * pattern read "07 Financing says" as a stage called "Financing says". What can
     * actually go wrong is a correct label carrying a stale number in front of it,
     * which is exactly what happened across this file.
     */
    let checked = 0;
    for (const stage of STAGES) {
      for (const match of prose.matchAll(new RegExp(`(\\d{2}) ${stage.label}`, 'g'))) {
        checked += 1;
        expect(
          match[1],
          `the guide calls ${stage.label} stage ${match[1]}; it is ${stage.index}`,
        ).toBe(stage.index);
      }
    }
    // Without this the test would pass on a guide that cross-references nothing at all.
    expect(checked, 'the guide makes too few numbered stage references to be checking anything').toBeGreaterThanOrEqual(STAGES.length);
  });
});

describe('the lexicon tracks the stages that exist', () => {
  const stageIndexes = new Set(STAGES.map((s) => s.index));

  it('points every stage-numbered term at a real stage, with the right label', () => {
    for (const entry of LEXICON_ENTRIES) {
      const match = /^(\d{2}) (.+)$/.exec(entry.where);
      if (!match) continue;
      const [, index, label] = match;
      expect(stageIndexes.has(index), `${entry.term} points at stage ${index}, which does not exist`).toBe(true);
      const stage = STAGES.find((s) => s.index === index)!;
      expect(label, `${entry.term} calls stage ${index} "${label}"`).toBe(stage.label);
    }
  });

  it('gives every stage at least one term, so none is undocumented', () => {
    const covered = new Set(
      LEXICON_ENTRIES.map((e) => /^(\d{2}) /.exec(e.where)?.[1]).filter((x): x is string => Boolean(x)),
    );
    for (const stage of STAGES) {
      expect(covered.has(stage.index), `${stage.index} ${stage.label} has no lexicon entry`).toBe(true);
    }
  });

  it('defines each term once, and never with an empty meaning', () => {
    const terms = LEXICON_ENTRIES.map((e) => e.term);
    const duplicated = terms.filter((t, i) => terms.indexOf(t) !== i);
    expect(duplicated, `terms defined twice: ${[...new Set(duplicated)].join(', ')}`).toEqual([]);
    for (const e of LEXICON_ENTRIES) {
      expect(e.meaning.length, `${e.term} has no meaning`).toBeGreaterThan(20);
    }
  });

  /*
   * A group heading ending in a stage number is navigation, so the number has to be
   * right. Half the headings carried one and half did not after the newer stages were
   * added, which is how a reader learns not to trust the numbers at all.
   */
  it('numbers every group heading that claims a stage, correctly', () => {
    let numbered = 0;
    for (const group of LEXICON) {
      const match = /— (\d{2})$/.exec(group.group);
      if (!match) continue;
      numbered += 1;
      const stage = STAGES.find((x) => x.index === match[1]);
      expect(stage, `group "${group.group}" names stage ${match[1]}, which does not exist`).toBeDefined();
      // And the terms inside it point at the stage its heading claims.
      const elsewhere = group.entries.filter(
        (e) => /^\d{2} /.test(e.where) && !e.where.startsWith(`${match[1]} `),
      );
      expect(
        elsewhere.map((e) => `${e.term} -> ${e.where}`),
        `terms in "${group.group}" point at another stage`,
      ).toEqual([]);
    }
    expect(numbered, 'no group heading carries a stage number').toBeGreaterThanOrEqual(8);
  });

  it('carries the vocabulary the newer stages introduced', () => {
    // Named explicitly because their absence is what "out of date" looked like: the
    // stages shipped and the help did not mention them at all.
    const terms = LEXICON_ENTRIES.map((e) => e.term.toLowerCase());
    for (const term of ['tarps', 'xer export', 'distribution lock-up', 'wale at exit', 'total float']) {
      expect(terms, `the lexicon does not define "${term}"`).toContain(term);
    }
    expect(LEXICON.length).toBeGreaterThanOrEqual(12);
  });
});
