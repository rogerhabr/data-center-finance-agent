import { describe, expect, it } from 'vitest';
import { annuityPayment, irr, npv, xirr } from '../finance.js';
import { defaultInputs, withDerivedInputs } from '../defaults.js';
import { runModel } from '../model.js';
import type { ModelInputs } from '../types.js';

/**
 * Backtests: the engine against figures somebody else published.
 *
 * Everything else in this directory tests the engine against itself. The invariants prove
 * it is self-consistent, the fuzz run proves it stays self-consistent over cases nobody
 * wrote, and the unit tests prove each piece does what this repository believes it should.
 * None of that can detect a shared misunderstanding — a convention held consistently and
 * wrongly everywhere, which is exactly the class of error that survives a clean suite and
 * is then found by a reviewer in a room.
 *
 * So each case here reproduces a number that exists outside this codebase. Two kinds, and
 * the distinction is stated rather than blurred:
 *
 *  - PUBLISHED: a figure quoted in somebody's documentation, with the publication, the URL,
 *    and the exact value. A reviewer can look it up.
 *  - DERIVED: a closed form from published financial mathematics, written out in the comment
 *    so it is checkable by hand without running anything.
 *
 * On how the published figures were read. support.microsoft.com does not resolve from this
 * sandbox — WebFetch fails with ENOTFOUND — so the pages themselves could not be opened.
 * Each figure below came through a server-side web search that returned the page's own
 * example text, and each was then independently reproduced from first principles before
 * being written down, which is what makes it falsifiable rather than merely quoted. The
 * URL is recorded for verification when the host is reachable. This is called out because
 * "I read the documentation" and "a search returned the documentation's text" are not the
 * same claim, and the weaker one is the true one.
 *
 * What is NOT here, and why:
 *
 *  - The AHRI 550/590 chiller rating point. Already anchored, in `chillerCop.test.ts`,
 *    which reproduces the rated COP at 7°C leaving chilled water and 35°C entering
 *    condenser air. Repeating it here would be a second copy of one anchor.
 *  - The AHRI IPLV part-load weighting. Searches returned the weights from several
 *    secondary sources, and they disagreed — 0.01 against 0.10 on the full-load term —
 *    and the standard itself was not reachable. A backtest anchored to a figure whose
 *    sources conflict is worse than no backtest, because it looks like one.
 *  - Any published project finance precedent case. None could be reached, and quoting a
 *    textbook case from memory would be a fabricated citation. This is the largest gap in
 *    this file and it is recorded in docs/backtest.md rather than papered over.
 */

/* ======================================================= present value, published */

