import { describe, expect, it } from 'vitest';
import { ASKABLE, type Unit } from '../fieldMap.js';
import { parseAnswer, spokenNumber, whatWouldWork } from '../parse.js';

/*
 * EVERY FIGURE THE AGENT INVITES, IT CAN READ.
 *
 * When a reply cannot be read, the miss line says what would work, with an example in quotes:
 * "a figure in dollars, like "four and a half million"". Handing those examples back to the
 * parser on 30 Dec 2026 found three of eleven broken - "four and a half million" and "eight
 * and a half cents" refused outright, "nine dollars fifty" read as 9 - on the colocation price,
 * the energy tariff and the capex: the figures that move the model most. A reader who did as
 * they were told was told again that they had not been understood, or had their price written
 * wrong with a read-back that sounded right.
 *
 * #137 keeps the OFFER sentences readable. This does the same for the unit hints: every quoted
 * example, parsed through the field that quotes it, to the value the words mean.
 */
describe('every example the unit hints quote', () => {
  /* What each quoted example means, in the unit the field stores. */
  const MEANS: Readonly<Record<string, Partial<Record<Unit, number>>>> = {
    'forty megawatts': { 'mw-or-kw': 40 },
    'nine thousand kilowatts': { 'mw-or-kw': 9 },
    forty: { mw: 40 },
    'nine thousand': { kw: 9000 },
    'sixty five': { percent: 65 },
    '65%': { percent: 65 },
    twenty: { years: 20 },
    'twenty four': { months: 24 },
    'four and a half million': {
      usd: 4_500_000, 'usd-per-mw': 4_500_000, 'usd-per-mw-year': 4_500_000,
      'usd-per-year': 4_500_000, 'usd-per-ton': 4_500_000,
    },
    'eight and a half cents': { 'usd-per-kwh': 0.085 },
    'nine dollars fifty': { 'usd-per-kw-month': 9.5 },
    'nought point four seven': { 'kg-per-kwh': 0.47 },
    'one hundred and fifty': { kpa: 150 },
    'forty three point six': { celsius: 43.6 },
  };

  it('parses back through the field that quotes it, to the value the words mean', () => {
    const broken: string[] = [];
    let checked = 0;
    for (const field of ASKABLE.filter((f) => f.kind === 'number')) {
      const hint = whatWouldWork(field);
      for (const [, example] of hint.matchAll(/"([^"]+)"/g)) {
        checked += 1;
        const want = MEANS[example]?.[field.unit];
        if (want === undefined) {
          broken.push(`${field.path} [${field.unit}] quotes "${example}", which this test does not know`);
          continue;
        }
        const got = parseAnswer(field, example)?.value;
        if (typeof got !== 'number' || Math.abs(got - want) > 1e-9) {
          broken.push(`${field.path} [${field.unit}] "${example}" -> ${String(got)} (want ${want})`);
        }
      }
    }
    /* The denominator: a hint table that quoted nothing would pass vacuously. */
    expect(checked).toBeGreaterThan(10);
    expect(broken, `an example the agent gives and cannot read:\n  ${broken.join('\n  ')}`).toEqual([]);
  });
});

/*
 * The readings the hints rest on, and their neighbours. Each line that reads a figure here
 * read nothing or a wrong figure before; each refusal is a sentence with no single figure in
 * it, which must stay a refusal so the agent asks rather than guesses.
 */
describe('the figures the hints rest on', () => {
  const READS: ReadonlyArray<readonly [string, number]> = [
    ['four and a half million', 4_500_000],
    ['nine and a half thousand', 9_500],
    ['nine and a half thousand kilowatts', 9_500],
    ['nine and a half per cent', 9.5],
    ['eight and a half cents', 8.5],
    ['eight and a half', 8.5],
    ['nine dollars fifty', 9.5],
    ['nine dollars and fifty cents', 9.5],
    ['nine dollars', 9],
    ['half a million', 500_000],
    ['a quarter of a million', 250_000],
    ['three quarters of a million', 750_000],
    ['four point five million', 4_500_000],
    ['ten point five thousand', 10_500],
    ['one point two million', 1_200_000],
    ['nine point five eight thousand', 9_580],
    ['4.5 million', 4_500_000],
    ['1,200 thousand', 1_200_000],
    ['2.5m', 2_500_000],
    ['250k', 250_000],
    ['a hundred and twenty', 120],
    ['twenty five', 25],
    ['two thousand and twenty five', 2_025],
  ];
  it.each(READS)('reads %j as %d', (said, want) => {
    const got = spokenNumber(said);
    expect(got).not.toBeNull();
    expect(Math.abs((got as number) - want)).toBeLessThan(1e-9);
  });

  const REFUSES = [
    /* A hedge dropped and the scale kept is a guess dressed as a figure. */
    'a few thousand',
    'several hundred',
    'a couple of thousand',
    /* A fraction of nothing countable. */
    'two thirds',
    'half of it',
    'some of it',
    /* A count fraction with a multiplier still behind it. */
    'nine and two thirds thousand',
    /* 950 to one listener, 9.50 to another; it read as 59. */
    'nine fifty',
    /* Cents of a hundred or more are not cents. */
    'nine dollars one hundred',
  ];
  it.each(REFUSES)('refuses %j rather than guess', (said) => {
    expect(spokenNumber(said)).toBeNull();
  });
});
