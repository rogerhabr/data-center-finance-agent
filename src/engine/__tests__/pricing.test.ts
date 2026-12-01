// The two yields, and the rent that churn takes back.
//
// Three numbers in this area were being conflated on screen: the yield on
// contracted rent (what the target sets and the rate is solved from), the yield
// on the rent actually billed (lower by the churn rate), and the development
// yield (stabilised EBITDA over the same cost, lower again by the operating
// margin). The Assumptions stage labelled the first as the third and showed the
// third's numerator under the first's number, so a reader dividing the figures
// printed in front of them got a different answer from the one beside them.
//
// These pin each measure to its own definition, and pin the relationships
// between them, so the three cannot drift back together.
import { describe, expect, it } from 'vitest';
import { defaultInputs, withDerivedInputs } from '../defaults.js';
import { runModel } from '../model.js';
import {
  annualRent,
  billedKw,
  contractedKw,
  priceForYieldOnCost,
  yieldOnBilledRentPct,
  yieldOnCostPct,
} from '../pricing.js';
import type { ModelInputs } from '../types.js';

const withChurn = (churnPct: number, over: Partial<ModelInputs['commercial']> = {}): ModelInputs => {
  const base = withDerivedInputs(defaultInputs());
  return withDerivedInputs({
    ...base,
    commercial: { ...base.commercial, churnPct, ...over },
  });
};

describe('contracted capacity against billed capacity', () => {
  it('bills less than it contracts, by exactly the churn rate', () => {
    const inputs = withChurn(10);
    expect(billedKw(inputs)).toBeCloseTo(contractedKw(inputs) * 0.9, 6);
  });

  it('bills everything it contracts when nothing churns', () => {
    const inputs = withChurn(0);
    expect(billedKw(inputs)).toBe(contractedKw(inputs));
  });

  // The denominator. If `contractedKw` ever returns nothing, every ratio below
  // is nought over nought and every assertion here passes vacuously.
  it('has capacity to measure in the first place', () => {
    expect(contractedKw(withChurn(0))).toBeGreaterThan(0);
  });
});

describe('the yield the target sets', () => {
  it('delivers the quoted yield on contracted rent, exactly', () => {
    const inputs = withChurn(0, { pricingMode: 'yield', targetYieldOnCostPct: 12 });
    const results = runModel(inputs);
    expect(results.yieldOnCostPct).toBeCloseTo(12, 6);
  });

  // The thing that was invisible. The rate is solved against capacity contracted
  // before churn — the engine's deliberate definition, mirrored in the exported
  // workbook — so the rent that actually arrives earns less than the target, and
  // the entered figure is not the return on the money.
  it('earns less than the target on the rent actually billed, once churn bites', () => {
    const results = runModel(withChurn(10, { pricingMode: 'yield', targetYieldOnCostPct: 12 }));
    expect(results.yieldOnCostPct).toBeCloseTo(12, 6);
    expect(results.yieldOnBilledRentPct).toBeCloseTo(10.8, 6);
    expect(results.yieldOnBilledRentPct).toBeLessThan(results.yieldOnCostPct);
  });

  it('shows the same figure twice when there is no churn to separate them', () => {
    const results = runModel(withChurn(0, { pricingMode: 'yield', targetYieldOnCostPct: 12 }));
    expect(results.yieldOnBilledRentPct).toBeCloseTo(results.yieldOnCostPct, 9);
  });

  it('leaves the solved rate untouched by churn, which is what made this hard to see', () => {
    const rate = (churn: number) =>
      runModel(withChurn(churn, { pricingMode: 'yield', targetYieldOnCostPct: 12 }))
        .effectivePriceUsdPerKwMonth;
    expect(rate(10)).toBeCloseTo(rate(0) ?? 0, 6);
  });
});

describe('the development yield is a different number', () => {
  // The label that was wrong. On the shipped default case the rent yield reads
  // 15.63% and stabilised EBITDA over the same cost is 11.33% — the row showed
  // the first and described the second, four points apart.
  it('sits below the rent yield by the operating margin, and is not it', () => {
    const results = runModel(withDerivedInputs(defaultInputs()));
    expect(results.yieldOnCostPct).toBeGreaterThan(0);
    expect(results.developmentYieldPct).toBeGreaterThan(0);
    expect(results.developmentYieldPct).toBeLessThan(results.yieldOnCostPct);
  });

  it('is stabilised EBITDA over funded cost, which is what the row now claims', () => {
    const results = runModel(withDerivedInputs(defaultInputs()));
    expect(results.developmentYieldPct).toBeCloseTo(
      (results.stabilisedEbitda / results.capex.total) * 100,
      9,
    );
  });

  // The subtitle under "Resulting yield on cost" prints a numerator the reader
  // can divide by the cost beside it. This is that division.
  it('is NOT what the rent yield divides, which is the error being fixed', () => {
    const inputs = withDerivedInputs(defaultInputs());
    const results = runModel(inputs);
    const impliedNumerator = (results.yieldOnCostPct / 100) * results.capex.total;
    // Not within $100k of the EBITDA — they are tens of millions apart, and the
    // row claimed they were the same figure.
    expect(Math.abs(impliedNumerator - results.stabilisedEbitda)).toBeGreaterThan(100_000);
    // The numerator the row now prints is the contracted rent the solve used.
    expect(impliedNumerator).toBeCloseTo(
      annualRent(inputs, results.effectivePriceUsdPerKwMonth ?? 0),
      0,
    );
  });
});

describe('the inversion', () => {
  it('round-trips: a rate solved for a target reports that target back', () => {
    const inputs = withChurn(0);
    const cost = runModel(inputs).capex.total;
    const rate = priceForYieldOnCost(inputs, 11, cost);
    expect(rate).not.toBeNull();
    expect(yieldOnCostPct(inputs, rate ?? 0, cost)).toBeCloseTo(11, 9);
  });

  it('has no rate for a yield on nothing', () => {
    const base = withDerivedInputs(defaultInputs());
    const noCapacity = withDerivedInputs({
      ...base,
      technical: { ...base.technical, dlcLoadKw: 0, airLoadKw: 0 },
    });
    expect(priceForYieldOnCost(noCapacity, 12, 100_000_000)).toBeNull();
  });

  it('reports nothing rather than infinity when the cost basis is empty', () => {
    const inputs = withChurn(0);
    expect(yieldOnCostPct(inputs, 150, 0)).toBe(0);
    expect(yieldOnBilledRentPct(inputs, 150, 0)).toBe(0);
  });
});