describe('Excel NPV, against the worked examples in its own documentation', () => {
  /*
   * PUBLISHED. Microsoft 365 documentation, NPV function.
   *   https://support.microsoft.com/en-us/office/npv-function-8672cb67-2576-4d07-b67b-ac28acf2a568
   *   Read 2026-10-12, through server-side search; the host does not resolve here.
   *
   * Its example: an annual discount rate of 8%, an initial cost of investment one year
   * from today of -40,000, and returns of 8,000, 9,200, 10,000, 12,000 and 14,500 in the
   * five years after. The formula shown is `=NPV(A2, A4:A8)+A3` and the stated result is
   * $1,922.06.
   *
   * This is the case that matters most to this engine, and not because of the arithmetic.
   * Excel's NPV discounts its FIRST argument by one whole period, so an up-front cost
   * cannot be passed inside it — Microsoft's own page says the first value "must be added
   * to the NPV result, not included in the values arguments". A data centre's capex is an
   * up-front cost. Getting this wrong is a one-period offset on the largest number in the
   * model, in the direction that flatters it.
   *
   * This engine's `npv` puts flows[0] at t = 0, which is the `+A3` idiom expressed
   * directly, so the published example maps onto it with no adjustment.
   */
  it("reproduces $1,922.06 — an up-front cost, which is this engine's convention", () => {
    const flows = [-40_000, 8_000, 9_200, 10_000, 12_000, 14_500];
    expect(npv(0.08, flows)).toBeCloseTo(1_922.06, 2);
  });

  /*
   * PUBLISHED. Same page, its other example: a rate of 10% and the values -10,000, 3,000,
   * 4,200 and 6,800, with the formula `=NPV(A2, A3, A4, A5, A6)` and the stated result
   * $1,188.44.
   *
   * Here the cost IS inside the function, so Excel dates it one period out — the cash flow
   * is taken to begin at the end of period one. Against this engine's convention that is
   * a leading zero.
   *
   * The two examples together pin the offset from both sides, which one of them alone
   * cannot do. The assertion below that the naive reading does NOT agree is the point of
   * the case: 1,188.44 × 1.10 = 1,307.29, and a model carrying that error would be out by
   * the discount rate on its whole present value while every self-consistency check in
   * this repository still passed.
   */
  it('reproduces $1,188.44 — a cost dated one period out, which is not', () => {
    const values = [-10_000, 3_000, 4_200, 6_800];
    expect(npv(0.1, [0, ...values])).toBeCloseTo(1_188.44, 2);

    // And the convention is pinned, not merely satisfied.
    expect(npv(0.1, values)).not.toBeCloseTo(1_188.44, 2);
    expect(npv(0.1, values)).toBeCloseTo(1_188.44 * 1.1, 1);
  });
});

/* ============================================================== returns, published */

describe('Excel IRR, against the worked example in its own documentation', () => {
  /*
   * PUBLISHED. Microsoft 365 documentation, IRR function.
   *   https://support.microsoft.com/en-us/office/irr-function-64925eaa-9988-495b-b290-3ad0c163c1bc
   *   Read 2026-10-12, through server-side search; the host does not resolve here.
   *
   * Its example: a business cost of -70,000 followed by net income of 12,000, 15,000,
   * 18,000, 21,000 and 26,000. Three results are stated — the internal rate of return
   * after four years is -2.1%, after five years 8.7%, and after two years -44.4% (that
   * last one requiring a guess of -10%, because the default fails to converge on it).
   *
   * Excel's IRR, unlike its NPV, dates the first value at t = 0. So this maps onto the
   * engine's `irr` directly, and the pair of mappings in this file and the one above is
   * the evidence that the engine has not conflated the two.
   *
   * The two-year case earns its place: it is the one a bracketing method can get wrong.
   * Excel needs a hint to find -44.4% and this engine's bisection over [-0.95, 10] finds
   * it without one — which is the behaviour claimed in `irr`'s own comment, tested here
   * against a figure from outside.
   */
  const published = [-70_000, 12_000, 15_000, 18_000, 21_000, 26_000];

  it('reproduces -2.1% after four years', () => {
    const rate = irr(published.slice(0, 5));
    expect(rate).not.toBeNull();
    // To one decimal place in percent, which is the precision the page quotes.
    expect((rate as number) * 100).toBeCloseTo(-2.1, 1);
  });

  it('reproduces 8.7% after five years', () => {
    const rate = irr(published);
    expect(rate).not.toBeNull();
    expect((rate as number) * 100).toBeCloseTo(8.7, 1);
  });

  it('reproduces -44.4% after two years, without needing the guess Excel needs', () => {
    const rate = irr(published.slice(0, 3));
    expect(rate).not.toBeNull();
    expect((rate as number) * 100).toBeCloseTo(-44.4, 1);
  });

  /*
   * DERIVED, and here because it is the one property of an IRR that can be checked without
   * any iteration at all: the rate that returns zero present value. Asserting it against
   * the engine's own `npv` closes the loop between the two functions above — a convention
   * error in either one shows up as a non-zero residual here.
   */
  it('returns the rate at which the published series is worth nothing', () => {
    const rate = irr(published) as number;
    expect(npv(rate, published)).toBeCloseTo(0, 6);
  });
});

