import { describe, expect, it } from 'vitest';
import { blankInputs, defaultInputs, isBlank, withDerivedInputs } from '../defaults.js';
import { runChecks } from '../checks.js';
import { buildCapex, runModel } from '../model.js';
import { loopsNotEnteredFor, reviewArchitecture } from '../architecture.js';
import { coolingProfileFor } from '../coolingProfile.js';
import type { ModelInputs } from '../types.js';

const base = defaultInputs('dubai');
const results = runModel(base);

const clone = (mutate: (i: ModelInputs) => void): ModelInputs => {
  const copy: ModelInputs = JSON.parse(JSON.stringify(base));
  mutate(copy);
  return copy;
};

describe('capex', () => {
  it('closes: base cost plus IDC plus fee equals total funded cost', () => {
    const c = results.capex;
    const baseCost =
      c.land +
      c.directTotal +
      c.softCost +
      c.contingency;
    expect(baseCost + c.interestDuringConstruction + c.arrangementFee).toBeCloseTo(c.total, 2);
  });

  it('sums the direct lines into the direct total', () => {
    const c = results.capex;
    expect(c.shell + c.electrical + c.mechanical + c.fitOut).toBeCloseTo(c.directTotal, 6);
  });

  it('applies the regional index to every direct line', () => {
    const a = buildCapex(base);
    const b = buildCapex(clone((i) => (i.cost.regionalCostIndex = base.cost.regionalCostIndex * 2)));
    expect(b.directTotal).toBeCloseTo(a.directTotal * 2, 2);
  });

  it('resolves the closed form for interest during construction', () => {
    // T = B / (1 - g(r*y + fee)) is the fixed point the iteration converges to.
    const c = results.capex;
    const baseCost = c.total - c.interestDuringConstruction - c.arrangementFee;
    const g = base.finance.gearingPct / 100;
    const fee = base.finance.arrangementFeePct / 100;
    const r = base.finance.interestRatePct / 100;
    const years = c.interestDuringConstruction / (g * c.total * r);
    expect(c.total).toBeCloseTo(baseCost / (1 - g * (r * years + fee)), 0);
  });

  it('spreads the whole funded cost across the drawdown profile', () => {
    const drawn = results.periods.reduce((a, p) => a + p.capex, 0);
    expect(drawn).toBeCloseTo(results.capex.total, 0);
  });
});

describe('funding', () => {
  it('splits funded cost into debt and equity with no leakage', () => {
    expect(results.debtFunded + results.equityFunded).toBeCloseTo(results.capex.total, 0);
  });

  it('draws debt at the gearing ratio', () => {
    expect(results.debtFunded).toBeCloseTo(
      (base.finance.gearingPct / 100) * results.capex.total,
      0,
    );
  });

  it('funds entirely from equity at zero gearing', () => {
    const r = runModel(clone((i) => (i.finance.gearingPct = 0)));
    expect(r.debtFunded).toBeCloseTo(0, 6);
    expect(r.equityFunded).toBeCloseTo(r.capex.total, 0);
    expect(r.minDscr).toBeNull();
  });

  it('amortises the facility to zero inside the tenor', () => {
    const codYear = Math.ceil(results.architecture.finalCodMonth / 12);
    const finalRepaymentYear = codYear + base.finance.debtTenorYears;
    const period = results.periods[finalRepaymentYear - 1];
    expect(period).toBeDefined();
    expect(period.debtBalance).toBeLessThan(1);
  });

  it('services debt only after construction completes', () => {
    const codYear = Math.ceil(results.architecture.finalCodMonth / 12);
    for (const p of results.periods) {
      if (p.year <= codYear) expect(p.debtService).toBe(0);
    }
  });
});

describe('capacity and revenue', () => {
  it('never contracts more capacity than it has delivered', () => {
    for (const p of results.periods) {
      expect(p.contractedMw).toBeLessThanOrEqual(p.onlineMw + 1e-9);
      expect(p.onlineMw).toBeLessThanOrEqual(base.technical.itLoadMw + 1e-9);
    }
  });

  it('delivers nothing before the first phase COD', () => {
    const firstCodYear = Math.floor(base.technical.constructionMonths / 12) + 1;
    for (const p of results.periods) {
      if (p.year < firstCodYear) expect(p.onlineMw).toBe(0);
    }
  });

  it('stabilises at occupancy net of churn', () => {
    const expected =
      (base.commercial.targetOccupancyPct / 100) * (1 - base.commercial.churnPct / 100) * 100;
    const stabilised = results.periods[results.stabilisedYear - 1];
    expect(stabilised.occupancyPct).toBeCloseTo(expected, 1);
  });

  it('ties colocation revenue to billed kW-months at the escalated price', () => {
    // Billed, not contracted: under a rent-free concession the hall is fully
    // committed from handover and earns nothing until the free months run out.
    for (const p of results.periods) {
      const price =
        base.commercial.priceUsdPerKwMonth! *
        Math.pow(1 + base.commercial.priceEscalationPct / 100, p.year - 1);
      expect(p.coloRevenue).toBeCloseTo(p.billedMw * 1000 * 12 * price, 4);
    }
  });

  it('delivers capacity during the free months while billing none of it', () => {
    const r = runModel(clone((i) => { i.commercial.leaseUpMode = 'rentFree'; i.commercial.leaseUpMonths = 12; }));
    const firstOnline = r.periods.find((p) => p.onlineMw > 0)!;
    // The tenant occupies and draws power; only the invoice waits.
    expect(firstOnline.contractedMw).toBeGreaterThan(0);
    expect(firstOnline.billedMw).toBeLessThan(firstOnline.contractedMw);
    expect(firstOnline.energyMwh).toBeGreaterThan(0);
    expect(firstOnline.coloRevenue).toBe(0);
  });

  it('under absorption, billed and contracted capacity are the same thing', () => {
    const r = runModel(clone((i) => { i.commercial.leaseUpMode = 'absorption'; i.commercial.leaseUpMonths = 18; }));
    for (const p of r.periods) expect(p.billedMw).toBeCloseTo(p.contractedMw, 9);
  });

  it('does not call a rent-free year stabilised', () => {
    const r = runModel(clone((i) => { i.commercial.leaseUpMode = 'rentFree'; i.commercial.leaseUpMonths = 12; }));
    // Keying stabilisation on contracted capacity measured run-rate revenue and
    // development yield in a year with no revenue at all.
    expect(r.periods[r.stabilisedYear - 1].coloRevenue).toBeGreaterThan(0);
    expect(r.stabilisedRevenue).toBeGreaterThan(0);
  });

  it('ties energy consumption to contracted capacity, utilisation and PUE', () => {
    for (const p of results.periods) {
      const expected =
        p.contractedMw * (base.technical.itUtilisationPct / 100) * results.effectivePue * 8760;
      expect(p.energyMwh).toBeCloseTo(expected, 3);
    }
  });

  it('recharges the contracted share of energy cost', () => {
    for (const p of results.periods) {
      // Struck on the whole bill. `energyCost` is what the presentation charges
      // to the P&L, which under a net basis is only the unrecovered share.
      expect(p.passThroughRevenue).toBeCloseTo(
        p.energyCostGross * (base.commercial.powerPassThroughPct / 100),
        6,
      );
    }
  });
});

