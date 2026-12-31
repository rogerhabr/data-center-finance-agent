import { describe, expect, it } from 'vitest';
import { FIELD_BY_PATH } from '../fieldMap.js';
import { parseAnswer, parseNamedWrite, parseNamedWrites, spokenNumber } from '../parse.js';

/*
 * Found on 31 Dec 2026 by handing the agent's own read-back lines back to its parser: every
 * figure it had said came back as the figure it meant, except "to -5 degrees", which the
 * named-write path wrote as +5. The typed minus went out with the hyphens in `plain`, and the
 * only sign test ran on the raw utterance - which the clause `parseNamedWrite` slices out of
 * the plain text is not. Three escalation fields take a negative in earnest, and a sign flipped
 * on one of them is a figure that looks right, reads back as right and is wrong.
 */
const escalation = FIELD_BY_PATH.get('commercial.priceEscalationPct')!;
const gearing = FIELD_BY_PATH.get('finance.gearingPct')!;

describe('a minus in front of a figure, however it was typed or said', () => {
  it.each([
    ['-2%', -2],
    ['\u22122%', -2],
    ['(-2%)', -2],
    ['$-5', -5],
    ['- 5', -5],
    ['minus 2', -2],
    ['negative 2.5 percent', -2.5],
    ['minus two point five', -2.5],
    ['minus one million', -1_000_000],
  ] as const)('%s reads as %d', (said, value) => {
    expect(spokenNumber(said)).toBe(value);
  });

  it('survives the clause the named path cuts out of the sentence', () => {
    const hit = parseNamedWrite('set the price escalation to -2%');
    expect(hit?.field.path).toBe('commercial.priceEscalationPct');
    expect(hit?.parsed.value).toBe(-2);
  });

  it('survives it when several fields are set in one breath', () => {
    const writes = parseNamedWrites('the gearing to 65% and the price escalation to -2%');
    expect(writes.map((w) => [w.field.path, w.parsed.value])).toEqual([
      ['finance.gearingPct', 65],
      ['commercial.priceEscalationPct', -2],
    ]);
  });
});

describe('the sign belongs to the figure it stands against, and to no other', () => {
  it('does not reach back from a later clause', () => {
    expect(parseAnswer(gearing, '65, and the price escalation is minus 2')?.value).toBe(65);
    expect(parseAnswer(escalation, 'minus 2, and the gearing is 65')?.value).toBe(-2);
  });

  it('is not the word "negative" used as an adjective', () => {
    expect(parseAnswer(gearing, 'a negative outlook, call it 60%')?.value).toBe(60);
  });

  it('is not a dash between two figures', () => {
    const read = spokenNumber('2 - 3');
    expect(read === null || read >= 0).toBe(true);
  });
});