describe('Excel XIRR, against the worked example in its own documentation', () => {
  /*
   * PUBLISHED. Microsoft 365 documentation, XIRR function.
   *   https://support.microsoft.com/en-us/office/xirr-function-de1242ec-6477-445b-b11b-a303ad9adc9d
   *   Read 2026-10-12, through server-side search; the host does not resolve here.
   *
   * Its example: -10,000 on 1 January 2008, then 2,750 on 1 March 2008, 4,250 on 30
   * October 2008, 3,250 on 15 February 2009 and 2,750 on 1 April 2009. The formula is
   * `=XIRR(A3:A7, B3:B7, 0.1)` and the stated result is 0.373362535, or 37.34%.
   *
   * Nine significant figures, which is what makes this the most demanding case in the
   * file: it pins the day-count convention as well as the root. XIRR is actual/365, and
   * 2008 is a leap year — so a model counting 366 days in it, or counting from the
   * earliest date rather than the first, lands close enough to look right at two decimal
   * places and wrong here.
   *
   * It is also the function this engine needs most and tests least: a construction
   * drawdown over ten months and a sale on a completion date are not annual periods, and
   * annual IRR on them is the wrong measure.
   */
  it('reproduces 0.373362535 to the nine figures published', () => {
    const flows = [-10_000, 2_750, 4_250, 3_250, 2_750];
    const dates = [
      new Date(Date.UTC(2008, 0, 1)),
      new Date(Date.UTC(2008, 2, 1)),
      new Date(Date.UTC(2008, 9, 30)),
      new Date(Date.UTC(2009, 1, 15)),
      new Date(Date.UTC(2009, 3, 1)),
    ];
    const rate = xirr(flows, dates);
    expect(rate).not.toBeNull();
    expect(rate as number).toBeCloseTo(0.373362535, 7);
  });

  /*
   * The dates need not be sorted, which `xirr`'s comment claims and nothing checked.
   * Reversing them must not move the answer: the series is the same series.
   *
   * This is also the property behind the one mutation these backtests do not catch, and
   * it is worth writing down rather than leaving as a gap in a report. `xirr` takes its
   * time origin as `Math.min(...dates)`; replacing that with `dates[0]` changes nothing,
   * and it cannot, because shifting the origin by Δ multiplies every term of
   *
   *   Σ cf_i · (1+r)^−(d_i − t0)/365
   *
   * by the common factor (1+r)^(Δ/365), and a common factor cannot move a root. So that
   * mutation is equivalent, not surviving: the choice of origin is a numerical
   * conditioning decision — it keeps the exponents small — and not a correctness one.
   * The invariance is the testable fact, so it is tested.
   */
  it('gives the same answer with the flows in a different order', () => {
    const flows = [2_750, -10_000, 2_750, 3_250, 4_250];
    const dates = [
      new Date(Date.UTC(2009, 3, 1)),
      new Date(Date.UTC(2008, 0, 1)),
      new Date(Date.UTC(2008, 2, 1)),
      new Date(Date.UTC(2009, 1, 15)),
      new Date(Date.UTC(2008, 9, 30)),
    ];
    expect(xirr(flows, dates) as number).toBeCloseTo(0.373362535, 7);
  });

  /**
   * The origin invariance, asserted directly on the published series.
   *
   * Same flows and same spacing, every date moved on by a decade. The annualised rate
   * must be identical, because only the gaps between the dates carry any information.
   */
  it('depends on the gaps between the dates and not on where they sit', () => {
    const flows = [-10_000, 2_750, 4_250, 3_250, 2_750];
    const days = [0, 60, 303, 411, 456];
    const rateFrom = (epochDay: number) =>
      xirr(
        flows,
        days.map((d) => new Date((epochDay + d) * 86_400_000)),
      );
    const original = rateFrom(13_879); // 2008-01-01
    const shifted = rateFrom(13_879 + 3_653); // the same series, ten years later
    expect(original).not.toBeNull();
    expect(shifted as number).toBeCloseTo(original as number, 9);
    // And the denominator: both must be the published rate, or this compares two
    // wrong answers with each other and passes.
    expect(original as number).toBeCloseTo(0.373362535, 5);
  });
});

