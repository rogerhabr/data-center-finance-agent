import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../defaults';
import { runModel } from '../model';
import { irrOf, runPrivateEquity, splitPromote } from '../privateEquity';
import type { ModelInputs } from '../types';

const at = (over: Partial<ModelInputs['finance']> = {}): ModelInputs => {
  const i = defaultInputs('dubai');
  return { ...i, finance: { ...i.finance, ...over } };
};

const base = at();
const baseResults = runModel(base);
const pe = runPrivateEquity(base, baseResults);

/**
 * The equity series is the one thing here that cannot be allowed to drift from
 * the engine. It did, on the first attempt: the period flows already carry the
 * equity injections as negatives, so prepending the invested amount counted it
 * twice and the case came out at minus eighteen per cent against the engine's
 * twenty-eight. Nothing threw, and every other figure on the page looked fine.
 */
describe('the equity series is the engine’s own', () => {
  it('returns exactly the IRR the engine strikes', () => {
    expect(pe.grossIrrPct).not.toBeNull();
    expect(pe.grossIrrPct ?? 0).toBeCloseTo(baseResults.equityIrrWithTvPct ?? 0, 6);
  });

  it('solves an IRR it can check by hand', () => {
    // 100 out, 110 back a year later is 10%.
    expect(irrOf([-100, 110]) ?? 0).toBeCloseTo(10, 6);
    // Doubling over two years is a shade under 41.5%.
    expect(irrOf([-100, 0, 200]) ?? 0).toBeCloseTo(41.4214, 3);
  });

  it('gives no IRR to a series that never turns', () => {
    expect(irrOf([-100, -10, -5])).toBeNull();
    expect(irrOf([100, 200])).toBeNull();
    expect(irrOf([])).toBeNull();
  });

  it('counts capital at risk as what actually went out', () => {
    expect(pe.equityInvested).toBeGreaterThan(0);
    expect(pe.peakEquityAtRisk).toBeGreaterThanOrEqual(pe.equityInvested);
  });
});

describe('the value bridge', () => {
  it('accounts for every dollar of value created', () => {
    // A bridge that does not sum is a bridge that is guessing.
    const summed = pe.bridge.reduce((a, b) => a + b.usd, 0);
    expect(summed).toBeCloseTo(pe.valueCreated, 2);
  });

  it('reconciles value created to proceeds less capital', () => {
    expect(pe.valueCreated).toBeCloseTo(pe.totalProceeds - pe.equityInvested, 6);
  });

  it('names the development spread as the largest line on a greenfield build', () => {
    const top = pe.bridge.filter((b) => b.usd > 0).sort((a, b) => b.usd - a.usd)[0];
    expect(top.label).toContain('Building below market value');
  });

  it('moves deleveraging when the gearing moves, and not otherwise', () => {
    const geared = runPrivateEquity(at({ gearingPct: 80 }), runModel(at({ gearingPct: 80 })));
    const light = runPrivateEquity(at({ gearingPct: 40 }), runModel(at({ gearingPct: 40 })));
    const share = (x: typeof geared) =>
      x.bridge.find((b) => b.label.startsWith('Debt repaid'))?.usd ?? 0;
    expect(share(geared)).toBeGreaterThan(share(light));
  });
});

/**
 * Gross returns are not what the capital receives, and the difference is the
 * whole reason a sponsor runs this.
 */
describe('the promote', () => {
  it('gives the general partner exactly its carry on the profit', () => {
    // 100 in, 300 out, 8% pref over ten years, 20% carry. The pref accrues to
    // more than the profit split, so after return of capital, pref and a full
    // catch-up the GP holds 20% of the 200 of profit.
    const w = splitPromote(100, 300, 8, 20, 10);
    expect(w.lp + w.gp).toBeCloseTo(300, 9);
    expect(w.gp / 200).toBeCloseTo(0.2, 6);
  });

  it('pays nothing to the general partner on a loss', () => {
    const w = splitPromote(100, 90, 8, 20, 5);
    expect(w.gp).toBe(0);
    expect(w.lp).toBe(90);
    expect(w.belowPreferred).toBe(true);
  });

  it('pays nothing above a preferred the case never reaches', () => {
    // Back just over capital, nowhere near an 8% compounded hurdle.
    const w = splitPromote(100, 105, 8, 20, 10);
    expect(w.gp).toBe(0);
    expect(w.belowPreferred).toBe(true);
  });

  it('never distributes more than there is', () => {
    for (const proceeds of [0, 50, 100, 101, 250, 1000]) {
      const w = splitPromote(100, proceeds, 8, 20, 7);
      expect(w.lp + w.gp).toBeCloseTo(proceeds, 9);
      expect(w.lp).toBeGreaterThanOrEqual(0);
      expect(w.gp).toBeGreaterThanOrEqual(0);
    }
  });

  it('leaves the return alone when no promote is set', () => {
    const none = at({ preferredReturnPct: 0, carriedInterestPct: 0 });
    const p = runPrivateEquity(none, runModel(none));
    expect(p.gpPromote).toBe(0);
    expect(p.netIrrPct ?? 0).toBeCloseTo(p.grossIrrPct ?? 0, 6);
  });

  it('costs the limited partner return when one is', () => {
    expect(pe.gpPromote).toBeGreaterThan(0);
    expect(pe.netIrrPct ?? 0).toBeLessThan(pe.grossIrrPct ?? 0);
    expect(pe.netMoic ?? 0).toBeLessThan(pe.grossMoic ?? 0);
    expect(pe.promoteDragPts ?? 0).toBeGreaterThan(0);
  });
});

