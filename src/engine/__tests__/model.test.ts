import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../defaults';
import { buildCapex, runModel } from '../model';
import type { ModelInputs } from '../types';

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

  it('ties colocation revenue to contracted kW-months at the escalated price', () => {
    for (const p of results.periods) {
      const price =
        base.commercial.priceUsdPerKwMonth *
        Math.pow(1 + base.commercial.priceEscalationPct / 100, p.year - 1);
      expect(p.coloRevenue).toBeCloseTo(p.contractedMw * 1000 * 12 * price, 4);
    }
  });

  it('ties energy consumption to contracted capacity, utilisation and PUE', () => {
    for (const p of results.periods) {
      const expected =
        p.contractedMw * (base.technical.itUtilisationPct / 100) * base.technical.pue * 8760;
      expect(p.energyMwh).toBeCloseTo(expected, 3);
    }
  });

  it('recharges the contracted share of energy cost', () => {
    for (const p of results.periods) {
      expect(p.passThroughRevenue).toBeCloseTo(
        p.energyCost * (base.commercial.powerPassThroughPct / 100),
        6,
      );
    }
  });
});

describe('earnings and cover', () => {
  it('reconciles EBITDA to revenue less the opex build', () => {
    for (const p of results.periods) {
      const opex =
        p.energyCost + p.fixedOpex + p.maintenance + p.insurance + p.water + p.carbonCost + p.sga;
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
    expect(results.projectIrrPct).not.toBeNull();
    expect(results.equityIrrPct).not.toBeNull();
    expect(results.projectIrrPct as number).toBeGreaterThan(5);
    expect(results.projectIrrPct as number).toBeLessThan(40);
    expect(results.minDscr as number).toBeGreaterThan(1);
    expect(results.stabilisedEbitdaMarginPct).toBeGreaterThan(30);
    expect(results.stabilisedEbitdaMarginPct).toBeLessThan(80);
  });

  it('moves equity IRR the right way when the price rises', () => {
    const better = runModel(clone((i) => (i.commercial.priceUsdPerKwMonth *= 1.2)));
    expect(better.equityIrrPct as number).toBeGreaterThan(results.equityIrrPct as number);
  });

  it('moves equity IRR the right way when capex rises', () => {
    const worse = runModel(clone((i) => (i.cost.regionalCostIndex *= 1.3)));
    expect(worse.equityIrrPct as number).toBeLessThan(results.equityIrrPct as number);
  });

  it('truncates the cash flows at the exit year', () => {
    const early = runModel(clone((i) => (i.finance.exitYear = 7)));
    const late = runModel(clone((i) => (i.finance.exitYear = 15)));
    expect(early.exitEnterpriseValue).toBeCloseTo(
      early.periods[6].ebitda * base.finance.exitEbitdaMultiple,
      6,
    );
    expect(late.exitEnterpriseValue).toBeCloseTo(
      late.periods[14].ebitda * base.finance.exitEbitdaMultiple,
      6,
    );
    expect(late.exitEnterpriseValue).toBeGreaterThan(early.exitEnterpriseValue);
  });

  it('nets debt outstanding out of the exit equity value', () => {
    const exit = results.periods[base.finance.exitYear - 1];
    expect(results.exitEquityValue).toBeCloseTo(
      results.exitEnterpriseValue - exit.debtBalance,
      6,
    );
  });

  it('strikes levelised revenue above levelised cost in the base case', () => {
    expect(results.levelisedCostUsdPerKwMonth).toBeGreaterThan(0);
    expect(results.levelisedRevenueUsdPerKwMonth).toBeGreaterThan(
      results.levelisedCostUsdPerKwMonth,
    );
  });

  it('widens the levelised spread when the price rises', () => {
    const better = runModel(clone((i) => (i.commercial.priceUsdPerKwMonth *= 1.2)));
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
    expect(a.facilityLoadMw).toBeCloseTo(base.technical.itLoadMw * base.technical.pue, 8);
    expect(a.upsCapacityMw).toBeCloseTo(base.technical.itLoadMw * a.redundancyFactor, 8);
    expect(a.rackCount).toBe(
      Math.ceil((base.technical.itLoadMw * 1000) / base.technical.rackDensityKw),
    );
    expect(a.finalCodMonth).toBe(
      base.technical.constructionMonths +
        (base.technical.phases - 1) * base.technical.phaseSpacingMonths,
    );
  });

  it('scales annual energy with PUE and utilisation', () => {
    const a = results.architecture;
    expect(a.annualEnergyMwh).toBeCloseTo(
      base.technical.itLoadMw * (base.technical.itUtilisationPct / 100) * base.technical.pue * 8760,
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