/* ========================================================= debt service, published */

describe('Excel PMT, against the worked example in its own documentation', () => {
  /*
   * PUBLISHED. Microsoft 365 documentation, PMT function.
   *   https://support.microsoft.com/en-us/office/pmt-function-0214da64-9a63-4996-bc20-214433fa6441
   *   Read 2026-10-12, through server-side search; the host does not resolve here.
   *
   * Its example 1: an annual interest rate of 8%, 10 monthly payments, and a loan of
   * 10,000. The formula is `=PMT(A2/12, A3, A4)` and the stated monthly payment is
   * (1,037.03) — negative on the page, because Excel signs a payment as an outflow. The
   * same page gives (1,030.16) for the variant where payments fall at the beginning of
   * the period rather than the end.
   *
   * Reproduced by hand from the level-annuity formula, which is published mathematics:
   *
   *   A = P·i / (1 − (1+i)^−n)
   *     = 10,000 × 0.0066667 / (1 − 1.0066667^−10)
   *     = 66.6667 / 0.0642854
   *     = 1,037.03
   *
   * and the beginning-of-period form is the same payment discounted one period,
   * 1,037.03 / 1.0066667 = 1,030.16. Both agree with the page to the cent, which is why
   * these are recorded as reproduced rather than merely quoted.
   *
   * One thing this does NOT anchor, stated because the first draft of this comment
   * claimed otherwise: `annuityPayment` is not what the model's debt schedule is built
   * on. The model repays equal principal instalments, and a search for a level payment in
   * its output is what turned that up. `annuityPayment` is exported and called from
   * nowhere outside these tests. It is tested here because a published figure is worth
   * pinning either way and because a facility sized on a level payment is a plausible
   * next option, not because anything downstream depends on it today.
   */
  it('reproduces the 1,037.03 monthly payment', () => {
    expect(annuityPayment(10_000, 0.08 / 12, 10)).toBeCloseTo(1_037.03, 2);
  });

  it('reproduces the 1,030.16 beginning-of-period variant', () => {
    const endOfPeriod = annuityPayment(10_000, 0.08 / 12, 10);
    expect(endOfPeriod / (1 + 0.08 / 12)).toBeCloseTo(1_030.16, 2);
  });

  /*
   * DERIVED, and the reason a level payment is worth having a closed form for: over the
   * life of the loan the payments must repay the principal and nothing more.
   *
   *   Σ A/(1+i)^k for k = 1..n  =  P
   *
   * Checked at the published parameters, so a sign error or an off-by-one in the exponent
   * is caught against a principal somebody else chose.
   */
  it('discounts back to exactly the principal it was struck on', () => {
    const i = 0.08 / 12;
    const n = 10;
    const a = annuityPayment(10_000, i, n);
    let pv = 0;
    for (let k = 1; k <= n; k += 1) pv += a / Math.pow(1 + i, k);
    expect(pv).toBeCloseTo(10_000, 6);
  });

  /*
   * The zero-rate limit, which the closed form cannot evaluate and the function special
   * cases. An interest-free facility repays principal in equal instalments, so n of them
   * must be exactly the principal — and a model that reached the general branch here
   * would divide by zero and report NaN debt service.
   */
  it('repays an interest-free loan in equal instalments', () => {
    expect(annuityPayment(12_000, 0, 10)).toBeCloseTo(1_200, 10);
    expect(annuityPayment(10_000, 0, 10) * 10).toBeCloseTo(10_000, 10);
  });
});

/* ====================================================== the whole engine, reduced */

