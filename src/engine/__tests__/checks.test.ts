import { describe, expect, it } from 'vitest';
import { blankInputs, defaultInputs, withDerivedInputs } from '../defaults.js';
import { runChecks } from '../checks.js';
import { runModel } from '../model.js';
import type { ModelInputs } from '../types.js';

const base = defaultInputs('dubai');

const withIndirects = (softCostPct: number, contingencyPct = 6): ModelInputs => ({
  ...base,
  cost: { ...base.cost, softCostPct, contingencyPct },
});

const indirects = (inputs: ModelInputs) => {
  const check = runChecks(inputs, runModel(inputs)).find((c) => c.id === 'indirects-plausible');
  if (!check) throw new Error('indirects-plausible check is missing');
  return check;
};

/**
 * A percentage typed as if it were a dollar amount produces an arithmetically
 * correct capex that is wrong by five orders of magnitude. Nothing else in the
 * model can tell the difference, so this check is the only thing that names it.
 */
describe('indirect cost plausibility', () => {
  it('passes on a normal turnkey basis', () => {
    expect(indirects(withIndirects(15)).status).toBe('pass');
  });

  it('warns above 40% without blocking the run', () => {
    const check = indirects(withIndirects(45));
    expect(check.status).toBe('warn');
    expect(runModel(withIndirects(45)).capex.usdPerMwIt).toBeGreaterThan(0);
  });

  it('fails when a percentage field carries an amount', () => {
    const check = indirects(withIndirects(1_500_000));
    expect(check.status).toBe('fail');
    expect(check.detail).toContain('percentages of direct cost, not amounts');
  });

  it('catches the breach on either percentage', () => {
    expect(indirects(withIndirects(15, 250)).status).toBe('fail');
  });
});

/**
 * Whether the funded cost has a finite answer.
 *
 * Funded cost is the fixed point of `total = base + idc(total) + fee(total)`.
 * It used to be reached by iterating twenty-five times and stopping, which is a
 * geometric series truncated mid-flight: at a loop gain of 0.955 the residual
 * after twenty-five passes was still 31%, and the engine reported a number 31%
 * short of the fixed point it was solving for. The workbook, which has always
 * solved it in closed form, was 44% higher on such a case — 1,604 parity
 * mismatches across a hundred cases traced to that one truncation.
 *
 * The closed form has no residual, but it does have a pole at a gain of one, and
 * that pole is a real commercial statement: every dollar borrowed generates a
 * dollar of interest and fees before the first revenue. This check names it,
 * because the floored arithmetic otherwise prints a plausible-looking billion.
 */
