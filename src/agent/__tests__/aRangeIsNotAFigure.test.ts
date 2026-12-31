import { describe, expect, it } from 'vitest';
import { FIELD_BY_PATH } from '../fieldMap.js';
import { parseAnswer, parseNamedWrite, spokenNumber } from '../parse.js';

/*
 * A band is not an answer. The words path has refused "sixty five to seventy" since the range
 * check was written, and asked again; the numeral path had no such check, so the same band
 * TYPED read as its first end. Found 31 Dec 2026 while proving the sign fix: "65-70%" wrote 65,
 * "65 to 70" wrote 65, "between 65 and 70" wrote 65, and "between one hundred and two hundred"
 * - the words path's own blind spot - wrote 10,200. One end of a band the speaker did not
 * narrow is a guess; a refusal is visible and says what would work.
 */
const gearing = FIELD_BY_PATH.get('finance.gearingPct')!;

describe('a band, however it was written or said, is refused', () => {
  it.each([
    '65-70', '65-70%', '65\u201370%', '65 - 70', '2 - 3', '8-10 years', '$9-10 per kW',
    '65 to 70', '65 or 70', 'between 65 and 70', 'between 65% and 70%',
    '65 to seventy', 'sixty five to 70', 'one point five to two',
    'between one hundred and two hundred', 'between one thousand and two thousand',
    'between twenty and thirty', 'one thousand and two thousand', 'two hundred and five hundred',
    'between one hundred and one fifty', 'between two hundred and two fifty',
    '2026-12-31',
  ])('%s', (said) => {
    expect(spokenNumber(said)).toBeNull();
    expect(parseAnswer(gearing, said)).toBeNull();
  });

  it('is refused on the named path too, so the agent asks instead of writing one end', () => {
    expect(parseNamedWrite('set the gearing to 65-70%')).toBeNull();
    expect(parseNamedWrite('set the gearing to between 65 and 70')).toBeNull();
    expect(parseNamedWrite('set the gearing to 65')?.parsed.value).toBe(65);
  });
});

describe('what is not a band still reads', () => {
  it.each([
    ['65', 65],
    ['-5', -5],
    ['65% for phase one', 65],
    ['65 to start', 65],
    ['from 65', 65],
    ['65, or so', 65],
    ['phase one at 65%', 65],
    ['4.5 million', 4_500_000],
    ['1,200', 1_200],
    ['one hundred and fifty', 150],
    ['one hundred and twenty five', 125],
    ['one hundred and fifty thousand', 150_000],
    ['one thousand and two hundred', 1_200],
    ['one million and two hundred thousand', 1_200_000],
    ['two thousand and twenty six', 2_026],
    ['a hundred and five', 105],
    ['nine and a half thousand', 9_500],
    ['nine thousand give or take a few hundred', 9_000],
    ['ten megawatts for phase one', 10],
  ] as const)('%s reads as %d', (said, value) => {
    expect(spokenNumber(said)).toBe(value);
  });
});