describe('earnings and cover', () => {
  it('reconciles EBITDA to revenue less the opex build', () => {
    for (const p of results.periods) {
      // Every line the opex build carries, named individually. Adding a cost to
      // the engine without adding it here is exactly the slip this catches: the
      // total would move and nothing else would notice.
      const opex =
        p.energyCost +
        p.fixedOpex +
        p.facilitiesManagement +
        p.security +
        p.additionalSiteStaff +
        p.landLease +
        p.managementFee +
        p.maintenance +
        p.insurance +
        p.water +
        p.carbonCost +
        p.sga;
      expect(p.opexTotal).toBeCloseTo(opex, 6);
      expect(p.ebitda).toBeCloseTo(p.revenue - p.opexTotal, 6);
    }
  });

  it('computes DSCR as CFADS over debt service', () => {
    for (const p of results.periods) {
      if (p.debtService > 0) {
        expect(p.dscr).toBeCloseTo(p.cfads / p.debtService, 8);
      } else {
        expect(p.dscr).toBeNull();
      }
    }
  });

  it('pays no tax while losses are carried forward', () => {
    const firstLoss = results.periods.find((p) => p.ebt < 0);
    expect(firstLoss).toBeDefined();
    expect((firstLoss as (typeof results.periods)[number]).tax).toBe(0);
  });

  it('charges no depreciation before the first asset is in service', () => {
    expect(results.periods[0].depreciation).toBe(0);
  });

  it('recovers the depreciable pools without over-charging', () => {
    const charged = results.periods.reduce((a, p) => a + p.depreciation, 0);
    const depreciable = results.capex.total - results.capex.land;
    expect(charged).toBeLessThanOrEqual(depreciable + 1);
  });
});

describe('returns', () => {
  it('produces a bankable base case for the shipped defaults', () => {
    expect(results.projectIrrWithTvPct).not.toBeNull();
    expect(results.equityIrrWithTvPct).not.toBeNull();
    expect(results.projectIrrWithTvPct as number).toBeGreaterThan(5);
    expect(results.projectIrrWithTvPct as number).toBeLessThan(40);
    expect(results.minDscr as number).toBeGreaterThan(1);
    expect(results.stabilisedEbitdaMarginPct).toBeGreaterThan(30);
    expect(results.stabilisedEbitdaMarginPct).toBeLessThan(80);
  });

  it('moves equity IRR the right way when the price rises', () => {
    const better = runModel(clone((i) => (i.commercial.priceUsdPerKwMonth! *= 1.2)));
    expect(better.equityIrrWithTvPct as number).toBeGreaterThan(results.equityIrrWithTvPct as number);
  });

  it('moves equity IRR the right way when capex rises', () => {
    const worse = runModel(clone((i) => (i.cost.regionalCostIndex *= 1.3)));
    expect(worse.equityIrrWithTvPct as number).toBeLessThan(results.equityIrrWithTvPct as number);
  });

  it('truncates the cash flows at the exit year', () => {
    const early = runModel(clone((i) => (i.finance.exitYear = 7)));
    const late = runModel(clone((i) => (i.finance.exitYear = 15)));
    expect(early.exitEnterpriseValue).toBeCloseTo(
      early.periods[early.exitModelYear - 1].ebitda * base.finance.exitEbitdaMultiple,
      6,
    );
    expect(late.exitEnterpriseValue).toBeCloseTo(
      late.periods[late.exitModelYear - 1].ebitda * base.finance.exitEbitdaMultiple,
      6,
    );
    expect(late.exitEnterpriseValue).toBeGreaterThan(early.exitEnterpriseValue);
  });

  it('taxes the exit before repaying debt out of the proceeds', () => {
    const exit = results.periods[results.exitModelYear - 1];
    expect(results.terminalValueEbitda).toBeCloseTo(exit.ebitda, 6);
    expect(results.exitEnterpriseValue).toBeCloseTo(
      exit.ebitda * base.finance.exitEbitdaMultiple,
      6,
    );
    expect(results.exitTaxPaid).toBeCloseTo(
      results.exitEnterpriseValue * (base.finance.exitTaxRatePct / 100),
      6,
    );
    expect(results.exitEnterpriseValuePostTax).toBeCloseTo(
      results.exitEnterpriseValue - results.exitTaxPaid,
      6,
    );
    // Post-tax proceeds, less what the lender is owed, plus the debt service
    // reserve — which is released on repayment and is equity's cash.
    expect(results.exitEquityValue).toBeCloseTo(
      results.exitEnterpriseValuePostTax - exit.debtBalance + exit.dsraBalance,
      6,
    );
  });

  it('leaves the exit untaxed when the exit tax rate is zero', () => {
    const r = runModel(clone((i) => (i.finance.exitTaxRatePct = 0)));
    expect(r.exitTaxPaid).toBe(0);
    expect(r.exitEnterpriseValuePostTax).toBeCloseTo(r.exitEnterpriseValue, 6);
  });

  it('strikes levelised revenue above levelised cost in the base case', () => {
    expect(results.levelisedCostUsdPerKwMonth).toBeGreaterThan(0);
    expect(results.levelisedRevenueUsdPerKwMonth).toBeGreaterThan(
      results.levelisedCostUsdPerKwMonth,
    );
  });

  it('widens the levelised spread when the price rises', () => {
    const better = runModel(clone((i) => (i.commercial.priceUsdPerKwMonth! *= 1.2)));
    const baseSpread =
      results.levelisedRevenueUsdPerKwMonth - results.levelisedCostUsdPerKwMonth;
    const betterSpread =
      better.levelisedRevenueUsdPerKwMonth - better.levelisedCostUsdPerKwMonth;
    expect(betterSpread).toBeGreaterThan(baseSpread);
  });
});