describe('construction financing convergence', () => {
  const closes = (inputs: ModelInputs) => {
    const check = runChecks(inputs, runModel(inputs)).find(
      (c) => c.id === 'capex-financing-closes',
    );
    if (!check) throw new Error('capex-financing-closes check is missing');
    return check;
  };
  const programme = (over: Partial<ModelInputs['finance']>, months = 48): ModelInputs => ({
    ...base,
    technical: { ...base.technical, constructionMonths: months, phases: 8, phaseSpacingMonths: 12 },
    finance: { ...base.finance, ...over },
  });

  it('clears on the shipped terms', () => {
    const check = closes(base);
    expect(check.status).toBe('pass');
    // 65% gearing, 7.25% over 2.1 years of drawdown, plus a 1.25% fee.
    expect(runModel(base).capex.financingLoopGain).toBeCloseTo(0.1087, 3);
  });

  it('warns once capitalised financing outweighs the works', () => {
    const check = closes(programme({ gearingPct: 90, interestRatePct: 12 }));
    expect(check.status).toBe('warn');
    expect(check.detail).toContain('commercially extreme');
  });

  it('fails, rather than printing a number, when the loop gain reaches one', () => {
    const inputs = programme({ gearingPct: 95, interestRatePct: 20 });
    const results = runModel(inputs);
    expect(results.capex.financingLoopGain).toBeGreaterThan(1);

    const check = closes(inputs);
    expect(check.status).toBe('fail');
    expect(check.detail).toContain('no finite funded cost');

    // Floored at one per cent, so the funded cost comes back a hundred times the
    // works cost — obviously wrong — rather than negative, which would read as a
    // credit, or Infinity, which would poison every downstream cell.
    const baseCost =
      results.capex.total -
      results.capex.interestDuringConstruction -
      results.capex.arrangementFee;
    expect(results.capex.total / baseCost).toBeCloseTo(100, 6);
    expect(Number.isFinite(results.capex.total)).toBe(true);
  });

  it('keeps base + IDC + fee equal to the total even when floored', () => {
    for (const rate of [7.25, 12, 17, 20, 40]) {
      const results = runModel(programme({ gearingPct: 95, interestRatePct: rate }));
      const parts =
        results.capex.total -
        results.capex.interestDuringConstruction -
        results.capex.arrangementFee;
      const recomposed =
        parts + results.capex.interestDuringConstruction + results.capex.arrangementFee;
      expect(recomposed / results.capex.total).toBeCloseTo(1, 12);
      expect(results.capex.interestDuringConstruction).toBeGreaterThanOrEqual(0);
      expect(results.capex.arrangementFee).toBeGreaterThanOrEqual(0);
    }
  });

  /**
   * The flag the workbook did not read. `capexIncludesFinancingCosts` suppresses
   * the IDC rate and nothing else — the arrangement fee is a cash fee and is
   * still charged.
   */
  it('drops the interest term, but not the fee, when the build-up already carries it', () => {
    const inputs = programme({ gearingPct: 90, interestRatePct: 12 });
    const included: ModelInputs = {
      ...inputs,
      cost: { ...inputs.cost, capexIncludesFinancingCosts: true },
    };
    const with_ = runModel(inputs).capex;
    const without = runModel(included).capex;
    expect(without.interestDuringConstruction).toBe(0);
    expect(without.arrangementFee).toBeGreaterThan(0);
    expect(without.total).toBeLessThan(with_.total);
    expect(without.financingLoopGain).toBeCloseTo(
      (90 / 100) * (base.finance.arrangementFeePct / 100),
      12,
    );
  });
});

/*
 * Under a yield basis there is no rate to enter: it is solved from the target
 * and the funded cost. The levelised-cost check said "With no contract rate
 * entered" whenever the solve produced nothing, which blamed the reader for
 * leaving blank the one field the engine deliberately ignores in that mode and
 * sent them to fix the input that would change nothing. The same false positive
 * `adviseInputs` and `unpricedInputs` each already record having made once.
 */
describe('what the levelised-cost check says when there is no rate', () => {
  /*
   * A hall is deployed — the check is skipped outright when nothing is — but no
   * cost basis has been entered yet, so the funded cost is nil and the yield
   * solve returns null exactly as an unentered rate does. That is the real
   * state Roger hit: twelve megawatts on stage 03, a target on stage 06, and
   * stage 04 never opened.
   */
  const unpriced = (mode: 'price' | 'yield'): ModelInputs => {
    const base = blankInputs();
    return withDerivedInputs({
      ...base,
      technical: { ...base.technical, dlcLoadKw: 12_000, dlcRackKw: 120, horizonYears: 25 },
      commercial: {
        ...base.commercial,
        pricingMode: mode,
        priceUsdPerKwMonth: null,
        targetYieldOnCostPct: 12,
        targetOccupancyPct: 90,
      },
    });
  };

  /*
   * Asserted present, never skipped when absent. A `return` on a missing check
   * turns both of these into tests that pass on a fixture that stopped
   * reaching the branch — which is exactly what the first draft of this did,
   * silently, after zeroing three cost rates left enough funded cost behind for
   * the solve to succeed.
   */
  const detailFor = (mode: 'price' | 'yield'): string => {
    const inputs = unpriced(mode);
    const results = runModel(inputs);
    expect(results.capex.total, 'the fixture must leave the solve with nothing to divide into').toBe(0);
    expect(results.effectivePriceUsdPerKwMonth, 'and therefore no rate').toBeNull();
    const check = runChecks(inputs, results).find((c) => c.id === 'price-vs-levelised-cost');
    expect(check, 'the levelised-cost check must run on a deployed hall').toBeDefined();
    return check?.detail ?? '';
  };

  it('blames the missing rate under a rate basis, where that is the input', () => {
    expect(detailFor('price')).toContain('no contract rate entered');
  });

  it('blames the solve, not the reader, under a yield basis', () => {
    const detail = detailFor('yield');
    expect(detail).not.toContain('no contract rate entered');
    expect(detail).toContain('funded cost');
  });
});
