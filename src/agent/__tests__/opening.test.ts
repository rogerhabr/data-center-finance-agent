import { describe, expect, it } from 'vitest';
import { BEATS, beatFor, STEP_IDS } from '../opening.js';

/**
 * The opening's copy, held to the two rules that are not stylistic.
 *
 * Narration is the most persuasive text in the product and nothing else checks it. A
 * figure slipped into a line read aloud in that register would be believed on the strength
 * of the voice, which is exactly the failure the agent's no-digit finish gate exists to
 * prevent — so the same rule applies here, enforced the same way.
 */

describe('one beat per question, no orphans either way', () => {
  /*
   * Keyed to the interview's own ordered list. Written the first time against
   * `FIELD_STEPS`, which is a subset: it drops the load and the two shares, so three beats
   * had no question and the drift was invisible until this compared counts.
   */
  it('narrates every question the interview asks, in its order', () => {
    expect(BEATS.map((b) => b.id)).toEqual([...STEP_IDS]);
  });

  it('gives each beat a line and a label', () => {
    for (const b of BEATS) {
      expect(b.line.trim(), b.id).not.toBe('');
      expect(b.label.trim(), b.id).not.toBe('');
    }
  });
});

describe('no number appears in the narration', () => {
  /*
   * Digits, and the small words that are digits. "Ten megawatts" in a trailer voice is a
   * figure nobody computed; the rule is the agent's own, and it is easier to keep in copy
   * than in prose because the copy is fixed.
   */
  const WORDS = /\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|hundred|thousand|million|half|double|third|quarter)\b/i;

  it.each(BEATS.map((b) => [b.id, b] as const))('%s carries no figure', (_id, b) => {
    const text = `${b.line} ${b.label}`;
    expect(text).not.toMatch(/\d/);
    expect(text).not.toMatch(WORDS);
  });

  // The control: the matcher is not vacuous, and would catch a line that broke the rule.
  it('would catch a figure if one were written', () => {
    expect('Then the load: thirty megawatts.').toMatch(WORDS);
    expect('Then the load: 30 MW.').toMatch(/\d/);
  });
});

describe('the lines are said, not asked', () => {
  /*
   * The whole point of the rewrite. "In which city is the data centre built?" is a form
   * field with a question mark on it; eighteen of those in a row is what people abandon.
   * The field's label asks; the narration states.
   */
  it('asks no questions', () => {
    for (const b of BEATS) expect(b.line, b.id).not.toContain('?');
  });

  it('announces no position in a queue', () => {
    for (const b of BEATS) {
      expect(b.line.toLowerCase(), b.id).not.toMatch(/\b(step|next|first|last one|finally)\b/);
    }
  });

  it('keeps each line short enough to read in one breath', () => {
    for (const b of BEATS) expect(b.line.length, `${b.id}: ${b.line}`).toBeLessThanOrEqual(72);
  });
});

describe('a question with no beat still asks', () => {
  // The narration may degrade; the interview may not. A missing beat costs the line and
  // leaves the field answerable, and the first test above is what stops that being normal.
  it('falls back to a plain label rather than throwing', () => {
    const b = beatFor('somethingNobodyNarrated');
    expect(b.line).toBe('');
    expect(b.label).toBe('somethingNobodyNarrated');
  });
});