describe('architecture', () => {
  it('derives facility load, plant sizing and space from the technical inputs', () => {
    const a = results.architecture;
    expect(a.facilityLoadMw).toBeCloseTo(base.technical.itLoadMw * results.effectivePue, 8);
    expect(a.upsCapacityMw).toBeCloseTo(base.technical.itLoadMw * a.electricalRedundancyFactor, 8);
    expect(a.rackCount).toBe(a.deployment.dlcRacks + a.deployment.airRacks);
    expect(a.finalCodMonth).toBe(
      base.technical.constructionMonths +
        (base.technical.phases - 1) * base.technical.phaseSpacingMonths,
    );
  });

  it('scales annual energy with PUE and utilisation', () => {
    const a = results.architecture;
    expect(a.annualEnergyMwh).toBeCloseTo(
      base.technical.itLoadMw * (base.technical.itUtilisationPct / 100) * results.effectivePue * 8760,
      6,
    );
  });
});

describe('horizon handling', () => {
  it('produces one period per model year', () => {
    const short = runModel(clone((i) => (i.technical.horizonYears = 10)));
    expect(short.periods).toHaveLength(10);
    expect(short.periods[9].year).toBe(10);
  });

  it('handles a single-phase build', () => {
    const single = runModel(
      clone((i) => {
        i.technical.phases = 1;
        i.technical.phaseSpacingMonths = 0;
      }),
    );
    expect(single.periods.reduce((a, p) => a + p.capex, 0)).toBeCloseTo(single.capex.total, 0);
    expect(single.architecture.finalCodMonth).toBe(base.technical.constructionMonths);
  });
});

describe('emissions', () => {
  it('converts MWh and grid intensity to tonnes without a unit slip', () => {
    const r = runModel(clone((i) => (i.energy.gridIntensityKgPerKwh = 0.5)));
    // 1 MWh x 0.5 kg/kWh = 500 kg = 0.5 t, so tonnes = MWh x intensity.
    expect(r.architecture.annualCo2Tonnes).toBeCloseTo(r.architecture.annualEnergyMwh * 0.5, 6);
  });

  it('prices carbon off the same tonnage the architecture reports', () => {
    const r = runModel(
      clone((i) => {
        i.energy.carbonPriceUsdPerTon = 100;
        i.energy.gridIntensityKgPerKwh = 0.42;
      }),
    );
    for (const p of r.periods) {
      expect(p.carbonCost).toBeCloseTo(p.energyMwh * 0.42 * 100, 4);
    }
  });
});

describe('lease term', () => {
  it('runs revenue to the horizon when the term is zero', () => {
    expect(base.commercial.leaseTermYears).toBe(0);
    expect(results.leaseExpiryYear).toBeNull();
    const last = results.periods[results.periods.length - 1];
    expect(last.contractedMw).toBeGreaterThan(0);
  });

  it('rolls capacity off at expiry, per phase from its own COD', () => {
    const term = 8;
    const r = runModel(
      clone((i) => {
        i.commercial.leaseTermYears = term;
        i.technical.phases = 1;
        i.technical.phaseSpacingMonths = 0;
      }),
    );
    const codMonth = base.technical.constructionMonths;
    // Fully expired once the calendar year starts after cod + term.
    const firstFullyExpiredYear = Math.floor((codMonth + term * 12) / 12) + 2;
    const expired = r.periods[firstFullyExpiredYear - 1];
    expect(expired.contractedMw).toBeCloseTo(0, 9);
    expect(expired.coloRevenue).toBeCloseTo(0, 6);
    // The building still exists and still costs money to hold.
    expect(expired.onlineMw).toBeGreaterThan(0);
    expect(expired.opexTotal).toBeGreaterThan(0);
    expect(expired.ebitda).toBeLessThan(0);
  });

  it('reports the year contracted capacity has fully rolled off', () => {
    const r = runModel(
      clone((i) => {
        i.commercial.leaseTermYears = 5;
        i.technical.phases = 1;
        i.technical.phaseSpacingMonths = 0;
      }),
    );
    expect(r.leaseExpiryYear).not.toBeNull();
    const expiry = r.leaseExpiryYear as number;
    expect(r.periods[expiry - 1].contractedMw).toBeCloseTo(0, 9);
    expect(r.periods[expiry - 2].contractedMw).toBeGreaterThan(0);
  });

  it('makes a shorter term worth less once it has actually expired', () => {
    // Single phase so there is one COD to reason about: it lands in month 22, so
    // a 7-year term runs into year 9 and is gone by year 11, while a 15-year term
    // is still let. Exiting in year 11 makes the term the only difference.
    const exitYear = 11;
    const singlePhase = (i: ModelInputs) => {
      i.technical.phases = 1;
      i.technical.phaseSpacingMonths = 0;
    };
    const short = runModel(
      clone((i) => {
        singlePhase(i);
        i.commercial.leaseTermYears = 7;
        i.finance.exitYear = exitYear;
      }),
    );
    const long = runModel(
      clone((i) => {
        singlePhase(i);
        i.commercial.leaseTermYears = 15;
        i.finance.exitYear = exitYear;
      }),
    );
    expect(short.periods[exitYear - 1].contractedMw).toBeCloseTo(0, 9);
    expect(long.periods[exitYear - 1].contractedMw).toBeGreaterThan(0);
    expect(long.exitEnterpriseValue).toBeGreaterThan(short.exitEnterpriseValue);
    // Selling a vacant building values it on negative EBITDA.
    expect(short.exitEnterpriseValue).toBeLessThan(0);
    // Which may leave no real IRR at all — the honest answer, not a zero.
    expect(
      short.equityIrrWithTvPct === null ||
        (short.equityIrrWithTvPct as number) < (long.equityIrrWithTvPct as number),
    ).toBe(true);
  });

  /**
   * This test used to assert the opposite, and the assertion was the defect.
   *
   * It read "both are still let in year 7, so the term cannot move the exit value" and
   * required the two to be equal. Both are indeed let on the day of sale — but the
   * seven-year lease *expires* that day and the fifteen-year lease has eight years left
   * to run. The buyer of the first is acquiring re-letting risk; the buyer of the second
   * is acquiring eight years of signed rent. Pricing them the same is what made the
   * sensitivity grid stop responding to lease term past the exit year: every row at or
   * beyond the exit printed an identical number.
   *
   * What the exit may not depend on is lease term the buyer never gets — term beyond the
   * unexpired part is already someone else's problem — which is why this checks the
   * valuation moves with WALE rather than with the entered term.
   */
  it('prices the unexpired term at the exit, not merely whether it is let', () => {
    const atExit = (term: number) =>
      runModel(
        clone((i) => {
          i.commercial.leaseTermYears = term;
          i.finance.exitYear = 7;
        }),
      );
    // Eight years, not seven. The exit counts from first go-live, and the model steps in
    // whole years, so exit year 7 lands at the end of model year 9 (month 108) while a
    // seven-year lease on the first phase ends at month 106: it would expire two months
    // before the sale and change the exit earnings, which is not the property under test.
    const seven = atExit(8);
    const fifteen = atExit(15);

    // Both still let on the day of sale, which is what the old assertion rested on.
    expect(seven.periods[seven.exitModelYear - 1].contractedMw).toBeGreaterThan(0);
    expect(fifteen.periods[fifteen.exitModelYear - 1].contractedMw).toBeGreaterThan(0);
    // And the same earnings, so nothing but the unexpired term can separate them.
    expect(seven.terminalValueEbitda).toBeCloseTo(fifteen.terminalValueEbitda, 6);

    // The seven-year lease expires at the sale; the fifteen-year one has years to run.
    expect(fifteen.exitWaleYears as number).toBeGreaterThan(seven.exitWaleYears as number);
    // So the longer book is worth more, and the implied multiple says by how much.
    expect(fifteen.exitEnterpriseValue).toBeGreaterThan(seven.exitEnterpriseValue);
    expect(fifteen.impliedExitMultiple as number).toBeGreaterThan(
      seven.impliedExitMultiple as number,
    );
  });

  /**
   * The entered multiple still means something exact, which is what stops the WALE
   * uplift becoming a free number that drifts wherever it likes.
   */
  it('prices a book with nothing left to run at exactly the entered multiple', () => {
    // A rolling book has no expiry to capitalise, so the multiple applies as entered.
    const rolling = runModel(
      clone((i) => {
        i.commercial.leaseTermYears = 0;
        i.finance.exitYear = 7;
      }),
    );
    expect(rolling.exitWaleYears).toBeNull();
    expect(rolling.impliedExitMultiple as number).toBeCloseTo(
      defaultInputs('dubai').finance.exitEbitdaMultiple,
      6,
    );
  });

  it('values a lease that expires before the exit on a vacant building', () => {
    const r = runModel(
      clone((i) => {
        i.commercial.leaseTermYears = 5;
        i.finance.exitYear = 12;
        i.technical.phases = 1;
        i.technical.phaseSpacingMonths = 0;
      }),
    );
    expect(r.terminalValueEbitda).toBeLessThan(0);
  });
});

