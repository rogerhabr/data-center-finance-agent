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

/**
 * The reporting decomposition, tested against the identities it has to satisfy.
 *
 * A monitoring team reads three ratios and a cushion. None of them is worth having
 * unless it reconciles: TVPI has to be DPI plus RVPI on every case, the cushion has
 * to be the cash it claims at the year it claims, and "no debt service" has to read
 * as no cushion rather than as no headroom. These are identities, so they are tested
 * as identities across a spread of cases rather than spot-checked on one.
 */
describe('the ILPA decomposition reconciles', () => {
  const cases: Array<[string, ModelInputs]> = [
    ['reference', base],
    ['ungeared', at({ gearingPct: 0 })],
    ['highly geared', at({ gearingPct: 80 })],
    ['short hold', at({ exitYear: 4 })],
    ['long hold', at({ exitYear: 20 })],
    ['no terminal value', at({ terminalValueBasis: 'entered', terminalValueUsd: 0 })],
    ['thin exit multiple', at({ exitEbitdaMultiple: 6 })],
    ['rich exit multiple', at({ exitEbitdaMultiple: 30 })],
  ];

  it('has TVPI equal to DPI plus RVPI, on every case', () => {
    let checked = 0;
    const off: string[] = [];
    for (const [name, inputs] of cases) {
      const pe = runPrivateEquity(inputs, runModel(inputs));
      if (pe.tvpi === null) continue;
      checked += 1;
      const sum = (pe.dpi ?? 0) + (pe.rvpi ?? 0);
      if (Math.abs(sum - pe.tvpi) > 1e-9) {
        off.push(`${name}: ${pe.dpi} + ${pe.rvpi} = ${sum} against TVPI ${pe.tvpi}`);
      }
    }
    // The denominator. A loop that skipped every case would pass in silence.
    expect(checked).toBeGreaterThanOrEqual(7);
    expect(off).toEqual([]);
  });

  it('carries TVPI and gross MOIC as the same number under both names', () => {
    // They are the same quantity. Two fields that could disagree would be the
    // two-numbers-for-one-quantity defect in a reporting template.
    for (const [, inputs] of cases) {
      const pe = runPrivateEquity(inputs, runModel(inputs));
      expect(pe.tvpi).toBe(pe.grossMoic);
    }
  });

  it('keeps the exit out of DPI, which is the whole point of the split', () => {
    /**
     * Sold for nothing with the debt still outstanding, the exit does not contribute
     * zero — it contributes a loss. The equity hands over an asset worth less than
     * the loan against it, so the realisation is negative and DPI is *larger* than
     * TVPI. That reads oddly until you say it in words: operations returned more
     * than the deal did, because the sale took some of it back.
     *
     * A first version clamped the realisation at zero, which made DPI exceed the
     * TVPI it is a component of. A residual that can only be positive is a floor,
     * not a residual.
     */
    const noExit = at({ terminalValueBasis: 'entered', terminalValueUsd: 0 });
    const pe = runPrivateEquity(noExit, runModel(noExit));
    expect(runModel(noExit).exitEquityValue).toBeLessThan(0);
    expect(pe.rvpi!).toBeLessThan(0);
    expect(pe.dpi!).toBeGreaterThan(pe.tvpi!);
    // And the identity still holds, which is the point of taking it as a residual.
    expect(pe.dpi! + pe.rvpi!).toBeCloseTo(pe.tvpi!, 12);
    expect(pe.exitDependencePct!).toBeLessThan(0);
  });

  it('reports a positive exit as a positive realisation, for contrast', () => {
    // The ordinary case, so the negative one above is not the only shape tested.
    const pe = runPrivateEquity(base, runModel(base));
    expect(pe.rvpi!).toBeGreaterThan(0);
    expect(pe.dpi!).toBeGreaterThan(0);
    expect(pe.dpi!).toBeLessThan(pe.tvpi!);
    expect(pe.exitDependencePct!).toBeGreaterThan(0);
  });

  it('raises exit dependence when the exit multiple is richer', () => {
    const thin = runPrivateEquity(at({ exitEbitdaMultiple: 6 }), runModel(at({ exitEbitdaMultiple: 6 })));
    const rich = runPrivateEquity(at({ exitEbitdaMultiple: 30 }), runModel(at({ exitEbitdaMultiple: 30 })));
    expect(rich.exitDependencePct!).toBeGreaterThan(thin.exitDependencePct!);
    // And operations return the same cash either way — the multiple only moves the
    // sale, so DPI should be untouched by it.
    expect(rich.dpi).toBeCloseTo(thin.dpi!, 9);
  });

  it('states exit dependence as the share RVPI is of TVPI', () => {
    let checked = 0;
    for (const [name, inputs] of cases) {
      const pe = runPrivateEquity(inputs, runModel(inputs));
      if (pe.exitDependencePct === null || pe.tvpi === null || pe.tvpi === 0) continue;
      checked += 1;
      expect(pe.exitDependencePct, name).toBeCloseTo((pe.rvpi! / pe.tvpi) * 100, 6);
    }
    expect(checked).toBeGreaterThanOrEqual(7);
  });
});

