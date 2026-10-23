import { exitModelYear } from '../exit.js';
import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../defaults.js';
import { runModel } from '../model.js';
import { irrOf, runPrivateEquity, splitPromote } from '../privateEquity.js';
import type { ModelInputs } from '../types.js';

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
        commercial: { ...base.commercial, pricingMode: 'price' as const, priceUsdPerKwMonth: price! * factor },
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
    if (!(entered! > 0)) return null;
    const at = (factor: number) =>
      runModel({
        ...inputs,
        commercial: { ...inputs.commercial, pricingMode: 'price', priceUsdPerKwMonth: entered! * factor },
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

  /**
   * The speed claim is measured, and deliberately not asserted.
   *
   * Solving the three break-evens together took the pass from thirty-eight model runs
   * to twenty-one and the whole panel from 250 ms to 172 ms. Those are real numbers and
   * they are why the change was made.
   *
   * A test asserting them was written and then removed, because it could not be a fair
   * one. `runPrivateEquity` does everything the three independent solves do *and* the
   * whole of the rest of the fund analysis, so the comparison is between unequal
   * workloads — it held on an idle machine and inverted under load, which is a test
   * that reports on the machine rather than on the code. Counting the runs instead
   * would mean exposing a counter on the analysis, and the run count is not part of its
   * interface; it should not become part of it to be testable.
   *
   * What *is* asserted is the thing that would actually be wrong if the sharing broke:
   * the answers, above, across eighteen break-evens on six cases. A regression to
   * independent solves would still produce those answers — it would only be slower —
   * and that is a trade worth naming rather than guarding badly.
   */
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

/**
 * The value bridge, held to reconciling.
 *
 * An attribution with an unexplained remainder has not attributed the thing. The
 * bridge carried a residual of 2.7% of value created and called it "timing, working
 * capital and the parts of the cash flow that do not resolve to a value line" —
 * which is the line an investment committee stops on.
 *
 * It was one quantity. Every other line is struck against the capex the equity
 * funds; `valueCreated` is struck against what the equity actually injected, and on
 * a phased build those differ because phases that reach COD while later phases are
 * still under construction pay for part of them.
 */
describe('the value bridge reconciles, with nothing unattributed', () => {
  const cases: Array<[string, ModelInputs]> = [
    ['reference, four phases', base],
    ['single phase', { ...base, technical: { ...base.technical, phases: 1, phaseSpacingMonths: 0 } }],
    ['eight phases', { ...base, technical: { ...base.technical, phases: 8, phaseSpacingMonths: 6 } }],
    ['ungeared', at({ gearingPct: 0 })],
    ['highly geared', at({ gearingPct: 80 })],
    ['short hold', at({ exitYear: 5 })],
    ['thin exit', at({ exitEbitdaMultiple: 7 })],
  ];

  it('adds up to the value it says was created, on every case', () => {
    let checked = 0;
    const off: string[] = [];
    for (const [name, inputs] of cases) {
      const pe = runPrivateEquity(inputs, runModel(inputs));
      if (pe.pending) continue;
      checked += 1;
      const summed = pe.bridge.reduce((a, l) => a + l.usd, 0);
      /**
       * To machine precision, not to within a dollar.
       *
       * The bridge is an algebraic identity once the self-funding line is in it, and
       * it reconciles at 2.8e-16 relative across these cases. Asserting "within a
       * dollar" on figures in the hundreds of millions would leave room for a real
       * gap of eight significant figures, which is the kind of tolerance that lets a
       * defect live for months.
       */
      const relative = Math.abs(summed - pe.valueCreated) / Math.max(1, Math.abs(pe.valueCreated));
      if (relative > 1e-12) {
        off.push(`${name}: lines sum to ${summed.toFixed(2)} against ${pe.valueCreated.toFixed(2)}`);
      }
    }
    expect(checked).toBeGreaterThanOrEqual(6);
    expect(off).toEqual([]);
  });

  /**
   * A recorded finding: the residual guard cannot fire, and that is the point.
   *
   * The bridge keeps an `Unattributed` line for anything it cannot account for, on a
   * tolerance of five hundredths of a per cent. With the self-funding line in place
   * the residual is floating-point noise, so the guard is unreachable — widening its
   * tolerance back to the old half a per cent changes no test result, which mutation
   * testing duly showed.
   *
   * It is kept because its job is to catch a gap that does not exist *yet*: the day
   * somebody adds a cash flow the attribution does not know about, it should appear
   * as its own line rather than be absorbed. This case pins the two facts that make
   * it inert, so if the reconciliation ever stops being exact the failure lands here
   * — on the identity — rather than silently inside a tolerance.
   */
  it('records that the residual guard is unreachable, because the identity is exact', () => {
    let worst = 0;
    for (const [, inputs] of cases) {
      const pe = runPrivateEquity(inputs, runModel(inputs));
      if (pe.pending) continue;
      const summed = pe.bridge.reduce((a, l) => a + l.usd, 0);
      worst = Math.max(worst, Math.abs(summed - pe.valueCreated) / Math.max(1, Math.abs(pe.valueCreated)));
    }
    // Machine precision, orders of magnitude inside the guard's own tolerance. If
    // this rises, the guard has become load-bearing and needs a test of its own.
    expect(worst).toBeLessThan(1e-12);
  });

  it('needs no unattributed line at all', () => {
    // The residual line still exists, on a much tighter tolerance, so that anything
    // genuinely unexplained shows up again rather than being absorbed. It should not
    // be reached by any of these.
    const unexplained: string[] = [];
    for (const [name, inputs] of cases) {
      const pe = runPrivateEquity(inputs, runModel(inputs));
      if (pe.bridge.some((l) => l.label === 'Unattributed')) unexplained.push(name);
    }
    expect(unexplained).toEqual([]);
  });

  it('names the line that used to be the residual, and gets it exactly right', () => {
    const results = runModel(base);
    const pe = runPrivateEquity(base, results);
    const line = pe.bridge.find((l) => l.label.startsWith('Early revenue'))!;
    expect(line).toBeDefined();
    // Recomputed here rather than read back: the equity's share of the funded cost,
    // less what it actually had to inject.
    expect(line.usd).toBeCloseTo(results.capex.total - results.debtFunded - pe.equityInvested, 6);
    expect(line.usd).toBeGreaterThan(0);
  });

  it('runs the other way on a single-phase build, and says so', () => {
    // With no earlier phase to earn during the build there is nothing to self-fund
    // from, and the equity ends up injecting more than its share of the capex — for
    // the lender's reserve. Same line, opposite sign, different label.
    const single: ModelInputs = {
      ...base,
      technical: { ...base.technical, phases: 1, phaseSpacingMonths: 0 },
    };
    const pe = runPrivateEquity(single, runModel(single));
    const line = pe.bridge.find((l) => l.label === 'Equity beyond its share of capex')!;
    expect(line).toBeDefined();
    expect(line.usd).toBeLessThan(0);
    expect(line.why).toContain('reserve');
  });

  it('self-funds more as the build is split into more phases, through the sign change', () => {
    /**
     * The commercial point: phasing lets the asset pay for part of itself, and more
     * phasing pays for more of it. It is one signed quantity, and it crosses zero —
     * at six-month spacing it runs −26.5M at one phase, −15.9M at two, −3.1M at
     * four, +21.1M at six and +44.6M at eight.
     *
     * So the helper reads it under *either* label. A first version looked only for
     * the positive one and returned negative infinity for the three negative cases,
     * which made the comparison meaningless — it was comparing two sentinels.
     */
    const fundingAt = (phases: number, spacing: number) => {
      const inputs: ModelInputs = {
        ...base,
        technical: { ...base.technical, phases, phaseSpacingMonths: phases === 1 ? 0 : spacing },
      };
      const pe = runPrivateEquity(inputs, runModel(inputs));
      const line = pe.bridge.find(
        (l) => l.label.startsWith('Early revenue') || l.label === 'Equity beyond its share of capex',
      );
      expect(line, `no self-funding line at ${phases} phases`).toBeDefined();
      return line!.usd;
    };

    for (const spacing of [6, 9, 12]) {
      const series = [1, 2, 4, 6, 8].map((n) => fundingAt(n, spacing));
      for (let i = 1; i < series.length; i += 1) {
        expect(series[i]!, `spacing ${spacing}, phase step ${i}`).toBeGreaterThan(series[i - 1]!);
      }
      // And it genuinely crosses zero, so both labels are exercised.
      expect(series[0]!).toBeLessThan(0);
      expect(series[series.length - 1]!).toBeGreaterThan(0);
    }
  });

  it('self-funds more as the phases are spread further apart', () => {
    // More time between CODs is more time for an earlier phase to pay for a later
    // one. The other axis of the same effect.
    const fundingAt = (spacing: number) => {
      const inputs: ModelInputs = {
        ...base,
        technical: { ...base.technical, phases: 6, phaseSpacingMonths: spacing },
      };
      const pe = runPrivateEquity(inputs, runModel(inputs));
      return pe.bridge.find(
        (l) => l.label.startsWith('Early revenue') || l.label === 'Equity beyond its share of capex',
      )!.usd;
    };
    expect(fundingAt(12)).toBeGreaterThan(fundingAt(9));
    expect(fundingAt(9)).toBeGreaterThan(fundingAt(6));
  });

  it('gives every line a share that sums to a hundred per cent', () => {
    const pe = runPrivateEquity(base, runModel(base));
    const shares = pe.bridge.reduce((a, l) => a + l.sharePct, 0);
    expect(shares).toBeCloseTo(100, 6);
    for (const l of pe.bridge) {
      expect(l.why.length, `${l.label} does not explain itself`).toBeGreaterThan(30);
    }
  });
});

/**
 * What the buyer is buying.
 *
 * The exit multiple is the largest single line in the value bridge on most cases and
 * it capitalises contracted income, so how much contracted term is left on the day of
 * sale is the main support for that multiple. It was reported nowhere, and the default
 * case turns out to be the awkward one: a ten-year lease on an asset sold in year ten
 * has three years left, because the phases come on stream over the build and only the
 * last of them still has term to run.
 */
describe('the lease book at the exit', () => {
  const book = (leaseTermYears: number, exitYear = 10) => {
    const i = defaultInputs('dubai');
    const inputs: ModelInputs = {
      ...i,
      commercial: { ...i.commercial, leaseTermYears },
      finance: { ...i.finance, exitYear },
    };
    return runPrivateEquity(inputs, runModel(inputs));
  };

  /*
   * Null and zero are different facts and the distinction is the point of the field.
   * Null is "there is no expiry to average" — capacity re-lets indefinitely, so there
   * is no expiry risk and no contracted term either. Zero is "every lease has expired"
   * — the asset is being sold empty. Collapsing them would turn the second, which is
   * the alarming case, into the first, which is benign.
   */
  it('reports no expiry on a rolling book, and does not call it zero', () => {
    const rolling = runPrivateEquity(base, baseResults);
    expect(base.commercial.leaseTermYears).toBe(0);
    expect(rolling.waleYearsAtExit).toBeNull();
    expect(rolling.contractedAtExitPct).toBeNull();
    // Not undefined either: an undefined field vanishes through JSON.stringify, and
    // a fixture that cannot tell absent from null cannot detect the field going away.
    expect('waleYearsAtExit' in rolling).toBe(true);
    expect(rolling.waleYearsAtExit).not.toBeUndefined();
  });

  it('reports zero, not null, when every lease has expired before the sale', () => {
    const expired = book(5);
    expect(expired.waleYearsAtExit).toBe(0);
    expect(expired.contractedAtExitPct).toBe(0);
    expect(expired.waleYearsAtExit).not.toBeNull();
  });

  it('lengthens with the lease term, one year for one year', () => {
    // Terms long enough that every phase is still let at the exit. Exit year 10 counts
    // from first go-live (month 22), so the sale falls at month 144, and a ten-year lease
    // on the first phase has already ended at month 142 — the average would then be over
    // a different set of leases, which is a different property.
    const ten = book(12).waleYearsAtExit ?? 0;
    const fifteen = book(17).waleYearsAtExit ?? 0;
    const twenty = book(22).waleYearsAtExit ?? 0;
    expect(fifteen - ten).toBeCloseTo(5, 6);
    expect(twenty - fifteen).toBeCloseTo(5, 6);
  });

  it('shortens as the exit moves later, one year for one year', () => {
    const six = book(15, 6).waleYearsAtExit ?? 0;
    const ten = book(15, 10).waleYearsAtExit ?? 0;
    expect(six - ten).toBeCloseTo(4, 6);
  });

  /*
   * The average is over the leases that are still live, not over every phase. A book
   * where half the phases have rolled off has a *shorter* remaining term on what is
   * left than the whole-phase average would suggest, and reporting the whole-phase
   * average would understate how exposed the income is.
   */
  it('averages the live leases only, and says what share of the book is still let', () => {
    const partial = book(8);
    const phases = Math.round(defaultInputs('dubai').technical.phases);
    expect(phases).toBeGreaterThan(1);
    expect(partial.contractedAtExitPct ?? 0).toBeGreaterThan(0);
    expect(partial.contractedAtExitPct ?? 0).toBeLessThan(100);

    // Reconstruct it by hand from the phase schedule, which is what a reviewer would do.
    const d = defaultInputs('dubai');
    const t = d.technical;
    // The sale month, from the engine's own placement of exit year 10 (from first go-live).
    const exitMonth = exitModelYear({ technical: t, finance: { ...d.finance, exitYear: 10 } }) * 12;
    const remaining: number[] = [];
    for (let phase = 0; phase < phases; phase += 1) {
      const codMonth = t.constructionMonths + phase * t.phaseSpacingMonths;
      const left = (codMonth + 8 * 12 - exitMonth) / 12;
      if (left > 0) remaining.push(left);
    }
    expect(remaining.length).toBeGreaterThan(0);
    expect(remaining.length).toBeLessThan(phases);
    expect(partial.contractedAtExitPct ?? 0).toBeCloseTo((remaining.length / phases) * 100, 6);
    expect(partial.waleYearsAtExit ?? 0).toBeCloseTo(
      remaining.reduce((a, b) => a + b, 0) / remaining.length,
      6,
    );
  });

  it('holds the whole book let while the leases outlast the sale', () => {
    expect(book(20).contractedAtExitPct).toBe(100);
    expect(book(15).contractedAtExitPct).toBe(100);
  });
});