describe('four return measures', () => {
  it('separates the terminal value from operating return', () => {
    expect(results.projectIrrWithTvPct).not.toBeNull();
    expect(results.projectIrrNoTvPct).not.toBeNull();
    expect(results.projectIrrWithTvPct as number).toBeGreaterThan(
      results.projectIrrNoTvPct as number,
    );
    expect(results.equityIrrWithTvPct as number).toBeGreaterThan(
      results.equityIrrNoTvPct as number,
    );
  });

  it('collapses the with-TV and no-TV measures when the exit is disabled', () => {
    const r = runModel(clone((i) => (i.finance.exitYear = 0)));
    expect(r.exitEnterpriseValue).toBe(0);
    expect(r.projectIrrWithTvPct).toBeCloseTo(r.projectIrrNoTvPct as number, 9);
    expect(r.equityIrrWithTvPct).toBeCloseTo(r.equityIrrNoTvPct as number, 9);
  });

  it('leverage lifts the equity measure above the project measure', () => {
    expect(results.equityIrrWithTvPct as number).toBeGreaterThan(
      results.projectIrrWithTvPct as number,
    );
  });
});

describe('empty case', () => {
  const blank = blankInputs();

  it('is recognised as blank until load and a horizon are entered', () => {
    expect(isBlank(blank)).toBe(true);
    // Load alone is not enough, and it is the DLC and air totals that count —
    // the stored itLoadMw is derived from them, never entered.
    expect(isBlank({ ...blank, technical: { ...blank.technical, dlcLoadKw: 10_000 } })).toBe(true);
    expect(
      isBlank({
        ...blank,
        technical: { ...blank.technical, dlcLoadKw: 10_000, horizonYears: 20 },
      }),
    ).toBe(false);
    // A stale itLoadMw with no split behind it is still blank.
    expect(
      isBlank({ ...blank, technical: { ...blank.technical, itLoadMw: 50, horizonYears: 20 } }),
    ).toBe(true);
  });

  it('derives critical IT load from the two totals', () => {
    const withLoad = withDerivedInputs({
      ...blank,
      technical: { ...blank.technical, dlcLoadKw: 40_000, airLoadKw: 10_000 },
    });
    expect(withLoad.technical.itLoadMw).toBe(50);
    // And it overrides whatever was stored, so the two can never disagree.
    const stale = withDerivedInputs({
      ...blank,
      technical: { ...blank.technical, itLoadMw: 999, dlcLoadKw: 8_000, airLoadKw: 1_000 },
    });
    expect(stale.technical.itLoadMw).toBe(9);
  });

  it('carries no numbers a user did not enter', () => {
    for (const [group, values] of Object.entries(blank)) {
      // `programme` is an imported file or nothing at all, and a blank case has
      // nothing. It has no fields to hold a number a user did not enter.
      if (values === null || typeof values !== 'object') continue;
      for (const [key, value] of Object.entries(values)) {
        if (typeof value !== 'number') continue;
        // Phases and the cost index are structural: a build has at least one
        // phase, and an index of 1.0 is "no adjustment", not an assumption.
        if (key === 'phases' || key === 'regionalCostIndex') continue;
        // Depreciation lives are the one place where zero is worse than a
        // convention. Zero silently disables the tax shield — overstating tax,
        // understating the return — and divides by zero in the exported
        // workbook, which is how it was found. They are accounting policy, not a
        // deal term, so the conventional lives are seeded and the user overrides.
        if (key === 'shellDepreciationYears' || key === 'meDepreciationYears') continue;
        // Same reasoning for the hydraulics. A zero pressure drop would mean the
        // pumps do no work, and a zero pump efficiency divides by nothing — both
        // are impossible rather than unanswered. The bands carry the model; these
        // figures sit behind the `custom` band waiting for a vendor curve.
        if (key.endsWith('PressureDropKpa') || key === 'pumpEfficiencyPct') continue;
        // The two procurement thresholds are control settings, not case
        // assumptions: neither reaches a single financial output, and a blank
        // case has no packages for them to act on at all. They decide only when
        // the delivery section raises a warning, and at zero the "due soon" band
        // is dead — a package is first heard about on the day it is already
        // late, which is the one thing that section exists to prevent.
        if (group === 'procurement') continue;
        // Same for the financing criteria. They are thresholds a structure is
        // judged against, not figures it is built from: not one of them reaches
        // a cash flow, and zeroing them would present a blank case as clearing
        // every covenant there is.
        if (group === 'criteria') continue;
        expect(`${group}.${key}=${value}`).toBe(`${group}.${key}=0`);
      }
    }
    expect(blank.technical.projectName).toBe('');
  });

  it('runs without producing a single NaN or Infinity', () => {
    const r = runModel(blank);
    const bad: string[] = [];
    const walk = (o: object, path = '') => {
      for (const [k, v] of Object.entries(o)) {
        const q = path ? `${path}.${k}` : k;
        if (typeof v === 'number' && !Number.isFinite(v)) bad.push(q);
        else if (v && typeof v === 'object') walk(v as object, q);
      }
    };
    walk({ capex: r.capex, architecture: r.architecture, periods: r.periods });
    for (const key of [
      'projectNpv',
      'developmentYieldPct',
      'stabilisedEbitda',
      'exitEquityValue',
      'levelisedCostUsdPerKwMonth',
    ] as const) {
      /*
       * Null passes, because this test is about NaN and Infinity — figures that read as
       * magnitudes. `projectNpv` is null on this case by design: an unpriced case is
       * unvalued rather than worth zero, which emptyCase.test.ts asserts directly.
       */
      const v = r[key] as number | null;
      if (v !== null && !Number.isFinite(v)) bad.push(key);
    }
    expect(bad).toEqual([]);
  });

  it('survives a zero rack density typed into a real case', () => {
    const r = runModel(clone((i) => (i.technical.dlcRackKw = 0)));
    expect(Number.isFinite(r.architecture.powerDensityKwPerSqm)).toBe(true);
  });

  it('still runs every check rather than hiding them', () => {
    expect(runChecks(blank, runModel(blank)).length).toBeGreaterThan(8);
  });
});