describe('the downside break-evens', () => {
  it('finds a fall that wipes the equity, and it is a real one', () => {
    const fall = pe.priceFallToZeroEquityPct;
    expect(fall).not.toBeNull();
    expect(fall ?? 0).toBeGreaterThan(0);
    expect(fall ?? 0).toBeLessThan(100);

    // Verified rather than asserted: the case survives just inside the break
    // and does not just outside it.
    const price = base.commercial.priceUsdPerKwMonth;
    const runAt = (factor: number) =>
      runModel({
        ...base,
        commercial: { ...base.commercial, pricingMode: 'price' as const, priceUsdPerKwMonth: price * factor },
      });
    const edge = 1 - (fall ?? 0) / 100;
    expect(runAt(edge + 0.02).exitEquityValue).toBeGreaterThan(0);
    expect(runAt(edge - 0.02).exitEquityValue).toBeLessThanOrEqual(0);
  });

  it('reports zero when the covenant is already breached', () => {
    // The reference case runs below its own covenant, so no fall is needed.
    expect(baseResults.minDscrStabilised ?? 0).toBeLessThan(base.finance.dscrCovenant);
    expect(pe.priceFallToCovenantPct).toBe(0);
  });

  it('reports nothing to break when there is no debt', () => {
    const cash = at({ gearingPct: 0, debtTenorYears: 0 });
    const p = runPrivateEquity(cash, runModel(cash));
    expect(p.priceFallToCovenantPct).toBeNull();
  });
});

describe('the development spread', () => {
  it('is the yield on cost less the exit cap rate', () => {
    expect(pe.exitCapRatePct).not.toBeNull();
    const expected = (baseResults.yieldOnCostPct - (pe.exitCapRatePct ?? 0)) * 100;
    expect(pe.developmentSpreadBps ?? 0).toBeCloseTo(expected, 6);
  });

  it('turns negative when the exit is worth less than the build', () => {
    // A low multiple is a high cap rate: sell at a yield above what it cost to
    // build and the development destroyed value the day it stabilised.
    const poor = at({ exitEbitdaMultiple: 3 });
    const p = runPrivateEquity(poor, runModel(poor));
    expect(p.exitCapRatePct ?? 0).toBeGreaterThan(baseResults.yieldOnCostPct);
    expect(p.developmentSpreadBps ?? 0).toBeLessThan(0);
  });
});

describe('a case with nothing in it', () => {
  it('reports pending rather than a return on nothing', () => {
    const blank = defaultInputs('dubai');
    blank.technical.dlcLoadKw = 0;
    blank.technical.airLoadKw = 0;
    blank.cost.shellUsdPerMw = 0;
    blank.cost.electricalUsdPerMw = 0;
    blank.cost.mechanicalUsdPerMw = 0;
    blank.cost.fitOutUsdPerMw = 0;
    blank.cost.landUsd = 0;
    const p = runPrivateEquity(blank, runModel(blank));
    expect(p.pending).toBe(true);
    expect(p.grossIrrPct).toBeNull();
  });
});

/**
 * The shared break-even solve, against the independent bisection it replaced.
 *
 * Three break-evens — the covenant, the equity value, the preferred return — used
 * to bisect the price axis separately, sixteen halvings each, thirty-eight model
 * runs a panel and a fifth of a second of it. All three are monotone in the rate
 * and, the part that was being thrown away, **all three are readable from the same
 * `ModelResults`**. They are now solved together off one ladder of runs.
 *
 * A faster solve that answers a different question is not a faster solve, so the
 * reference implementation below is the old one, written out, and the test is that
 * they agree to finer than the whole per cent the panel prints.
 */
