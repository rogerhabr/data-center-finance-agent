import { describe, expect, it } from 'vitest';
import { runChecks } from '../checks.js';
import { adviceFor, adviseInputs } from '../advice.js';
import { defaultInputs } from '../defaults.js';
import { weightedAverageCostOfCapital } from '../finance.js';
import { runModel } from '../model.js';
import type { ModelInputs } from '../types.js';

/**
 * The cost of capital.
 *
 * The discount rate used to be a free-standing number doing three jobs — NPV,
 * both levelised measures, and the IRR hurdle — with nothing connecting it to
 * the capital structure it was supposed to describe. Sweeping gearing on the
 * sensitivity grid moved the levered return and left the NPV completely still.
 */

const base = defaultInputs('dubai');
const clone = (mutate: (i: ModelInputs) => void): ModelInputs => {
  const copy: ModelInputs = JSON.parse(JSON.stringify(base));
  mutate(copy);
  return copy;
};

describe('the WACC formula', () => {
  it('takes the debt leg after tax and the equity leg before it', () => {
    // 70% at 6% pre-tax with 20% tax → 0.7 x 4.8 + 0.3 x 15 = 3.36 + 4.5.
    expect(weightedAverageCostOfCapital(70, 6, 20, 15)).toBeCloseTo(7.86, 10);
  });

  it('collapses to the cost of equity ungeared, and to debt fully geared', () => {
    expect(weightedAverageCostOfCapital(0, 6, 20, 15)).toBeCloseTo(15, 10);
    expect(weightedAverageCostOfCapital(100, 6, 20, 15)).toBeCloseTo(4.8, 10);
  });

  it('ignores the tax shield when there is no tax', () => {
    expect(weightedAverageCostOfCapital(50, 6, 0, 14)).toBeCloseTo(10, 10);
  });

  it('refuses to extrapolate past 0% and 100% gearing', () => {
    expect(weightedAverageCostOfCapital(140, 6, 20, 15)).toBeCloseTo(4.8, 10);
    expect(weightedAverageCostOfCapital(-40, 6, 20, 15)).toBeCloseTo(15, 10);
  });
});

describe('which rate the engine discounts at', () => {
  it('publishes the WACC whichever basis is in use', () => {
    const derived = runModel(clone((i) => (i.finance.discountRateBasis = 'wacc')));
    const entered = runModel(clone((i) => (i.finance.discountRateBasis = 'entered')));
    expect(derived.waccPct).toBeCloseTo(entered.waccPct, 12);
    expect(derived.waccPct).toBeGreaterThan(0);
  });

  it('uses the WACC on a derived basis and the entered rate otherwise', () => {
    const derived = runModel(clone((i) => (i.finance.discountRateBasis = 'wacc')));
    expect(derived.discountRatePctUsed).toBeCloseTo(derived.waccPct, 12);

    const entered = runModel(
      clone((i) => {
        i.finance.discountRateBasis = 'entered';
        i.finance.discountRatePct = 11.25;
      }),
    );
    expect(entered.discountRatePctUsed).toBeCloseTo(11.25, 12);
  });

  it('ignores the entered rate entirely when deriving', () => {
    const a = runModel(
      clone((i) => {
        i.finance.discountRateBasis = 'wacc';
        i.finance.discountRatePct = 4;
      }),
    );
    const b = runModel(
      clone((i) => {
        i.finance.discountRateBasis = 'wacc';
        i.finance.discountRatePct = 30;
      }),
    );
    expect(a.projectNpv!).toBeCloseTo(b.projectNpv!, 6);
  });
});