describe('drawdown identity holds at every construction duration', () => {
  it('draws every funded dollar, including at a zero duration', () => {
    // Including fractions: the grid rounds them, but the identity has to hold
    // on whatever it rounds to rather than the profile being built on one
    // duration and divided by another.
    for (const months of [0, 1, 2, 10, 18.5, 22, 22.25, 36]) {
      const r = runModel(clone((i) => (i.technical.constructionMonths = months)));
      const drawn = r.periods.reduce((a, p) => a + p.capex, 0);
      expect.soft(drawn, `${months} months`).toBeCloseTo(r.capex.total, 0);
      expect.soft(r.debtFunded, `${months} months debt`).toBeGreaterThan(0);
      expect.soft(r.equityFunded, `${months} months equity`).toBeGreaterThan(0);
    }
  });

  it('funds a case built entirely from user-entered cost', () => {
    // The path a real user takes: blank model, own load split, own cost per MW.
    const i = blankInputs();
    i.technical = {
      ...i.technical,
      horizonYears: 20,
      dlcLoadKw: 8000,
      dlcRackKw: 200,
      airLoadKw: 1000,
      airRackKw: 12,
    };
    i.cost = {
      ...i.cost,
      shellUsdPerMw: 3_000_000,
      electricalUsdPerMw: 5_500_000,
      mechanicalUsdPerMw: 3_500_000,
      fitOutUsdPerMw: 800_000,
    };
    i.commercial = { ...i.commercial, priceUsdPerKwMonth: 165, targetOccupancyPct: 95 };
    i.finance = { ...i.finance, gearingPct: 65 };

    const r = runModel(i);
    expect(r.capex.usdPerMwIt).toBeCloseTo(12_800_000, 0);
    expect(r.capex.total).toBeCloseTo(12_800_000 * 9, 0);
    expect(r.periods.reduce((a, p) => a + p.capex, 0)).toBeCloseTo(r.capex.total, 0);
    expect(r.debtFunded).toBeGreaterThan(0);
    expect(r.equityFunded).toBeGreaterThan(0);
    expect(r.debtFunded + r.equityFunded).toBeCloseTo(r.capex.total, 0);
  });
});

/**
 * Maintenance and insurance are charged on plant, not on the whole funded cost.
 * Land is not serviced like equipment and capitalised interest is not maintained
 * at all; including them inflated both lines by whatever share financing and land
 * happened to be — 13% of the reference case.
 */
describe('maintenance and insurance base', () => {
  it('excludes land, IDC and the arrangement fee from the maintainable base', () => {
    const capex = results.capex;
    expect(capex.maintainableBase).toBeCloseTo(
      capex.directTotal + capex.softCost + capex.contingency,
      6,
    );
    expect(capex.maintainableBase).toBeLessThan(capex.total);
    expect(capex.total - capex.maintainableBase).toBeCloseTo(
      capex.land + capex.interestDuringConstruction + capex.arrangementFee,
      6,
    );
  });

  it('charges both lines on that base rather than on cumulative funded cost', () => {
    const share = results.capex.maintainableBase / results.capex.total;
    for (const p of results.periods.filter((x) => x.maintenance > 0)) {
      expect(p.maintenance).toBeCloseTo(
        p.cumulativeCapex * share * (base.opex.maintenancePctOfCapex / 100),
        6,
      );
      expect(p.insurance).toBeCloseTo(
        p.cumulativeCapex * share * (base.opex.insurancePctOfCapex / 100),
        6,
      );
      // The whole point: strictly less than the old full-base charge.
      expect(p.maintenance).toBeLessThan(
        p.cumulativeCapex * (base.opex.maintenancePctOfCapex / 100),
      );
    }
  });
});