/**
 * A case stripped to the point where its answer has a closed form.
 *
 * This is the part of the file that tests the wiring rather than the pieces. Every
 * function above can be correct while the model computes the right thing at the wrong
 * moment, prices a year twice, or discounts a series it has already discounted — and no
 * unit test of `npv` can see any of that.
 *
 * So: no debt, no tax, no opex, no energy cost, no escalation, no terminal value, no
 * working capital, no fees, no lease-up. What is left is revenue minus capex, and once the
 * hall is let the revenue is flat. A flat tail has a published present value — the
 * annuity formula — so the model's own NPV can be checked against arithmetic a reviewer
 * can do on paper.
 *
 * The zeros are a limiting case, deliberately, not a default. A tariff of zero is not this
 * repository's position on what energy costs; it is the only way to make the rest of the
 * model observable.
 */
function strippedCase(
  over: Partial<ModelInputs['finance']> = {},
  horizonYears = 10,
): ModelInputs {
  const d = defaultInputs();
  return withDerivedInputs({
    ...d,
    technical: { ...d.technical, horizonYears, constructionMonths: 12 },
    finance: {
      ...d.finance,
      gearingPct: 0,
      taxRatePct: 0,
      dsraMonthsOfDebtService: 0,
      distributionLockup: false,
      arrangementFeePct: 0,
      commitmentFeePct: 0,
      refinancingFeePct: 0,
      preferredReturnPct: 0,
      carriedInterestPct: 0,
      terminalValueBasis: 'entered',
      terminalValueUsd: 0,
      exitTaxRatePct: 0,
      discountRateBasis: 'entered',
      discountRatePct: 9,
      ...over,
    },
    commercial: {
      ...d.commercial,
      pricingMode: 'price',
      targetOccupancyPct: 100,
      leaseUpMonths: 0,
      churnPct: 0,
      priceEscalationPct: 0,
      nonRecurringRevenueUsd: 0,
      reservationRevenueUsdPerYear: 0,
      workingCapitalPctOfRevenue: 0,
      powerPassThroughPct: 0,
      energyRecharge: 'gross',
    },
    energy: {
      ...d.energy,
      tariffUsdPerKwh: 0,
      tariffEscalationPct: 0,
      carbonPriceUsdPerTon: 0,
      waterUsdPerMwYear: 0,
    },
    opex: {
      fixedOpexUsdPerMwYear: 0,
      facilitiesManagementUsdPerMwYear: 0,
      securityUsdPerMwYear: 0,
      additionalSiteStaffUsdPerYear: 0,
      landLeaseUsdPerYear: 0,
      managementFeePctOfRevenue: 0,
      maintenancePctOfCapex: 0,
      insurancePctOfCapex: 0,
      sgaPctOfRevenue: 0,
      sustainingCapexPctOfCapex: 0,
      opexEscalationPct: 0,
    },
  });
}

