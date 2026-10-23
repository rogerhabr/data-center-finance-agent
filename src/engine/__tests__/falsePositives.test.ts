import { describe, expect, it } from 'vitest';
import { runChecks } from '../checks.js';
import { blankInputs, defaultInputs, withDerivedInputs } from '../defaults.js';
import { generateCase } from '../fuzz/generate.js';
import { REGIONS } from '../reference.js';
import { runModel } from '../model.js';
import type { ModelInputs, RegionKey } from '../types.js';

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
    itUtilisationPct: 80, horizonYears: 25, constructionMonths: 24, phases: 1,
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
  /*
   * Derived before it is returned, so the fixture agrees with the engine about its own
   * size.
   *
   * This override sets the rack loads and leaves `technical.itLoadMw` at the region
   * default, so the fixture as built says 50 MW while its racks say 40. `runModel` derives
   * its inputs, so the engine always used 40 — but a test reading the fixture's own
   * `itLoadMw` got 50 and compared the engine's output against a load the engine had never
   * seen. That produced a reported false positive that did not exist, in the file whose
   * whole job is to distinguish those from real ones.
   */
  return withDerivedInputs(i);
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
    /*
     * The assertion now agrees with the name. It read 'pass' until 2026-10-23, while the
     * check's own detail said "there is no cover to test" — a covenant test reported as
     * passed because it did not happen. On a panel a lender reads, that is the one row
     * that matters most.
     */
    const cover = runChecks(i, r).find((c) => c.id === 'dscr-covenant');
    expect(cover?.status).toBe('untestable');
    expect(cover?.detail).toMatch(/no debt service/);
  });

  /*
   * These two replace a pair about `pue-vs-loops`, a check that compared the entered PUE
   * against the derived one. There is no entered PUE, so that comparison is gone and the
   * pair is restated against the check that took its place: does the installed plant carry
   * the design-day load?
   *
   * The shape is preserved deliberately — one test that it does not cry wolf on a sound
   * case, one that it still fires on a real fault. A replacement check that only ever
   * passes would satisfy the first of those and be worthless.
   */
  it('does not flag design-day capacity on a case with ordinary redundancy', () => {
    const i = sound('dubai', (x) => (x.technical.electricalRedundancy = 'N+1'));
    const r = runModel(i);
    // The margin genuinely covers it: this is not passing because the check is inert.
    expect(r.architecture.gensetCapacityMw).toBeGreaterThan(
      i.technical.itLoadMw * r.architecture.thermal.designDayPue,
    );
    expect(
      runChecks(i, r).find((c) => c.id === 'plant-carries-design-day')?.status,
    ).toBe('pass');
  });

  /*
   * The climate band, which was firing on almost every default case.
   *
   * `region.puePlausible` describes a well-run AIR-COOLED facility — that is what the
   * population it was drawn from is — and it was written to judge an ENTERED design PUE.
   * Read straight against the derived figure for a cold-plate hall, 18 of the 21 shipped
   * regions fell below their own band and none rose above it. Eighteen one-sided
   * disagreements are a miscalibrated band, not eighteen optimistic designs.
   *
   * Pinned on a region whose raw band would warn, so the mutation that reads the raw band
   * again fails here rather than passing quietly.
   */
  it('does not flag the climate band on a shipped default, where the air-cooled band would', () => {
    for (const region of ['dubai', 'riyadh', 'kuwait-city', 'mumbai'] as const) {
      const i = withDerivedInputs(defaultInputs(region));
      const r = runModel(i);
      const pue = r.architecture.thermal.indicativePue;
      // The raw band WOULD have warned: this is the false positive, measured rather than
      // asserted, so the test cannot pass by the band having moved for some other reason.
      expect(pue, `${region} vs raw band`).toBeLessThan(REGIONS[region].puePlausible[0]);
      // And the band for this climate AND this cooling design does not.
      expect(
        runChecks(i, r).find((c) => c.id === 'pue-vs-climate')?.status,
        region,
      ).toBe('pass');
    }
  });

  /*
   * A check is an opinion about a building, and a blank case is not one.
   *
   * Three rendered a verdict on an empty form anyway. `electrical-room-cooling` failed
   * with the value "unknown — the electrical room load cannot be worked out", which is
   * the check saying in its own words that it has nothing to judge and failing the case
   * regardless. `price-vs-levelised-cost` failed because its spread test is `<= 0` and
   * nothing minus nothing is nought. `irr-vs-hurdle` failed because a project with no
   * cash flows has no IRR — which it reported as "the project never returns its capital".
   *
   * All three are the mistake this file exists to catch, and the same one as reading an
   * unentered tariff as free power.
   */
  it('renders no verdict at all on a case where nothing has been entered', () => {
    const empty = blankInputs('dubai');
    const results = runChecks(empty, runModel(empty));
    expect(results.filter((c) => c.status === 'fail')).toEqual([]);
  });

  /*
   * The other half, and the one that matters: the gate is on the case being empty, not on
   * the figure being awkward. A case WITH racks and no UPS efficiency must still fail —
   * that fail was bought by a defect where an unset efficiency read as a 1%-efficient UPS
   * and reported 990,000 kW of electrical room heat on a 10 MW hall.
   */
  it('still fails a deployed case whose electrical room duty cannot be worked out', () => {
    const blank = blankInputs('dubai');
    const loaded = withDerivedInputs({
      ...blank,
      technical: {
        ...blank.technical,
        dlcLoadKw: 9_000,
        dlcRackKw: 140,
        coolingType: 'liquid-dlc',
        fwsLiquidSupplyTempC: 32,
        fwsLiquidReturnTempC: 42,
        fwsAirSupplyTempC: 14,
        fwsAirReturnTempC: 20,
      },
    });
    expect(loaded.technical.upsEfficiencyPct).toBe(0);
    const check = runChecks(loaded, runModel(loaded)).find((c) => c.id === 'electrical-room-cooling');
    expect(check?.status).toBe('fail');
  });

  it('keeps both gated checks on every case that has a load', () => {
    // Without a denominator this passes on a sample that never reaches them.
    let scored = 0;
    for (let seed = 1n; seed <= 200n; seed += 1n) {
      const { inputs } = generateCase(seed);
      if (inputs.technical.dlcLoadKw + inputs.technical.airLoadKw <= 0) continue;
      scored += 1;
      const ids = runChecks(inputs, runModel(inputs)).map((c) => c.id);
      expect(ids, `seed ${seed}`).toContain('irr-vs-hurdle');
      expect(ids, `seed ${seed}`).toContain('price-vs-levelised-cost');
    }
    expect(scored, 'no generated case carried a load').toBeGreaterThan(100);
  });

  it('still fails when the plant cannot carry its own design day', () => {
    // N installs exactly the annual facility load, and the design day exceeds it.
    const i = sound('dubai', (x) => (x.technical.electricalRedundancy = 'N'));
    const r = runModel(i);
    expect(r.architecture.gensetCapacityMw).toBeLessThan(
      i.technical.itLoadMw * r.architecture.thermal.designDayPue,
    );
    expect(
      runChecks(i, r).find((c) => c.id === 'plant-carries-design-day')?.status,
    ).toBe('fail');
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
