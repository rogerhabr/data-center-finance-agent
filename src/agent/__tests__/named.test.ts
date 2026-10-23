import { describe, expect, it } from 'vitest';
import { ALWAYS_FREE, LOAD_FIELDS, REGION_SEEDED, fieldsNamedBy, unnamedIn } from '../named.js';

/*
 * The five live goals, as the confinement reads them. Each case is a goal that was
 * actually run, so the set it names is the set the run was allowed to change.
 */
describe('what a goal names', () => {
  it('names a field by its spoken phrase', () => {
    const named = fieldsNamedBy('Set the gearing to sixty five percent and report the minimum DSCR');
    expect(named.has('finance.gearingPct')).toBe(true);
    expect(named.has('finance.debtTenorYears')).toBe(false);
    // A field that exists and is not named. It used to be `technical.pue`, which no
    // longer exists at all — so the assertion held for the wrong reason and could not
    // have failed however the confinement broke.
    expect(named.has('technical.fwsLiquidSupplyTempC')).toBe(false);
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
    expect(named.has('technical.fwsLiquidSupplyTempC')).toBe(false);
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
    /*
     * This case got sharper when PUE stopped being a field.
     *
     * It used to name `technical.pue`, because "design pue" was a settable phrase and
     * asking about a field is naming it — so a question about PUE licensed an autonomous
     * run to change the PUE. There is nothing to license now: the goal names the project
     * label and nothing else, which is what the test's own title claims.
     */
    const named = fieldsNamedBy('What is the design PUE and why');
    expect([...named].filter((f) => !ALWAYS_FREE.includes(f))).toEqual([]);
  });

  /*
   * The other half of that change: PUE is readable but not settable, so the fields it is
   * derived from have to be nameable or the quantity is unreachable. Removing "design pue"
   * from the vocabulary without adding these left an owner able to ask what the PUE was
   * and unable to say anything that would move it.
   */
  it('names the loop temperature a goal asks to move, since that is what moves PUE now', () => {
    const named = fieldsNamedBy('Warm the liquid supply temperature to forty degrees');
    expect(named.has('technical.fwsLiquidSupplyTempC')).toBe(true);
    expect(named.has('technical.fwsAirSupplyTempC')).toBe(false);
    expect(unnamedIn('technical', { fwsLiquidSupplyTempC: 40 }, named)).toEqual([]);
  });

  it('counts a steer the same as the goal', () => {
    const named = fieldsNamedBy('Build a Kuwait case', 'use a twelve year tenor');
    expect(named.has('finance.debtTenorYears')).toBe(true);
  });

  it('does not read a phrase inside another word', () => {
    expect(fieldsNamedBy('the groups meet in the pueblo').has('technical.upsEfficiencyPct')).toBe(false);
    // Nothing but the label, so no phrase matched inside a word anywhere in the registry.
    expect([...fieldsNamedBy('the groups meet in the pueblo')].filter((f) => !ALWAYS_FREE.includes(f))).toEqual([]);
  });
});

describe('the region-seeded set', () => {
  it('is measured from the defaults, and holds what choosing a region actually sets', () => {
    for (const f of ['technical.region', 'energy.tariffUsdPerKwh', 'finance.taxRatePct', 'cost.regionalCostIndex', 'commercial.priceUsdPerKwMonth']) {
      expect(REGION_SEEDED.has(f), f).toBe(true);
    }
    expect(REGION_SEEDED.has('finance.gearingPct')).toBe(false);
    // Measured, not assumed: the shipped climates all carry the same typical loop, so
    // choosing a region does not move it.
    expect(REGION_SEEDED.has('technical.fwsLiquidSupplyTempC')).toBe(false);
  });
});

describe('the keys a call touches outside the named set', () => {
  it('lists them by key, in the call\'s order', () => {
    const named = new Set(['finance.gearingPct', 'technical.projectName']);
    expect(unnamedIn('finance', { gearingPct: 60, debtTenorYears: 12, interestRatePct: 6 }, named)).toEqual(['debtTenorYears', 'interestRatePct']);
    expect(unnamedIn('finance', { gearingPct: 60 }, named)).toEqual([]);
  });
});