describe('the whole engine, on a case with a closed-form answer', () => {
  it('strips to revenue less capex, so there is something to check against', () => {
    // The denominator of this whole section. If the zeros above stop zeroing — a new opex
    // line, a floor on a tariff — every assertion below starts comparing the model with a
    // closed form that is no longer the right closed form, and would do so silently.
    const r = runModel(strippedCase());
    for (const p of r.periods) {
      expect(p.opexTotal, `year ${p.year} has opex`).toBeCloseTo(0, 6);
      expect(p.tax, `year ${p.year} has tax`).toBeCloseTo(0, 6);
      expect(p.debtService, `year ${p.year} has debt service`).toBeCloseTo(0, 6);
      expect(p.ebitda, `year ${p.year} EBITDA is not revenue`).toBeCloseTo(p.revenue, 6);
      expect(p.cfads, `year ${p.year} CFADS is not EBITDA`).toBeCloseTo(p.ebitda, 6);
      expect(p.equityCashFlow, `year ${p.year} equity flow is not CFADS less capex`).toBeCloseTo(
        p.cfads - p.capex,
        6,
      );
    }
    // And a flat tail actually exists to price with an annuity formula.
    const tail = r.periods.slice(4).map((p) => p.equityCashFlow);
    expect(tail.length).toBeGreaterThan(1);
    for (const flow of tail) expect(flow).toBeCloseTo(tail[0], 6);
  });

  /*
   * DERIVED. The model's reported NPV, against the present value of its own cash flow
   * computed the long way round — four explicit years, then the published formula for the
   * present value of a level annuity:
   *
   *   PV = C · (1 − (1+r)^−n) / r ,  discounted back the four years to today
   *
   * This is not a restatement of `npv`. It is the same quantity reached by summation in
   * one place and by a closed form in the other, so a compounding error, a period offset
   * or a year counted twice makes the two disagree.
   */
  it('prices its own flat tail at the published annuity present value', () => {
    const r = runModel(strippedCase());
    const rate = 0.09;
    const flows = [0, ...r.periods.map((p) => p.equityCashFlow)];

    // The lumpy construction years, discounted one at a time.
    let head = 0;
    for (let k = 1; k <= 4; k += 1) head += flows[k] / Math.pow(1 + rate, k);

    // The level tail, by formula. It runs from period 5 to the end.
    const level = flows[5];
    const n = flows.length - 5;
    const tailAtYear4 = (level * (1 - Math.pow(1 + rate, -n))) / rate;
    const tail = tailAtYear4 / Math.pow(1 + rate, 4);

    expect(head + tail).toBeCloseTo(r.projectNpv!, 2);
  });

  /*
   * DERIVED. A present value is zero exactly at the internal rate of return, so the two
   * headline numbers the model reports have to agree with each other on one point.
   *
   * This is the check that caught my own misreading of the engine while this file was being
   * written: `npv` dates flows[0] at t = 0 and the model's series carries a deliberate
   * leading zero, so year one sits at t = 1 for both metrics. Reading the periods without
   * that zero makes the two look like they disagree by a factor of (1+r). They do not —
   * and multiplying a series by 1/(1+r) cannot move its root, which is why the IRR is the
   * same either way and the NPV is not.
   */
  it('reports an NPV of nothing when discounted at its own IRR', () => {
    const r = runModel(strippedCase());
    const flows = [0, ...r.periods.map((p) => p.equityCashFlow)];
    const reported = r.equityIrrNoTvPct;
    expect(reported).not.toBeNull();
    const atIrr = npv((reported as number) / 100, flows);
    // Against the scale of the case rather than against an absolute: a few cents on half
    // a billion is the bisection tolerance, not a disagreement.
    expect(Math.abs(atIrr) / r.capex.total).toBeLessThan(1e-9);
  });

  /*
   * DERIVED. The leading zero, asserted where it lives rather than inferred.
   *
   * `buildFlows` prepends it so that year one is discounted a full year — the end-of-year
   * convention — and the model's NPV call then rebuilds it as `[0, ...flows.slice(1)]`,
   * which is the same array. Worth a test because it is the single line that decides
   * whether the largest outflow in the model is discounted or not, and because the
   * rebuild makes it look like the convention is being imposed there when it is in fact
   * imposed upstream. If the prepend were ever removed, this fails and the NPV test above
   * fails with it; nothing else in the suite would notice.
   */
  it('discounts the first construction year, rather than treating it as today', () => {
    const r = runModel(strippedCase());
    const flows = r.periods.map((p) => p.equityCashFlow);
    const rate = 0.09;
    expect(npv(rate, [0, ...flows])).toBeCloseTo(r.projectNpv!, 2);
    // And the undiscounted reading, which is what a dropped zero would produce.
    expect(npv(rate, flows)).toBeCloseTo(r.projectNpv! * (1 + rate), 2);
    expect(npv(rate, flows)).not.toBeCloseTo(r.projectNpv!, 2);
  });

  /*
   * DERIVED. The debt schedule against the closed form for equal-principal amortisation.
   *
   * This case was written expecting a level annuity, because the comment beside the
   * repayment loop said the facility was "amortised as a level annuity over the tenor".
   * It is not, and never was: `scheduledPrincipal` is the facility divided by the tenor,
   * so the PRINCIPAL is level and the service declines with the balance. Two comments
   * about one quantity, a hundred and sixty lines apart, disagreeing — and the accurate
   * one was the far one. The near one is now corrected and this is the test that found
   * it, which is the whole argument for backtesting a model against something outside
   * itself.
   *
   * The closed form, for a facility P over n years at rate r:
   *
   *   principal_k = P / n                     (every year, by construction)
   *   interest_k  = P·r·(1 − (k−1)/n)         (interest on the reducing balance)
   *   Σ interest  = P·r·(n+1)/2               (the sum of that arithmetic series)
   *
   * The last of those is the one worth having. It is a single number covering the whole
   * life of the loan, it is checkable in one line on paper, and it cannot be reproduced
   * by accident: an off-by-one in the balance roll-forward, a principal instalment taken
   * before interest, or a year of interest charged twice all move it.
   */
  it('amortises on equal principal, and pays the interest the closed form predicts', () => {
    const gearing = 0.6;
    const rate = 0.065;
    const tenor = 7;
    // A horizon long enough to hold the whole facility life. The default ten years ends
    // mid-amortisation, which showed up here as six scheduled years out of seven — and a
    // closed form for the life of a loan cannot be checked against two thirds of it.
    const geared = runModel(
      strippedCase(
        { gearingPct: gearing * 100, interestRatePct: rate * 100, debtTenorYears: tenor },
        15,
      ),
    );

    // The facility is sized on capex, and interest during construction is capitalised
    // into that capex and funded from the facility — so the balance at handover is the
    // facility exactly, which is what makes the closed form applicable at all.
    const facility = gearing * geared.capex.total;
    const amortising = geared.periods.filter((p) => p.debtService > 0);
    expect(amortising.length, 'no year amortises, so nothing below is tested').toBe(tenor);

    const openingAtCod = (
      geared.periods.find(
        (q) => q.year === amortising[0].year - 1,
      ) as (typeof geared.periods)[number]
    ).debtBalance;
    expect(openingAtCod).toBeCloseTo(facility, 2);

    amortising.forEach((p, k) => {
      // Equal principal, every year.
      expect(p.principal, `year ${p.year} principal is not the level instalment`).toBeCloseTo(
        facility / tenor,
        2,
      );
      // Interest on the reducing balance, by formula rather than by the prior row — so a
      // schedule that rolled its balance forward wrongly disagrees here.
      expect(p.interest, `year ${p.year} interest is not on the reducing balance`).toBeCloseTo(
        facility * rate * (1 - k / tenor),
        2,
      );
      expect(p.debtService, `year ${p.year} service is not interest plus principal`).toBeCloseTo(
        p.interest + p.principal,
        4,
      );
    });

    // The whole life of the loan, in one figure: P·r·(n+1)/2.
    const totalInterest = amortising.reduce((a, p) => a + p.interest, 0);
    expect(totalInterest).toBeCloseTo((facility * rate * (tenor + 1)) / 2, 2);

    // The principal repaid is the facility, and the facility is cleared.
    expect(amortising.reduce((a, p) => a + p.principal, 0)).toBeCloseTo(facility, 2);
    expect(amortising[amortising.length - 1].debtBalance).toBeLessThan(1);

    // And it is NOT a level payment, which is what the stale comment claimed. Asserted,
    // so that a future change to an annuity has to come past this test and say so.
    const scheduled = annuityPayment(facility, rate, tenor);
    expect(amortising[0].debtService).not.toBeCloseTo(scheduled, 0);
    expect(amortising[0].debtService).toBeGreaterThan(amortising[1].debtService);
  });
});
