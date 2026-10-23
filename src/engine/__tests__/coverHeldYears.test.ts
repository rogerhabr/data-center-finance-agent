import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../defaults.js';
import { runModel } from '../model.js';
import { runFinancing } from '../financing.js';

/**
 * The headline minimum cover is struck over the years the project is held.
 *
 * A hall sold in year ten with leases to year twelve read a minimum DSCR of minus one
 * point three, because the years after the sale — empty building, opex running, debt
 * still scheduled — were counted. The financing criteria bounded their cover at the exit
 * and read one point five on the same case. One quantity, two answers.
 */
describe('the minimum cover and the exit', () => {
  const base = () => {
    const i = defaultInputs('abu-dhabi');
    i.technical = { ...i.technical, horizonYears: 20 };
    i.commercial = { ...i.commercial, leaseTermYears: 10 };
    i.finance = { ...i.finance, exitYear: 10, debtTenorYears: 15 };
    return i;
  };

  it('ignores the years after the sale, so the headline agrees with the criteria', () => {
    const r = runModel(base());
    // Held to the model year the exit lands in: exit year 10 counts from first go-live.
    const heldMin = Math.min(...r.periods.filter((p) => p.year <= r.exitModelYear && p.dscr !== null).map((p) => p.dscr as number));
    expect(r.minDscr).toBeCloseTo(heldMin, 9);
    expect(r.minDscr!).toBeGreaterThan(1);
    // The empty years exist and are negative; they are simply not the headline.
    expect(r.periods.some((p) => p.year > 12 && p.dscr !== null && p.dscr < 0)).toBe(true);
    const position = runFinancing(base(), r);
    expect(position.projectEndYear).toBe(r.exitModelYear);
    expect(r.exitModelYear).toBeGreaterThan(10);
    const covenant = position.criteria.find((c) => c.label === 'Minimum DSCR');
    expect(covenant?.value).toBeCloseTo(r.minDscrStabilised!, 9);

  });

  it('counts the whole horizon when there is no exit, which is the honest reading of a hold', () => {
    const i = base();
    i.finance = { ...i.finance, exitYear: 0 };
    const r = runModel(i);
    expect(r.minDscr!).toBeLessThan(0);
  });
});
