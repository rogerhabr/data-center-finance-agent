import { describe, expect, it } from 'vitest';
import { ASKABLE } from '../fieldMap.js';
import { namedFieldFor, parseAnswer, parseNamedWrite, readBack, valueSaid } from '../parse.js';

/*
 * The agent reads every figure back before it is believed: "the gearing to 65%". A reader who
 * repeats that line, or corrects it by repeating it with one number changed, is handing the
 * agent its own words - so the parser has to read every line `readBack` can produce, to the
 * same field and the same value. This is the wiring test for that loop. Measured first on
 * 31 Dec 2026: 50 lines, 49 read, and the one that did not had lost its sign.
 *
 * Several values per unit, because a unit's read-back changes shape with the value: a whole
 * number takes thousands separators, a fraction takes decimals, and a sign is its own case.
 */
const SAMPLES: Readonly<Record<string, readonly number[]>> = {
  kw: [500, 40_000, 1_200.5],
  mw: [20, 1.5, 150],
  'mw-or-kw': [20, 9, 0.5],
  percent: [65, 7.5, 12.25, 100, 0.5, -2],
  years: [8, 12, 2.5],
  months: [18, 6, 30],
  usd: [4_500_000, 250_000, 1_200_000_000, 950.5],
  'usd-per-kwh': [0.085, 0.12, 0.0325, 1.1],
  'usd-per-kw-month': [9.5, 150, 120.75],
  'usd-per-mw': [9_400_000, 12_500_000],
  'usd-per-mw-year': [40_000, 125_000],
  'usd-per-year': [2_000_000, 350_000],
  'usd-per-ton': [85, 12.5],
  'kg-per-kwh': [0.4, 0.35, 0.052],
  kpa: [150, 35.5, 2.5],
  celsius: [32, 45.5, -5, 18],
  plain: [1.25, 1.1, 3, 0.9],
};

describe('every figure the agent reads back, it can read again', () => {
  const numeric = ASKABLE.filter((f) => f.kind === 'number');
  const cases = numeric.flatMap((field) => (SAMPLES[field.unit] ?? []).map((value) => ({ field, value })));

  it('covers every numeric unit a field is stored in', () => {
    const units = new Set(numeric.map((f) => f.unit));
    const missing = [...units].filter((u) => !(u in SAMPLES));
    expect(missing).toEqual([]);
    /* The denominator, printed, so a run over nothing cannot pass as a run over everything. */
    console.log(`read-back round trip: ${cases.length} lines across ${numeric.length} fields and ${units.size} units`);
    expect(cases.length).toBeGreaterThan(100);
  });

  it('answers to the name without its article, as a person repeating it would say it', () => {
    for (const field of numeric) {
      const bare = field.name.replace(/^(the|a|an) /i, '');
      expect(namedFieldFor(`set ${bare} to something`)?.path, field.name).toBe(field.path);
    }
  });

  it.each(cases.map((c) => [c.field.path, c.value, c] as const))(
    '%s to %s',
    (_path, _value, { field, value }) => {
      const asValue = parseAnswer(field, valueSaid(field, value));
      const asLine = parseAnswer(field, readBack(field, value));
      const asNamed = parseNamedWrite(readBack(field, value));
      expect(asValue?.value).toBe(value);
      expect(asLine?.value).toBe(value);
      expect(asNamed?.field.path).toBe(field.path);
      expect(asNamed?.parsed.value).toBe(value);
    },
  );
});