describe('the covenant cushion', () => {
  it('is null when there is no debt service, not zero', () => {
    // No measurement is not a measurement of zero. A zero cushion means the
    // covenant is exactly binding, which is the opposite of having no covenant.
    const pe = runPrivateEquity(at({ gearingPct: 0 }), runModel(at({ gearingPct: 0 })));
    expect(pe.cfadsHeadroomPct).toBeNull();
    expect(pe.cfadsHeadroomUsd).toBeNull();
    expect(pe.bindingCovenantYear).toBeNull();
  });

  it('is negative exactly when the covenant is breached, and positive when it is not', () => {
    let checked = 0;
    for (const covenant of [1.0, 1.1, 1.2, 1.3, 1.5, 1.8]) {
      const inputs = at({ dscrCovenant: covenant });
      const results = runModel(inputs);
      const pe = runPrivateEquity(inputs, results);
      const cover = results.minDscrStabilised;
      if (cover === null || pe.cfadsHeadroomPct === null) continue;
      checked += 1;
      // The sign of the cushion and the verdict on the covenant are the same fact.
      expect(pe.cfadsHeadroomPct < 0, `covenant ${covenant}`).toBe(cover < covenant);
    }
    expect(checked).toBe(6);
  });

  it('reconciles to the cash it claims, at the year it claims', () => {
    const inputs = at({ dscrCovenant: 1.1 });
    const results = runModel(inputs);
    const pe = runPrivateEquity(inputs, results);
    const year = pe.bindingCovenantYear!;
    const period = results.periods.find((p) => p.year === year)!;

    // Recomputed here from the period rather than read back off the analysis.
    expect(pe.cfadsHeadroomUsd!).toBeCloseTo(period.cfads - 1.1 * period.debtService, 6);
    expect(pe.cfadsHeadroomPct!).toBeCloseTo((1 - 1.1 / period.dscr!) * 100, 9);
  });

  /**
   * The window is load-bearing, and the reference case cannot show it.
   *
   * The covenant is tested on the stabilised asset, not on the ramp. On the
   * reference case no ramp year carries debt service at all, so restricting the
   * window changes nothing and a test built on it passed with the restriction
   * removed — which mutation testing duly showed.
   *
   * A twenty-four month lease-up is the case that discriminates: two ramp years
   * carry service at a DSCR as low as 0.56 while the stabilised asset never goes
   * below 1.29. Measuring the cushion over the ramp would report cash flow as
   * already 130% short of a covenant the ramp is not tested against, and every
   * sound case with a slow lease-up would read as a breach.
   */
  it('ignores the ramp even when the ramp is far worse than the stabilised asset', () => {
    const inputs: ModelInputs = {
      ...base,
      commercial: { ...base.commercial, leaseUpMonths: 24 },
    };
    const results = runModel(inputs);
    const serviced = results.periods.filter((p) => p.debtService > 0 && p.dscr !== null);
    const ramp = serviced.filter((p) => p.year < results.stabilisedYear);
    const stabilised = serviced.filter((p) => p.year >= results.stabilisedYear);

    // The premise: the ramp really is worse, so the window has something to exclude.
    expect(ramp.length, 'no ramp year carries debt service, so this proves nothing').toBeGreaterThan(0);
    const rampWorst = Math.min(...ramp.map((p) => p.dscr!));
    const stabilisedWorst = Math.min(...stabilised.map((p) => p.dscr!));
    expect(rampWorst).toBeLessThan(stabilisedWorst);

    const pe = runPrivateEquity(inputs, results);
    // The cushion is measured on the stabilised figure, not the ramp one.
    expect(pe.bindingCovenantYear!).toBeGreaterThanOrEqual(results.stabilisedYear);
    expect(results.periods.find((p) => p.year === pe.bindingCovenantYear)!.dscr).toBeCloseTo(
      stabilisedWorst,
      12,
    );
    // And the answer differs from what the ramp would have given, which is what
    // makes the restriction worth having.
    const rampCushion = (1 - base.finance.dscrCovenant / rampWorst) * 100;
    expect(Math.abs(pe.cfadsHeadroomPct! - rampCushion)).toBeGreaterThan(20);
  });

  it('binds at the worst stabilised year, not the worst year overall', () => {
    const inputs = base;
    const results = runModel(inputs);
    const pe = runPrivateEquity(inputs, results);
    const year = pe.bindingCovenantYear!;
    // Inside the covenanted window: the ramp is not tested, so a thin ramp year
    // must not be reported as the binding one.
    expect(year).toBeGreaterThanOrEqual(results.stabilisedYear);
    const covenanted = results.periods.filter(
      (p) => p.year >= results.stabilisedYear && p.debtService > 0 && p.dscr !== null,
    );
    const worst = Math.min(...covenanted.map((p) => p.dscr!));
    expect(results.periods.find((p) => p.year === year)!.dscr).toBeCloseTo(worst, 12);
  });

  it('thins as the covenant tightens, monotonically', () => {
    const cushions = [1.0, 1.1, 1.2, 1.3, 1.5, 1.8].map(
      (c) => runPrivateEquity(at({ dscrCovenant: c }), runModel(at({ dscrCovenant: c }))).cfadsHeadroomPct!,
    );
    for (let i = 1; i < cushions.length; i += 1) {
      expect(cushions[i]!, `covenant step ${i}`).toBeLessThan(cushions[i - 1]!);
    }
  });

  it('agrees with the ratio it is derived from', () => {
    // A cushion of x% means cash flow times (1-x) lands exactly on the covenant.
    const inputs = at({ dscrCovenant: 1.1 });
    const results = runModel(inputs);
    const pe = runPrivateEquity(inputs, results);
    const period = results.periods.find((p) => p.year === pe.bindingCovenantYear)!;
    const reduced = period.cfads * (1 - pe.cfadsHeadroomPct! / 100);
    expect(reduced / period.debtService).toBeCloseTo(1.1, 9);
  });
});
