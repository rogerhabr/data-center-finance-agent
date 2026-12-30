import { describe, expect, it } from 'vitest';
import { parseNamedWrite } from '../parse.js';

/*
 * ENGLISH PUTS THE VALUE BEFORE THE NAME.
 *
 * Reading the value from what FOLLOWS the field name is right for "the tenor is twelve years" and
 * wrong for "seventy per cent gearing", where what follows is the next clause. Driving the most
 * natural opening sentence there is on 30 Dec 2026, the gearing read 8 and the tenor read 15 -
 * each field taking the next clause's number, one clause out all the way down the sentence.
 *
 * Both were plausible figures for their own field, so both would have been read back as though
 * they were right. That is the half-read class of defect, in the one utterance a person is most
 * likely to open with.
 */
describe('a value that comes before the name it belongs to', () => {
  const WHOLE_CASE =
    'I need a twenty megawatt liquid cooled hall in Dubai, seventy per cent gearing, eight year tenor, and I want to see if it clears a fifteen per cent equity return';

  it('does not take the next clause figure', () => {
    const got = parseNamedWrite(WHOLE_CASE);
    expect(got?.field.path).toBe('finance.gearingPct');
    expect(got?.parsed.value, 'the sentence says seventy, and 8 is the tenor in the next clause').toBe(70);
  });

  it('reads each field from its own clause', () => {
    /* "and" is a boundary as much as a comma - the phrasing somebody speaking is likeliest to use. */
    const got = parseNamedWrite('gearing of seventy per cent and a ten year tenor');
    expect(got?.field.path).toBe('finance.gearingPct');
    expect(got?.parsed.value).toBe(70);
  });

  /* The cases that already worked. The whole-utterance fallback stays last so none of them break. */
  it('leaves the phrasings that already read alone', () => {
    for (const [said, path, value] of [
      ['sixty five per cent gearing', 'finance.gearingPct', 65],
      ['the tenor is twelve years', 'finance.debtTenorYears', 12],
      ['set the gearing to fifty five', 'finance.gearingPct', 55],
      ['set the construction to 24', 'technical.constructionMonths', 24],
      ['set the liquid load to twelve thousand', 'technical.dlcLoadKw', 12000],
    ] as const) {
      const got = parseNamedWrite(said);
      expect(got?.field.path, said).toBe(path);
      expect(got?.parsed.value, said).toBe(value);
    }
  });

  /*
   * The golden set found this one, not the unit tests. The first version split on any comma, so
   * "40,000" ended the clause inside the number and the load read 40 kW - a thousandfold error.
   */
  it('does not mistake a thousands separator for a clause boundary', () => {
    const got = parseNamedWrite('set the liquid cooled load to 40,000 kW');
    expect(got?.field.path).toBe('technical.dlcLoadKw');
    expect(got?.parsed.value).toBe(40_000);
    expect(parseNamedWrite('set the shell cost to 2,100,000')?.parsed.value).toBe(2_100_000);
  });

  it('still reads a figure that only the whole utterance carries', () => {
    expect(parseNamedWrite('the gearing, as discussed, fifty')?.parsed.value).toBe(50);
  });
});