/**
 * Regressions found by auditing the engine for derivation inconsistencies.
 */
describe('horizon and stabilisation consistency', () => {
  it('publishes the stabilised target net of churn, so nothing re-derives it', () => {
    for (const churn of [0, 2, 5, 8, 15]) {
      const i = clone((x) => (x.commercial.churnPct = churn));
      const r = runModel(i);
      expect(r.stabilisedTargetMw).toBeCloseTo(
        i.technical.itLoadMw * (i.commercial.targetOccupancyPct / 100) * (1 - churn / 100),
        9,
      );
      // Contracted capacity must actually be able to reach it; a target computed
      // without the churn term is unreachable and silently mislabels the
      // stabilised year as the last period.
      const peak = Math.max(...r.periods.map((p) => p.contractedMw));
      expect(peak).toBeGreaterThanOrEqual(r.stabilisedTargetMw * 0.985);
    }
  });

  it('flags debt that cannot amortise inside the horizon and has no exit to settle it', () => {
    const i = clone((x) => {
      x.finance.debtTenorYears = 40;
      x.finance.exitYear = 0;
    });
    const r = runModel(i);
    const closing = r.periods[r.periods.length - 1].debtBalance;
    expect(closing).toBeGreaterThan(0);
    const check = runChecks(i, r).find((c) => c.id === 'debt-repaid-in-horizon');
    expect(check?.status).toBe('fail');
    // The balance is neither repaid nor deducted anywhere, which is exactly why
    // it has to be flagged rather than quietly carried.
    expect(r.exitEquityValue).toBe(0);
  });

  it('passes when an exit settles the balance out of the sale', () => {
    // Exit equity is the post-tax sale less debt outstanding, so the money is
    // accounted for. Failing this told the user to set an exit they already had.
    const i = clone((x) => {
      x.technical.horizonYears = 10;
      x.finance.debtTenorYears = 10;
      x.finance.exitYear = 10;
    });
    const r = runModel(i);
    const closing = r.periods[r.periods.length - 1].debtBalance;
    expect(closing).toBeGreaterThan(1);
    expect(r.exitEquityValue).toBeCloseTo(r.exitEnterpriseValuePostTax - closing, 6);
    expect(runChecks(i, r).find((c) => c.id === 'debt-repaid-in-horizon')?.status).toBe('pass');
  });

  it('passes when the facility does amortise inside the horizon', () => {
    const r = runModel(base);
    expect(r.periods[r.periods.length - 1].debtBalance).toBeCloseTo(0, 6);
    expect(runChecks(base, r).find((c) => c.id === 'debt-repaid-in-horizon')?.status).toBe('pass');
  });
});

/**
 * The levelised cost describes the asset, not the buyer.
 *
 * Two earlier versions netted the exit into it. Crediting the sale price made it
 * unbounded and it went negative on a case selling for nearly three times its
 * build cost; crediting unconsumed capex kept it positive but still moved it
 * with the hold period and the discount rate. Both failed the same test: a
 * levelised cost that changes when the exit multiple changes is not measuring
 * what it claims to.
 */
describe('levelised cost is invariant to the exit', () => {
  it('does not move when the exit multiple changes', () => {
    const low = runModel(clone((x) => (x.finance.exitEbitdaMultiple = 5)));
    const high = runModel(clone((x) => (x.finance.exitEbitdaMultiple = 30)));
    expect(high.levelisedCostUsdPerKwMonth).toBeCloseTo(low.levelisedCostUsdPerKwMonth, 9);
  });

  it('does not move when the exit year changes, or is removed entirely', () => {
    const early = runModel(clone((x) => (x.finance.exitYear = 5)));
    const late = runModel(clone((x) => (x.finance.exitYear = 20)));
    const never = runModel(clone((x) => (x.finance.exitYear = 0)));
    expect(late.levelisedCostUsdPerKwMonth).toBeCloseTo(early.levelisedCostUsdPerKwMonth, 9);
    expect(never.levelisedCostUsdPerKwMonth).toBeCloseTo(early.levelisedCostUsdPerKwMonth, 9);
  });

  it('is never negative, whatever the case sells for', () => {
    for (const multiple of [0, 10, 25, 60]) {
      const r = runModel(clone((x) => (x.finance.exitEbitdaMultiple = multiple)));
      expect(r.levelisedCostUsdPerKwMonth).toBeGreaterThan(0);
    }
  });

  it('rises with cost and falls with delivered capacity', () => {
    const dearer = runModel(clone((x) => (x.cost.regionalCostIndex *= 1.5)));
    const base = runModel(clone(() => {}));
    expect(dearer.levelisedCostUsdPerKwMonth).toBeGreaterThan(base.levelisedCostUsdPerKwMonth);
    const fuller = runModel(clone((x) => (x.commercial.targetOccupancyPct = 100)));
    const emptier = runModel(clone((x) => (x.commercial.targetOccupancyPct = 50)));
    expect(emptier.levelisedCostUsdPerKwMonth).toBeGreaterThan(
      fuller.levelisedCostUsdPerKwMonth,
    );
  });
});