describe('the feedback loop that was missing', () => {
  const npvAt = (gearing: number, basis: 'wacc' | 'entered', isolate = true) =>
    runModel(
      clone((i) => {
        i.finance.discountRateBasis = basis;
        i.finance.gearingPct = gearing;
        // Both financing costs that get capitalised into capex scale with the
        // debt quantum, so both have to be switched off to isolate the discount
        // rate as the only channel from gearing to the unlevered NPV. Note that
        // `capexIncludesFinancingCosts` zeroes the IDC rate alone — the
        // arrangement fee is a separate lever and survives it.
        i.cost.capexIncludesFinancingCosts = isolate;
        if (isolate) i.finance.arrangementFeePct = 0;
      }),
    );

  it('moves the discount rate when gearing moves, on a derived basis', () => {
    const low = npvAt(40, 'wacc');
    const high = npvAt(80, 'wacc');
    // Debt is cheaper than equity after tax, so more of it lowers the WACC.
    expect(high.waccPct).toBeLessThan(low.waccPct);
    // And a lower discount rate on the same unlevered cash raises the NPV.
    expect(high.projectNpv!).toBeGreaterThan(low.projectNpv!);
  });

  it('leaves the NPV completely still on an entered rate — the old behaviour', () => {
    // With no IDC in the capex the project cash flow is genuinely unlevered, so
    // gearing cannot reach it. A hand-entered rate does not react either, and the
    // number does not move at all. That silence is why the WACC basis exists.
    expect(npvAt(40, 'entered').projectNpv!).toBeCloseTo(npvAt(80, 'entered').projectNpv!, 6);
  });

  it('moves the levelised cost too, since it is discounted at the same rate', () => {
    expect(npvAt(80, 'wacc').levelisedCostUsdPerKwMonth).toBeLessThan(
      npvAt(40, 'wacc').levelisedCostUsdPerKwMonth,
    );
  });

  /**
   * The channel by which gearing reaches the *unlevered* return even on a fixed
   * rate: interest during construction and the arrangement fee are both
   * capitalised into capex, and both scale with the debt quantum. So the project
   * cash flow is not strictly unlevered whenever either is live. Small — under a
   * percent on the reference case — but real, and worth knowing before quoting
   * an unlevered IRR as independent of the capital structure.
   */
  it('still reaches the unlevered return through capitalised financing cost', () => {
    const low = npvAt(40, 'entered', false);
    const high = npvAt(80, 'entered', false);
    expect(high.capex.interestDuringConstruction).toBeGreaterThan(
      low.capex.interestDuringConstruction,
    );
    expect(high.capex.arrangementFee).toBeGreaterThan(low.capex.arrangementFee);
    // More debt, more capitalised financing cost, a bigger funded cost and a
    // smaller unlevered NPV — with the discount rate held completely still.
    expect(high.projectNpv!).toBeLessThan(low.projectNpv!);
  });
});

describe('guidance', () => {
  it('stops on a zero cost of equity only when the WACC is in use', () => {
    const derived = adviseInputs(
      clone((i) => {
        i.finance.discountRateBasis = 'wacc';
        i.finance.costOfEquityPct = 0;
      }),
    );
    expect(adviceFor(derived, 'finance', 'costOfEquityPct')?.level).toBe('stop');

    const entered = adviseInputs(
      clone((i) => {
        i.finance.discountRateBasis = 'entered';
        i.finance.costOfEquityPct = 0;
        i.finance.discountRatePct = 10;
      }),
    );
    expect(adviceFor(entered, 'finance', 'costOfEquityPct')).toBeUndefined();
  });

  it('does not demand an entered rate when the rate is derived', () => {
    const list = adviseInputs(
      clone((i) => {
        i.finance.discountRateBasis = 'wacc';
        i.finance.discountRatePct = 0;
      }),
    );
    expect(adviceFor(list, 'finance', 'discountRatePct')).toBeUndefined();
  });

  it('flags an entered rate that has drifted from the cost of capital', () => {
    const inputs = clone((i) => {
      i.finance.discountRateBasis = 'entered';
      i.finance.discountRatePct = 20;
      i.finance.costOfEquityPct = 15;
    });
    const check = runChecks(inputs, runModel(inputs)).find((c) => c.id === 'discount-vs-wacc');
    expect(check?.status).toBe('warn');
    expect(check?.detail).toContain('above');
  });

  it('says nothing when the entered rate sits near the WACC', () => {
    const inputs = clone((i) => {
      i.finance.discountRateBasis = 'entered';
      i.finance.costOfEquityPct = 15;
      i.finance.discountRatePct = weightedAverageCostOfCapital(
        i.finance.gearingPct,
        i.finance.interestRatePct,
        i.finance.taxRatePct,
        15,
      );
    });
    const check = runChecks(inputs, runModel(inputs)).find((c) => c.id === 'discount-vs-wacc');
    expect(check?.status).toBe('pass');
  });

  it('raises the comparison only when there is a capital structure to compare to', () => {
    const inputs = clone((i) => {
      i.finance.discountRateBasis = 'entered';
      i.finance.gearingPct = 0;
      i.finance.costOfEquityPct = 0;
    });
    expect(
      runChecks(inputs, runModel(inputs)).find((c) => c.id === 'discount-vs-wacc'),
    ).toBeUndefined();
  });

  it('tests the IRR against the rate actually used, not the entered field', () => {
    const inputs = clone((i) => {
      i.finance.discountRateBasis = 'wacc';
      i.finance.discountRatePct = 95;
    });
    const results = runModel(inputs);
    const check = runChecks(inputs, results).find((c) => c.id === 'irr-vs-hurdle');
    expect(check?.label).toContain('WACC');
    expect(check?.value).toContain(results.waccPct.toFixed(1));
    expect(check?.value).not.toContain('95.0');
  });
});