describe('break-evens solved together match solving them apart', () => {
  /** The superseded implementation: independent bisection, sixteen halvings. */
  const independentFallTo = (
    inputs: ModelInputs,
    broken: (r: ReturnType<typeof runModel>) => boolean,
  ): number | null => {
    const entered =
      inputs.commercial.pricingMode === 'yield'
        ? runModel(inputs).effectivePriceUsdPerKwMonth
        : inputs.commercial.priceUsdPerKwMonth;
    if (!(entered > 0)) return null;
    const at = (factor: number) =>
      runModel({
        ...inputs,
        commercial: { ...inputs.commercial, pricingMode: 'price', priceUsdPerKwMonth: entered * factor },
      });
    if (broken(at(1))) return 0;
    if (!broken(at(0))) return null;
    let intact = 1;
    let gone = 0;
    for (let i = 0; i < 16; i += 1) {
      const mid = (intact + gone) / 2;
      if (broken(at(mid))) gone = mid;
      else intact = mid;
    }
    return (1 - (intact + gone) / 2) * 100;
  };

  const cases: Array<[string, ModelInputs]> = [
    ['reference', base],
    ['single phase', { ...base, technical: { ...base.technical, phases: 1, phaseSpacingMonths: 0 } }],
    ['ungeared', { ...base, finance: { ...base.finance, gearingPct: 0 } }],
    ['highly geared', { ...base, finance: { ...base.finance, gearingPct: 80 } }],
    [
      'priced off a yield target',
      { ...base, commercial: { ...base.commercial, pricingMode: 'yield', targetYieldOnCostPct: 11 } },
    ],
    ['thin price', { ...base, commercial: { ...base.commercial, priceUsdPerKwMonth: 60 } }],
  ];

  it('agrees on all three, on every case, to well inside the printed precision', () => {
    let compared = 0;
    const off: string[] = [];

    for (const [name, inputs] of cases) {
      const results = runModel(inputs);
      const pe = runPrivateEquity(inputs, results);
      const f = inputs.finance;

      const reference = {
        covenantPct:
          f.dscrCovenant > 0 && results.hasDebtService
            ? independentFallTo(inputs, (r) => (r.minDscrStabilised ?? Infinity) < f.dscrCovenant)
            : null,
        zeroEquityPct: independentFallTo(inputs, (r) => r.exitEquityValue <= 0),
        preferredPct: independentFallTo(
          inputs,
          (r) => (r.equityIrrWithTvPct ?? -Infinity) < f.preferredReturnPct,
        ),
      };
      const shared = {
        covenantPct: pe.priceFallToCovenantPct,
        zeroEquityPct: pe.priceFallToZeroEquityPct,
        preferredPct: pe.priceFallToPreferredPct,
      };

      for (const key of ['covenantPct', 'zeroEquityPct', 'preferredPct'] as const) {
        compared += 1;
        const a = reference[key];
        const b = shared[key];
        // Null has to match null: "never breaks" and "breaks at 40%" are not
        // approximately the same answer.
        if ((a === null) !== (b === null)) {
          off.push(`${name}/${key}: reference ${a} against ${b}`);
          continue;
        }
        // A tenth of a percentage point, against a figure printed to the whole.
        if (a !== null && b !== null && Math.abs(a - b) > 0.1) {
          off.push(`${name}/${key}: ${a.toFixed(4)} against ${b.toFixed(4)}`);
        }
      }
    }

    // The denominator. Eighteen comparisons across six cases; a loop that made
    // none would pass this test in silence.
    expect(compared).toBe(18);
    expect(off).toEqual([]);
  });

  it('costs fewer model runs than solving them apart', () => {
    /**
     * Counted by timing rather than by instrumenting the module, because the run
     * count is not part of its interface and should not become part of it just to
     * be testable. Thirty-eight runs against twenty-one is a wide enough gap that
     * a timing comparison is not measuring noise, and the assertion is generous.
     */
    const inputs = base;
    const results = runModel(inputs);
    const f = inputs.finance;

    const timeOf = (fn: () => void): number => {
      fn();
      const t0 = performance.now();
      for (let i = 0; i < 3; i += 1) fn();
      return (performance.now() - t0) / 3;
    };

    const together = timeOf(() => void runPrivateEquity(inputs, results));
    const apart = timeOf(() => {
      independentFallTo(inputs, (r) => (r.minDscrStabilised ?? Infinity) < f.dscrCovenant);
      independentFallTo(inputs, (r) => r.exitEquityValue <= 0);
      independentFallTo(inputs, (r) => (r.equityIrrWithTvPct ?? -Infinity) < f.preferredReturnPct);
    });

    // `runPrivateEquity` does everything the three solves do *and* the whole of
    // the rest of the fund analysis, so beating them outright is the claim.
    expect(together).toBeLessThan(apart);
  });
});