describe('the design review waits for something to review', () => {
  it('is pending on an empty case rather than not-deliverable', () => {
    const empty = blankInputs('dubai');
    const review = reviewArchitecture(empty.technical, runModel(empty).architecture);
    expect(review.alignment).toBe('pending');
    expect(review.headline).not.toMatch(/not deliverable/i);
  });

  /*
   * This pair used to read "a load but no PUE" against "once both are set", and the first
   * of the two is what caught the regression when PUE became derived: an entered PUE of
   * zero was the sentinel holding the panel open, and the field it lived on is gone. The
   * loops took its place, so the pair now reads as a load without a loop design against a
   * load with one — the same question about the same panel, asked of the inputs the
   * verdict is now actually derived from.
   */
  it('stays pending once a load is entered but no loop design', () => {
    const i = blankInputs('dubai');
    i.technical = { ...i.technical, dlcLoadKw: 9_000, dlcRackKw: 140, coolingType: 'liquid-dlc' };
    // Not a design choice anybody made: a blank case carries its loops as zero.
    expect(i.technical.fwsLiquidSupplyTempC).toBe(0);
    const review = reviewArchitecture(i.technical, runModel(i).architecture);
    expect(review.alignment).toBe('pending');
    // And it does not report the figure it would have derived from 0°C water, which was
    // 1.43 and read as a considered design.
    expect(review.headline).not.toMatch(/\d/);
  });

  it('reviews properly once both are set', () => {
    const i = blankInputs('dubai');
    i.technical = {
      ...i.technical,
      dlcLoadKw: 9_000,
      dlcRackKw: 140,
      coolingType: 'liquid-dlc',
      fwsLiquidSupplyTempC: 32,
      fwsLiquidReturnTempC: 42,
      fwsAirSupplyTempC: 14,
      fwsAirReturnTempC: 20,
    };
    expect(reviewArchitecture(i.technical, runModel(i).architecture).alignment).not.toBe('pending');
  });

  /*
   * The cards, not just the verdict.
   *
   * Making the verdict `pending` was not enough: the five discipline cards went on to
   * print "facility load 0.0 MW at the annual PUE of 1.47" and "PUE 1.47 annual, 1.56 at
   * the design day" off 0°C water. A verdict reading "nothing to review yet" beside five
   * cards of numbers reads as though the numbers are the review.
   */
  it('prints no derived figure on a case with a load and no loop design', () => {
    const i = blankInputs('dubai');
    i.technical = { ...i.technical, dlcLoadKw: 9_000, dlcRackKw: 140, coolingType: 'liquid-dlc' };
    const results = runModel(i);
    const pue = results.architecture.thermal.indicativePue;
    const designDay = results.architecture.thermal.designDayPue;
    // The figures the engine would have derived from an absence. They are real numbers —
    // 1.43 and 1.52 — which is what made them dangerous rather than obviously broken.
    expect(pue).toBeGreaterThan(1);
    expect(designDay).toBeGreaterThan(pue);

    const review = reviewArchitecture(i.technical, results.architecture);
    const printed = review.cards.map((c) => `${c.title} ${c.body} ${c.footnote}`).join(' ');
    expect(printed).not.toContain(pue.toFixed(2));
    expect(printed).not.toContain(designDay.toFixed(2));
    // The two cards whose figures run through the PUE say what they are waiting for.
    const byName = new Map(review.cards.map((c) => [c.discipline, c]));
    expect(byName.get('ELECTRICAL')!.title).toMatch(/unsized|unknown/i);
    expect(byName.get('COOLING LOOPS')!.body).toMatch(/absence rather than a design/);
    // And the card struck off the load alone still reports, because the load is real.
    expect(byName.get('SPACE & PHASING')!.title).toMatch(/\d+ m² white space/);
  });

  /*
   * The predicate the three surfaces share.
   *
   * Tested here rather than through each surface, because that is the point of it being
   * one function: the alignment verdict, the discipline cards and the free-cooling rubric
   * branch on this, and the rubric was the one that stayed ungated and went on printing
   * "the move from PUE 1.47 to 1.47" off 0°C water after the other two were fixed.
   */
  describe('whether the loop design has been entered', () => {
    const at = (over: Partial<ModelInputs['technical']>) => {
      const i = blankInputs('dubai');
      i.technical = { ...i.technical, ...over };
      const a = runModel(i).architecture;
      return loopsNotEnteredFor(
        i.technical,
        a,
        coolingProfileFor(i.technical, a.deployment).maxRackDensityKw,
      );
    };

    it('is waiting on a liquid hall whose facility water is still zero', () => {
      expect(at({ dlcLoadKw: 9_000, dlcRackKw: 140, coolingType: 'liquid-dlc' })).toBe(true);
    });

    it('is satisfied once that hall has a loop', () => {
      expect(
        at({
          dlcLoadKw: 9_000,
          dlcRackKw: 140,
          coolingType: 'liquid-dlc',
          fwsLiquidSupplyTempC: 32,
          fwsLiquidReturnTempC: 42,
          fwsAirSupplyTempC: 14,
          fwsAirReturnTempC: 20,
        }),
      ).toBe(false);
    });

    it('does not wait for a liquid loop an air-only hall cannot have', () => {
      expect(
        at({
          airLoadKw: 9_000,
          airRackKw: 12,
          coolingType: 'none',
          fwsAirSupplyTempC: 14,
          fwsAirReturnTempC: 20,
        }),
      ).toBe(false);
    });

    /*
     * The liquid clause on its own. Without this the air clause alone satisfied every
     * waiting case, and deleting the liquid half of the predicate passed the suite.
     */
    it('waits on a missing liquid loop even when the air loop is entered', () => {
      expect(
        at({
          dlcLoadKw: 9_000,
          dlcRackKw: 140,
          coolingType: 'liquid-dlc',
          fwsAirSupplyTempC: 14,
          fwsAirReturnTempC: 20,
        }),
      ).toBe(true);
    });

    /*
     * The topology guard on its own. A liquid LOAD under a topology with no liquid loop is
     * a topology mismatch, reported as one — holding the panel open for a temperature this
     * configuration cannot carry would name the wrong fault, and deleting the guard passed
     * the suite until this case existed.
     */
    it('does not wait for a loop the topology cannot have, even with liquid load on it', () => {
      expect(
        at({
          dlcLoadKw: 9_000,
          dlcRackKw: 140,
          coolingType: 'none',
          fwsAirSupplyTempC: 14,
          fwsAirReturnTempC: 20,
        }),
      ).toBe(false);
    });

    it('still waits on the air loop of a liquid hall, which carries the residual heat', () => {
      // Cold plates capture most of the heat, never all of it: network, storage and
      // management kit leave a real air load behind, and it needs a loop too.
      expect(
        at({
          dlcLoadKw: 9_000,
          dlcRackKw: 140,
          coolingType: 'liquid-dlc',
          fwsLiquidSupplyTempC: 32,
          fwsLiquidReturnTempC: 42,
        }),
      ).toBe(true);
    });
  });

  it('says what each discipline is waiting for on a wholly empty case', () => {
    const empty = blankInputs('dubai');
    const review = reviewArchitecture(empty.technical, runModel(empty).architecture);
    expect(review.cards).toHaveLength(5);
    for (const c of review.cards) {
      // No figure at all: nothing has been entered for one to be derived from.
      expect(c.title, c.discipline).not.toMatch(/\d/);
      expect(c.footnote, c.discipline).toContain('computed from an entered value');
    }
  });

  /*
   * The phasing footnote read the raw `technical.itLoadMw`, which `reviewArchitecture` is
   * handed directly and which is stale on any case whose racks were filled in without
   * deriving. It printed "1 phases × 0.0 MW" beside "65 racks" on a 9 MW case.
   */
  it('reports the phase size off the deployed load, not a stale stored total', () => {
    const i = blankInputs('dubai');
    i.technical = { ...i.technical, dlcLoadKw: 9_000, dlcRackKw: 140, coolingType: 'liquid-dlc' };
    expect(i.technical.itLoadMw).toBe(0);
    const review = reviewArchitecture(i.technical, runModel(i).architecture);
    const space = review.cards.find((c) => c.discipline === 'SPACE & PHASING')!;
    expect(space.footnote).toContain('9.0 MW');
    expect(space.footnote).not.toContain('0.0 MW');
  });

  /*
   * An air-only hall has no liquid loop to enter, so waiting for one would hold the panel
   * open on a case that is complete. The guard is per path, against the heat each carries.
   */
  it('does not wait for a liquid loop on a hall that has none', () => {
    const i = blankInputs('dubai');
    i.technical = {
      ...i.technical,
      airLoadKw: 9_000,
      airRackKw: 12,
      // 'none' is how an air-only hall is stated; there is no 'air' cooling key.
      coolingType: 'none',
      fwsAirSupplyTempC: 14,
      fwsAirReturnTempC: 20,
    };
    expect(i.technical.fwsLiquidSupplyTempC).toBe(0);
    expect(reviewArchitecture(i.technical, runModel(i).architecture).alignment).not.toBe('pending');
  });

  it('names the topology, not a zero density ceiling, when there is no liquid loop', () => {
    const i = blankInputs('dubai');
    i.technical = { ...i.technical, dlcLoadKw: 9_000, dlcRackKw: 230, coolingType: 'none' };
    const review = reviewArchitecture(i.technical, runModel(i).architecture);
    expect(review.alignment).toBe('not-aligned');
    expect(review.summary).not.toMatch(/0 kW ceiling/);
    expect(review.summary).toMatch(/no heat to water|liquid technology/i);
  });
});

