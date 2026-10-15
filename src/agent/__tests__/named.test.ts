import { describe, expect, it } from 'vitest';
import { ALWAYS_FREE, LOAD_FIELDS, REGION_SEEDED, fieldsNamedBy, unnamedIn } from '../named';

/*
 * The five live goals, as the confinement reads them. Each case is a goal that was
 * actually run, so the set it names is the set the run was allowed to change.
 */
describe('what a goal names', () => {
  it('names a field by its spoken phrase', () => {
    const named = fieldsNamedBy('Set the gearing to sixty five percent and report the minimum DSCR');
    expect(named.has('finance.gearingPct')).toBe(true);
    expect(named.has('finance.debtTenorYears')).toBe(false);
    expect(named.has('technical.pue')).toBe(false);
  });

  it('reads a hyphenated phrase as its spoken form', () => {
    const named = fieldsNamedBy('Size the Dubai case at 120 kW direct-to-chip racks and tell me whether it clears a 1.3 minimum DSCR');
    expect(named.has('technical.dlcRackKw')).toBe(true);
  });

  it('names, through a region, exactly the fields the region seeds', () => {
    const named = fieldsNamedBy('Build a 30 megawatt Kuwait case, eighty percent direct to chip and twenty percent air, and tell me the equity IRR');
    expect(named.has('technical.region')).toBe(true);
    for (const f of REGION_SEEDED) expect(named.has(f), f).toBe(true);
    // The live run set these on its own; none is seeded by the region and none is named.
    expect(named.has('technical.pue')).toBe(false);
    expect(named.has('finance.gearingPct')).toBe(false);
    expect(named.has('finance.debtTenorYears')).toBe(false);
    expect(named.has('technical.liquidCapacityPct')).toBe(false);
  });

  it('names the two loads only when a load is stated with its split, never the derived total', () => {
    const withSplit = fieldsNamedBy('Build a 30 megawatt Kuwait case, eighty percent direct to chip and twenty percent air');
    for (const f of LOAD_FIELDS) expect(withSplit.has(f), f).toBe(true);
    expect(withSplit.has('technical.itLoadMw')).toBe(false);
    // The owner's rule: total, direct-to-chip and air are three answers. One of them is
    // not the loads, and the split is not the model's to choose.
    const alone = fieldsNamedBy('Build a 30 megawatt Kuwait case and tell me the equity IRR');
    for (const f of LOAD_FIELDS) expect(alone.has(f), f).toBe(false);
    expect(fieldsNamedBy('Build a 30 megawatt Kuwait case, all air').has('technical.airLoadKw')).toBe(true);
    expect(fieldsNamedBy('What is the design PUE and why').has('technical.dlcLoadKw')).toBe(false);
  });

  it('names nothing but the label for a goal that asks a question', () => {
    const named = fieldsNamedBy('What is the design PUE and why');
    // "design pue" is a phrase, so the field is named; asking about it is naming it.
    expect(named.has('technical.pue')).toBe(true);
    expect([...named].filter((f) => f !== 'technical.pue' && !ALWAYS_FREE.includes(f))).toEqual([]);
  });

  it('counts a steer the same as the goal', () => {
    const named = fieldsNamedBy('Build a Kuwait case', 'use a twelve year tenor');
    expect(named.has('finance.debtTenorYears')).toBe(true);
  });

  it('does not read a phrase inside another word', () => {
    expect(fieldsNamedBy('the groups meet in the pueblo').has('technical.upsEfficiencyPct')).toBe(false);
    expect(fieldsNamedBy('the groups meet in the pueblo').has('technical.pue')).toBe(false);
  });
});

describe('the region-seeded set', () => {
  it('is measured from the defaults, and holds what choosing a region actually sets', () => {
    for (const f of ['technical.region', 'energy.tariffUsdPerKwh', 'finance.taxRatePct', 'cost.regionalCostIndex', 'commercial.priceUsdPerKwMonth']) {
      expect(REGION_SEEDED.has(f), f).toBe(true);
    }
    expect(REGION_SEEDED.has('finance.gearingPct')).toBe(false);
    expect(REGION_SEEDED.has('technical.pue')).toBe(false);
  });
});

describe('the keys a call touches outside the named set', () => {
  it('lists them by key, in the call\'s order', () => {
    const named = new Set(['finance.gearingPct', 'technical.projectName']);
    expect(unnamedIn('finance', { gearingPct: 60, debtTenorYears: 12, interestRatePct: 6 }, named)).toEqual(['debtTenorYears', 'interestRatePct']);
    expect(unnamedIn('finance', { gearingPct: 60 }, named)).toEqual([]);
  });
});
