import { describe, expect, it } from 'vitest';
import { runChecks } from '../checks';
import { defaultInputs } from '../defaults';
import { runModel } from '../model';
import type { ModelInputs, RegionKey } from '../types';

/**
 * A deliberately sound case: plant that fits its envelope, commercials that
 * clear, debt that repays, an exit that settles it.
 */
const sound = (region: RegionKey, mut: (i: ModelInputs) => void = () => {}): ModelInputs => {
  const i = defaultInputs(region);
  i.technical = {
    ...i.technical,
    coolingType: 'liquid-dlc', dlcLoadKw: 36_000, dlcRackKw: 140, airLoadKw: 4_000, airRackKw: 12,
    // Delivery capacity matching this fixture's own deployed HEAT split, 72/28. It was
    // 90/10, which is the fixture's LOAD split — 36 MW of liquid racks and 4 MW of air
    // racks. Those are not the same two numbers: at this topology's 80% capture, 7.2 MW of
    // the liquid racks' own draw leaves as air, so the air path has to carry 11.2 MW and
    // not 4. A fixture that overrides the load split has to state its own capacities
    // against the heat those loads make, or it is specifying a fault.
    liquidCapacityPct: 72, airCapacityPct: 28,
    pue: 1.35, itUtilisationPct: 80, horizonYears: 25, constructionMonths: 24, phases: 1,
    targetTierLevel: 3, electricalRedundancy: '2N', mechanicalRedundancy: 'N+1',
    tcsSupplyTempC: 35, tcsReturnTempC: 45, fwsLiquidSupplyTempC: 32, fwsLiquidReturnTempC: 42,
    fwsAirSupplyTempC: 14, fwsAirReturnTempC: 20,
  };
  i.commercial = {
    ...i.commercial, pricingMode: 'price', priceUsdPerKwMonth: 210, priceEscalationPct: 3,
    targetOccupancyPct: 92, leaseUpMonths: 12, leaseTermYears: 15, churnPct: 2,
    powerPassThroughPct: 100,
  };
  i.finance = {
    ...i.finance, gearingPct: 65, interestRatePct: 6.5, debtTenorYears: 15, dscrCovenant: 1.3,
    taxRatePct: 20, discountRatePct: 9.5, exitYear: 15, exitEbitdaMultiple: 18,
    exitTaxRatePct: 15, shellDepreciationYears: 40, meDepreciationYears: 15,
  };
  mut(i);
  return i;
};

const failuresOn = (i: ModelInputs) =>
  runChecks(i, runModel(i))
    .filter((c) => c.status === 'fail')
    .map((c) => `${c.id}: ${c.value}`);

/**
 * Every false positive found so far had the same shape: a check re-deriving a
 * condition the engine had already handled, and getting the window or the
 * netting wrong. These pin the ones that were fixed.
 */
describe('checks do not fire on a sound case', () => {
  it('passes a well-formed Gulf case outright', () => {
    expect(failuresOn(sound('dubai'))).toEqual([]);
    expect(failuresOn(sound('dammam'))).toEqual([]);
  });

  it('does not report a covenant breach caused by the lease-up ramp', () => {
    // Full debt service falls due against a part-let building in year three. A
    // covenant is written against the stabilised asset, and testing the ramp
    // reported a breach on nearly every sound case.
    const i = sound('dubai');
    const r = runModel(i);
    expect(r.minDscr ?? 0).toBeLessThan(i.finance.dscrCovenant);
    expect(r.minDscrStabilised ?? 0).toBeGreaterThan(i.finance.dscrCovenant);
    expect(runChecks(i, r).find((c) => c.id === 'dscr-covenant')?.status).toBe('pass');
  });

  it('still fails a case whose stabilised cover genuinely breaches', () => {
    const i = sound('dubai', (x) => {
      x.finance.gearingPct = 90;
      x.finance.debtTenorYears = 5;
    });
    const r = runModel(i);
    expect(r.minDscrStabilised ?? 0).toBeLessThan(i.finance.dscrCovenant);
    expect(runChecks(i, r).find((c) => c.id === 'dscr-covenant')?.status).toBe('fail');
  });

  it('does not test cover on a case with no debt', () => {
    const i = sound('dubai', (x) => {
      x.finance.gearingPct = 0;
      x.finance.debtTenorYears = 0;
    });
    const r = runModel(i);
    expect(r.hasDebtService).toBe(false);
    expect(runChecks(i, r).find((c) => c.id === 'dscr-covenant')?.status).toBe('pass');
  });

  it('does not warn about a PUE that is conservative', () => {
    // Overstating energy cost is the safe direction; only optimism is a finding.
    const i = sound('dubai', (x) => (x.technical.pue = 1.45));
    const r = runModel(i);
    expect(i.technical.pue).toBeGreaterThan(r.architecture.thermal.indicativePue);
    expect(runChecks(i, r).find((c) => c.id === 'pue-vs-loops')?.status).toBe('pass');
  });

  it('still warns about a PUE the loops cannot deliver', () => {
    const i = sound('dubai', (x) => (x.technical.pue = 1.05));
    expect(
      runChecks(i, runModel(i)).find((c) => c.id === 'pue-vs-loops')?.status,
    ).toBe('warn');
  });

  it('does not fail a debt balance the exit settles', () => {
    const i = sound('dubai', (x) => {
      x.technical.horizonYears = 15;
      x.finance.debtTenorYears = 15;
      x.finance.exitYear = 15;
    });
    expect(failuresOn(i)).not.toContain(
      expect.stringContaining('debt-repaid-in-horizon'),
    );
  });
});