describe('the operating cost stack', () => {
  const withOpex = (patch: Partial<ModelInputs['opex']>) => {
    const i = defaultInputs();
    i.opex = { ...i.opex, ...patch };
    return runModel(i);
  };

  it('scales FM and security with delivered capacity, like the staff line', () => {
    const staffRate = defaultInputs().opex.fixedOpexUsdPerMwYear;
    const r = withOpex({ facilitiesManagementUsdPerMwYear: 50_000, securityUsdPerMwYear: 20_000 });
    for (const p of r.periods) {
      // All three ride the same weight, so each is the staff line rescaled.
      expect(p.facilitiesManagement).toBeCloseTo((p.fixedOpex / staffRate) * 50_000, 4);
      expect(p.security).toBeCloseTo((p.fixedOpex / staffRate) * 20_000, 4);
      // Nothing delivered, nothing charged.
      if (p.onlineMw === 0) {
        expect(p.facilitiesManagement).toBe(0);
        expect(p.security).toBe(0);
      }
    }
  });

  it('holds the flat lines flat, and starts site staff only once capacity is live', () => {
    const r = withOpex({ additionalSiteStaffUsdPerYear: 1_000_000, landLeaseUsdPerYear: 500_000 });
    const preCod = r.periods.filter((p) => p.onlineMw === 0);
    expect(preCod.length).toBeGreaterThan(0);
    for (const p of preCod) {
      expect(p.additionalSiteStaff).toBe(0);
      // The ground rent does not wait for COD — that is the whole point of it.
      expect(p.landLease).toBeGreaterThan(0);
    }
    const live = r.periods.filter((p) => p.onlineMw > 0);
    for (const p of live) expect(p.additionalSiteStaff).toBeGreaterThan(0);
  });

  it('escalates the flat lines at the operating cost escalation', () => {
    const r = withOpex({ landLeaseUsdPerYear: 1_000_000, opexEscalationPct: 4 });
    expect(r.periods[0].landLease).toBeCloseTo(1_000_000, 6);
    expect(r.periods[4].landLease).toBeCloseTo(1_000_000 * 1.04 ** 4, 6);
  });

  it('keeps the management fee off recovered energy, like overhead', () => {
    // Net and gross move the revenue base by the whole recharge. A fee struck
    // on the presented figure would move with a presentation choice; one struck
    // on earned revenue does not.
    const net = defaultInputs();
    net.opex = { ...net.opex, managementFeePctOfRevenue: 3 };
    net.commercial = { ...net.commercial, energyRecharge: 'net' };
    const gross = { ...net, commercial: { ...net.commercial, energyRecharge: 'gross' as const } };
    const a = runModel(net);
    const b = runModel(gross);
    for (let y = 0; y < a.periods.length; y += 1) {
      expect(a.periods[y].managementFee).toBeCloseTo(b.periods[y].managementFee, 6);
    }
  });

  it('strikes sustaining capex on deployed plant rather than on revenue', () => {
    const maintenanceRate = defaultInputs().opex.maintenancePctOfCapex;
    const r = withOpex({ sustainingCapexPctOfCapex: 1 });
    for (const p of r.periods) {
      // Same base as planned maintenance, so the ratio between them is exactly
      // the ratio of their two rates and nothing else.
      if (p.maintenance > 0) {
        expect(p.sustainingCapex / p.maintenance).toBeCloseTo(1 / maintenanceRate, 6);
      }
    }
  });

  it('keeps sustaining capex climbing with the plant through lease-up', () => {
    // The failure the old revenue base produced: the charge collapsed in the
    // years capacity was arriving fastest, because revenue had not caught up.
    const r = withOpex({ sustainingCapexPctOfCapex: 0.5 });
    const codYear = r.periods.findIndex((p) => p.onlineMw > 0);
    for (let y = codYear + 1; y < r.periods.length; y += 1) {
      expect(r.periods[y].sustainingCapex).toBeGreaterThanOrEqual(
        r.periods[y - 1].sustainingCapex - 1e-6,
      );
    }
  });

  it('takes sustaining capex out of CFADS and leaves EBITDA alone', () => {
    const none = withOpex({ sustainingCapexPctOfCapex: 0 });
    const some = withOpex({ sustainingCapexPctOfCapex: 1 });
    const y = some.stabilisedYear - 1;
    expect(some.periods[y].ebitda).toBeCloseTo(none.periods[y].ebitda, 6);
    expect(some.periods[y].cfads).toBeLessThan(none.periods[y].cfads);
  });
});
